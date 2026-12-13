#!/usr/bin/env python3
"""#2376 Backup Lite one-command owner installation (Python standard library only).

The owner runs it once, as root, from a private copy of the checksum-pinned package directory:

  sudo python3 -I -B install-backup-lite.py --sums-sha256 <sha256 of SHA256SUMS given with the package>

Steps. Steps 1 to 4 only read; any refusal there changes nothing on the host:
1. SHA256SUMS must have the pinned hash, list every file of the package and match every file. Each file is read
   once into memory: the verified bytes are the installed bytes;
2. the DR-A tools in /usr/local/lib/nexolab-dr must be byte-identical to the package copies;
3. Backup Lite must not be running (systemctl is-active);
4. derive /etc/nexolab/backup-lite.json from the running host, with no CONFIRM- value left:
   * the immutable image IDs of the running production containers (docker ps/inspect, compose project
     nexolab-central: telemetry-service, postgres, minio (VersityGW object storage), mqtt). Each must have exactly
     one running container. The restore check names each image by that ID, never by its tag: loading a release
     bundle re-points tags such as postgres:16-alpine to other images, and a tag must not change what is restored;
   * this host's name and global addresses (ip -j address) for production_hosts;
   * the DR config path from the installed nexolab-dr-backup.service (default /etc/nexolab/dr-backup.json), and the
     PostgreSQL user and database from its pg_dump command;
   * the object storage bucket (only the OBJECT_STORAGE_BUCKET entry is read from the container environment);
   * restore.telemetry_settings (#2391): the production settings that change what the restored API answers. Only
     the EQUIPMENT_IMAGE_MAX_BYTES entry is read from the telemetry container environment; when it is absent the
     application default applies on both sides;
   * the MQTT broker mode (#2388) from the mosquitto.conf mounted into the running mqtt container: "persistence"
     (no dynamic-security plugin, persistence true in /mosquitto/data/) or "dynamic-security". Static password or
     ACL files, include_dir, an unknown plugin or persistence off refuse: the restore check would not verify them;
   * template defaults for the rest. A missing or ambiguous value refuses;
5. install the scripts and units root:root (0755 scripts, 0644 data and units), write the config 0600 root:root.
   An identical file is left alone; a differing existing config is first backed up next to it, and its owner-set
   offdevice_copy is kept. systemctl daemon-reload only when a unit file changed;
6. systemd-analyze verify the units, then the orchestrator --plan (captures, restores and deletes nothing);
7. print one verdict line, BACKUP_LITE_INSTALLED_OK or BACKUP_LITE_INSTALL_REFUSED <reason>, and the next commands.

It never enables or starts the timer or the service, never stops or changes a container and reads no secret: Docker
is used with ps and inspect only, through format templates that return the named fields. The restore check needs no
password (#2376). Every host interaction goes through ``Host``, so tests replace Docker, systemd and the file system.
"""
from __future__ import annotations

import argparse
import contextlib
import hashlib
import ipaddress
import json
import os
import re
import socket
import stat
import subprocess
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

EXIT_OK, EXIT_REFUSED = 0, 78
MiB = 1024**2

LIB_DIR = "/usr/local/lib/nexolab-dr"
UNIT_DIR = "/etc/systemd/system"
CONFIG_PATH = "/etc/nexolab/backup-lite.json"
DEFAULT_DR_CONFIG = "/etc/nexolab/dr-backup.json"
DR_UNIT = "nexolab-dr-backup.service"
PYTHON = "/usr/bin/python3"  # the interpreter of the unit's ExecStart

SUMS = "SHA256SUMS"
SOURCE_COMMIT = "SOURCE_COMMIT"
SELF = "install-backup-lite.py"
TEMPLATE = "nexolab-backup-lite.example.json"
ORCHESTRATOR = "nexolab-backup-lite.py"
SERVICE = "nexolab-backup-lite.service"
TIMER = "nexolab-backup-lite.timer"
# #2405: started by hand only, for a release rehearsal; never enabled, no timer
REHEARSAL_SERVICE = "nexolab-backup-lite-rehearsal.service"
# (package file, target directory, mode); every target is owned by root:root.
INSTALL = (
    (ORCHESTRATOR, LIB_DIR, 0o755),
    ("nexolab-dr-isolated-restore.py", LIB_DIR, 0o755),
    ("nexolab-dr-offdevice-copy.py", LIB_DIR, 0o755),
    ("object-storage-s3.py", LIB_DIR, 0o755),
    ("disaster-recovery-domain-counts.sql", LIB_DIR, 0o644),
    ("disaster-recovery-assets.json", LIB_DIR, 0o644),
    (SERVICE, UNIT_DIR, 0o644),
    (TIMER, UNIT_DIR, 0o644),
    (REHEARSAL_SERVICE, UNIT_DIR, 0o644),
)
# Installed by DR-A (#1786); only compared, never written.
DR_A_TOOLS = ("nexolab-dr-scheduled-backup.py", "nexolab-dr-stream.py", "nexolab-volume-archive.py")
# Kept in the package for a later owner step, never installed here: the optional off-device copy drop-in.
PACKAGE_ONLY = ("20-offdevice-copy.conf",)
REQUIRED = frozenset({name for name, _, _ in INSTALL} | set(DR_A_TOOLS) | set(PACKAGE_ONLY)
                     | {TEMPLATE, SELF, SOURCE_COMMIT})
