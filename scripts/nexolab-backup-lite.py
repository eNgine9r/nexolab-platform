#!/usr/bin/env python3
"""#2360 Backup Lite: nightly capture, stream authentication, same-host restore check and verified retention.

One run (root, under systemd, one at a time):
1. capture with the existing #1630 tool and the existing DR config. Only ``lock_file`` is moved into
   this unit's runtime directory, because ``ProtectSystem=strict`` keeps ``/run`` read-only;
2. authenticate the whole stream with the key file (``nexolab-dr-stream.py verify``);
3. restore it on this host with ``nexolab-dr-isolated-restore.py`` in ``mode=local``. No restore-check
   password (#2376): the restore signs a short-lived token with the restored key for an account read from
   the restored database;
4. write ``<bundle-stem>.verified.json`` (hashes and timestamps, never the key);
5. copy it off the device with the existing #1631 tool, only when the config names a target;
6. apply retention to this runner's own sets in the backup directory;
7. write Prometheus textfile metrics.

Safety contract (enforced in code, covered by tests/test_ci_backup_lite.py):
* the orchestrator never opens the key: each step receives the key file path and reads it itself;
* any step failure keeps every existing set and exits non-zero; retention runs only after every
  earlier step passed;
* retention looks only at top-level files named like a #1630 bundle set that carry this runner's
  run record (``<stem>.backup-lite.json``). It never enters a directory (``protected/`` holds
  release backups), keeps at least ``keep_verified`` (>= 2) newest verified sets and re-hashes them
  before anything is deleted, never deletes an unverified set newer than the newest verified set,
  deletes an older set only when at least ``keep_verified`` newer verified sets exist, deletes
  file by file (never recursively) and logs every decision;
* capacity: when free space would fall below the protected reserve, the run reports and stops; it
  never deletes verified sets to make room.

A LOCAL_RESTORE_VERIFIED set is a same-host check; not off-device DR evidence (#1632).

Exit codes: 0 verified, 1 a step failed, 75 another run holds the lock, 78 blocked by
configuration, capacity or the restore resource guard.
"""
from __future__ import annotations

import argparse
import contextlib
import hashlib
import importlib.util
import json
import os
import re
import secrets
import shutil
import signal
import stat
import subprocess
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

EXIT_OK, EXIT_FAILED, EXIT_OVERLAP, EXIT_BLOCKED = 0, 1, 75, 78
# #2405: the set was verified, but the release rehearsal on its restored copy did not pass
EXIT_REHEARSAL_FAILED = 3
GiB = 1024**3
MiB = 1024**2
MIN_RESERVE_BYTES = 20 * GiB
MIN_KEEP_VERIFIED = 2
MAX_JSON_BYTES = 16 * MiB
STOP_GRACE_SECONDS = 180

CONFIG_KIND = "nexolab-backup-lite"
DR_CONFIG_KIND = "nexolab-dr-scheduled-backup"
RESTORE_CONFIG_KIND = "nexolab-dr-isolated-restore"
BACKUP_RECEIPT_KIND = "nexolab-dr-backup-receipt"
RUN_KIND = "nexolab-backup-lite-run"
VERIFIED_KIND = "nexolab-backup-lite-verified"
LOCAL_STATUS = "LOCAL_RESTORE_VERIFIED"
LOCAL_EVIDENCE_CLASS = "LOCAL_SAME_HOST_CHECK_NOT_DR_EVIDENCE"
STATEMENT = "same-host check; not off-device DR evidence (#1632)"

TOOLS_DIR = Path(__file__).resolve().parent
TOOLS = {
    "capture": "nexolab-dr-scheduled-backup.py",
    "stream": "nexolab-dr-stream.py",
    "restore": "nexolab-dr-isolated-restore.py",
    "copy": "nexolab-dr-offdevice-copy.py",
}
# Files the restore tool reads from its own directory (helper containers mount it read-only).
RESTORE_SUPPORT_FILES = ("nexolab-volume-archive.py", "object-storage-s3.py", "disaster-recovery-domain-counts.sql")
RESTORE_RECEIPT = "nexolab-dr-isolated-restore-receipt.json"
EVIDENCE_FILES = (RESTORE_RECEIPT, RESTORE_RECEIPT + ".sha256", "inventory-v2-restore-fields.json")

STEM = r"nexolab-dr-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{6}"
BUNDLE_NAME = re.compile(rf"^{STEM}\.nxs$")
SET_FILE = re.compile(
    rf"^({STEM})(\.nxs|\.receipt\.json|\.backup-lite\.json|\.local-restore\.json|\.verified\.json"
    r"|\.custody-receipt\.json)$"
)
# Deletion order: markers first, the run record (ownership) last, so an interrupted deletion leaves an
# owned remainder that the next run finishes, never an unowned bundle.
DELETE_ORDER = (".verified.json", ".local-restore.json", ".custody-receipt.json", ".nxs", ".receipt.json",
                ".backup-lite.json")
TOP_LEVEL_KEYS = frozenset({
    "schema_version", "kind", "_comment", "dr_config", "backup_dir", "lock_file", "runtime_dir", "work_root",
    "metrics_file", "reserve_free_bytes", "keep_verified", "restore", "offdevice_copy", "step_timeouts_seconds",
})
# The orchestrator owns mode, media, key, work/evidence directories and the resource prefix of the restore.
RESTORE_KEYS = frozenset({
    "images", "approved_image_ids", "production_hosts", "production_probe_ports", "internet_probes", "postgres",
    "object_storage", "local_auth", "objectives_file", "ready_timeout_seconds", "local_resources",
    "mqtt",  # #2388: the site's MQTT broker mode, derived by the installer
    "telemetry_settings",  # #2391: allow-listed production settings of the restored API, derived by the installer
})
DEFAULT_TIMEOUTS = {"capture": 7200, "authenticate": 3600, "restore": 10800, "offdevice_copy": 7200}
# #2376: the restore check uses no password; these #2360 fields are refused with a clear message.
PASSWORD_AUTH_KEYS = frozenset({"username", "password_file", "organization_id"})
VOLATILE_ROOTS = (Path("/tmp"), Path("/var/tmp"), Path("/run"), Path("/dev/shm"))


