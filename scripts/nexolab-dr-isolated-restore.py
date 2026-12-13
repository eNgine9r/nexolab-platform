#!/usr/bin/env python3
"""#1632 DR-B: isolated restore and verification of a NEXOLAB nexolab-dr-stream-v1 bundle.

Restores the off-device copy (leaf C, #1631) of a leaf-A bundle (#1630) onto a clean,
isolated target host and writes a hashed verification receipt.

Safety contract (enforced in code, covered by tests):
* never connects to production: the configuration accepts no connection strings or
  endpoints; production host names/addresses are only used to prove that they are
  NOT resolvable and NOT reachable, and any ``NEXOLAB_*``/database/broker endpoint in
  the environment refuses the run;
* every restored service runs on a new ``docker network create --internal`` network
  (no default route, no external connectivity) with NO published ports; helper
  containers run with ``--network none``; images are never pulled (``--pull never``);
* restores only into NEW volumes whose names carry the ``nx-dr-`` prefix and a run
  label; existing resources with the planned names refuse the run;
* the inputs (bundle, receipts, key) are only read; the bundle hash is re-verified
  against the custody receipt and the leaf-A receipt, then the whole stream is
  authenticated (``nexolab-dr-stream.py verify``) before anything is decrypted;
* decrypted plaintext exists only in one private staging directory that is removed
  on success AND on failure (the receipt records the removal);
* a receipt from ``mode=rehearsal`` says plainly that it is NOT site evidence;
* ``mode=local`` (#2360 Backup Lite) is a same-host check ON the production host. The
  production-unreachable and internet-disconnected proofs are recorded as "not applicable: same
  host" (never waived); production-named Docker resources are expected and never touched. Every
  other rule above stays. In addition every container gets memory (no swap), CPU and PID limits,
  a resource guard refuses to start without memory, load and disk headroom, and a memory watch
  aborts and cleans up when MemAvailable falls below the reserve. The status is
  LOCAL_RESTORE_VERIFIED, never PASS, and the receipt says it is not off-device DR evidence.
  #2376: ``mode=local`` needs no restore-check password. It reads an active local account and its
  organization from the RESTORED database, adds a short-lived session row to the RESTORED database,
  signs an access token with the RESTORED private key (kept in memory only) and calls the restored
  API with it. The token and the key are never written, logged or printed; the receipt records only
  that the check passed and the claim names. site and rehearsal keep their password login unchanged.

Exit codes: 0 verified, 1 restore/verification failed, 78 refused (isolation,
custody, configuration).
"""
from __future__ import annotations

import argparse
import base64
import contextlib
import hashlib
import importlib.util
import ipaddress
import json
import os
import platform
import re
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tarfile
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Iterable, Iterator

EXIT_OK, EXIT_FAILED, EXIT_REFUSED = 0, 1, 78
ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = Path(__file__).resolve().parent

CONFIG_KIND = "nexolab-dr-isolated-restore"
RECEIPT_KIND = "nexolab-dr-isolated-restore-receipt"
OBSERVATION_KIND = "nexolab-dr-source-observation"
BACKUP_RECEIPT_KIND = "nexolab-dr-backup-receipt"
V2_STORES = (
    "postgresql", "object-storage", "mqtt-dynamic-security", "edge-sqlite-outbox",
    "local-auth-private-key", "local-auth-public-key", "central-ingestion-spool",
    "edge-mqtt-persistence",
)
REBUILDABLE = frozenset({"central-ingestion-spool", "edge-mqtt-persistence"})
SHA256 = re.compile(r"^[0-9a-f]{64}$")
PREFIX = re.compile(r"^nx-dr-[a-z0-9][a-z0-9-]{2,40}$")
PG_IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,62}$")
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
BUCKET = re.compile(r"^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$")
DIGEST_REF = re.compile(r"@sha256:[0-9a-f]{64}$")
# Connection strings/endpoints are never accepted anywhere in the configuration.
ENDPOINT_VALUE = re.compile(r"^[a-z][a-z0-9+.-]*://", re.IGNORECASE)
FORBIDDEN_CONFIG_KEYS = re.compile(r"(url|dsn|endpoint|connection|host_port)$", re.IGNORECASE)
# #2388: how the site's central MQTT broker keeps its state, which decides what the restore check verifies.
# "dynamic-security": the dynamic-security plugin file (clients, roles) in the data volume (reference architecture);
# "persistence": an anonymous broker with only Mosquitto persistence (the Pi's mosquitto.central.conf).
MQTT_BROKERS = ("dynamic-security", "persistence")
# #2391: production settings of the telemetry service that change what the restored API answers. Only these
# non-secret keys are copied (the Backup Lite installer reads them from the running container); each is validated.
TELEMETRY_SETTINGS = {"EQUIPMENT_IMAGE_MAX_BYTES": (1024, 50 * 1024 * 1024)}
MQTT_CONFIG_KEYS = {"broker", "persistence_file"}
# #2405: the release rehearsal stage (mode=local only)
RELEASE_REHEARSAL_KEYS = {"candidate_image", "candidate_image_id", "rollback_to"}
IMAGE_ID = re.compile(r"sha256:[0-9a-f]{64}")
ALEMBIC_REVISION = re.compile(r"[0-9A-Za-z_]{1,64}")
RELEASE_REHEARSAL_STATEMENT = (
    "release rehearsal on the disposable restored copy only: the candidate image's migrations, its API, the downgrade "
    "and the previous image; it neither changes nor replaces this backup's own verification, and it is not a "
    "production change"
)
PERSISTENCE_FILE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
# the first 15 bytes of every Mosquitto persistence file (src/persist.h, MOSQ_DB magic)
MOSQUITTO_DB_MAGIC = b"\x00\xb5\x00mosquitto db"
FORBIDDEN_ENV_EXACT = frozenset({
    "DATABASE_URL", "PGHOST", "PGHOSTADDR", "PGPORT", "PGSERVICE", "PGPASSWORD", "PGPASSFILE",
    "MQTT_HOST", "MQTT_PORT", "OBJECT_STORAGE_ENDPOINT_URL", "OBJECT_STORAGE_PUBLIC_ENDPOINT_URL",
    "DOCKER_HOST", "DOCKER_CONTEXT",
})
FORBIDDEN_ENV_PREFIXES = ("NEXOLAB_",)
DEFAULT_PRODUCTION_HOSTS = ("nexolab-edge-01", "nexolab-edge-01.local")
DEFAULT_PROBE_PORTS = (22, 1883, 3000, 5432, 8082, 8883, 9000)
DEFAULT_INTERNET_PROBES = (("1.1.1.1", 53), ("8.8.8.8", 53), ("9.9.9.9", 53))
# Only these checks may be waived, only in mode=rehearsal, and a waiver is visible in the status.
WAIVABLE = frozenset({"isolation.production_unreachable", "isolation.internet_disconnected"})
PRODUCTION_RESOURCE = re.compile(r"^nexolab-(central|edge)-")
LABEL = "nexolab.dr.restore.prefix"
REHEARSAL_STATEMENT = (
    "LOCAL REHEARSAL ONLY. This receipt was produced on a development machine from synthetic data. "
    "It is NOT site evidence for #1632/#1428 and must not be used to set isolated_restore_verified."
)
SITE_STATEMENT = (
    "Isolated restore of the off-device copy on a target host without a network path to production. "
    "Valid as site evidence only together with the owner's record of the physical setup (#1632)."
)
# #2360 mode=local: a same-host check on the production host itself (Backup Lite).
SAME_HOST = "not applicable: same host"
LOCAL_STATUS = "LOCAL_RESTORE_VERIFIED"
LOCAL_EVIDENCE_CLASS = "LOCAL_SAME_HOST_CHECK_NOT_DR_EVIDENCE"
LOCAL_STATEMENT = (
    "same-host check; not off-device DR evidence (#1632). The bundle was restored on the production host itself "
    "into new nx-dr- resources on an internal network. It shows that this bundle authenticates, restores and "
    "starts; it does not show recovery after the loss of this host and must not be used to set "
    "isolated_restore_verified."
)
# Production is this host: these two proofs cannot be meaningful. Recorded as not applicable, never waived.
LOCAL_NOT_APPLICABLE = frozenset({"isolation.production_unreachable", "isolation.internet_disconnected"})
# #2376 mode=local: no restore-check password. The access token carries exactly the claims the Telemetry Service
# issues for a local login (app/security/local_service.py _token_pair, without the optional email/name) and
# verifies (app/security/authentication.py: RS256, iss, aud, required exp/iat/sub, nbf; then
# validate_access_claims: typ == "access" and sid naming an active session of that subject).
LOCAL_TOKEN_CHECK = "local_auth.restored_key_token_accepted"
LOCAL_TOKEN_CLAIMS = ("iss", "aud", "sub", "iat", "nbf", "exp", "jti", "sid", "typ")
LOCAL_TOKEN_SECONDS = 300
LOCAL_SESSION_SECONDS = 600
LOCAL_AUTH_PROVIDER = "nexolab-local"
LOCAL_SESSION_USER_AGENT = "nexolab-dr-restore-check"
LOCAL_PASSWORD_KEYS = frozenset({"username", "password_file", "organization_id"})
DEFAULT_ORGANIZATION_ID = "00000000-0000-0000-0000-000000000001"
SAFE_ID = re.compile(r"^[A-Za-z0-9-]{1,64}$")
AUTH_VALUE = re.compile(r"^[!-~]{1,255}$")  # printable ASCII without spaces (written into an env file)
MiB = 1024**2
GiB = 1024**3
DEFAULT_IMAGE_LIMIT = 1536 * 1024  # telemetry EQUIPMENT_IMAGE_MAX_BYTES default
LOCAL_IMAGE_CEILING = 2 * MiB
IMAGE_API_CHECK = "object_storage.images_served_by_api"
DISK_RESERVE_BYTES = 20 * GiB
RESTORE_OVERHEAD_BYTES = 512 * MiB
MIN_MEMORY_RESERVE_MIB = 512
MAX_LOAD_PER_CPU = 0.75
# At most the four services plus one transient helper run at the same time; the guard sums all five.
LOCAL_RESOURCE_DEFAULTS: dict[str, Any] = {
    "container_memory_mib": {"postgres": 256, "telemetry": 320, "object_storage": 96, "mqtt": 48, "helper": 192},
    "cpus": 1.0,
    "pids_limit": 256,
    "memory_reserve_mib": MIN_MEMORY_RESERVE_MIB,
    "restore_size_factor": 8,
    "watch_interval_seconds": 2,
}


class Refused(Exception):
    """Isolation, custody or configuration refuses the run (exit 78)."""


class RestoreFailed(Exception):
    """A restore or verification step failed (exit 1)."""


class ResourceAbort(RestoreFailed):
    """mode=local: the memory watch stopped the run; this run's own resources are removed."""


def _load_module(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / filename)
    if spec is None or spec.loader is None:
        raise Refused(f"{filename} is unavailable")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