IMAGE_ROLES = ("telemetry", "postgres", "object_storage", "mqtt")

COMPOSE_PROJECT = "nexolab-central"
# restore image role -> compose service of the running production container (infrastructure/compose/
# compose.central.yaml). The object storage service keeps its historical key "minio" and runs VersityGW.
SERVICES = {"telemetry": "telemetry-service", "postgres": "postgres", "object_storage": "minio", "mqtt": "mqtt"}
INSPECT_FORMAT = (
    '{"name":{{json .Name}},"image_ref":{{json .Config.Image}},"image_id":{{json .Image}},'
    '"running":{{json .State.Running}},'
    '"project":{{json (index .Config.Labels "com.docker.compose.project")}},'
    '"service":{{json (index .Config.Labels "com.docker.compose.service")}}}'
)
# #2388: the host path of the config file mounted at /mosquitto/config/mosquitto.conf (one JSON string per mount).
MQTT_CONFIG_DESTINATION = "/mosquitto/config/mosquitto.conf"
MQTT_CONFIG_FORMAT = ('{{range .Mounts}}{{if eq .Destination "' + MQTT_CONFIG_DESTINATION + '"}}{{json .Source}}'
                      '{{println}}{{end}}{{end}}')
# The NEXOLAB dynamic-security image (infrastructure/mqtt/dynamic-security) bakes its config into the image instead of
# mounting it; it is recognised by its fixed entrypoint and command (#2388 review).
MQTT_IMAGE_FORMAT = '{"entrypoint":{{json .Config.Entrypoint}},"cmd":{{json .Config.Cmd}}}'
DYNSEC_IMAGE_ENTRYPOINT = ["/usr/local/bin/nexolab-mqtt-entrypoint"]
DYNSEC_IMAGE_CMD = ["/usr/sbin/mosquitto", "-c", MQTT_CONFIG_DESTINATION]
MQTT_DATA = "/mosquitto/data"
MQTT_KNOWN_DIRECTIVES = frozenset({
    "persistence", "persistence_location", "persistence_file", "autosave_interval", "autosave_on_changes",
    "persistent_client_expiration", "log_dest", "log_type", "log_timestamp", "log_timestamp_format",
    "connection_messages", "listener", "allow_anonymous", "per_listener_settings", "socket_domain", "protocol",
    "max_packet_size", "max_queued_messages", "max_queued_bytes", "max_inflight_messages", "max_inflight_bytes",
    "max_connections", "max_keepalive", "message_size_limit", "retain_available", "set_tcp_nodelay", "sys_interval",
    "upgrade_outgoing_qos", "queue_qos0_messages", "user", "plugin", "global_plugin", "allow_zero_length_clientid",
})
# #2391: production settings copied to the restored telemetry service (only these entries leave the daemon)
TELEMETRY_SETTINGS = {"EQUIPMENT_IMAGE_MAX_BYTES": (1024, 50 * 1024 * 1024)}
SETTING_FORMAT = ('{{range .Config.Env}}{{if eq (index (split . "=") 0) "%s"}}{{println .}}'
                  '{{end}}{{end}}')
# Only the OBJECT_STORAGE_BUCKET entry leaves the Docker daemon; no other environment value is read.
BUCKET_FORMAT = ('{{range .Config.Env}}{{if eq (index (split . "=") 0) "OBJECT_STORAGE_BUCKET"}}{{println .}}'
                 '{{end}}{{end}}')

HEX64 = re.compile(r"^[0-9a-f]{64}$")
SUMS_LINE = re.compile(r"^([0-9a-f]{64}) [ *]([A-Za-z0-9][A-Za-z0-9._-]*)$")
COMMIT = re.compile(r"^[0-9a-f]{40}$")
IMAGE_ID = re.compile(r"^sha256:[0-9a-f]{64}$")
IMAGE_REF = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,254}$")
PG_IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,62}$")
BUCKET = re.compile(r"^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$")
HOSTNAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$")
# Container and loopback plumbing; every other interface address of this host counts as a production address.
PLUMBING = re.compile(r"^(lo|docker\d*|br-[0-9a-f]+|veth.*)$")
EXEC_CONFIG = re.compile(r"--config[= ](\S+)")

NEXT_FIRST_RUN = "sudo systemctl start nexolab-backup-lite.service"
NEXT_JOURNAL = "sudo journalctl -u nexolab-backup-lite.service -o cat --no-pager | tail -n 40"
NEXT_TIMER = "sudo systemctl enable --now nexolab-backup-lite.timer"


class Refused(Exception):
    """The installation stops; the verdict names ``code``."""

    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(f"{code} {detail}".strip())
        self.code = code
        self.detail = detail


@dataclass(frozen=True)
class Result:
    returncode: int
    stdout: str
    stderr: str