class Blocked(Exception):
    """Configuration, capacity or the restore resource guard refuses the run (exit 78)."""

    def __init__(self, message: str, status: str = "BLOCKED_CONFIG") -> None:
        super().__init__(message)
        self.status = status


class StepFailed(Exception):
    """A pipeline step failed; every existing set is kept (exit 1)."""

    def __init__(self, step: str, message: str) -> None:
        super().__init__(f"{step}: {message}")
        self.step = step


class OverlapError(Exception):
    pass


class Interrupted(Exception):
    pass


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def iso(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def parse_iso(value: Any) -> float | None:
    if not isinstance(value, str) or not value.endswith("Z"):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def sha256_file(path: Path) -> tuple[str, int]:
    digest = hashlib.sha256()
    size = 0
    with path.open("rb") as handle:
        while chunk := handle.read(1024 * 1024):
            digest.update(chunk)
            size += len(chunk)
    return digest.hexdigest(), size


def free_bytes(path: Path) -> int:
    probe = path
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    return shutil.disk_usage(probe).free


def emit(event: dict[str, Any]) -> None:
    print(json.dumps(event, sort_keys=True), flush=True)


def write_private_bytes(path: Path, data: bytes) -> None:
    temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        temporary.replace(path)
    except BaseException:
        with contextlib.suppress(FileNotFoundError):
            temporary.unlink()  # only the exact temporary file created above
        raise


def write_private_json(path: Path, payload: dict[str, Any]) -> None:
    write_private_bytes(path, json.dumps(payload, indent=2, sort_keys=True).encode("utf-8") + b"\n")


def read_json(path: Path, label: str, limit: int = MAX_JSON_BYTES) -> tuple[dict[str, Any], bytes]:
    meta = path.lstat()
    if stat.S_ISLNK(meta.st_mode) or not stat.S_ISREG(meta.st_mode) or not 0 < meta.st_size <= limit:
        raise ValueError(f"{label} is not a regular file of a valid size")
    data = path.read_bytes()
    value = json.loads(data.decode("utf-8"))
    if not isinstance(value, dict):
        raise ValueError(f"{label} is not a JSON object")
    return value, data


def last_json(text: str) -> dict[str, Any]:
    for line in reversed((text or "").strip().splitlines()):
        line = line.strip()
        if line.startswith("{"):
            with contextlib.suppress(ValueError):
                value = json.loads(line)
                if isinstance(value, dict):
                    return value
    return {}


def _reason(result: "CommandResult") -> str:
    data = last_json(result.stdout) or last_json(result.stderr)
    reason = data.get("reason") or data.get("failed_checks") or data.get("status") or "no diagnostics"
    if isinstance(reason, (dict, list)):
        reason = json.dumps(reason, sort_keys=True)
    text = f"exit {result.returncode}: {str(reason)[:300]}"
    detail = data.get("failed_detail")
    if isinstance(detail, dict) and detail:
        # #2391: the restore tool's compact detail of each failed check, so the journal alone explains a failure
        text += " detail: " + json.dumps(detail, sort_keys=True)[:1200]
    return text


# ----------------------------------------------------------------- commands


@dataclass(frozen=True)
class CommandResult:
    returncode: int
    stdout: str
    stderr: str
    timed_out: bool = False


def run_command(argv: list[str], timeout: int) -> CommandResult:
    """Runs one step with a minimal environment. On timeout: SIGTERM (the restore and the copy unwind and
    clean up), then SIGKILL after a grace period."""
    env = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8"}
    if os.environ.get("HOME"):
        env["HOME"] = os.environ["HOME"]
    process = subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                               env=env, text=True, errors="replace")
    try:
        out, err = process.communicate(timeout=timeout)
        return CommandResult(process.returncode, out, err)
    except subprocess.TimeoutExpired:
        process.terminate()
        try:
            out, err = process.communicate(timeout=STOP_GRACE_SECONDS)
        except subprocess.TimeoutExpired:
            process.kill()
            out, err = process.communicate()
        return CommandResult(process.returncode, out, err, timed_out=True)
    except BaseException:
        process.terminate()
        with contextlib.suppress(Exception):
            process.wait(timeout=STOP_GRACE_SECONDS)
        raise


def _load_restore_module():
    path = TOOLS_DIR / TOOLS["restore"]
    spec = importlib.util.spec_from_file_location("nexolab_dr_isolated_restore_backup_lite", path)
    if spec is None or spec.loader is None:
        raise Blocked(f"{TOOLS['restore']} is unavailable")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


# ----------------------------------------------------------------- configuration


@dataclass(frozen=True)
class Config:
    dr_config: Path
    dr_raw: dict[str, Any]
    backup_dir: Path
    key_file: Path
    lock_file: Path
    runtime_dir: Path
    work_root: Path
    metrics_file: Path | None
    reserve_free_bytes: int
    max_backup_bytes: int
    keep_verified: int
    restore: dict[str, Any]
    offdevice_destination: Path | None
    timeouts: dict[str, int]


def _absolute(value: Any, label: str) -> Path:
    if not isinstance(value, str) or not value:
        raise Blocked(f"{label} must be a non-empty absolute path")
    path = Path(value)
    if not path.is_absolute() or ".." in path.parts:
        raise Blocked(f"{label} must be an absolute path without '..'")
    return path


def _within(child: Path, parent: Path) -> bool:
    return child == parent or parent in child.parents