drs = _load_module("nexolab_dr_stream", "nexolab-dr-stream.py")
# #1631 leaf C: shared custody receipt validator (single source of the contract).
offdevice = _load_module("nexolab_dr_offdevice_copy", "nexolab-dr-offdevice-copy.py")


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def iso(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def parse_utc(value: Any, label: str) -> datetime:
    if not isinstance(value, str) or not value.endswith("Z"):
        raise Refused(f"{label}: expected a UTC timestamp ending in Z")
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise Refused(f"{label}: invalid timestamp") from exc
    return moment.astimezone(timezone.utc)


def canonical(payload: Any) -> bytes:
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode("utf-8")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> tuple[str, int]:
    digest = hashlib.sha256()
    size = 0
    with path.open("rb") as handle:
        while chunk := handle.read(1024 * 1024):
            digest.update(chunk)
            size += len(chunk)
    return digest.hexdigest(), size


# ----------------------------------------------------------------- configuration


@dataclass(frozen=True)
class Config:
    mode: str
    bundle: Path
    custody_receipt: Path | None
    backup_receipt: Path | None
    key_file: Path
    work_dir: Path
    evidence_dir: Path
    prefix: str
    images: dict[str, str]
    production_hosts: tuple[str, ...]
    probe_ports: tuple[int, ...]
    internet_probes: tuple[tuple[str, int], ...]
    require_offline: bool
    pg_user: str
    pg_database: str
    bucket: str
    local_auth: dict[str, Any]
    source_observation: Path | None
    dashboards: tuple[dict[str, str], ...]
    objectives_file: Path
    ready_timeout_seconds: int
    approved_image_ids: frozenset[str] = field(default_factory=frozenset)
    waivers: frozenset[str] = field(default_factory=frozenset)
    local_resources: dict[str, Any] = field(default_factory=dict)
    mqtt: dict[str, str] = field(default_factory=lambda: {"broker": "dynamic-security"})
    telemetry_settings: dict[str, str] = field(default_factory=dict)
    release_rehearsal: dict[str, str] | None = None

    @property
    def rehearsal(self) -> bool:
        return self.mode == "rehearsal"

    @property
    def local(self) -> bool:
        return self.mode == "local"


def _reject_endpoints(value: Any, path: str = "config") -> None:
    """No connection string, URL or endpoint is accepted anywhere (#1632 isolation)."""
    if isinstance(value, dict):
        for key, item in value.items():
            if FORBIDDEN_CONFIG_KEYS.search(str(key)):
                raise Refused(f"{path}.{key}: connection strings/endpoints are not accepted")
            _reject_endpoints(item, f"{path}.{key}")
    elif isinstance(value, list):
        for index, item in enumerate(value):
            _reject_endpoints(item, f"{path}[{index}]")
    elif isinstance(value, str) and ENDPOINT_VALUE.match(value):
        raise Refused(f"{path}: connection strings/endpoints are not accepted")


def _abs(value: Any, label: str) -> Path:
    if not isinstance(value, str) or not value:
        raise Refused(f"{label} must be a non-empty absolute path")
    path = Path(value)
    if not path.is_absolute():
        raise Refused(f"{label} must be absolute")
    return path


def parse_mqtt(raw: Any) -> dict[str, str]:
    """The site's MQTT broker mode (#2388). Never inferred from the archive: a config that names the wrong mode fails
    the restore check instead of adapting to whatever was captured."""
    if raw is None:
        return {"broker": "dynamic-security"}
    if not isinstance(raw, dict) or set(raw) - MQTT_CONFIG_KEYS:
        raise Refused(f"mqtt accepts only {sorted(MQTT_CONFIG_KEYS)}")
    broker = raw.get("broker")
    if broker not in MQTT_BROKERS:
        raise Refused(f"mqtt.broker must be one of {list(MQTT_BROKERS)}")
    if broker == "dynamic-security":
        if "persistence_file" in raw:
            raise Refused("mqtt.persistence_file applies only to mqtt.broker=persistence")
        return {"broker": broker}
    name = raw.get("persistence_file", "mosquitto.db")
    if not isinstance(name, str) or not PERSISTENCE_FILE.fullmatch(name) or name == "dynamic-security.json":
        raise Refused("mqtt.persistence_file must be a plain file name in the data volume")
    return {"broker": broker, "persistence_file": name}


def parse_telemetry_settings(raw: Any) -> dict[str, str]:
    """#2391: allow-listed production settings for the restored telemetry service, as integers in their bounds."""
    if raw is None:
        return {}
    if not isinstance(raw, dict) or set(raw) - set(TELEMETRY_SETTINGS):
        raise Refused(f"telemetry_settings accepts only {sorted(TELEMETRY_SETTINGS)}")
    settings: dict[str, str] = {}
    for key, value in raw.items():
        low, high = TELEMETRY_SETTINGS[key]
        if type(value) is not int or not low <= value <= high:
            raise Refused(f"telemetry_settings.{key} must be an integer between {low} and {high}")
        settings[key] = str(value)
    return settings


def parse_release_rehearsal(raw: Any, mode: str) -> dict[str, str] | None:
    """#2405: the candidate Telemetry Service image, pinned by its exact image id, and the revision to roll back to.
    Only mode=local takes it: the stage runs on the same disposable restored copy after the restore check passed."""
    if raw is None:
        return None
    if mode != "local":
        raise Refused("release_rehearsal is accepted only in local mode")
    if not isinstance(raw, dict) or set(raw) != RELEASE_REHEARSAL_KEYS:
        raise Refused(f"release_rehearsal must define exactly {sorted(RELEASE_REHEARSAL_KEYS)}")
    image, image_id, revision = raw["candidate_image"], raw["candidate_image_id"], raw["rollback_to"]
    if not isinstance(image, str) or not image or image.startswith("-") or any(c.isspace() for c in image):
        raise Refused("release_rehearsal.candidate_image must be an image reference")
    if not isinstance(image_id, str) or not IMAGE_ID.fullmatch(image_id):
        raise Refused("release_rehearsal.candidate_image_id must be the exact sha256: image id")
    if not isinstance(revision, str) or not ALEMBIC_REVISION.fullmatch(revision):
        raise Refused("release_rehearsal.rollback_to must be an Alembic revision id")
    return {"candidate_image": image, "candidate_image_id": image_id, "rollback_to": revision}


def restored_telemetry_env(*, database_url: str, bucket: str, object_storage_host: str, access_key: str,
                           secret_key: str, organization_id: str, issuer: str, audience: str,
                           settings: dict[str, str]) -> dict[str, str]:
    """The restored telemetry service's environment: the restored stores, the restored local-auth key, no MQTT,
    broker control or retention, and the site's allow-listed production settings (#2391)."""
    return {
        "DATABASE_URL": database_url, "DATABASE_CONNECT_TIMEOUT_SECONDS": "3",
        "MQTT_ENABLED": "false", "BROKER_CONTROL_ENABLED": "false", "RETENTION_ENABLED": "false",
        "OBJECT_STORAGE_BACKEND": "s3", "OBJECT_STORAGE_BUCKET": bucket,
        "OBJECT_STORAGE_ENDPOINT_URL": f"http://{object_storage_host}:9000",
        "OBJECT_STORAGE_PUBLIC_ENDPOINT_URL": f"http://{object_storage_host}:9000",
        "OBJECT_STORAGE_REGION": "us-east-1", "OBJECT_STORAGE_ACCESS_KEY_ID": access_key,
        "OBJECT_STORAGE_SECRET_ACCESS_KEY": secret_key, "OBJECT_STORAGE_FORCE_PATH_STYLE": "true",
        "AUTH_MODE": "jwt", "AUTH_DEFAULT_ORGANIZATION_ID": organization_id, "AUTH_LOCAL_ENABLED": "true",
        "AUTH_LOCAL_PRIVATE_KEY_FILE": "/run/secrets/local-auth/private.pem",
        "AUTH_LOCAL_PUBLIC_KEY_FILE": "/run/secrets/local-auth/public.pem",
        "AUTH_LOCAL_ISSUER": issuer, "AUTH_LOCAL_AUDIENCE": audience,
        "AUTH_LOCAL_PROVIDER": "nexolab-local", "CORS_ALLOWED_ORIGINS": "",
        "INGESTION_SPOOL_PATH": "/app/data/telemetry-ingestion/spool.db",
        **settings,
    }


def mqtt_restore_config(persistence_file: str) -> str:
    """The broker config of the restore check for mqtt.broker=persistence (#2388): the site's persistence settings
    (mosquitto.central.conf) and no listener, so Mosquitto runs in local-only mode inside its container."""
    return ("# NEXOLAB isolated restore check (#2388): the site's persistence settings, no network listener\n"
            "persistence true\n"
            "persistence_location /mosquitto/data/\n"
            f"persistence_file {persistence_file}\n"
            "log_dest stdout\n")


def load_config(path: Path) -> Config:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise Refused("restore configuration is unreadable or invalid JSON") from exc
    if not isinstance(raw, dict) or raw.get("schema_version") != 1 or raw.get("kind") != CONFIG_KIND:
        raise Refused("restore configuration schema is unsupported")
    _reject_endpoints(raw)
    mode = raw.get("mode")
    if mode not in ("site", "rehearsal", "local"):
        raise Refused("mode must be 'site', 'rehearsal' or 'local'")
    media = raw.get("media")
    if not isinstance(media, dict):
        raise Refused("media must name the off-device bundle and its custody receipt (backup_receipt optional)")
    if mode == "local" and (media.get("custody_receipt") is not None or media.get("backup_receipt") is None):
        raise Refused("local mode restores this host's own bundle: media names the bundle and its leaf-A "
                      "backup_receipt, never a custody receipt")
    if mode == "local" and "require_internet_disconnected" in raw:
        raise Refused("local mode records the offline proof as not applicable (same host); do not configure it")
    prefix = raw.get("resource_prefix")
    if not isinstance(prefix, str) or not PREFIX.fullmatch(prefix) or PRODUCTION_RESOURCE.match(prefix):
        raise Refused("resource_prefix must match nx-dr-<name> (never a production resource name)")
    images = raw.get("images")
    required_images = {"telemetry", "postgres", "object_storage", "mqtt"}
    if not isinstance(images, dict) or set(images) != required_images or not all(
        isinstance(v, str) and v and not v.startswith("-") and " " not in v for v in images.values()
    ):
        raise Refused("images must define exactly telemetry, postgres, object_storage and mqtt references")
    hosts = raw.get("production_hosts", [])
    if not isinstance(hosts, list) or not all(isinstance(h, str) and h for h in hosts):
        raise Refused("production_hosts must be a list of host names or addresses")
    all_hosts = tuple(dict.fromkeys([*DEFAULT_PRODUCTION_HOSTS, *hosts]))
    if mode == "site" and len(hosts) == 0:
        raise Refused("site mode requires production_hosts (edge-01 addresses/names) to prove isolation")
    ports = raw.get("production_probe_ports", list(DEFAULT_PROBE_PORTS))
    if not isinstance(ports, list) or not ports or not all(type(p) is int and 0 < p < 65536 for p in ports):
        raise Refused("production_probe_ports must be a non-empty list of TCP ports")
    probes_raw = raw.get("internet_probes", [list(p) for p in DEFAULT_INTERNET_PROBES])
    try:
        probes = tuple((str(ipaddress.ip_address(h)), int(p)) for h, p in probes_raw)
    except (TypeError, ValueError) as exc:
        raise Refused("internet_probes must be [ip, port] pairs") from exc
    require_offline = raw.get("require_internet_disconnected", mode == "site")
    if mode == "site" and require_offline is not True:
        raise Refused("site mode requires require_internet_disconnected=true (offline proof)")
    pg = raw.get("postgres", {})
    pg_user, pg_db = pg.get("user", "nexolab"), pg.get("database", "nexolab")
    if not PG_IDENT.fullmatch(str(pg_user)) or not PG_IDENT.fullmatch(str(pg_db)):
        raise Refused("postgres user/database must be simple identifiers")
    bucket = raw.get("object_storage", {}).get("bucket", "nexolab-equipment-images")
    if not BUCKET.fullmatch(str(bucket)):
        raise Refused("object_storage.bucket is invalid")
    local_auth = raw.get("local_auth")
    if mode == "local":
        # #2376: no password. The restore check signs its own short-lived token with the restored key for an
        # active account and organization read from the restored database (Restore.select_check_account).
        local_auth = {} if local_auth is None else local_auth
        if not isinstance(local_auth, dict):
            raise Refused("local_auth must be an object; local mode accepts only issuer and audience")
        stale = sorted(LOCAL_PASSWORD_KEYS & set(local_auth))
        if stale:
            raise Refused("local mode uses no restore-check password: it signs a short-lived token with the restored "
                          "key for an active account read from the restored database; remove local_auth."
                          + ", local_auth.".join(stale))
        unknown = sorted(set(local_auth) - {"issuer", "audience"})
        if unknown:
            raise Refused(f"local mode accepts only local_auth.issuer and local_auth.audience, not: {', '.join(unknown)}")
        for name in ("issuer", "audience"):
            if name in local_auth and not AUTH_VALUE.fullmatch(str(local_auth[name])):
                raise Refused(f"local_auth.{name} must be printable text without spaces")
    else:
        if not isinstance(local_auth, dict):
            raise Refused("local_auth (username, password_file, organization_id) is required")
        if not isinstance(local_auth.get("username"), str) or not local_auth["username"]:
            raise Refused("local_auth.username is required")
        _abs(local_auth.get("password_file"), "local_auth.password_file")
        if not UUID.fullmatch(str(local_auth.get("organization_id", ""))):
            raise Refused("local_auth.organization_id must be a UUID")
    verification = raw.get("verification", {})
    observation = verification.get("source_observation")
    dashboards = verification.get("dashboards", [])
    if not isinstance(dashboards, list) or not all(isinstance(d, dict) for d in dashboards):
        raise Refused("verification.dashboards must be a list")
    for item in dashboards:
        if not UUID.fullmatch(str(item.get("id", ""))):
            raise Refused("dashboard id must be a UUID")
        parse_utc(item.get("from"), "dashboard.from")
        parse_utc(item.get("to"), "dashboard.to")
    if mode == "site" and (observation is None or not dashboards):
        raise Refused("site mode requires a source observation and at least one saved dashboard to compare")
    timeout = raw.get("ready_timeout_seconds", 900)
    if type(timeout) is not int or not 30 <= timeout <= 7200:
        raise Refused("ready_timeout_seconds must be between 30 and 7200")
    waivers = raw.get("rehearsal_waivers", [])
    if not isinstance(waivers, list) or not set(waivers) <= WAIVABLE:
        raise Refused(f"rehearsal_waivers may only contain {sorted(WAIVABLE)}")
    if waivers and mode != "rehearsal":
        raise Refused(f"waivers are forbidden in {mode} mode")
    local_resources = parse_local_resources(raw.get("local_resources"), mode)
    mqtt = parse_mqtt(raw.get("mqtt"))
    telemetry_settings = parse_telemetry_settings(raw.get("telemetry_settings"))
    release_rehearsal = parse_release_rehearsal(raw.get("release_rehearsal"), mode)
    approved = raw.get("approved_image_ids", [])
    if not isinstance(approved, list) or not all(isinstance(i, str) and i.startswith("sha256:") for i in approved):
        raise Refused("approved_image_ids must list sha256: image ids")
    config = Config(
        mode=mode,
        bundle=_abs(media.get("bundle"), "media.bundle"),
        custody_receipt=(_abs(media.get("custody_receipt"), "media.custody_receipt") if mode != "local" else None),
        backup_receipt=(_abs(media["backup_receipt"], "media.backup_receipt")
                        if media.get("backup_receipt") is not None else None),
        key_file=_abs(raw.get("key_file"), "key_file"),
        work_dir=_abs(raw.get("work_dir"), "work_dir"),
        evidence_dir=_abs(raw.get("evidence_dir"), "evidence_dir"),
        prefix=prefix,
        images=dict(images),
        production_hosts=all_hosts,
        probe_ports=tuple(ports),
        internet_probes=probes,
        require_offline=bool(require_offline),
        pg_user=str(pg_user),
        pg_database=str(pg_db),
        bucket=str(bucket),
        local_auth=({
            "issuer": str(local_auth.get("issuer", "urn:nexolab:local")),
            "audience": str(local_auth.get("audience", "nexolab-api")),
        } if mode == "local" else {
            "username": local_auth["username"],
            "password_file": _abs(local_auth["password_file"], "local_auth.password_file"),
            "organization_id": local_auth["organization_id"],
            "issuer": str(local_auth.get("issuer", "urn:nexolab:local")),
            "audience": str(local_auth.get("audience", "nexolab-api")),
        }),
        source_observation=_abs(observation, "verification.source_observation") if observation else None,
        dashboards=tuple({"id": d["id"], "from": d["from"], "to": d["to"],
                          "timezone": str(d.get("timezone", "UTC"))} for d in dashboards),
        objectives_file=_abs(raw.get("objectives_file", str(ROOT / "security" / "disaster-recovery-assets.json")),
                             "objectives_file"),
        ready_timeout_seconds=timeout,
        approved_image_ids=frozenset(approved),
        waivers=frozenset(waivers),
        local_resources=local_resources,
        mqtt=mqtt,
        telemetry_settings=telemetry_settings,
        release_rehearsal=release_rehearsal,
    )
    inputs = tuple(p for p in (config.bundle, config.custody_receipt, config.backup_receipt, config.key_file) if p)
    for output in (config.work_dir, config.evidence_dir):
        for item in inputs:
            if output == item or output in item.parents:
                raise Refused("work_dir/evidence_dir must not contain the read-only inputs")
    return config


def parse_local_resources(value: Any, mode: str) -> dict[str, Any]:
    """#2360: per-container limits and guard settings. Only mode=local accepts them (site/rehearsal unchanged)."""
    if mode != "local":
        if value is not None:
            raise Refused("local_resources is accepted only in local mode")
        return {}
    value = {} if value is None else value
    if not isinstance(value, dict) or not set(value) <= set(LOCAL_RESOURCE_DEFAULTS):
        raise Refused(f"local_resources may only contain {sorted(LOCAL_RESOURCE_DEFAULTS)}")
    memory = dict(LOCAL_RESOURCE_DEFAULTS["container_memory_mib"])
    given = value.get("container_memory_mib", {})
    if not isinstance(given, dict) or not set(given) <= set(memory):
        raise Refused(f"local_resources.container_memory_mib keys are {sorted(memory)}")
    memory.update(given)
    if not all(type(v) is int and 32 <= v <= 4096 for v in memory.values()):
        raise Refused("container memory limits must be integers between 32 and 4096 MiB")
    cpus = value.get("cpus", LOCAL_RESOURCE_DEFAULTS["cpus"])
    if type(cpus) not in (int, float) or not 0.1 <= cpus <= 4:
        raise Refused("local_resources.cpus must be a number between 0.1 and 4")
    pids = value.get("pids_limit", LOCAL_RESOURCE_DEFAULTS["pids_limit"])
    if type(pids) is not int or not 32 <= pids <= 4096:
        raise Refused("local_resources.pids_limit must be an integer between 32 and 4096")
    reserve = value.get("memory_reserve_mib", LOCAL_RESOURCE_DEFAULTS["memory_reserve_mib"])
    if type(reserve) is not int or not MIN_MEMORY_RESERVE_MIB <= reserve <= 4096:
        raise Refused(f"local_resources.memory_reserve_mib must be an integer >= {MIN_MEMORY_RESERVE_MIB}")
    factor = value.get("restore_size_factor", LOCAL_RESOURCE_DEFAULTS["restore_size_factor"])
    if type(factor) is not int or not 2 <= factor <= 64:
        raise Refused("local_resources.restore_size_factor must be an integer between 2 and 64")
    interval = value.get("watch_interval_seconds", LOCAL_RESOURCE_DEFAULTS["watch_interval_seconds"])
    if type(interval) is not int or not 1 <= interval <= 60:
        raise Refused("local_resources.watch_interval_seconds must be an integer between 1 and 60")
    return {"container_memory_mib": memory, "cpus": float(cpus), "pids_limit": pids, "memory_reserve_mib": reserve,
            "restore_size_factor": factor, "watch_interval_seconds": interval}


def resource_limit_flags(resources: dict[str, Any], role: str) -> list[str]:
    """``docker run`` limits for one container: memory with no swap (``--memory-swap`` = ``--memory``)."""
    memory = resources["container_memory_mib"][role.replace("-", "_")]
    return ["--memory", f"{memory}m", "--memory-swap", f"{memory}m", "--cpus", f"{resources['cpus']:g}",
            "--pids-limit", str(resources["pids_limit"])]


def expected_limits(resources: dict[str, Any], role: str) -> dict[str, int]:
    """The same limits as Docker reports them in ``HostConfig``."""
    memory = resources["container_memory_mib"][role.replace("-", "_")] * MiB
    return {"memory": memory, "memory_swap": memory, "nano_cpus": int(round(resources["cpus"] * 1e9)),
            "pids_limit": resources["pids_limit"]}


def read_mem_available(path: Path = Path("/proc/meminfo")) -> int:
    for line in path.read_text(encoding="ascii").splitlines():
        if line.startswith("MemAvailable:"):
            return int(line.split()[1]) * 1024
    raise OSError("MemAvailable is not reported")


def nearest_free_bytes(path: Path) -> int:
    probe = path
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    return shutil.disk_usage(probe).free


def local_resource_preflight(resources: dict[str, Any], *, mem_available: int, load1: float, cpus: int,
                             free: dict[str, int], bundle_bytes: int) -> dict[str, Any]:
    """MemAvailable >= sum of the container limits + reserve; 1-min load <= 0.75 x CPUs;
    free space >= 20 GiB + the estimated restore size on the staging and Docker file systems."""
    limits_mib = sum(resources["container_memory_mib"].values())
    reserve_mib = resources["memory_reserve_mib"]
    memory_required = (limits_mib + reserve_mib) * MiB
    max_load = MAX_LOAD_PER_CPU * cpus
    estimate = RESTORE_OVERHEAD_BYTES + resources["restore_size_factor"] * bundle_bytes
    free_required = DISK_RESERVE_BYTES + estimate
    findings: list[str] = []
    if mem_available < memory_required:
        findings.append(f"MemAvailable {mem_available // MiB} MiB < container limits {limits_mib} MiB "
                        f"+ reserve {reserve_mib} MiB")
    if load1 > max_load:
        findings.append(f"1-minute load {load1:.2f} > {MAX_LOAD_PER_CPU} x {cpus} CPUs")
    for location, available in sorted(free.items()):
        if available < free_required:
            findings.append(f"free space on {location} {available} < 20 GiB reserve + estimated restore {estimate}")
    return {"passed": not findings, "findings": findings, "mem_available_bytes": mem_available,
            "memory_required_bytes": memory_required, "container_memory_mib": dict(resources["container_memory_mib"]),
            "memory_reserve_mib": reserve_mib, "load_1m": round(load1, 2), "max_load_1m": max_load, "cpus": cpus,
            "free_bytes": dict(free), "free_required_bytes": free_required, "estimated_restore_bytes": estimate}


class ResourceWatch:
    """mode=local: samples MemAvailable around every Docker call and every few seconds in the background.

    Below the reserve it trips once: ``on_trip`` removes this run's own labelled containers at once and
    the next Docker call raises ResourceAbort, so the restore unwinds (plaintext removed) and the
    caller tears down the remaining labelled resources."""

    def __init__(self, reserve_bytes: int, meminfo: Callable[[], int], interval: float,
                 on_trip: Callable[[], Any]) -> None:
        self.reserve_bytes = reserve_bytes
        self.meminfo = meminfo
        self.interval = interval
        self.on_trip = on_trip
        self.armed = False
        self.tripped: str | None = None
        self.samples = 0
        self.lowest: int | None = None
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def sample(self) -> None:
        if not self.armed:
            return
        try:
            available: int | None = self.meminfo()
        except (OSError, ValueError):
            available = None
        trip = False
        with self._lock:
            self.samples += 1
            if available is not None:
                self.lowest = available if self.lowest is None else min(self.lowest, available)
            if self.tripped is None and (available is None or available < self.reserve_bytes):
                self.tripped = ("MemAvailable could not be read" if available is None else
                                f"MemAvailable {available // MiB} MiB fell below the reserve "
                                f"{self.reserve_bytes // MiB} MiB")
                trip = True
        if trip:
            with contextlib.suppress(Exception):
                self.on_trip()

    def check(self) -> None:
        self.sample()
        if self.tripped is not None:
            raise ResourceAbort(f"resource watch stopped the restore: {self.tripped}")

    def start(self) -> None:
        self.armed = True
        self.sample()
        self._thread = threading.Thread(target=self._loop, name="nx-dr-memory-watch", daemon=True)
        self._thread.start()

    def _loop(self) -> None:
        while not self._stop.wait(self.interval):
            self.sample()

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=self.interval + 5)

    def summary(self) -> dict[str, Any]:
        return {"reserve_bytes": self.reserve_bytes, "lowest_mem_available_bytes": self.lowest,
                "samples": self.samples, "interval_seconds": self.interval, "tripped": self.tripped}


# ----------------------------------------------------------------- isolation


def check_environment(environ: dict[str, str]) -> list[str]:
    """Names of production endpoint variables present in the environment (values never logged)."""
    return sorted(name for name in environ if name in FORBIDDEN_ENV_EXACT
                  or any(name.startswith(prefix) for prefix in FORBIDDEN_ENV_PREFIXES))


def _default_resolve(host: str) -> list[str]:
    try:
        return sorted({info[4][0] for info in socket.getaddrinfo(host, None)})
    except (socket.gaierror, UnicodeError, OSError):
        return []


def _default_connect(address: str, port: int, timeout: float) -> bool:
    try:
        with socket.create_connection((address, port), timeout=timeout):
            return True
    except OSError:
        return False


def check_production_isolation(hosts: Iterable[str], ports: Iterable[int], *,
                               resolve: Callable[[str], list[str]] = _default_resolve,
                               connect: Callable[[str, int, float], bool] = _default_connect,
                               timeout: float = 1.5) -> dict[str, Any]:
    """Every production host must be unresolvable and every literal address unreachable."""
    findings: list[str] = []
    checked: list[dict[str, Any]] = []
    all_addresses: set[str] = set()
    for host in hosts:
        try:
            literal = str(ipaddress.ip_address(host))
        except ValueError:
            literal = None
        addresses = [literal] if literal else resolve(host)
        all_addresses.update(addresses)
        if addresses and literal is None:
            findings.append(f"production host name resolves: {host}")
        reachable = sorted({port for address in addresses for port in ports if connect(address, port, timeout)})
        if reachable:
            findings.append(f"production host reachable: {host} (TCP ports {reachable})")
        checked.append({"host_sha256": sha256_bytes(host.encode()), "resolved": bool(addresses) and literal is None,
                        "reachable": bool(reachable)})
    return {"checked": checked, "findings": findings, "isolated": not findings, "addresses": sorted(all_addresses)}


def check_internet(probes: Iterable[tuple[str, int]], *,
                   connect: Callable[[str, int, float], bool] = _default_connect,
                   timeout: float = 2.0) -> dict[str, Any]:
    reachable = [f"{host}:{port}" for host, port in probes if connect(host, port, timeout)]
    return {"internet_reachable": bool(reachable), "reachable_probes": reachable}


def target_fingerprint(facts: dict[str, str]) -> str:
    """Stable identity of the restore target; recorded as restore_target_identity_sha256."""
    return sha256_bytes(b"nexolab-dr-restore-target\x00" + canonical(facts))


def collect_target_facts(docker_info: dict[str, Any]) -> dict[str, str]:
    machine_id = ""
    for candidate in ("/etc/machine-id", "/var/lib/dbus/machine-id"):
        with contextlib.suppress(OSError):
            machine_id = Path(candidate).read_text(encoding="ascii").strip()
            break
    return {
        "hostname": socket.gethostname(),
        "machine_id": machine_id,
        "host_architecture": platform.machine(),
        "host_system": platform.system(),
        "docker_engine_id": str(docker_info.get("ID", "")),
        "docker_architecture": str(docker_info.get("Architecture", "")),
        "docker_kernel": str(docker_info.get("KernelVersion", "")),
    }


# ----------------------------------------------------------------- custody


def read_json_file(path: Path, label: str, limit: int = 1024 * 1024) -> tuple[dict[str, Any], bytes]:
    try:
        if path.is_symlink() or not path.is_file():
            raise Refused(f"{label} must be a regular non-symlink file")
        data = path.read_bytes()
    except OSError as exc:
        raise Refused(f"{label} is not readable") from exc
    if not 0 < len(data) <= limit:
        raise Refused(f"{label} size is invalid")
    try:
        value = json.loads(data.decode("utf-8"))
    except (UnicodeError, json.JSONDecodeError) as exc:
        raise Refused(f"{label} is not valid JSON") from exc
    if not isinstance(value, dict):
        raise Refused(f"{label} must be a JSON object")
    return value, data


def validate_custody_receipt(receipt: dict[str, Any]) -> dict[str, Any]:
    """Exact nexolab-dr-custody-receipt-v1 contract, validated by the leaf-C (#1631) shared validator."""
    try:
        return offdevice.validate_custody_receipt(receipt)
    except offdevice.CopyFailed as exc:
        raise Refused(str(exc)) from exc


def validate_store_list(stores: Any, label: str) -> list[dict[str, Any]]:
    """All eight v2 stores exactly once; only rebuildable stores may be excluded (with a reason)."""
    if not isinstance(stores, list) or not all(isinstance(s, dict) for s in stores):
        raise Refused(f"{label}: stores are missing")
    if sorted(s.get("id") for s in stores) != sorted(V2_STORES):
        raise Refused(f"{label}: does not classify all eight stores exactly once")
    for store in stores:
        if store.get("disposition") == "rebuildable_excluded":
            if store["id"] not in REBUILDABLE or len(str(store.get("reason", "")).strip()) < 10:
                raise Refused(f"{label}: {store['id']}: invalid exclusion")
        elif store.get("disposition") != "capture":
            raise Refused(f"{label}: {store.get('id')}: unknown disposition")
    return stores