def run_command(argv: list[str], timeout: int) -> Result:
    """One host command with a minimal environment and no stdin."""
    env = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8"}
    try:
        done = subprocess.run(argv, stdin=subprocess.DEVNULL, capture_output=True, text=True, errors="replace",
                              timeout=timeout, env=env, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        return Result(127, "", type(exc).__name__)
    return Result(done.returncode, done.stdout, done.stderr)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _print(line: str) -> None:
    print(line, flush=True)


@dataclass
class Host:
    """Everything the installer touches. ``root`` stands in for ``/`` in tests."""

    root: Path = Path("/")
    run: Callable[[list[str], int], Result] = run_command
    euid: Callable[[], int] = os.geteuid
    chown: Callable[[int, int, int], None] = os.fchown
    hostname: Callable[[], str] = socket.gethostname
    now: Callable[[], datetime] = _utc_now
    out: Callable[[str], None] = _print
    uid: int = 0
    gid: int = 0

    def path(self, absolute: str) -> Path:
        return self.root.joinpath(absolute.lstrip("/"))


# ----------------------------------------------------------------- files


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def read_regular(path: Path, limit: int = 64 * MiB) -> bytes:
    """A regular file, never through a symlink. FileNotFoundError passes through."""
    meta = path.lstat()
    if not stat.S_ISREG(meta.st_mode) or meta.st_size > limit:
        raise ValueError(f"{path.name} is not a regular file within {limit} bytes")
    descriptor = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
    with os.fdopen(descriptor, "rb") as handle:
        return handle.read()


def write_atomic(host: Host, target: Path, data: bytes, mode: int) -> None:
    """Temporary file in the target directory, root:root and ``mode`` before any byte, fsync, rename."""
    temporary = target.with_name(f".{target.name}.install-{os.getpid()}.tmp")
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            host.chown(handle.fileno(), host.uid, host.gid)
            os.fchmod(handle.fileno(), mode)
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, target)
    except BaseException:
        with contextlib.suppress(FileNotFoundError):
            temporary.unlink()  # only the exact temporary file created above
        raise


def write_exclusive(host: Host, target: Path, data: bytes, mode: int) -> None:
    descriptor = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)
    with os.fdopen(descriptor, "wb") as handle:
        host.chown(handle.fileno(), host.uid, host.gid)
        os.fchmod(handle.fileno(), mode)
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())


def same_file(host: Host, target: Path, data: bytes, mode: int) -> bool | None:
    """None: absent. True: identical bytes, mode and owner. False: present and different."""
    try:
        meta = target.lstat()
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(meta.st_mode):
        raise Refused("TARGET_NOT_A_FILE", f"{target} exists and is not a regular file; nothing replaced it")
    return (stat.S_IMODE(meta.st_mode) == mode and (meta.st_uid, meta.st_gid) == (host.uid, host.gid)
            and read_regular(target) == data)


def install_file(host: Host, data: bytes, target: Path, mode: int) -> str:
    if not target.parent.is_dir():
        raise Refused("TARGET_DIRECTORY_MISSING", f"{target.parent} does not exist (DR-A installs it)")
    state = same_file(host, target, data, mode)
    if state is True:
        return "unchanged"
    write_atomic(host, target, data, mode)
    return "installed" if state is None else "replaced"


# ----------------------------------------------------------------- 1. package


def verify_package(package: Path, sums_sha256: str) -> tuple[dict[str, bytes], str]:
    if not HEX64.fullmatch(sums_sha256 or ""):
        raise Refused("SUMS_HASH_INVALID", "--sums-sha256 must be the 64 lowercase hex SHA-256 of SHA256SUMS")
    try:
        sums = read_regular(package / SUMS, MiB)
    except (OSError, ValueError) as exc:
        raise Refused("SUMS_MISSING", f"{package / SUMS}: {type(exc).__name__}") from exc
    if sha256(sums) != sums_sha256:
        raise Refused("SUMS_MISMATCH", "SHA256SUMS does not have the pinned hash; use the package as delivered")
    listed: dict[str, str] = {}
    try:
        lines = sums.decode("ascii").splitlines()
    except UnicodeDecodeError as exc:
        raise Refused("SUMS_MALFORMED", "SHA256SUMS is not ASCII") from exc
    for number, line in enumerate(lines, 1):
        match = SUMS_LINE.fullmatch(line)
        if match is None:
            raise Refused("SUMS_MALFORMED", f"SHA256SUMS line {number} is not '<sha256>  <file>'")
        digest, name = match.groups()
        if name in listed or name == SUMS:
            raise Refused("SUMS_MALFORMED", f"SHA256SUMS lists {name} twice or lists itself")
        listed[name] = digest
    with os.scandir(package) as entries:
        present = {entry.name for entry in entries} - {SUMS}
    unlisted = sorted(present - set(listed))
    if unlisted:
        raise Refused("PACKAGE_UNLISTED_FILE", "not in SHA256SUMS: " + ", ".join(unlisted))
    missing = sorted((set(listed) - present) | (REQUIRED - set(listed)))
    if missing:
        raise Refused("PACKAGE_FILE_MISSING", ", ".join(missing))
    files: dict[str, bytes] = {}
    for name, digest in sorted(listed.items()):
        try:
            data = read_regular(package / name)
        except (OSError, ValueError) as exc:
            raise Refused("PACKAGE_FILE_INVALID", f"{name}: {exc}") from exc
        if sha256(data) != digest:
            raise Refused("CHECKSUM_MISMATCH", f"{name} does not match SHA256SUMS")
        files[name] = data
    commit = files[SOURCE_COMMIT].decode("ascii", "replace").strip()
    if not COMMIT.fullmatch(commit):
        raise Refused("SOURCE_COMMIT_INVALID", "SOURCE_COMMIT is not a 40-hex commit")
    return files, commit