def load_config(path: Path) -> Config:
    try:
        raw, _ = read_json(path, "backup-lite configuration", 1024 * 1024)
    except (OSError, UnicodeError, ValueError) as exc:
        raise Blocked("backup-lite configuration is unreadable or invalid JSON") from exc
    if raw.get("schema_version") != 1 or raw.get("kind") != CONFIG_KIND:
        raise Blocked("backup-lite configuration schema is unsupported")
    unknown = sorted(set(raw) - TOP_LEVEL_KEYS)
    if unknown:
        raise Blocked(f"unknown configuration keys: {', '.join(unknown)}")
    if "CONFIRM-" in json.dumps(raw):
        raise Blocked("configuration still contains a CONFIRM- placeholder")

    dr_config = _absolute(raw.get("dr_config"), "dr_config")
    try:
        dr_raw, _ = read_json(dr_config, "DR config", 1024 * 1024)
    except (OSError, UnicodeError, ValueError) as exc:
        raise Blocked("the #1630 DR config is unreadable or invalid JSON") from exc
    if dr_raw.get("schema_version") != 1 or dr_raw.get("kind") != DR_CONFIG_KIND:
        raise Blocked("dr_config is not a #1630 nexolab-dr-scheduled-backup configuration")

    backup_dir = _absolute(raw.get("backup_dir"), "backup_dir")
    if Path(str(dr_raw.get("output_dir"))) != backup_dir:
        raise Blocked("backup_dir must be the output_dir of the DR config (the capture writes there)")
    if "protected" in backup_dir.parts:
        raise Blocked("backup_dir must not be a protected release-backup directory")
    key_file = _absolute(dr_raw.get("key_file"), "DR config key_file")
    maximum = dr_raw.get("max_backup_bytes")
    if type(maximum) is not int or maximum <= 0:
        raise Blocked("DR config max_backup_bytes is invalid")

    runtime_dir = _absolute(raw.get("runtime_dir"), "runtime_dir")
    lock_file = _absolute(raw.get("lock_file"), "lock_file")
    work_root = _absolute(raw.get("work_root"), "work_root")
    if any(_within(work_root, volatile) for volatile in VOLATILE_ROOTS):
        raise Blocked("work_root must be on a persistent disk the Docker daemon can see (not /tmp, /var/tmp, "
                      "/run or /dev/shm)")
    if _within(work_root, backup_dir) or _within(backup_dir, work_root):
        raise Blocked("work_root and backup_dir must be separate directories")
    if _within(key_file, work_root) or _within(key_file, backup_dir):
        raise Blocked("the key file must not live in work_root or backup_dir")

    metrics = raw.get("metrics_file")
    metrics_file = _absolute(metrics, "metrics_file") if metrics is not None else None
    if metrics_file is not None and metrics_file.suffix != ".prom":
        raise Blocked("metrics_file must end with .prom (Prometheus textfile collector)")

    reserve = raw.get("reserve_free_bytes", MIN_RESERVE_BYTES)
    if type(reserve) is not int or reserve < MIN_RESERVE_BYTES:
        raise Blocked("reserve_free_bytes must be an integer >= 20 GiB")
    dr_reserve = dr_raw.get("reserve_free_bytes", MIN_RESERVE_BYTES)
    reserve = max(reserve, dr_reserve if type(dr_reserve) is int else MIN_RESERVE_BYTES)

    keep = raw.get("keep_verified", MIN_KEEP_VERIFIED)
    if type(keep) is not int or keep < MIN_KEEP_VERIFIED:
        raise Blocked(f"keep_verified must be an integer >= {MIN_KEEP_VERIFIED}")

    restore = raw.get("restore")
    if not isinstance(restore, dict):
        raise Blocked("restore must describe the same-host restore check (images, approved_image_ids, ...)")
    extra = sorted(set(restore) - RESTORE_KEYS)
    if extra:
        raise Blocked(f"restore keys not accepted (the runner sets them): {', '.join(extra)}")
    local_auth = restore.get("local_auth")
    if local_auth is not None and not isinstance(local_auth, dict):
        raise Blocked("restore.local_auth must be absent or an object with issuer/audience only")
    stale = sorted(PASSWORD_AUTH_KEYS & set(local_auth or {}))
    if stale:
        raise Blocked("the restore check needs no password (#2376): it signs a short-lived token with the restored "
                      "key for an account read from the restored database; remove restore.local_auth."
                      + ", restore.local_auth.".join(stale) + " (re-run install-backup-lite.py to rewrite the config)")
    _absolute(restore.get("objectives_file"), "restore.objectives_file")

    copy = raw.get("offdevice_copy")
    destination = None
    if copy is not None:
        if not isinstance(copy, dict) or set(copy) != {"destination"}:
            raise Blocked("offdevice_copy must be {\"destination\": <enrolled #1631 medium>} or absent")
        destination = _absolute(copy["destination"], "offdevice_copy.destination")
        if _within(destination, backup_dir) or _within(backup_dir, destination) or _within(destination, work_root):
            raise Blocked("offdevice_copy.destination must be a separate medium, not the backup or work directory")

    timeouts = dict(DEFAULT_TIMEOUTS)
    given = raw.get("step_timeouts_seconds", {})
    if not isinstance(given, dict) or not set(given) <= set(DEFAULT_TIMEOUTS):
        raise Blocked(f"step_timeouts_seconds keys are {sorted(DEFAULT_TIMEOUTS)}")
    for name, value in given.items():
        if type(value) is not int or not 60 <= value <= 6 * 3600:
            raise Blocked("step timeouts must be integers between 60 and 21600 seconds")
        timeouts[name] = value

    return Config(dr_config=dr_config, dr_raw=dr_raw, backup_dir=backup_dir, key_file=key_file,
                  lock_file=lock_file, runtime_dir=runtime_dir, work_root=work_root, metrics_file=metrics_file,
                  reserve_free_bytes=reserve, max_backup_bytes=maximum, keep_verified=keep, restore=dict(restore),
                  offdevice_destination=destination, timeouts=timeouts)


@contextlib.contextmanager
def single_run_lock(path: Path):
    import fcntl  # POSIX only; the service runs on Linux

    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    descriptor = os.open(path, os.O_RDWR | os.O_CREAT, 0o600)
    try:
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise OverlapError("another Backup Lite run holds the lock") from None
        yield
    finally:
        os.close(descriptor)


# ----------------------------------------------------------------- sets and retention


@dataclass
class BundleSet:
    stem: str
    files: dict[str, Path] = field(default_factory=dict)
    irregular: bool = False
    owned: bool = False
    verified: bool = False
    marker: dict[str, Any] | None = None
    note: str = ""

    @property
    def verified_at(self) -> float | None:
        return parse_iso((self.marker or {}).get("verified_at"))


