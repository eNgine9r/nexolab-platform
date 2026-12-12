#!/usr/bin/env python3
"""Reversible switch of the LAN gateway's dashboard upstream (#2339, ADR 0013). Owner-run; dry run by default.

The LAN gateway (`nexolab-lan-gateway.service`) sends pages to the Docker dashboard on 172.18.48.66:3000 today.
ADR 0013 moves that one upstream to the loopback runtime on 127.0.0.1:3105, once a same-origin release runs there.
This tool changes nothing else:
- the API upstream, OAuth, local auth, RBAC, DNS, Funnel and Tailscale stay as they are;
- the Stage 1 drop-in is never edited.

The switch adds one managed drop-in, `20-unified-frontend.conf`, that overrides only NEXOLAB_LAN_GATEWAY_DASHBOARD.
The way back removes exactly that file, and the Docker dashboard keeps running as the return path. There are no
path, URL or command arguments: the two upstreams are fixed here.

    sudo python3 -I -B lan-gateway-upstream.py check    --artifact-sha256 HEX --expect-source SHA --expect-build ID
    sudo python3 -I -B lan-gateway-upstream.py switch   (same arguments) [--execute]
    sudo python3 -I -B lan-gateway-upstream.py rollback [--execute]
    sudo python3 -I -B lan-gateway-upstream.py recover  [--execute]

check     Reads only. Refuses any of these:
          - an interrupted transition or an unknown drop-in state (drift);
          - an effective unit environment that differs from the files;
          - an artifact whose digest, internal checksums or contract are not the same-origin, local-auth build of
            the expected source and build;
          - a :3105 runtime that does not serve exactly that source and build, or whose release tree has another
            BUILD_ID;
          - a fallback (Docker dashboard) that does not answer;
          - a gateway that does not serve the identity its state implies;
          - a failed page, API (unauthenticated must be refused) or WebSocket probe through the gateway.
switch    Without --execute: the check plus the exact file it would write. With --execute it then:
          1. writes a journal, then the drop-in;
          2. runs daemon-reload and restarts the gateway;
          3. requires the target identity, the effective environment and every probe through the gateway.
          Any failure restores the exact previous drop-in set, restarts and verifies the Docker identity again.
rollback  Removes the managed drop-in (only with its exact content), restarts and verifies the Docker identity. It needs
          only that drop-in state and an answering Docker dashboard: an unhealthy runtime or gateway never blocks it.
recover   After an interruption (the journal says `switching`), restores the previous state as rollback does.

Exit codes:
- 0 done, or a dry run;
- 2 refused (nothing changed);
- 3 the switch failed and the previous state was restored and verified;
- 4 HARD_BLOCKER: the restore could not be verified. The journal is kept; follow the printed manual steps.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

UNIT = "nexolab-lan-gateway.service"
DROPIN_DIR = Path("/etc/systemd/system/nexolab-lan-gateway.service.d")
STAGE1_NAME = "10-stage1-compat.conf"
SWITCH_NAME = "20-unified-frontend.conf"
STATE_DIR = Path("/var/lib/nexolab-unified-frontend")
JOURNAL_NAME = "lan-gateway-switch.json"
INBOX = Path("/home/nexolab-dev/operator-inbox")
RELEASES = Path("/opt/nexolab-external/releases")

GATEWAY = "http://127.0.0.1:80"  # the LAN gateway's loopback listener (tailnet :8443 and :8444 point here too)
TARGET = "http://127.0.0.1:3105"  # the loopback runtime of ADR 0013
FALLBACK = "http://172.18.48.66:3000"  # the Docker dashboard: the return path, kept running
PREVIOUS_UPSTREAM = "http://172.18.48.66:3000/"
TARGET_UPSTREAM = "http://127.0.0.1:3105/"
STAGE1_ENV = {
    "NEXOLAB_LAN_GATEWAY_ALLOW_COMPAT": "172.18.48.66",
    "NEXOLAB_LAN_GATEWAY_API": "http://172.18.48.66:8082/",
    "NEXOLAB_LAN_GATEWAY_DASHBOARD": PREVIOUS_UPSTREAM,
}
DASHBOARD_KEY = "NEXOLAB_LAN_GATEWAY_DASHBOARD"
HEALTH_PATH = "/__nexolab_lan_gateway/health"
API_PROBE_PATH = "/api/v1/telemetry/latest?limit=1"
# The API asks for an organization before authentication (400 without it). A fixed all-zero id and no credentials
# make it answer 401: proof that it was reached and that it refuses without a session.
API_PROBE_HEADERS = {"X-Organization-ID": "00000000-0000-0000-0000-000000000000"}
WEBSOCKET_PATH = "/api/v1/telemetry/live"
RESTART_WAIT_S = 20.0

SHA256 = re.compile(r"^[0-9a-f]{64}$")
SOURCE = re.compile(r"^[0-9a-f]{40}$")
BUILD = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
REQUIRED_MEMBERS = (
    "frontend-artifact-sha256.txt",
    "frontend-runtime.tar.gz",
    "frontend-public-contract.txt",
    "frontend-runtime-contract.txt",
    "frontend-source-sha.txt",
    "frontend-build-id.txt",
)


class Refused(Exception):
    """Nothing was changed."""


def switch_content() -> str:
    return (
        "# ADR 0013 (#2339): managed by lan-gateway-upstream.py. Only the dashboard upstream changes.\n"
        "# Remove this file, daemon-reload and restart the gateway to return to the Docker dashboard.\n"
        "[Service]\n"
        f"Environment={DASHBOARD_KEY}={TARGET_UPSTREAM}\n"
    )


def stage1_matches(text: str) -> bool:
    return parse_environment(text) == STAGE1_ENV


# ----------------------------------------------------------------------------- host (real or fixture)
class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args, **_kwargs):  # noqa: ANN002, ANN003
        return None


class Host:
    """Real host operations. Tests replace this with an isolated fixture."""

    _opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())

    def systemctl(self, *args: str) -> tuple[int, str]:
        result = subprocess.run(["systemctl", *args], capture_output=True, text=True, timeout=60, check=False)
        return result.returncode, (result.stdout + result.stderr).strip()

    def get(self, url: str, headers: dict | None = None) -> tuple[int | None, bytes, dict]:
        request = urllib.request.Request(url, method="GET", headers={"Accept": "application/json", **(headers or {})})
        try:
            with self._opener.open(request, timeout=5) as response:  # noqa: S310 (fixed loopback/LAN URLs)
                return response.status, response.read(1024 * 1024), dict(response.headers)
        except urllib.error.HTTPError as error:
            return error.code, b"", dict(error.headers or {})
        except OSError:
            return None, b"", {}

    def websocket(self, base: str, path: str) -> int | None:
        """Status of a WebSocket opening handshake (101, or 401/403 when the API refuses without a session)."""
        parts = urlsplit(base)
        key = base64.b64encode(os.urandom(16)).decode()
        request = (
            f"GET {path} HTTP/1.1\r\nHost: {parts.netloc}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"
        ).encode()
        try:
            with socket.create_connection((parts.hostname, parts.port or 80), timeout=5) as conn:
                conn.sendall(request)
                head = conn.recv(256).decode("latin-1")
        except OSError:
            return None
        match = re.match(r"HTTP/1\.[01] (\d{3})", head)
        return int(match.group(1)) if match else None

    def sleep(self, seconds: float) -> None:
        time.sleep(seconds)


# ----------------------------------------------------------------------------- files and state
def parse_environment(text: str) -> dict[str, str]:
    env: dict[str, str] = {}
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("Environment="):
            key, _, value = line[len("Environment="):].partition("=")
            env[key] = value
    return env


def snapshot() -> dict[str, str]:
    """Name -> SHA-256 of every entry in the drop-in directory; a symlink or other non-file is drift."""
    rows: dict[str, str] = {}
    if not DROPIN_DIR.is_dir():
        raise Refused(f"DRIFT: {DROPIN_DIR} is missing")
    for entry in sorted(DROPIN_DIR.iterdir()):
        if entry.is_symlink() or not entry.is_file():
            raise Refused(f"DRIFT: {entry.name} is not a regular file")
        rows[entry.name] = hashlib.sha256(entry.read_bytes()).hexdigest()
    return rows


def classify(rows: dict[str, str]) -> str:
    """`docker` (Stage 1 only), `unified` (Stage 1 + the exact managed drop-in), anything else refused."""
    if STAGE1_NAME not in rows or not stage1_matches((DROPIN_DIR / STAGE1_NAME).read_text()):
        raise Refused(f"DRIFT: {STAGE1_NAME} is missing or differs from the expected Stage 1 upstreams")
    others = {name for name in rows if name not in (STAGE1_NAME, SWITCH_NAME)}
    for name in sorted(others):
        text = (DROPIN_DIR / name).read_text()
        # #2340 review: any other gateway variable (an API change not yet loaded) or an environment file would be
        # activated by the restart; only the Stage 1 file and the managed one may set the gateway environment
        if any(key.startswith("NEXOLAB_LAN_GATEWAY_") for key in parse_environment(text)) or \
                "EnvironmentFile=" in text:
            raise Refused(f"DRIFT: {name} also sets the gateway environment")
    if SWITCH_NAME not in rows:
        return "docker"
    if (DROPIN_DIR / SWITCH_NAME).read_text() != switch_content():
        raise Refused(f"DRIFT: {SWITCH_NAME} is not the managed content")
    return "unified"


def upstream_for(state: str) -> str:
    return TARGET_UPSTREAM if state == "unified" else PREVIOUS_UPSTREAM


def journal_path() -> Path:
    return STATE_DIR / JOURNAL_NAME


def temporary_for(path: Path) -> Path:
    return path.with_name(f".{path.name}.tmp")


def write_atomic(path: Path, text: str, mode: int) -> None:
    temporary = temporary_for(path)
    with open(temporary, "w", encoding="utf-8") as handle:
        handle.write(text)
        handle.flush()
        os.fsync(handle.fileno())
    os.chmod(temporary, mode)
    os.replace(temporary, path)
    directory = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def write_journal(data: dict) -> None:
    STATE_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    write_atomic(journal_path(), json.dumps(data, indent=2, sort_keys=True) + "\n", 0o600)


def read_journal() -> dict | None:
    try:
        return json.loads(journal_path().read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as error:
        raise Refused(f"the journal {journal_path()} is unreadable ({error}); restore by hand") from None


def keep_receipt(data: dict) -> Path:
    """A new receipt every time, never overwriting one (#2340 review: a switch and its rollback in one second)."""
    STATE_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S.%fZ")
    text = json.dumps(data, indent=2, sort_keys=True) + "\n"
    for attempt in range(1000):
        path = STATE_DIR / f"lan-gateway-switch-{stamp}-{data.get('phase', 'unknown')}-{attempt}.json"
        try:
            descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            continue
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        return path
    raise RuntimeError("no free receipt name")


# ----------------------------------------------------------------------------- evidence
def verify_artifact(sha256: str, source: str, build: str) -> dict:
    """The inbox ZIP: digest, every internal checksum, and the same-origin local-auth contract of source/build."""
    path = INBOX / f"{sha256}.zip"
    if path.is_symlink() or not path.is_file():
        raise Refused(f"ARTIFACT: {path.name} is not a regular file in the operator inbox")
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    if digest.hexdigest() != sha256:
        raise Refused("ARTIFACT: the ZIP digest differs from its name")
    with zipfile.ZipFile(path) as archive:
        names = set(archive.namelist())
        missing = [name for name in REQUIRED_MEMBERS if name not in names]
        if missing:
            raise Refused(f"ARTIFACT: missing {', '.join(missing)}")
        for line in archive.read("frontend-artifact-sha256.txt").decode().splitlines():
            if not line.strip():
                continue
            expected, name = line.split(None, 1)
            name = name.strip()
            if name not in names:
                raise Refused(f"ARTIFACT: the checksum list names a missing member {name}")
            member = hashlib.sha256()
            with archive.open(name) as handle:
                for block in iter(lambda: handle.read(1 << 20), b""):
                    member.update(block)
            if member.hexdigest() != expected:
                raise Refused(f"ARTIFACT: internal checksum mismatch for {name}")
        found_source = archive.read("frontend-source-sha.txt").decode().strip()
        found_build = archive.read("frontend-build-id.txt").decode().strip()
        public = parse_key_values(archive.read("frontend-public-contract.txt").decode())
        runtime = parse_key_values(archive.read("frontend-runtime-contract.txt").decode())
    if (found_source, found_build) != (source, build):
        raise Refused(f"ARTIFACT: built from {found_source[:12]}/{found_build}, expected {source[:12]}/{build}")
    if public.get("status") != "PASS" or public.get("build_id") != build:
        raise Refused("ARTIFACT: the public contract is not PASS for this build")
    contract = {key: runtime.get(key) for key in ("api_base_url", "websocket_url", "auth_provider",
                                                  "external_https_stage")}
    if contract != {"api_base_url": "same-origin", "websocket_url": "same-origin", "auth_provider": "local",
                    "external_https_stage": "false"}:
        raise Refused(f"CONTRACT: not the same-origin local-auth build: {contract}")
    return contract


def parse_key_values(text: str) -> dict[str, str]:
    return dict(line.split("=", 1) for line in text.splitlines() if "=" in line)


def identity(host: Host, base: str) -> tuple[str, str] | None:
    status, body, _ = host.get(base + "/api/runtime-identity")
    if status != 200:
        return None
    try:
        data = json.loads(body)
    except ValueError:
        return None
    source, build = data.get("source_commit"), data.get("build_id")
    return (source, build) if isinstance(source, str) and isinstance(build, str) else None


def effective_environment(host: Host) -> dict[str, str] | None:
    code, out = host.systemctl("show", UNIT, "-p", "Environment", "--value")
    if code != 0:
        return None
    return dict(item.partition("=")[::2] for item in out.split() if "=" in item)


def effective_dashboard(host: Host) -> str | None:
    environment = effective_environment(host)
    return environment.get(DASHBOARD_KEY) if environment is not None else None


def loaded_matches_files(host: Host, state: str) -> str | None:
    """None when the loaded unit uses exactly the Stage 1 values and the dashboard of `state`; else the difference."""
    environment = effective_environment(host) or {}
    expected = {**STAGE1_ENV, DASHBOARD_KEY: upstream_for(state)}
    differing = {key: environment.get(key) for key, value in expected.items() if environment.get(key) != value}
    return None if not differing else f"the loaded unit uses {differing}, the files say {expected}"


def unit_active(host: Host) -> bool:
    code, out = host.systemctl("show", UNIT, "-p", "ActiveState", "--value")
    return code == 0 and out.strip() == "active"


def gateway_probes(host: Host) -> dict:
    """Page, API refusal without a session, and the WebSocket handshake, all through the gateway."""
    health, _, _ = host.get(GATEWAY + HEALTH_PATH)
    page, _, headers = host.get(GATEWAY + "/")
    location = headers.get("Location") or headers.get("location") or ""
    api, _, _ = host.get(GATEWAY + API_PROBE_PATH, API_PROBE_HEADERS)
    socket_status = host.websocket(GATEWAY, WEBSOCKET_PATH)
    result = {"health": health, "page": page, "page_location": location, "api_without_session": api,
              "websocket": socket_status}
    problems = []
    if health != 200:
        problems.append(f"gateway health {health}")
    if page not in (200, 302, 303, 307, 308):
        problems.append(f"page {page}")
    if location and (urlsplit(location).scheme or location.startswith("//")):
        problems.append(f"page redirects off the origin to {location}")
    if api != 401:
        problems.append(f"API without a session answered {api} (must be 401)")
    if socket_status not in (101, 401, 403):
        problems.append(f"WebSocket handshake {socket_status}")
    result["problems"] = problems
    return result


def gather(host: Host, sha256: str | None, source: str | None, build: str | None) -> dict:
    """Every precondition, read only. Raises Refused on the first failed one."""
    if read_journal() is not None:
        raise Refused(f"INTERRUPTED: {journal_path()} exists; run `recover` first")
    rows = snapshot()
    state = classify(rows)
    if not unit_active(host):
        raise Refused(f"{UNIT} is not active")
    difference = loaded_matches_files(host, state)
    if difference:
        raise Refused(f"DRIFT: {difference}")
    fallback = identity(host, FALLBACK)
    if fallback is None:
        raise Refused("FALLBACK: the Docker dashboard does not answer; it is the return path")
    target = identity(host, TARGET)
    evidence: dict = {"state": state, "dropins": rows, "fallback_identity": list(fallback),
                      "target_identity": list(target) if target else None}
    if sha256 is not None:
        evidence["contract"] = verify_artifact(sha256, source, build)
        if target != (source, build):
            raise Refused(f"TARGET: :3105 serves {target}, expected {(source, build)}")
        build_file = RELEASES / f"{source}-https-{build}" / ".next" / "BUILD_ID"
        try:
            served_build = build_file.read_text().strip()
        except OSError:
            served_build = None
        if served_build != build:
            raise Refused(f"TARGET: the release tree has BUILD_ID {served_build}, expected {build}")
    gateway = identity(host, GATEWAY)
    expected_gateway = target if state == "unified" else fallback
    if expected_gateway is None or gateway != expected_gateway:
        raise Refused(f"GATEWAY: serves {gateway}, the {state} state implies {expected_gateway}")
    evidence["gateway_identity"] = list(gateway) if gateway else None
    probes = gateway_probes(host)
    evidence["probes"] = probes
    if probes["problems"]:
        raise Refused("PROBES: " + "; ".join(probes["problems"]))
    return evidence


# ----------------------------------------------------------------------------- transitions
def wait_for_gateway(host: Host) -> bool:
    deadline = time.monotonic() + RESTART_WAIT_S
    while time.monotonic() < deadline:
        status, _, _ = host.get(GATEWAY + HEALTH_PATH)
        if status == 200 and unit_active(host):
            return True
        host.sleep(0.5)
    return False


def reload_and_restart(host: Host) -> None:
    for args in (("daemon-reload",), ("restart", UNIT)):
        code, out = host.systemctl(*args)
        if code != 0:
            raise RuntimeError(f"systemctl {' '.join(args)} failed: {out[:200]}")
    if not wait_for_gateway(host):
        raise RuntimeError("the gateway did not come back healthy")


def restore_previous(host: Host, journal: dict) -> None:
    """Back to the exact drop-in set recorded before the switch, and the Docker identity through the gateway."""
    switch_file = DROPIN_DIR / SWITCH_NAME
    # the tool's own temporary file, left by a write interrupted before its rename (#2340 review); systemd ignores it,
    # and only this exact name is removed, so any other unexpected file still stops the restore as drift
    leftover = temporary_for(switch_file)
    if leftover.exists() and not leftover.is_symlink() and leftover.is_file():
        leftover.unlink()
    if switch_file.exists():
        if switch_file.read_text() != switch_content():
            raise RuntimeError(f"{SWITCH_NAME} changed during the transition; it is not removed")
        switch_file.unlink()
    if snapshot() != journal["previous_dropins"]:
        raise RuntimeError("the drop-in set differs from the one recorded before the switch")
    reload_and_restart(host)
    if effective_dashboard(host) != PREVIOUS_UPSTREAM:
        raise RuntimeError("the loaded unit does not use the previous dashboard upstream")
    if identity(host, GATEWAY) != tuple(journal["previous_identity"]):
        raise RuntimeError("the gateway does not serve the previous identity")
    problems = gateway_probes(host)["problems"]
    if problems:
        raise RuntimeError("after restore: " + "; ".join(problems))


def manual_steps() -> str:
    return (
        "Manual restore (owner):\n"
        f"  sudo rm -f {DROPIN_DIR / SWITCH_NAME} {temporary_for(DROPIN_DIR / SWITCH_NAME)}\n"
        f"  sudo systemctl daemon-reload && sudo systemctl restart {UNIT}\n"
        f"  curl -s {GATEWAY}/api/runtime-identity   # must equal {FALLBACK}/api/runtime-identity\n"
        f"  then remove {journal_path()} once the identity matches"
    )


def do_switch(host: Host, args: argparse.Namespace) -> int:
    evidence = gather(host, args.artifact_sha256, args.expect_source, args.expect_build)
    if evidence["state"] != "docker":
        raise Refused("ALREADY: the gateway already uses the loopback runtime")
    target_file = DROPIN_DIR / SWITCH_NAME
    if not args.execute:
        print(json.dumps(evidence, indent=2, sort_keys=True))
        print(f"DRY_RUN: would write {target_file}:\n{switch_content()}No change was made.")
        return 0
    journal = {"phase": "switching", "started_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
               "previous_dropins": evidence["dropins"], "previous_identity": evidence["fallback_identity"],
               "target_identity": evidence["target_identity"], "artifact_sha256": args.artifact_sha256}
    try:
        write_journal(journal)
    except OSError as error:
        raise Refused(f"cannot write the journal ({error}); run as root") from None
    try:
        write_atomic(target_file, switch_content(), 0o644)
        reload_and_restart(host)
        if effective_dashboard(host) != TARGET_UPSTREAM:
            raise RuntimeError("the loaded unit does not use the loopback upstream")
        if identity(host, GATEWAY) != tuple(journal["target_identity"]):
            raise RuntimeError("the gateway does not serve the target identity")
        if identity(host, TARGET) != tuple(journal["target_identity"]):
            raise RuntimeError("the target identity changed during the switch")
        if identity(host, FALLBACK) is None:
            raise RuntimeError("the Docker dashboard stopped answering; the return path must stay")
        probes = gateway_probes(host)
        if probes["problems"]:
            raise RuntimeError("; ".join(probes["problems"]))
    except Exception as error:  # noqa: BLE001 - every failure after the first write is restored
        print(f"SWITCH_FAILED {error}", flush=True)
        try:
            restore_previous(host, journal)
        except Exception as restore_error:  # noqa: BLE001
            print(f"HARD_BLOCKER_ROLLBACK_UNVERIFIED {restore_error}\n{manual_steps()}", flush=True)
            return 4
        keep_receipt({**journal, "phase": "rolled_back", "error": str(error)})
        journal_path().unlink()
        print("ROLLED_BACK_VERIFIED the previous drop-in set and the Docker identity are back", flush=True)
        return 3
    receipt = keep_receipt({**journal, "phase": "switched", "probes": probes,
                            "finished_at": datetime.now(timezone.utc).isoformat(timespec="seconds")})
    journal_path().unlink()
    print(f"SWITCHED_VERIFIED gateway -> {TARGET_UPSTREAM} {journal['target_identity']} receipt {receipt}")
    return 0


def rollback_preconditions(host: Host) -> dict:
    """The way back must work exactly when the loopback runtime or the gateway is unhealthy (#2340 review): it needs
    only the managed drop-in state and a Docker dashboard that answers; the result is verified after the restore."""
    if read_journal() is not None:
        raise Refused(f"INTERRUPTED: {journal_path()} exists; run `recover` first")
    rows = snapshot()
    if classify(rows) != "unified":
        raise Refused("NOTHING_TO_ROLL_BACK: the gateway already uses the Docker dashboard")
    fallback = identity(host, FALLBACK)
    if fallback is None:
        raise Refused("FALLBACK: the Docker dashboard does not answer; start it before rolling back")
    return {"state": "unified", "dropins": rows, "fallback_identity": list(fallback),
            "gateway_identity": identity(host, GATEWAY), "unit_active": unit_active(host)}


def do_rollback(host: Host, args: argparse.Namespace) -> int:
    evidence = rollback_preconditions(host)
    if not args.execute:
        print(json.dumps(evidence, indent=2, sort_keys=True))
        print(f"DRY_RUN: would remove {DROPIN_DIR / SWITCH_NAME}. No change was made.")
        return 0
    previous = {name: digest for name, digest in evidence["dropins"].items() if name != SWITCH_NAME}
    journal = {"phase": "switching", "started_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
               "previous_dropins": previous, "previous_identity": evidence["fallback_identity"],
               "rollback": True}
    try:
        write_journal(journal)
    except OSError as error:
        raise Refused(f"cannot write the journal ({error}); run as root") from None
    try:
        restore_previous(host, journal)
    except Exception as error:  # noqa: BLE001
        print(f"HARD_BLOCKER_ROLLBACK_UNVERIFIED {error}\n{manual_steps()}", flush=True)
        return 4
    keep_receipt({**journal, "phase": "rolled_back"})
    journal_path().unlink()
    print("ROLLED_BACK_VERIFIED the gateway serves the Docker dashboard again")
    return 0


def do_recover(host: Host, args: argparse.Namespace) -> int:
    journal = read_journal()
    if journal is None:
        print("NOTHING_TO_RECOVER no interrupted transition")
        return 0
    if journal.get("phase") != "switching":
        raise Refused(f"the journal phase is {journal.get('phase')!r}; inspect it by hand")
    if not args.execute:
        print(json.dumps(journal, indent=2, sort_keys=True))
        print("DRY_RUN: recover would restore the drop-in set recorded in the journal. No change was made.")
        return 0
    try:
        restore_previous(host, journal)
    except Exception as error:  # noqa: BLE001
        print(f"HARD_BLOCKER_ROLLBACK_UNVERIFIED {error}\n{manual_steps()}", flush=True)
        return 4
    keep_receipt({**journal, "phase": "recovered"})
    journal_path().unlink()
    print("RECOVERED_TO_PREVIOUS the interrupted transition was undone and verified")
    return 0


def main(argv: list[str] | None = None, host: Host | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=("check", "switch", "rollback", "recover"))
    parser.add_argument("--artifact-sha256")
    parser.add_argument("--expect-source")
    parser.add_argument("--expect-build")
    parser.add_argument("--execute", action="store_true", help="make the change (default: dry run)")
    args = parser.parse_args(argv)
    host = host or Host()
    try:
        if args.command in ("check", "switch"):
            if not (args.artifact_sha256 and SHA256.fullmatch(args.artifact_sha256)
                    and args.expect_source and SOURCE.fullmatch(args.expect_source)
                    and args.expect_build and BUILD.fullmatch(args.expect_build)):
                raise Refused("--artifact-sha256, --expect-source and --expect-build are required and exact")
        if args.command == "check":
            evidence = gather(host, args.artifact_sha256, args.expect_source, args.expect_build)
            print(json.dumps(evidence, indent=2, sort_keys=True))
            print(f"CHECK_PASS state={evidence['state']} (no change)")
            return 0
        if args.command == "switch":
            return do_switch(host, args)
        if args.command == "rollback":
            return do_rollback(host, args)
        return do_recover(host, args)
    except Refused as refusal:
        print(f"REFUSED {refusal} (no change)")
        return 2


if __name__ == "__main__":
    sys.exit(main())