# ----------------------------------------------------------------- 2./3. host state


def check_dr_a(host: Host, files: dict[str, bytes]) -> None:
    for name in DR_A_TOOLS:
        installed = host.path(LIB_DIR) / name
        try:
            data = read_regular(installed)
        except FileNotFoundError:
            raise Refused("DR_A_NOT_INSTALLED", f"{LIB_DIR}/{name} is missing; install DR-A first "
                                                "(docs/operations/dr-site-activation-1428.md)") from None
        except (OSError, ValueError) as exc:
            raise Refused("DR_A_TOOL_INVALID", f"{LIB_DIR}/{name}: {exc}") from exc
        if data != files[name]:
            raise Refused("DR_A_TOOL_DIFFERS", f"{LIB_DIR}/{name} is not byte-identical to the package copy; "
                                               "use the package built from the commit DR-A was installed from")


def check_not_running(host: Host) -> None:
    state = host.run(["systemctl", "is-active", SERVICE], 30).stdout.strip()
    if state in ("active", "activating", "deactivating", "reloading"):
        raise Refused("BACKUP_LITE_RUNNING", f"{SERVICE} is {state}; re-run after it has ended")


def dr_config_path(host: Host) -> str:
    """The --config of the installed nexolab-dr-backup.service; drop-ins override the unit (ExecStart= resets)."""
    unit = host.path(UNIT_DIR) / DR_UNIT
    dropins = host.path(UNIT_DIR) / f"{DR_UNIT}.d"
    sources = [unit] + (sorted(p for p in dropins.iterdir() if p.name.endswith(".conf")) if dropins.is_dir() else [])
    exec_start: str | None = None
    for source in sources:
        if not source.is_file():
            continue
        for line in source.read_text(encoding="utf-8", errors="replace").splitlines():
            line = line.strip()
            if line.startswith("ExecStart="):
                exec_start = line[len("ExecStart="):].strip() or None
    if exec_start is None:
        return DEFAULT_DR_CONFIG
    found = EXEC_CONFIG.findall(exec_start)
    if len(found) != 1 or not found[0].startswith("/"):
        raise Refused("DR_CONFIG_AMBIGUOUS", f"{DR_UNIT} ExecStart does not name exactly one absolute --config")
    return found[0]


def read_dr_config(host: Host, path: str, backup_dir: str) -> dict[str, str]:
    """Validates the DR-A config (never the key) and returns the PostgreSQL user and database of its pg_dump."""
    try:
        raw = json.loads(read_regular(host.path(path), MiB).decode("utf-8"))
    except FileNotFoundError:
        raise Refused("DR_CONFIG_MISSING", f"{path} does not exist; install DR-A first "
                                           "(docs/operations/dr-site-activation-1428.md)") from None
    except (OSError, ValueError) as exc:
        raise Refused("DR_CONFIG_INVALID", f"{path}: {type(exc).__name__}") from exc
    if not isinstance(raw, dict) or raw.get("schema_version") != 1 or raw.get("kind") != "nexolab-dr-scheduled-backup":
        raise Refused("DR_CONFIG_INVALID", f"{path} is not a #1630 nexolab-dr-scheduled-backup config")
    if raw.get("output_dir") != backup_dir:
        raise Refused("DR_OUTPUT_DIR_MISMATCH", f"{path} writes to {raw.get('output_dir')!r}; the Backup Lite unit "
                                                f"may only write {backup_dir}")
    key_file = raw.get("key_file")
    if not isinstance(key_file, str) or not key_file.startswith("/"):
        raise Refused("DR_CONFIG_INVALID", f"{path} names no absolute key_file")
    try:
        key_meta = host.path(key_file).lstat()  # existence only; the key is never opened
    except FileNotFoundError:
        raise Refused("DR_KEY_MISSING", f"{key_file} does not exist") from None
    if not stat.S_ISREG(key_meta.st_mode):
        raise Refused("DR_KEY_MISSING", f"{key_file} is not a regular file")
    stores = [s for s in raw.get("stores") or [] if isinstance(s, dict) and s.get("id") == "postgresql"]
    argv = stores[0].get("argv") if len(stores) == 1 else None
    try:
        user, database = argv[argv.index("-U") + 1], argv[argv.index("-d") + 1]  # type: ignore[index, union-attr]
    except (AttributeError, IndexError, TypeError, ValueError):
        raise Refused("POSTGRES_IDENT_MISSING", f"{path} has no single postgresql pg_dump with -U and -d") from None
    if not (isinstance(user, str) and PG_IDENT.fullmatch(user) and isinstance(database, str)
            and PG_IDENT.fullmatch(database)):
        raise Refused("POSTGRES_IDENT_INVALID", "the pg_dump user or database is not a simple identifier")
    return {"user": user, "database": database}