def scan_sets(backup_dir: Path, log: Callable[[dict[str, Any]], None]) -> list[BundleSet]:
    """Top-level files of the backup directory that belong to a #1630 bundle set. Never descends."""
    sets: dict[str, BundleSet] = {}
    with os.scandir(backup_dir) as entries:
        for entry in sorted(entries, key=lambda e: e.name):
            if entry.is_dir(follow_symlinks=False):
                reason = ("protected release backups are never rotated" if entry.name == "protected"
                          else "directories are never rotated")
                log({"event": "retention_decision", "path": entry.name + "/", "decision": "skip", "reason": reason})
                continue
            match = SET_FILE.fullmatch(entry.name)
            if not match:
                continue
            item = sets.setdefault(match.group(1), BundleSet(match.group(1)))
            item.files[match.group(2)] = Path(entry.path)
            if not entry.is_file(follow_symlinks=False):
                item.irregular = True
    result = []
    for item in sets.values():
        item.owned = ".backup-lite.json" in item.files
        item.verified, item.marker, item.note = _check_marker(item)
        result.append(item)
    return sorted(result, key=lambda s: s.stem, reverse=True)


def _check_marker(item: BundleSet) -> tuple[bool, dict[str, Any] | None, str]:
    """Cheap validation of a verified marker: the bundle and the restore receipt it names are present."""
    path = item.files.get(".verified.json")
    if path is None:
        return False, None, "no verified marker"
    if item.irregular:
        return False, None, "set contains a non-regular file"
    try:
        marker, _ = read_json(path, "verified marker", 1024 * 1024)
        bundle = item.files.get(".nxs")
        restore = item.files.get(".local-restore.json")
        if marker.get("kind") != VERIFIED_KIND or marker.get("status") != LOCAL_STATUS:
            return False, None, "verified marker kind/status is unexpected"
        recorded = marker.get("bundle") or {}
        if recorded.get("file") != item.stem + ".nxs" or bundle is None or bundle.stat().st_size != recorded.get("size"):
            return False, None, "verified marker does not match the bundle on disk"
        if restore is None or sha256_file(restore)[0] != (marker.get("restore_receipt") or {}).get("sha256"):
            return False, None, "verified marker does not match the local restore receipt"
        # #2373 review: the local restore flow needs the leaf-A backup receipt; a set without it cannot justify
        # deleting an older complete set
        receipt = item.files.get(".receipt.json")
        recorded_receipt = marker.get("backup_receipt") or {}
        if (receipt is None or recorded_receipt.get("file") != item.stem + ".receipt.json"
                or sha256_file(receipt)[0] != recorded_receipt.get("sha256")):
            return False, None, "verified marker does not match the backup receipt"
    except (OSError, UnicodeError, ValueError, AttributeError) as exc:
        return False, None, f"verified marker is unreadable ({type(exc).__name__})"
    return True, marker, "verified"


def rehash_matches(item: BundleSet) -> bool:
    recorded = (item.marker or {}).get("bundle") or {}
    try:
        return sha256_file(item.files[".nxs"]) == (recorded.get("sha256"), recorded.get("size"))
    except (OSError, KeyError):
        return False


def plan_retention(sets: list[BundleSet], keep: int, rehash: Callable[[BundleSet], bool] = rehash_matches
                   ) -> tuple[list[dict[str, Any]], list[str]]:
    """Decision per set, newest first; and the verified sets re-hash-confirmed for this decision."""
    if type(keep) is not int or keep < MIN_KEEP_VERIFIED:
        raise Blocked(f"keep_verified must be an integer >= {MIN_KEEP_VERIFIED}")
    ordered = sorted(sets, key=lambda s: s.stem, reverse=True)
    confirmed: list[str] = []
    for item in ordered:
        if len(confirmed) >= keep:
            break
        if item.verified:
            if rehash(item):
                confirmed.append(item.stem)
            else:
                item.verified = False
                item.note = "bundle no longer matches its verified marker (re-hash); treated as unverified"
    verified = [s.stem for s in ordered if s.verified]
    newest_verified = verified[0] if verified else None
    decisions = []
    for item in ordered:
        newer_verified = sum(1 for stem in verified if stem > item.stem)
        if item.stem in confirmed:
            decision, reason = "keep", f"one of the {keep} newest verified sets (re-hash confirmed)"
        elif not item.owned:
            decision, reason = "keep", "not created by Backup Lite (no run record); never rotated automatically"
        elif item.irregular:
            decision, reason = "keep", "contains a non-regular file; never rotated automatically"
        elif not item.verified and (newest_verified is None or item.stem > newest_verified):
            decision, reason = "keep", "unverified and newer than the newest verified set"
        elif len(confirmed) < keep:
            decision, reason = "keep", f"only {len(confirmed)} re-hash-confirmed verified set(s), fewer than {keep}"
        elif newer_verified >= keep and all(stem > item.stem for stem in confirmed):
            decision, reason = "delete", f"{newer_verified} newer verified sets (at least {keep})"
        else:
            decision, reason = "keep", f"only {newer_verified} newer verified set(s), fewer than {keep}"
        decisions.append({"set": item.stem, "decision": decision, "reason": reason, "verified": item.verified,
                          "owned": item.owned, "note": item.note, "files": sorted(item.files)})
    return decisions, confirmed


def delete_set(item: BundleSet, log: Callable[[dict[str, Any]], None]) -> None:
    """File by file, regular files only, in DELETE_ORDER; never a directory, never recursive."""
    for suffix in DELETE_ORDER:
        path = item.files.get(suffix)
        if path is None:
            continue
        meta = path.lstat()
        if not stat.S_ISREG(meta.st_mode):
            raise StepFailed("retention", f"{path.name} is not a regular file; deletion stopped")
        os.unlink(path)
        log({"event": "retention_deleted_file", "set": item.stem, "file": path.name, "bytes": meta.st_size})


def apply_retention(backup_dir: Path, keep: int, log: Callable[[dict[str, Any]], None],
                    rehash: Callable[[BundleSet], bool] = rehash_matches, *, apply: bool = True) -> dict[str, Any]:
    sets = scan_sets(backup_dir, log)
    decisions, confirmed = plan_retention(sets, keep, rehash)
    by_stem = {s.stem: s for s in sets}
    newest_verified = next((s.stem for s in sets if s.verified), None)
    deleted: list[str] = []
    for decision in decisions:
        log({"event": "retention_decision", **decision, "applied": apply})
        if decision["decision"] != "delete" or not apply:
            continue
        item = by_stem[decision["set"]]
        # Invariants re-checked right before each deletion; any doubt keeps everything that is left.
        newer = sum(1 for s in sets if s.verified and s.stem > item.stem)
        if not (item.owned and not item.irregular and item.stem not in confirmed and len(confirmed) >= keep
                and all(stem > item.stem for stem in confirmed) and newer >= keep
                and (item.verified or (newest_verified is not None and item.stem < newest_verified))):
            raise StepFailed("retention", f"invariant violated for {item.stem}; nothing more deleted")
        delete_set(item, log)
        deleted.append(item.stem)
    if deleted:
        with contextlib.suppress(OSError):
            descriptor = os.open(backup_dir, os.O_RDONLY)
            try:
                os.fsync(descriptor)
            finally:
                os.close(descriptor)
    return {"deleted": deleted, "kept": [d["set"] for d in decisions if d["set"] not in deleted],
            "confirmed_verified": confirmed, "decisions": decisions}