def verify_custody(*, bundle_path: Path, custody: dict[str, Any], key: bytes) -> dict[str, Any]:
    """Re-verifies the off-device copy against its custody receipt (no decryption yet)."""
    validate_custody_receipt(custody)
    if bundle_path.name != custody["bundle_name"]:
        raise Refused("bundle file name does not match the custody receipt")
    if bundle_path.is_symlink() or not bundle_path.is_file():
        raise Refused("bundle must be a regular non-symlink file on the off-device media")
    digest, size = sha256_file(bundle_path)
    if digest != custody["bundle_sha256"] or size != custody["bundle_bytes"]:
        raise Refused("bundle hash/size does not match the custody receipt")
    # sha256 of the raw key file bytes (leaf-C contract); NOT the domain-separated stream key_fingerprint.
    if sha256_bytes(key) != custody["key_fingerprint_sha256"]:
        raise Refused("key file does not match the custody receipt key fingerprint")
    return {"bundle_sha256": digest, "bundle_bytes": size}


def bind_source_manifest(custody: dict[str, Any], stream_manifest: dict[str, Any]) -> str:
    """Leaf C records sha256(canonical_json(decrypted in-stream manifest)); recomputed after authentication."""
    if custody["source_manifest_sha256"] != sha256_bytes(drs.canonical_json(stream_manifest)):
        raise Refused("custody source_manifest_sha256 does not match the authenticated stream manifest")
    return "in_stream_manifest_canonical_sha256"


def compare_stream_with_manifest(entries: list[Any], manifest: dict[str, Any]) -> dict[str, dict]:
    """The authenticated stream must contain exactly the captured stores its manifest declares."""
    if manifest.get("kind") != "nexolab-dr-stream-manifest":
        raise Refused("stream manifest kind is unexpected")
    stores = validate_store_list(manifest.get("stores"), "stream manifest")
    captured = {s["id"]: s for s in stores if s.get("disposition") == "capture"}
    by_store: dict[str, Any] = {}
    for entry in entries:
        if entry.store in by_store:
            raise Refused(f"stream contains more than one entry for {entry.store}")
        by_store[entry.store] = entry
    if set(by_store) != set(captured):
        raise Refused("stream entries do not match the captured stores of the manifest")
    for store_id, store in captured.items():
        entry = by_store[store_id]
        if (entry.path, entry.size, entry.sha256) != (store.get("entry_path"), store.get("size"), store.get("sha256")):
            raise Refused(f"{store_id}: stream entry does not match the manifest")
    parse_utc(manifest.get("created_at"), "stream manifest created_at")
    return {store_id: {"path": e.path, "size": e.size, "sha256": e.sha256, "format": e.content_format}
            for store_id, e in by_store.items()}


def cross_check_backup_receipt(backup: dict[str, Any], *, bundle_name: str, bundle_sha256: str, bundle_bytes: int,
                               key: bytes, manifest: dict[str, Any]) -> None:
    """Optional: the leaf-A receipt usually stays on the (lost) Pi; when it is available it must agree."""
    if backup.get("kind") != BACKUP_RECEIPT_KIND or backup.get("schema_version") != 1 or \
            backup.get("format") != drs.FORMAT:
        raise Refused("backup receipt is not a nexolab-dr-backup-receipt v1 for nexolab-dr-stream-v1")
    if backup.get("bundle") != {"file": bundle_name, "size": bundle_bytes, "sha256": bundle_sha256}:
        raise Refused("bundle hash/size/name does not match the leaf-A backup receipt")
    if backup.get("key_fingerprint") != drs.key_fingerprint(key):
        raise Refused("key file does not match the backup receipt key fingerprint")
    receipt_stores = [{k: v for k, v in s.items() if k != "duration_seconds"}
                      for s in validate_store_list(backup.get("stores"), "backup receipt")]
    if receipt_stores != manifest.get("stores") or backup.get("created_at") != manifest.get("created_at"):
        raise Refused("leaf-A backup receipt does not match the authenticated stream manifest")


@contextlib.contextmanager
def plaintext_session(bundle: Path, key: bytes, staging: Path) -> Iterator[tuple[Path, Any]]:
    """Decrypts into a NEW private directory and always removes it afterwards."""
    if staging.exists():
        raise Refused("plaintext staging directory already exists")
    try:
        result = drs.extract_file(bundle, key, staging)  # removes partial plaintext itself on failure
    except drs.StreamFailure as exc:
        raise RestoreFailed(f"isolated extract failed: {exc}") from exc
    try:
        yield staging, result
    finally:
        remove_tree(staging)


def remove_tree(path: Path) -> None:
    def _make_writable(function, target, _exc):  # pragma: no cover - platform specific
        with contextlib.suppress(OSError):
            os.chmod(target, 0o700)
            function(target)
    if path.exists():
        if sys.version_info >= (3, 12):
            shutil.rmtree(path, onexc=_make_writable)
        else:  # pragma: no cover
            shutil.rmtree(path, onerror=_make_writable)


# ----------------------------------------------------------------- PostgreSQL archive


COPY_HEADER = re.compile(r'^COPY ((?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)\.(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)) \((.*)\) FROM stdin;$')
IDENT_PART = re.compile(r'"((?:[^"]|"")+)"|([A-Za-z_][A-Za-z0-9_$]*)')


def split_qualified(name: str) -> tuple[str, str]:
    parts = [(quoted.replace('""', '"') if quoted else plain) for quoted, plain in IDENT_PART.findall(name)]
    if len(parts) != 2:
        raise RestoreFailed(f"unexpected table identifier in archive: {name[:80]}")
    return parts[0], parts[1]


def quote_ident(value: str) -> str:
    return '"' + value.replace('"', '""') + '"'


def normalize_timestamp(value: str) -> str:
    """COPY/psql timestamptz text -> canonical UTC ISO (microseconds)."""
    text = value.strip().replace(" ", "T", 1)
    match = re.fullmatch(r"(.*?)([+-]\d{2})(?::?(\d{2}))?(?::?(\d{2}))?$", text)
    if match and "T" in match.group(1):
        hours, minutes = match.group(2), match.group(3) or "00"
        text = f"{match.group(1)}{hours}:{minutes}"
    moment = datetime.fromisoformat(text)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")


def parse_archive_data(lines: Iterable[str], *, latest_table: tuple[str, str] = ("public", "telemetry_samples"),
                       channel_columns: tuple[str, ...] = ("node_id", "equipment_id", "channel_id", "metric"),
                       time_column: str = "captured_at") -> dict[str, Any]:
    """Counts COPY rows per table in ``pg_restore --data-only -f -`` output (independent of the restore).

    Also derives the latest ``captured_at`` per channel from the archived telemetry rows.
    """
    counts: dict[str, int] = {}
    latest: dict[str, str] = {}
    current: tuple[str, str] | None = None
    indices: tuple[list[int], int] | None = None
    for raw in lines:
        line = raw.rstrip("\n")
        if current is None:
            match = COPY_HEADER.match(line)
            if match:
                current = split_qualified(match.group(1))
                key = f"{current[0]}.{current[1]}"
                if key in counts:
                    raise RestoreFailed(f"duplicate COPY block for {key}")
                counts[key] = 0
                indices = None
                if current == latest_table:
                    columns = [split_qualified(f'x.{c.strip()}')[1] for c in match.group(2).split(",")]
                    if all(c in columns for c in (*channel_columns, time_column)):
                        indices = ([columns.index(c) for c in channel_columns], columns.index(time_column))
            continue
        if line == "\\.":
            current = None
            continue
        counts[f"{current[0]}.{current[1]}"] += 1
        if indices is not None:
            fields = line.split("\t")
            channel = "|".join("" if fields[i] == "\\N" else fields[i] for i in indices[0])
            stamp = fields[indices[1]]
            if stamp != "\\N":
                value = normalize_timestamp(stamp)
                if value > latest.get(channel, ""):
                    latest[channel] = value
    if current is not None:
        raise RestoreFailed("archive data stream ended inside a COPY block")
    return {"table_counts": counts, "latest_captured_at": latest}


def parse_domain_tables(sql_text: str) -> dict[str, str]:
    """Reuses the domain -> table mapping of scripts/disaster-recovery-domain-counts.sql.

    That file counts fixture rows only (synthetic CI ids); for a real restore the full table is compared.
    """
    pairs = re.findall(r"'([a-z_]+)',\s*\(SELECT count\(\*\) FROM ([a-z_]+)", sql_text)
    if not pairs:
        raise RestoreFailed("domain counts SQL could not be parsed")
    return {domain: f"public.{table}" for domain, table in pairs}


EXTRA_DOMAINS = {
    "telemetry_samples": "public.telemetry_samples",
    "telemetry_latest": "public.telemetry_latest",
    "live_dashboards": "public.live_dashboards",
    "live_dashboard_items": "public.live_dashboard_items",
    "local_accounts": "public.security_local_accounts",
    "organizations": "public.security_organizations",
    "audit_events": "public.security_audit_events",
}


def compare_counts(expected: dict[str, int], restored: dict[str, int]) -> list[dict[str, Any]]:
    """Exact equality per table; any difference (or missing table) is a FAIL."""
    differences = []
    for table in sorted(set(expected) | set(restored)):
        left, right = expected.get(table), restored.get(table)
        if left != right:
            differences.append({"table": table, "archive": left, "restored": right})
    return differences


def compare_latest(expected: dict[str, str], restored: dict[str, str]) -> list[dict[str, Any]]:
    return [{"channel": channel, "archive": expected.get(channel), "restored": restored.get(channel)}
            for channel in sorted(set(expected) | set(restored)) if expected.get(channel) != restored.get(channel)]


def compare_with_observation(observation: dict[str, Any], restored_counts: dict[str, int],
                             restored_latest: dict[str, str], backup_created_at: datetime) -> dict[str, Any]:
    """Source (production) observation taken read-only AFTER the backup: growth is explained by the
    consistency boundary (append-only data newer than the snapshot), anything else is a FAIL."""
    failures: list[str] = []
    explained: list[str] = []
    for table, source in sorted((observation.get("table_counts") or {}).items()):
        restored = restored_counts.get(table)
        if restored is None:
            failures.append(f"{table}: present in source, missing after restore")
        elif restored > source:
            failures.append(f"{table}: restored {restored} > source {source}")
        elif restored < source:
            explained.append(f"{table}: source grew by {source - restored} after the backup snapshot")
    backup_point = normalize_timestamp(iso(backup_created_at))
    for channel, raw_source in sorted((observation.get("latest_captured_at") or {}).items()):
        source = normalize_timestamp(raw_source)
        restored = restored_latest.get(channel)
        if restored == source:
            continue
        if restored is not None and restored > source:
            failures.append(f"{channel}: restored latest {restored} newer than source {source}")
        elif source > backup_point:
            explained.append(f"{channel}: source sample(s) newer than the backup point ({restored} < {source})")
        else:
            failures.append(f"{channel}: restored {restored} != source {source} although older than the backup")
    return {"failures": failures, "explained_by_consistency_boundary": explained, "passed": not failures}


# ----------------------------------------------------------------- RPO / RTO


def compute_rpo_rto(*, backup_created_at: datetime, restore_started_at: datetime, ready_at: datetime | None,
                    newest_data_at: datetime | None, objectives: dict[str, Any]) -> dict[str, Any]:
    """RPO = backup age when the restored stack became ready; RTO = restore start -> /health/ready."""
    result: dict[str, Any] = {
        "backup_created_at": iso(backup_created_at),
        "restore_started_at": iso(restore_started_at),
        "ready_at": iso(ready_at) if ready_at else None,
        "definition": {
            "rpo_seconds": "ready_at - backup receipt created_at (capture start; conservative)",
            "rto_seconds": "restore_started_at (custody verification start) -> first /health/ready with database=ready",
        },
    }
    rpo = (ready_at or restore_started_at) - backup_created_at
    result["rpo_seconds"] = round(rpo.total_seconds(), 3)
    result["rto_seconds"] = round((ready_at - restore_started_at).total_seconds(), 3) if ready_at else None
    result["newest_restored_sample_age_seconds"] = (
        round(((ready_at or restore_started_at) - newest_data_at).total_seconds(), 3) if newest_data_at else None
    )
    rpo_objective = objectives.get("software_rpo_seconds")
    rto_objective = objectives.get("software_restore_target_seconds")
    result["objectives"] = {"software_rpo_seconds": rpo_objective, "software_restore_target_seconds": rto_objective}
    gaps: dict[str, Any] = {}
    if isinstance(rpo_objective, (int, float)):
        gaps["rpo_gap_seconds"] = round(result["rpo_seconds"] - rpo_objective, 3)
        gaps["rpo_objective_met"] = result["rpo_seconds"] <= rpo_objective
    if isinstance(rto_objective, (int, float)) and result["rto_seconds"] is not None:
        gaps["rto_gap_seconds"] = round(result["rto_seconds"] - rto_objective, 3)
        gaps["rto_objective_met"] = result["rto_seconds"] <= rto_objective
    result["gaps"] = gaps
    result["note"] = ("software objectives in security/disaster-recovery-assets.json describe the quiesced CI "
                      "drill (RPO 0 s); a scheduled daily backup has an RPO of up to the schedule interval plus "
                      "the capture time, so a positive rpo_gap_seconds is expected and must be accepted or the "
                      "objective changed by the owner")
    return result


# ----------------------------------------------------------------- receipt


@dataclass
class Checks:
    items: list[dict[str, Any]] = field(default_factory=list)
    waivers: frozenset[str] = field(default_factory=frozenset)

    def add(self, name: str, passed: bool, detail: Any = None) -> bool:
        item = {"name": name, "passed": bool(passed), "detail": detail}
        if not passed and name in self.waivers:
            item["waived"] = True  # rehearsal only; reported in the status, never hidden
        self.items.append(item)
        return bool(passed) or bool(item.get("waived"))

    def not_applicable(self, name: str, reason: str) -> None:
        """mode=local only: a proof that cannot be meaningful on the same host. Not a pass, not a waiver."""
        self.items.append({"name": name, "passed": None, "not_applicable": True, "detail": reason})

    @property
    def passed(self) -> bool:
        return bool(self.items) and all(item["passed"] or item.get("waived") or item.get("not_applicable")
                                        for item in self.items)

    def failed(self) -> list[str]:
        return [item["name"] for item in self.items
                if not item["passed"] and not item.get("waived") and not item.get("not_applicable")]

    def not_applicable_names(self) -> list[str]:
        return [item["name"] for item in self.items if item.get("not_applicable")]

    def waived(self) -> list[str]:
        return [item["name"] for item in self.items if item.get("waived")]


REQUIRED_CHECKS = (
    "isolation.environment", "isolation.production_unreachable", "isolation.internal_network",
    "isolation.no_published_ports", "isolation.container_egress_blocked", "custody.verified",
    "stream.authenticated", "stream.matches_custody_manifest", "postgresql.restored",
    "postgresql.row_counts_equal_archive", "postgresql.latest_captured_at_equal_archive",
    "postgresql.migrations_at_head", "object_storage.tree_equals_archive",
    "object_storage.reference_integrity", "object_storage.bucket_private", "mqtt.dynamic_security_present", "mqtt.broker_started",
    "local_auth.keypair_matches", "application.ready_database", "local_auth.login_with_restored_keys",
    "plaintext.removed",
)
# mode=local: the leaf-A receipt replaces the custody receipt; the resource guard, the applied
# container limits and the memory watch are required; the two same-host proofs are not applicable.
LOCAL_REQUIRED_CHECKS = tuple(
    {"custody.verified": "local.backup_receipt_verified",
     "stream.matches_custody_manifest": "stream.matches_backup_receipt",
     "local_auth.login_with_restored_keys": LOCAL_TOKEN_CHECK}.get(name, name)
    for name in REQUIRED_CHECKS
) + ("isolation.internet_disconnected", "resources.preflight", "resources.container_limits",
     "resources.memory_watch")


def evaluate_status(checks: Checks, *, rehearsal: bool = False, mode: str | None = None,
                    mqtt_broker: str = "dynamic-security") -> str:
    mode = mode or ("rehearsal" if rehearsal else "site")
    rehearsal = mode == "rehearsal"
    required = LOCAL_REQUIRED_CHECKS if mode == "local" else REQUIRED_CHECKS
    if mqtt_broker == "persistence":
        # #2388: a persistence-only broker has no dynamic-security file; its restored persistence is required instead
        required = tuple("mqtt.persistence_restored" if name == "mqtt.dynamic_security_present" else name
                         for name in required)
    names = {item["name"] for item in checks.items}
    missing = [name for name in required if name not in names]
    if missing or not checks.passed:
        return "FAIL"
    not_applicable = set(checks.not_applicable_names())
    if mode == "local":
        # Same-host check: exactly the two production proofs are not applicable; nothing is ever waived.
        if checks.waived() or not_applicable != LOCAL_NOT_APPLICABLE:
            return "FAIL"
        return LOCAL_STATUS
    if not_applicable:
        return "FAIL"
    if checks.waived():
        return "REHEARSAL_PASS_WITH_WAIVERS" if rehearsal else "FAIL"
    return "REHEARSAL_PASS" if rehearsal else "PASS"


def store_verification_block(store_id: str, verification: dict[str, Any], passed: bool) -> dict[str, Any]:
    return {
        "status": "verified" if passed else "failed",
        "new_target": True,
        "source_untouched": True,
        "verification": verification,
        "verification_sha256": sha256_bytes(canonical({"store": store_id, "verification": verification})),
    }


def write_receipt(receipt: dict[str, Any], evidence_dir: Path) -> tuple[Path, str]:
    evidence_dir.mkdir(parents=True, exist_ok=True)
    data = json.dumps(receipt, indent=2, sort_keys=True).encode("utf-8") + b"\n"
    path = evidence_dir / "nexolab-dr-isolated-restore-receipt.json"
    path.write_bytes(data)
    digest = sha256_bytes(data)
    (evidence_dir / "nexolab-dr-isolated-restore-receipt.json.sha256").write_text(
        f"{digest}  {path.name}\n", encoding="ascii")
    return path, digest


def v2_fields(receipt: dict[str, Any], receipt_sha256: str) -> dict[str, Any]:
    """Fields for validate-site-dr-inventory-v2.py: storage block + per-asset RESTORE_FIELDS."""
    site_pass = receipt["status"] == "PASS" and receipt["evidence_class"] == "SITE_ISOLATED_RESTORE"
    assets = {}
    for store_id, block in receipt["stores"].items():
        if block.get("disposition") == "rebuildable_excluded":
            continue
        assets[store_id] = {
            "status": block["status"] if site_pass else "unverified",
            "receipt_sha256": receipt_sha256,
            "new_target": block["new_target"],
            "source_untouched": block["source_untouched"],
            "verification_sha256": block["verification_sha256"],
        }
    return {
        "storage": {
            "isolated_restore_verified": site_pass,
            "restore_target_kind": "isolated_host",
            "restore_target_identity_sha256": receipt["target"]["identity_sha256"],
            "restore_receipt_sha256": receipt_sha256,
            "destination_identity_sha256": receipt["inputs"]["destination_identity_sha256"],
        },
        "assets_restore": assets,
        "evidence_class": receipt["evidence_class"],
        "note": None if site_pass else "not site evidence: isolated_restore_verified must stay false",
    }


def failed_detail(receipt: dict[str, Any], limit: int = 400) -> dict[str, str]:
    """Each failed check's detail as compact JSON, at most ``limit`` characters (#2391). Receipt details hold
    statuses, counts, hashes and identifiers, never a key, token or password."""
    failed = set(receipt.get("failed_checks") or [])
    return {item["name"]: json.dumps(item.get("detail"), sort_keys=True, default=str)[:limit]
            for item in receipt.get("checks", []) if item.get("name") in failed}


def verify_receipt_file(path: Path) -> dict[str, Any]:
    data = path.read_bytes()
    receipt = json.loads(data.decode("utf-8"))
    sidecar = path.with_name(path.name + ".sha256")
    recorded = sidecar.read_text(encoding="ascii").split()[0] if sidecar.exists() else None
    digest = sha256_bytes(data)
    if receipt.get("kind") != RECEIPT_KIND:
        raise Refused("not an isolated restore receipt")
    checks = Checks(list(receipt.get("checks", [])))
    evidence_class = receipt.get("evidence_class")
    mode = ("local" if evidence_class == LOCAL_EVIDENCE_CLASS else
            "site" if evidence_class == "SITE_ISOLATED_RESTORE" else "rehearsal")
    expected_status = evaluate_status(checks, mode=mode,
                                      mqtt_broker=str(receipt.get("mqtt_broker") or "dynamic-security"))
    return {"sha256": digest, "sidecar_matches": recorded == digest, "status": receipt.get("status"),
            "status_consistent": receipt.get("status") == expected_status}


# ----------------------------------------------------------------- docker