def running_images(host: Host) -> dict[str, dict[str, str]]:
    listed = host.run(["docker", "ps", "--no-trunc", "--quiet", "--filter",
                       f"label=com.docker.compose.project={COMPOSE_PROJECT}"], 60)
    if listed.returncode != 0:
        raise Refused("DOCKER_UNAVAILABLE", listed.stderr.strip()[-200:] or f"docker ps exited {listed.returncode}")
    ids = listed.stdout.split()
    rows: list[dict[str, Any]] = []
    if ids:
        inspected = host.run(["docker", "inspect", "--type", "container", "--format", INSPECT_FORMAT, "--", *ids], 60)
        if inspected.returncode != 0:
            raise Refused("DOCKER_INSPECT_FAILED", inspected.stderr.strip()[-200:])
        try:
            rows = [json.loads(line) for line in inspected.stdout.splitlines() if line.strip()]
        except ValueError as exc:
            raise Refused("DOCKER_INSPECT_FAILED", "unexpected docker inspect output") from exc
    images: dict[str, dict[str, str]] = {}
    for role, service in SERVICES.items():
        matches = [r for r in rows if isinstance(r, dict) and r.get("project") == COMPOSE_PROJECT
                   and r.get("service") == service and r.get("running") is True]
        names = sorted(str(r.get("name") or "").lstrip("/") for r in matches)
        if not matches:
            raise Refused("CONTAINER_MISSING", f"no running {COMPOSE_PROJECT} '{service}' container "
                                               f"(expected {COMPOSE_PROJECT}-{service}-1)")
        if len(matches) > 1:
            raise Refused("CONTAINER_AMBIGUOUS", f"{len(matches)} running '{service}' containers: {', '.join(names)}")
        tag, image_id = matches[0].get("image_ref"), matches[0].get("image_id")
        if not isinstance(image_id, str) or not IMAGE_ID.fullmatch(image_id):
            raise Refused("IMAGE_ID_INVALID", f"{names[0]} has no sha256 image id")
        resolved = host.run(["docker", "image", "inspect", "--format", "{{.Id}}", "--", image_id], 60)
        if resolved.returncode != 0 or resolved.stdout.strip() != image_id:
            raise Refused("IMAGE_ID_UNAVAILABLE", f"the image {names[0]} runs ({image_id[:19]}...) is not in the "
                                                  "local image store")
        # The running image itself, by its immutable id. A tag (here only for the record) may already name another
        # image, for example after `docker load` of a release bundle re-pointed postgres:16-alpine (2026-12-13).
        images[role] = {"container": names[0], "reference": image_id, "id": image_id,
                        "tag": tag if isinstance(tag, str) and IMAGE_REF.fullmatch(tag) else ""}
    return images


def object_storage_bucket(host: Host, telemetry_container: str, default: str) -> str:
    result = host.run(["docker", "inspect", "--type", "container", "--format", BUCKET_FORMAT, "--",
                       telemetry_container], 60)
    if result.returncode != 0:
        raise Refused("DOCKER_INSPECT_FAILED", result.stderr.strip()[-200:])
    values = sorted({line.split("=", 1)[1] for line in result.stdout.splitlines()
                     if line.startswith("OBJECT_STORAGE_BUCKET=")})
    if not values:
        return default
    if len(values) > 1 or not BUCKET.fullmatch(values[0]):
        raise Refused("BUCKET_AMBIGUOUS", f"{telemetry_container} OBJECT_STORAGE_BUCKET is not one valid bucket name")
    return values[0]


def mqtt_broker(host: Host, container: str) -> dict[str, str]:
    """#2388: how the running central broker keeps its state, read from its mounted mosquitto.conf. The restore
    check verifies exactly that; it is never inferred from a backup."""
    result = host.run(["docker", "inspect", "--type", "container", "--format", MQTT_CONFIG_FORMAT, "--", container], 60)
    if result.returncode != 0:
        raise Refused("DOCKER_INSPECT_FAILED", result.stderr.strip()[-200:])
    try:
        sources = [json.loads(line) for line in result.stdout.splitlines() if line.strip()]
    except ValueError as exc:
        raise Refused("DOCKER_INSPECT_FAILED", "unexpected docker inspect output") from exc
    if not sources and baked_dynamic_security(host, container):
        return {"broker": "dynamic-security"}
    if len(sources) != 1 or not isinstance(sources[0], str) or not sources[0].startswith("/"):
        raise Refused("MQTT_CONFIG_UNKNOWN", f"{container} has no single {MQTT_CONFIG_DESTINATION} bind mount and "
                                             "is not the NEXOLAB dynamic-security image")
    try:
        text = read_regular(host.path(sources[0]), MiB).decode("utf-8")
    except (OSError, ValueError, UnicodeError) as exc:
        raise Refused("MQTT_CONFIG_UNREADABLE", f"{sources[0]}: {type(exc).__name__}") from None
    return parse_mosquitto_config(text)


