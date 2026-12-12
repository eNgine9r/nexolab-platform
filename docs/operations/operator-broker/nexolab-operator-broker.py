#!/usr/bin/env python3
"""NEXOLAB Operator Broker (#1758): bounded local privileged operations for the dev account.

Owner-installed, root-owned and socket-activated (nexolab-operator-broker.socket). The
isolated development account (uid 1001) sends one JSON request per connection over
/run/nexolab-operator/broker.sock; the kernel peer credentials (SO_PEERCRED) decide who
is calling. Every operation is a fixed ID with a typed argument schema and a fixed argv
(no shell, no paths, no free-form arguments). Output is bounded and redacted. Every
request, accepted or rejected, is appended to a hash-chained audit log and answered
with its receipt.

Operation classes:
  read      diagnostics only; run concurrently (bounded).
  recover   idempotent, explicitly permitted recovery of an installed NEXOLAB unit,
            with a precondition (the unit must already be down); one mutation at a time.
  approved  needs a single-use, root-owned owner approval for the exact op and args
            (created with `sudo ... approve`). The dev account cannot create one.
            v1.8 (#1881): an op listed in a FIXED grant profile may instead run under a
            root-owned standing grant (`sudo ... grant --profile P`), bounded by expiry, a
            rate limit on production switches and the profile's argument constraints.
            Backend, network, Wi-Fi, image removal and DR ops are never grantable.

There is no generic exec, no Docker API proxy, no secret output and no Modbus access.
The broker refuses to start when its own file, handlers or approval directory could be
modified by anyone other than root (the agent cannot change privileged code).

Usage:
  nexolab-operator-broker.py serve                   (systemd; socket on fd 3)
  nexolab-operator-broker.py approve --op OP [--arg k=v ...] [--ttl-minutes N] [--reason TEXT]
  nexolab-operator-broker.py grant --profile P [--ttl-days N] [--max-switches-per-day K] [--reason TEXT]
  nexolab-operator-broker.py revoke --profile P
  nexolab-operator-broker.py verify-audit [PATH]
"""
from __future__ import annotations

import argparse
import collections
import fcntl
import hashlib
import json
import os
import re
import secrets
import signal
import socket
import socketserver
import stat
import struct
import subprocess
import sys
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

VERSION = "1.20.0"
PROTOCOL = 1
MAX_REQUEST_BYTES = 4096
MAX_OUTPUT_BYTES = 256 * 1024
MAX_CONCURRENT = 4
CLOCK_SKEW_SECONDS = 120
REPLAY_MEMORY = 10_000
ALLOWED_UIDS_ENV = "NEXOLAB_OPERATOR_ALLOWED_UIDS"

INSTALL_DIR = Path("/usr/local/lib/nexolab-operator")
AUDIT_LOG = Path("/var/log/nexolab-operator/audit.jsonl")
REPORT_DIR = Path("/var/lib/nexolab-operator/reports")
APPROVAL_DIR = Path("/etc/nexolab-operator/approvals")
GRANT_DIR = Path("/etc/nexolab-operator/grants")
LOCK_FILE = Path("/run/nexolab-operator/mutation.lock")
SAFE_PATH = "/usr/sbin:/usr/bin:/sbin:/bin"

# NEXOLAB and platform units whose state and filtered logs may be read. The GitLab sync
# unit is deliberately absent (its token must never be near this tool).
READABLE_UNITS = (
    "nexolab-lan-gateway.service",
    "nexolab-network-endpoint-repair.service",
    "nexolab-network-endpoint-repair.timer",
    "nexolab-compat-address.service",
    "nexolab-dev-session.service",
    "nexolab-dev-session.timer",
    "nexolab-dr-backup.service",
    "nexolab-dr-backup.timer",
    "nexolab-operator-broker.service",
    "nexolab-operator-broker.socket",
    "docker.service",
    "containerd.service",
    "NetworkManager.service",
    "wpa_supplicant.service",
    "tailscaled.service",
    "systemd-timesyncd.service",
    "systemd-journald.service",
    "ssh.service",
    # Legacy HTTPS pair (#1758 v1.1): readable so its restart loop can be diagnosed.
    "nexolab-external-frontend.service",
    "nexolab-external-nginx.service",
)
# Units the broker may (re)start, and only when they are already down. Never Docker,
# networking, Tailscale or anything holding data.
RECOVERABLE_UNITS = {
    "nexolab-lan-gateway.service": "restart-if-down",
    "nexolab-network-endpoint-repair.service": "start-oneshot",
}
KERNEL_FILTERS = {
    "power": r"under-?voltage|voltage|throttl|brownout|pmic|power",
    "thermal": r"thermal|temperature|overheat",
    "wifi": r"brcmf|wlan|ieee80211|cfg80211|country",
    "storage": r"nvme|sda|ata[0-9]|ext4|i/o error|blk_update|usb [0-9]",
    "crash": r"panic|oops|watchdog|oom|killed process|segfault|call trace|hung_task",
}
SYSTEM_FILTERS = {
    "reboot": r"reboot|shutdown|power|watchdog|panic|reached target|startup finished|systemd-shutdown",
    "network": r"NetworkManager|wpa_supplicant|dhcp|link (is )?(up|down)|carrier",
    "docker": r"dockerd|containerd|container .*(died|restart|oom)",
}
WIFI_PROFILE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _.:-]{0,63}$")
CONTAINER_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$")
REQUEST_ID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
APPROVAL_ID = re.compile(r"^[0-9a-f]{32}$")
OP_NAME = re.compile(r"^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){1,2}$")


class Rejected(Exception):
    """A request the broker refuses; the code is returned to the caller and audited."""

    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(code)
        self.code = code
        self.detail = detail[:300]


# ----------------------------------------------------------------------------- validation


@dataclass(frozen=True)
class Enum:
    values: tuple[str, ...]
    default: str | None = None

    def __call__(self, value: Any) -> str:
        if type(value) is not str or value not in self.values:
            raise Rejected("invalid_argument", f"expected one of {list(self.values)}")
        return value

    def describe(self) -> dict:
        return {"type": "enum", "values": list(self.values), "default": self.default}


@dataclass(frozen=True)
class Int:
    low: int
    high: int
    default: int | None = None

    def __call__(self, value: Any) -> int:
        if type(value) is not int or not self.low <= value <= self.high:  # bool is rejected
            raise Rejected("invalid_argument", f"expected integer {self.low}..{self.high}")
        return value

    def describe(self) -> dict:
        return {"type": "int", "min": self.low, "max": self.high, "default": self.default}


@dataclass(frozen=True)
class Name:
    pattern: re.Pattern
    default: str | None = None

    def __call__(self, value: Any) -> str:
        if type(value) is not str or not self.pattern.fullmatch(value):
            raise Rejected("invalid_argument", "name does not match the allowed pattern")
        return value

    def describe(self) -> dict:
        return {"type": "name", "pattern": self.pattern.pattern, "default": self.default}