# ----------------------------------------------------------------- metrics


def write_metrics(path: Path | None, samples: list[tuple[str, dict[str, str], float]]) -> None:
    if path is None:
        return
    lines: list[str] = []
    seen: set[str] = set()
    for name, labels, value in samples:
        if name not in seen:
            seen.add(name)
            lines.append(f"# TYPE {name} gauge")
        label_text = ",".join(f'{k}="{v}"' for k, v in sorted(labels.items()))
        number = f"{value:.0f}" if float(value).is_integer() else f"{value:.3f}"
        lines.append(f"{name}{{{label_text}}} {number}" if label_text else f"{name} {number}")
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    temporary.write_text("\n".join(lines) + "\n", encoding="ascii")
    os.chmod(temporary, 0o644)
    temporary.replace(path)


# ----------------------------------------------------------------- the run


@dataclass
class Deps:
    command: Callable[[list[str], int], CommandResult] = run_command
    free: Callable[[Path], int] = free_bytes
    now: Callable[[], datetime] = utc_now
    euid: Callable[[], int] = os.geteuid
    log: Callable[[dict[str, Any]], None] = emit
    token: Callable[[], str] = lambda: secrets.token_hex(3)
    restore_module: Callable[[], Any] = _load_restore_module
    tools_dir: Path = TOOLS_DIR


@dataclass
class Bundle:
    path: Path
    size: int
    sha256: str
    receipt: Path
    receipt_sha256: str
    created_at: str
    key_fingerprint: str

    @property
    def stem(self) -> str:
        return self.path.name[: -len(".nxs")]


def load_release_rehearsal(path: Path) -> dict[str, Any]:
    """#2405: the candidate image (by its exact image id) and the revision to roll back to, for one run only. The
    restore tool validates the content; the runner only requires a private JSON object."""
    try:
        info = path.lstat()
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise Blocked(f"release rehearsal file is unreadable or invalid JSON: {path}") from exc
    if stat.S_ISLNK(info.st_mode) or not stat.S_ISREG(info.st_mode):
        raise Blocked("release rehearsal file must be a regular file")
    if not isinstance(raw, dict):
        raise Blocked("release rehearsal file must hold a JSON object")
    return raw