class Docker:
    """Thin docker CLI wrapper. Only create/inspect/run/exec/rm verbs on nx-dr- resources are used."""

    def __init__(self, binary: str = "docker", runner: Callable[..., subprocess.CompletedProcess] = subprocess.run):
        self.binary = binary
        self.runner = runner

    def __call__(self, *args: str, input_bytes: bytes | None = None, stdin: Any = None, check: bool = True,
                 timeout: float = 600) -> subprocess.CompletedProcess:
        argv = [self.binary, *args]
        try:
            result = self.runner(argv, input=input_bytes, stdin=stdin if input_bytes is None else None,
                                 capture_output=True, timeout=timeout, check=False)
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise RestoreFailed(f"docker {args[0]} failed to run: {type(exc).__name__}") from exc
        if check and result.returncode != 0:
            lines = (result.stderr or b"").decode("utf-8", "replace").strip().splitlines()
            tail = " | ".join(line.strip() for line in lines[-4:]) or "no diagnostics"
            raise RestoreFailed(f"docker {args[0]} {args[1] if len(args) > 1 else ''} exited "
                                f"{result.returncode}: {tail[:500]}")
        return result

    def json(self, *args: str) -> Any:
        return json.loads(self(*args).stdout.decode("utf-8"))


def name_transient_run(args: list[str] | tuple[str, ...], name: str) -> list[str]:
    """`docker run --rm` without a name gets this run-prefixed one (#2373 review): teardown removes only
    `<prefix>-*` names, so an unnamed helper would keep running on the host after the memory watch trips."""
    args = list(args)
    if not args or args[0] != "run" or "--rm" not in args or "--name" in args:
        return args
    return [args[0], "--name", name, *args[1:]]


class GuardedDocker:
    """mode=local: every Docker call is bracketed by the memory watch (ResourceAbort once it tripped), and every
    transient `run --rm` container gets a unique run-prefixed name, so the watch's teardown can stop it."""

    def __init__(self, inner: Any, guard: Callable[[], None], prefix: str = "") -> None:
        self.inner = inner
        self.guard = guard
        self.binary = inner.binary
        self.prefix = prefix
        self.transient = 0

    def transient_name(self) -> str:
        self.transient += 1
        return f"{self.prefix}-tmp-{self.transient}"

    def __call__(self, *args: str, **kwargs: Any) -> subprocess.CompletedProcess:
        self.guard()
        if self.prefix and args and args[0] == "run" and "--rm" in args and "--name" not in args:
            args = tuple(name_transient_run(args, self.transient_name()))
        result = self.inner(*args, **kwargs)
        self.guard()
        return result

    def json(self, *args: str) -> Any:
        return json.loads(self(*args).stdout.decode("utf-8"))


HELPER = r'''
import hashlib, json, os, shutil, sqlite3, subprocess, sys
op = json.loads(sys.argv[1])
target = "/target"
def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()
kind = op["op"]
if kind == "extract_tar":
    argv = [sys.executable, "/opt/nexolab/scripts/nexolab-volume-archive.py", "extract",
            "--archive", "/restore/" + op["src"], "--destination", target]
    if op.get("allow_xattr_loss"):
        argv.append("--allow-xattr-loss")
    done = subprocess.run(argv, check=True, stdout=subprocess.PIPE)
    lines = [l for l in done.stdout.decode("utf-8", "replace").splitlines() if l.startswith("{")]
    report = json.loads(lines[-1]) if lines else {}
    print(json.dumps({"ok": True, "xattrs": report.get("xattrs")}))
elif kind == "install_file":
    dst = os.path.join(target, op["name"])
    if os.path.exists(dst):
        raise SystemExit("destination exists")
    shutil.copyfile("/restore/" + op["src"], dst)
    os.chown(dst, op["uid"], op["gid"])
    os.chmod(dst, int(op["mode"], 8))
    print(json.dumps({"sha256": sha(dst), "size": os.path.getsize(dst)}))
elif kind == "tree":
    files, others = [], 0
    for root, dirs, names in os.walk(target):
        dirs.sort()
        for name in sorted(names):
            path = os.path.join(root, name)
            if os.path.islink(path) or not os.path.isfile(path):
                others += 1
                continue
            files.append([os.path.relpath(path, target).replace(os.sep, "/"), os.path.getsize(path), sha(path)])
    print(json.dumps({"files": files, "non_regular": others}))
elif kind == "sqlite":
    path = os.path.join(target, op["name"])
    con = sqlite3.connect("file:" + path + "?mode=ro", uri=True)
    integrity = con.execute("PRAGMA integrity_check").fetchone()[0]
    tables = [r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
    counts = {t: con.execute('SELECT count(*) FROM "' + t.replace('"', '""') + '"').fetchone()[0] for t in tables}
    con.close()
    print(json.dumps({"integrity": integrity, "table_counts": counts, "sha256": sha(path)}))
elif kind == "mqtt_persistence":
    db = os.path.join(target, op["file"])
    present = os.path.isfile(db) and not os.path.islink(db)
    head = b""
    if present:
        with open(db, "rb") as f:
            head = f.read(15)
    print(json.dumps({
        "persistence_file": op["file"],
        "persistence_file_present": present,
        "persistence_file_size": os.path.getsize(db) if present else 0,
        "persistence_header_valid": head == b"\x00\xb5\x00mosquitto db",
        "dynamic_security_present": os.path.lexists(os.path.join(target, "dynamic-security.json")),
    }))
elif kind == "dynsec":
    path = os.path.join(target, "dynamic-security.json")
    if not os.path.isfile(path):
        # #2388: a missing file is a failed check with a reason, never a crash of the restore
        print(json.dumps({"present": False, "clients": 0, "roles": 0}))
        sys.exit(0)
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    clients = data.get("clients", [])
    roles = data.get("roles", [])
    print(json.dumps({
        "clients": len(clients),
        "disabled_clients": sum(1 for c in clients if c.get("disabled")),
        "usernames_sha256": hashlib.sha256("\n".join(sorted(c.get("username", "") for c in clients)).encode()).hexdigest(),
        "clients_with_roles": sum(1 for c in clients if c.get("roles")),
        "roles": len(roles),
        "acls": sum(len(r.get("acls", [])) for r in roles),
        "groups": len(data.get("groups", [])),
        "default_acl_access": bool(data.get("defaultACLAccess")),
    }))
'''

PROBE = r'''
import hashlib, json, sys, urllib.error, urllib.parse, urllib.request
cfg = json.loads(sys.stdin.read())
base = "http://127.0.0.1:8082"
def call(path, token=None, payload=None, raw=False):
    headers = {"Accept": "application/json"}
    data = None
    if token:
        headers["Authorization"] = "Bearer " + token
        headers["X-Organization-ID"] = cfg["organization_id"]
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload).encode()
    request = urllib.request.Request(base + path, data=data, headers=headers, method="POST" if data else "GET")
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            body = response.read()
            return response.status, body
    except urllib.error.HTTPError as error:
        return error.code, error.read()
def parse(body):
    try:
        value = json.loads(body or b"{}")
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}
out = {}
status, body = call("/health/ready")
out["ready"] = {"status_code": status, "body": json.loads(body or b"{}")}
status, body = call("/api/v1/auth/local/login", payload={"username": cfg["username"], "password": cfg["password"]})
out["login_status"] = status
token = refresh = None
if status == 200:
    tokens = json.loads(body)
    token, refresh = tokens.get("access_token"), tokens.get("refresh_token")
    out["access_token"] = token
    status, body = call("/api/v1/auth/session", token=token)
    out["session_status"] = status
    session = json.loads(body or b"{}")
    out["session_identity"] = {"provider": session.get("identity", {}).get("provider"),
                               "subject_sha256": hashlib.sha256(str(session.get("identity", {}).get("subject")).encode()).hexdigest()}
    dashboards = []
    for item in cfg["dashboards"]:
        record = {"id": item["id"], "from": item["from"], "to": item["to"], "timezone": item["timezone"]}
        status, body = call("/api/v1/live-dashboards/" + item["id"], token=token)
        record["get_status"] = status
        if status == 200:
            dashboard = json.loads(body)
            record["view_settings_sha256"] = hashlib.sha256(json.dumps(dashboard.get("view_settings"), sort_keys=True, separators=(",", ":")).encode()).hexdigest()
            record["items"] = len(dashboard.get("items", []))
            record["view_settings_present"] = dashboard.get("view_settings") is not None
        query = urllib.parse.urlencode({"from": item["from"], "to": item["to"], "timezone": item["timezone"]})
        status, body = call("/api/v1/live-dashboards/" + item["id"] + "/telemetry.csv?" + query, token=token)
        record["csv_status"] = status
        if status == 200:
            record["csv_sha256"] = hashlib.sha256(body).hexdigest()
            record["csv_rows"] = max(body.count(b"\n") - 1, 0)
        dashboards.append(record)
    out["dashboards"] = dashboards
    images = []
    for image in cfg.get("images", []):
        status, body = call("/api/v1/equipment/" + urllib.parse.quote(image["equipment_id"], safe="") + "/images/" + image["id"] + "/content", token=token)
        error = {} if status == 200 else parse(body)
        detail = error.get("detail") if isinstance(error.get("detail"), dict) else {}
        images.append({"id": image["id"], "status": status, "sha256": hashlib.sha256(body).hexdigest() if status == 200 else None,
                       "error_code": None if status == 200 else (error.get("code") or detail.get("code")),
                       "error_message": None if status == 200 else str(error.get("message") or detail.get("message") or error.get("detail") or "")[:200]})
    out["image_content"] = images
    if refresh:
        status, _ = call("/api/v1/auth/local/logout", payload={"refresh_token": refresh})
        out["logout_status"] = status
print(json.dumps(out))
'''

# #2376 mode=local: the token arrives on stdin (never argv, never stdout) and nothing printed contains it.
TOKEN_PROBE = r'''
import hashlib, json, sys, urllib.error, urllib.parse, urllib.request
cfg = json.loads(sys.stdin.read())
base = "http://127.0.0.1:8082"
def call(path, token=None):
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
        headers["X-Organization-ID"] = cfg["organization_id"]
    request = urllib.request.Request(base + path, headers=headers, method="GET")
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()
def parse(body):
    try:
        value = json.loads(body or b"{}")
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}
token, forged = cfg.pop("token"), cfg.pop("forged_token")
out = {}
status, body = call("/health/ready")
out["ready"] = {"status_code": status, "body": parse(body)}
out["forged_status"] = call("/api/v1/auth/session", forged)[0]
status, body = call("/api/v1/auth/session", token)
out["session_status"] = status
session = parse(body)
identity = session.get("identity") if isinstance(session.get("identity"), dict) else {}
memberships = session.get("memberships") if isinstance(session.get("memberships"), list) else []
out["session_provider"] = identity.get("provider")
out["session_subject_matches"] = identity.get("subject") == cfg["subject"]
out["session_member_of_organization"] = any(isinstance(m, dict) and m.get("organization_id") == cfg["organization_id"]
                                            for m in memberships)
out["authorized_status"] = call("/api/v1/telemetry/latest?limit=1", token)[0]
dashboards = []
for item in cfg["dashboards"]:
    record = {"id": item["id"], "from": item["from"], "to": item["to"], "timezone": item["timezone"]}
    status, body = call("/api/v1/live-dashboards/" + item["id"], token)
    record["get_status"] = status
    if status == 200:
        dashboard = json.loads(body)
        record["view_settings_sha256"] = hashlib.sha256(json.dumps(dashboard.get("view_settings"), sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        record["items"] = len(dashboard.get("items", []))
        record["view_settings_present"] = dashboard.get("view_settings") is not None
    query = urllib.parse.urlencode({"from": item["from"], "to": item["to"], "timezone": item["timezone"]})
    status, body = call("/api/v1/live-dashboards/" + item["id"] + "/telemetry.csv?" + query, token)
    record["csv_status"] = status
    if status == 200:
        record["csv_sha256"] = hashlib.sha256(body).hexdigest()
        record["csv_rows"] = max(body.count(b"\n") - 1, 0)
    dashboards.append(record)
out["dashboards"] = dashboards
images = []
for image in cfg.get("images", []):
    status, body = call("/api/v1/equipment/" + urllib.parse.quote(image["equipment_id"], safe="") + "/images/" + image["id"] + "/content", token)
    error = {} if status == 200 else parse(body)
    detail = error.get("detail") if isinstance(error.get("detail"), dict) else {}
    images.append({"id": image["id"], "status": status, "sha256": hashlib.sha256(body).hexdigest() if status == 200 else None,
                   "error_code": None if status == 200 else (error.get("code") or detail.get("code")),
                   "error_message": None if status == 200 else str(error.get("message") or detail.get("message") or error.get("detail") or "")[:200]})
out["image_content"] = images
del token, forged
print(json.dumps(out))
'''

# #2376 mode=local: an active local account with an active membership (with a role) in an active organization that
# may read telemetry and dashboards: the administrator role, or explicit telemetry.read and dashboard.read grants.
# Least privilege first, then the oldest organization, then the username. Read from the RESTORED database only.
CHECK_ACCOUNT_SQL = """SELECT COALESCE((
SELECT json_build_object('account_id', a.id, 'subject', i.subject, 'organization_id', o.id)::text
FROM security_local_accounts a
JOIN security_identities i ON i.id = a.identity_id
JOIN security_organization_memberships m ON m.identity_id = i.id
JOIN security_organizations o ON o.id = m.organization_id
WHERE a.is_active AND i.is_active AND i.provider = 'nexolab-local' AND m.is_active AND o.is_active
  AND EXISTS (SELECT 1 FROM security_membership_roles r WHERE r.membership_id = m.id)
  AND (EXISTS (SELECT 1 FROM security_membership_roles r WHERE r.membership_id = m.id AND r.role = 'administrator')
       OR (EXISTS (SELECT 1 FROM security_membership_permissions p
                   WHERE p.membership_id = m.id AND p.permission = 'telemetry.read')
           AND EXISTS (SELECT 1 FROM security_membership_permissions p
                       WHERE p.membership_id = m.id AND p.permission = 'dashboard.read')))
ORDER BY EXISTS (SELECT 1 FROM security_membership_roles r WHERE r.membership_id = m.id AND r.role = 'administrator'),
         o.created_at, o.id, a.username
LIMIT 1), '');"""


def session_insert_sql(session_id: str, account_id: str, refresh_hash: str) -> str:
    """mode=local: a short-lived session row in the RESTORED database (its refresh token is never known)."""
    if not (UUID.fullmatch(session_id) and SAFE_ID.fullmatch(account_id) and SHA256.fullmatch(refresh_hash)):
        raise RestoreFailed("restore-check session values are not safe identifiers")
    return ("INSERT INTO security_local_sessions (id, account_id, refresh_token_hash, created_at, last_refreshed_at, "
            f"expires_at, revoked_at, source_ip, user_agent) VALUES ('{session_id}', '{account_id}', '{refresh_hash}', "
            f"now(), now(), now() + interval '{LOCAL_SESSION_SECONDS} seconds', NULL, NULL, "
            f"'{LOCAL_SESSION_USER_AGENT}') RETURNING id;")


# #2405: the table the restored-key probe adds its short-lived (then revoked) session row to
PROBE_SESSION_TABLE = "public.security_local_sessions"


def session_revoke_sql(session_id: str) -> str:
    if not UUID.fullmatch(session_id):
        raise RestoreFailed("restore-check session id is not a UUID")
    return f"UPDATE security_local_sessions SET revoked_at = now() WHERE id = '{session_id}';"


S3_HEAD_PROBE = r'''
import json, os, sys
import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
endpoint, bucket = sys.argv[1], sys.argv[2]
s3 = boto3.client("s3", endpoint_url=endpoint, region_name=os.environ.get("OBJECT_STORAGE_REGION", "us-east-1"),
                  aws_access_key_id=os.environ["OBJECT_STORAGE_ACCESS_KEY_ID"],
                  aws_secret_access_key=os.environ["OBJECT_STORAGE_SECRET_ACCESS_KEY"],
                  config=Config(s3={"addressing_style": "path"}, retries={"max_attempts": 2}))
out = []
for key in json.loads(sys.stdin.read()):
    try:
        response = s3.head_object(Bucket=bucket, Key=key)
        out.append({"key": key, "status": 200, "etag": response.get("ETag"), "size": response.get("ContentLength"),
                    "content_type": response.get("ContentType")})
    except ClientError as error:
        out.append({"key": key, "status": int(error.response.get("ResponseMetadata", {}).get("HTTPStatusCode", 0))})
print(json.dumps(out))
'''

EGRESS_PROBE = r'''
import json, socket, sys
targets = json.loads(sys.argv[1])
reachable, resolved = [], []
for host, port in targets["connect"]:
    try:
        socket.create_connection((host, port), timeout=2).close()
        reachable.append(f"{host}:{port}")
    except OSError:
        pass
for name in targets["resolve"]:
    try:
        socket.getaddrinfo(name, None)
        resolved.append(name)
    except OSError:
        pass
print(json.dumps({"reachable": reachable, "resolved": resolved}))
'''


def verify_rs256(token: str, public_pem: bytes) -> dict[str, Any]:
    """Verifies a JWT signature with the RESTORED public key (proves the restored key pair signs)."""
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding

    def b64(part: str) -> bytes:
        return base64.urlsafe_b64decode(part + "=" * (-len(part) % 4))

    header_b64, payload_b64, signature_b64 = token.split(".")
    header = json.loads(b64(header_b64))
    payload = json.loads(b64(payload_b64))
    if header.get("alg") != "RS256":
        return {"verified": False, "reason": "unexpected algorithm"}
    key = serialization.load_pem_public_key(public_pem)
    try:
        key.verify(b64(signature_b64), f"{header_b64}.{payload_b64}".encode(), padding.PKCS1v15(), hashes.SHA256())
    except InvalidSignature:
        return {"verified": False, "reason": "signature does not verify with the restored public key"}
    return {"verified": True, "issuer": payload.get("iss"), "audience": payload.get("aud")}