def validate_args(schema: dict[str, Any], raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise Rejected("invalid_request", "args must be an object")
    extra = sorted(set(raw) - set(schema))
    if extra:
        raise Rejected("unexpected_argument", ",".join(extra)[:100])
    clean: dict[str, Any] = {}
    for key, validator in schema.items():
        if key in raw:
            clean[key] = validator(raw[key])
        elif validator.default is not None:
            clean[key] = validator.default
        else:
            raise Rejected("missing_argument", key)
    return clean


# ----------------------------------------------------------------------------- redaction

REDACTIONS = (
    (re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?(-----END [A-Z0-9 ]*PRIVATE KEY-----|\Z)", re.S),
     "[REDACTED PRIVATE KEY]"),
    (re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}"), "[REDACTED JWT]"),
    (re.compile(r"\btskey-[A-Za-z0-9_-]+"), "[REDACTED TAILSCALE KEY]"),
    (re.compile(r"\b(glpat|ghp|gho|ghs|github_pat)[-_][A-Za-z0-9_-]{10,}"), "[REDACTED TOKEN]"),
    (re.compile(r"(?i)\b([a-z][a-z0-9+.-]*://)[^\s/@:]+:[^\s/@]+@"), r"\1[REDACTED]@"),
    (re.compile(r"(?i)\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}"), r"\1 [REDACTED]"),
    (re.compile(r"(?i)((?:[a-z0-9_.-]*)(?:password|passwd|passphrase|psk|secret|token|api[_-]?key|access[_-]?key"
                r"|private[_-]?key|credential|cookie|authorization|wep-key\d?)[a-z0-9_.-]*)(?<!flags)"
                r"([ \t]*[:=][ \t]*|[ \t]+)(?!\[REDACTED)(\"[^\"\n]*\"|'[^'\n]*'|[^\s]+)"),
     r"\1\2[REDACTED]"),
)
CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")


def redact_tree(value: Any) -> tuple[Any, int]:
    """Redact every string inside a JSON-compatible result without breaking its structure."""
    if isinstance(value, str):
        return redact(value)
    if isinstance(value, list):
        items = [redact_tree(v) for v in value]
        return [v for v, _ in items], sum(n for _, n in items)
    if isinstance(value, dict):
        items = {k: redact_tree(v) for k, v in value.items()}
        return {k: v for k, (v, _) in items.items()}, sum(n for _, n in items.values())
    return value, 0


def redact(text: str) -> tuple[str, int]:
    count = 0
    for pattern, replacement in REDACTIONS:
        text, n = pattern.subn(replacement, text)
        count += n
    return CONTROL.sub("?", text), count


# ----------------------------------------------------------------------------- trust checks


def assert_trusted(path: Path, trusted_uid: int, *, directory: bool | None = None) -> None:
    """Refuse a file or directory (and its parents) that anyone but the trusted owner could change."""
    try:
        st = path.lstat()
    except FileNotFoundError:
        raise Rejected("untrusted_handler", f"missing {path}") from None
    if stat.S_ISLNK(st.st_mode):
        raise Rejected("untrusted_handler", f"symlink {path}")
    if directory is True and not stat.S_ISDIR(st.st_mode):
        raise Rejected("untrusted_handler", f"not a directory {path}")
    if directory is False and not stat.S_ISREG(st.st_mode):
        raise Rejected("untrusted_handler", f"not a regular file {path}")
    if st.st_uid != trusted_uid or st.st_mode & 0o022:
        raise Rejected("untrusted_handler", f"owner/mode of {path}")
    for parent in path.parents:
        pst = parent.lstat()
        sticky_root = pst.st_uid == 0 and pst.st_mode & stat.S_ISVTX
        if stat.S_ISLNK(pst.st_mode):
            raise Rejected("untrusted_handler", f"symlinked parent {parent}")
        if pst.st_uid not in (0, trusted_uid) or (pst.st_mode & 0o022 and not sticky_root):
            raise Rejected("untrusted_handler", f"writable parent {parent}")


# ----------------------------------------------------------------------------- execution


@dataclass
class RunResult:
    exit: int | None
    output: str
    truncated: bool
    timed_out: bool


def run(argv: list[str], timeout: float, *, max_bytes: int = MAX_OUTPUT_BYTES, stdin: bytes | None = None,
        keep: str = "head") -> RunResult:
    """Run a fixed argv without a shell, a clean environment, a timeout and an output cap.

    keep="tail" retains the LAST max_bytes (logs: the newest lines matter)."""
    if not argv or not isinstance(argv, list) or not all(isinstance(a, str) for a in argv):
        raise Rejected("internal_error", "argv must be a list of strings")
    env = {"PATH": SAFE_PATH, "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8", "SYSTEMD_PAGER": "", "SYSTEMD_COLORS": "0",
           "NO_COLOR": "1", "TERM": "dumb"}
    try:
        proc = subprocess.Popen(argv, stdin=subprocess.PIPE if stdin is not None else subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, cwd="/",
                                start_new_session=True, close_fds=True)
    except FileNotFoundError:
        return RunResult(127, f"{argv[0]}: not installed\n", False, False)
    chunks: list[bytes] = []
    size = 0
    truncated = False

    def reader() -> None:
        nonlocal size, truncated
        assert proc.stdout is not None
        while True:
            block = proc.stdout.read(65536)
            if not block:
                return
            if keep == "tail":
                chunks.append(block)
                size += len(block)
                while size - len(chunks[0]) >= max_bytes:
                    size -= len(chunks.pop(0))
                    truncated = True
                continue
            if size < max_bytes:
                chunks.append(block[: max_bytes - size])
            size += len(block)
            if size > max_bytes:
                truncated = True

    thread = threading.Thread(target=reader, daemon=True)
    thread.start()
    if stdin is not None:
        assert proc.stdin is not None
        proc.stdin.write(stdin)
        proc.stdin.close()
    timed_out = False
    try:
        proc.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        timed_out = True
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        proc.wait()
    thread.join(timeout=5)
    data = b"".join(chunks)
    if keep == "tail" and len(data) > max_bytes:
        data = data[-max_bytes:]
        truncated = True
    return RunResult(None if timed_out else proc.returncode, data.decode("utf-8", "replace"), truncated, timed_out)


# ----------------------------------------------------------------------------- operations


@dataclass(frozen=True)
class Operation:
    name: str
    kind: str  # read | recover | approved
    summary: str
    handler: Callable[["Broker", dict], dict]
    schema: dict[str, Any] = field(default_factory=dict)
    timeout: float = 30.0
    heavy: bool = False

    def describe(self) -> dict:
        return {"op": self.name, "kind": self.kind, "summary": self.summary, "timeout_s": self.timeout,
                "args": {k: v.describe() for k, v in self.schema.items()}}


def steps(broker: "Broker", commands: list[tuple[str, list[str]]], timeout: float) -> dict:
    """Run named fixed commands; the whole op shares one deadline."""
    deadline = time.monotonic() + timeout
    sections = []
    for title, argv in commands:
        left = deadline - time.monotonic()
        if left <= 0:
            sections.append({"step": title, "exit": None, "timed_out": True, "output": ""})
            break
        result = broker.runner(argv, left)
        sections.append({"step": title, "exit": result.exit, "timed_out": result.timed_out,
                         "truncated": result.truncated, "output": result.output})
    return {"steps": sections}


def filtered(broker: "Broker", argv: list[str], pattern: str, lines: int, timeout: float) -> dict:
    result = broker.runner(argv, timeout, keep="tail")  # newest matching lines, never the boot preamble
    expr = re.compile(pattern, re.I)
    kept = [line for line in result.output.splitlines() if expr.search(line)]
    return {"steps": [{"step": " ".join(argv[:2]), "exit": result.exit, "timed_out": result.timed_out,
                       "truncated": result.truncated, "matched": len(kept),
                       "output": "\n".join(kept[-lines:])}]}


def op_list(broker: "Broker", _args: dict) -> dict:
    return {"version": VERSION, "protocol": PROTOCOL, "operations": [o.describe() for o in broker.ops.values()]}


def op_system_summary(broker: "Broker", _args: dict) -> dict:
    return steps(broker, [
        ("uptime", ["uptime"]),
        ("boot", ["who", "-b"]),
        ("memory", ["free", "-m"]),
        ("disk", ["df", "-h", "-x", "tmpfs", "-x", "devtmpfs", "-x", "overlay"]),
        ("temperature", ["cat", "/sys/class/thermal/thermal_zone0/temp"]),
        ("throttled", ["vcgencmd", "get_throttled"]),
        ("failed-units", ["systemctl", "--failed", "--no-legend", "--plain"]),
        ("time", ["timedatectl", "show", "-p", "NTPSynchronized", "-p", "TimeUSec", "-p", "Timezone"]),
    ], 30)


def op_system_power(broker: "Broker", _args: dict) -> dict:
    return steps(broker, [
        ("throttled", ["vcgencmd", "get_throttled"]),
        ("temperature", ["vcgencmd", "measure_temp"]),
        ("core-volts", ["vcgencmd", "measure_volts", "core"]),
        ("arm-clock", ["vcgencmd", "measure_clock", "arm"]),
        ("pmic", ["vcgencmd", "pmic_read_adc", "EXT5V_V"]),
        ("usb-current", ["vcgencmd", "get_config", "usb_max_current_enable"]),
    ], 30)


def op_system_boots(broker: "Broker", _args: dict) -> dict:
    return steps(broker, [
        ("boots", ["journalctl", "--list-boots", "--no-pager", "-q"]),
        ("previous-boot-tail", ["journalctl", "-b", "-1", "-n", "60", "--no-pager", "-o", "short-iso", "-q"]),
    ], 30)


DT_POWER = Path("/proc/device-tree/chosen/power")
DT_POWER_FIELDS = ("power_reset", "rpi_power_supply", "max_current", "usb_over_current_detected", "sd_overcurrent",
                   "usb_max_current_enable")


def op_system_reset_reason(broker: "Broker", _args: dict) -> dict:
    """Why the last boot happened: SoC reset status, PMIC/supply data from the firmware device tree."""
    result = steps(broker, [
        ("rsts", ["vcgencmd", "get_rsts"]),
        ("bootloader", ["vcgencmd", "bootloader_version"]),
        ("watchdog", ["systemctl", "show", "-p", "RuntimeWatchdogUSec,RebootWatchdogUSec", "--no-pager"]),
        ("boots", ["journalctl", "--list-boots", "--no-pager", "-q"]),
    ], 30)
    values = []
    for name in DT_POWER_FIELDS:
        try:
            values.append(f"{name}=0x{(DT_POWER / name).read_bytes().hex()}")
        except OSError as exc:
            values.append(f"{name}=unavailable ({type(exc).__name__})")
    result["steps"].append({"step": "device-tree-power", "exit": 0, "timed_out": False, "output": "\n".join(values)})
    return result


def op_logs_boot_end(broker: "Broker", args: dict) -> dict:
    """The last lines a previous boot wrote: a clean shutdown sequence versus an abrupt stop."""
    return steps(broker, [(f"boot {args['boot']} end", [
        "journalctl", "-b", args["boot"], "-n", str(args["lines"]), "--no-pager", "-o", "short-iso", "-q"])], 30)


def op_logs_unit(broker: "Broker", args: dict) -> dict:
    return steps(broker, [(args["unit"], [
        "journalctl", "-u", args["unit"], "-b", args["boot"], "-n", str(args["lines"]), "-p", args["priority"],
        "--no-pager", "-o", "short-iso", "-q"])], 30)


def op_logs_kernel(broker: "Broker", args: dict) -> dict:
    return filtered(broker, ["journalctl", "-k", "-b", args["boot"], "--no-pager", "-o", "short-iso", "-q"],
                    KERNEL_FILTERS[args["filter"]], args["lines"], 30)


def op_logs_system(broker: "Broker", args: dict) -> dict:
    return filtered(broker, ["journalctl", "-b", args["boot"], "-n", "50000", "--no-pager", "-o", "short-iso", "-q"],
                    SYSTEM_FILTERS[args["filter"]], args["lines"], 45)


def op_service_status(broker: "Broker", args: dict) -> dict:
    return steps(broker, [(args["unit"], [
        "systemctl", "show", args["unit"], "--no-pager", "-p",
        "LoadState,ActiveState,SubState,UnitFileState,Result,NRestarts,ExecMainStatus,ExecMainStartTimestamp,"
        "ActiveEnterTimestamp,InactiveEnterTimestamp,MemoryCurrent,TasksCurrent,FragmentPath,DropInPaths"])], 15)


def op_service_list(broker: "Broker", _args: dict) -> dict:
    return steps(broker, [("nexolab-units", [
        "systemctl", "list-units", "--all", "--no-legend", "--plain", "--no-pager", "nexolab-*", "docker.service",
        "tailscaled.service", "NetworkManager.service", "wpa_supplicant.service"]),
        ("timers", ["systemctl", "list-timers", "--all", "--no-legend", "--no-pager", "nexolab-*"])], 15)


DOCKER_PS_FORMAT = "{{.Names}}\t{{.Image}}\t{{.State}}\t{{.Status}}\t{{.Ports}}\t{{.Networks}}"
DOCKER_INSPECT_FORMAT = (
    "name={{.Name}}\nimage={{.Config.Image}}\nimage_id={{.Image}}\nstate={{.State.Status}}\n"
    "health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}\nrestart_count={{.RestartCount}}\n"
    "started_at={{.State.StartedAt}}\nfinished_at={{.State.FinishedAt}}\nexit_code={{.State.ExitCode}}\n"
    "oom_killed={{.State.OOMKilled}}\nrestart_policy={{.HostConfig.RestartPolicy.Name}}\n"
    "network_mode={{.HostConfig.NetworkMode}}\n"
    "{{range $n, $e := .NetworkSettings.Networks}}network={{$n}} ip={{$e.IPAddress}} aliases={{join $e.Aliases \",\"}}\n{{end}}"
    "{{range $p, $b := .HostConfig.PortBindings}}{{range $b}}port={{$p}} host={{.HostIp}}:{{.HostPort}}\n{{end}}{{end}}"
    "{{range .Mounts}}mount={{.Type}} name={{.Name}} destination={{.Destination}} rw={{.RW}}\n{{end}}"
    "label.compose_project={{index .Config.Labels \"com.docker.compose.project\"}}\n"
    "label.compose_service={{index .Config.Labels \"com.docker.compose.service\"}}\n"
)


# #1769: Docker diagnostics are scoped to NEXOLAB workloads only. Other products on the
# host (their names, images, networks and logs) never reach the development account.
NEXOLAB_CONTAINER = re.compile(r"^nexolab-[a-z0-9][a-z0-9_.-]{0,62}$")
NEXOLAB_PROJECT = re.compile(r"^(nexolab(-[a-z0-9][a-z0-9_-]*)?)?$")  # empty = not Compose-managed
NEXOLAB_NETWORK = re.compile(r"^nexolab[a-z0-9_.-]*$")
NEXOLAB_IMAGE_REPO = re.compile(r"^nexolab/[a-z0-9][a-z0-9_.-]*$")
SCOPE_FORMAT = "{{.Names}}\t{{.Label \"com.docker.compose.project\"}}\t{{.Image}}"


def nexolab_containers(broker: "Broker") -> dict[str, str]:
    """NEXOLAB container name -> image reference; everything else is invisible."""
    result = broker.runner(["docker", "ps", "-a", "--no-trunc", "--format", SCOPE_FORMAT], 20)
    allowed: dict[str, str] = {}
    for line in result.output.splitlines():
        name, _, rest = line.partition("\t")
        project, _, image = rest.partition("\t")
        if NEXOLAB_CONTAINER.fullmatch(name.strip()) and NEXOLAB_PROJECT.fullmatch(project.strip()):
            allowed[name.strip()] = image.strip()
    return allowed


def container_names(broker: "Broker") -> set[str]:
    return set(nexolab_containers(broker))


def existing_container(broker: "Broker", name: str) -> str:
    if name not in container_names(broker):
        raise Rejected("unknown_container", "not a NEXOLAB container")
    return name


def scoped_lines(result: RunResult, keep: Callable[[str], bool], title: str) -> dict:
    lines = [line for line in result.output.splitlines() if keep(line)]
    return {"step": title, "exit": result.exit, "timed_out": result.timed_out, "truncated": result.truncated,
            "output": "\n".join(lines)}


def op_docker_containers(broker: "Broker", _args: dict) -> dict:
    allowed = container_names(broker)
    result = broker.runner(["docker", "ps", "-a", "--no-trunc", "--format", DOCKER_PS_FORMAT], 30)
    return {"steps": [scoped_lines(result, lambda line: line.split("\t", 1)[0] in allowed, "containers")]}


def op_docker_container(broker: "Broker", args: dict) -> dict:
    name = existing_container(broker, args["name"])
    return steps(broker, [(name, ["docker", "inspect", "--type", "container", "--format", DOCKER_INSPECT_FORMAT,
                                  "--", name])], 20)


def op_docker_logs(broker: "Broker", args: dict) -> dict:
    name = existing_container(broker, args["name"])
    return steps(broker, [(name, ["docker", "logs", "--timestamps", "--tail", str(args["lines"]),
                                  "--since", f"{args['since_minutes']}m", "--", name])], 30)


def op_docker_networks(broker: "Broker", _args: dict) -> dict:
    allowed = container_names(broker)
    networks = broker.runner(["docker", "network", "ls", "--no-trunc", "--format",
                              "{{.Name}}\t{{.Driver}}\t{{.Scope}}\t{{.ID}}"], 30)
    attachments = broker.runner(["docker", "ps", "-a", "--format", "{{.Names}}\t{{.Networks}}"], 30)
    return {"steps": [
        scoped_lines(networks, lambda line: bool(NEXOLAB_NETWORK.fullmatch(line.split("\t", 1)[0])), "networks"),
        scoped_lines(attachments, lambda line: line.split("\t", 1)[0] in allowed, "attachments"),
    ]}


def op_docker_images(broker: "Broker", _args: dict) -> dict:
    in_use = nexolab_containers(broker)
    used_refs = set(in_use.values())

    def nexolab_image(line: str) -> bool:
        ref = line.split("\t", 1)[0]
        return bool(NEXOLAB_IMAGE_REPO.fullmatch(ref.rsplit(":", 1)[0])) or ref in used_refs

    images = broker.runner(["docker", "image", "ls", "--digests", "--no-trunc", "--format",
                            "{{.Repository}}:{{.Tag}}\t{{.ID}}\t{{.Digest}}\t{{.CreatedSince}}\t{{.Size}}"], 45)
    return {"steps": [
        scoped_lines(images, nexolab_image, "images"),
        {"step": "in-use", "exit": 0, "timed_out": False,
         "output": "\n".join(f"{name}\t{image}" for name, image in sorted(in_use.items()))},
    ]}


ENV_VALUE_ALLOWED = re.compile(r"^(?:[A-Z0-9_]*_(?:HOST|PORT|URL|BASE_URL|ADDRESS|CLIENT_ID|MODE|ENABLED|PROFILE|TOPIC|"
                               r"NETWORK|ORIGIN|BIND_ADDRESS|INTERVAL|SECONDS|TIMEOUT|LEVEL)|TZ|NODE_ENV|NEXOLAB_[A-Z_]+_STAGE)$")
ENV_SECRET_NAME = re.compile(r"(?i)pass|secret|token|key|credential|cookie|auth|salt|cert|private|session")
RUNTIME_MODEL_FORMAT = (
    "{{json .Name}}\t{{json .Config.Image}}\t{{json .Image}}\t{{json .HostConfig.RestartPolicy.Name}}\t"
    "{{json .HostConfig.NetworkMode}}\t{{json .HostConfig.PortBindings}}\t{{json .NetworkSettings.Networks}}\t"
    "{{json .Mounts}}\t{{json .Config.Env}}\t{{json .Config.Labels}}\t{{json .Config.Healthcheck}}"
)
LABELS_KEPT = ("com.docker.compose.project", "com.docker.compose.service", "com.docker.compose.project.config_files",
               "com.docker.compose.project.working_dir", "com.docker.compose.container-number",
               "org.opencontainers.image.revision")


def sanitize_env(entries: list[str] | None) -> list[str]:
    """Keys always; values only for allow-listed, non-secret configuration keys."""
    out = []
    for entry in entries or []:
        key, sep, value = entry.partition("=")
        if sep and ENV_VALUE_ALLOWED.fullmatch(key) and not ENV_SECRET_NAME.search(key):
            out.append(f"{key}={value}")
        else:
            out.append(f"{key}=<set>" if sep else key)
    return sorted(out)


def op_docker_runtime_model(broker: "Broker", _args: dict) -> dict:
    """WP2c Phase 0 (#1734): the effective NEXOLAB container model, without secret values."""
    names = sorted(container_names(broker))
    model = []
    for name in names:
        result = broker.runner(["docker", "inspect", "--type", "container", "--format", RUNTIME_MODEL_FORMAT,
                                "--", name], 20)
        fields = result.output.strip().split("\t")
        if result.exit != 0 or len(fields) != 11:
            model.append({"name": name, "error": "inspect_failed"})
            continue
        try:
            (cname, image, image_id, restart, net_mode, ports, networks, mounts, env, labels,
             health) = (json.loads(f) for f in fields)
        except ValueError:
            model.append({"name": name, "error": "inspect_unparseable"})
            continue
        model.append({
            "name": cname.lstrip("/"), "image": image, "image_id": image_id, "restart_policy": restart,
            "network_mode": net_mode, "port_bindings": ports or {},
            "networks": {n: {"aliases": (v or {}).get("Aliases"), "ip": (v or {}).get("IPAddress")}
                         for n, v in (networks or {}).items()},
            "mounts": [{"type": m.get("Type"), "name": m.get("Name"), "destination": m.get("Destination"),
                        "rw": m.get("RW")} for m in (mounts or [])],
            "env": sanitize_env(env),
            "labels": {k: v for k, v in (labels or {}).items() if k in LABELS_KEPT},
            "healthcheck": (health or {}).get("Test"),
        })
    nets = broker.runner(["docker", "network", "ls", "--format", "{{.Name}}"], 20)
    network_model = []
    for net in sorted(n for n in nets.output.split() if NEXOLAB_NETWORK.fullmatch(n)):
        info = broker.runner(["docker", "network", "inspect", "--format",
                              "{{json .Driver}}\t{{json .IPAM.Config}}\t{{json .Labels}}", "--", net], 20)
        parts = info.output.strip().split("\t")
        try:
            driver, ipam, labels = (json.loads(p) for p in parts)
        except ValueError:
            network_model.append({"name": net, "error": "inspect_failed"})
            continue
        network_model.append({"name": net, "driver": driver, "ipam": ipam,
                              "compose_project": (labels or {}).get("com.docker.compose.project")})
    return {"containers": model, "networks": network_model}


def op_docker_disk(broker: "Broker", _args: dict) -> dict:
    return steps(broker, [("df", ["docker", "system", "df"])], 120)


def op_network_summary(broker: "Broker", _args: dict) -> dict:
    return steps(broker, [
        ("addresses", ["ip", "-br", "addr"]),
        ("links", ["ip", "-br", "link"]),
        ("routes", ["ip", "-4", "route"]),
        ("routes6", ["ip", "-6", "route"]),
        ("rules", ["ip", "rule"]),
        ("dns", ["cat", "/etc/resolv.conf"]),
        ("devices", ["nmcli", "-f", "DEVICE,TYPE,STATE,CONNECTION", "device"]),
        ("connections", ["nmcli", "-f", "NAME,TYPE,DEVICE,AUTOCONNECT,AUTOCONNECT-PRIORITY", "connection", "show"]),
        ("listeners", ["ss", "-ltnH"]),
        ("dhcp-eth0", ["nmcli", "-f", "DHCP4,IP4", "device", "show", "eth0"]),
    ], 30)


WIFI_PROFILE_FIELDS = (
    "connection.id,802-11-wireless.ssid,802-11-wireless.hidden,802-11-wireless.band,802-11-wireless.channel,"
    "802-11-wireless.bssid,802-11-wireless.cloned-mac-address,802-11-wireless.powersave,"
    "802-11-wireless-security.key-mgmt,802-11-wireless-security.pmf,802-11-wireless-security.proto,"
    "802-11-wireless-security.pairwise,802-11-wireless-security.group,802-11-wireless-security.psk-flags,"
    "connection.autoconnect,connection.autoconnect-priority,connection.autoconnect-retries,ipv4.method,"
    "ipv4.route-metric,ipv6.method"
)  # nmcli secrets mode is never used; the PSK field itself is not requested


def wifi_profiles(broker: "Broker") -> list[str]:
    out = broker.runner(["nmcli", "-t", "-f", "NAME,TYPE", "connection", "show"], 10).output
    names = []
    for line in out.splitlines():
        name, _, kind = line.rpartition(":")
        if kind == "802-11-wireless" and WIFI_PROFILE_NAME.fullmatch(name.replace("\\:", ":")):
            names.append(name.replace("\\:", ":"))
    return names[:5]


def op_wifi_diagnose(broker: "Broker", _args: dict) -> dict:
    profiles = [(f"profile {name}", ["nmcli", "-f", WIFI_PROFILE_FIELDS, "connection", "show", "id", name])
                for name in wifi_profiles(broker)]
    result = steps(broker, [
        ("radio", ["nmcli", "radio", "wifi"]),
        ("device", ["nmcli", "-f", "GENERAL.STATE,GENERAL.REASON,GENERAL.HWADDR,WIFI-PROPERTIES", "device", "show",
                    "wlan0"]),
        ("profiles", ["nmcli", "-f", "NAME,TYPE,AUTOCONNECT", "connection", "show"]),
        *profiles,
        ("scan-cached", ["nmcli", "-f", "IN-USE,SSID,BSSID,MODE,CHAN,FREQ,RATE,SIGNAL,SECURITY,WPA-FLAGS,RSN-FLAGS",
                         "device", "wifi", "list", "--rescan", "no"]),
        ("link", ["iw", "dev", "wlan0", "link"]),
        ("regulatory", ["iw", "reg", "get"]),
        ("power-save", ["iw", "dev", "wlan0", "get", "power_save"]),
        ("driver", ["ethtool", "-i", "wlan0"]),
    ], 30)
    wpa = filtered(broker, ["journalctl", "-b", "-u", "wpa_supplicant", "--no-pager", "-o", "short-iso", "-q"],
                   r"reason|status_code|ASSOC-REJECT|WRONG_KEY|TEMP-DISABLED|SAE|PMF|CTRL-EVENT|auth", 40, 20)
    nm = filtered(broker, ["journalctl", "-b", "-u", "NetworkManager", "--no-pager", "-o", "short-iso", "-q"],
                  r"wlan0|wifi|802-11", 40, 20)
    kernel = filtered(broker, ["journalctl", "-k", "-b", "--no-pager", "-o", "short-iso", "-q"],
                      KERNEL_FILTERS["wifi"], 40, 20)
    for title, part in (("wpa_supplicant", wpa), ("networkmanager", nm), ("kernel", kernel)):
        part["steps"][0]["step"] = title
        result["steps"].extend(part["steps"])
    return result




def op_storage_summary(broker: "Broker", _args: dict) -> dict:
    return steps(broker, [
        ("filesystems", ["df", "-h", "-x", "tmpfs", "-x", "devtmpfs", "-x", "overlay"]),
        ("inodes", ["df", "-i", "/"]),
        ("block", ["lsblk", "-o", "NAME,SIZE,TYPE,FSTYPE,MOUNTPOINT,MODEL"]),
        ("journal", ["journalctl", "--disk-usage"]),
    ], 60)


def op_storage_inventory(broker: "Broker", _args: dict) -> dict:
    script = broker.install_dir / "handlers" / "nexolab-storage-inventory.sh"
    assert_trusted(script, broker.trusted_uid, directory=False)
    broker.report_dir.mkdir(parents=True, exist_ok=True)
    before = set(broker.report_dir.glob("nexolab-storage-inventory-*.txt"))
    result = broker.runner(["bash", str(script), str(broker.report_dir)], 1500)
    produced = sorted(set(broker.report_dir.glob("nexolab-storage-inventory-*.txt")) - before)
    if not produced:
        return {"steps": [{"step": "inventory", "exit": result.exit, "timed_out": result.timed_out,
                           "output": result.output[-4000:]}], "report": None}
    report = produced[-1]
    os.chmod(report, 0o600)  # #1769: the raw report stays root-only; only a sanitized excerpt leaves
    data = report.read_bytes()
    return {"steps": [{"step": "inventory", "exit": result.exit, "timed_out": result.timed_out,
                       "output": sanitize_inventory(data.decode("utf-8", "replace"))}],
            "report": {"path": str(report), "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(),
                       "mode": "0600 root (raw report not exposed)"}}


INVENTORY_SECTIONS = (
    "Filesystems", "Memory and load", "Largest top-level areas (root filesystem only)", "Commander workspaces",
    "Docker disk usage", "Journal", "Cleanup candidates (estimates only; nothing deleted)",
)
WORKSPACE_PATH = re.compile(r"(commander-workspaces/)([^/\s']+)")
NEXOLAB_WORKSPACE = re.compile(r"^(nexolab|unified-update)[A-Za-z0-9_.-]*$")


def sanitize_inventory(text: str, max_chars: int = 60_000) -> str:
    """Allow-listed sections only; non-NEXOLAB workspace names are masked; redaction runs later."""
    kept: list[str] = []
    for chunk in re.split(r"(?m)^(?====== )", text):
        header = re.match(r"===== (.*?) =====", chunk)
        if header and header.group(1) in INVENTORY_SECTIONS:
            kept.append(chunk.rstrip())
    joined = "\n\n".join(kept)
    joined = WORKSPACE_PATH.sub(lambda m: m.group(1) + (m.group(2) if NEXOLAB_WORKSPACE.fullmatch(m.group(2))
                                                         else "<non-nexolab-workspace>"), joined)
    return joined[:max_chars]


def unit_state(broker: "Broker", unit: str) -> dict:
    out = broker.runner(["systemctl", "show", unit, "--no-pager", "-p", "LoadState,ActiveState,SubState,UnitFileState,Result"],
                        10).output
    return dict(line.split("=", 1) for line in out.splitlines() if "=" in line)


def op_service_recover(broker: "Broker", args: dict) -> dict:
    unit = args["unit"]
    before = unit_state(broker, unit)
    if before.get("LoadState") != "loaded":
        raise Rejected("precondition_failed", f"{unit} is not installed")
    policy = RECOVERABLE_UNITS[unit]
    if policy == "restart-if-down":
        if before.get("UnitFileState") != "enabled":
            raise Rejected("precondition_failed", f"{unit} is not enabled; recovery never enables units")
        if before.get("ActiveState") not in ("failed", "inactive"):
            raise Rejected("precondition_failed", f"{unit} is {before.get('ActiveState')}; only a down unit is recovered")
        action = ["systemctl", "restart", "--no-block", unit]
    else:  # start-oneshot: the same idempotent run its timer performs
        if before.get("ActiveState") == "activating":
            raise Rejected("busy", f"{unit} is already running")
        action = ["systemctl", "start", "--no-block", unit]
    started = broker.runner(action, 20)
    deadline = time.monotonic() + 45
    after = unit_state(broker, unit)
    while after.get("ActiveState") == "activating" and time.monotonic() < deadline:
        time.sleep(1)
        after = unit_state(broker, unit)
    return {"unit": unit, "before": before, "after": after, "exit": started.exit,
            "recovered": after.get("ActiveState") == "active" or (policy == "start-oneshot" and after.get(
                "ActiveState") in ("inactive", "active") and after.get("Result", "success") == "success")}


# ----------------------------------------------------------------------------- approved handlers
# Each run needs a single-use owner approval for the exact op (see `approve`). They re-verify
# their preconditions at run time, never force anything, and report before/after evidence.


def free_bytes(path: str = "/") -> int:
    st = os.statvfs(path)
    return st.f_bavail * st.f_frsize


def docker_lines(broker: "Broker", argv: list[str], timeout: float = 60) -> list[str]:
    result = broker.runner(argv, timeout)
    if result.exit != 0:
        raise Rejected("precondition_failed", f"{' '.join(argv[:3])} failed")
    return [line.strip() for line in result.output.splitlines() if line.strip()]


BUILD_CACHE_PRUNE = {
    "older-than-7d": ["docker", "builder", "prune", "--force", "--filter", "until=168h"],
    # Every unused build-cache record (regenerable; images, containers and volumes are not build cache).
    "all-unused": ["docker", "builder", "prune", "--all", "--force"],
}


def op_storage_cleanup_regenerable(broker: "Broker", args: dict) -> dict:
    """Owner-approved T1 cleanup: only regenerable data. Volumes and every tagged or used image stay.

    The approval binds `build_cache`, so "all-unused" needs the owner to approve exactly that."""
    before_free = free_bytes()
    volumes_before = docker_lines(broker, ["docker", "volume", "ls", "-q"])
    used = set(docker_lines(broker, ["docker", "ps", "-aq", "--no-trunc"]))
    used_images = set()
    for cid in used:
        used_images.update(docker_lines(broker, ["docker", "inspect", "--type", "container", "--format",
                                                 "{{.Image}}", "--", cid], 20))
    report: list[dict] = []
    prune = broker.runner(BUILD_CACHE_PRUNE[args.get("build_cache", "older-than-7d")], 600)
    report.append({"step": f"build cache ({args.get('build_cache', 'older-than-7d')})", "exit": prune.exit,
                   "output": prune.output[-600:]})
    removed, skipped = [], []
    for image_id in docker_lines(broker, ["docker", "images", "--filter", "dangling=true", "--no-trunc", "-q"]):
        tags = broker.runner(["docker", "image", "inspect", "--format", "{{json .RepoTags}}", "--", image_id], 20)
        try:
            tag_list = json.loads(tags.output) if tags.exit == 0 else None
        except ValueError:
            tag_list = None
        if tag_list != [] or image_id in used_images:  # containerd lists TAGGED images as dangling (#1710)
            skipped.append(image_id)
            continue
        result = broker.runner(["docker", "image", "rm", "--", image_id], 120)  # never -f
        (removed if result.exit == 0 else skipped).append(image_id)
    report.append({"step": "untagged unused images", "removed": removed, "skipped_protected": skipped})
    vacuum = broker.runner(["journalctl", "--vacuum-size=200M"], 120)
    report.append({"step": "journal to 200M", "exit": vacuum.exit, "output": vacuum.output[-400:]})
    volumes_after = docker_lines(broker, ["docker", "volume", "ls", "-q"])
    if sorted(volumes_after) != sorted(volumes_before):
        raise Rejected("internal_error", "volume set changed during cleanup")  # must never happen
    return {"steps": report, "free_before_gib": round(before_free / 1024**3, 2),
            "free_after_gib": round(free_bytes() / 1024**3, 2), "volumes_unchanged": True,
            "in_use_images_kept": len(used_images)}


LEGACY_HTTPS_UNITS = ("nexolab-external-frontend.service", "nexolab-external-nginx.service")
ETC_UNIT_DIR = Path("/etc/systemd/system")
LIVE_HTTPS_IDENTITY = "http://127.0.0.1:3105/api/runtime-identity"


def live_https_identity() -> dict:
    import urllib.request
    try:
        with urllib.request.urlopen(LIVE_HTTPS_IDENTITY, timeout=5) as res:
            data = json.load(res)
    except Exception as exc:  # noqa: BLE001
        raise Rejected("precondition_failed", f"live HTTPS UI identity unavailable: {type(exc).__name__}") from None
    return {k: data.get(k) for k in ("source_commit", "build_id")}


def op_service_retire_legacy_https(broker: "Broker", _args: dict) -> dict:
    """Stop the prepared-only legacy HTTPS pair that restart-loops; the live :3105 UI is unaffected."""
    fragment = Path(unit_state_props(broker, LEGACY_HTTPS_UNITS[0], "FragmentPath").get("FragmentPath", ""))
    try:
        header = fragment.read_text(encoding="utf-8", errors="replace")[:400]
    except OSError:
        header = ""
    if "PREPARED ONLY" not in header:
        raise Rejected("precondition_failed", "frontend unit is not the prepared-only legacy unit")
    if unit_state(broker, LEGACY_HTTPS_UNITS[1]).get("ActiveState") == "active":
        raise Rejected("precondition_failed", "legacy nginx is active; it is not the restart-loop case")
    if unit_state(broker, LEGACY_HTTPS_UNITS[0]).get("ActiveState") == "active":
        raise Rejected("precondition_failed", "legacy frontend is running; it is not the restart-loop case")
    identity_before = live_https_identity()
    before = {u: unit_state_props(broker, u, "ActiveState,SubState,UnitFileState,NRestarts") for u in LEGACY_HTTPS_UNITS}
    actions = []
    for argv in (["systemctl", "disable", "--now", LEGACY_HTTPS_UNITS[1]],
                 ["systemctl", "stop", LEGACY_HTTPS_UNITS[0]]):
        result = broker.runner(argv, 60)
        actions.append({"argv": argv[1:], "exit": result.exit})
    # `mask` cannot replace a real unit file in /etc/systemd/system (v1.1 site run: exit 1). Such a
    # static unit stays down once nothing enabled pulls it in, so report that instead (#1775).
    if fragment.parent == ETC_UNIT_DIR and fragment.is_file() and not fragment.is_symlink():
        pulled_by = unit_state_props(broker, LEGACY_HTTPS_UNITS[0], "WantedBy,RequiredBy,BoundBy,UnitFileState")
        actions.append({"argv": ["mask", LEGACY_HTTPS_UNITS[0]], "skipped": "unit file is a real file in /etc",
                        "pulled_in_by": pulled_by})
    else:
        result = broker.runner(["systemctl", "mask", LEGACY_HTTPS_UNITS[0]], 60)
        actions.append({"argv": ["mask", LEGACY_HTTPS_UNITS[0]], "exit": result.exit})
    time.sleep(12)
    after = {u: unit_state_props(broker, u, "ActiveState,SubState,UnitFileState,NRestarts") for u in LEGACY_HTTPS_UNITS}
    identity_after = live_https_identity()
    loop_stopped = after[LEGACY_HTTPS_UNITS[0]].get("ActiveState") in ("inactive", "failed")
    return {"before": before, "after": after, "actions": actions, "loop_stopped": loop_stopped,
            "live_https_identity_unchanged": identity_before == identity_after, "live_https_identity": identity_after,
            "undo": "approved op service.restore-legacy-https"}


def op_service_restore_legacy_https(broker: "Broker", _args: dict) -> dict:
    """Undo of retire-legacy-https: unmask and re-enable exactly as before (the loop will return)."""
    actions = []
    for argv in (["systemctl", "unmask", LEGACY_HTTPS_UNITS[0]], ["systemctl", "enable", LEGACY_HTTPS_UNITS[1]]):
        result = broker.runner(argv, 60)
        actions.append({"argv": argv[1:], "exit": result.exit})
    return {"actions": actions,
            "after": {u: unit_state_props(broker, u, "ActiveState,UnitFileState") for u in LEGACY_HTTPS_UNITS}}


# ----------------------------------------------------------------------------- deployment (#1775)
# deploy.lan-frontend runs the PINNED WP2c Stage 2 tool (#1734, handlers/) as the owner account in a
# transient unit. The owner's approval binds the phase, the artifact SHA-256 and the identity of the
# dashboard currently running, so the development account can neither change what is deployed nor
# what it replaces. The artifact is copied into root-controlled staging and hashed while copying; the
# tool only ever sees that verified copy.

DEPLOY_USER_ENV = "NEXOLAB_OPERATOR_DEPLOY_USER"
DEPLOY_DIR = Path("/var/lib/nexolab-operator-deploy")
STAGE2_TOOL = "wp2c-stage2-frontend.py"
STAGE2_WORKSPACE = "commander-workspaces/nexolab-wp2c-stage2"
MAX_ARTIFACT_BYTES = 2 * 1024**3
SHA256_OR_NONE = re.compile(r"^([0-9a-f]{64}|none)$")
SOURCE_SHA = re.compile(r"^[0-9a-f]{40}$")
BUILD_ID = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
STAGE2_MARKERS = re.compile(r"^(STAGE2_[A-Z_]+|HARD_BLOCKER_[A-Z_]+|STOP [^\n]{0,300})", re.M)
STAGE2_RUNTIME_LIMIT = {"prepare": 3000, "execute": 1200, "rollback": 900}


def deploy_account(broker: "Broker") -> tuple[str, Path, int]:
    import pwd
    name = os.environ.get(DEPLOY_USER_ENV, "nexolab")
    try:
        entry = pwd.getpwnam(name)
    except KeyError:
        raise Rejected("precondition_failed", f"deployment account {name} does not exist") from None
    if entry.pw_uid == 0 or entry.pw_uid in broker.allowed_uids:
        raise Rejected("precondition_failed", "deployment account must be the owner, not root or the dev account")
    return name, Path(entry.pw_dir), entry.pw_gid


def inbox_dir(broker: "Broker") -> Path:
    import pwd
    uid = min(broker.allowed_uids)
    return Path(pwd.getpwuid(uid).pw_dir) / "operator-inbox"


def stage_artifact(broker: "Broker", sha256: str, group_gid: int) -> Path:
    """Copy <inbox>/<sha256>.zip into root-controlled staging, hashing the bytes that are written."""
    if not SHA256_OR_NONE.fullmatch(sha256) or sha256 == "none":
        raise Rejected("invalid_argument", "artifact_sha256 must be a SHA-256 for this phase")
    source = inbox_dir(broker) / f"{sha256}.zip"
    target = DEPLOY_DIR / f"{sha256}.zip"
    if not DEPLOY_DIR.is_dir() or DEPLOY_DIR.is_symlink():
        raise Rejected("precondition_failed", f"{DEPLOY_DIR} missing (installer creates it)")
    if target.exists():
        digest = hashlib.sha256()
        with open(target, "rb") as handle:
            for block in iter(lambda: handle.read(1 << 20), b""):
                digest.update(block)
        if digest.hexdigest() == sha256:
            return target
        target.unlink()
    try:
        fd = os.open(source, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    except OSError:
        raise Rejected("precondition_failed", f"artifact {source.name} not found in the operator inbox") from None
    partial = DEPLOY_DIR / f".{sha256}.partial"
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or not 0 < st.st_size <= MAX_ARTIFACT_BYTES:
            raise Rejected("precondition_failed", "artifact is not a regular file of an allowed size")
        digest = hashlib.sha256()
        out = os.open(partial, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
        with os.fdopen(fd, "rb", closefd=False) as src, os.fdopen(out, "wb") as dst:
            for block in iter(lambda: src.read(1 << 20), b""):
                digest.update(block)
                dst.write(block)
        if digest.hexdigest() != sha256:
            raise Rejected("approval_mismatch", "artifact bytes do not match the approved SHA-256")
        if os.geteuid() == 0:
            os.chown(partial, 0, group_gid)
        os.chmod(partial, 0o640)
        os.replace(partial, target)
        return target
    finally:
        os.close(fd)
        if partial.exists():
            partial.unlink()


# #2033: verified root copies kept besides the one just executed (live and candidate of both interfaces). Rollback
# never reads these copies (LAN uses the Stage 2 image, HTTPS its /opt release); execute re-copies from the inbox.
DEPLOY_COPIES_KEEP = 3
DEPLOY_COPY_NAME = re.compile(r"^[0-9a-f]{64}\.zip$")


def prune_deploy_copies(executed_sha256: str) -> list[str]:
    """#2033: after a GREEN execute, remove older verified artifact copies so they no longer accumulate."""
    try:
        entries = []
        for entry in os.scandir(DEPLOY_DIR):
            if not DEPLOY_COPY_NAME.fullmatch(entry.name) or entry.name == f"{executed_sha256}.zip":
                continue
            st = entry.stat(follow_symlinks=False)
            if stat.S_ISREG(st.st_mode):
                entries.append((st.st_mtime, entry.name))
    except OSError:
        return []
    removed = []
    for _mtime, name in sorted(entries, reverse=True)[DEPLOY_COPIES_KEEP:]:
        try:
            os.unlink(DEPLOY_DIR / name)
            removed.append(name)
        except OSError:
            continue
    return removed


def staged_artifact_sha(workspace: Path) -> str | None:
    """zip_sha256 recorded by the tool's `stage` (None when nothing is staged yet)."""
    try:
        fd = os.open(workspace / "stage.json", os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    except FileNotFoundError:
        return None
    except OSError:
        raise Rejected("precondition_failed", "stage.json is not a readable regular file") from None
    with os.fdopen(fd, "rb") as handle:
        try:
            facts = json.loads(handle.read(256 * 1024))
        except ValueError:
            raise Rejected("precondition_failed", "stage.json is not valid JSON") from None
    value = facts.get("zip_sha256") if isinstance(facts, dict) else None
    if not isinstance(value, str) or not SHA256_OR_NONE.fullmatch(value) or value == "none":
        raise Rejected("precondition_failed", "stage.json has no artifact SHA-256")
    return value


def verified_live_stage2(workspace: Path, source: str, build: str) -> dict | None:
    """The newest Stage 2 report when it is a GREEN `execute` of exactly `source`/`build`, else None (#1898)."""
    reports = workspace / "reports"
    try:
        if workspace.is_symlink() or not workspace.is_dir() or reports.is_symlink() or not reports.is_dir():
            return None
        names = [m for m in (STAGE2_REPORT.fullmatch(n) for n in os.listdir(reports)) if m]
    except OSError:
        return None
    if not names:
        return None
    newest = max(names, key=lambda m: (m.group(0)[len(m.group("kind")) + 1:], m.group("kind")))
    if newest.group("kind") != "execute":
        return None
    try:
        fd = os.open(reports / newest.group(0), os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
        with os.fdopen(fd, "rb") as handle:
            report = json.loads(handle.read(REFERENCE_MAX_FILE))
    except (OSError, ValueError):
        return None
    if not isinstance(report, dict) or report.get("outcome") != "STAGE2_FRONTEND_GREEN":
        return None
    candidate = report.get("candidate")
    if not isinstance(candidate, dict) or candidate.get("source") != source or candidate.get("build_id") != build:
        return None
    return {"report": newest.group(0), "source": source, "build_id": build}


def archive_live_stage2(broker: "Broker", user: str, workspace: Path, source: str, build: str) -> dict:
    """#1898: rename the Stage 2 workspace of the verified live release so a newer one can be staged.

    Only a workspace whose newest report is a GREEN execute of the expected live identity is archived; an
    unfinished prepare, a rollback or any other identity is refused. Nothing is deleted: the rename (`mv -n -T`,
    as the owner) produces the name the #1876 history guard treats as rollback context until the newer release
    is live and verified.
    """
    live = verified_live_stage2(workspace, source, build)
    if live is None:
        raise Rejected("precondition_failed",
                       "the staged Stage 2 workspace is not the verified live release "
                       f"{source[:12]} {build}; nothing archived")
    stamp = time.strftime("%Y%m%dT%H%M%S", time.gmtime())
    target = workspace.with_name(f"{workspace.name}-{source[:8]}-archived-{stamp}Z")
    if os.path.lexists(target):
        raise Rejected("precondition_failed", f"archive target already exists: {target.name}")
    result = run_as_owner(broker, user, ["/usr/bin/mv", "-n", "-T", "--", str(workspace), str(target)], 120)
    if result.exit != 0 or os.path.lexists(workspace) or not target.is_dir() or target.is_symlink():
        raise Rejected("precondition_failed", f"archiving the Stage 2 workspace was not confirmed (exit {result.exit})")
    return {"archived_to": target.name, "verified_by": live["report"]}


# #2033: a failed prepare is moved aside with its reports, stage.json and logs (evidence); these directories hold only
# the verified copy of the CI ZIP contents, which the next prepare re-creates from the ZIP.
STAGE2_REGENERABLE_DIRS = ("artifact", ".artifact.staging")
# The Stage 2 tool builds only with >= 20 GiB reserve + 3 GiB working space free (after staging).
LAN_BUILD_FREE_BYTES = 23 * 2**30
LAN_PREPARE_MARGIN_BYTES = 256 * 2**20


def drop_regenerable_stage2(broker: "Broker", user: str, aside: Path) -> list[str]:
    """#2033: remove the regenerable artifact copy of a failed prepare moved aside; reports stay. As the owner."""
    removed = []
    for name in STAGE2_REGENERABLE_DIRS:
        target = aside / name
        if aside.is_symlink() or target.is_symlink() or not target.is_dir():
            continue
        result = run_as_owner(broker, user, ["/usr/bin/rm", "-r", "--one-file-system", "--", str(target)], 300)
        if result.exit == 0 and not os.path.lexists(target):
            removed.append(name)
    return removed


ZIP_SIZE_MAX_ENTRIES = 256


ZIP_TAIL_MAX = 65535 + 22          # end-of-central-directory record plus the longest comment
ZIP_DIRECTORY_MAX = 1024 * 1024    # an artifact directory has a handful of entries


def artifact_extracted_bytes(path: Path, compressed: int) -> int:
    """#2034 review: the uncompressed size of the ZIP members (what `stage` writes), never less than the ZIP.

    Parsed by hand with bounded reads (#2034 review: no `zipfile` allocation driven by the file): at most 64 KiB of
    tail and 1 MiB of central directory. A file that is not a ZIP (no end record), or is not a regular file within
    MAX_ARTIFACT_BYTES, is sized as is: stage_artifact or the Stage 2 tool refuse it before extracting anything.
    A ZIP whose sizes cannot be read within these bounds (ZIP64, more than 256 entries, a directory over 1 MiB or
    outside the file, a malformed directory) is refused here, before any staging change (#2034 review: never
    undercount an extraction the tool would perform).
    """
    unsupported = Rejected("precondition_failed",
                           "artifact ZIP metadata is not supported for the space check (ZIP64, > 256 entries or "
                           "a large/malformed directory); nothing archived, copied or extracted")
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    except OSError:
        return compressed
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or not 22 <= st.st_size <= MAX_ARTIFACT_BYTES:
            return compressed
        tail_len = min(st.st_size, ZIP_TAIL_MAX)
        tail = os.pread(fd, tail_len, st.st_size - tail_len)
        at = tail.rfind(b"PK\x05\x06")
        if at < 0:
            return compressed  # not a ZIP: refused by staging before any extraction
        if len(tail) - at < 22:
            raise unsupported
        _sig, disk, cd_disk, here, entries, cd_size, cd_offset, _comment = struct.unpack(
            "<4s4H2LH", tail[at:at + 22])
        if (disk or cd_disk or here != entries or entries > ZIP_SIZE_MAX_ENTRIES or cd_size > ZIP_DIRECTORY_MAX or entries == 0xFFFF
                or cd_offset == 0xFFFFFFFF or cd_offset + cd_size > st.st_size):
            raise unsupported
        directory = os.pread(fd, cd_size, cd_offset)
        if len(directory) != cd_size:
            raise unsupported
        total, offset = 0, 0
        for _ in range(entries):
            if offset + 46 > cd_size or directory[offset:offset + 4] != b"PK\x01\x02":
                raise unsupported
            (uncompressed,) = struct.unpack_from("<L", directory, offset + 24)
            name_len, extra_len, comment_len = struct.unpack_from("<3H", directory, offset + 28)
            if uncompressed == 0xFFFFFFFF:
                raise unsupported  # ZIP64 member
            total += uncompressed
            offset += 46 + name_len + extra_len + comment_len
        if offset != cd_size:
            raise unsupported  # #2034 review: the counted entries must be the whole directory (zipfile reads it all)
        return max(compressed, total)
    except struct.error:
        raise unsupported from None
    except OSError:
        return compressed
    finally:
        os.close(fd)


def lan_prepare_space_check(broker: "Broker", sha256: str, workspace: Path, staged: str | None) -> dict | None:
    """#2033: refuse a prepare that cannot reach the build before anything is archived, copied or extracted."""
    # #2034 review: only a workspace staged with THIS artifact and already built resumes without a build; the live
    # workspace always holds the build.json of the previous release and is archived, then staged and built anew.
    if staged == sha256 and (workspace / "build.json").exists():
        return None
    # #2034 review: staging consumes the verified root copy when it exists (the inbox ZIP may be gone), else the
    # inbox ZIP that stage_artifact copies first; with neither, stage_artifact refuses without touching anything.
    cached = DEPLOY_DIR / f"{sha256}.zip"
    has_copy = cached.is_file() and not cached.is_symlink()
    path = cached if has_copy else inbox_dir(broker) / f"{sha256}.zip"
    try:
        size = os.stat(path, follow_symlinks=False).st_size
    except OSError:
        return None
    need = LAN_BUILD_FREE_BYTES + LAN_PREPARE_MARGIN_BYTES
    if staged != sha256:
        need += artifact_extracted_bytes(path, size)  # the files the tool extracts into the workspace
    if not has_copy:
        need += size  # the verified root-controlled copy (the ZIP itself)
    # the root copy and the workspace may live on different filesystems: the tighter one decides
    anchor = workspace
    while not anchor.exists() and anchor != anchor.parent:
        anchor = anchor.parent
    free = min(free_bytes(str(DEPLOY_DIR) if DEPLOY_DIR.is_dir() else "/"), free_bytes(str(anchor)))
    if free < need:
        raise Rejected("insufficient_space",
                       f"free {free / 2**30:.2f} GiB < {need / 2**30:.2f} GiB needed for prepare (20 GiB reserve + "
                       "3 GiB build + staging + margin); nothing archived, copied or extracted")
    return {"free_bytes": free, "needed_bytes": need}


def restore_live_stage2(broker: "Broker", user: str, workspace: Path, archived_name: str) -> dict:
    """#1898: undo the archive after a failed prepare so the unchanged live release keeps its rollback records.

    A partially prepared replacement is moved aside (`-failed-prepare-<UTC>Z`, its reports kept) and the archived
    live workspace is renamed back. #2033: the regenerable artifact copy inside the moved-aside workspace is
    removed, so failed attempts no longer accumulate. Errors are reported, not raised, so the failed prepare report
    survives.
    """
    archived = workspace.with_name(archived_name)
    outcome: dict = {"restored": False, "failed_prepare_moved_to": None}
    if os.path.lexists(workspace):
        aside = workspace.with_name(f"{workspace.name}-failed-prepare-{time.strftime('%Y%m%dT%H%M%S', time.gmtime())}Z")
        moved = run_as_owner(broker, user, ["/usr/bin/mv", "-n", "-T", "--", str(workspace), str(aside)], 120)
        if moved.exit != 0 or os.path.lexists(workspace):
            outcome["error"] = f"could not move the failed prepare aside (exit {moved.exit})"
            return outcome
        outcome["failed_prepare_moved_to"] = aside.name
        outcome["regenerable_removed"] = drop_regenerable_stage2(broker, user, aside)
    back = run_as_owner(broker, user, ["/usr/bin/mv", "-n", "-T", "--", str(archived), str(workspace)], 120)
    if back.exit != 0 or os.path.lexists(archived) or not workspace.is_dir():
        outcome["error"] = f"could not restore {archived_name} (exit {back.exit})"
        return outcome
    outcome["restored"] = True
    return outcome


def run_as_owner(broker: "Broker", user: str, argv: list[str], limit: int) -> RunResult:
    """Run a pinned handler as the owner account (docker group) in a bounded transient unit."""
    unit = ["systemd-run", "--quiet", "--wait", "--pipe", "--collect", f"--uid={user}",
            "--working-directory=/", "-p", "NoNewPrivileges=yes", "-p", f"RuntimeMaxSec={limit}",
            "-p", "Nice=10", "-p", "IOSchedulingClass=best-effort", "-p", "IOSchedulingPriority=7"]
    return broker.runner(unit + argv, limit + 60, keep="tail")


def op_deploy_lan_frontend(broker: "Broker", args: dict) -> dict:
    """Owner-approved WP2c Stage 2: prepare (stage, offline build, preview, check), execute or rollback."""
    phase = args["phase"]
    user, home, gid = deploy_account(broker)
    tool = broker.install_dir / "handlers" / STAGE2_TOOL
    assert_trusted(tool, broker.trusted_uid, directory=False)
    base = ["/usr/bin/python3", "-I", "-B", str(tool), "--workspace", str(home / STAGE2_WORKSPACE)]
    identity = ["--rollback-source", args["expect_current_source"], "--rollback-build", args["expect_current_build"]]
    runs: list[tuple[str, list[str]]] = []
    staged = staged_artifact_sha(home / STAGE2_WORKSPACE)
    archived = artifact = None
    space = None
    if phase == "prepare":
        space = lan_prepare_space_check(broker, args["artifact_sha256"], home / STAGE2_WORKSPACE, staged)
    if phase == "prepare" and staged not in (None, args["artifact_sha256"]):
        # #1898: the workspace still holds the live release. Prove the approved artifact first, so a missing or
        # swapped ZIP leaves the live workspace (and its rollback records) untouched; then archive (rename only)
        # only when the workspace is the verified live release.
        artifact = stage_artifact(broker, args["artifact_sha256"], gid)
        archived = archive_live_stage2(broker, user, home / STAGE2_WORKSPACE,
                                       args["expect_current_source"], args["expect_current_build"])
        staged = staged_artifact_sha(home / STAGE2_WORKSPACE)
    if phase in ("prepare", "execute") and staged not in (None, args["artifact_sha256"]):
        raise Rejected("approval_mismatch", "the workspace is staged with a different artifact than approved")
    if phase == "execute" and staged is None:
        raise Rejected("precondition_failed", "nothing staged: run phase=prepare first")
    if phase == "prepare":
        artifact = artifact or stage_artifact(broker, args["artifact_sha256"], gid)
        if staged is None:
            runs.append(("stage", ["stage", "--artifact-zip", str(artifact), "--expect-zip-sha256",
                                   args["artifact_sha256"]]))
        if not (home / STAGE2_WORKSPACE / "build.json").exists():  # resumable: the tool never rebuilds a tag
            runs.append(("build", ["build", *identity]))
        runs += [("preview", ["preview", *identity]), ("check", ["check", *identity])]
    elif phase == "execute":
        stage_artifact(broker, args["artifact_sha256"], gid)  # execute re-proves the approved artifact
        runs.append(("execute", ["execute", *identity]))
    else:
        runs.append(("rollback", ["rollback"]))
    deadline = time.monotonic() + STAGE2_RUNTIME_LIMIT[phase]
    report, ok = [], True
    try:
        for title, extra in runs:
            left = int(deadline - time.monotonic())
            if left < 60:
                report.append({"step": title, "exit": None, "timed_out": True, "markers": []})
                ok = False
                break
            result = run_as_owner(broker, user, base + extra, left)
            report.append({"step": title, "exit": result.exit, "timed_out": result.timed_out,
                           "markers": STAGE2_MARKERS.findall(result.output)[-12:], "output": result.output[-6000:]})
            if result.exit != 0:
                ok = False
                break
    except BaseException:
        if archived:
            restore_live_stage2(broker, user, home / STAGE2_WORKSPACE, archived["archived_to"])
        raise
    if archived and not ok:
        if (home / STAGE2_WORKSPACE / "build.json").exists():
            # The candidate image is built and tagged: keep the prepared workspace so prepare resumes at
            # preview/check (a rebuild would refuse the existing tag). Production is unchanged; the live
            # release's records stay in the archived workspace as rollback context.
            archived["restore"] = {"restored": False, "kept_for_resume": True}
        else:
            archived["restore"] = restore_live_stage2(broker, user, home / STAGE2_WORKSPACE,
                                                      archived["archived_to"])
    pruned = prune_deploy_copies(args["artifact_sha256"]) if phase == "execute" and ok else []
    return {"phase": phase, "ok": ok, "steps": report, "deploy_user": user, "archived_workspace": archived,
            "space_check": space, "deploy_copies_removed": pruned,
            "production_changed": phase in ("execute", "rollback"),
            "next": {"prepare": "owner approves phase=execute with the same artifact and identity",
                     "execute": "verify through the gateway; undo with phase=rollback",
                     "rollback": "verify the previous dashboard identity"}[phase]}


# ----------------------------------------------------------------------------- HTTPS frontend (#1881)
# deploy.https-frontend runs the PINNED v2 HTTPS release tool (#1837/#1863) as root in a bounded
# transient unit (the broker's own sandbox cannot write /opt or the user unit drop-in). The tool
# verifies the artifact, the >= 20 GiB reserve, the expected live identity and the OAuth gate, and
# restores the previous drop-in with verification on any failure. The artifact is the same verified
# root-controlled copy as for deploy.lan-frontend.

HTTPS_TOOL = "nexolab-https-frontend-release.py"
SOURCE_OR_NONE = re.compile(r"^([0-9a-f]{40}|none)$")
BUILD_OR_NONE = re.compile(r"^([A-Za-z0-9_-]{8,64}|none)$")
HTTPS_RUNTIME_LIMIT = {"prepare": 1800, "execute": 900, "rollback": 900, "recover": 900}
HTTPS_MARKERS = re.compile(r"^(HTTPS_FRONTEND_[A-Z_]+[^\n]{0,300})", re.M)


def op_deploy_https_frontend(broker: "Broker", args: dict) -> dict:
    """WP #1881: protected HTTPS UI (:3105) prepare | execute | rollback | recover with the pinned v2 tool."""
    phase = args["phase"]
    needs_artifact = phase in ("prepare", "execute")
    needs_current = phase in ("execute", "rollback")
    for key, required in (("artifact_sha256", needs_artifact), ("expect_source", needs_artifact),
                          ("expect_build", needs_artifact), ("expect_current_source", needs_current),
                          ("expect_current_build", needs_current)):
        if required and args[key] == "none":
            raise Rejected("missing_argument", f"{key} is required for phase={phase}")
        if not required and args[key] != "none":
            raise Rejected("unexpected_argument", f"{key} is not used by phase={phase}")
    tool = broker.install_dir / HTTPS_TOOL
    assert_trusted(tool, broker.trusted_uid, directory=False)
    argv = [phase]
    if needs_artifact:
        artifact = stage_artifact(broker, args["artifact_sha256"], 0)
        argv += ["--artifact", str(artifact), "--expect-zip-sha256", args["artifact_sha256"],
                 "--expect-source", args["expect_source"], "--expect-build", args["expect_build"]]
    if needs_current:
        argv += ["--expect-current-source", args["expect_current_source"],
                 "--expect-current-build", args["expect_current_build"]]
    limit = HTTPS_RUNTIME_LIMIT[phase]
    unit = ["systemd-run", "--quiet", "--wait", "--pipe", "--collect", "--working-directory=/",
            "-p", "NoNewPrivileges=yes", "-p", f"RuntimeMaxSec={limit}", "-p", "ProtectSystem=full",
            "-p", "PrivateTmp=yes", "-p", "ProtectKernelModules=yes", "-p", "Nice=10",
            "-p", "IOSchedulingClass=best-effort", "-p", "IOSchedulingPriority=7"]
    result = broker.runner(unit + ["/usr/bin/python3", "-I", "-B", str(tool), *argv], limit + 60, keep="tail")
    markers = HTTPS_MARKERS.findall(result.output)[-12:]
    ok = result.exit == 0 and not any(m.startswith("HTTPS_FRONTEND_FAILED") for m in markers)
    pruned = prune_deploy_copies(args["artifact_sha256"]) if phase == "execute" and ok else []
    return {"phase": phase, "ok": ok, "exit": result.exit, "timed_out": result.timed_out, "markers": markers,
            "deploy_copies_removed": pruned,
            "output": result.output[-6000:], "production_changed": phase in ("execute", "rollback", "recover"),
            "next": {"prepare": "phase=execute with the same artifact and the live identity",
                     "execute": "verify :3105 identity and the OAuth gate; undo with phase=rollback",
                     "rollback": "verify the previous identity on :3105",
                     "recover": "verify the identity on :3105"}[phase]}


# ----------------------------------------------------------------------------- standing grants (#1881)
# A grant is a root-owned, mode-0600 file /etc/nexolab-operator/grants/<profile>.json written only by
# `grant` (root). Profiles are FIXED here: each lists the ops and the argument values it allows. A
# request without an approval id runs under an active grant only when its op and arguments fall
# inside the profile; otherwise the single-use approval path applies unchanged.

GRANT_PROFILES: dict[str, dict] = {
    "frontend-release": {
        "summary": "Frontend only: LAN dashboard (Stage 2) and protected HTTPS UI releases with automatic "
                   "verified rollback, plus regenerable-only cleanup. No backend, DB, network or deletion.",
        "ops": {
            "deploy.lan-frontend": {"phase": ("prepare", "execute", "rollback")},
            "deploy.https-frontend": {"phase": ("prepare", "execute", "rollback", "recover")},
            "storage.cleanup-regenerable": {"build_cache": ("older-than-7d", "all-unused")},
        },
        # Production switches counted against max_switches_per_day; rollback/recover never are.
        "switches": {("deploy.lan-frontend", "execute"), ("deploy.https-frontend", "execute")},
    },
}
# Defence in depth: these can never run under a grant, whatever a profile says (DR #1428 and data).
NEVER_GRANTABLE = re.compile(r"^(deploy\.backend|backup\.|network\.|wifi\.|storage\.remove|service\.)")
GRANT_PROFILE_NAME = re.compile(r"^[a-z][a-z0-9-]{1,40}$")
GRANT_MAX_TTL_DAYS = 30
# #2027 (Product Owner 2026-12-02): up to 12 production switches per rolling 24 h. The count is rebuilt from the
# audit chain on start, so an upgrade keeps the switches already used.
GRANT_MAX_SWITCHES = 12
GRANT_WINDOW_SECONDS = 24 * 3600


def grant_profile_switch(profile: dict, op: str, args: dict) -> bool:
    return (op, args.get("phase")) in profile.get("switches", set())


def read_grant(broker: "Broker", name: str) -> dict | None:
    """The active grant of a profile, or None. Untrusted or malformed grant files are refused loudly."""
    path = broker.grant_dir / f"{name}.json"
    if not path.exists() and not path.is_symlink():
        return None
    assert_trusted(path, broker.trusted_uid, directory=False)
    if stat.S_IMODE(path.lstat().st_mode) & 0o077:
        raise Rejected("grant_invalid", "grant file must be mode 0600")
    try:
        grant = json.loads(path.read_text(encoding="utf-8"))
    except ValueError:
        raise Rejected("grant_invalid", "unreadable grant") from None
    if not isinstance(grant, dict) or grant.get("profile") != name:
        raise Rejected("grant_invalid", "grant is for a different profile")
    switches = grant.get("max_switches_per_day")
    expires = grant.get("expires_at")
    if type(switches) is not int or not 1 <= switches <= GRANT_MAX_SWITCHES:
        raise Rejected("grant_invalid", "max_switches_per_day out of range")
    if type(expires) not in (int, float) or expires - grant.get("issued_at", 0) > GRANT_MAX_TTL_DAYS * 86400 + 60:
        raise Rejected("grant_invalid", "expiry out of range")
    if expires < time.time():
        return None
    return grant


def authorize_by_grant(broker: "Broker", op: str, args: dict) -> dict:
    if NEVER_GRANTABLE.match(op):
        raise Rejected("approval_required", "this operation always needs a single-use owner approval")
    if not broker.grant_dir.exists():
        raise Rejected("approval_required", "this operation needs an owner approval id (no standing grant)")
    assert_trusted(broker.grant_dir, broker.trusted_uid, directory=True)
    for name, profile in sorted(broker.grant_profiles.items()):
        allowed = profile["ops"].get(op)
        if allowed is None or any(args.get(key) not in values for key, values in allowed.items()):
            continue
        grant = read_grant(broker, name)
        if grant is None:
            continue
        switch = grant_profile_switch(profile, op, args)
        if switch:
            now = time.time()
            recent = [ts for ts in broker.audit.grant_switches if now - ts < GRANT_WINDOW_SECONDS]
            broker.audit.grant_switches[:] = recent
            if len(recent) >= grant["max_switches_per_day"]:
                raise Rejected("grant_rate_limited",
                               f"{len(recent)} production switches in 24 h (grant allows "
                               f"{grant['max_switches_per_day']}); rollback stays available")
            broker.audit.grant_switches.append(now)
        return {"grant_id": grant.get("grant_id"), "profile": name, "granted_by": grant.get("granted_by"),
                "expires_at": grant.get("expires_at"), "switch": switch}
    raise Rejected("approval_required", "no active standing grant covers this operation and these arguments")


def op_broker_grants(broker: "Broker", _args: dict) -> dict:
    """Active standing grants (no secrets) and the production switches used in the last 24 h."""
    now = time.time()
    grants = []
    for name, profile in sorted(broker.grant_profiles.items()):
        entry: dict[str, Any] = {"profile": name, "summary": profile["summary"],
                                 "ops": {op: {k: list(v) for k, v in c.items()} for op, c in profile["ops"].items()}}
        try:
            grant = read_grant(broker, name) if broker.grant_dir.exists() else None
        except Rejected as exc:
            entry.update(active=False, error=exc.code)
        else:
            entry["active"] = grant is not None
            if grant is not None:
                entry.update({k: grant.get(k) for k in ("grant_id", "granted_by", "issued_at", "expires_at",
                                                        "max_switches_per_day", "reason")})
        grants.append(entry)
    used = sum(1 for ts in broker.audit.grant_switches if now - ts < GRANT_WINDOW_SECONDS)
    return {"grants": grants, "switches_last_24h": used, "never_grantable": NEVER_GRANTABLE.pattern}


# ----------------------------------------------------------------------------- v1.3 (#1778)
SHA256 = re.compile(r"^[0-9a-f]{64}$")
IMAGE_ID = re.compile(r"^sha256:[0-9a-f]{64}$")
IMAGE_REF = re.compile(r"^nexolab[a-z0-9_.-]*/?[a-z0-9_./-]*:[A-Za-z0-9_.-]{1,128}$")
PROTECTED_IMAGE = re.compile(r"protected|recovery|rollback|disaster-recovery|baseline|-base:", re.I)
MAX_MANIFEST_IMAGES = 60


def read_inbox_json(broker: "Broker", sha256: str, max_bytes: int = 256 * 1024) -> Any:
    """Read <inbox>/<sha256>.json without following links and prove the bytes match the approved hash."""
    if not SHA256.fullmatch(sha256):
        raise Rejected("invalid_argument", "manifest_sha256 must be a SHA-256")
    path = inbox_dir(broker) / f"{sha256}.json"
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    except OSError:
        raise Rejected("precondition_failed", f"manifest {path.name} not found in the operator inbox") from None
    with os.fdopen(fd, "rb") as handle:
        if not stat.S_ISREG(os.fstat(handle.fileno()).st_mode):
            raise Rejected("precondition_failed", "manifest is not a regular file")
        data = handle.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise Rejected("precondition_failed", "manifest too large")
    if hashlib.sha256(data).hexdigest() != sha256:
        raise Rejected("approval_mismatch", "manifest bytes do not match the approved SHA-256")
    try:
        return json.loads(data)
    except ValueError:
        raise Rejected("precondition_failed", "manifest is not valid JSON") from None


def used_image_ids(broker: "Broker") -> set[str]:
    used = set()
    for cid in docker_lines(broker, ["docker", "ps", "-aq", "--no-trunc"]):
        used.update(docker_lines(broker, ["docker", "inspect", "--type", "container", "--format", "{{.Image}}",
                                          "--", cid], 20))
    return used


def op_storage_remove_images(broker: "Broker", args: dict) -> dict:
    """Owner-approved removal of the exact NEXOLAB images listed in a hash-bound manifest (never -f)."""
    manifest = read_inbox_json(broker, args["manifest_sha256"])
    images = manifest.get("images") if isinstance(manifest, dict) else None
    if not isinstance(images, list) or not 0 < len(images) <= MAX_MANIFEST_IMAGES:
        raise Rejected("precondition_failed", f"manifest needs 1..{MAX_MANIFEST_IMAGES} images")
    entries = []
    for item in images:
        ref, image_id = (item.get("ref"), item.get("id")) if isinstance(item, dict) else (None, None)
        if not (isinstance(ref, str) and IMAGE_REF.fullmatch(ref) and isinstance(image_id, str)
                and IMAGE_ID.fullmatch(image_id)):
            raise Rejected("precondition_failed", "manifest entry needs a NEXOLAB image ref and a sha256 id")
        if PROTECTED_IMAGE.search(ref):
            raise Rejected("precondition_failed", f"protected image refused: {ref}")
        entries.append((ref, image_id))
    # Every removal re-runs the root-side reference scan (#1782): images named in the owner's protected-images
    # file or referenced as rollback/previous/recovery/restore are never removed, whatever the manifest says.
    evidence = image_references(entries)
    if not evidence["complete"]:
        raise Rejected("precondition_failed", "reference scan incomplete; nothing removed")
    guarded = {e["ref"]: e for e in evidence["images"] if e["in_protected_images_file"] or e["rollback_references"]}
    before_free = free_bytes()
    volumes_before = docker_lines(broker, ["docker", "volume", "ls", "-q"])
    used = used_image_ids(broker)
    results = []
    for ref, image_id in entries:
        if ref in guarded:
            results.append({"ref": ref, "status": "skipped_protected_or_rollback_record",
                            "rollback_references": guarded[ref]["rollback_references"],
                            "in_protected_images_file": guarded[ref]["in_protected_images_file"]})
            continue
        current = broker.runner(["docker", "image", "inspect", "--format", "{{.Id}}", "--", ref], 20)
        if current.exit != 0:
            results.append({"ref": ref, "status": "absent"})
            continue
        if current.output.strip() != image_id:
            results.append({"ref": ref, "status": "skipped_tag_moved", "now": current.output.strip()[:80]})
            continue
        if image_id in used:
            results.append({"ref": ref, "status": "skipped_in_use"})
            continue
        removed = broker.runner(["docker", "image", "rm", "--", ref], 120)  # never -f
        status = "error"
        if removed.exit == 0:
            status = "deleted" if "Deleted:" in removed.output else "untagged"
        results.append({"ref": ref, "status": status, "exit": removed.exit})
    if sorted(docker_lines(broker, ["docker", "volume", "ls", "-q"])) != sorted(volumes_before):
        raise Rejected("internal_error", "volume set changed during image removal")  # must never happen
    return {"results": results, "volumes_unchanged": True, "in_use_images_kept": len(used),
            "free_before_gib": round(before_free / 1024**3, 2), "free_after_gib": round(free_bytes() / 1024**3, 2)}


# ----------------------------------------------------------------------------- image reference evidence (#1782)
# Root-side search of the NEXOLAB release, recovery and backup records for each image of a manifest, so a
# removal list is reconciled against records the development account cannot read. Read-only and bounded.
REFERENCE_ROOTS = (
    Path("/etc/nexolab-storage"),
    Path("/etc/systemd/system"),
    Path("/home/nexolab/.config/systemd/user"),
    Path("/home/nexolab/nexolab-platform/.project"),
    Path("/home/nexolab/nexolab-platform/runtime/deployments"),
    Path("/home/nexolab/nexolab-platform/runtime/recovery"),
    Path("/home/nexolab/commander-workspaces"),
    Path("/var/lib/nexolab/version-management"),
    Path("/var/backups/nexolab"),
    Path("/opt/nexolab"),
)
PROTECTED_IMAGES_FILE = Path("/etc/nexolab-storage/protected-images")
REFERENCE_SKIP_DIRS = {"node_modules", ".git", ".next", "__pycache__", ".venv", "venv", ".cache", ".pytest_cache",
                       "image-context", "artifact", ".artifact.staging"}
REFERENCE_SUFFIXES = {".json", ".yaml", ".yml", ".env", ".txt", ".md", ".sh", ".conf", ".service", ".timer",
                      ".toml", ".ini", ".log", ".jsonl", ".py", ""}
REFERENCE_MAX_FILE = 4 * 1024 * 1024
REFERENCE_MAX_FILES = 150_000
REFERENCE_DEADLINE = 900.0
ROLLBACK_WORDS = re.compile(r"rollback|roll_back|previous|protected|recovery|restore|baseline|retain|keep", re.I)
# A reference inside a recovery package, backup or protection record is recovery context whatever the line says
# (#1789: the recovery catalog's compose referenced minio images on lines without any rollback word).
RECOVERY_PATH = re.compile(r"^/var/lib/nexolab/version-management/|^/var/backups/|/recovery[^/]*/|^/etc/nexolab-storage/")
# #1876 retention policy: the Stage 2 release tool renames the previous workspace to
# `nexolab-wp2c-stage2-<sha8>-archived-<UTC>` when it stages a newer release. Its previous/baseline records name the
# rollback target of the *older* release. They become history only after the replacement release is live and
# verified: the newest report in the active workspace must be an `execute` report newer than the archive, with
# outcome STAGE2_FRONTEND_GREEN and a recorded rollback image. Staging alone (an active directory without such a
# report), a rolled-back execute, or an explicit rollback keep every archived record as rollback context. The live
# rollback image itself is never downgraded. Stage 3 (backend) records are not affected (DR #1428).
ARCHIVED_STAGE_WORKSPACE = re.compile(
    r"^(?P<parent>.*/commander-workspaces)/(?P<active>nexolab-wp2c-stage2)-[0-9a-f]{8}-archived-"
    r"(?P<archived>\d{8}T\d{6})Z/")
STAGE2_REPORT = re.compile(r"(?P<kind>execute|rollback)-(?P<ts>\d{8}T\d{6})\d{6}Z\.json")


def verified_stage2_rollback(active: Path, archived_at: str) -> str | None:
    """Rollback image ID of a verified Stage 2 release newer than `archived_at`, else None."""
    reports = active / "reports"
    try:
        if active.is_symlink() or not active.is_dir() or reports.is_symlink() or not reports.is_dir():
            return None
        names = [m for m in (STAGE2_REPORT.fullmatch(n) for n in os.listdir(reports)) if m]
    except OSError:
        return None
    if not names:
        return None
    newest = max(names, key=lambda m: (m.group(0)[len(m.group("kind")) + 1:], m.group("kind")))
    if newest.group("kind") != "execute" or newest.group("ts") <= archived_at:
        return None
    try:
        fd = os.open(reports / newest.group(0), os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
        with os.fdopen(fd, "rb") as handle:
            report = json.loads(handle.read(REFERENCE_MAX_FILE))
    except (OSError, ValueError):
        return None
    if not isinstance(report, dict) or report.get("outcome") != "STAGE2_FRONTEND_GREEN":
        return None
    rollback = report.get("rollback")
    image_id = rollback.get("image_id") if isinstance(rollback, dict) else None
    if not (isinstance(image_id, str) and IMAGE_ID.fullmatch(image_id)):
        return None
    return image_id


def archived_history_guard(path: Path, cache: dict) -> str | None:
    """For a file in an archived Stage 2 workspace whose records are history: the live rollback image to keep."""
    match = ARCHIVED_STAGE_WORKSPACE.match(str(path))
    if not match:
        return None
    key = (match.group("parent"), match.group("active"), match.group("archived"))
    if key not in cache:
        cache[key] = verified_stage2_rollback(Path(key[0]) / key[1], key[2])
    return cache[key]


def protected_image_ids() -> set[str]:
    try:
        st = PROTECTED_IMAGES_FILE.lstat()
    except FileNotFoundError:
        return set()
    if not stat.S_ISREG(st.st_mode) or st.st_uid != 0 or st.st_mode & 0o022:
        raise Rejected("precondition_failed", f"{PROTECTED_IMAGES_FILE} is not a root-owned regular file")
    ids = set()
    for line in PROTECTED_IMAGES_FILE.read_text(encoding="utf-8", errors="replace").splitlines():
        line = line.split("#", 1)[0].strip()
        if IMAGE_ID.fullmatch(line):
            ids.add(line)
    return ids


def image_references(entries: list[tuple[str, str]], roots: tuple[Path, ...] = REFERENCE_ROOTS) -> dict:
    """Search bounded text records for full ID, 12-char ID, ref and tag of each image (never follows links)."""
    needles: dict[str, set[int]] = {}
    for index, (ref, image_id) in enumerate(entries):
        hex_id = image_id.split(":", 1)[1]
        for needle in (hex_id, hex_id[:12], ref, ref.rsplit(":", 1)[1]):
            if len(needle) >= 12:
                needles.setdefault(needle, set()).add(index)
    pattern = re.compile("|".join(re.escape(n) for n in sorted(needles, key=len, reverse=True)))
    # Counts are never capped; only the displayed evidence is (protective lines first), so archived-history or
    # plain hits can never crowd out a later rollback/recovery reference (#1876 review).
    found: list[list[dict]] = [[] for _ in entries]
    protective: list[list[dict]] = [[] for _ in entries]
    counts = [{"references": 0, "rollback": 0, "history": 0} for _ in entries]
    scanned, skipped_large, deadline = 0, 0, time.monotonic() + REFERENCE_DEADLINE
    complete = True
    history_cache: dict = {}
    for root in roots:
        if not root.is_dir() or root.is_symlink():
            continue
        for current, dirs, files in os.walk(root, followlinks=False):
            dirs[:] = sorted(d for d in dirs if d not in REFERENCE_SKIP_DIRS)
            for name in sorted(files):
                if scanned >= REFERENCE_MAX_FILES or time.monotonic() > deadline:
                    complete = False
                    break
                path = Path(current) / name
                if path.suffix.lower() not in REFERENCE_SUFFIXES:
                    continue
                try:
                    st = path.lstat()
                    if not stat.S_ISREG(st.st_mode):
                        continue
                    if st.st_size > REFERENCE_MAX_FILE:
                        skipped_large += 1
                        continue
                    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK)
                    with os.fdopen(fd, "rb") as handle:
                        data = handle.read(REFERENCE_MAX_FILE)
                except OSError:
                    continue
                scanned += 1
                if b"\0" in data[:4096]:
                    continue
                text = data.decode("utf-8", "replace")
                recovery_path = bool(RECOVERY_PATH.search(str(path)))
                live_rollback = None if recovery_path else archived_history_guard(path, history_cache)
                for line in text.splitlines():
                    hits = {i for match in pattern.finditer(line) for i in needles[match.group(0)]}
                    for i in hits:
                        history = live_rollback is not None and entries[i][1] != live_rollback
                        rollback_context = recovery_path or (not history and bool(ROLLBACK_WORDS.search(line)))
                        counts[i]["references"] += 1
                        counts[i]["rollback"] += rollback_context
                        counts[i]["history"] += history
                        target = protective[i] if rollback_context else found[i]
                        if len(target) < 40:
                            snippet, _ = redact(line.strip()[:240])
                            target.append({"path": str(path), "line": snippet, "recovery_path": recovery_path,
                                           "archived_history": history, "rollback_context": rollback_context})
            else:
                continue
            break
    protected = protected_image_ids()
    report = []
    for (ref, image_id), shown, guard, count in zip(entries, found, protective, counts):
        report.append({"ref": ref, "id": image_id, "references": count["references"],
                       "rollback_references": count["rollback"],
                       "archived_history_references": count["history"],
                       "in_protected_images_file": image_id in protected, "evidence": (guard + shown)[:40]})
    return {"images": report, "files_scanned": scanned, "skipped_large_files": skipped_large,
            "complete": complete, "roots": [str(r) for r in roots if r.is_dir()]}


def op_storage_image_references(broker: "Broker", args: dict) -> dict:
    """Read-only: reconcile a manifest against root-only release, recovery, backup and protection records."""
    manifest = read_inbox_json(broker, args["manifest_sha256"])
    images = manifest.get("images") if isinstance(manifest, dict) else None
    if not isinstance(images, list) or not 0 < len(images) <= MAX_MANIFEST_IMAGES:
        raise Rejected("precondition_failed", f"manifest needs 1..{MAX_MANIFEST_IMAGES} images")
    entries = []
    for item in images:
        ref, image_id = (item.get("ref"), item.get("id")) if isinstance(item, dict) else (None, None)
        if not (isinstance(ref, str) and IMAGE_REF.fullmatch(ref) and isinstance(image_id, str)
                and IMAGE_ID.fullmatch(image_id)):
            raise Rejected("precondition_failed", "manifest entry needs a NEXOLAB image ref and a sha256 id")
        entries.append((ref, image_id))
    result = image_references(entries)
    result["used_by_containers"] = sorted(set(i for _, i in entries) & used_image_ids(broker))
    return result


# ----------------------------------------------------------------------------- workspace retention (#1876)
# Superseded release/build workspaces of the owner account are the largest regenerable SSD consumer. The report is
# read-only; removal is owner-approved per hash-bound manifest (never grantable) and re-checks everything first:
# a NEXOLAB name outside the protected patterns, a real directory owned by the owner on the root filesystem, no
# reference from release, recovery, backup, systemd or project-state/doc records, no rollback/evidence reference from
# another workspace, and a size not above the approved one (+10 %); entries failing a check are skipped and
# reported, the rest are removed. Deletion runs as the owner (never root) in a
# bounded transient unit: `rm -r --one-file-system --preserve-root` (no -f, links are never followed).
WORKSPACE_NAME = re.compile(r"^nexolab-[A-Za-z0-9][A-Za-z0-9._-]{2,120}$")
PROTECTED_WORKSPACE = re.compile(
    r"recover|backup|evidence|rollback|baseline|protect|keep|retain|custody|\bdr\b|dr-|-dr|offdevice|key|secret|"
    r"^nexolab-platform$|^nexolab-wp2c-stage[23]$|^nexolab-p0-network$|^nexolab-external-stage$", re.I)
MAX_MANIFEST_WORKSPACES = 20
WORKSPACE_SIZE_TOLERANCE = 0.10
WORKSPACE_WALK_MAX = 500_000             # files per workspace; a larger tree is reported incomplete (never eligible)


def project_record_roots(broker: "Broker") -> tuple[Path, ...]:
    """The development checkout's state and runbooks: evidence named there keeps its workspace."""
    checkout = inbox_dir(broker).parent / "nexolab-platform"
    return (checkout / ".project", checkout / "docs")


def workspaces_root(broker: "Broker") -> Path:
    _user, home, _gid = deploy_account(broker)
    return home / "commander-workspaces"


def tree_bytes(path: Path, budget: list[int]) -> tuple[int, float, bool]:
    """Allocated bytes and newest mtime of a tree on one filesystem, never following links; False if the budget ran out."""
    root_dev = path.lstat().st_dev
    total, newest = 0, 0.0
    for current, dirs, files in os.walk(path, followlinks=False):
        keep = []
        for d in dirs:
            try:
                st = (Path(current) / d).lstat()
            except OSError:
                continue
            if stat.S_ISDIR(st.st_mode) and st.st_dev == root_dev:
                keep.append(d)
                total += st.st_blocks * 512
        dirs[:] = keep
        for name in files:
            budget[0] -= 1
            if budget[0] <= 0:
                return total, newest, False
            try:
                st = (Path(current) / name).lstat()
            except OSError:
                continue
            total += st.st_blocks * 512
            newest = max(newest, st.st_mtime)
    return total, newest, True


def workspace_references(names: list[str], root: Path, extra: tuple[Path, ...] = (),
                         own: dict[str, str] | None = None, soft: tuple[Path, ...] = ()) -> dict[str, dict]:
    """References to each workspace name from records outside that workspace (links never followed).

    Counts are never capped (only the displayed evidence is), and records above the per-file read size are
    streamed completely; any hit in such a record counts as protective. An incomplete scan raises (fail closed)."""
    found: dict[str, dict] = {n: {"references": 0, "protective": 0, "evidence": []} for n in names}
    if not names:
        return found
    pattern = re.compile("|".join(re.escape(n) + r"(?![A-Za-z0-9._-])" for n in sorted(names, key=len, reverse=True)))
    overlap = max(len(n) for n in names) + 1
    scanned, deadline = 0, time.monotonic() + REFERENCE_DEADLINE

    def inside_own(target: str, path: Path) -> bool:
        """A record inside the candidate path itself does not protect that path (#1428 sub-path removal)."""
        prefix = (own or {}).get(target)
        if not prefix:
            return False
        prefix = prefix.rstrip("/")
        return str(path) == prefix or str(path).startswith(prefix + "/")

    def hit(target: str, path: Path, line: str, protective: bool) -> None:
        entry = found[target]
        entry["references"] += 1
        entry["protective"] += protective
        if len(entry["evidence"]) < 20 and (protective or len(entry["evidence"]) < 10):
            snippet, _ = redact(line.strip()[:200])
            entry["evidence"].append({"path": str(path), "line": snippet, "protective": protective})

    for base in REFERENCE_ROOTS + extra:
        if not base.is_dir() or base.is_symlink():
            continue
        def walk_error(error: OSError) -> None:
            if isinstance(error, FileNotFoundError):
                return                      # vanished during the walk: it can no longer hold a reference
            raise Rejected("precondition_failed", f"workspace reference scan incomplete ({error.strerror}); "
                                                  "nothing changed")

        for current, dirs, files in os.walk(base, followlinks=False, onerror=walk_error):
            dirs[:] = sorted(d for d in dirs if d not in REFERENCE_SKIP_DIRS)
            for name in sorted(files):
                if scanned >= REFERENCE_MAX_FILES or time.monotonic() > deadline:
                    raise Rejected("precondition_failed", "workspace reference scan incomplete; nothing changed")
                path = Path(current) / name
                if path.suffix.lower() not in REFERENCE_SUFFIXES:
                    continue
                in_workspaces = str(path).startswith(str(root) + "/")
                inside = str(path)[len(str(root)) + 1:].split("/", 1)[0] if in_workspaces else None
                # a record inside a recovery path or a protected workspace protects whatever its line says
                # `soft` roots (inbox ZIP scan: release-history docs in the dev checkout) protect like workspace
                # records: only through rollback/evidence/receipt/report words on the line
                in_soft = any(str(path).startswith(str(s) + "/") for s in soft)
                record_protects = (not in_workspaces and not in_soft) or bool(RECOVERY_PATH.search(str(path))) \
                    or bool(re.search(r"/recover[^/]*/", str(path))) \
                    or bool(inside and PROTECTED_WORKSPACE.search(inside))
                try:
                    st = path.lstat()
                    if not stat.S_ISREG(st.st_mode):
                        continue
                    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK)
                except FileNotFoundError:
                    continue                        # vanished during the walk
                except OSError as error:
                    raise Rejected("precondition_failed", f"workspace reference scan could not read {path.name} "
                                                          f"({error.strerror}); nothing changed") from None
                scanned += 1
                try:
                    handle = os.fdopen(fd, "rb")
                except OSError:
                    os.close(fd)
                    raise
                with handle:
                    try:
                        if st.st_size <= REFERENCE_MAX_FILE:
                            data = handle.read(REFERENCE_MAX_FILE)
                            if b"\0" in data[:4096]:
                                continue
                            for line in data.decode("utf-8", "replace").splitlines():
                                for match in pattern.finditer(line):
                                    if (own is not None or match.group(0) != inside) \
                                            and not inside_own(match.group(0), path):
                                        hit(match.group(0), path, line,
                                            record_protects or bool(ROLLBACK_WORDS.search(line))
                                            or bool(re.search(r"evidence|receipt|report", line, re.I)))
                            continue
                        tail = ""                         # oversized record: stream it completely
                        seen: set[str] = set()
                        while True:
                            if time.monotonic() > deadline:
                                raise Rejected("precondition_failed", "workspace reference scan incomplete; nothing changed")
                            chunk = handle.read(1024 * 1024)
                            if not chunk:
                                break
                            text = tail + chunk.decode("utf-8", "replace")
                            for match in pattern.finditer(text):
                                if (own is not None or match.group(0) != inside) \
                                        and not inside_own(match.group(0), path):
                                    seen.add(match.group(0))
                            tail = text[-overlap:]
                        for target in seen:
                            hit(target, path, f"<record larger than {REFERENCE_MAX_FILE} bytes names {target}>", True)
                    except OSError as error:
                        raise Rejected("precondition_failed", f"workspace reference scan could not read {path.name} "
                                                              f"({error.strerror}); nothing changed") from None
    return found


def workspace_entry(root: Path, name: str, uid: int) -> tuple[Path, os.stat_result]:
    if not WORKSPACE_NAME.fullmatch(name) or PROTECTED_WORKSPACE.search(name):
        raise Rejected("precondition_failed", f"workspace name not eligible: {name}")
    path = root / name
    try:
        st = path.lstat()
    except FileNotFoundError:
        raise Rejected("precondition_failed", f"workspace not found: {name}") from None
    if not stat.S_ISDIR(st.st_mode):
        raise Rejected("precondition_failed", f"not a real directory: {name}")
    if st.st_uid != uid or st.st_dev != root.lstat().st_dev:
        raise Rejected("precondition_failed", f"not owned by the owner on the workspace filesystem: {name}")
    return path, st


def op_storage_workspace_report(broker: "Broker", _args: dict) -> dict:
    """Read-only dry run: size, age, protection class and references of every Commander workspace."""
    root = workspaces_root(broker)
    if not root.is_dir() or root.is_symlink():
        raise Rejected("precondition_failed", f"{root} missing")
    rows, names = [], []
    for entry in sorted(root.iterdir()):
        name = entry.name
        try:
            st = entry.lstat()
        except OSError:
            continue
        if not stat.S_ISDIR(st.st_mode):
            continue
        nexolab = bool(WORKSPACE_NAME.fullmatch(name))
        size, newest, complete = tree_bytes(entry, [WORKSPACE_WALK_MAX]) if nexolab else (0, 0.0, True)
        rows.append({"name": name if nexolab else "<non-nexolab-workspace>", "bytes": size, "complete": complete,
                     "newest_mtime": int(newest),
                     "class": "other" if not nexolab else ("protected" if PROTECTED_WORKSPACE.search(name)
                                                           else "candidate")})
        if nexolab:
            names.append(name)
    refs = workspace_references(names, root, project_record_roots(broker))
    for row in rows:
        r = refs.get(row["name"], {"references": 0, "protective": 0, "evidence": []})
        row["references"] = r["references"]
        row["protective_references"] = r["protective"]
        row["evidence"] = [e for e in r["evidence"] if e["protective"]][:5] or r["evidence"][:5]
        if row["class"] == "candidate" and (row["protective_references"] or not row["complete"]):
            row["class"] = "referenced"
    eligible = [r for r in rows if r["class"] == "candidate"]
    return {"root": str(root), "workspaces": rows, "eligible": len(eligible),
            "eligible_bytes": sum(r["bytes"] for r in eligible), "free_bytes": free_bytes(),
            "note": "candidates still need an owner-approved manifest (storage.remove-workspaces)"}


def op_storage_remove_workspaces(broker: "Broker", args: dict) -> dict:
    """Owner-approved: remove the exact superseded workspaces of a hash-bound inbox manifest, as the owner."""
    manifest = read_inbox_json(broker, args["manifest_sha256"])
    items = manifest.get("workspaces") if isinstance(manifest, dict) else None
    if not isinstance(items, list) or not 0 < len(items) <= MAX_MANIFEST_WORKSPACES:
        raise Rejected("precondition_failed", f"manifest needs 1..{MAX_MANIFEST_WORKSPACES} workspaces")
    user, home, _gid = deploy_account(broker)
    import pwd
    uid = pwd.getpwnam(user).pw_uid
    root = home / "commander-workspaces"
    if not root.is_dir() or root.is_symlink():
        raise Rejected("precondition_failed", f"{root} missing")
    entries = []
    for item in items:
        name, approved = (item.get("name"), item.get("bytes")) if isinstance(item, dict) else (None, None)
        if not isinstance(name, str) or not isinstance(approved, int) or approved <= 0:
            raise Rejected("precondition_failed", "manifest entry needs a workspace name and its bytes")
        path, _st = workspace_entry(root, name, uid)
        entries.append((name, approved, path))
    if len({n for n, _, _ in entries}) != len(entries):
        raise Rejected("precondition_failed", "duplicate workspace in manifest")
    refs = workspace_references([n for n, _, _ in entries], root, project_record_roots(broker))
    before = free_bytes()
    results = []
    for name, approved, path in entries:
        if refs[name]["protective"]:
            results.append({"name": name, "status": "skipped_referenced",
                            "protective_references": refs[name]["protective"],
                            "references": [e for e in refs[name]["evidence"] if e["protective"]][:5]})
            continue
        size, _newest, complete = tree_bytes(path, [WORKSPACE_WALK_MAX])
        if not complete or size > approved * (1 + WORKSPACE_SIZE_TOLERANCE):
            results.append({"name": name, "status": "skipped_larger_than_approved", "bytes": size,
                            "approved": approved, "complete": complete})
            continue
        workspace_entry(root, name, uid)    # re-check immediately before removal
        done = run_as_owner(broker, user, ["/usr/bin/rm", "-r", "--one-file-system", "--preserve-root", "--",
                                           str(path)], 1800)
        removed = not path.exists()
        results.append({"name": name, "status": "removed" if removed else "error", "bytes": size,
                        "exit": done.exit, "timed_out": done.timed_out})
        if not removed:
            break                           # stop at the first failure; later entries stay untouched
    return {"removed": results, "free_before": before, "free_after": free_bytes()}


# ----------------------------------------------------------------------------- workspace tree and paths (DR space)
# Inside one Commander workspace (also a protected one such as the owner's `nexolab-platform` checkout):
# `storage.workspace-tree` (read) measures the children of a sub-path with lstat() only and classifies each by its
# git state; `storage.remove-workspace-paths` (approved, never grantable) removes exact sub-paths of a hash-bound
# manifest. A path is removable only if git reports it ignored or untracked, it holds no tracked or modified file
# and no nested repository, its name is not a recovery/evidence/backup/rollback/key name, no record outside it
# names it (a generic regenerable name such as `node_modules` is exempt from the name scan but must be ignored by
# git), and its size is within the approved bytes (+10 %). Deletion runs as the owner: `rm -r --one-file-system`.
TREE_PATH = re.compile(r"^$|^[A-Za-z0-9._@+-]{1,200}(/[A-Za-z0-9._@+-]{1,200}){0,7}$")
TREE_MAX_ROWS = 400
REGENERABLE_DIR = re.compile(r"^(node_modules|\.next|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.venv|"
                             r"venv|\.turbo|coverage|playwright-report|test-results|\.cache|\.parcel-cache)$")
GIT_BIN = "/usr/bin/git"
GIT_SAFE = ["-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-c", "core.hooksPath=/dev/null"]
MAX_MANIFEST_PATHS = 40


def workspace_subpath(root: Path, workspace: str, rel: str, uid: int) -> tuple[Path, Path]:
    """(workspace dir, target) with every component a real, owner-owned entry on the workspace filesystem."""
    if not WORKSPACE_NAME.fullmatch(workspace):
        raise Rejected("precondition_failed", f"workspace name not eligible: {workspace}")
    if not TREE_PATH.fullmatch(rel) or any(p in (".", "..", ".git") for p in rel.split("/") if p):
        raise Rejected("invalid_argument", "path must be a plain relative path without '.', '..' or '.git'")
    device = root.lstat().st_dev
    parts = [workspace] + [p for p in rel.split("/") if p]
    current = root
    for index, part in enumerate(parts):
        current = current / part
        try:
            st = current.lstat()
        except FileNotFoundError:
            raise Rejected("precondition_failed", f"not found: {workspace}/{rel}") from None
        last = index == len(parts) - 1
        if stat.S_ISLNK(st.st_mode) or not (stat.S_ISDIR(st.st_mode) or (last and stat.S_ISREG(st.st_mode))):
            raise Rejected("precondition_failed", f"not a real directory or file: {current.name}")
        if st.st_uid != uid or st.st_dev != device:
            raise Rejected("precondition_failed", f"not owned by the owner on the workspace filesystem: {current.name}")
    return root / workspace, current


def git_lines(broker: "Broker", user: str, repo: Path, args: list[str]) -> list[str] | None:
    """NUL-separated output of a fixed read-only git command as the owner; None when `repo` is not a repository."""
    if not (repo / ".git").exists():
        return None
    result = run_as_owner(broker, user, [GIT_BIN, *GIT_SAFE, "-C", str(repo), *args], 300)
    if result.exit != 0 or result.truncated or result.timed_out:
        raise Rejected("precondition_failed", f"git {args[0]} failed or was truncated (exit {result.exit}); nothing changed")
    return [item for item in result.output.split("\0") if item]


def git_status_map(broker: "Broker", user: str, repo: Path, rel: str) -> dict[str, str] | None:
    """path -> porcelain XY code under `rel` (ignored and untracked directories collapsed)."""
    items = git_lines(broker, user, repo, ["--no-optional-locks", "status", "--porcelain=v1", "-z",
                                           "--ignored=traditional", "--untracked-files=normal", "--", rel or "."])
    if items is None:
        return None
    codes: dict[str, str] = {}
    skip = False
    for item in items:
        if skip:                                   # the source path of a rename/copy entry
            skip = False
            continue
        code, path = item[:2], item[3:]
        codes[path.rstrip("/")] = code
        skip = code[0] in "RC"
    return codes


def git_class(rel: str, codes: dict[str, str] | None, tracked: set[str]) -> str:
    if codes is None:
        return "not_a_repository"
    for path, code in codes.items():
        if code == "!!" and (rel == path or rel.startswith(path + "/")):
            return "ignored"
    for path, code in codes.items():
        if code == "??" and (rel == path or rel.startswith(path + "/")):
            return "untracked"
    if any(code not in ("!!", "??") and (path == rel or path.startswith(rel + "/")) for path, code in codes.items()):
        return "modified"
    return "tracked" if rel in tracked else "contains_ignored_or_untracked"


def tree_usage(path: Path, budget: list[int]) -> dict:
    """Allocated bytes counting each inode once, and the bytes a removal would actually free: an inode is
    freeable only when all of its hard links are inside `path` (#1428: the 2026-11-23 dedupe hard-linked
    archives across directories, so a plain sum overstates what deleting one copy returns)."""
    st0 = path.lstat()
    if not stat.S_ISDIR(st0.st_mode):
        return {"bytes": st0.st_blocks * 512, "freeable_bytes": st0.st_blocks * 512 if st0.st_nlink <= 1 else 0,
                "shared_bytes": 0 if st0.st_nlink <= 1 else st0.st_blocks * 512, "complete": True,
                "newest_mtime": int(st0.st_mtime)}
    seen: dict[tuple[int, int], list[int]] = {}
    total, newest = 0, 0.0
    for current, dirs, files in os.walk(path, followlinks=False):
        keep = []
        for d in dirs:
            try:
                st = (Path(current) / d).lstat()
            except OSError:
                continue
            if stat.S_ISDIR(st.st_mode) and st.st_dev == st0.st_dev:
                keep.append(d)
                total += st.st_blocks * 512
        dirs[:] = keep
        for name in files:
            budget[0] -= 1
            if budget[0] <= 0:
                return {"bytes": total, "freeable_bytes": None, "shared_bytes": None, "complete": False,
                        "newest_mtime": int(newest)}
            try:
                st = (Path(current) / name).lstat()
            except OSError:
                continue
            newest = max(newest, st.st_mtime)
            key = (st.st_dev, st.st_ino)
            if key in seen:
                seen[key][1] += 1
                continue
            seen[key] = [st.st_blocks * 512, 1, st.st_nlink]
            total += st.st_blocks * 512
    shared = sum(b for b, inside, links in seen.values() if inside < links)
    return {"bytes": total, "freeable_bytes": total - shared, "shared_bytes": shared, "complete": True,
            "newest_mtime": int(newest)}


EVIDENCE_FILE = re.compile(r"evidence|receipt|rollback|recover|backup|custody|baseline|\.(key|pem)$", re.I)


def is_repository_root(path: Path) -> bool:
    """A checkout (`.git` directory or file) or a bare repository (HEAD file with objects/ and refs/)."""
    return os.path.lexists(path / ".git") or ((path / "HEAD").is_file() and (path / "objects").is_dir()
                                               and (path / "refs").is_dir())


def subtree_safety(path: Path, budget: list[int]) -> dict:
    """Complete scan of everything below a removal candidate (#1906 review): nested repositories (`.git` as a
    directory or a file, i.e. worktrees and absorbed submodules), protected descendant directory names and
    evidence/key file names. An exhausted budget is reported incomplete, which refuses removal."""
    nested, protected = False, []
    if not path.is_dir() or path.is_symlink():
        return {"complete": True, "nested_repository": False, "protected_descendants": []}
    for current, dirs, files in os.walk(path, followlinks=False):
        here = Path(current)
        if ".git" in dirs or ".git" in files or ("HEAD" in files and {"objects", "refs"} <= set(dirs)):
            nested = True                    # checkout, worktree/submodule (.git file) or bare repository root
        dirs[:] = [d for d in dirs if d != ".git" and not (here / d).is_symlink()]
        for name in dirs:
            if (PROTECTED_WORKSPACE.search(name) or EVIDENCE_FILE.search(name)) and len(protected) < 10:
                protected.append(str((here / name).relative_to(path)))
        for name in files:
            budget[0] -= 1
            if budget[0] <= 0:
                return {"complete": False, "nested_repository": nested, "protected_descendants": protected}
            if EVIDENCE_FILE.search(name) and len(protected) < 10:
                protected.append(str((here / name).relative_to(path)))
    return {"complete": True, "nested_repository": nested, "protected_descendants": protected}


def tree_hints(path: Path) -> dict:
    """Name-level hints of a child: recovery-like, regenerable, nested repository, protected descendants, largest
    file suffixes (the suffix tally is sampled; the safety scan is complete or says it is not)."""
    suffixes: dict[str, int] = collections.Counter()
    if path.is_dir() and not path.is_symlink():
        budget = 20_000
        for current, dirs, files in os.walk(path, followlinks=False):
            dirs[:] = [d for d in dirs if d != ".git" and not (Path(current) / d).is_symlink()]
            for name in files:
                budget -= 1
                if budget <= 0:
                    break
                try:
                    st = (Path(current) / name).lstat()
                except OSError:
                    continue
                suffixes[Path(name).suffix.lower() or "<none>"] += st.st_blocks * 512
            if budget <= 0:
                break
    safety = subtree_safety(path, [WORKSPACE_WALK_MAX])
    return {"recovery_like": bool(PROTECTED_WORKSPACE.search(path.name) or EVIDENCE_FILE.search(path.name)),
            "regenerable_name": bool(REGENERABLE_DIR.fullmatch(path.name)),
            "nested_repository": safety["nested_repository"],
            "protected_descendants": safety["protected_descendants"],
            "safety_scan_complete": safety["complete"],
            "largest_suffixes": [[s, b] for s, b in suffixes.most_common(5)]}


def op_storage_workspace_tree(broker: "Broker", args: dict) -> dict:
    """Read-only: sizes, git state and hints of the children of one sub-path of a Commander workspace."""
    user, home, _gid = deploy_account(broker)
    import pwd
    uid = pwd.getpwnam(user).pw_uid
    root = home / "commander-workspaces"
    repo, target = workspace_subpath(root, args["workspace"], args["path"], uid)
    if not target.is_dir():
        raise Rejected("precondition_failed", "path is not a directory")
    rel = args["path"].strip("/")
    codes = git_status_map(broker, user, repo, rel)
    listed = git_lines(broker, user, repo, ["ls-tree", "-z", "--name-only", "HEAD", "--", (rel + "/") if rel else "."])
    tracked = {p.rstrip("/") for p in (listed or [])}
    rows = []
    for child in sorted(target.iterdir())[:TREE_MAX_ROWS]:
        try:
            st = child.lstat()
        except OSError:
            continue
        child_rel = f"{rel}/{child.name}" if rel else child.name
        if stat.S_ISLNK(st.st_mode):
            rows.append({"path": child_rel, "kind": "symlink", "bytes": 0})
            continue
        usage = tree_usage(child, [WORKSPACE_WALK_MAX])
        rows.append({"path": child_rel, "kind": "dir" if stat.S_ISDIR(st.st_mode) else "file", **usage,
                     "git": git_class(child_rel, codes, tracked), **tree_hints(child)})
    rows.sort(key=lambda r: -r["bytes"])
    changed = sorted(p for p, c in (codes or {}).items() if c not in ("!!", "??"))
    return {"workspace": args["workspace"], "path": rel, "rows": rows, "free_bytes": free_bytes(),
            "freeable_bytes_ignored_or_untracked": sum(r.get("freeable_bytes") or 0 for r in rows
                                                       if r.get("git") in ("ignored", "untracked")),
            "uncommitted_tracked_changes": changed[:100], "uncommitted_count": len(changed),
            "note": "removal needs an owner-approved manifest (storage.remove-workspace-paths)"}


def path_references(names: dict[str, Path], root: Path, extra: tuple[Path, ...]) -> dict[str, dict]:
    """References to each distinctive base name from records outside its own path (fail closed, as workspaces)."""
    return workspace_references(sorted(names), root, extra, own={n: str(p) for n, p in names.items()})


def op_storage_remove_workspace_paths(broker: "Broker", args: dict) -> dict:
    """Owner-approved: remove exact ignored/untracked sub-paths of one workspace from a hash-bound manifest."""
    manifest = read_inbox_json(broker, args["manifest_sha256"])
    if not isinstance(manifest, dict) or not isinstance(manifest.get("workspace"), str):
        raise Rejected("precondition_failed", "manifest needs a workspace and paths")
    items = manifest.get("paths")
    if not isinstance(items, list) or not 0 < len(items) <= MAX_MANIFEST_PATHS:
        raise Rejected("precondition_failed", f"manifest needs 1..{MAX_MANIFEST_PATHS} paths")
    user, home, _gid = deploy_account(broker)
    import pwd
    uid = pwd.getpwnam(user).pw_uid
    root = home / "commander-workspaces"
    workspace = manifest["workspace"]
    entries = []
    for item in items:
        rel, approved = (item.get("path"), item.get("bytes")) if isinstance(item, dict) else (None, None)
        if not isinstance(rel, str) or not rel or not isinstance(approved, int) or approved <= 0:
            raise Rejected("precondition_failed", "manifest entry needs a path and its bytes")
        _repo, target = workspace_subpath(root, workspace, rel, uid)
        entries.append((rel.strip("/"), approved, target))
    repo = root / workspace
    rels = [r for r, _, _ in entries]
    if len(set(rels)) != len(rels) or any(a != b and b.startswith(a + "/") for a in rels for b in rels):
        raise Rejected("precondition_failed", "duplicate or nested paths in manifest")
    names = [target.name for _, _, target in entries if not REGENERABLE_DIR.fullmatch(target.name)]
    if len(set(names)) != len(names):
        # references and self-exclusions are keyed by base name: two candidates sharing one could hide a record
        # inside one that protects the other (#1906 review), so such a manifest is refused as a whole
        raise Rejected("precondition_failed", "two manifest paths share a base name; list them in separate manifests")
    distinctive = {target.name: target for rel, _, target in entries if not REGENERABLE_DIR.fullmatch(target.name)}
    refs = path_references(distinctive, root, project_record_roots(broker)) if distinctive else {}
    before = free_bytes()
    results = []
    for rel, approved, target in entries:
        row = {"path": rel}
        codes = git_status_map(broker, user, repo, rel)
        state = git_class(rel, codes, set())
        tracked_inside = git_lines(broker, user, repo, ["ls-files", "-z", "--cached", "--", rel]) if codes is not None else []
        safety = subtree_safety(target, [WORKSPACE_WALK_MAX])
        regenerable_ignored = bool(REGENERABLE_DIR.fullmatch(target.name)) and state == "ignored"
        reason = None
        if codes is None:
            reason = "not_a_repository"
        elif tracked_inside:
            reason = "contains_tracked_files"
        elif state not in ("ignored", "untracked"):
            reason = f"git_{state}"
        elif any(PROTECTED_WORKSPACE.search(part) or EVIDENCE_FILE.search(part) for part in rel.split("/")):
            reason = "recovery_like_name"
        elif any(is_repository_root(repo.joinpath(*rel.split("/")[:depth])) for depth in range(1, len(rel.split("/")))):
            reason = "inside_nested_repository"     # an ancestor is its own checkout (#1906 review)
        elif not safety["complete"]:
            reason = "safety_scan_incomplete"
        elif safety["nested_repository"]:
            reason = "nested_repository"
        elif safety["protected_descendants"] and not regenerable_ignored:
            reason = "protected_descendant"
            row["protected_descendants"] = safety["protected_descendants"]
        elif target.name in refs and refs[target.name]["protective"]:
            reason = "referenced"
            row["references"] = [e for e in refs[target.name]["evidence"] if e["protective"]][:5]
        elif REGENERABLE_DIR.fullmatch(target.name) and state != "ignored":
            reason = "regenerable_name_not_ignored"
        if reason:
            results.append({**row, "status": f"skipped_{reason}"})
            continue
        usage = tree_usage(target, [WORKSPACE_WALK_MAX])   # same inode-deduplicated measure as the inventory
        size, complete = usage["bytes"], usage["complete"]
        if not complete or size > approved * (1 + WORKSPACE_SIZE_TOLERANCE):
            results.append({**row, "status": "skipped_larger_than_approved", "bytes": size, "approved": approved,
                            "complete": complete})
            continue
        workspace_subpath(root, workspace, rel, uid)    # re-check immediately before removal
        done = run_as_owner(broker, user, ["/usr/bin/rm", "-r", "--one-file-system", "--preserve-root", "--",
                                           str(target)], 1800)
        removed = not os.path.lexists(target)
        results.append({**row, "status": "removed" if removed else "error", "bytes": size, "git": state,
                        "exit": done.exit, "timed_out": done.timed_out})
        if not removed:
            break
    return {"workspace": workspace, "removed": results, "free_before": before, "free_after": free_bytes()}


# ----------------------------------------------------------------------------- inbox release artifacts (#1428 space)
# Release ZIPs in the operator inbox are build inputs, not rollback state: LAN rollback uses the Stage 2 image and
# workspace, HTTPS rollback the release directory under /opt. A ZIP is still kept when its release is live on LAN or
# :3105, is the LAN Stage 2 rollback target, is in the top two entries of the HTTPS release stack, is in the stack
# while its /opt release directory is missing (the ZIP would be the only copy), or when a production, recovery,
# backup or workspace record on the Pi names its hash. Removal: owner-approved, hash-bound manifest, ZIP content
# re-hashed immediately before `rm -f` of that one file, run as the inbox owner (never a directory, never -r).
INBOX_ZIP = re.compile(r"^([0-9a-f]{64})\.zip$")
HTTPS_STATE_FILE = Path("/var/lib/nexolab-https-frontend-release/state.json")
HTTPS_RELEASES = Path("/opt/nexolab-external/releases")
MAX_MANIFEST_ARTIFACTS = 10
CI_MIN_REMAINING_SECONDS = 6 * 3600   # retention policy step 3: older ZIPs only while the CI artifact is downloadable
ZIP_MEMBER_MAX = 4096


def file_sha256(path: Path) -> str:
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    digest = hashlib.sha256()
    with os.fdopen(fd, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def zip_identity(path: Path) -> dict:
    """Source commit, build id and channel recorded inside a frontend release ZIP (small members only)."""
    import zipfile
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    out = {"source": None, "build": None, "channel": None}
    with os.fdopen(fd, "rb") as handle, zipfile.ZipFile(handle) as archive:
        def member(name: str) -> str | None:
            try:
                info = archive.getinfo(name)
            except KeyError:
                return None
            if info.file_size > ZIP_MEMBER_MAX:
                return None
            return archive.read(info).decode("utf-8", "replace")
        source, build, contract = (member("frontend-source-sha.txt"), member("frontend-build-id.txt"),
                                   member("frontend-runtime-contract.txt"))
    if source and SOURCE_SHA.fullmatch(source.strip()):
        out["source"] = source.strip()
    if build and BUILD_ID.fullmatch(build.strip()):
        out["build"] = build.strip()
    if contract:
        out["channel"] = "https" if "external_https_stage=true" in contract else "lan"
    return out


HTTPS_LIVE_IDENTITY = "http://127.0.0.1:3105/api/runtime-identity"


def https_stack(broker: "Broker") -> list[tuple[str, str]] | None:
    """The HTTPS release stack, cross-checked with the live :3105 identity (#1911 review): without a state file the
    live identity is the stack (base configuration, as the tool's load_stack()); a pending transition, a live
    identity that differs from the stack top, or anything unreadable makes the stack unknown (fail closed)."""
    result = broker.runner(["curl", "-s", "-m", "5", HTTPS_LIVE_IDENTITY], 10)
    try:
        data = json.loads(result.output)
        live = (data.get("source_commit"), data.get("build_id"))
    except (ValueError, AttributeError):
        return None
    if not all(isinstance(v, str) for v in live):
        return None
    if (HTTPS_STATE_FILE.parent / "transition.json").exists():
        return None
    try:
        state = json.loads(HTTPS_STATE_FILE.read_text(encoding="utf-8"))
        stack = [(e["source"], e["build"]) for e in state["stack"]]
    except FileNotFoundError:
        return [live]
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return stack if stack and stack[-1] == live else None


def lan_rollback_identity(home: Path) -> tuple[str, str] | None:
    """Rollback source/build recorded by the newest GREEN execute of the active Stage 2 workspace."""
    reports = home / STAGE2_WORKSPACE / "reports"
    try:
        names = sorted(n for n in os.listdir(reports) if STAGE2_REPORT.fullmatch(n) and n.startswith("execute-"))
        report = json.loads((reports / names[-1]).read_text(encoding="utf-8")) if names else {}
        rollback = report.get("rollback") or {}
        source, build = rollback.get("source"), rollback.get("build_id")
    except (OSError, ValueError, AttributeError):
        return None
    # no completed execute yet (e.g. right after prepare archived the live workspace): unknown, fail closed
    return (source, build) if isinstance(source, str) and isinstance(build, str) else None


def inbox_rows(broker: "Broker", only: set[str] | None = None) -> list[dict]:
    _user, home, _gid = deploy_account(broker)
    inbox = inbox_dir(broker)
    stack = https_stack(broker)
    lan_live = lan_dashboard_build(broker)
    lan_rollback = lan_rollback_identity(home)
    rows = []
    for entry in sorted(inbox.iterdir()):
        match = INBOX_ZIP.fullmatch(entry.name)
        if not match or (only is not None and match.group(1) not in only):
            continue
        sha = match.group(1)
        st = entry.lstat()
        row = {"sha256": sha, "bytes": st.st_size, "keep": []}
        if not stat.S_ISREG(st.st_mode):
            row["keep"].append("not_a_regular_file")
            rows.append(row)
            continue
        if file_sha256(entry) != sha:
            row["keep"].append("content_differs_from_name")
            rows.append(row)
            continue
        try:
            row.update(zip_identity(entry))
        except Exception:  # noqa: BLE001 - an unreadable artifact is never a candidate
            row["keep"].append("unreadable_zip")
        identity = (row.get("source"), row.get("build"))
        if None in identity:
            row["keep"].append("unknown_identity")
        if lan_live is None:
            row["keep"].append("lan_live_unknown")       # gateway unreachable: never guess (#1911 review)
        elif row.get("build") == lan_live:
            row["keep"].append("lan_live")
        if lan_rollback is None:
            row["keep"].append("lan_rollback_unknown")
        elif identity == tuple(lan_rollback):
            row["keep"].append("lan_rollback_target")
        if stack is None:
            row["keep"].append("https_stack_unreadable")
        elif identity in stack:
            position = len(stack) - max(i for i, entry in enumerate(stack) if entry == identity)   # latest occurrence
            row["https_stack_position_from_top"] = position
            release_dir = HTTPS_RELEASES / f"{identity[0]}-https-{identity[1]}"
            row["https_release_dir_present"] = release_dir.is_dir()
            if position <= 2 or identity in stack[-2:]:
                row["keep"].append("https_live_or_rollback")
            elif not release_dir.is_dir():
                row["keep"].append("https_stack_without_release_dir")
        rows.append(row)
    shas = [r["sha256"] for r in rows if not r["keep"]]
    names = shas + [f"{sha}.zip" for sha in shas]          # bare hash and the file name in a path (#1911 review)
    roots = project_record_roots(broker)
    refs = workspace_references(names, workspaces_root(broker), roots, soft=roots) if shas else {}
    for row in rows:
        found = [refs[n] for n in (row["sha256"], f"{row['sha256']}.zip") if n in refs]
        if found:
            row["production_references"] = sum(r["references"] for r in found)
            row["evidence"] = [e for r in found for e in r["evidence"] if e["protective"]][:5]
            if any(r["protective"] for r in found):
                row["keep"].append("referenced_by_production_record")
        row["class"] = "keep" if row["keep"] else "candidate"
    return rows


def op_storage_inbox_report(broker: "Broker", _args: dict) -> dict:
    """Read-only: every release ZIP in the inbox with its identity, rollback role and Pi record references."""
    rows = inbox_rows(broker)
    return {"artifacts": rows, "candidates": sum(r["class"] == "candidate" for r in rows),
            "candidate_bytes": sum(r["bytes"] for r in rows if r["class"] == "candidate"), "free_bytes": free_bytes(),
            "note": "removal needs an owner-approved manifest (storage.remove-inbox-artifacts)"}


def op_storage_remove_inbox_artifacts(broker: "Broker", args: dict) -> dict:
    """Owner-approved: remove exact candidate release ZIPs of a hash-bound manifest from the inbox."""
    manifest = read_inbox_json(broker, args["manifest_sha256"])
    items = manifest.get("artifacts") if isinstance(manifest, dict) else None
    if not isinstance(items, list) or not 0 < len(items) <= MAX_MANIFEST_ARTIFACTS:
        raise Rejected("precondition_failed", f"manifest needs 1..{MAX_MANIFEST_ARTIFACTS} artifacts")
    wanted: dict[str, tuple[str, str]] = {}
    ci_ok: dict[str, bool] = {}
    for item in items:
        sha, source, build = ((item.get("sha256"), item.get("source"), item.get("build")) if isinstance(item, dict)
                              else (None, None, None))
        if not (isinstance(sha, str) and SHA256.fullmatch(sha) and isinstance(source, str)
                and SOURCE_SHA.fullmatch(source) and isinstance(build, str) and BUILD_ID.fullmatch(build)):
            raise Rejected("precondition_failed", "manifest entry needs sha256, source and build")
        ci = item.get("ci_artifact")
        # The broker is offline: the owner-approved manifest carries the CI evidence the agent verified (digest equal
        # to the ZIP hash, expiry time); anything missing, different or expiring soon keeps the ZIP.
        ci_ok[sha] = (isinstance(ci, dict) and ci.get("digest") == f"sha256:{sha}"
                      and isinstance(ci.get("expires_at_unix"), int)
                      and ci["expires_at_unix"] - time.time() >= CI_MIN_REMAINING_SECONDS)
        if sha == args["manifest_sha256"] or sha in wanted:
            raise Rejected("precondition_failed", "duplicate or self-referencing manifest entry")
        wanted[sha] = (source, build)
    rows = {r["sha256"]: r for r in inbox_rows(broker, set(wanted))}
    import pwd
    owner = pwd.getpwuid(min(broker.allowed_uids)).pw_name
    inbox = inbox_dir(broker)
    before = free_bytes()
    results = []
    for sha, (source, build) in wanted.items():
        row = rows.get(sha)
        if row is None:
            results.append({"sha256": sha, "status": "absent"})
            continue
        if (row.get("source"), row.get("build")) != (source, build):
            results.append({"sha256": sha, "status": "skipped_identity_differs_from_manifest"})
            continue
        if row["class"] != "candidate":
            results.append({"sha256": sha, "status": "skipped_kept", "keep": row["keep"],
                            "evidence": row.get("evidence", [])})
            continue
        if not ci_ok[sha]:
            results.append({"sha256": sha, "status": "skipped_ci_artifact_not_proven_downloadable"})
            continue
        path = inbox / f"{sha}.zip"
        if file_sha256(path) != sha:                      # re-hash immediately before removal
            results.append({"sha256": sha, "status": "skipped_content_changed"})
            continue
        done = broker.runner(["systemd-run", "--quiet", "--wait", "--pipe", "--collect", f"--uid={owner}",
                              "--working-directory=/", "-p", "NoNewPrivileges=yes", "-p", "RuntimeMaxSec=60",
                              "/usr/bin/rm", "-f", "--", str(path)], 120)
        removed = not os.path.lexists(path)
        results.append({"sha256": sha, "status": "removed" if removed else "error", "bytes": row["bytes"],
                        "source": source, "build": build, "exit": done.exit})
        if not removed:
            break
    return {"removed": results, "free_before": before, "free_after": free_bytes()}


# ----------------------------------------------------------------------------- telemetry storage report (#1551)
# Read-only measurement of the PostgreSQL volume on disk: only lstat() of the data directory, never the file
# contents, never a command inside a container and never SQL (no measurement value is read). It reports the cluster, `base/` per
# database, `pg_wal` and the largest relation files (segments, FSM and VM grouped by relfilenode), and appends a
# bounded snapshot so the daily growth and the days until the 20 GiB reserve can be measured.
PG_VOLUME = "nexolab-central-postgres-data"
GROWTH_FILE = Path("/var/lib/nexolab-operator/telemetry-growth.jsonl")
GROWTH_KEEP = 400
PG_WALK_MAX = 400_000
RELFILE = re.compile(r"^(\d+)(?:_(?:fsm|vm|init))?(?:\.\d+)?$")


def volume_mountpoint(broker: "Broker", name: str) -> Path:
    result = broker.runner(["docker", "volume", "inspect", "--format", "{{.Mountpoint}}", "--", name], 20)
    mount = result.output.strip()
    if result.exit != 0 or not re.fullmatch(r"/var/lib/docker/volumes/[A-Za-z0-9_.-]+/_data", mount):
        raise Rejected("precondition_failed", f"volume {name} not found")
    return Path(mount)


def pg_disk_usage(data: Path) -> dict:
    """Allocated bytes of the PostgreSQL data directory by area, from lstat() only."""
    if data.is_symlink() or not data.is_dir():
        raise Rejected("precondition_failed", "PostgreSQL data directory missing")
    pgdata = data / "pgdata" if (data / "pgdata" / "PG_VERSION").is_file() else data
    if not (pgdata / "PG_VERSION").is_file():
        raise Rejected("precondition_failed", "not a PostgreSQL data directory")
    total, wal, databases, relfiles, seen = 0, 0, {}, {}, 0
    dev = pgdata.lstat().st_dev
    for current, dirs, files in os.walk(pgdata, followlinks=False):
        here = Path(current)
        dirs[:] = [d for d in dirs if (here / d).lstat().st_dev == dev and not (here / d).is_symlink()]
        rel = here.relative_to(pgdata).parts
        for name in files:
            seen += 1
            if seen > PG_WALK_MAX:
                raise Rejected("precondition_failed", "PostgreSQL data directory has too many files")
            try:
                size = (here / name).lstat().st_blocks * 512
            except OSError:
                continue
            total += size
            if rel[:1] == ("pg_wal",):
                wal += size
            elif len(rel) == 2 and rel[0] == "base":
                databases[rel[1]] = databases.get(rel[1], 0) + size
                match = RELFILE.fullmatch(name)
                if match:
                    key = f"{rel[1]}/{match.group(1)}"
                    relfiles[key] = relfiles.get(key, 0) + size
    top = sorted(relfiles.items(), key=lambda kv: kv[1], reverse=True)[:15]
    return {"cluster_bytes": total, "wal_bytes": wal, "databases": databases,
            "largest_relfiles": [{"relfile": k, "bytes": v} for k, v in top], "files": seen}


def growth_per_day(history: list[dict], now: float, current: dict) -> dict:
    """Bytes per day since the oldest snapshot 20 h .. 8 days ago (None when there is none yet)."""
    window = [h for h in history if 20 * 3600 <= now - h.get("ts", 0) <= 8 * 86400]
    if not window:
        return {"cluster_bytes_per_day": None, "relfiles_bytes_per_day": {}, "span_hours": None}
    base = min(window, key=lambda h: h["ts"])
    days = (now - base["ts"]) / 86400
    then = base.get("relfiles") or {}
    return {"cluster_bytes_per_day": int((current["cluster_bytes"] - base["cluster_bytes"]) / days),
            "relfiles_bytes_per_day": {r["relfile"]: int((r["bytes"] - then[r["relfile"]]) / days)
                                       for r in current["largest_relfiles"] if r["relfile"] in then},
            "span_hours": round(days * 24, 1)}


def read_growth(path: Path | None = None) -> list[dict]:
    path = path or GROWTH_FILE
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
        with os.fdopen(fd, "r", encoding="utf-8") as handle:
            lines = handle.read(4 * 1024 * 1024).splitlines()
    except OSError:
        return []
    history = []
    for line in lines[-GROWTH_KEEP:]:
        try:
            item = json.loads(line)
        except ValueError:
            continue
        if isinstance(item, dict) and isinstance(item.get("ts"), (int, float)) \
                and isinstance(item.get("cluster_bytes"), int):
            history.append(item)
    return history


def write_growth(history: list[dict], path: Path | None = None) -> None:
    path = path or GROWTH_FILE
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write("".join(json.dumps(h, sort_keys=True) + "\n" for h in history[-GROWTH_KEEP:]))
    os.replace(tmp, path)


def op_telemetry_storage_report(broker: "Broker", _args: dict) -> dict:
    """Read-only: PostgreSQL on-disk size by area, largest relation files, growth per day, days to the reserve."""
    usage = pg_disk_usage(volume_mountpoint(broker, PG_VOLUME))
    now = time.time()
    history = read_growth()
    growth = growth_per_day(history, now, usage)
    history.append({"ts": int(now), "cluster_bytes": usage["cluster_bytes"], "wal_bytes": usage["wal_bytes"],
                    "relfiles": {r["relfile"]: r["bytes"] for r in usage["largest_relfiles"]}})
    write_growth(history)
    free = free_bytes()
    per_day = growth["cluster_bytes_per_day"]
    return {"usage": usage, "growth": growth, "snapshots": len(history), "free_bytes": free,
            "days_to_reserve": (round((free - 20 * 1024**3) / per_day, 1) if per_day and per_day > 0 else None),
            "file_contents_read": False,
            "note": "map relfile numbers to table names with the owner-run catalog query in the #1551 runbook"}


NMCLI_FIELD_SPLIT = re.compile(r"(?<!\\):")


def nm_connections(broker: "Broker") -> list[dict]:
    out = broker.runner(["nmcli", "-t", "-f", "NAME,UUID,TYPE,ACTIVE,DEVICE", "connection", "show"], 10).output
    rows = []
    for line in out.splitlines():
        parts = NMCLI_FIELD_SPLIT.split(line)
        if len(parts) == 5:
            rows.append({"name": parts[0].replace("\\:", ":"), "uuid": parts[1], "type": parts[2],
                         "active": parts[3] == "yes", "device": parts[4]})
    return rows


def wifi_profile(broker: "Broker", name: str) -> dict:
    matches = [c for c in nm_connections(broker) if c["name"] == name]
    if len(matches) != 1:
        raise Rejected("precondition_failed", f"expected exactly one profile named {name}, found {len(matches)}")
    if matches[0]["type"] != "802-11-wireless":
        raise Rejected("precondition_failed", "only Wi-Fi profiles are handled")
    return matches[0]


def default_route_device(broker: "Broker") -> str:
    out = broker.runner(["ip", "-4", "route", "show", "default"], 10).output
    best = None
    for line in out.splitlines():
        dev = re.search(r"\bdev (\S+)", line)
        metric = re.search(r"\bmetric (\d+)", line)
        if dev:
            value = int(metric.group(1)) if metric else 0
            if best is None or value < best[0]:
                best = (value, dev.group(1))
    return best[1] if best else ""


def op_wifi_connect_test(broker: "Broker", args: dict) -> dict:
    """One bounded association attempt; the MAC setting is in-memory only and restored; Ethernet stays primary."""
    profile = wifi_profile(broker, args["profile"])
    if default_route_device(broker) != "eth0":
        raise Rejected("precondition_failed", "Ethernet must hold the default route before a Wi-Fi test")
    state = unit_state_props(broker, "NetworkManager.service", "ActiveState")
    if state.get("ActiveState") != "active":
        raise Rejected("precondition_failed", "NetworkManager is not active")
    device = broker.runner(["nmcli", "-g", "GENERAL.STATE", "device", "show", "wlan0"], 10).output.strip()
    if device.startswith("100"):
        raise Rejected("precondition_failed", "wlan0 is already connected")
    uuid = profile["uuid"]
    previous = broker.runner(["nmcli", "-g", "802-11-wireless.cloned-mac-address", "connection", "show", "uuid",
                              uuid], 10).output.strip()
    actions = []
    if args["mac"] == "random":
        r = broker.runner(["nmcli", "connection", "modify", "--temporary", "uuid", uuid,
                           "802-11-wireless.cloned-mac-address", "random"], 15)
        actions.append({"step": "temporary random MAC", "exit": r.exit})
    started = time.time()
    up = broker.runner(["nmcli", "--wait", "45", "connection", "up", "uuid", uuid, "ifname", "wlan0"], 60)
    time.sleep(3)
    evidence = steps(broker, [
        ("device", ["nmcli", "-f", "GENERAL.STATE,GENERAL.REASON,GENERAL.HWADDR,IP4.ADDRESS,IP4.GATEWAY", "device",
                    "show", "wlan0"]),
        ("link", ["iw", "dev", "wlan0", "link"]),
        ("routes", ["ip", "-4", "route", "show", "default"]),
    ], 20)
    supplicant = filtered(broker, ["journalctl", "-u", "wpa_supplicant", "--since", f"@{int(started) - 2}",
                                   "--no-pager", "-o", "short-iso", "-q"],
                          r"reason|status_code|ASSOC|WRONG_KEY|TEMP-DISABLED|CONNECTED|DISCONNECTED|auth", 40, 15)
    connected = up.exit == 0
    if args["mac"] == "random":
        if connected:  # diagnosis only: never leave the profile up on a random MAC
            down = broker.runner(["nmcli", "connection", "down", "uuid", uuid], 30)
            actions.append({"step": "down after random-MAC test", "exit": down.exit})
        r = broker.runner(["nmcli", "connection", "modify", "--temporary", "uuid", uuid,
                           "802-11-wireless.cloned-mac-address", previous if previous not in ("--",) else ""], 15)
        actions.append({"step": "restore MAC setting", "exit": r.exit, "value": previous or "(default)"})
    after_route = default_route_device(broker)
    return {"profile": profile["name"], "mac": args["mac"], "connected": connected, "nmcli_exit": up.exit,
            "nmcli_output": up.output[-1500:], "actions": actions, "evidence": evidence["steps"],
            "supplicant": supplicant["steps"][0]["output"], "ethernet_primary_after": after_route == "eth0",
            "kept_up": connected and args["mac"] == "permanent"}


def op_wifi_profile_remove(broker: "Broker", args: dict) -> dict:
    """Owner-approved deletion of one inactive Wi-Fi profile (irreversible: the owner re-creates it if needed)."""
    profile = wifi_profile(broker, args["profile"])
    if profile["active"]:
        raise Rejected("precondition_failed", "refusing to delete the active connection")
    result = broker.runner(["nmcli", "connection", "delete", "uuid", profile["uuid"]], 30)
    remaining = [c["name"] for c in nm_connections(broker) if c["type"] == "802-11-wireless"]
    return {"deleted": profile["name"], "exit": result.exit, "remaining_wifi_profiles": remaining,
            "gone": profile["name"] not in remaining}


STAGE3_TOOL = "wp2c-stage3-backend.py"
STAGE3_WORKSPACE = "commander-workspaces/nexolab-wp2c-stage3"
STAGE3_MARKERS = re.compile(r"^(STAGE3_[A-Z_]+[^\n]{0,200}|COMPOSE_FIDELITY_PROVEN [^\n]{0,160}|HARD_BLOCKER_[A-Z_]+[^\n]{0,200}"
                            r"|STOP [^\n]{0,300})", re.M)


def op_deploy_backend_loopback(broker: "Broker", args: dict) -> dict:
    """Owner-approved WP2c Stage 3 (#1734). v1.6 allows only phase=prove: the pinned tool renders and proves every
    candidate and rollback Compose file against the live containers (inspect + compose config) and switches nothing.
    The switch, drop-compat and rollback phases come as a separate reviewed release, bound to a #1428 receipt."""
    user, home, _gid = deploy_account(broker)
    tool = broker.install_dir / "handlers" / STAGE3_TOOL
    assert_trusted(tool, broker.trusted_uid, directory=False)
    argv = ["/usr/bin/python3", "-I", "-B", str(tool), "prove", "--phase", "switch",
            "--workspace", str(home / STAGE3_WORKSPACE)]
    if args.get("retain_env", "none") != "none":  # owner-acknowledged compat-address reference (approval-bound)
        argv += ["--retain-env", args["retain_env"]]
    result = run_as_owner(broker, user, argv, 900)
    return {"phase": args["phase"], "ok": result.exit == 0, "exit": result.exit, "timed_out": result.timed_out,
            "markers": STAGE3_MARKERS.findall(result.output)[-20:], "output": result.output[-8000:],
            "deploy_user": user, "production_changed": False}


# ----------------------------------------------------------------------------- Tailscale :8443 (#1784)
INSPECTION_PORT = "8443"
INSPECTION_GATEWAY = "http://127.0.0.1:80"
INSPECTION_LOGIN = "unix:/run/nexolab-opera-inspection/login.sock"
INSPECTION_PREVIOUS_ROOTS = ("http://127.0.0.1:3102", "http://127.0.0.1:3100")
SERVE_BACKUP_DIR = Path("/var/lib/nexolab-operator/tailscale")
PRE_STAGE2_BUILD = "CWBsCWWebOZGHa5YyWp18"


def serve_status(broker: "Broker") -> tuple[dict, str]:
    result = broker.runner(["tailscale", "serve", "status", "--json"], 20)
    if result.exit != 0:
        raise Rejected("precondition_failed", "tailscale serve status unavailable")
    try:
        status = json.loads(result.output)
    except ValueError:
        raise Rejected("precondition_failed", "tailscale serve status is not JSON") from None
    host = next((k for k in (status.get("Web") or {}) if k.endswith(":" + INSPECTION_PORT)), "")
    if not host:
        raise Rejected("precondition_failed", f"no :{INSPECTION_PORT} serve configuration")
    return status, host


def inspection_handlers(status: dict, host: str) -> dict[str, str]:
    handlers = ((status.get("Web") or {}).get(host) or {}).get("Handlers") or {}
    return {path: (h or {}).get("Proxy", "") for path, h in handlers.items()}


def probe_inspection(broker: "Broker", host: str) -> dict:
    """HTTPS through Tailscale with SNI to the node's own tailnet address (read-only GETs)."""
    name = host.rsplit(":", 1)[0]
    ip_result = broker.runner(["tailscale", "ip", "-4"], 10)
    address = ip_result.output.strip().splitlines()[0] if ip_result.exit == 0 and ip_result.output.strip() else ""
    if not re.fullmatch(r"100\.\d{1,3}\.\d{1,3}\.\d{1,3}", address):
        raise Rejected("precondition_failed", "tailnet IPv4 address unknown")
    out = {}
    for path in ("/", "/api/runtime-identity", "/api/v1/telemetry/latest"):
        result = broker.runner(["curl", "-s", "-m", "10", "-o", "/dev/null", "-w", "%{http_code}", "--resolve",
                                f"{name}:{INSPECTION_PORT}:{address}", f"https://{name}:{INSPECTION_PORT}{path}"], 20)
        out[path] = result.output.strip()[-3:]
    identity = broker.runner(["curl", "-s", "-m", "10", "--resolve", f"{name}:{INSPECTION_PORT}:{address}",
                              f"https://{name}:{INSPECTION_PORT}/api/runtime-identity"], 20)
    try:
        out["identity_build"] = json.loads(identity.output).get("build_id")
    except ValueError:
        out["identity_build"] = None
    return out


def lan_dashboard_build(broker: "Broker") -> str | None:
    result = broker.runner(["curl", "-s", "-m", "5", INSPECTION_GATEWAY + "/api/runtime-identity"], 10)
    try:
        return json.loads(result.output).get("build_id")
    except ValueError:
        return None


def op_tailscale_inspection_route(broker: "Broker", args: dict) -> dict:
    """apply: :8443 / and /api -> LAN gateway (only from the known broken shape), /inspection-login untouched;
    verify through Tailscale HTTPS; restore the saved configuration on any failure. restore: newest backup."""
    status, host = serve_status(broker)
    before = inspection_handlers(status, host)
    if args["action"] == "restore":
        backups = sorted(SERVE_BACKUP_DIR.glob("serve-before-*.json")) if SERVE_BACKUP_DIR.is_dir() else []
        if not backups:
            raise Rejected("precondition_failed", "no saved serve configuration")
        restored = broker.runner(["tailscale", "serve", "set-config", "--all", str(backups[-1])], 30)
        after = inspection_handlers(*serve_status(broker))
        return {"action": "restore", "backup": backups[-1].name, "exit": restored.exit, "before": before, "after": after}
    expected = {"/": INSPECTION_PREVIOUS_ROOTS, "/inspection-login": (INSPECTION_LOGIN,)}
    if set(before) != {"/", "/api", "/inspection-login"} or before["/inspection-login"] != INSPECTION_LOGIN \
            or before["/"] not in expected["/"]:
        raise Rejected("precondition_failed", f"unexpected :{INSPECTION_PORT} handlers {before}; nothing changed")
    build = lan_dashboard_build(broker)
    if not build or build == PRE_STAGE2_BUILD:
        raise Rejected("precondition_failed", f"LAN gateway does not serve the Stage 2 same-origin build ({build})")
    SERVE_BACKUP_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    backup = SERVE_BACKUP_DIR / f"serve-before-{time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())}.json"
    saved = broker.runner(["tailscale", "serve", "get-config", "--all"], 20)
    if saved.exit != 0 or not saved.output.strip().startswith("{"):
        raise Rejected("precondition_failed", "could not save the current serve configuration; nothing changed")
    fd = os.open(backup, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write(saved.output)
    actions = []
    for path, target in (("/", INSPECTION_GATEWAY), ("/api", INSPECTION_GATEWAY + "/api")):
        result = broker.runner(["tailscale", "serve", "--bg", "--yes", f"--https={INSPECTION_PORT}",
                                f"--set-path={path}", target], 30)
        actions.append({"path": path, "target": target, "exit": result.exit})
    time.sleep(2)
    after = inspection_handlers(*serve_status(broker))
    probe = probe_inspection(broker, host)
    ok = (after.get("/") == INSPECTION_GATEWAY and after.get("/api") == INSPECTION_GATEWAY + "/api"
          and after.get("/inspection-login") == INSPECTION_LOGIN and probe.get("/") == "200"
          and probe.get("/api/runtime-identity") == "200" and probe.get("identity_build") == build
          and probe.get("/api/v1/telemetry/latest") not in ("502", "503", "000", "404"))
    if ok:
        return {"action": "apply", "ok": True, "before": before, "after": after, "probe": probe,
                "backup": backup.name, "undo": "approved network.tailscale-inspection-route action=restore"}
    restored = broker.runner(["tailscale", "serve", "set-config", "--all", str(backup)], 30)
    final = inspection_handlers(*serve_status(broker))
    return {"action": "apply", "ok": False, "before": before, "after": after, "probe": probe, "actions": actions,
            "restored_exit": restored.exit, "restored": final == before, "final": final, "backup": backup.name}


# ----------------------------------------------------------------------------- Tailscale :8444 -> LAN gateway (#1874)
# Since WP2c Stage 2 the dashboard is same-origin: :8444 proxied straight to the dashboard container, so /api and the
# WebSocket reached Next.js (404, no upgrade). apply retargets only :8444 "/" to the LAN gateway, which already serves
# the LAN and :8443, and only from the known direct-to-dashboard shape. Every other serve entry (Funnel :443, :8443,
# :8445, TCP) must be byte-identical afterwards. Verified through Tailscale HTTPS: pages 200, the identity is the LAN
# build, the API answers 401 without a token and the WebSocket upgrades (101); any failure restores the saved config.
LAN_ROUTE_PORT = "8444"
LAN_ROUTE_DIRECT = re.compile(r"^http://(127\.0\.0\.1|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}):3000/?$")
WS_KEY = "dGhlIHNhbXBsZSBub25jZQ=="


def serve_status_all(broker: "Broker") -> dict:
    result = broker.runner(["tailscale", "serve", "status", "--json"], 20)
    if result.exit != 0:
        raise Rejected("precondition_failed", "tailscale serve status unavailable")
    try:
        status = json.loads(result.output)
    except ValueError:
        raise Rejected("precondition_failed", "tailscale serve status is not JSON") from None
    if not isinstance(status, dict):
        raise Rejected("precondition_failed", "tailscale serve status is not an object")
    return status


def lan_route_host(status: dict) -> str:
    host = next((k for k in (status.get("Web") or {}) if k.endswith(":" + LAN_ROUTE_PORT)), "")
    if not host:
        raise Rejected("precondition_failed", f"no :{LAN_ROUTE_PORT} serve configuration")
    return host


def other_serve_entries(status: dict, host: str) -> str:
    """Everything except the :8444 web handlers, canonicalised, so any side effect is detected."""
    rest = json.loads(json.dumps(status))
    (rest.get("Web") or {}).pop(host, None)
    return json.dumps(rest, sort_keys=True)


def probe_lan_route(broker: "Broker", host: str) -> dict:
    name = host.rsplit(":", 1)[0]
    ip_result = broker.runner(["tailscale", "ip", "-4"], 10)
    address = ip_result.output.strip().splitlines()[0] if ip_result.exit == 0 and ip_result.output.strip() else ""
    if not re.fullmatch(r"100\.\d{1,3}\.\d{1,3}\.\d{1,3}", address):
        raise Rejected("precondition_failed", "tailnet IPv4 address unknown")
    base = f"https://{name}:{LAN_ROUTE_PORT}"
    resolve = ["--resolve", f"{name}:{LAN_ROUTE_PORT}:{address}"]
    out = {}
    for path in ("/", "/api/runtime-identity", "/api/v1/auth/session", "/api/v1/telemetry/latest"):
        result = broker.runner(["curl", "-s", "-m", "10", "-o", "/dev/null", "-w", "%{http_code}", *resolve,
                                base + path], 20)
        out[path] = result.output.strip()[-3:]
    ws = broker.runner(["curl", "-s", "-m", "5", "-o", "/dev/null", "-w", "%{http_code}", "--http1.1", *resolve,
                        "-H", "Connection: Upgrade", "-H", "Upgrade: websocket", "-H", "Sec-WebSocket-Version: 13",
                        "-H", f"Sec-WebSocket-Key: {WS_KEY}", base + "/api/v1/telemetry/live"], 15)
    out["websocket"] = ws.output.strip()[-3:]   # curl times out after a 101 upgrade; the code is still printed
    identity = broker.runner(["curl", "-s", "-m", "10", *resolve, base + "/api/runtime-identity"], 20)
    try:
        out["identity_build"] = json.loads(identity.output).get("build_id")
    except (ValueError, AttributeError):
        out["identity_build"] = None
    return out


LAN_ROUTE_HANDLER_PREFIX = f"lan-route-handler-{LAN_ROUTE_PORT}-"


def restore_lan_route(broker: "Broker", host: str, handler: str, backup: Path | None,
                      others_before: dict | None) -> tuple[dict, bool, list[int | None]]:
    """#1903: put `/` of :8444 back to `handler` and prove it. On the Pi `serve set-config --all` exited 0 without
    changing the live handler, so the explicit per-path set is the primary restore and set-config the fallback."""
    exits: list[int | None] = []
    final: dict = {}
    attempts = [["tailscale", "serve", "--bg", "--yes", f"--https={LAN_ROUTE_PORT}", "--set-path=/", handler]]
    if backup is not None:
        attempts.append(["tailscale", "serve", "set-config", "--all", str(backup)])
    for argv in attempts:
        exits.append(broker.runner(argv, 30).exit)
        try:
            status = serve_status_all(broker)
            final = inspection_handlers(status, host)
            same_others = others_before is None or other_serve_entries(status, host) == others_before
        except Rejected:
            final, same_others = {}, False
        if final == {"/": handler} and same_others:
            return final, True, exits
    return final, False, exits


def op_tailscale_lan_route(broker: "Broker", args: dict) -> dict:
    """apply: :8444 "/" -> LAN gateway from the known direct-to-dashboard shape, verified, restored on failure.
    restore: the newest :8444 backup."""
    status = serve_status_all(broker)
    host = lan_route_host(status)
    before = inspection_handlers(status, host)
    if args["action"] == "restore":
        backups = sorted(SERVE_BACKUP_DIR.glob(f"lan-route-before-{LAN_ROUTE_PORT}-*.json")) if SERVE_BACKUP_DIR.is_dir() else []
        if not backups:
            raise Rejected("precondition_failed", f"no saved :{LAN_ROUTE_PORT} serve configuration")
        handler = None
        sidecar = SERVE_BACKUP_DIR / backups[-1].name.replace(f"lan-route-before-{LAN_ROUTE_PORT}-", LAN_ROUTE_HANDLER_PREFIX)
        try:
            saved_handler = json.loads(sidecar.read_text(encoding="utf-8")).get("/")
            if isinstance(saved_handler, str) and LAN_ROUTE_DIRECT.fullmatch(saved_handler):
                handler = saved_handler
        except (OSError, ValueError, AttributeError):
            handler = None
        if handler is None:  # backups made before #1903 have no sidecar: config restore only, still verified
            restored = broker.runner(["tailscale", "serve", "set-config", "--all", str(backups[-1])], 30)
            after = inspection_handlers(serve_status_all(broker), host)
            # The expected handler is unknown, so the result cannot be proven: never claim it (#1903 review).
            return {"action": "restore", "backup": backups[-1].name, "exit": restored.exit, "before": before,
                    "after": after, "restored": None,
                    "verification": "unverified: backup made before v1.15 has no saved handler; compare `after` "
                                    "with the expected direct dashboard handler"}
        after, ok, exits = restore_lan_route(broker, host, handler, backups[-1], None)
        return {"action": "restore", "backup": backups[-1].name, "exits": exits, "before": before, "after": after,
                "restored": ok}
    if set(before) != {"/"} or not LAN_ROUTE_DIRECT.fullmatch(before["/"]):
        raise Rejected("precondition_failed", f"unexpected :{LAN_ROUTE_PORT} handlers {before}; nothing changed")
    build = lan_dashboard_build(broker)
    if not build or build == PRE_STAGE2_BUILD:
        raise Rejected("precondition_failed", f"LAN gateway does not serve the Stage 2 same-origin build ({build})")
    others_before = other_serve_entries(status, host)
    SERVE_BACKUP_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    backup = SERVE_BACKUP_DIR / f"lan-route-before-{LAN_ROUTE_PORT}-{time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())}.json"
    saved = broker.runner(["tailscale", "serve", "get-config", "--all"], 20)
    if saved.exit != 0 or not saved.output.strip().startswith("{"):
        raise Rejected("precondition_failed", "could not save the current serve configuration; nothing changed")
    fd = os.open(backup, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write(saved.output)
    sidecar = SERVE_BACKUP_DIR / backup.name.replace(f"lan-route-before-{LAN_ROUTE_PORT}-", LAN_ROUTE_HANDLER_PREFIX)
    fd = os.open(sidecar, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump(before, handle)
    result = broker.runner(["tailscale", "serve", "--bg", "--yes", f"--https={LAN_ROUTE_PORT}", "--set-path=/",
                            INSPECTION_GATEWAY], 30)
    after, others_unchanged, probe = {}, False, {}
    try:
        time.sleep(2)
        status_after = serve_status_all(broker)
        after = inspection_handlers(status_after, host)
        others_unchanged = other_serve_entries(status_after, host) == others_before
        probe = probe_lan_route(broker, host)
    except Exception as exc:  # noqa: BLE001 - verification that cannot complete counts as failed
        probe = {"error": f"verification incomplete: {str(exc)[:200]}"}
    ok = (result.exit == 0 and after == {"/": INSPECTION_GATEWAY} and others_unchanged
          and probe.get("/") == "200" and probe.get("/api/runtime-identity") == "200"
          and probe.get("identity_build") == build and probe.get("/api/v1/auth/session") == "401"
          and probe.get("websocket") == "101")
    if ok:
        return {"action": "apply", "ok": True, "before": before, "after": after, "probe": probe,
                "others_unchanged": True, "backup": backup.name,
                "undo": "approved network.tailscale-lan-route action=restore"}
    final, restored_ok, restore_exits = restore_lan_route(broker, host, before["/"], backup, others_before)
    return {"action": "apply", "ok": False, "before": before, "after": after, "probe": probe,
            "others_unchanged": others_unchanged, "set_exit": result.exit, "restore_exits": restore_exits,
            "restored": restored_ok, "final": final, "backup": backup.name}


# ----------------------------------------------------------------------------- DR backup (#1775, #1428)
DR_UNIT = "nexolab-dr-backup.service"
DR_TIMER = "nexolab-dr-backup.timer"
DR_CONFIG = Path("/etc/nexolab/dr-backup.json")
DR_DIR = Path("/var/backups/nexolab/dr")
DR_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$")
DR_BUNDLE_CAP = 8 * 1024**3          # max_backup_bytes of the installed config (#1630)
DR_RESERVE = 20 * 1024**3            # protected reserve, on the root SSD and on the backup medium


def path_device(path: "str | Path") -> int:
    return os.stat(path).st_dev


def dr_capture_target(root: str = "/") -> dict:
    """#1428 external capture: is the bundle directory a separate file system (a dedicated USB SSD) or the root SSD?

    Only `st_dev` and `os.path.ismount` are read; nothing on the medium is opened.
    """
    if not DR_DIR.is_dir():
        return {"present": False, "external_mount": False}
    external = os.path.ismount(DR_DIR) and path_device(DR_DIR) != path_device(root)
    return {"present": True, "external_mount": external, "free_bytes": free_bytes(str(DR_DIR))}


def op_backup_health(broker: "Broker", _args: dict) -> dict:
    """Read-only DR state: units, config presence (never contents), bundles, free space vs reserve."""
    props = "LoadState,ActiveState,SubState,Result,UnitFileState,ExecMainStatus,ExecMainExitTimestamp"
    units = {DR_UNIT: unit_state_props(broker, DR_UNIT, props),
             DR_TIMER: unit_state_props(broker, DR_TIMER, "LoadState,ActiveState,UnitFileState,LastTriggerUSec,"
                                                          "NextElapseUSecRealtime")}
    bundles = []
    if DR_DIR.is_dir():
        entries = sorted(DR_DIR.iterdir(), key=lambda e: e.lstat().st_mtime, reverse=True)
        for entry in entries[:30]:
            st = entry.lstat()
            if DR_NAME.fullmatch(entry.name) and stat.S_ISREG(st.st_mode):
                bundles.append({"name": entry.name, "bytes": st.st_size, "mode": oct(stat.S_IMODE(st.st_mode)),
                                "mtime": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(st.st_mtime))})
    free = free_bytes()
    target = dr_capture_target()
    return {"units": units, "config_present": DR_CONFIG.is_file(), "backup_dir_present": DR_DIR.is_dir(),
            "bundles": bundles, "free_gib": round(free / 1024**3, 2), "reserve_gib": 20,
            # #1428: where the next bundle goes; free_gib above stays the root SSD
            "backup_dir_external_mount": target["external_mount"],
            "backup_dir_free_gib": round(target.get("free_bytes", 0) / 1024**3, 2),
            "statement": "A captured bundle is CAPTURED_RESTORE_UNVERIFIED until an isolated restore (#1632) passes."}


def op_backup_start(broker: "Broker", _args: dict) -> dict:
    """Owner-approved: start the owner-installed DR backup once (same as its timer), never install it."""
    state = unit_state_props(broker, DR_UNIT, "LoadState,ActiveState,FragmentPath,RequiresMountsFor")
    if state.get("LoadState") != "loaded":
        raise Rejected("precondition_failed", f"{DR_UNIT} is not installed (owner activation of #1630 first)")
    if not DR_CONFIG.is_file():
        raise Rejected("precondition_failed", f"{DR_CONFIG} missing (owner provisions keys and config)")
    if state.get("ActiveState") in ("active", "activating"):
        raise Rejected("busy", f"{DR_UNIT} is already running")
    target = dr_capture_target()
    if target["external_mount"]:
        # #1428 external capture: the bundle goes to a dedicated USB SSD. That medium needs room for the bundle
        # cap plus its reserve; the root SSD keeps its 20 GiB reserve untouched; and the unit must require the
        # mount, so a missing medium fails the unit instead of writing into the root SSD underneath it.
        if str(DR_DIR) not in state.get("RequiresMountsFor", "").split():
            raise Rejected("precondition_failed",
                           f"{DR_UNIT} does not require the mount {DR_DIR} (install the external-capture drop-in)")
        if target["free_bytes"] < DR_BUNDLE_CAP + DR_RESERVE:
            raise Rejected("precondition_failed",
                           "less than 28 GiB free on the backup medium (8 GiB bundle + 20 GiB reserve)")
        if free_bytes() < DR_RESERVE:
            raise Rejected("precondition_failed", "the root SSD is below its 20 GiB reserve")
    elif free_bytes() < DR_BUNDLE_CAP + DR_RESERVE:
        raise Rejected("precondition_failed", "less than 28 GiB free (8 GiB bundle + 20 GiB reserve)")
    started = broker.runner(["systemctl", "start", "--no-block", DR_UNIT], 20)
    time.sleep(5)
    return {"exit": started.exit, "after": unit_state_props(broker, DR_UNIT, "ActiveState,SubState,Result"),
            "follow_with": "backup.health and logs.unit unit=nexolab-dr-backup.service"}


# ----------------------------------------------------------------------------- channel inventory (#1963)
CHANNEL_INVENTORY_CONTAINER = "nexolab-central-postgres-1"
CHANNEL_INVENTORY_ROW_LIMIT = 3000
# One fixed SELECT, nothing else: the session is read-only and time-bounded (PGOPTIONS below). It returns the
# inventory #1963 needs (series with their last measurement, active bindings, catalog channels and their device
# status) and leaves out what it must not carry: serial numbers, bus and adapter addresses, device business keys,
# who bound what, and every security or session table.
CHANNEL_INVENTORY_SQL = """SELECT json_build_object(
 'counts', json_build_object(
  'series', (SELECT count(*) FROM telemetry_latest),
  'equipment', (SELECT count(*) FROM refrigeration_equipment),
  'active_sensor_bindings', (SELECT count(*) FROM refrigeration_sensor_bindings WHERE unbound_at IS NULL),
  'ended_sensor_bindings', (SELECT count(*) FROM refrigeration_sensor_bindings WHERE unbound_at IS NOT NULL),
  'active_controller_bindings', (SELECT count(*) FROM refrigeration_controller_bindings WHERE unbound_at IS NULL),
  'catalog_channels', (SELECT count(*) FROM measurement_channels)),
 'series', (SELECT coalesce(json_agg(s), '[]'::json) FROM (
  SELECT node_id, equipment_id, channel_id, metric, unit, source, quality, captured_at, received_at,
         stale_after_seconds
  FROM telemetry_latest ORDER BY node_id, equipment_id, channel_id, metric LIMIT 3000) s),
 'equipment', (SELECT coalesce(json_agg(e), '[]'::json) FROM (
  SELECT id, code, name, node_id, lifecycle_status, status
  FROM refrigeration_equipment ORDER BY code, id LIMIT 3000) e),
 'sensor_bindings', (SELECT coalesce(json_agg(b), '[]'::json) FROM (
  SELECT equipment_id, node_id, channel_id, slot_key, label, bound_at
  FROM refrigeration_sensor_bindings WHERE unbound_at IS NULL ORDER BY equipment_id, channel_id LIMIT 3000) b),
 'controller_bindings', (SELECT coalesce(json_agg(c), '[]'::json) FROM (
  SELECT equipment_id, node_id, controller_family, controller_equipment_id, unit_id, bound_at
  FROM refrigeration_controller_bindings WHERE unbound_at IS NULL ORDER BY equipment_id LIMIT 3000) c),
 'catalog_channels', (SELECT coalesce(json_agg(m), '[]'::json) FROM (
  SELECT ch.channel_id, ch.source_channel_id, ch.metric_type, ch.unit, ch.status, ch.display_name,
         dv.display_name AS device_name, dv.device_type, dv.model, dv.unit_id, dv.status AS device_status,
         dv.connection_status
  FROM measurement_channels ch JOIN measurement_devices dv ON dv.id = ch.device_id
  ORDER BY ch.channel_id, dv.unit_id LIMIT 3000) m))"""
CHANNEL_INVENTORY_PGOPTIONS = ("-c default_transaction_read_only=on -c statement_timeout=15000 -c lock_timeout=2000 "
                       "-c idle_in_transaction_session_timeout=20000")
CHANNEL_INVENTORY_MAX_BYTES = 4 * 1024 * 1024
CHANNEL_INVENTORY_SECTIONS = ("series", "equipment", "sensor_bindings", "controller_bindings", "catalog_channels")


def inventory_argv() -> list[str]:
    return ["docker", "exec", "-e", f"PGOPTIONS={CHANNEL_INVENTORY_PGOPTIONS}", CHANNEL_INVENTORY_CONTAINER,
            "psql", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-U", "nexolab", "-d", "nexolab",
            "-c", CHANNEL_INVENTORY_SQL]


def op_inventory_channels(broker: "Broker", _args: dict) -> dict:
    """#1963: read-only channel inventory: series with their last measurement, active bindings, catalog channels."""
    result = broker.runner(inventory_argv(), 45, max_bytes=CHANNEL_INVENTORY_MAX_BYTES)
    if result.exit != 0 or result.timed_out or result.truncated:
        raise Rejected("upstream_failed",
                       f"read-only inventory query failed (exit {result.exit}, truncated {result.truncated})")
    text = result.output
    try:
        # stderr is merged into the output: a notice before the JSON is skipped, nothing after it is accepted
        payload, end = json.JSONDecoder().raw_decode(text, text.index("{"))
    except ValueError:
        raise Rejected("upstream_failed", "the inventory query returned no JSON") from None
    if text[end:].strip():
        raise Rejected("upstream_failed", "the inventory query returned more than one result")
    if not isinstance(payload, dict) or not all(isinstance(payload.get(k), list) for k in CHANNEL_INVENTORY_SECTIONS):
        raise Rejected("upstream_failed", "the inventory query returned an unexpected shape")
    counts = payload.get("counts") or {}
    limited = sorted(k for k in CHANNEL_INVENTORY_SECTIONS if len(payload[k]) >= CHANNEL_INVENTORY_ROW_LIMIT)
    return {"read_only": True, "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "counts": counts, "row_limit": CHANNEL_INVENTORY_ROW_LIMIT, "limited_sections": limited,
            **{k: payload[k] for k in CHANNEL_INVENTORY_SECTIONS}}


def unit_state_props(broker: "Broker", unit: str, props: str) -> dict:
    out = broker.runner(["systemctl", "show", unit, "--no-pager", "-p", props], 10).output
    return dict(line.split("=", 1) for line in out.splitlines() if "=" in line)


def production_ops() -> dict[str, Operation]:
    unit = Enum(READABLE_UNITS)
    boot = Enum(("0", "-1", "-2"), "0")
    lines = Int(1, 400, 100)
    ops = [
        Operation("broker.list", "read", "Operations, kinds and argument schemas", op_list),
        Operation("system.summary", "read", "Uptime, memory, disk, temperature, throttling, failed units, time",
                  op_system_summary),
        Operation("system.power", "read", "Throttling/undervoltage flags, temperature, voltages, 5 V input",
                  op_system_power),
        Operation("system.boots", "read", "Boot list and the last lines of the previous boot", op_system_boots),
        Operation("logs.unit", "read", "Journal of an allow-listed unit (redacted)", op_logs_unit,
                  {"unit": unit, "boot": boot, "lines": lines,
                   "priority": Enum(("debug", "info", "notice", "warning", "err"), "info")}),
        Operation("logs.kernel", "read", "Kernel messages matching a fixed category", op_logs_kernel,
                  {"filter": Enum(tuple(KERNEL_FILTERS)), "boot": boot, "lines": lines}),
        Operation("logs.system", "read", "System journal matching a fixed category", op_logs_system,
                  {"filter": Enum(tuple(SYSTEM_FILTERS)), "boot": boot, "lines": lines}, timeout=60),
        Operation("service.status", "read", "State of an allow-listed unit", op_service_status, {"unit": unit}),
        Operation("service.list", "read", "NEXOLAB and platform units and timers", op_service_list),
        Operation("docker.containers", "read", "Containers with image, state, health, ports, networks",
                  op_docker_containers),
        Operation("docker.container", "read", "Sanitized identity/health/network/mount metadata (no env)",
                  op_docker_container, {"name": Name(CONTAINER_NAME)}),
        Operation("docker.logs", "read", "Recent container log lines (redacted)", op_docker_logs,
                  {"name": Name(CONTAINER_NAME), "lines": Int(1, 400, 100), "since_minutes": Int(1, 1440, 60)}),
        Operation("docker.networks", "read", "Docker networks and attachments", op_docker_networks),
        Operation("docker.images", "read", "Images with digests and which containers use them", op_docker_images,
                  timeout=60),
        Operation("docker.disk", "read", "docker system df", op_docker_disk, timeout=130, heavy=True),
        Operation("network.summary", "read", "Addresses, links, routes, DNS, NM devices, listeners, DHCP",
                  op_network_summary),
        Operation("wifi.diagnose", "read", "Wi-Fi profile (no secrets), scan cache, link, regdom, driver, reasons",
                  op_wifi_diagnose, timeout=90),
        Operation("storage.summary", "read", "Filesystems, inodes, block devices, journal usage",
                  op_storage_summary, timeout=60),
        Operation("storage.inventory", "read", "Full read-only #1710 inventory report (pinned handler)",
                  op_storage_inventory, timeout=1600, heavy=True),
        Operation("system.reset-reason", "read", "SoC reset status, PMIC/supply device-tree data, watchdog, boots",
                  op_system_reset_reason),
        Operation("logs.boot-end", "read", "Last journal lines of a previous boot (clean shutdown vs abrupt stop)",
                  op_logs_boot_end, {"boot": Enum(("-1", "-2", "-3", "-4", "-5")), "lines": Int(1, 400, 120)}),
        Operation("docker.service-model", "read", "WP2c Phase 0: NEXOLAB container/network model without secret values",
                  op_docker_runtime_model, timeout=120),
        Operation("storage.cleanup-regenerable", "approved",
                  "Owner-approved T1: build cache (>7 days or all unused), untagged unused images, journal to 200M",
                  op_storage_cleanup_regenerable, {"build_cache": Enum(tuple(BUILD_CACHE_PRUNE), "older-than-7d")},
                  timeout=1200, heavy=True),
        Operation("service.retire-legacy-https", "approved",
                  "Owner-approved: stop and mask the prepared-only legacy HTTPS pair that restart-loops",
                  op_service_retire_legacy_https, timeout=120),
        Operation("service.restore-legacy-https", "approved", "Owner-approved undo of retire-legacy-https",
                  op_service_restore_legacy_https, timeout=120),
        Operation("deploy.lan-frontend", "approved",
                  "Owner-approved WP2c Stage 2 LAN dashboard: prepare | execute | rollback (pinned tool, bound artifact)",
                  op_deploy_lan_frontend,
                  {"phase": Enum(("prepare", "execute", "rollback")),
                   "artifact_sha256": Name(SHA256_OR_NONE, "none"),
                   "expect_current_source": Name(SOURCE_SHA),
                   "expect_current_build": Name(BUILD_ID)}, timeout=3100),
        Operation("deploy.https-frontend", "approved",
                  "Owner-approved or granted #1881: protected HTTPS UI :3105 prepare | execute | rollback | recover "
                  "(pinned v2 tool, bound artifact and live identity, automatic verified restore)",
                  op_deploy_https_frontend,
                  {"phase": Enum(("prepare", "execute", "rollback", "recover")),
                   "artifact_sha256": Name(SHA256_OR_NONE, "none"),
                   "expect_source": Name(SOURCE_OR_NONE, "none"),
                   "expect_build": Name(BUILD_OR_NONE, "none"),
                   "expect_current_source": Name(SOURCE_OR_NONE, "none"),
                   "expect_current_build": Name(BUILD_OR_NONE, "none")}, timeout=1900),
        Operation("broker.grants", "read", "Standing owner grants (#1881): profiles, expiry, switches used in 24 h",
                  op_broker_grants),
        Operation("storage.remove-images", "approved",
                  "Owner-approved: remove the exact unused NEXOLAB images of a hash-bound inbox manifest (never -f)",
                  op_storage_remove_images, {"manifest_sha256": Name(SHA256)}, timeout=1800, heavy=True),
        Operation("storage.workspace-report", "read",
                  "#1876 dry run: size, age, protection class and references of every Commander workspace",
                  op_storage_workspace_report, {}, timeout=2400, heavy=True),
        Operation("storage.remove-workspaces", "approved",
                  "#1876 owner-approved removal of the exact superseded workspaces of a hash-bound manifest "
                  "(as the owner, no -f, refused on any protective reference)",
                  op_storage_remove_workspaces, {"manifest_sha256": Name(SHA256)}, timeout=3600, heavy=True),
        Operation("storage.workspace-tree", "read",
                  "DR space: lstat sizes, git state (ignored/untracked/modified/tracked) and recovery hints of the "
                  "children of one sub-path of a Commander workspace (no file contents)",
                  op_storage_workspace_tree, {"workspace": Name(WORKSPACE_NAME),
                                              "path": Name(TREE_PATH, "")}, timeout=2400, heavy=True),
        Operation("storage.remove-workspace-paths", "approved",
                  "Owner-approved removal of exact ignored/untracked sub-paths of one workspace from a hash-bound "
                  "manifest (as the owner; never tracked, modified, nested-repository, recovery-named or referenced)",
                  op_storage_remove_workspace_paths, {"manifest_sha256": Name(SHA256)}, timeout=3600, heavy=True),
        Operation("storage.inbox-report", "read",
                  "DR space: release ZIPs in the operator inbox with identity, LAN/HTTPS rollback role and Pi record "
                  "references", op_storage_inbox_report, {}, timeout=1200, heavy=True),
        Operation("storage.remove-inbox-artifacts", "approved",
                  "Owner-approved removal of exact candidate release ZIPs from the inbox (hash-bound manifest; never a "
                  "live, rollback, stack or referenced release)", op_storage_remove_inbox_artifacts,
                  {"manifest_sha256": Name(SHA256)}, timeout=1200, heavy=True),
        Operation("inventory.channels", "read",
                  "#1963 read-only channel inventory: one fixed SELECT in a read-only, time-bounded session (series "
                  "with last measurement, active bindings, catalog channels); no serials, addresses, keys or users",
                  op_inventory_channels, {}, timeout=60),
        Operation("telemetry.storage-report", "read",
                  "#1551 PostgreSQL volume size by area and largest relation files from lstat() only, growth per "
                  "day and days to the reserve (no SQL, no container command, no file contents)",
                  op_telemetry_storage_report, {}, timeout=600, heavy=True),
        Operation("storage.image-references", "read",
                  "Reconcile an inbox image manifest against root-only release/rollback/recovery/backup records",
                  op_storage_image_references, {"manifest_sha256": Name(SHA256)}, timeout=1000, heavy=True),
        Operation("wifi.connect-test", "approved",
                  "Owner-approved: one bounded Wi-Fi association attempt (in-memory MAC mode, Ethernet stays primary)",
                  op_wifi_connect_test, {"profile": Name(WIFI_PROFILE_NAME), "mac": Enum(("permanent", "random"))},
                  timeout=150),
        Operation("wifi.profile-remove", "approved", "Owner-approved: remove one inactive Wi-Fi profile",
                  op_wifi_profile_remove, {"profile": Name(WIFI_PROFILE_NAME)}, timeout=60),
        Operation("deploy.backend-loopback", "approved",
                  "Owner-approved WP2c Stage 3: phase=prove renders and proves the switch Compose files (no switch)",
                  op_deploy_backend_loopback,
                  {"phase": Enum(("prove",)), "retain_env": Enum(("none", "CORS_ALLOWED_ORIGINS"), "none")},
                  timeout=1000),
        Operation("network.tailscale-inspection-route", "approved",
                  "Owner-approved #1784: route Tailscale :8443 / and /api through the LAN gateway (backup, verify, "
                  "automatic restore) or restore the saved configuration",
                  op_tailscale_inspection_route, {"action": Enum(("apply", "restore"))}, timeout=180),
        Operation("network.tailscale-lan-route", "approved",
                  "#1874: Tailscale :8444 / -> LAN gateway (same-origin API and WebSocket), verified through "
                  "Tailscale HTTPS; every other serve entry must stay identical; restored on any failure",
                  op_tailscale_lan_route, {"action": Enum(("apply", "restore"))}, timeout=180),
        Operation("backup.health", "read", "DR backup units, config presence, bundle list, free space vs reserve",
                  op_backup_health),
        Operation("backup.start", "approved", "Owner-approved: start the installed DR backup unit once (#1630)",
                  op_backup_start, timeout=60),
        Operation("service.recover", "recover", "Restart an enabled NEXOLAB unit that is down / run endpoint repair",
                  op_service_recover, {"unit": Enum(tuple(RECOVERABLE_UNITS))}, timeout=90),
    ]
    return {o.name: o for o in ops}


# ----------------------------------------------------------------------------- audit


class Audit:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.lock = threading.Lock()
        self.seq = 0
        self.prev = "0" * 64
        self.seen: collections.OrderedDict[str, float] = collections.OrderedDict()
        # Production switches authorized by a standing grant (#1881), for the rolling 24 h limit.
        self.grant_switches: list[float] = []
        if path.exists():
            with path.open("rb") as handle:
                # One streaming pass over the whole chain: the replay cache keeps only the newest
                # REPLAY_MEMORY ids, but granted switches of the last 24 h are rebuilt from every entry
                # (diagnostic traffic must never reset the owner's daily limit, #1881 review).
                window_start = time.time() - GRANT_WINDOW_SECONDS
                for raw in handle:
                    try:
                        entry = json.loads(raw)
                    except ValueError:
                        continue
                    self.seq, self.prev = entry.get("seq", self.seq), entry.get("hash", self.prev)
                    grant = entry.get("grant")
                    ts = entry.get("ts", 0.0)
                    if (isinstance(grant, dict) and grant.get("switch") is True and type(ts) in (int, float)
                            and ts >= window_start):
                        self.grant_switches.append(float(ts))
                    if entry.get("request_id"):
                        self.remember(entry["request_id"], ts)

    def remember(self, request_id: str, ts: float) -> None:
        self.seen[request_id] = ts
        while len(self.seen) > REPLAY_MEMORY:
            self.seen.popitem(last=False)

    def claim(self, request_id: str) -> None:
        with self.lock:
            if request_id in self.seen:
                raise Rejected("replay", request_id)
            self.remember(request_id, time.time())

    def append(self, record: dict) -> dict:
        with self.lock:
            self.seq += 1
            entry = {"seq": self.seq, "ts": round(time.time(), 3), "prev": self.prev, **record}
            body = json.dumps(entry, sort_keys=True, separators=(",", ":"))
            entry["hash"] = hashlib.sha256(body.encode()).hexdigest()
            line = json.dumps(entry, sort_keys=True, separators=(",", ":")) + "\n"
            fd = os.open(self.path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o640)
            try:
                os.write(fd, line.encode())
                os.fsync(fd)
            finally:
                os.close(fd)
            self.prev = entry["hash"]
            return {"seq": entry["seq"], "hash": entry["hash"]}


def verify_audit(path: Path) -> tuple[bool, int, str]:
    prev, count = "0" * 64, 0
    with path.open("rb") as handle:
        for number, raw in enumerate(handle, 1):
            entry = json.loads(raw)
            claimed = entry.pop("hash")
            if entry.get("prev") != prev:
                return False, number, "broken chain"
            body = json.dumps(entry, sort_keys=True, separators=(",", ":"))
            if hashlib.sha256(body.encode()).hexdigest() != claimed:
                return False, number, "hash mismatch"
            prev, count = claimed, number
    return True, count, prev


# ----------------------------------------------------------------------------- approvals


def consume_approval(broker: "Broker", approval_id: Any, op: str, args: dict) -> dict:
    if type(approval_id) is not str or not APPROVAL_ID.fullmatch(approval_id):
        raise Rejected("approval_required", "this operation needs an owner approval id")
    assert_trusted(broker.approval_dir, broker.trusted_uid, directory=True)
    path = broker.approval_dir / f"{approval_id}.json"
    try:
        assert_trusted(path, broker.trusted_uid, directory=False)
    except Rejected:
        raise Rejected("approval_invalid", "approval missing, used or not owner-controlled") from None
    if stat.S_IMODE(path.lstat().st_mode) & 0o077:
        raise Rejected("approval_invalid", "approval file must be mode 0600")
    try:
        approval = json.loads(path.read_text(encoding="utf-8"))
    except ValueError:
        raise Rejected("approval_invalid", "unreadable approval") from None
    if approval.get("approval_id") != approval_id or approval.get("op") != op or approval.get("args") != args:
        raise Rejected("approval_mismatch", "approval is for a different operation or arguments")
    if not isinstance(approval.get("expires_at"), (int, float)) or approval["expires_at"] < time.time():
        raise Rejected("approval_expired", approval_id)
    used = path.with_name(f"{approval_id}.used-{int(time.time())}")
    os.rename(path, used)  # single use: consumed before the handler runs
    return {"approval_id": approval_id, "approved_by": approval.get("approved_by"), "reason": approval.get("reason")}


def cmd_grant(ns: argparse.Namespace, grant_dir: Path = GRANT_DIR) -> int:
    """Root only (#1881): write or replace the standing grant of a FIXED profile."""
    if os.geteuid() != 0:
        print("grant must run as root (owner via sudo); the development account cannot grant", file=sys.stderr)
        return 77
    if ns.profile not in GRANT_PROFILES:
        print(f"unknown grant profile: {ns.profile} (known: {', '.join(sorted(GRANT_PROFILES))})", file=sys.stderr)
        return 64
    now = time.time()
    record = {"grant_id": secrets.token_hex(16), "profile": ns.profile, "issued_at": now,
              "expires_at": now + ns.ttl_days * 86400, "max_switches_per_day": ns.max_switches_per_day,
              "granted_by": os.environ.get("SUDO_USER", "root"), "reason": ns.reason[:300]}
    grant_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    temporary = grant_dir / f".{ns.profile}.{record['grant_id']}.tmp"
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as handle:
        json.dump(record, handle, sort_keys=True)
    os.replace(temporary, grant_dir / f"{ns.profile}.json")
    profile = GRANT_PROFILES[ns.profile]
    print(json.dumps({"granted": ns.profile, "grant_id": record["grant_id"], "expires_in_days": ns.ttl_days,
                      "max_switches_per_day": ns.max_switches_per_day, "ops": sorted(profile["ops"]),
                      "revoke": f"sudo {INSTALL_DIR}/nexolab-operator-broker.py revoke --profile {ns.profile}"},
                     sort_keys=True))
    return 0


def cmd_revoke(ns: argparse.Namespace, grant_dir: Path = GRANT_DIR) -> int:
    """Root only (#1881): end a standing grant now; the file is kept as evidence."""
    if os.geteuid() != 0:
        print("revoke must run as root (owner via sudo)", file=sys.stderr)
        return 77
    if not GRANT_PROFILE_NAME.fullmatch(ns.profile):
        print("invalid profile name", file=sys.stderr)
        return 64
    path = grant_dir / f"{ns.profile}.json"
    if not path.exists():
        print(json.dumps({"revoked": ns.profile, "was_active": False}))
        return 0
    os.rename(path, grant_dir / f"{ns.profile}.revoked-{int(time.time())}")
    print(json.dumps({"revoked": ns.profile, "was_active": True}))
    return 0


def cmd_approve(ns: argparse.Namespace) -> int:
    if os.geteuid() != 0:
        print("approve must run as root (owner via sudo); the development account cannot approve", file=sys.stderr)
        return 77
    ops = production_ops()
    if ns.op not in ops or ops[ns.op].kind != "approved":
        print(f"unknown or not approval-gated operation: {ns.op}", file=sys.stderr)
        return 64
    raw: dict[str, Any] = {}
    for item in ns.arg or []:
        key, _, value = item.partition("=")
        raw[key] = int(value) if re.fullmatch(r"-?\d{1,9}", value) else value  # hashes stay strings
    try:
        args = validate_args(ops[ns.op].schema, raw)
    except Rejected as exc:
        print(f"invalid arguments: {exc.code} {exc.detail}", file=sys.stderr)
        return 64
    approval_id = secrets.token_hex(16)
    record = {"approval_id": approval_id, "op": ns.op, "args": args,
              "expires_at": time.time() + ns.ttl_minutes * 60,
              "approved_by": os.environ.get("SUDO_USER", "root"), "reason": ns.reason[:300]}
    APPROVAL_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = APPROVAL_DIR / f"{approval_id}.json"
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as handle:
        json.dump(record, handle, sort_keys=True)
    print(json.dumps({"approval_id": approval_id, "op": ns.op, "args": args,
                      "expires_in_minutes": ns.ttl_minutes}, sort_keys=True))
    return 0


# ----------------------------------------------------------------------------- server


class Broker:
    def __init__(self, *, ops: dict[str, Operation], allowed_uids: set[int], trusted_uid: int, install_dir: Path,
                 audit_path: Path, approval_dir: Path, report_dir: Path, lock_file: Path,
                 runner: Callable[[list[str], float], RunResult] = run, grant_dir: Path | None = None,
                 grant_profiles: dict[str, dict] | None = None) -> None:
        self.ops = ops
        self.allowed_uids = allowed_uids
        self.trusted_uid = trusted_uid
        self.install_dir = install_dir
        self.approval_dir = approval_dir
        self.grant_dir = grant_dir if grant_dir is not None else approval_dir.parent / "grants"
        self.grant_profiles = GRANT_PROFILES if grant_profiles is None else grant_profiles
        self.report_dir = report_dir
        self.lock_file = lock_file
        self.runner = runner
        self.audit = Audit(audit_path)
        self.slots = threading.BoundedSemaphore(MAX_CONCURRENT)
        self.heavy = threading.Lock()
        self.mutation = threading.Lock()

    def self_check(self) -> None:
        assert_trusted(Path(__file__).resolve(), self.trusted_uid, directory=False)
        assert_trusted(self.install_dir, self.trusted_uid, directory=True)
        for child in sorted(self.install_dir.rglob("*")):
            assert_trusted(child, self.trusted_uid, directory=child.is_dir() and not child.is_symlink())
        if self.approval_dir.exists():
            assert_trusted(self.approval_dir, self.trusted_uid, directory=True)
        if self.grant_dir.exists():
            assert_trusted(self.grant_dir, self.trusted_uid, directory=True)

    def handle(self, raw: bytes, peer: tuple[int, int, int]) -> dict:
        pid, uid, _gid = peer
        record: dict[str, Any] = {"peer_uid": uid, "peer_pid": pid}
        started = time.monotonic()
        try:
            if uid not in self.allowed_uids:
                raise Rejected("unauthorized_peer", f"uid {uid}")
            if len(raw) > MAX_REQUEST_BYTES:
                raise Rejected("request_too_large")
            try:
                request = json.loads(raw)
            except ValueError:
                raise Rejected("invalid_request", "not JSON") from None
            if not isinstance(request, dict):
                raise Rejected("invalid_request", "not an object")
            unknown = set(request) - {"v", "op", "args", "request_id", "ts", "approval_id"}
            if unknown:
                raise Rejected("invalid_request", f"unknown fields {sorted(unknown)}")
            if request.get("v") != PROTOCOL:
                raise Rejected("unsupported_protocol")
            op_name = request.get("op")
            if type(op_name) is not str or not OP_NAME.fullmatch(op_name):
                raise Rejected("invalid_request", "op")
            record["op"] = op_name
            request_id = request.get("request_id")
            if type(request_id) is not str or not REQUEST_ID.fullmatch(request_id):
                raise Rejected("invalid_request", "request_id must be a lowercase UUID4")
            record["request_id"] = request_id
            ts = request.get("ts")
            if type(ts) not in (int, float) or abs(time.time() - ts) > CLOCK_SKEW_SECONDS:
                raise Rejected("stale_request", "timestamp outside the replay window")
            op = self.ops.get(op_name)
            if op is None:
                raise Rejected("unknown_operation", op_name)
            args = validate_args(op.schema, request.get("args", {}))
            record["args"] = args
            self.audit.claim(request_id)
            if not self.slots.acquire(blocking=False):
                raise Rejected("busy", "too many concurrent requests")
            try:
                result = self.execute(op, args, request.get("approval_id"), record)
            finally:
                self.slots.release()
            result, redactions = redact_tree(result)
            encoded = json.dumps(result, sort_keys=True).encode()
            if len(encoded) > 2 * MAX_OUTPUT_BYTES:
                result = {"truncated_response": encoded[: MAX_OUTPUT_BYTES].decode("utf-8", "replace")}
                encoded = json.dumps(result).encode()
            record.update(status="ok", redactions=redactions, output_sha256=hashlib.sha256(encoded).hexdigest(),
                          output_bytes=len(encoded))
            response = {"ok": True, "op": op_name, "request_id": request_id, "result": result}
        except Rejected as exc:
            record.update(status="rejected", error=exc.code, detail=redact(exc.detail)[0])
            response = {"ok": False, "error": exc.code, "detail": record["detail"],
                        "request_id": record.get("request_id"), "op": record.get("op")}
        except Exception as exc:  # noqa: BLE001 - never leak a traceback to the caller
            record.update(status="error", error="internal_error", detail=type(exc).__name__)
            response = {"ok": False, "error": "internal_error", "request_id": record.get("request_id")}
        record["duration_ms"] = int((time.monotonic() - started) * 1000)
        response["receipt"] = self.audit.append(record)
        return response

    def execute(self, op: Operation, args: dict, approval_id: Any, record: dict) -> dict:
        if op.kind == "read":
            if op.heavy:
                if not self.heavy.acquire(blocking=False):
                    raise Rejected("busy", "another heavy diagnostic is running")
                try:
                    return op.handler(self, args)
                finally:
                    self.heavy.release()
            return op.handler(self, args)
        if op.kind not in ("recover", "approved"):
            raise Rejected("internal_error", "unknown operation kind")
        self.self_check()  # privileged code must still be owner-controlled before any change
        if not self.mutation.acquire(blocking=False):
            raise Rejected("busy", "another state-changing operation is running")
        try:
            self.lock_file.parent.mkdir(parents=True, exist_ok=True)
            with open(self.lock_file, "a") as lock:
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    raise Rejected("busy", "mutation lock held") from None
                if op.kind == "approved":
                    if approval_id is None:  # #1881: an explicit owner approval always takes precedence
                        record["grant"] = authorize_by_grant(self, op.name, args)
                    else:
                        record["approval"] = consume_approval(self, approval_id, op.name, args)
                return op.handler(self, args)
        finally:
            self.mutation.release()


def peer_credentials(sock: socket.socket) -> tuple[int, int, int]:
    data = sock.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize("3i"))
    return struct.unpack("3i", data)


def read_request(sock: socket.socket) -> bytes:
    sock.settimeout(10)
    data = b""
    while b"\n" not in data and len(data) <= MAX_REQUEST_BYTES:
        chunk = sock.recv(MAX_REQUEST_BYTES + 1)
        if not chunk:
            break
        data += chunk
    if b"\n" not in data and len(data) > MAX_REQUEST_BYTES:
        drained = 0  # let an oversized sender finish, so it can read the rejection
        try:
            while drained < 1024 * 1024 and (chunk := sock.recv(65536)):
                drained += len(chunk)
        except OSError:
            pass
    return data.split(b"\n", 1)[0] if b"\n" in data else data


def make_server(broker: Broker, listener: socket.socket) -> socketserver.ThreadingUnixStreamServer:
    class Handler(socketserver.BaseRequestHandler):
        def handle(self) -> None:
            try:
                peer = peer_credentials(self.request)
                raw = read_request(self.request)
            except (OSError, struct.error):
                return
            response = broker.handle(raw, peer)
            try:
                self.request.settimeout(30)
                self.request.sendall(json.dumps(response, sort_keys=True).encode() + b"\n")
            except OSError:
                pass

    server = socketserver.ThreadingUnixStreamServer(listener.getsockname(), Handler, bind_and_activate=False)
    server.socket.close()
    server.socket = listener
    server.daemon_threads = True
    return server


def systemd_listener() -> socket.socket | None:
    if os.environ.get("LISTEN_PID") == str(os.getpid()) and os.environ.get("LISTEN_FDS") == "1":
        return socket.socket(fileno=3)
    return None


def cmd_serve(ns: argparse.Namespace) -> int:
    test_mode = ns.test_socket is not None
    if test_mode and os.geteuid() == 0:
        print("test options are refused when running as root", file=sys.stderr)
        return 77
    allowed = {int(u) for u in (ns.allowed_uids or os.environ.get(ALLOWED_UIDS_ENV, "")).split(",") if u.strip()}
    if not allowed or (not test_mode and 0 in allowed):
        print("no allowed peer uid configured (root is never a client)", file=sys.stderr)
        return 78
    ops = production_ops()
    test_profiles: dict[str, dict] = {}
    if test_mode:
        from importlib import util  # test-only operations, never loaded by the installed unit
        spec = util.spec_from_file_location("broker_test_ops", ns.test_ops)
        module = util.module_from_spec(spec)
        assert spec.loader is not None
        spec.loader.exec_module(module)
        ops.update(module.operations(sys.modules[__name__]))
        test_profiles = getattr(module, "grant_profiles", dict)()
    root = Path(ns.state_root) if ns.state_root else None
    broker = Broker(
        ops=ops, allowed_uids=allowed, trusted_uid=os.geteuid() if test_mode else 0,
        install_dir=Path(ns.install_dir) if ns.install_dir else INSTALL_DIR,
        audit_path=root / "audit.jsonl" if root else AUDIT_LOG,
        approval_dir=root / "approvals" if root else APPROVAL_DIR,
        grant_dir=root / "grants" if root else GRANT_DIR,
        grant_profiles={**GRANT_PROFILES, **test_profiles},
        report_dir=root / "reports" if root else REPORT_DIR,
        lock_file=root / "mutation.lock" if root else LOCK_FILE)
    try:
        broker.self_check()
    except Rejected as exc:
        print(f"REFUSING TO START: {exc.code} {exc.detail}", file=sys.stderr)
        return 78
    if test_mode:
        listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        listener.bind(ns.test_socket)
        listener.listen(16)
    else:
        listener = systemd_listener()
        if listener is None:
            print("expected a systemd socket on fd 3 (nexolab-operator-broker.socket)", file=sys.stderr)
            return 78
    server = make_server(broker, listener)
    signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=server.shutdown, daemon=True).start())
    print(f"nexolab-operator-broker {VERSION} ready ops={len(ops)} allowed_uids={sorted(allowed)}", flush=True)
    server.serve_forever(poll_interval=0.5)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    serve = sub.add_parser("serve")
    serve.add_argument("--allowed-uids")
    serve.add_argument("--install-dir")
    serve.add_argument("--state-root", help=argparse.SUPPRESS)
    serve.add_argument("--test-socket", help=argparse.SUPPRESS)
    serve.add_argument("--test-ops", help=argparse.SUPPRESS)
    approve = sub.add_parser("approve")
    approve.add_argument("--op", required=True)
    approve.add_argument("--arg", action="append")
    approve.add_argument("--ttl-minutes", type=int, default=60, choices=range(1, 24 * 60 + 1), metavar="1..1440")
    approve.add_argument("--reason", default="")
    grant = sub.add_parser("grant")
    grant.add_argument("--profile", required=True)
    grant.add_argument("--ttl-days", type=int, default=14, choices=range(1, GRANT_MAX_TTL_DAYS + 1),
                       metavar=f"1..{GRANT_MAX_TTL_DAYS}")
    grant.add_argument("--max-switches-per-day", type=int, default=2, choices=range(1, GRANT_MAX_SWITCHES + 1),
                       metavar=f"1..{GRANT_MAX_SWITCHES}")
    grant.add_argument("--reason", default="")
    revoke = sub.add_parser("revoke")
    revoke.add_argument("--profile", required=True)
    check = sub.add_parser("verify-audit")
    check.add_argument("path", nargs="?", default=str(AUDIT_LOG))
    ns = parser.parse_args(argv)
    if ns.command == "serve":
        if (ns.state_root or ns.test_ops) and not ns.test_socket:
            parser.error("--state-root/--test-ops are test-only and require --test-socket")
        return cmd_serve(ns)
    if ns.command == "approve":
        return cmd_approve(ns)
    if ns.command == "grant":
        return cmd_grant(ns)
    if ns.command == "revoke":
        return cmd_revoke(ns)
    ok, count, last = verify_audit(Path(ns.path))
    print(json.dumps({"ok": ok, "entries": count, "last": last}))
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
