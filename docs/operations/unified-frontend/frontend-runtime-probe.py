#!/usr/bin/env python3
"""Read-only before/after probe for the unified frontend runtime (#2330, ADR 0013).

Measures, without credentials and without writing anything:
- every Next.js server process: resident memory and CPU time (from /proc);
- host memory, swap, load and root free space;
- page latency of each frontend runtime (`GET /api/runtime-identity`, unauthenticated by design) and its source commit;
- telemetry freshness from the Device Agent health endpoint: ages and counts only, never identifiers.

Only GET requests to loopback or private LAN addresses are sent. Usage:

    python3 -I -B frontend-runtime-probe.py [--samples 5] [--target URL ...]
"""
from __future__ import annotations

import argparse
import ipaddress
import json
import os
import statistics
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

DEFAULT_TARGETS = (
    "http://127.0.0.1:3105/api/runtime-identity",  # HTTPS runtime (behind Funnel and oauth2-proxy)
    "http://172.18.48.66:3000/api/runtime-identity",  # Docker dashboard (behind the LAN gateway)
    "http://127.0.0.1:3104/api/runtime-identity",  # lab.nexolab runtime
)
DEFAULT_HEALTH = "http://127.0.0.1:8081/health"
NEXT_MARKERS = ("next-server", "next start", "next/dist/bin/next")


def allowed_url(url: str) -> bool:
    """GET targets must be plain HTTP on loopback or a private address: the probe never leaves the host's LAN."""
    parts = urlsplit(url)
    if parts.scheme != "http" or parts.username or parts.password or not parts.hostname:
        return False
    try:
        address = ipaddress.ip_address(parts.hostname)
    except ValueError:
        return False
    return address.is_loopback or address.is_private


def meminfo(text: str) -> dict:
    values = {}
    for line in text.splitlines():
        key, _, rest = line.partition(":")
        number = rest.strip().split(" ")[0]
        if number.isdigit():
            values[key] = int(number) * 1024
    total, available = values.get("MemTotal", 0), values.get("MemAvailable", 0)
    swap_total, swap_free = values.get("SwapTotal", 0), values.get("SwapFree", 0)
    return {"mem_total_bytes": total, "mem_used_bytes": total - available,
            "swap_used_bytes": swap_total - swap_free}


def process_row(stat_text: str, status_text: str, ticks: int) -> dict:
    """RSS from /proc/<pid>/status and CPU seconds (user + system) from /proc/<pid>/stat."""
    fields = stat_text[stat_text.rindex(")") + 2:].split()
    cpu_seconds = (int(fields[11]) + int(fields[12])) / ticks
    rss = 0
    for line in status_text.splitlines():
        if line.startswith("VmRSS:"):
            rss = int(line.split()[1]) * 1024
    return {"rss_bytes": rss, "cpu_seconds": round(cpu_seconds, 2)}


def next_processes(proc: Path = Path("/proc")) -> list[dict]:
    rows = []
    ticks = os.sysconf("SC_CLK_TCK")
    for entry in proc.iterdir():
        if not entry.name.isdigit():
            continue
        try:
            cmdline = (entry / "cmdline").read_bytes().replace(b"\0", b" ").decode("utf-8", "replace")
            if not any(marker in cmdline for marker in NEXT_MARKERS):
                continue
            row = process_row((entry / "stat").read_text(), (entry / "status").read_text(), ticks)
        except (OSError, ValueError, IndexError):
            continue
        rows.append({"pid": int(entry.name), **row})
    return sorted(rows, key=lambda row: row["pid"])


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect is reported as its status, never followed: it could lead off the host's LAN (#2331 review)."""

    def redirect_request(self, *_args, **_kwargs):  # noqa: ANN002, ANN003
        return None


# no proxies from the environment either: every request goes straight to the checked address
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())


def timed_get(url: str, timeout: float = 5.0, limit: int = 65536) -> tuple[float | None, int | None, bytes]:
    if not allowed_url(url):
        raise ValueError(f"refused target {url}: only http on loopback or private addresses")
    request = urllib.request.Request(url, method="GET", headers={"Accept": "application/json"})
    started = time.monotonic()
    try:
        with _OPENER.open(request, timeout=timeout) as response:  # noqa: S310 (checked above)
            body = response.read(limit)
            return (time.monotonic() - started) * 1000, response.status, body
    except urllib.error.HTTPError as error:  # an HTTP status (3xx included) is a measured answer
        return (time.monotonic() - started) * 1000, error.code, b""
    except OSError:
        return None, None, b""


def probe_target(url: str, samples: int) -> dict:
    latencies, status, commit = [], None, None
    for _ in range(samples):
        elapsed, status, body = timed_get(url)
        if elapsed is None:
            continue
        latencies.append(elapsed)
        try:
            commit = (json.loads(body).get("source_commit") or "")[:12] or commit
        except (ValueError, AttributeError):
            pass
    return {"url": url, "reachable": bool(latencies), "status": status, "source_commit": commit,
            "latency_ms_median": round(statistics.median(latencies), 1) if latencies else None,
            "latency_ms_max": round(max(latencies), 1) if latencies else None}


def age_seconds(value: object, now: datetime) -> float | None:
    if not isinstance(value, str):
        return None
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return round((now - moment).total_seconds(), 1)


def telemetry_freshness(health: dict, now: datetime) -> dict:
    """Ages and counts only: no node, device, channel or adapter identifiers leave the probe."""
    return {"status": health.get("status"), "mqtt_connected": health.get("mqtt_connected"),
            "queue_depth": health.get("queue_depth"),
            "last_sample_age_s": age_seconds(health.get("last_sample_at"), now),
            "last_publish_age_s": age_seconds(health.get("last_publish_at"), now)}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--samples", type=int, default=5)
    parser.add_argument("--target", action="append")
    parser.add_argument("--health", default=DEFAULT_HEALTH)
    args = parser.parse_args(argv)
    targets = args.target or list(DEFAULT_TARGETS)
    for url in [*targets, args.health]:
        if not allowed_url(url):
            print(f"refused target {url}: only http on loopback or private addresses", file=sys.stderr)
            return 64
    now = datetime.now(timezone.utc)
    disk = os.statvfs("/")
    load = Path("/proc/loadavg").read_text().split()[:3]
    report = {
        "probe": "nexolab-frontend-runtime-probe/v1",
        "measured_at": now.isoformat(timespec="seconds"),
        "host": {**meminfo(Path("/proc/meminfo").read_text()), "load_average": [float(x) for x in load],
                 "root_free_bytes": disk.f_bavail * disk.f_frsize},
        "next_processes": next_processes(),
        "frontends": [probe_target(url, max(1, min(args.samples, 20))) for url in targets],
    }
    _, status, body = timed_get(args.health, limit=8 * 1024 * 1024)  # health lists the latest values
    # #2331 review: ages are measured when the health answer arrives, not when the probe started
    answered = datetime.now(timezone.utc)
    try:
        report["telemetry"] = (
            telemetry_freshness(json.loads(body), answered) if status == 200 else {"reachable": False}
        )
    except ValueError:
        report["telemetry"] = {"reachable": False}
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
