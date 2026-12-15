#!/usr/bin/env python3
"""#2481. As nexolab, prepare the reviewed UI, execute only after the 0039 door API, or roll back.

Requires the existing operating-system authorization to run as nexolab-dev and the
broker's frontend grant. No root client, password prompt, grant changes or direct switch.
"""
from __future__ import annotations

import argparse
import hashlib
import http.client
import ipaddress
import json
import os
import pwd
import re
import shutil
import socket
import subprocess
from pathlib import Path

STAGE = Path("/home/nexolab/commander-workspaces/nexolab-platform/doors-2471-d2f8a457")
CLIENT = "/home/nexolab-dev/nexolab-platform/docs/operations/operator-broker/nexolab-operator.py"
CLIENT_SHA = "4dc99d216b6c282fbbfa58b48cf3987c5fb2e1210b6ba2218ae8588f5c199759"
TOOL = Path("/usr/local/lib/nexolab-operator/nexolab-https-frontend-release.py")
TOOL_SHA = "3c507d9ea51f025818998a090f1983a6f07e5127a38330bed379ca002c41e856"
SUDO = ["/usr/bin/sudo", "-n", "-u", "nexolab-dev", "--"]
OP = "deploy.https-frontend"
OLD = ("052e4b498cb82937cd02be48e9070bd4e621ddbb", "tPrfbFJF51dWu7K69_eRA")
NEW = ("f28456d8a1de909bc1d857d9a4df216c0b757858", "SG9lEGodrgerwVgLkp0rl")
ZIP = "841ebb25bc31aeecd7824e45f0792deb5d88a9500e36eb5bed8c5115104d2a32"
PREVIOUS = "2182893eade810cecd74c219d313d5f1791f6fdbd75dd6174c4bff1e02346d3b"
MARKER = {"prepare": "PREPARE_PASS", "execute": "GREEN", "rollback": "ROLLED_BACK_VERIFIED"}


class Stop(Exception):
    pass


def require(condition, reason):
    if not condition:
        raise Stop(reason)


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


# Run only as the inbox owner. Receive a file descriptor from the operator, not
# a caller-chosen path. Publish atomically and never replace an inbox entry.
RECEIVE = """
import hashlib, os, shutil, sys, tempfile
from pathlib import Path
os.chdir('/home/nexolab-dev/operator-inbox')
expected = sys.argv[1]
target = Path(expected + '.zip')
if not target.exists():
    with tempfile.NamedTemporaryFile(dir='.') as new:
        shutil.copyfileobj(sys.stdin.buffer, new, 1024*1024)
        new.flush()
        os.fsync(new.fileno())
        new.seek(0)
        if hashlib.file_digest(new, 'sha256').hexdigest() != expected:
            sys.exit(2)
        os.fchmod(new.fileno(), 0o444)
        os.link(new.name, target)
if target.is_symlink() or not target.is_file() or target.stat().st_mode & 0o222:
    sys.exit(3)
with target.open('rb') as f:
    sys.exit(0 if hashlib.file_digest(f, 'sha256').hexdigest() == expected else 4)
"""


def stage():
    require(shutil.disk_usage("/").free >= 22 * 1024**3, "INSUFFICIENT_SPACE")
    require(digest(STAGE / "previous-ui.zip") == PREVIOUS, "ROLLBACK_ZIP_MISMATCH")
    artifact = STAGE / "doors-ui-rc4.zip"
    require(digest(artifact) == ZIP, "RELEASE_ZIP_MISMATCH")
    with artifact.open("rb") as stream:
        result = subprocess.run(SUDO + ["/usr/bin/python3", "-I", "-B", "-c", RECEIVE, ZIP],
                                cwd="/", stdin=stream, capture_output=True, timeout=240)
    require(result.returncode == 0, "INBOX_STAGING_FAILED")


def broker(phase):
    args = [f"phase={phase}"]
    if phase != "rollback":
        args.extend([f"artifact_sha256={ZIP}", f"expect_source={NEW[0]}", f"expect_build={NEW[1]}"])
    if phase != "prepare":
        source, build = NEW if phase == "rollback" else OLD
        args.extend([f"expect_current_source={source}", f"expect_current_build={build}"])
    command = SUDO + ["/usr/bin/python3", "-I", "-B", CLIENT, OP, *args, "--json"]
    run = subprocess.run(command, cwd="/", capture_output=True, timeout=2050)
    require(run.stdout, "BROKER_UNREACHABLE")
    reply = json.loads(run.stdout)
    receipt = reply.get("receipt", {})
    require(reply.get("op") == OP and isinstance(receipt.get("seq"), int), "BROKER_RECEIPT_MISSING")
    print(f"BROKER_RECEIPT phase={phase} seq={receipt['seq']}", flush=True)
    result = reply.get("result", {})
    require(run.returncode == 0 and reply.get("ok") is True, "BROKER_REQUEST_REJECTED")
    require(result.get("phase") == phase and result.get("ok") is True
            and result.get("exit") == 0 and result.get("timed_out") is False
            and any(m.startswith(f"HTTPS_FRONTEND_{MARKER[phase]} ") for m in result.get("markers", ())),
            "BROKER_PHASE_FAILED")