def baked_dynamic_security(host: Host, container: str) -> bool:
    """The reference broker (compose.central-mqtt-security.yaml) runs the NEXOLAB dynamic-security image, whose
    mosquitto.conf is baked in (infrastructure/mqtt/dynamic-security/Dockerfile) and loads the plugin."""
    result = host.run(["docker", "inspect", "--type", "container", "--format", MQTT_IMAGE_FORMAT, "--", container], 60)
    if result.returncode != 0:
        raise Refused("DOCKER_INSPECT_FAILED", result.stderr.strip()[-200:])
    try:
        config = json.loads(result.stdout.strip() or "null")
    except ValueError as exc:
        raise Refused("DOCKER_INSPECT_FAILED", "unexpected docker inspect output") from exc
    return isinstance(config, dict) and config.get("entrypoint") == DYNSEC_IMAGE_ENTRYPOINT \
        and config.get("cmd") == DYNSEC_IMAGE_CMD


def parse_mosquitto_config(text: str) -> dict[str, str]:
    directives: list[tuple[str, str]] = []
    for line in text.splitlines():
        stripped = line.strip()
        if stripped and not stripped.startswith("#"):
            key, _, value = stripped.partition(" ")
            directives.append((key, value.strip()))
    keys = {key for key, _ in directives}
    last = {key: value for key, value in directives}
    # Only directives whose effect the restore check covers. Anything else (include_dir, static credential or ACL
    # files, TLS files, bridges, an auth plugin) lives outside the captured data volume or changes what it holds,
    # so the installer refuses instead of guessing.
    unknown = sorted(key for key in keys if key not in MQTT_KNOWN_DIRECTIVES and not key.startswith("plugin_opt_"))
    if unknown:
        raise Refused("MQTT_TOPOLOGY_UNSUPPORTED", f"directive(s) the restore check does not cover: {', '.join(unknown)}")
    plugins = [value for key, value in directives if key in ("plugin", "global_plugin")]
    if plugins:
        if len(plugins) == 1 and "dynamic_security" in plugins[0] and last.get("plugin_opt_config_file", "") \
                .startswith(MQTT_DATA + "/"):
            return {"broker": "dynamic-security"}
        raise Refused("MQTT_TOPOLOGY_UNSUPPORTED", "a plugin other than dynamic security with its file in "
                                                   f"{MQTT_DATA}/")
    if last.get("persistence", "").lower() != "true":
        raise Refused("MQTT_TOPOLOGY_UNSUPPORTED", "persistence is off: the captured store holds no broker state "
                                                   "for the restore check to verify")
    if last.get("persistence_location", "").rstrip("/") != MQTT_DATA:
        raise Refused("MQTT_TOPOLOGY_UNSUPPORTED", f"persistence_location is not {MQTT_DATA}/ (the captured volume)")
    name = last.get("persistence_file", "mosquitto.db")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}", name):
        raise Refused("MQTT_TOPOLOGY_UNSUPPORTED", "persistence_file is not a plain file name")
    return {"broker": "persistence", "persistence_file": name}


def telemetry_settings(host: Host, telemetry_container: str) -> dict[str, int]:
    """#2391: the allow-listed production settings of the running telemetry service, one env entry each."""
    settings: dict[str, int] = {}
    for key, (low, high) in TELEMETRY_SETTINGS.items():
        result = host.run(["docker", "inspect", "--type", "container", "--format", SETTING_FORMAT % key, "--",
                           telemetry_container], 60)
        if result.returncode != 0:
            raise Refused("DOCKER_INSPECT_FAILED", result.stderr.strip()[-200:])
        values = sorted({line.split("=", 1)[1] for line in result.stdout.splitlines() if line.startswith(key + "=")})
        if not values:
            continue  # unset in production: the application default applies to the restored service as well
        if len(values) > 1 or not values[0].isdigit() or not low <= int(values[0]) <= high:
            raise Refused("TELEMETRY_SETTING_INVALID", f"{telemetry_container} {key} is not one integer in "
                                                       f"{low}..{high}")
        settings[key] = int(values[0])
    return settings


def production_hosts(host: Host) -> list[str]:
    result = host.run(["ip", "-j", "address", "show", "scope", "global"], 30)
    try:
        interfaces = json.loads(result.stdout or "null") if result.returncode == 0 else None
    except ValueError:
        interfaces = None
    if not isinstance(interfaces, list):
        raise Refused("HOST_ADDRESSES_UNAVAILABLE", "ip -j address show scope global failed")
    addresses: set[ipaddress.IPv4Address | ipaddress.IPv6Address] = set()
    for interface in interfaces:
        if not isinstance(interface, dict) or PLUMBING.fullmatch(str(interface.get("ifname", ""))):
            continue
        for item in interface.get("addr_info") or []:
            if not isinstance(item, dict) or item.get("scope") != "global" or any(
                    item.get(flag) for flag in ("temporary", "deprecated", "tentative")):
                continue  # privacy addresses change by themselves; a re-run must give the same config
            with contextlib.suppress(ValueError):
                address = ipaddress.ip_address(str(item.get("local")))
                if not (address.is_loopback or address.is_link_local or address.is_unspecified):
                    addresses.add(address)
    if not addresses:
        raise Refused("HOST_ADDRESS_MISSING", "no global address on a host interface (ip -j address)")
    name = host.hostname().strip()
    ordered = [str(a) for a in sorted(addresses, key=lambda a: (a.version, int(a)))]
    return ([name] if HOSTNAME.fullmatch(name) else []) + ordered