class Runner:
    def __init__(self, config: Config, deps: Deps, release_rehearsal: dict[str, Any] | None = None) -> None:
        self.config = config
        self.deps = deps
        self.release_rehearsal = release_rehearsal
        self.rehearsal_result: dict[str, Any] | None = None
        started = deps.now()
        self.started_at = iso(started)
        self.run_id = f"{started.strftime('%Y%m%dT%H%M%SZ')}-{deps.token()}"
        self.prefix = "nx-dr-lite-" + self.run_id.lower()
        self.run_root = config.work_root / self.run_id
        self.stage = self.run_root / "stage"
        self.evidence = self.run_root / "evidence"
        self.restore_config_path = config.runtime_dir / f"restore-{self.run_id}.json"
        self.capture_config_path = config.runtime_dir / "dr-capture.json"
        self.status = "FAILED"
        self.steps: list[dict[str, Any]] = []
        self.bundle: Bundle | None = None
        self.retention: dict[str, Any] = {"deleted": []}
        self.staging_left = False
        self.copy_ok: bool | None = None
        self._restore_module: Any = None

    def restore_module(self) -> Any:
        if self._restore_module is None:
            self._restore_module = self.deps.restore_module()
        return self._restore_module

    def log(self, event: str, **fields: Any) -> None:
        self.deps.log({"event": event, "run_id": self.run_id, **fields})

    def python(self, tool: str, *args: str) -> list[str]:
        return [sys.executable, "-I", "-B", str(self.deps.tools_dir / TOOLS[tool]), *args]

    # -- preflight -----------------------------------------------------------
    def check_tools(self) -> None:
        missing = [name for name in (*TOOLS.values(), *RESTORE_SUPPORT_FILES)
                   if not (self.deps.tools_dir / name).is_file()]
        if missing:
            raise Blocked(f"tools missing next to the runner: {', '.join(missing)}")
        restore = self.config.restore
        if not Path(restore["objectives_file"]).is_file():
            raise Blocked("restore.objectives_file does not exist")

    def check_capacity(self) -> int:
        config = self.config
        available = self.deps.free(config.backup_dir)
        if available - config.max_backup_bytes < config.reserve_free_bytes:
            raise Blocked(f"capacity: free {available} - max backup {config.max_backup_bytes} < protected reserve "
                          f"{config.reserve_free_bytes}; nothing was captured or deleted", "BLOCKED_CAPACITY")
        return available

    def restore_config(self, bundle_name: str) -> dict[str, Any]:
        config = self.config
        stem = bundle_name[: -len(".nxs")]
        return {
            "schema_version": 1, "kind": RESTORE_CONFIG_KIND, "mode": "local",
            "media": {"bundle": str(config.backup_dir / bundle_name),
                      "backup_receipt": str(config.backup_dir / f"{stem}.receipt.json")},
            "key_file": str(config.key_file), "work_dir": str(self.stage), "evidence_dir": str(self.evidence),
            "resource_prefix": self.prefix, **config.restore,
            **({"release_rehearsal": self.release_rehearsal} if self.release_rehearsal is not None else {}),
        }

    def validate_restore_config(self) -> None:
        """Fails closed before anything is captured: the restore tool's own loader must accept the config."""
        module = self.restore_module()
        self.config.runtime_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        probe = self.config.runtime_dir / f"restore-validate-{self.run_id}.json"
        write_private_json(probe, self.restore_config("nexolab-dr-00000000T000000Z-000000.nxs"))
        try:
            restore = module.load_config(probe)
        except module.Refused as exc:
            raise Blocked(f"restore configuration refused: {exc}") from exc
        finally:
            with contextlib.suppress(FileNotFoundError):
                probe.unlink()
        if restore.mode != "local":
            raise Blocked("restore configuration is not mode=local")

    # -- steps ---------------------------------------------------------------
    def step(self, name: str, function: Callable[[], Any]) -> Any:
        started = iso(self.deps.now())
        self.log("step_start", step=name)
        try:
            result = function()
        except (StepFailed, Blocked) as exc:
            self.steps.append({"step": name, "status": "failed", "started_at": started,
                               "completed_at": iso(self.deps.now()), "reason": str(exc)[:400]})
            self.log("step_failed", step=name, reason=str(exc)[:400])
            raise
        except (OSError, ValueError, KeyError, TypeError) as exc:
            self.steps.append({"step": name, "status": "failed", "started_at": started,
                               "completed_at": iso(self.deps.now()), "reason": f"{type(exc).__name__}: {exc}"[:400]})
            self.log("step_failed", step=name, reason=f"{type(exc).__name__}: {exc}"[:400])
            raise StepFailed(name, f"{type(exc).__name__}: {exc}"[:300]) from exc
        self.steps.append({"step": name, "status": "ok", "started_at": started, "completed_at": iso(self.deps.now())})
        self.log("step_ok", step=name)
        return result

    def capture(self) -> Bundle:
        config = self.config
        config.runtime_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        derived = dict(config.dr_raw)
        derived["lock_file"] = str(config.runtime_dir / "dr-capture.lock")
        write_private_json(self.capture_config_path, derived)
        try:
            result = self.deps.command(self.python("capture", "--config", str(self.capture_config_path)),
                                       config.timeouts["capture"])
        finally:
            with contextlib.suppress(FileNotFoundError):
                self.capture_config_path.unlink()
        if result.timed_out:
            raise StepFailed("capture", f"timed out after {config.timeouts['capture']} s")
        if result.returncode == EXIT_BLOCKED:
            raise Blocked(f"capture refused: {_reason(result)}", "BLOCKED_CAPTURE")
        if result.returncode != 0:
            raise StepFailed("capture", _reason(result))
        out = last_json(result.stdout)
        recorded = out.get("bundle") if isinstance(out.get("bundle"), dict) else {}
        name = recorded.get("file")
        if out.get("status") != "CAPTURED_RESTORE_UNVERIFIED" or not isinstance(name, str) \
                or not BUNDLE_NAME.fullmatch(name):
            raise StepFailed("capture", "unexpected capture output")
        path = config.backup_dir / name
        meta = path.lstat()
        if stat.S_ISLNK(meta.st_mode) or not stat.S_ISREG(meta.st_mode) or meta.st_size != recorded.get("size"):
            raise StepFailed("capture", "captured bundle is missing or does not match the capture output")
        receipt_path = config.backup_dir / f"{name[:-4]}.receipt.json"
        receipt, receipt_bytes = read_json(receipt_path, "leaf-A receipt")
        if receipt.get("kind") != BACKUP_RECEIPT_KIND or receipt.get("bundle") != {
                "file": name, "size": meta.st_size, "sha256": recorded.get("sha256")}:
            raise StepFailed("capture", "leaf-A receipt does not match the captured bundle")
        bundle = Bundle(path=path, size=meta.st_size, sha256=str(recorded["sha256"]), receipt=receipt_path,
                        receipt_sha256=hashlib.sha256(receipt_bytes).hexdigest(),
                        created_at=str(receipt.get("created_at")), key_fingerprint=str(receipt.get("key_fingerprint")))
        self.bundle = bundle
        self.write_run_record("CAPTURED")
        return bundle

    def authenticate(self, bundle: Bundle) -> dict[str, Any]:
        digest, size = sha256_file(bundle.path)
        if (digest, size) != (bundle.sha256, bundle.size):
            raise StepFailed("authenticate", "bundle bytes changed after the capture")
        result = self.deps.command(self.python("stream", "verify", "--stream", str(bundle.path), "--key-file",
                                               str(self.config.key_file)), self.config.timeouts["authenticate"])
        out = last_json(result.stdout)
        if result.timed_out or result.returncode != 0 or out.get("status") != "VERIFIED":
            raise StepFailed("authenticate", "stream authentication failed: " + _reason(result))
        if out.get("key_fingerprint") != bundle.key_fingerprint or out.get("created_at") != bundle.created_at:
            raise StepFailed("authenticate", "authenticated stream does not match the leaf-A receipt")
        return {"authenticated_at": iso(self.deps.now()), "entries": len(out.get("entries") or [])}

    def local_restore(self, bundle: Bundle) -> dict[str, Any]:
        config = self.config
        config.work_root.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.run_root.mkdir(mode=0o700)  # fresh per run; an existing directory refuses the step
        receipt: dict[str, Any] | None = None
        check: dict[str, Any] = {}
        try:
            write_private_json(self.restore_config_path, self.restore_config(bundle.path.name))
            result = self.deps.command(
                self.python("restore", "restore", "--config", str(self.restore_config_path), "--teardown-after"),
                config.timeouts["restore"])
            if result.timed_out:
                # The restore was stopped from outside: remove its labelled nx-dr- resources only.
                self.deps.command(self.python("restore", "teardown", "--prefix", self.prefix), 900)
            receipt_path = self.evidence / RESTORE_RECEIPT
            if receipt_path.is_file() and not receipt_path.is_symlink():
                receipt, data = read_json(receipt_path, "restore receipt")
                check = self.restore_module().verify_receipt_file(receipt_path)
                write_private_bytes(config.backup_dir / f"{bundle.stem}.local-restore.json", data)
        finally:
            leftovers = self.cleanup_run_dir()
        if leftovers:
            self.staging_left = True
            raise StepFailed("restore", f"restore staging was not removed: {', '.join(leftovers)}")
        if result.timed_out:
            raise StepFailed("restore", f"timed out after {config.timeouts['restore']} s; labelled resources removed")
        if result.returncode == EXIT_BLOCKED:
            raise Blocked(f"same-host restore refused: {_reason(result)}", "BLOCKED_RESTORE")
        if result.returncode != 0 or receipt is None:
            raise StepFailed("restore", _reason(result))
        if not (check.get("sidecar_matches") and check.get("status_consistent")
                and receipt.get("status") == LOCAL_STATUS and receipt.get("evidence_class") == LOCAL_EVIDENCE_CLASS
                and STATEMENT in str(receipt.get("statement"))):
            raise StepFailed("restore", "restore receipt is not a consistent LOCAL_RESTORE_VERIFIED receipt")
        if (receipt.get("inputs") or {}).get("bundle_sha256") != bundle.sha256:
            raise StepFailed("restore", "restore receipt names another bundle")
        restored = {"file": f"{bundle.stem}.local-restore.json", "sha256": check["sha256"], "status": receipt["status"],
                    "evidence_class": receipt["evidence_class"], "completed_at": receipt.get("completed_at"),
                    "resource_prefix": self.prefix}
        if self.release_rehearsal is not None:
            self.rehearsal_result = rehearsal_summary(receipt.get("release_rehearsal"))
        return restored

    def cleanup_run_dir(self) -> list[str]:
        """Removes this run's directories with unlink/rmdir only; anything left over is reported."""
        leftovers: list[str] = []
        with contextlib.suppress(FileNotFoundError):
            self.restore_config_path.unlink()
        for name in EVIDENCE_FILES:
            path = self.evidence / name
            if path.is_file() and not path.is_symlink():
                path.unlink()
        for directory in (self.evidence, self.stage, self.run_root):
            if not directory.exists():
                continue
            try:
                directory.rmdir()
            except OSError:
                leftovers.append(str(directory))
        return leftovers

    def write_verified(self, bundle: Bundle, authenticated: dict[str, Any], restored: dict[str, Any]) -> None:
        marker = {
            "schema_version": 1, "kind": VERIFIED_KIND, "issue": 2360, "status": LOCAL_STATUS,
            "statement": STATEMENT + ". Off-device recovery still needs #1631 and #1632 on another host.",
            "run_id": self.run_id,
            "bundle": {"file": bundle.path.name, "size": bundle.size, "sha256": bundle.sha256},
            "backup_receipt": {"file": bundle.receipt.name, "sha256": bundle.receipt_sha256},
            "captured_at": bundle.created_at, "stream_key_fingerprint": bundle.key_fingerprint,
            "authenticated_at": authenticated["authenticated_at"], "restore_receipt": restored,
            "verified_at": iso(self.deps.now()),
            "runner": {"script_sha256": sha256_file(Path(__file__).resolve())[0]},
            "isolated_restore_verified": False, "off_device_copy_verified": False,
        }
        write_private_json(self.config.backup_dir / f"{bundle.stem}.verified.json", marker)

    def offdevice_copy(self, bundle: Bundle) -> dict[str, Any]:
        destination = self.config.offdevice_destination
        assert destination is not None
        result = self.deps.command(self.python(
            "copy", "copy", "--bundle", str(bundle.path), "--key-file", str(self.config.key_file),
            "--destination", str(destination), "--receipts-dir", str(self.config.backup_dir),
            "--source-receipt", str(bundle.receipt)), self.config.timeouts["offdevice_copy"])
        out = last_json(result.stdout)
        if result.timed_out or result.returncode != 0 or not isinstance(out.get("receipt"), dict):
            raise StepFailed("offdevice_copy", _reason(result))
        receipt = out["receipt"]
        return {"status": out.get("status"), "destination_kind": receipt.get("destination_kind"),
                "destination_identity_sha256": receipt.get("destination_identity_sha256"),
                "copied_at": receipt.get("copied_at")}

    def write_run_record(self, status: str) -> None:
        if self.bundle is None:
            return
        record = {"schema_version": 1, "kind": RUN_KIND, "issue": 2360, "run_id": self.run_id,
                  "started_at": self.started_at, "updated_at": iso(self.deps.now()), "status": status,
                  "bundle": {"file": self.bundle.path.name, "size": self.bundle.size, "sha256": self.bundle.sha256},
                  "steps": self.steps, "statement": STATEMENT}
        write_private_json(self.config.backup_dir / f"{self.bundle.stem}.backup-lite.json", record)

    def run(self) -> int:
        config = self.config
        self.log("run_start", backup_dir=str(config.backup_dir), keep_verified=config.keep_verified,
                 offdevice_copy=config.offdevice_destination is not None)
        if self.deps.euid() != 0:
            raise Blocked("run as root under systemd (Docker volumes and the key are root-only)")
        self.step("preflight", lambda: (self.check_tools(), self.check_capacity(), self.validate_restore_config()))
        bundle = self.step("capture", self.capture)
        authenticated = self.step("authenticate", lambda: self.authenticate(bundle))
        restored = self.step("restore", lambda: self.local_restore(bundle))
        self.step("mark_verified", lambda: self.write_verified(bundle, authenticated, restored))
        self.write_run_record("VERIFIED")
        if config.offdevice_destination is not None and self.release_rehearsal is not None:
            # #2405 review: the rehearsal unit has no access to the enrolled medium; the nightly unit copies
            self.log("offdevice_copy_skipped", reason="release rehearsal run; the nightly unit makes the copy")
        elif config.offdevice_destination is not None:
            self.copy_ok = False
            self.step("offdevice_copy", lambda: self.offdevice_copy(bundle))
            self.copy_ok = True
        else:
            self.log("offdevice_copy_skipped", reason="no authorized destination configured")
        self.retention = self.step("retention", lambda: apply_retention(
            config.backup_dir, config.keep_verified, self.deps.log))
        self.status = "VERIFIED"
        self.write_run_record(self.status)
        if self.release_rehearsal is not None:
            # #2405: the set stays verified; the rehearsal's own result decides only this run's exit code
            result = self.rehearsal_result or {"status": "MISSING"}
            self.log("release_rehearsal", **result)
            if result.get("status") != "PASS":
                return EXIT_REHEARSAL_FAILED
        return EXIT_OK

    # -- metrics ---------------------------------------------------------------
    def metrics(self, code: int, duration: float) -> list[tuple[str, dict[str, str], float]]:
        try:
            sets = scan_sets(self.config.backup_dir, lambda _event: None)
        except OSError:
            sets = []
        verified = [s for s in sets if s.verified]
        newest = max((s.verified_at or 0.0 for s in verified), default=0.0)
        bundle_bytes = self.bundle.size if self.bundle is not None else 0
        try:
            free = self.deps.free(self.config.backup_dir)
        except OSError:
            free = 0
        return [
            ("nexolab_backup_lite_last_run_timestamp_seconds", {}, parse_iso(self.started_at) or 0.0),
            ("nexolab_backup_lite_last_run_ok", {}, 1 if code == EXIT_OK else 0),
            ("nexolab_backup_lite_last_exit_code", {}, code),
            ("nexolab_backup_lite_last_run_status", {"status": self.status}, 1),
            ("nexolab_backup_lite_last_duration_seconds", {}, round(duration, 3)),
            ("nexolab_backup_lite_last_verified_timestamp_seconds", {}, newest),
            ("nexolab_backup_lite_verified_sets", {}, len(verified)),
            ("nexolab_backup_lite_last_bundle_bytes", {}, bundle_bytes),
            ("nexolab_backup_lite_retention_deleted_sets", {}, len(self.retention.get("deleted", []))),
            ("nexolab_backup_lite_free_bytes", {}, free),
            ("nexolab_backup_lite_offdevice_copy_configured", {}, 1 if self.config.offdevice_destination else 0),
            ("nexolab_backup_lite_offdevice_copy_ok", {}, 1 if self.copy_ok else 0),
            ("nexolab_backup_lite_restore_staging_left", {}, 1 if self.staging_left else 0),
        ]