def get(port, path, status=200, host="127.0.0.1"):
    # Local only. No cookie jar, redirects, user account or proxy.
    conn = http.client.HTTPConnection(host, port, timeout=15)
    try:
        headers = {"X-Organization-ID": "00000000-0000-0000-0000-000000000001"} if status == 401 else {}
        conn.request("GET", path, headers=headers)
        response = conn.getresponse()
        require(response.status == status, "UNEXPECTED_HTTP_STATUS")
        require(response.getheader("Set-Cookie") is None, "UNEXPECTED_COOKIE")
        return response.read(262144)
    finally:
        conn.close()


def identity(expected):
    state = json.loads(get(3105, "/api/runtime-identity"))
    require((state.get("source_commit"), state.get("build_id")) == expected, "LIVE_UI_CHANGED")


def api(revision, image_id):
    require(re.fullmatch("[0-9a-f]{40}", revision) and re.fullmatch("sha256:[0-9a-f]{64}", image_id),
            "CANDIDATE_REQUIRED")
    template = ('{{.Image}} {{.Config.Image}} {{index .Config.Labels "org.opencontainers.image.revision"}} '
                '{{.State.Health.Status}} {{json (index .NetworkSettings.Ports "8082/tcp")}}')
    data = subprocess.check_output(["/usr/bin/docker", "--host", "unix:///var/run/docker.sock",
                                    "inspect", "--format", template, "nexolab-central-telemetry-service-1"],
                                   timeout=15, text=True, stderr=subprocess.DEVNULL)
    tag = f"nexolab/telemetry-service:doors-0039-{revision[:12]}-arm64"
    fields = data.split(maxsplit=4)
    require(fields[:4] == [image_id, tag, revision, "healthy"], "DOORS_API_NOT_LIVE")
    binding, = json.loads(fields[4])
    host = ipaddress.IPv4Address(binding["HostIp"])
    require(binding["HostPort"] == "8082" and host.is_private and not host.is_unspecified, "UNSAFE_BINDING")
    # The API publishes on the Pi's particular LAN address. Verify it is local.
    with socket.socket() as probe:
        probe.bind((str(host), 0))
    require(json.loads(get(8082, "/health/ready", host=str(host))).get("status") == "ready", "API_NOT_READY")
    get(8082, "/api/v1/sessions/00000000-0000-0000-0000-000000000000/door-program", 401, str(host))


def release(phase, revision="", image_id=""):
    require(socket.gethostname().split(".")[0] == "nexolab-edge-01"
            and pwd.getpwuid(os.geteuid()).pw_name == "nexolab", "WRONG_SITE_OR_ACCOUNT")
    require(digest(TOOL) == TOOL_SHA, "HTTPS_TOOL_DRIFT")
    check = subprocess.run(SUDO + ["/usr/bin/sha256sum", CLIENT], cwd="/", capture_output=True, timeout=30)
    require(check.returncode == 0 and check.stdout.startswith(CLIENT_SHA.encode() + b"  "),
            "CLIENT_CHECK_FAILED_OR_AUTH_REQUIRED")
    if phase == "rollback":
        identity(NEW)
        broker("rollback")
        identity(OLD)
    else:
        identity(OLD)
        if phase == "prepare":
            stage()
            broker("prepare")
            identity(OLD)
        else:
            api(revision, image_id)
            broker("execute")  # Includes its own automatic verified rollback.
            try:
                identity(NEW)
                get(3105, "/doors")
                api(revision, image_id)
            except Exception:
                # Postcheck failure. The broker refuses if a different UI took over.
                broker("rollback")
                identity(OLD)
                raise Stop("POSTCHECK_FAILED_UI_ROLLED_BACK") from None
    print(f"DOORS_UI_{phase.upper()}_OK")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", choices=tuple(MARKER))
    parser.add_argument("--candidate-revision", default="")
    parser.add_argument("--candidate-image-id", default="")
    args = parser.parse_args()
    try:
        release(args.phase, args.candidate_revision, args.candidate_image_id)
    except Exception as exc:
        reason = str(exc) if isinstance(exc, Stop) else type(exc).__name__
        raise SystemExit(f"DOORS_UI_STOP {reason}") from None


if __name__ == "__main__":
    main()