# ----------------------------------------------------------------- 4. config


def load_template(files: dict[str, bytes]) -> dict[str, Any]:
    try:
        template = json.loads(files[TEMPLATE].decode("utf-8"))
    except ValueError as exc:
        raise Refused("TEMPLATE_INVALID", f"{TEMPLATE} is not JSON") from exc
    restore = template.get("restore") if isinstance(template, dict) else None
    if (not isinstance(restore, dict) or template.get("kind") != "nexolab-backup-lite"
            or not isinstance(template.get("backup_dir"), str) or set(restore.get("images") or {}) != set(IMAGE_ROLES)):
        raise Refused("TEMPLATE_INVALID", f"{TEMPLATE} is not a Backup Lite template")
    return template


def existing_config(host: Host) -> dict[str, Any] | None:
    try:
        value = json.loads(read_regular(host.path(CONFIG_PATH), MiB).decode("utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError):
        return None  # unreadable: backed up and replaced as a whole
    return value if isinstance(value, dict) else None


def derive_config(template: dict[str, Any], *, commit: str, dr_config: str, postgres: dict[str, str],
                  images: dict[str, dict[str, str]], bucket: str, hosts: list[str],
                  existing: dict[str, Any] | None, mqtt: dict[str, str],
                  settings: dict[str, int] | None = None) -> dict[str, Any]:
    config = json.loads(json.dumps(template))  # deep copy, template key order kept
    config["_comment"] = (f"#2376 written by install-backup-lite.py from the running host (source commit {commit}). "
                          "Re-run the installer after a release that changes an image. The only hand-set key it "
                          "keeps is offdevice_copy.")
    config["dr_config"] = dr_config
    restore = config["restore"]
    restore["images"] = {role: images[role]["reference"] for role in restore["images"]}
    restore["approved_image_ids"] = list(dict.fromkeys(images[role]["id"] for role in IMAGE_ROLES))
    restore["production_hosts"] = hosts
    restore["postgres"] = dict(postgres)
    restore["object_storage"] = {**(restore.get("object_storage") or {}), "bucket": bucket}
    restore["mqtt"] = dict(mqtt)  # #2388: derived from the running broker, never from the template
    restore["telemetry_settings"] = dict(settings or {})  # #2391: derived from the running telemetry service
    restore.pop("local_auth", None)  # #2376: no restore-check password
    if existing is not None and isinstance(existing.get("offdevice_copy"), dict):
        config["offdevice_copy"] = existing["offdevice_copy"]  # an owner decision (enrolled medium), kept
    if "CONFIRM-" in json.dumps(config):
        raise Refused("UNRESOLVED_VALUE", "a CONFIRM- value is left in the derived config")
    return config


def write_config(host: Host, data: bytes) -> str:
    target = host.path(CONFIG_PATH)
    if not target.parent.is_dir():
        raise Refused("TARGET_DIRECTORY_MISSING", f"{target.parent} does not exist (DR-A creates it)")
    state = same_file(host, target, data, 0o600)
    if state is True:
        return "unchanged"
    if state is False:
        old = read_regular(target, MiB)
        if old != data:
            stamp = host.now().astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
            backup = target.with_name(f"{target.name}.{stamp}.bak")
            counter = 1
            while backup.exists() or backup.is_symlink():
                backup = target.with_name(f"{target.name}.{stamp}-{counter}.bak")
                counter += 1
            write_exclusive(host, backup, old, 0o600)
            write_atomic(host, target, data, 0o600)
            return f"replaced (previous config kept as {CONFIG_PATH.rsplit('/', 1)[0]}/{backup.name})"
    write_atomic(host, target, data, 0o600)
    return "written" if state is None else "permissions corrected"


# ----------------------------------------------------------------- 6. verification


def last_json(text: str) -> dict[str, Any]:
    for line in reversed((text or "").strip().splitlines()):
        with contextlib.suppress(ValueError):
            value = json.loads(line.strip())
            if isinstance(value, dict):
                return value
    return {}


def verify_units(host: Host) -> None:
    units = [str(host.path(UNIT_DIR) / SERVICE), str(host.path(UNIT_DIR) / TIMER),
             str(host.path(UNIT_DIR) / REHEARSAL_SERVICE)]
    result = host.run(["systemd-analyze", "verify", *units], 120)
    if result.returncode != 0:
        tail = " | ".join(line.strip() for line in (result.stderr or result.stdout).strip().splitlines()[-3:])
        raise Refused("SYSTEMD_VERIFY_FAILED", tail[-300:] or f"exit {result.returncode}")


def run_plan(host: Host) -> dict[str, Any]:
    argv = [PYTHON, "-I", "-B", str(host.path(LIB_DIR) / ORCHESTRATOR), "--config", str(host.path(CONFIG_PATH)),
            "--plan"]
    result = host.run(argv, 900)
    event = last_json(result.stdout)
    if result.returncode != 0 or event.get("status") != "PLAN_OK":
        reason = event.get("reason") or event.get("status") or f"exit {result.returncode}"
        raise Refused("PLAN_BLOCKED", str(reason)[:300])
    return event


# ----------------------------------------------------------------- orchestration


def install(package: Path, sums_sha256: str, host: Host) -> int:
    changed: list[str] = []
    commit = ""
    try:
        if host.euid() != 0:
            raise Refused("RUN_AS_ROOT", "run it with sudo: it installs root-owned files and reads Docker")
        files, commit = verify_package(package, sums_sha256)
        host.out(f"PACKAGE_VERIFIED files={len(files)} source_commit={commit}")
        check_dr_a(host, files)
        host.out(f"DR_A_TOOLS_IDENTICAL {' '.join(DR_A_TOOLS)}")
        check_not_running(host)
        template = load_template(files)
        dr_config = dr_config_path(host)
        postgres = read_dr_config(host, dr_config, str(template.get("backup_dir")))
        host.out(f"DR_CONFIG {dr_config} postgres={postgres['user']}/{postgres['database']}")
        images = running_images(host)
        for role in IMAGE_ROLES:
            item = images[role]
            host.out(f"IMAGE {role} {item['id']} tag={item['tag'] or '-'} ({item['container']})")
        default_bucket = str((template["restore"].get("object_storage") or {}).get("bucket", ""))
        bucket = object_storage_bucket(host, images["telemetry"]["container"], default_bucket)
        hosts = production_hosts(host)
        host.out(f"PRODUCTION_HOSTS {' '.join(hosts)}")
        mqtt = mqtt_broker(host, images["mqtt"]["container"])
        host.out("MQTT_BROKER " + " ".join(f"{key}={value}" for key, value in mqtt.items()))
        settings = telemetry_settings(host, images["telemetry"]["container"])
        host.out("TELEMETRY_SETTINGS " + (" ".join(f"{key}={value}" for key, value in settings.items())
                                          or "application defaults"))
        config = derive_config(template, commit=commit, dr_config=dr_config, postgres=postgres, images=images,
                               bucket=bucket, hosts=hosts, existing=existing_config(host), mqtt=mqtt,
                               settings=settings)
        if "offdevice_copy" in config:
            host.out("KEPT offdevice_copy from the existing config")
        data = (json.dumps(config, indent=2) + "\n").encode("utf-8")
        # Host changes start here; everything above only read.
        unit_changed = False
        for name, directory, mode in INSTALL:
            state = install_file(host, files[name], host.path(directory) / name, mode)
            host.out(f"FILE_{state.upper()} {directory}/{name} {mode:04o} root:root")
            if state != "unchanged":
                changed.append(f"{directory}/{name}")
                unit_changed = unit_changed or directory == UNIT_DIR
        config_state = write_config(host, data)
        if config_state != "unchanged":
            changed.append(CONFIG_PATH)
        host.out(f"CONFIG {config_state} {CONFIG_PATH} 0600 root:root")
        if unit_changed:
            reload = host.run(["systemctl", "daemon-reload"], 120)
            if reload.returncode != 0:
                raise Refused("DAEMON_RELOAD_FAILED", reload.stderr.strip()[-200:])
            host.out("SYSTEMD_DAEMON_RELOADED (no unit enabled or started)")
        verify_units(host)
        host.out("UNITS_VERIFIED systemd-analyze verify")
        plan = run_plan(host)
        host.out(f"PLAN_OK free_bytes={plan.get('free_bytes')} keep_verified={plan.get('keep_verified')} "
                 "(nothing captured, restored or deleted)")
    except Refused as exc:
        host.out(f"BACKUP_LITE_INSTALL_REFUSED {exc.code} {exc.detail}".rstrip())
        host.out("Nothing was enabled or started. " + ("Changed before the refusal: " + ", ".join(changed)
                                                         if changed else "No file was changed."))
        return EXIT_REFUSED
    except (OSError, ValueError, KeyError, TypeError) as exc:
        host.out(f"BACKUP_LITE_INSTALL_REFUSED UNEXPECTED_ERROR {type(exc).__name__}: {str(exc)[:200]}")
        host.out("Nothing was enabled or started. " + ("Changed before the refusal: " + ", ".join(changed)
                                                         if changed else "No file was changed."))
        return EXIT_REFUSED
    host.out(f"BACKUP_LITE_INSTALLED_OK source_commit={commit} config={CONFIG_PATH} files_changed={len(changed)} "
             "service=not-started timer=not-enabled")
    host.out(f"NEXT first manual run (owner, once; minutes): {NEXT_FIRST_RUN}")
    host.out(f"THEN confirm it ended with \"status\": \"VERIFIED\": {NEXT_JOURNAL}")
    host.out(f"LATER a separate owner decision, only after a VERIFIED first run: {NEXT_TIMER}")
    return EXIT_OK


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--sums-sha256", required=True,
                        help="the SHA-256 of this package's SHA256SUMS, as given with the package")
    args = parser.parse_args(argv)
    return install(Path(__file__).resolve().parent, args.sums_sha256, Host())


if __name__ == "__main__":
    raise SystemExit(main())