def rehearsal_summary(block: Any) -> dict[str, Any]:
    """#2405: what the journal needs from the receipt's release_rehearsal block; the full block stays in the
    set's .local-restore.json."""
    if not isinstance(block, dict):
        return {"status": "MISSING", "reason": "the restore receipt has no release_rehearsal block"}
    upgrade, downgrade = block.get("upgrade") or {}, block.get("downgrade") or {}
    return {"status": block.get("status"), "failed_checks": block.get("failed_checks") or [],
            "candidate_image_id": block.get("candidate_image_id"), "rollback_to": block.get("rollback_to"),
            "upgrade_seconds": upgrade.get("seconds"), "revision_after_upgrade": upgrade.get("revision_after"),
            "downgrade_seconds": downgrade.get("seconds"), "reason": block.get("reason")}


def plan(config: Config, deps: Deps, release_rehearsal: dict[str, Any] | None = None) -> dict[str, Any]:
    runner = Runner(config, deps, release_rehearsal)
    runner.check_tools()
    available = runner.check_capacity()
    runner.validate_restore_config()
    preview = apply_retention(config.backup_dir, config.keep_verified, lambda _event: None, apply=False) \
        if config.backup_dir.is_dir() else {"decisions": []}
    return {"status": "PLAN_OK", "free_bytes": available, "reserve_free_bytes": config.reserve_free_bytes,
            "keep_verified": config.keep_verified, "offdevice_copy": config.offdevice_destination is not None,
            "retention_preview": [{k: d[k] for k in ("set", "decision", "reason")} for d in preview["decisions"]],
            "release_rehearsal": release_rehearsal is not None,
            "note": "nothing captured, restored or deleted"}