def load_signing_key(private_pem: bytes) -> Any:
    """mode=local (#2376): the restored private key as an in-memory object; it is never written anywhere."""
    from cryptography.hazmat.primitives import serialization

    return serialization.load_pem_private_key(private_pem, password=None)


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def sign_rs256(claims: dict[str, Any], private_key: Any) -> str:
    """A compact RS256 JWT as PyJWT encodes it in the Telemetry Service (PKCS#1 v1.5 with SHA-256)."""
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding, rsa

    if not isinstance(private_key, rsa.RSAPrivateKey):
        raise RestoreFailed("the restored local-auth private key is not an RSA key (RS256)")
    header = _b64url(json.dumps({"alg": "RS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8"))
    payload = _b64url(json.dumps(claims, separators=(",", ":")).encode("utf-8"))
    signature = private_key.sign(f"{header}.{payload}".encode("ascii"), padding.PKCS1v15(), hashes.SHA256())
    return f"{header}.{payload}.{_b64url(signature)}"


def local_access_claims(*, issuer: str, audience: str, subject: str, session_id: str, now: int,
                        lifetime: int = LOCAL_TOKEN_SECONDS) -> dict[str, Any]:
    """The claims LocalAuthService._token_pair issues for an access token (optional email/name left out)."""
    return {"iss": issuer, "aud": audience, "sub": subject, "iat": now, "nbf": now, "exp": now + lifetime,
            "jti": str(uuid.uuid4()), "sid": session_id, "typ": "access"}


def control_signing_key() -> Any:
    """A throwaway key: a token signed with it must be refused, proving that the API checks the signature."""
    from cryptography.hazmat.primitives.asymmetric import rsa

    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


def keypair_matches(private_pem: bytes, public_pem: bytes) -> dict[str, Any]:
    from cryptography.hazmat.primitives import serialization

    private = serialization.load_pem_private_key(private_pem, password=None)
    public = serialization.load_pem_public_key(public_pem)
    der = serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo
    derived = private.public_key().public_bytes(*der)
    return {"matches": derived == public.public_bytes(*der), "public_key_sha256": sha256_bytes(derived),
            "key_type": type(private).__name__}


# ----------------------------------------------------------------- orchestration


class Restore:
    def __init__(self, config: Config, docker: Docker | None = None, environ: dict[str, str] | None = None,
                 resolve: Callable[[str], list[str]] = _default_resolve,
                 connect: Callable[[str, int, float], bool] = _default_connect,
                 clock: Callable[[], datetime] = utc_now,
                 meminfo: Callable[[], int] = read_mem_available,
                 loadavg: Callable[[], float] = lambda: os.getloadavg()[0],
                 cpu_count: Callable[[], int] = lambda: os.cpu_count() or 1,
                 disk_free: Callable[[Path], int] = nearest_free_bytes) -> None:
        self.config = config
        self.raw_docker = docker or Docker()
        self.docker = self.raw_docker
        self.meminfo = meminfo
        self.loadavg = loadavg
        self.cpu_count = cpu_count
        self.disk_free = disk_free
        self.watch: ResourceWatch | None = None
        self.applied_limits: dict[str, dict[str, int]] = {}
        if config.local:
            resources = config.local_resources
            self.watch = ResourceWatch(resources["memory_reserve_mib"] * MiB, meminfo,
                                       resources["watch_interval_seconds"], self._on_memory_trip)
            self.docker = GuardedDocker(self.raw_docker, self.watch.check, config.prefix)
        self.environ = dict(os.environ if environ is None else environ)
        self.resolve = resolve
        self.connect = connect
        self.clock = clock
        self.checks = Checks(waivers=config.waivers)
        self.receipt: dict[str, Any] = {}
        self.warnings: list[str] = []
        prefix = config.prefix
        self.network = f"{prefix}-net"
        self.volumes = {
            "postgresql": f"{prefix}-postgres-data",
            "object-storage": f"{prefix}-object-storage-data",
            "mqtt-dynamic-security": f"{prefix}-mqtt-data",
            "edge-mqtt-persistence": f"{prefix}-edge-mqtt-data",
            "edge-sqlite-outbox": f"{prefix}-edge-device-agent-data",
            "central-ingestion-spool": f"{prefix}-telemetry-ingestion-data",
            "local-auth": f"{prefix}-local-auth",
        }
        self.containers = {name: f"{prefix}-{name}" for name in ("postgres", "object-storage", "mqtt", "telemetry")}
        self.secrets_dir = config.work_dir / "runtime-secrets"
        # mode=local (#2376): the restored signing key (memory only) and the restore-check account.
        self._signing_key: Any = None
        # #2405: the release rehearsal probes the candidate and the previous image with the same restored key
        self._keep_signing_key = False
        self._migrate_env: Path | None = None
        self._rehearsal_ran = False
        self._image_env: dict[str, str] | None = None
        self._watch_before_rehearsal: str | None = None
        # #2405: session rows the restored-key probes added to the restored copy (revoked, never deleted)
        self._probe_sessions: list[str] = []
        self.check_account: dict[str, str] | None = None

    # -- isolation ---------------------------------------------------------
    def preflight(self) -> dict[str, Any]:
        config = self.config
        forbidden = check_environment(self.environ)
        if not self.checks.add("isolation.environment", not forbidden, {"forbidden_variables": forbidden}):
            raise Refused(f"production endpoint variables are set: {', '.join(forbidden)}")
        isolation, internet = self._local_isolation() if config.local else self._target_isolation()
        info = self.docker.json("info", "--format", "{{json .}}")
        names = self.docker("ps", "-a", "--format", "{{.Names}}").stdout.decode().split()
        volumes = self.docker("volume", "ls", "--format", "{{.Name}}").stdout.decode().split()
        production_like = sorted(n for n in [*names, *volumes] if PRODUCTION_RESOURCE.match(n))
        if production_like:
            message = f"production-named Docker resources exist on the target: {len(production_like)}"
            if not (config.rehearsal or config.local):
                raise Refused(message + " (the isolated target must be clean)")
            host = "production host (same-host check)" if config.local else "rehearsal host"
            self.warnings.append(message + f" ({host}; they are never touched)")
        planned = [self.network, *self.volumes.values(), *self.containers.values()]
        networks = self.docker("network", "ls", "--format", "{{.Name}}").stdout.decode().split()
        existing = sorted(set(planned) & set([*names, *volumes, *networks]))
        if existing:
            raise Refused(f"planned restore resources already exist (not fresh): {', '.join(existing)}")
        if config.work_dir.exists():
            raise Refused("work_dir must not exist (fresh restore staging)")
        guard = self._local_resource_guard(info) if config.local else None
        facts = collect_target_facts(info)
        isolation = {k: v for k, v in isolation.items() if k != "addresses"}
        target = {"identity_sha256": target_fingerprint(facts), "facts_sha256": {k: sha256_bytes(v.encode())
                  for k, v in facts.items()}, "host_architecture": facts["host_architecture"],
                  "docker_architecture": facts["docker_architecture"], "isolation": isolation, "internet": internet}
        if guard is not None:
            target["resource_guard"] = guard
        return target

    def _target_isolation(self) -> tuple[dict[str, Any], dict[str, Any]]:
        """site/rehearsal: the target is not production and cannot reach it."""
        config = self.config
        if socket.gethostname().lower() in {h.lower() for h in config.production_hosts}:
            raise Refused("this host is a production host; restore only on an isolated target")
        isolation = check_production_isolation(config.production_hosts, config.probe_ports,
                                               resolve=self.resolve, connect=self.connect)
        self.production_addresses = isolation["addresses"]
        if not self.checks.add("isolation.production_unreachable", isolation["isolated"], isolation["findings"]):
            raise Refused("; ".join(isolation["findings"]))
        if not isolation["isolated"]:
            self.warnings.append("WAIVED (rehearsal): production is resolvable/reachable from this host; the "
                                 "restored stack still runs on an internal network (see container egress check)")
        internet = check_internet(config.internet_probes, connect=self.connect)
        offline_ok = not internet["internet_reachable"]
        if config.require_offline:
            if not self.checks.add("isolation.internet_disconnected", offline_ok, internet):
                raise Refused("internet is reachable; disconnect the uplink for the offline proof")
        elif not offline_ok:
            self.warnings.append("internet reachable on the rehearsal host (offline proof NOT demonstrated)")
        return isolation, internet

    def _local_isolation(self) -> tuple[dict[str, Any], dict[str, Any]]:
        """mode=local: production is this host, so the reachability and offline proofs are not applicable
        (recorded, never waived). Non-loopback production addresses still feed the stack's egress check."""
        for name in sorted(LOCAL_NOT_APPLICABLE):
            self.checks.not_applicable(name, SAME_HOST)
        addresses: set[str] = set()
        for host in self.config.production_hosts:
            candidates = [host] if _is_ip(host) else self.resolve(host)
            addresses.update(a for a in candidates if _is_ip(a) and not ipaddress.ip_address(a).is_loopback)
        self.production_addresses = sorted(addresses)
        return ({"checked": [], "findings": [], "isolated": None, "not_applicable": SAME_HOST,
                 "addresses": sorted(addresses)},
                {"internet_reachable": None, "not_applicable": SAME_HOST})

    def _local_resource_guard(self, info: dict[str, Any]) -> dict[str, Any]:
        """mode=local: refuses to start without memory, load and disk headroom or without limit support."""
        config = self.config
        try:
            bundle_bytes = config.bundle.stat().st_size
            mem_available = self.meminfo()
        except (OSError, ValueError) as exc:
            raise Refused(f"resource guard: cannot read the bundle size or MemAvailable ({type(exc).__name__})") from exc
        locations = [config.work_dir]
        root = info.get("DockerRootDir")
        if isinstance(root, str) and root.startswith("/"):
            locations.append(Path(root))
        free = {str(location): self.disk_free(location) for location in locations}
        result = local_resource_preflight(config.local_resources, mem_available=mem_available,
                                          load1=self.loadavg(), cpus=self.cpu_count(), free=free,
                                          bundle_bytes=bundle_bytes)
        unsupported = [name for name in ("MemoryLimit", "CpuCfsQuota", "PidsLimit") if info.get(name) is not True]
        if unsupported:
            result["findings"].append(f"Docker does not enforce: {', '.join(unsupported)}")
            result["passed"] = False
        if info.get("SwapLimit") is not True:
            self.warnings.append("Docker reports no swap limit support: --memory-swap may not be enforced")
        result["docker_limit_support"] = {name: info.get(name) for name in
                                          ("MemoryLimit", "SwapLimit", "CpuCfsQuota", "PidsLimit")}
        if not self.checks.add("resources.preflight", result["passed"], result):
            raise Refused("resource guard: " + "; ".join(result["findings"]))
        return result

    def _on_memory_trip(self) -> None:
        teardown(self.raw_docker, self.config.prefix, kinds=("containers",))

    def _guard(self) -> None:
        if self.watch is not None:
            self.watch.check()

    def _limits(self, role: str) -> list[str]:
        """mode=local: memory (no swap), CPU and PID limits on every container; empty otherwise (unchanged)."""
        if not self.config.local:
            return []
        return resource_limit_flags(self.config.local_resources, role)

    def _verify_limits(self, name: str, host_config: dict[str, Any]) -> None:
        expected = expected_limits(self.config.local_resources, name)
        actual = {"memory": host_config.get("Memory"), "memory_swap": host_config.get("MemorySwap"),
                  "nano_cpus": host_config.get("NanoCpus"), "pids_limit": host_config.get("PidsLimit")}
        if actual != expected:
            self.checks.add("resources.container_limits", False, {name: {"expected": expected, "actual": actual}})
            raise RestoreFailed(f"{name}: Docker did not apply the requested resource limits")
        self.applied_limits[name] = expected

    def inspect_images(self, docker_arch: str) -> dict[str, Any]:
        result = {}
        for role, reference in self.config.images.items():
            data = self.docker.json("image", "inspect", reference)[0]
            image_id = data["Id"]
            pinned = bool(DIGEST_REF.search(reference)) or image_id in self.config.approved_image_ids
            if not self.config.rehearsal and not pinned:
                raise Refused(f"image {role} is neither digest-pinned nor in approved_image_ids")
            arch = data.get("Architecture")
            result[role] = {"reference": reference, "id": image_id, "architecture": arch, "pinned_or_approved": pinned,
                            "repo_digests": data.get("RepoDigests", [])}
            if docker_arch and arch and _normal_arch(arch) != _normal_arch(docker_arch):
                self.warnings.append(f"image {role} architecture {arch} differs from the target {docker_arch} "
                                     "(emulated; architecture fidelity NOT demonstrated)")
        spec = self.config.release_rehearsal
        if spec is not None:
            # #2405: the candidate is pinned by the exact image id the owner approved, never by its tag alone
            data = self.docker.json("image", "inspect", spec["candidate_image"])[0]
            if data["Id"] != spec["candidate_image_id"]:
                raise Refused("release_rehearsal.candidate_image is not the approved candidate_image_id")
            arch = data.get("Architecture")
            if docker_arch and arch and _normal_arch(arch) != _normal_arch(docker_arch):
                raise Refused(f"release_rehearsal.candidate_image architecture {arch} differs from the target "
                              f"{docker_arch}")
            result["telemetry_candidate"] = {"reference": spec["candidate_image"], "id": data["Id"],
                                             "architecture": arch, "pinned_or_approved": True,
                                             "repo_digests": data.get("RepoDigests", [])}
        return result

    # -- docker resources ---------------------------------------------------
    def _label(self) -> list[str]:
        return ["--label", f"{LABEL}={self.config.prefix}"]

    def create_resources(self) -> dict[str, Any]:
        self.created_resources = True
        self.docker("network", "create", "--internal", "--driver", "bridge", *self._label(), self.network)
        internal = self.docker.json("network", "inspect", self.network)[0].get("Internal") is True
        if not self.checks.add("isolation.internal_network", internal, {"network": self.network}):
            raise RestoreFailed("restore network is not internal")
        for volume in self.volumes.values():
            self.docker("volume", "create", *self._label(), volume)
        return {"network": self.network, "internal": internal, "volumes": sorted(self.volumes.values())}

    def helper(self, volume: str, op: dict[str, Any], plaintext: Path | None = None) -> dict[str, Any]:
        args = ["run", "--rm", "--pull", "never", "--network", "none", "--user", "0:0", *self._label(),
                *self._limits("helper"), "-v", f"{volume}:/target", "-v", f"{SCRIPTS}:/opt/nexolab/scripts:ro"]
        if plaintext is not None:
            args += ["-v", f"{plaintext}:/restore:ro"]
        args += ["--entrypoint", "python", self.config.images["telemetry"], "-c", HELPER, json.dumps(op)]
        result = self.docker(*args)
        return json.loads(result.stdout.decode("utf-8").strip().splitlines()[-1])

    def _env_file(self, name: str, values: dict[str, str]) -> Path:
        self.secrets_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        path = self.secrets_dir / name
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            for key, value in values.items():
                handle.write(f"{key}={value}\n")
        return path

    def _config_file(self, name: str, text: str) -> Path:
        """A non-secret, read-only service configuration next to the env files (removed with them)."""
        self.secrets_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        path = self.secrets_dir / name
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            os.fchmod(handle.fileno(), 0o644)  # not secret; readable whatever the umask, never writable
            handle.write(text)
        return path

    def _run_service(self, name: str, image: str, args: list[str], command: list[str]) -> None:
        self.docker("run", "-d", "--pull", "never", "--name", self.containers[name], "--network", self.network,
                    "--restart", "no", "--security-opt", "no-new-privileges:true", *self._label(),
                    *self._limits(name), *args, image, *command)
        host_config = self.docker.json("inspect", self.containers[name])[0]["HostConfig"]
        ports = host_config.get("PortBindings") or {}
        if ports:
            self.checks.add("isolation.no_published_ports", False, {name: list(ports)})
            raise RestoreFailed(f"{name} has published ports")
        if self.config.local:
            self._verify_limits(name, host_config)

    def _wait(self, description: str, probe: Callable[[], bool], timeout: float, interval: float = 1.0) -> float:
        started = time.monotonic()
        while time.monotonic() - started < timeout:
            if probe():
                return time.monotonic() - started
            time.sleep(interval)
        raise RestoreFailed(f"timed out waiting for {description}")

    # -- stores -------------------------------------------------------------
    def restore_postgresql(self, plaintext: Path, entry: dict[str, Any]) -> dict[str, Any]:
        config = self.config
        password = secrets.token_urlsafe(32)
        self.pg_password = password
        env = self._env_file("postgres.env", {"POSTGRES_USER": config.pg_user, "POSTGRES_DB": config.pg_database,
                                              "POSTGRES_PASSWORD": password})
        self._run_service("postgres", config.images["postgres"],
                          ["--env-file", str(env), "-v", f"{self.volumes['postgresql']}:/var/lib/postgresql/data"], [])
        pg = self.containers["postgres"]

        def ready() -> bool:
            return self.docker("exec", pg, "pg_isready", "-h", "127.0.0.1", "-U", config.pg_user, "-d",
                               config.pg_database, check=False).returncode == 0
        self._wait("PostgreSQL", ready, 180)
        dump = plaintext / entry["path"]
        started = time.monotonic()
        with dump.open("rb") as handle:
            result = self.docker("exec", "-i", pg, "pg_restore", "-U", config.pg_user, "-d", config.pg_database,
                                 "--exit-on-error", "--no-owner", "--no-privileges", stdin=handle, check=False,
                                 timeout=6 * 3600)
        restore_seconds = round(time.monotonic() - started, 3)
        stderr = result.stderr.decode("utf-8", "replace").strip().splitlines()
        if not self.checks.add("postgresql.restored", result.returncode == 0,
                               {"exit": result.returncode, "stderr_tail": stderr[-3:]}):
            raise RestoreFailed("pg_restore failed")
        archive = self.archive_data(dump)
        restored = self.restored_state(sorted(archive["table_counts"]))
        diffs = compare_counts(archive["table_counts"], restored["table_counts"])
        self.checks.add("postgresql.row_counts_equal_archive", not diffs,
                        {"tables": len(archive["table_counts"]), "differences": diffs[:50]})
        latest_diffs = compare_latest(archive["latest_captured_at"], restored["latest_captured_at"])
        self.checks.add("postgresql.latest_captured_at_equal_archive", not latest_diffs,
                        {"channels": len(archive["latest_captured_at"]), "differences": latest_diffs[:50]})
        self.archive = archive
        self.restored_pg = restored
        return {"pg_restore_seconds": restore_seconds, "archive_rows_total": sum(archive["table_counts"].values()),
                "tables": len(archive["table_counts"]), "row_count_differences": diffs,
                "latest_captured_at_differences": latest_diffs}

    def archive_data(self, dump: Path) -> dict[str, Any]:
        """Independent row counts straight from the archive (pg_restore --data-only to stdout)."""
        argv = [self.docker.binary, "run", "--rm", "-i", "--pull", "never", "--network", "none", *self._label(),
                *self._limits("helper"), "--entrypoint", "pg_restore", self.config.images["postgres"], "--data-only",
                "-f", "-"]
        if isinstance(self.docker, GuardedDocker):  # mode=local: a name the memory watch's teardown can stop
            argv = [argv[0], *name_transient_run(argv[1:], self.docker.transient_name())]
        self._guard()
        with dump.open("rb") as handle:
            process = subprocess.Popen(argv, stdin=handle, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            assert process.stdout is not None
            try:
                parsed = parse_archive_data(line.decode("utf-8", "replace") for line in process.stdout)
            finally:
                process.stdout.close()
                stderr = process.stderr.read() if process.stderr else b""
                code = process.wait()
        self._guard()
        if code != 0:
            raise RestoreFailed(f"pg_restore --data-only failed: {stderr.decode('utf-8', 'replace')[-200:]}")
        return parsed

    def psql(self, sql: str) -> str:
        result = self.docker("exec", "-i", "-e", "PGTZ=UTC", self.containers["postgres"], "psql", "-X", "-q", "-At",
                             "-v", "ON_ERROR_STOP=1", "-U", self.config.pg_user, "-d", self.config.pg_database,
                             input_bytes=sql.encode("utf-8"), timeout=6 * 3600)
        return result.stdout.decode("utf-8").strip()

    def restored_state(self, tables: list[str]) -> dict[str, Any]:
        counts: dict[str, int] = {}
        # json_build_object takes at most 100 arguments (50 key/value pairs) in PostgreSQL.
        for start in range(0, len(tables), 40):
            batch = tables[start:start + 40]
            if not batch:
                continue
            parts = []
            for table in batch:
                schema, name = table.split(".", 1)
                parts.append(f"'{table.replace(chr(39), chr(39) * 2)}', "
                             f"(SELECT count(*) FROM ONLY {quote_ident(schema)}.{quote_ident(name)})")
            counts.update(json.loads(self.psql("SELECT json_build_object(" + ", ".join(parts) + ")::text;")))
        latest: dict[str, str] = {}
        exists = self.psql("SELECT to_regclass('public.telemetry_samples') IS NOT NULL;")
        if exists == "t":
            rows = self.psql(
                "SELECT COALESCE(json_object_agg(k, v), '{}')::text FROM (SELECT concat_ws('|', COALESCE(node_id,''), "
                "COALESCE(equipment_id,''), COALESCE(channel_id,''), COALESCE(metric,'')) AS k, "
                "max(captured_at) AS v FROM telemetry_samples GROUP BY 1) s;")
            latest = {k: normalize_timestamp(v) for k, v in json.loads(rows).items()}
        return {"table_counts": counts, "latest_captured_at": latest}

    def _alembic_base(self, image: str) -> list[str]:
        if self._migrate_env is None:  # written once; every Alembic run of this restore reuses it
            self._migrate_env = self._env_file("migrate.env", {
                "DATABASE_URL": self._database_url(), "MQTT_ENABLED": "false", "OBJECT_STORAGE_BACKEND": "disabled",
                "RETENTION_ENABLED": "false"})
        env = self._migrate_env
        return ["run", "--rm", "--pull", "never", "--network", self.network, *self._label(), *self._limits("helper"),
                "--env-file", str(env), image]

    def _revision(self) -> str:
        return self.psql("SELECT string_agg(version_num, ',' ORDER BY version_num) FROM alembic_version;")

    def _heads(self, image: str) -> list[str]:
        heads = self.docker(*self._alembic_base(image), "alembic", "heads").stdout.decode().split()
        return sorted(token for token in heads if re.fullmatch(r"[0-9a-zA-Z_]+", token) and token != "head")

    def migrate(self) -> dict[str, Any]:
        before = self._revision()
        base = self._alembic_base(self.config.images["telemetry"])
        self.docker(*base, "alembic", "upgrade", "head", timeout=3600)
        head_ids = self._heads(self.config.images["telemetry"])
        after = self._revision()
        at_head = bool(head_ids) and sorted(after.split(",")) == head_ids
        self.checks.add("postgresql.migrations_at_head", at_head, {"before": before, "after": after, "heads": head_ids})
        post = self.restored_state(sorted(self.archive["table_counts"]))
        changed = compare_counts(self.restored_pg["table_counts"], post["table_counts"])
        return {"alembic_before": before, "alembic_after": after, "alembic_heads": head_ids,
                "upgrade_was_noop": before == after, "row_counts_changed_by_migration": changed}

    def _database_url(self) -> str:
        return (f"postgresql+psycopg://{self.config.pg_user}:{self.pg_password}@{self.containers['postgres']}:5432/"
                f"{self.config.pg_database}")

    def extract_tar(self, volume: str, src: str, plaintext: Path) -> dict[str, Any]:
        """Extracts a volume tar; user.* xattr loss fails closed in site mode, is reported in rehearsal."""
        done = self.helper(volume, {"op": "extract_tar", "src": src, "allow_xattr_loss": self.config.rehearsal},
                           plaintext)
        report = done.get("xattrs") or {"scheme": "unknown"}
        if report.get("dropped"):
            self.warnings.append(f"DEGRADED: {report['dropped']} extended attribute(s) of {src} could not be "
                                 f"restored on this file system ({report.get('loss_reason')})")
        return report

    def restore_objects(self, plaintext: Path, entry: dict[str, Any]) -> dict[str, Any]:
        volume = self.volumes["object-storage"]
        self.object_xattrs = self.extract_tar(volume, entry["path"], plaintext)
        if self.object_xattrs.get("scheme") == "none":
            self.warnings.append("object-storage bundle predates object metadata capture (no user.* xattr records): "
                                 "ETag/Content-Type cannot be restored; take a fresh backup after installing the fix")
        expected = tar_listing(plaintext / entry["path"])
        tree = self.helper(volume, {"op": "tree"})
        restored = {path: (size, digest) for path, size, digest in tree["files"]}
        equal = restored == expected and tree["non_regular"] == 0
        self.checks.add("object_storage.tree_equals_archive", equal,
                        {"archive_files": len(expected), "restored_files": len(restored)})
        rows = json.loads(self.psql(
            "SELECT COALESCE(json_agg(json_build_object('id', id, 'equipment_id', equipment_id, 'storage_key', "
            "storage_key, 'sha256', checksum_sha256, 'size', size_bytes, 'organization_id', organization_id) "
            "ORDER BY id), '[]')::text "
            "FROM equipment_images;") or "[]") if self._table_exists("equipment_images") else []
        bucket = self.config.bucket
        missing, mismatched = [], []
        for row in rows:
            found = restored.get(f"{bucket}/{row['storage_key']}")
            if found is None:
                missing.append(row["id"])
            elif found[1] != row["sha256"] or found[0] != row["size"]:
                mismatched.append(row["id"])
        self.checks.add("object_storage.reference_integrity", not missing and not mismatched,
                        {"referenced": len(rows), "missing": missing[:50], "checksum_mismatch": mismatched[:50]})
        bucket_objects = sorted(p for p in restored if p.startswith(f"{bucket}/"))
        referenced = {f"{bucket}/{row['storage_key']}" for row in rows}
        sample = sorted(bucket_objects, key=lambda p: sha256_bytes(p.encode()))[:16]
        self.image_rows = rows
        return {"files": len(restored), "bucket": bucket, "bucket_objects": len(bucket_objects),
                "referenced_objects": len(rows), "orphan_objects": len(set(bucket_objects) - referenced),
                "missing_references": missing, "checksum_mismatches": mismatched,
                "hash_sample": [{"path_sha256": sha256_bytes(p.encode()), "sha256": restored[p][1]} for p in sample],
                "xattrs": self.object_xattrs,
                "tree_sha256": sha256_bytes(canonical(sorted([p, *restored[p]] for p in restored)))}

    def _table_exists(self, table: str) -> bool:
        return self.psql(f"SELECT to_regclass('public.{table}') IS NOT NULL;") == "t"

    def start_object_storage(self) -> None:
        self.os_access = "nxdr" + secrets.token_hex(6)
        self.os_secret = secrets.token_urlsafe(30)
        env = self._env_file("object-storage.env", {
            "ROOT_ACCESS_KEY_ID": self.os_access, "ROOT_SECRET_ACCESS_KEY": self.os_secret, "VGW_PORT": ":9000",
            "VGW_REGION": "us-east-1", "VGW_HEALTH": "/health", "VGW_QUIET": "true"})
        self._run_service("object-storage", self.config.images["object_storage"],
                          ["--env-file", str(env), "--read-only", "-v", f"{self.volumes['object-storage']}:/data"],
                          ["posix", "/data"])

    def check_s3(self) -> dict[str, Any]:
        """Bucket privacy and S3-level object metadata on the RESTORED gateway (internal network only)."""
        env = self._env_file("s3-client.env", {"OBJECT_STORAGE_ACCESS_KEY_ID": self.os_access,
                                               "OBJECT_STORAGE_SECRET_ACCESS_KEY": self.os_secret,
                                               "OBJECT_STORAGE_REGION": "us-east-1"})
        base = ["run", "--rm", "-i", "--pull", "never", "--network", self.network, *self._label(),
                *self._limits("helper"), "--env-file", str(env), "-v", f"{SCRIPTS}:/opt/nexolab/scripts:ro",
                "--entrypoint", "python",
                self.config.images["telemetry"], "/opt/nexolab/scripts/object-storage-s3.py", "--endpoint",
                f"http://{self.containers['object-storage']}:9000"]
        self.docker(*base, "wait", timeout=180)
        private = self.docker(*base, "assert-private", "--bucket", self.config.bucket, check=False)
        is_private = private.returncode == 0 and b"private" in private.stdout
        self.checks.add("object_storage.bucket_private", is_private,
                        {"exit": private.returncode, "output": private.stdout.decode(errors="replace").strip()[-120:]})
        rows = getattr(self, "image_rows", [])
        result: dict[str, Any] = {"bucket_private": is_private, "stat_checked": 0, "etag_mismatches": 0,
                                  "content_type_mismatches": 0}
        if rows:
            meta = json.loads(self.psql(
                "SELECT COALESCE(json_object_agg(storage_key, json_build_object('etag', object_etag, 'media_type', "
                "media_type)), '{}')::text FROM equipment_images;"))
            head = ["run", "--rm", "-i", "--pull", "never", "--network", self.network, *self._label(),
                    *self._limits("helper"), "--env-file", str(env), "--entrypoint", "python",
                    self.config.images["telemetry"], "-c", S3_HEAD_PROBE,
                    f"http://{self.containers['object-storage']}:9000", self.config.bucket]
            probe = self.docker(*head, input_bytes=json.dumps(sorted(meta)).encode(), check=False)
            stats = json.loads(probe.stdout.decode().strip().splitlines()[-1]) if probe.returncode == 0 else []
            present = [s for s in stats if s["status"] == 200]
            ok = probe.returncode == 0 and len(present) == len(meta)
            self.checks.add("object_storage.objects_present_via_s3", ok, {
                "objects": len(present), "expected": len(meta), "exit": probe.returncode,
                "stderr_tail": probe.stderr.decode("utf-8", "replace").strip().splitlines()[-3:]})
            observed = observation_objects(self._load_observation())
            fidelity = evaluate_object_metadata(meta, stats, observed, local=self.config.local)
            # The repository's own S3 helper must work on the restored store (it requires ETag).
            stat_keys = self.docker(*base, "stat-keys", "--bucket", self.config.bucket, "--keys-file", "/dev/stdin",
                                    input_bytes="".join(f"{key}\n" for key in sorted(meta)).encode(), check=False)
            stat_lines = [line for line in stat_keys.stdout.decode("utf-8", "replace").splitlines()
                          if line.startswith("{")]
            stat_ok = stat_keys.returncode == 0 and len(stat_lines) == len(meta)
            fidelity["stat_keys"] = {"exit": stat_keys.returncode, "objects": len(stat_lines), "passed": stat_ok}
            result.update(fidelity)
            self.checks.add("object_storage.stat_keys", stat_ok, {
                "exit": stat_keys.returncode, "objects": len(stat_lines), "expected": len(meta),
                "stderr_tail": [line[-160:] for line in
                                stat_keys.stderr.decode("utf-8", "replace").strip().splitlines()[-2:]]})
            accepted = fidelity["metadata_fidelity"] == METADATA_OK or (
                self.config.local and fidelity["metadata_fidelity"] == METADATA_LOCAL_OK)
            self.checks.add("object_storage.metadata_fidelity", accepted,
                            {k: fidelity[k] for k in ("metadata_fidelity", "metadata_basis", "degraded_objects",
                                                      "etag_mismatches", "content_type_mismatches",
                                                      "source_observation_mismatches")})
            if fidelity["metadata_fidelity"] == METADATA_DEGRADED:
                xattrs = getattr(self, "object_xattrs", None) or {}
                if xattrs.get("scheme") == "none":
                    cause = ("the bundle predates object metadata capture (no xattr records); take a fresh backup "
                             "with the fixed leaf-A tool")
                elif xattrs.get("dropped"):
                    cause = f"{xattrs['dropped']} extended attribute(s) could not be restored on this file system"
                else:
                    cause = "restored metadata differs from the source"
                self.warnings.append(
                    f"FINDING: restored S3 metadata (ETag/Content-Type) is missing or different for "
                    f"{fidelity['degraded_objects']} object(s): {cause}. VersityGW keeps object metadata in user.* "
                    "extended attributes. Object bytes and SHA-256 may still be intact, but S3 clients that require "
                    "ETag (e.g. object-storage-s3.py stat-keys) fail on the restored store")
            elif fidelity["metadata_fidelity"] == METADATA_LOCAL_OK:
                self.warnings.append("object metadata matches the restored database (same-host check; no source "
                                     "observation, so this is not fidelity against production)")
            elif fidelity["metadata_fidelity"] == METADATA_UNVERIFIED:
                self.warnings.append("object metadata matches the database, but the source observation has no "
                                     "'objects' (stat-keys) list, so fidelity against production is UNVERIFIED")
        return result

    def restore_mqtt(self, plaintext: Path, entry: dict[str, Any]) -> dict[str, Any]:
        volume = self.volumes["mqtt-dynamic-security"]
        self.extract_tar(volume, entry["path"], plaintext)
        expected = tar_listing(plaintext / entry["path"])
        tree = self.helper(volume, {"op": "tree"})
        restored = {path: (size, digest) for path, size, digest in tree["files"]}
        broker = self.config.mqtt["broker"]
        if broker == "persistence":
            # #2388: the site's anonymous broker keeps only Mosquitto persistence. The restored file must be a
            # Mosquitto persistence file, and the broker must start on it with persistence on (Mosquitto refuses to
            # start on a file it cannot load). A dynamic-security file in the archive means the site's MQTT is no
            # longer what the config says: it fails, so the config is derived again instead of a check being skipped.
            summary = self.helper(volume, {"op": "mqtt_persistence", "file": self.config.mqtt["persistence_file"]})
            reasons = [reason for failed, reason in (
                (restored != expected, "restored tree differs from the archive"),
                (not summary["persistence_file_present"], "the persistence file is not in the archive"),
                (summary["persistence_file_present"] and not summary["persistence_header_valid"],
                 "the persistence file has no Mosquitto persistence header"),
                (summary["dynamic_security_present"],
                 "the archive holds dynamic-security.json: the site's MQTT broker is not persistence-only"),
            ) if failed]
            self.checks.add("mqtt.persistence_restored", not reasons, {**summary, "reasons": reasons})
            conf = self._config_file("mosquitto.conf", mqtt_restore_config(self.config.mqtt["persistence_file"]))
            self._run_service("mqtt", self.config.images["mqtt"],
                              ["-v", f"{volume}:/mosquitto/data", "-v", f"{conf}:/mosquitto/config/mosquitto.conf:ro"],
                              [])
        else:
            summary = self.helper(volume, {"op": "dynsec"})
            present = (restored == expected and summary.get("present", True) is not False
                       and summary["clients"] > 0 and summary["roles"] > 0)
            if summary.get("present") is False:
                summary = {**summary, "reason": "dynamic-security.json is not in the archive"}
            self.checks.add("mqtt.dynamic_security_present", present, summary)
            self._run_service("mqtt", self.config.images["mqtt"], ["-v", f"{volume}:/mosquitto/data"], [])

        def running() -> bool:
            state = self.docker.json("inspect", self.containers["mqtt"])[0]["State"]
            logs = self.docker("logs", self.containers["mqtt"], check=False)
            text = (logs.stdout + logs.stderr).decode("utf-8", "replace")
            return state.get("Running") is True and " running" in text
        try:
            self._wait("MQTT broker", running, 60)
            started = True
        except RestoreFailed:
            started = False
        state = self.docker.json("inspect", self.containers["mqtt"])[0]["State"]
        self.checks.add("mqtt.broker_started", started and state.get("Running") is True,
                        {"running": state.get("Running"), "exit_code": state.get("ExitCode")})
        return {"files": len(restored), "tree_equals_archive": restored == expected, "broker": broker,
                ("persistence" if broker == "persistence" else "dynamic_security"): summary}

    def restore_tree_store(self, store: str, plaintext: Path, entry: dict[str, Any]) -> dict[str, Any]:
        volume = self.volumes[store]
        self.extract_tar(volume, entry["path"], plaintext)
        expected = tar_listing(plaintext / entry["path"])
        tree = self.helper(volume, {"op": "tree"})
        restored = {path: (size, digest) for path, size, digest in tree["files"]}
        ok = restored == expected
        self.checks.add(f"{store}.tree_equals_archive", ok, {"files": len(restored)})
        return {"files": len(restored), "tree_equals_archive": ok}

    def restore_sqlite(self, store: str, plaintext: Path, entry: dict[str, Any], name: str, uid: int) -> dict[str, Any]:
        volume = self.volumes[store]
        installed = self.helper(volume, {"op": "install_file", "src": entry["path"], "name": name, "uid": uid,
                                         "gid": uid, "mode": "0600"}, plaintext)
        check = self.helper(volume, {"op": "sqlite", "name": name})
        ok = check["integrity"] == "ok" and installed["sha256"] == entry["sha256"] == check["sha256"]
        self.checks.add(f"{store}.sqlite_restored", ok, {"integrity": check["integrity"]})
        return {"file": name, "integrity": check["integrity"], "table_counts": check["table_counts"],
                "sha256_matches_manifest": installed["sha256"] == entry["sha256"]}

    def restore_local_auth(self, plaintext: Path, entries: dict[str, dict[str, Any]]) -> dict[str, Any]:
        private_pem = (plaintext / entries["local-auth-private-key"]["path"]).read_bytes()
        public_pem = (plaintext / entries["local-auth-public-key"]["path"]).read_bytes()
        self.public_pem = public_pem
        pair = keypair_matches(private_pem, public_pem)
        if self.config.local:
            # #2376: kept in memory only, to sign the restore-check token once the restored API is ready.
            self._signing_key = load_signing_key(private_pem)
        del private_pem
        self.checks.add("local_auth.keypair_matches", pair["matches"], {"public_key_sha256": pair["public_key_sha256"]})
        volume = self.volumes["local-auth"]
        self.helper(volume, {"op": "install_file", "src": entries["local-auth-private-key"]["path"],
                             "name": "private.pem", "uid": 10001, "gid": 10001, "mode": "0400"}, plaintext)
        self.helper(volume, {"op": "install_file", "src": entries["local-auth-public-key"]["path"],
                             "name": "public.pem", "uid": 10001, "gid": 10001, "mode": "0444"}, plaintext)
        return pair

    def select_check_account(self) -> dict[str, str] | None:
        """mode=local (#2376): an active local account and its organization from the RESTORED database."""
        raw = self.psql(CHECK_ACCOUNT_SQL)
        if not raw:
            return None
        account = json.loads(raw)
        if not (isinstance(account, dict) and isinstance(account.get("subject"), str) and account["subject"]
                and SAFE_ID.fullmatch(str(account.get("account_id", "")))
                and SAFE_ID.fullmatch(str(account.get("organization_id", "")))):
            raise RestoreFailed("the restored database returned an unexpected restore-check account row")
        return {"account_id": account["account_id"], "subject": account["subject"],
                "organization_id": account["organization_id"]}

    def _local_image_sample(self) -> list[dict[str, Any]]:
        # The API is scoped to the restored account's organization. All rows, including
        # those outside this sample, remain subject to the full tree and reference checks.
        if not self.config.local or self.check_account is None:
            return []
        organization = self.check_account["organization_id"]
        return [row for row in getattr(self, "image_rows", [])
                if str(row.get("organization_id")) == str(organization)][:16]

    def _local_image_env(self) -> dict[str, str]:
        sample = self._local_image_sample()
        if not sample:
            return {}
        sizes = [row.get("size") for row in sample]
        if any(type(size) is not int or not 0 < size <= LOCAL_IMAGE_CEILING for size in sizes):
            self.checks.add("object_storage.image_size_policy", False,
                            {"ceiling_bytes": LOCAL_IMAGE_CEILING, "requested": len(sample)})
            raise RestoreFailed("invalid image size or local restore image ceiling exceeded")
        largest = max(sizes)
        baseline = int(self.config.telemetry_settings.get("EQUIPMENT_IMAGE_MAX_BYTES", DEFAULT_IMAGE_LIMIT))
        if largest <= baseline:
            return {}
        required = {"object_storage.tree_equals_archive", "object_storage.reference_integrity"}
        verified = {item["name"] for item in self.checks.items if item["passed"] is True}
        if not required <= verified or not self._passed("object_storage."):
            raise RestoreFailed("local image limit requires verified archive and object references")
        # The deployed API applies its upload limit to reads too. Only the disposable
        # telemetry container gets the exact allowance needed for this verified sample.
        self.receipt["local_image_read_limit"] = {
            "scope": "disposable telemetry only", "baseline_bytes": baseline,
            "limit_bytes": largest, "ceiling_bytes": LOCAL_IMAGE_CEILING,
            "over_default": sum(size > DEFAULT_IMAGE_LIMIT for size in sizes)}
        self.warnings.append("isolated telemetry image limit adjusted for existing images; "
                             "does not prove readability with the live API limit")
        return {"EQUIPMENT_IMAGE_MAX_BYTES": str(largest)}

    def _check_local_images(self, sample: list[dict[str, Any]], images: Any) -> None:
        expected = {row["id"]: row["sha256"] for row in sample}
        remaining = expected.copy()
        statuses: dict[str, int] = {}
        results = images if isinstance(images, list) else []
        for result in results:
            if not isinstance(result, dict):
                continue
            status = result.get("status")
            label = str(status) if type(status) is int and 100 <= status <= 599 else "invalid"
            statuses[label] = statuses.get(label, 0) + 1
            identifier = result.get("id")
            if (label == "200" and isinstance(identifier, str) and identifier in remaining
                    and result.get("sha256") == remaining[identifier]):
                del remaining[identifier]
        passed = (isinstance(images, list) and len(results) == len(sample) == len(expected) and not remaining)
        summary = {"requested": len(sample), "received": len(results), "verified": len(expected) - len(remaining),
                   "http": statuses}
        self.checks.add(IMAGE_API_CHECK, passed, summary)

    def _image_allowance(self) -> dict[str, str]:
        """#2405 review: the image read allowance is granted once, by the verified restore's own checks; the release
        rehearsal's later starts reuse it (their checks are kept apart from the restore's)."""
        if self._image_env is None:
            self._image_env = self._local_image_env()
        return self._image_env

    def start_telemetry(self, image: str | None = None) -> None:
        auth = self.config.local_auth
        organization = ((self.check_account or {}).get("organization_id", DEFAULT_ORGANIZATION_ID)
                        if self.config.local else auth["organization_id"])
        # #2405: the release rehearsal starts the service again; the previous container is gone and Docker read its
        # env file at `docker run`, so the file is replaced (still created O_EXCL in the private secrets directory)
        with contextlib.suppress(FileNotFoundError):
            (self.secrets_dir / "telemetry.env").unlink()
        env = self._env_file("telemetry.env", restored_telemetry_env(
            database_url=self._database_url(), bucket=self.config.bucket,
            object_storage_host=self.containers["object-storage"], access_key=self.os_access,
            secret_key=self.os_secret, organization_id=organization, issuer=auth["issuer"],
            audience=auth["audience"], settings={**self.config.telemetry_settings, **self._image_allowance()}))
        self._run_service("telemetry", image or self.config.images["telemetry"], [
            "--env-file", str(env), "-v", f"{self.volumes['local-auth']}:/run/secrets/local-auth:ro",
            "-v", f"{self.volumes['central-ingestion-spool']}:/app/data/telemetry-ingestion"], [])

    def wait_ready(self) -> tuple[datetime, dict[str, Any]]:
        script = ("import json,urllib.request,urllib.error\n"
                  "try:\n r=urllib.request.urlopen('http://127.0.0.1:8082/health/ready',timeout=3);print(r.read().decode())\n"
                  "except urllib.error.HTTPError as e:\n print(e.read().decode())\n")
        last: dict[str, Any] = {}
        deadline = time.monotonic() + self.config.ready_timeout_seconds
        while time.monotonic() < deadline:
            state = self.docker.json("inspect", self.containers["telemetry"])[0]["State"]
            if not state.get("Running"):
                logs = self.docker("logs", "--tail", "20", self.containers["telemetry"], check=False)
                raise RestoreFailed("telemetry service exited: " +
                                    (logs.stdout + logs.stderr).decode("utf-8", "replace")[-400:])
            result = self.docker("exec", self.containers["telemetry"], "python", "-c", script, check=False)
            with contextlib.suppress(ValueError, IndexError):
                last = json.loads(result.stdout.decode().strip().splitlines()[-1])
                if last.get("status") == "ready" and last.get("database") == "ready":
                    return self.clock(), last
            time.sleep(1)
        raise RestoreFailed(f"/health/ready not reached within {self.config.ready_timeout_seconds}s: {last}")

    def egress_blocked(self) -> dict[str, Any]:
        production = sorted({*getattr(self, "production_addresses", []),
                             *(h for h in self.config.production_hosts if _is_ip(h))})
        targets = {"connect": [list(p) for p in self.config.internet_probes] +
                   [[address, port] for address in production for port in self.config.probe_ports],
                   "resolve": [h for h in self.config.production_hosts if not _is_ip(h)] + ["example.com"]}
        gateways = self._network_gateways() if self.config.local else []
        targets["connect"] += [[gateway, port] for gateway in gateways for port in self.config.probe_ports]
        result = self.docker("exec", self.containers["telemetry"], "python", "-c", EGRESS_PROBE, json.dumps(targets))
        data = json.loads(result.stdout.decode().strip().splitlines()[-1])
        if self.config.local:
            # Same host: the internal network's gateway is this host. Reported, not part of the strict check.
            hits = [t for t in data["reachable"] if t.rsplit(":", 1)[0] in gateways]
            data["reachable"] = [t for t in data["reachable"] if t not in hits]
            data["host_gateway_reachable"] = hits
            if hits:
                self.warnings.append(f"the restored stack can reach this host through its internal network gateway "
                                     f"({len(hits)} port(s)); services listening on all addresses are reachable")
        blocked = not data["reachable"] and not [n for n in data["resolved"] if n != "example.com"]
        data["internet_name_resolution_from_stack"] = "example.com" in data["resolved"]
        self.checks.add("isolation.container_egress_blocked", blocked and not data["reachable"], data)
        return data

    def _network_gateways(self) -> list[str]:
        configs = (self.docker.json("network", "inspect", self.network)[0].get("IPAM") or {}).get("Config") or []
        return sorted({str(c["Gateway"]) for c in configs if isinstance(c, dict) and _is_ip(str(c.get("Gateway", "")))})

    def probe_application(self, dashboards: list[dict[str, str]]) -> dict[str, Any]:
        if self.config.local:
            return self.probe_with_restored_key(dashboards)
        password = self.config.local_auth["password_file"].read_text(encoding="utf-8").strip()
        payload = json.dumps({"username": self.config.local_auth["username"], "password": password,
                              "organization_id": self.config.local_auth["organization_id"],
                              "dashboards": dashboards,
                              "images": [{"id": r["id"], "equipment_id": r["equipment_id"]}
                                         for r in getattr(self, "image_rows", [])[:16]]}).encode()
        del password
        result = self.docker("exec", "-i", self.containers["telemetry"], "python", "-c", PROBE, input_bytes=payload)
        data = json.loads(result.stdout.decode().strip().splitlines()[-1])
        token = data.pop("access_token", None)
        signature = verify_rs256(token, self.public_pem) if token else {"verified": False, "reason": "no token"}
        login_ok = data.get("login_status") == 200 and data.get("session_status") == 200 and signature["verified"]
        self.checks.add("local_auth.login_with_restored_keys", login_ok,
                        {"login_status": data.get("login_status"), "session_status": data.get("session_status"),
                         "token_signature": signature})
        images = data.get("image_content", [])
        expected = {r["id"]: r["sha256"] for r in getattr(self, "image_rows", [])}
        if images:
            self.checks.add("object_storage.images_served_by_api",
                            all(i["status"] == 200 and i["sha256"] == expected.get(i["id"]) for i in images),
                            images)
        data["token_signature"] = signature
        return data

    def probe_with_restored_key(self, dashboards: list[dict[str, str]]) -> dict[str, Any]:
        """mode=local (#2376): no password. A short-lived session row for an account of the RESTORED database, an
        access token signed with the RESTORED private key, and the restored API must accept it (session, an
        organization-scoped read) and refuse the same claims signed with a throwaway key. The token and the key stay
        in memory: the token reaches the probe on stdin only, and the receipt records names, statuses and booleans."""
        key = self._signing_key
        if not self._keep_signing_key:
            self._signing_key = None
        account = self.check_account
        detail: dict[str, Any] = {
            "method": "access token signed with the restored local-auth private key (no password)",
            "claims_checked": list(LOCAL_TOKEN_CLAIMS), "token_lifetime_seconds": LOCAL_TOKEN_SECONDS,
            "account_source": "restored database: active local account allowed to read telemetry and dashboards",
            "session_row": "added to the restored database only, revoked after the probe",
            "token_signature": {"verified": False},
        }
        if account is None or key is None:
            detail["reason"] = ("no active local account allowed to read telemetry and dashboards in an active "
                                "organization of the restored database" if account is None
                                else "the restored local-auth private key is not available")
            self.checks.add(LOCAL_TOKEN_CHECK, False, detail)
            return {"token_check": "failed", "dashboards": []}
        session_id = str(uuid.uuid4())
        inserted = self.psql(session_insert_sql(session_id, account["account_id"],
                                                hashlib.sha256(secrets.token_bytes(32)).hexdigest()))
        try:
            if inserted.strip() != session_id:
                raise RestoreFailed("the restore-check session row was not added to the restored database")
            self._probe_sessions.append(session_id)
            claims = local_access_claims(issuer=self.config.local_auth["issuer"],
                                         audience=self.config.local_auth["audience"], subject=account["subject"],
                                         session_id=session_id, now=int(self.clock().timestamp()))
            sample = self._local_image_sample()
            payload = {"token": sign_rs256(claims, key), "forged_token": sign_rs256(claims, control_signing_key()),
                       "subject": account["subject"], "organization_id": account["organization_id"],
                       "dashboards": dashboards,
                       "images": [{"id": r["id"], "equipment_id": r["equipment_id"]} for r in sample]}
            del key, claims
            signature = verify_rs256(payload["token"], self.public_pem)
            stdin = json.dumps(payload).encode()
            payload.clear()
            result = self.docker("exec", "-i", self.containers["telemetry"], "python", "-c", TOKEN_PROBE,
                                 input_bytes=stdin)
            del stdin
        finally:
            with contextlib.suppress(RestoreFailed):
                self.psql(session_revoke_sql(session_id))
        data = json.loads(result.stdout.decode().strip().splitlines()[-1])
        detail.update({
            "token_signature": {"verified": bool(signature.get("verified"))},
            "forged_token_status": data.get("forged_status"), "session_status": data.get("session_status"),
            "session_provider": data.get("session_provider"),
            "session_subject_matches": data.get("session_subject_matches") is True,
            "session_member_of_organization": data.get("session_member_of_organization") is True,
            "authorized_request_status": data.get("authorized_status"),
        })
        passed = (detail["token_signature"]["verified"] and data.get("forged_status") == 401
                  and data.get("session_status") == 200 and data.get("session_provider") == LOCAL_AUTH_PROVIDER
                  and detail["session_subject_matches"] and detail["session_member_of_organization"]
                  and data.get("authorized_status") == 200)
        self.checks.add(LOCAL_TOKEN_CHECK, passed, detail)
        other_organizations = sum(1 for r in getattr(self, "image_rows", [])
                                  if str(r.get("organization_id")) != str(account["organization_id"]))
        if other_organizations:
            # their bytes are still checked against the database by object_storage.reference_integrity
            self.warnings.append(f"{other_organizations} equipment image(s) belong to another organization and were "
                                 "not fetched through the API with the restore-check account")
        self._check_local_images(sample, data.get("image_content", []))
        data["token_signature"] = detail["token_signature"]
        return data

    # -- run ------------------------------------------------------------------
    def run(self) -> dict[str, Any]:
        config = self.config
        started_at = self.clock()
        receipt: dict[str, Any] = self.receipt
        receipt.update({
            "schema_version": 1, "kind": RECEIPT_KIND, "issue": 1632,
            "evidence_class": (LOCAL_EVIDENCE_CLASS if config.local else
                               "LOCAL_REHEARSAL_NOT_SITE_EVIDENCE" if config.rehearsal else "SITE_ISOLATED_RESTORE"),
            "statement": (LOCAL_STATEMENT if config.local else
                          REHEARSAL_STATEMENT if config.rehearsal else SITE_STATEMENT),
            "status": "FAIL", "tool": {"script_sha256": sha256_file(Path(__file__))[0]},
            "started_at": iso(started_at), "stores": {}, "warnings": self.warnings,
            # #2388: which MQTT checks are required; verify_receipt_file() reads it back
            "mqtt_broker": config.mqtt["broker"],
        })
        plaintext_dir = config.work_dir / "plaintext"
        try:
            receipt["target"] = self.preflight()
            receipt["images"] = self.inspect_images(receipt["target"]["docker_architecture"])
            restore_started = self.clock()
            receipt["restore_started_at"] = iso(restore_started)
            key = drs.load_key(config.key_file)
            if config.local:
                manifest, entries = self._local_inputs(key, receipt)
            else:
                manifest, entries = self._custody_inputs(key, receipt)
            if self.watch is not None:
                self.watch.start()
            receipt["resources"] = self.create_resources()
            config.work_dir.mkdir(mode=0o700, parents=True)
            with plaintext_session(config.bundle, key, plaintext_dir) as (plaintext, _):
                del key
                stores = receipt["stores"]
                for store in manifest["stores"]:
                    if store.get("disposition") == "rebuildable_excluded":
                        stores[store["id"]] = {"disposition": "rebuildable_excluded", "reason": store["reason"],
                                               "status": "excluded", "new_target": True, "source_untouched": True,
                                               "verification_sha256": None}
                pg = self.restore_postgresql(plaintext, entries["postgresql"])
                stores["postgresql"] = store_verification_block(
                    "postgresql", pg, self._passed("postgresql."))
                obj = self.restore_objects(plaintext, entries["object-storage"])
                stores["object-storage"] = store_verification_block(
                    "object-storage", obj, self._passed("object_storage."))
                mqtt = self.restore_mqtt(plaintext, entries["mqtt-dynamic-security"])
                stores["mqtt-dynamic-security"] = store_verification_block(
                    "mqtt-dynamic-security", mqtt, self._passed("mqtt."))
                if "edge-mqtt-persistence" in entries:
                    edge = self.restore_tree_store("edge-mqtt-persistence", plaintext, entries["edge-mqtt-persistence"])
                    stores["edge-mqtt-persistence"] = store_verification_block(
                        "edge-mqtt-persistence", edge, self._passed("edge-mqtt-persistence."))
                if "edge-sqlite-outbox" in entries:
                    outbox = self.restore_sqlite("edge-sqlite-outbox", plaintext, entries["edge-sqlite-outbox"],
                                                 "outbox.sqlite", 0)
                    stores["edge-sqlite-outbox"] = store_verification_block(
                        "edge-sqlite-outbox", outbox, self._passed("edge-sqlite-outbox."))
                if "central-ingestion-spool" in entries:
                    spool = self.restore_sqlite("central-ingestion-spool", plaintext,
                                                entries["central-ingestion-spool"], "spool.db", 10001)
                    stores["central-ingestion-spool"] = store_verification_block(
                        "central-ingestion-spool", spool, self._passed("central-ingestion-spool."))
                pair = self.restore_local_auth(plaintext, entries)
                receipt["local_auth_keypair"] = pair
            self.checks.add("plaintext.removed", not plaintext_dir.exists(), {"path_removed": True})
            receipt["postgresql_migration"] = self.migrate()
            self.start_object_storage()
            receipt["object_storage_s3"] = self.check_s3()
            if config.local:
                self.check_account = self.select_check_account()
            self.start_telemetry()
            ready_at, ready = self.wait_ready()
            receipt["ready_at"] = iso(ready_at)
            self.checks.add("application.ready_database", ready.get("database") == "ready", ready)
            self.checks.add("isolation.no_published_ports", True, {"containers": sorted(self.containers.values())})
            if config.local:
                self.checks.add("resources.container_limits", set(self.applied_limits) == set(self.containers),
                                {"applied": self.applied_limits})
            receipt["egress"] = self.egress_blocked()
            observation = self._load_observation()
            dashboards = list(config.dashboards) or [
                {k: d[k] for k in ("id", "from", "to", "timezone")} for d in (observation or {}).get("dashboards", [])]
            # #2405: the release rehearsal signs its probes with the same restored key
            self._keep_signing_key = config.release_rehearsal is not None
            app = self.probe_application(dashboards)
            receipt["application"] = app
            receipt["dashboards"] = self._compare_dashboards(app.get("dashboards", []), observation)
            auth_name = LOCAL_TOKEN_CHECK if config.local else "local_auth.login_with_restored_keys"
            login = next(i for i in self.checks.items if i["name"] == auth_name)
            auth_block = {"keypair": pair, ("token" if config.local else "login"): {
                "passed": login["passed"], "token_signature": login["detail"]["token_signature"]}}
            for store_id in ("local-auth-private-key", "local-auth-public-key"):
                receipt["stores"][store_id] = store_verification_block(
                    "local-auth-keypair", auth_block, self._passed("local_auth."))
            receipt["postgresql"] = {
                "archive_table_counts": self.archive["table_counts"],
                "restored_table_counts": self.restored_pg["table_counts"],
                "domains": self._domains(),
                "latest_captured_at": self.restored_pg["latest_captured_at"],
            }
            backup_created = parse_utc(manifest["created_at"], "backup created_at")
            if observation is not None:
                comparison = compare_with_observation(observation, self.restored_pg["table_counts"],
                                                      self.restored_pg["latest_captured_at"], backup_created)
                self.checks.add("source_observation.consistent", comparison["passed"], comparison)
                receipt["source_observation"] = {"sha256": sha256_file(config.source_observation)[0],
                                                 "observed_at": observation.get("observed_at"), **comparison}
            newest = max((datetime.fromisoformat(v.replace("Z", "+00:00"))
                          for v in self.restored_pg["latest_captured_at"].values()), default=None)
            objectives = json.loads(config.objectives_file.read_text(encoding="utf-8")).get("objectives", {})
            receipt["rpo_rto"] = compute_rpo_rto(backup_created_at=backup_created, restore_started_at=restore_started,
                                                 ready_at=ready_at, newest_data_at=newest, objectives=objectives)
            if config.release_rehearsal is not None:
                receipt["release_rehearsal"] = self.rehearse_release(dashboards, app.get("dashboards", []))
        except BaseException as exc:
            receipt["error"] = {"type": type(exc).__name__, "message": str(exc)[:500]}
            receipt["plaintext_removed_after_failure"] = not plaintext_dir.exists()
            raise
        finally:
            self._signing_key = None
            if self.watch is not None:
                self.watch.stop()
                if self.watch.armed:
                    # #2405 review: a trip during the release rehearsal belongs to the rehearsal (its own check);
                    # the backup's verification keeps the result of the restore it verified
                    summary = self.watch.summary()
                    tripped = self._watch_before_rehearsal if self._rehearsal_ran else self.watch.tripped
                    if self._rehearsal_ran:
                        summary = {**summary, "tripped": tripped,
                                   "tripped_during_release_rehearsal": self.watch.tripped if tripped is None else None}
                    self.checks.add("resources.memory_watch", tripped is None, summary)
            remove_tree(self.secrets_dir)
            # The S3 and API checks run after the initial archive comparison.
            if config.local and "object-storage" in receipt["stores"] and not self._passed("object_storage."):
                receipt["stores"]["object-storage"]["status"] = "failed"
            receipt["checks"] = self.checks.items
            receipt["completed_at"] = iso(self.clock())
            receipt["status"] = evaluate_status(self.checks, rehearsal=config.rehearsal, mode=config.mode,
                                                mqtt_broker=config.mqtt["broker"])
            receipt["failed_checks"] = self.checks.failed()
            receipt["waived_checks"] = self.checks.waived()
            receipt["acceptance_basis"] = ("pg_restore into a fresh PostgreSQL with exact per-table row counts versus "
                                           "the archive data, application readiness, login and API rendering; never "
                                           "pg_restore --list alone")
        return receipt

    # -- release rehearsal (#2405) -------------------------------------------
    def _stop_telemetry(self) -> None:
        self.docker("rm", "-f", self.containers["telemetry"])

    def _timed_alembic(self, image: str, *args: str) -> float:
        started = time.monotonic()
        self.docker(*self._alembic_base(image), "alembic", *args, timeout=3600)
        return round(time.monotonic() - started, 3)

    def _staged_probe(self, prefix: str, dashboards: list[dict[str, str]], into: Checks,
                      baseline: list[dict[str, Any]], exact: bool) -> dict[str, Any]:
        """The backup check's own API probes, recorded under ``prefix`` in the rehearsal's checks only.

        #2405 review: every dashboard the verified restore served must be served again. The candidate must answer
        each read and CSV export with 200 and the same number of rows (its CSV format may differ); the previous image
        on the downgraded copy must return byte-identical CSV and view settings."""
        stage = Checks()
        self.checks = stage
        try:
            data = self.probe_application(dashboards)
        finally:
            self.checks = into
        for item in stage.items:
            into.items.append({**item, "name": prefix + item["name"]})
        if not stage.items:
            into.add(prefix + "probes_recorded", False, "the API probes recorded no result")
        fields = ("get_status", "csv_status", "csv_rows", "csv_sha256", "view_settings_sha256")
        served = {d.get("id"): {k: d.get(k) for k in fields} for d in data.get("dashboards", []) if isinstance(d, dict)}
        compared = []
        for reference in baseline:
            got = served.get(reference.get("id")) or {}
            same = (got.get("csv_sha256") == reference.get("csv_sha256")
                    and got.get("view_settings_sha256") == reference.get("view_settings_sha256")) if exact else \
                got.get("csv_rows") == reference.get("csv_rows")
            compared.append({"id": reference.get("id"), **got, "baseline_csv_rows": reference.get("csv_rows"),
                             "passed": got.get("get_status") == 200 and got.get("csv_status") == 200 and same})
        if baseline:
            into.add(prefix + ("dashboards_identical_to_baseline" if exact else "dashboards_served_like_baseline"),
                     all(item["passed"] for item in compared), compared)
        return {"dashboards": compared, "checks": [prefix + item["name"] for item in stage.items]}

    def rehearse_release(self, dashboards: list[dict[str, str]],
                         baseline_dashboards: list[dict[str, Any]] | None = None) -> dict[str, Any]:
        """#2405: on the same disposable restored copy, after the restore check passed:

        1. the candidate image's ``alembic upgrade head``, timed; row-count changes are recorded;
        2. the candidate API must reach ready and pass the backup check's own probes;
        3. the candidate image's ``alembic downgrade <rollback_to>``, timed; every table of the archive must have
           its baseline row count again, and the newest reading per channel must be unchanged;
        4. the previous (production) image must reach ready on the downgraded copy and pass the same probes.

        Its checks and status are its own: the backup's verification is decided before it and never changed by it.
        """
        spec = self.config.release_rehearsal
        assert spec is not None
        baseline_dashboards = [d for d in (baseline_dashboards or []) if isinstance(d, dict)]
        block: dict[str, Any] = {
            "issue": 2405, "statement": RELEASE_REHEARSAL_STATEMENT, "status": "FAIL",
            "candidate_image": spec["candidate_image"], "candidate_image_id": spec["candidate_image_id"],
            "previous_image": self.config.images["telemetry"], "rollback_to": spec["rollback_to"],
        }
        verification = self.checks
        if not verification.passed:
            self._signing_key = None
            block.update(status="NOT_RUN", checks=[], failed_checks=[],
                         reason="the restore check did not pass; a release is never rehearsed on an unverified copy")
            return block
        rehearsal = Checks()
        self.checks = rehearsal
        self._rehearsal_ran = True
        self._watch_before_rehearsal = self.watch.tripped if self.watch is not None else None
        try:
            tables = sorted(self.archive["table_counts"])
            baseline = self.restored_state(tables)
            sessions_at_baseline = len(self._probe_sessions)
            revision = self._revision()
            if not rehearsal.add("release.baseline_at_rollback_revision", revision == spec["rollback_to"],
                                 {"revision": revision, "expected": spec["rollback_to"]}):
                raise RestoreFailed("the restored copy is not at the rollback revision")
            self._stop_telemetry()
            upgrade_seconds = self._timed_alembic(spec["candidate_image"], "upgrade", "head")
            heads, upgraded_to = self._heads(spec["candidate_image"]), self._revision()
            rehearsal.add("release.upgrade_at_candidate_head",
                          bool(heads) and sorted(upgraded_to.split(",")) == heads,
                          {"revision": upgraded_to, "heads": heads})
            upgraded = self.restored_state(tables)
            block["upgrade"] = {"seconds": upgrade_seconds, "revision_before": revision, "revision_after": upgraded_to,
                                "candidate_heads": heads,
                                "row_counts_changed": compare_counts(baseline["table_counts"],
                                                                     upgraded["table_counts"])}
            self.start_telemetry(spec["candidate_image"])
            _, ready = self.wait_ready()
            rehearsal.add("release.candidate_ready", ready.get("database") == "ready", ready)
            block["candidate_application"] = self._staged_probe("release.candidate.", dashboards, rehearsal,
                                                                baseline_dashboards, exact=False)
            self._stop_telemetry()
            downgrade_seconds = self._timed_alembic(spec["candidate_image"], "downgrade", spec["rollback_to"])
            downgraded_to = self._revision()
            rehearsal.add("release.downgrade_at_rollback_revision", downgraded_to == spec["rollback_to"],
                          {"revision": downgraded_to, "expected": spec["rollback_to"]})
            after = self.restored_state(tables)
            # the candidate's probe added (and revoked) its own session row; that row is expected, nothing else is
            probe_sessions = len(self._probe_sessions) - sessions_at_baseline
            expected = dict(baseline["table_counts"])
            if probe_sessions and PROBE_SESSION_TABLE in expected:
                expected[PROBE_SESSION_TABLE] += probe_sessions
            rows = compare_counts(expected, after["table_counts"])
            latest = compare_latest(baseline["latest_captured_at"], after["latest_captured_at"])
            rehearsal.add("release.downgrade_restores_row_counts", not rows, rows[:20])
            rehearsal.add("release.downgrade_keeps_latest_readings", not latest, latest[:20])
            block["downgrade"] = {"seconds": downgrade_seconds, "revision_after": downgraded_to,
                                  "probe_session_rows_expected": probe_sessions}
            self._keep_signing_key = False  # the last probe consumes the restored key
            self.start_telemetry(self.config.images["telemetry"])
            _, ready = self.wait_ready()
            rehearsal.add("release.previous_image_ready", ready.get("database") == "ready", ready)
            block["previous_application"] = self._staged_probe("release.previous.", dashboards, rehearsal,
                                                               baseline_dashboards, exact=True)
        except (RestoreFailed, Refused, OSError, ValueError, KeyError, IndexError) as exc:
            rehearsal.add("release.completed", False, {"error": type(exc).__name__, "message": str(exc)[:400]})
        finally:
            self.checks = verification
            self._keep_signing_key = False
            self._signing_key = None
        if self.watch is not None and self._watch_before_rehearsal is None and self.watch.tripped is not None:
            # its own containers were already removed by the watch; the backup's verification is unaffected
            rehearsal.add("release.resources.memory_watch", False, self.watch.summary())
        block["checks"] = rehearsal.items
        block["failed_checks"] = rehearsal.failed()
        block["status"] = "PASS" if rehearsal.passed else "FAIL"
        return block

    def _custody_inputs(self, key: bytes, receipt: dict[str, Any]) -> tuple[dict[str, Any], dict[str, dict]]:
        """site/rehearsal: the off-device copy is bound by its #1631 custody receipt (unchanged)."""
        config = self.config
        assert config.custody_receipt is not None
        custody, _ = read_json_file(config.custody_receipt, "custody receipt")
        inputs = verify_custody(bundle_path=config.bundle, custody=custody, key=key)
        if receipt["target"]["identity_sha256"] == custody["destination_identity_sha256"]:
            raise Refused("restore target identity equals the custody destination identity")
        same_device = _same_device(config.bundle, config.work_dir)
        if same_device:
            message = "bundle is on the same filesystem as the restore work_dir (expected: mounted off-device media)"
            if not config.rehearsal:
                raise Refused(message)
            self.warnings.append(message)
        self.checks.add("custody.verified", True, {"destination_kind": custody["destination_kind"]})
        verified = drs.verify_file(config.bundle, key)
        self.checks.add("stream.authenticated", True, {"entries": len(verified.entries)})
        manifest = verified.manifest
        entries = compare_stream_with_manifest(verified.entries, manifest)
        binding = bind_source_manifest(custody, manifest)
        leaf_a = "not_available_on_media"
        if config.backup_receipt is not None:
            backup, backup_bytes = read_json_file(config.backup_receipt, "backup receipt")
            cross_check_backup_receipt(backup, bundle_name=config.bundle.name, key=key, manifest=manifest,
                                       bundle_sha256=inputs["bundle_sha256"], bundle_bytes=inputs["bundle_bytes"])
            leaf_a = sha256_bytes(backup_bytes)
        self.checks.add("stream.matches_custody_manifest", True,
                        {"source_manifest_binding": binding, "leaf_a_receipt": leaf_a})
        receipt["inputs"] = {
            **inputs, "bundle_name": custody["bundle_name"], "custody_receipt_sha256":
            sha256_file(config.custody_receipt)[0], "destination_kind": custody["destination_kind"],
            "destination_identity_sha256": custody["destination_identity_sha256"],
            "custody_copied_at": custody["copied_at"], "key_fingerprint": drs.key_fingerprint(key),
            "source_manifest_binding": binding, "backup_created_at": manifest["created_at"],
            "backup_commit": manifest.get("commit"), "leaf_a_receipt_sha256": leaf_a,
        }
        return manifest, entries

    def _local_inputs(self, key: bytes, receipt: dict[str, Any]) -> tuple[dict[str, Any], dict[str, dict]]:
        """mode=local: the leaf-A receipt next to the bundle binds its name, size, SHA-256 and key, then the
        whole stream is authenticated. There is no custody receipt on the same host (that is #1631)."""
        config = self.config
        assert config.backup_receipt is not None
        backup, backup_bytes = read_json_file(config.backup_receipt, "backup receipt")
        bundle = config.bundle
        if bundle.is_symlink() or not bundle.is_file():
            raise Refused("bundle must be a regular non-symlink file")
        digest, size = sha256_file(bundle)
        if backup.get("bundle") != {"file": bundle.name, "size": size, "sha256": digest}:
            raise Refused("bundle hash/size/name does not match the leaf-A backup receipt")
        if backup.get("key_fingerprint") != drs.key_fingerprint(key):
            raise Refused("key file does not match the backup receipt key fingerprint")
        self.checks.add("local.backup_receipt_verified", True, {"backup_receipt_sha256": sha256_bytes(backup_bytes)})
        verified = drs.verify_file(bundle, key)
        self.checks.add("stream.authenticated", True, {"entries": len(verified.entries)})
        manifest = verified.manifest
        entries = compare_stream_with_manifest(verified.entries, manifest)
        cross_check_backup_receipt(backup, bundle_name=bundle.name, bundle_sha256=digest, bundle_bytes=size,
                                   key=key, manifest=manifest)
        self.checks.add("stream.matches_backup_receipt", True, {"stores": len(manifest["stores"])})
        receipt["inputs"] = {
            "bundle_sha256": digest, "bundle_bytes": size, "bundle_name": bundle.name,
            "destination_kind": "same_host_local", "destination_identity_sha256": None,
            "key_fingerprint": drs.key_fingerprint(key), "backup_created_at": manifest["created_at"],
            "backup_commit": manifest.get("commit"), "leaf_a_receipt_sha256": sha256_bytes(backup_bytes),
            "same_device": SAME_HOST,
        }
        return manifest, entries

    def _passed(self, prefix: str) -> bool:
        relevant = [i for i in self.checks.items if i["name"].startswith(prefix)]
        return bool(relevant) and all(i["passed"] for i in relevant)

    def _domains(self) -> dict[str, Any]:
        mapping = parse_domain_tables((SCRIPTS / "disaster-recovery-domain-counts.sql").read_text(encoding="utf-8"))
        mapping.update(EXTRA_DOMAINS)
        return {domain: {"table": table, "archive": self.archive["table_counts"].get(table),
                         "restored": self.restored_pg["table_counts"].get(table)}
                for domain, table in sorted(mapping.items())}

    def _load_observation(self) -> dict[str, Any] | None:
        if self.config.source_observation is None:
            return None
        observation, _ = read_json_file(self.config.source_observation, "source observation", 16 * 1024 * 1024)
        if observation.get("kind") != OBSERVATION_KIND or observation.get("schema_version") != 1:
            raise Refused("source observation kind/schema is unsupported")
        return observation

    def _compare_dashboards(self, restored: list[dict[str, Any]], observation: dict[str, Any] | None) -> dict[str, Any]:
        source = {d["id"]: d for d in (observation or {}).get("dashboards", [])}
        results = []
        for item in restored:
            expected = source.get(item["id"])
            entry = {"id": item["id"], "window": [item["from"], item["to"]], "csv_rows": item.get("csv_rows"),
                     "csv_sha256": item.get("csv_sha256"), "view_settings_present": item.get("view_settings_present")}
            if expected is None:
                entry["source_comparison"] = "UNVERIFIED_NO_SOURCE_OBSERVATION"
                entry["passed"] = False
            else:
                entry["source_csv_sha256"] = expected.get("csv_sha256")
                entry["source_view_settings_sha256"] = expected.get("view_settings_sha256")
                entry["passed"] = (item.get("get_status") == 200 and item.get("csv_status") == 200
                                   and item.get("csv_sha256") == expected.get("csv_sha256")
                                   and item.get("view_settings_sha256") == expected.get("view_settings_sha256"))
            results.append(entry)
        if restored:
            self.checks.add("dashboards.same_series_as_source", all(r["passed"] for r in results), results)
        return {"compared": results}

    def teardown(self) -> dict[str, Any]:
        return teardown(self.raw_docker, self.config.prefix)


METADATA_OK = "OK"
METADATA_DEGRADED = "DEGRADED"
METADATA_UNVERIFIED = "UNVERIFIED_NO_SOURCE_OBSERVATION"
# mode=local only (#2373 review): every object matches the restored database and no source observation exists. The
# bundle's own object store and database agree; it is never reported as fidelity against production.
METADATA_LOCAL_OK = "OK_AGAINST_RESTORED_DATABASE"


def _etag(value: Any) -> str:
    return str(value or "").strip().strip('"')


def observation_objects(observation: dict[str, Any] | None) -> dict[str, dict[str, Any]] | None:
    """Optional ``objects`` list of the source observation: read-only HEAD results from the
    production gateway (``object-storage-s3.py stat-keys`` lines: key, etag, content_type)."""
    if observation is None or observation.get("objects") is None:
        return None
    items = observation["objects"]
    if not isinstance(items, list) or not all(isinstance(i, dict) and isinstance(i.get("key"), str) for i in items):
        raise Refused("source observation objects must be a list of {key, etag, content_type}")
    return {item["key"]: item for item in items}


def evaluate_object_metadata(database: dict[str, dict[str, Any]], restored: list[dict[str, Any]],
                             observed: dict[str, dict[str, Any]] | None, *, local: bool = False) -> dict[str, Any]:
    """S3 metadata fidelity of the restored gateway (counts only, no keys or values).

    OK only when every object referenced by ``equipment_images`` answers HEAD with the ETag and
    Content-Type recorded in the database AND observed on the source gateway. Any missing or
    different ETag/Content-Type is DEGRADED. Matching the database without a source observation
    of the objects is UNVERIFIED_NO_SOURCE_OBSERVATION (never OK).
    """
    present = {s["key"]: s for s in restored if s.get("status") == 200}
    missing = [key for key in database if key not in present]
    etag_bad = [key for key, row in database.items()
                if key in present and (not present[key].get("etag")
                                       or _etag(row.get("etag")) != _etag(present[key].get("etag")))]
    type_bad = [key for key, row in database.items()
                if key in present and (not present[key].get("content_type")
                                       or row.get("media_type") != present[key].get("content_type"))]
    source_bad: list[str] = []
    if observed is not None:
        for key, item in observed.items():
            got = present.get(key)
            if got is None or not item.get("etag") or _etag(item.get("etag")) != _etag(got.get("etag")) or \
                    item.get("content_type") != got.get("content_type"):
                source_bad.append(key)
    degraded = bool(missing or etag_bad or type_bad or source_bad)
    if degraded:
        fidelity = METADATA_DEGRADED
    elif observed is None:
        fidelity = METADATA_LOCAL_OK if local else METADATA_UNVERIFIED
    else:
        fidelity = METADATA_OK
    return {
        "metadata_fidelity": fidelity,
        "metadata_basis": ["database"] + (["source_observation"] if observed is not None else []),
        "stat_checked": len(restored), "present": len(present), "missing": len(missing),
        "etag_mismatches": len(etag_bad),
        "etag_missing": sum(1 for key in database if key in present and not present[key].get("etag")),
        "content_type_mismatches": len(type_bad),
        "source_observation_objects": None if observed is None else len(observed),
        "source_observation_mismatches": None if observed is None else len(source_bad),
        "degraded_objects": len(set(missing) | set(etag_bad) | set(type_bad) | set(source_bad)),
    }


def tar_listing(path: Path) -> dict[str, tuple[int, str]]:
    listing: dict[str, tuple[int, str]] = {}
    with tarfile.open(path, mode="r:") as archive:
        for member in archive:
            if member.isfile():
                handle = archive.extractfile(member)
                assert handle is not None
                digest = hashlib.sha256()
                while chunk := handle.read(1024 * 1024):
                    digest.update(chunk)
                listing[member.name] = (member.size, digest.hexdigest())
    return listing


def _same_device(bundle: Path, work_dir: Path) -> bool:
    probe = work_dir
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    try:
        return os.stat(bundle).st_dev == os.stat(probe).st_dev
    except OSError:
        return False


def _is_ip(value: str) -> bool:
    try:
        ipaddress.ip_address(value)
        return True
    except ValueError:
        return False


def _normal_arch(value: str) -> str:
    value = value.lower()
    return {"x86_64": "amd64", "aarch64": "arm64", "arm64/v8": "arm64"}.get(value, value)


def teardown(docker: Docker, prefix: str,
             kinds: tuple[str, ...] = ("containers", "volumes", "networks")) -> dict[str, Any]:
    """Removes ONLY resources that carry this run's label AND the nx-dr- prefix."""
    if not PREFIX.fullmatch(prefix):
        raise Refused("invalid prefix")
    label = f"label={LABEL}={prefix}"
    removed: dict[str, list[str]] = {"containers": [], "volumes": [], "networks": []}
    for kind, list_args, rm_args in (
        ("containers", ["ps", "-a", "--filter", label, "--format", "{{.Names}}"], ["rm", "-f", "-v"]),
        ("volumes", ["volume", "ls", "--filter", label, "--format", "{{.Name}}"], ["volume", "rm", "-f"]),
        ("networks", ["network", "ls", "--filter", label, "--format", "{{.Name}}"], ["network", "rm"]),
    ):
        if kind not in kinds:
            continue
        names = [n for n in docker(*list_args).stdout.decode().split() if n.startswith(prefix + "-")]
        for name in names:
            docker(*rm_args, name, check=False)
            removed[kind].append(name)
    return removed


OBSERVE_SQL = r"""-- #1632 source observation (READ-ONLY). Run by the owner against production right AFTER the backup:
--   docker exec -i nexolab-central-postgres-1 psql -X -At -U nexolab -d nexolab < observe.sql > observation-db.json
-- It only SELECTs; it never writes. Full-table counts can take minutes on a large telemetry table.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TimeZone = 'UTC';
SELECT json_build_object(
  'table_counts', (SELECT json_object_agg('public.' || c.relname,
      (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM ONLY public.%I', c.relname),
       false, true, '')))[1]::text::bigint)
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')),
  'latest_captured_at', (SELECT COALESCE(json_object_agg(k, to_char(v AT TIME ZONE 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')), '{}'::json) FROM (SELECT concat_ws('|', COALESCE(node_id,''),
      COALESCE(equipment_id,''), COALESCE(channel_id,''), COALESCE(metric,'')) AS k, max(captured_at) AS v
      FROM telemetry_samples GROUP BY 1) s)
)::text;
COMMIT;
"""


def _terminate(signum, _frame):  # SIGTERM -> normal unwinding: plaintext and nx-dr- resources are removed
    raise SystemExit(128 + signum)


def write_outputs(receipt: dict[str, Any], config: Config) -> tuple[Path, str]:
    """Writes the hashed receipt; the inventory v2 restore fields only for an off-device (site/rehearsal) run."""
    path, digest = write_receipt(receipt, config.evidence_dir)
    fields = (v2_fields(receipt, digest)
              if receipt.get("target") and receipt.get("inputs") and not config.local else None)
    if fields is not None:
        (config.evidence_dir / "inventory-v2-restore-fields.json").write_text(
            json.dumps(fields, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return path, digest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="NEXOLAB #1632 isolated restore and verification")
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("preflight", "restore"):
        command = sub.add_parser(name)
        command.add_argument("--config", type=Path, required=True)
        if name == "restore":
            command.add_argument("--teardown-after", action="store_true",
                                 help="remove the restored stack after verification (default: keep it for inspection)")
    down = sub.add_parser("teardown", help="remove only the labelled nx-dr- resources of one run")
    down.add_argument("--prefix", required=True)
    check = sub.add_parser("verify-receipt")
    check.add_argument("--receipt", type=Path, required=True)
    sub.add_parser("observe-sql", help="print the read-only source observation SQL (the tool never connects)")
    args = parser.parse_args(argv)
    if args.command == "observe-sql":
        print(OBSERVE_SQL)
        return EXIT_OK
    if args.command == "teardown":
        try:
            print(json.dumps(teardown(Docker(), args.prefix), sort_keys=True))
        except (Refused, RestoreFailed) as exc:
            print(json.dumps({"status": "FAILED", "reason": str(exc)}), file=sys.stderr)
            return EXIT_FAILED
        return EXIT_OK
    if args.command == "verify-receipt":
        result = verify_receipt_file(args.receipt)
        print(json.dumps(result, sort_keys=True))
        return EXIT_OK if result["sidecar_matches"] and result["status_consistent"] else EXIT_FAILED
    try:
        config = load_config(args.config)
    except Refused as exc:
        print(json.dumps({"status": "REFUSED", "reason": str(exc)}), file=sys.stderr)
        return EXIT_REFUSED
    restore = Restore(config)
    if config.local:
        # Backup Lite runs under systemd: a stop unwinds normally, so plaintext and resources are removed.
        signal.signal(signal.SIGTERM, _terminate)
    if args.command == "preflight":
        try:
            target = restore.preflight()
        except (Refused, RestoreFailed) as exc:
            print(json.dumps({"status": "REFUSED", "reason": str(exc)}), file=sys.stderr)
            return EXIT_REFUSED
        print(json.dumps({"status": "PREFLIGHT_OK", "target_identity_sha256": target["identity_sha256"],
                          "warnings": restore.warnings}, sort_keys=True))
        return EXIT_OK
    code = EXIT_FAILED
    try:
        receipt = restore.run()
        code = EXIT_OK if receipt["status"] in ("PASS", "REHEARSAL_PASS", "REHEARSAL_PASS_WITH_WAIVERS",
                                                LOCAL_STATUS) else EXIT_FAILED
    except Refused as exc:
        restore.receipt["refused"] = str(exc)
        code = EXIT_REFUSED
    except (RestoreFailed, drs.StreamFailure, OSError, KeyError, ValueError) as exc:
        restore.receipt.setdefault("error", {"type": type(exc).__name__, "message": str(exc)[:500]})
        code = EXIT_FAILED
    finally:
        receipt = restore.receipt
        if getattr(restore, "created_resources", False) and (code != EXIT_OK or args.teardown_after):
            receipt["teardown"] = restore.teardown()
    path, digest = write_outputs(receipt, config)
    print(json.dumps({"status": receipt.get("status"), "receipt": str(path), "receipt_sha256": digest,
                      "failed_checks": receipt.get("failed_checks"),
                      # #2391: what failed, compactly, so a run can be diagnosed from the journal alone
                      "failed_detail": failed_detail(receipt), "evidence_class": receipt.get("evidence_class"),
                      "waived_checks": receipt.get("waived_checks"),
                      "reason": receipt.get("refused") or receipt.get("error"),
                      "rpo_rto": {k: receipt.get("rpo_rto", {}).get(k) for k in ("rpo_seconds", "rto_seconds")}},
                     sort_keys=True))
    return code


if __name__ == "__main__":
    raise SystemExit(main())