def execute(config_path: Path, *, plan_only: bool = False, deps: Deps | None = None,
            release_rehearsal: Path | None = None) -> int:
    deps = deps or Deps()
    started = time.monotonic()
    try:
        config = load_config(config_path)
        rehearsal = load_release_rehearsal(release_rehearsal) if release_rehearsal is not None else None
    except Blocked as exc:
        deps.log({"event": "run_end", "status": "BLOCKED_CONFIG", "reason": str(exc)[:400]})
        return EXIT_BLOCKED
    if plan_only:
        try:
            deps.log({"event": "plan", **plan(config, deps, rehearsal)})
        except Blocked as exc:
            deps.log({"event": "plan", "status": exc.status, "reason": str(exc)[:400]})
            return EXIT_BLOCKED
        return EXIT_OK
    runner = Runner(config, deps, rehearsal)
    code = EXIT_FAILED
    try:
        with single_run_lock(config.lock_file):
            try:
                code = runner.run()
            except Blocked as exc:
                runner.status, code = exc.status, EXIT_BLOCKED
                runner.log("blocked", reason=str(exc)[:400])
            except StepFailed as exc:
                runner.status, code = f"FAILED_{exc.step.upper()}", EXIT_FAILED
                runner.log("failed", step=exc.step, reason=str(exc)[:400])
            except Interrupted:
                runner.status, code = "FAILED_INTERRUPTED", EXIT_FAILED
                runner.log("failed", step="interrupted", reason="stopped by SIGTERM")
            finally:
                if runner.bundle is not None and runner.status != "VERIFIED":
                    with contextlib.suppress(OSError):
                        runner.write_run_record(runner.status)
                with contextlib.suppress(OSError):
                    write_metrics(config.metrics_file, runner.metrics(code, time.monotonic() - started))
    except OverlapError as exc:
        deps.log({"event": "run_end", "status": "SKIPPED_OVERLAP", "reason": str(exc)})
        return EXIT_OVERLAP
    runner.log("run_end", status=runner.status, exit_code=code,
               retention_deleted=runner.retention.get("deleted", []),
               **({"release_rehearsal": (runner.rehearsal_result or {}).get("status", "NOT_RUN")}
                  if rehearsal is not None else {}),
               note=STATEMENT if code in (EXIT_OK, EXIT_REHEARSAL_FAILED) else "all existing sets kept")
    return code


def _terminate(signum, _frame):
    raise Interrupted(f"signal {signum}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--plan", action="store_true",
                        help="validate configuration, tools, capacity and the restore config; preview retention. "
                             "Captures, restores and deletes nothing")
    parser.add_argument("--release-rehearsal", type=Path,
                        help="#2405: for this run only, after the restore check passed, rehearse a release on the "
                             "disposable restored copy: the candidate image's upgrade and API, the downgrade and the "
                             "previous image. JSON: candidate_image, candidate_image_id, rollback_to")
    args = parser.parse_args(argv)
    with contextlib.suppress(ValueError):
        signal.signal(signal.SIGTERM, _terminate)
    return execute(args.config, plan_only=args.plan, release_rehearsal=args.release_rehearsal)


if __name__ == "__main__":
    raise SystemExit(main())
