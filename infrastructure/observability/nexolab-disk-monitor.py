#!/usr/bin/env python3
"""#1877: read-only SSD capacity monitor for the Pi (Prometheus textfile + release preflight).

Measures, never reclaims:
- free/total bytes of the root filesystem and the 20 GiB protected reserve;
- systemd journal size (bounded walk, no symlinks);
- Docker image count, image/build-cache size and reclaimable bytes when the Docker CLI is readable
  (optional: `nexolab_disk_docker_ok 0` when it is not);
- a free-space forecast (days until the reserve) from a small local history, least squares over 24 h.

`monitor` writes the fixed `disk-space.prom` atomically into the textfile directory served by
`scripts/serve-prometheus-textfile.py`. `preflight` prints `free - need - reserve` for a release tool and exits 1
when the release would cut into the reserve. Offline only; no network, no deletion, no database access.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
import time
from pathlib import Path

GIB = 1024**3
RESERVE_BYTES = 20 * GIB
FIXED_NAME = "disk-space.prom"
HISTORY_KEEP_SECONDS = 7 * 86400
HISTORY_MAX_POINTS = 2100
FORECAST_WINDOW_SECONDS = 86400
FORECAST_MIN_SPAN_SECONDS = 6 * 3600
FORECAST_CAP_DAYS = 3650.0
JOURNAL_DIR = Path("/var/log/journal")
JOURNAL_MAX_FILES = 20_000
DOCKER_TIMEOUT = 60
SIZE = re.compile(r"^\s*([0-9]+(?:\.[0-9]+)?)\s*([kKMGTP]?B)\b")
UNITS = {"B": 1, "kB": 1000, "KB": 1000, "MB": 1000**2, "GB": 1000**3, "TB": 1000**4, "PB": 1000**5}


def parse_size(text: str) -> int | None:
    """Docker prints decimal units ("28.75GB", "15.97GB (55%)", "0B")."""
    match = SIZE.match(text or "")
    if not match:
        return None
    return int(float(match.group(1)) * UNITS[match.group(2)])


def filesystem(root: Path) -> tuple[int, int]:
    st = os.statvfs(root)
    return st.f_bavail * st.f_frsize, st.f_blocks * st.f_frsize


def journal_bytes(root: Path = JOURNAL_DIR) -> int | None:
    if not root.is_dir() or root.is_symlink():
        return None
    total, seen = 0, 0
    try:
        for current, dirs, files in os.walk(root, followlinks=False):
            dirs[:] = [d for d in dirs if not (Path(current) / d).is_symlink()]
            for name in files:
                seen += 1
                if seen > JOURNAL_MAX_FILES:
                    return None
                try:
                    st = (Path(current) / name).lstat()
                except OSError:
                    continue
                if stat.S_ISREG(st.st_mode):
                    total += st.st_blocks * 512
    except OSError:
        return None
    return total


def docker_usage(runner=subprocess.run) -> dict | None:
    """`docker system df` only (read-only). None when the CLI or socket is not readable."""
    try:
        done = runner(["docker", "system", "df", "--format", "{{json .}}"], capture_output=True, text=True,
                      timeout=DOCKER_TIMEOUT, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if done.returncode != 0:
        return None
    rows = {}
    for line in done.stdout.splitlines():
        try:
            row = json.loads(line)
        except ValueError:
            return None
        if isinstance(row, dict) and isinstance(row.get("Type"), str):
            rows[row["Type"]] = row
    images, cache = rows.get("Images"), rows.get("Build Cache")
    if not images or not cache:
        return None
    try:
        count = int(images.get("TotalCount", ""))
    except ValueError:
        return None
    values = {"image_count": count, "images_bytes": parse_size(images.get("Size", "")),
              "images_reclaimable_bytes": parse_size(images.get("Reclaimable", "")),
              "build_cache_bytes": parse_size(cache.get("Size", "")),
              "build_cache_reclaimable_bytes": parse_size(cache.get("Reclaimable", ""))}
    return None if any(v is None for v in values.values()) else values


def load_history(path: Path) -> list[list[float]]:
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
        with os.fdopen(fd, "rb") as handle:
            data = json.loads(handle.read(1_048_576))
    except (OSError, ValueError):
        return []
    points = data.get("points") if isinstance(data, dict) else None
    if not isinstance(points, list):
        return []
    return [[float(p[0]), float(p[1])] for p in points
            if isinstance(p, list) and len(p) == 2 and all(isinstance(v, (int, float)) for v in p)]


def update_history(points: list[list[float]], now: float, free: int) -> list[list[float]]:
    kept = [p for p in points if now - HISTORY_KEEP_SECONDS <= p[0] < now]
    kept.append([now, float(free)])
    return kept[-HISTORY_MAX_POINTS:]


def forecast_days(points: list[list[float]], now: float, free: int, reserve: int) -> float | None:
    """Days until free space reaches the reserve at the 24 h trend; None if the span is too short."""
    window = [p for p in points if p[0] >= now - FORECAST_WINDOW_SECONDS]
    if len(window) < 3 or window[-1][0] - window[0][0] < FORECAST_MIN_SPAN_SECONDS:
        return None
    n = len(window)
    mean_t = sum(p[0] for p in window) / n
    mean_f = sum(p[1] for p in window) / n
    var = sum((p[0] - mean_t) ** 2 for p in window)
    if var <= 0:
        return None
    slope = sum((p[0] - mean_t) * (p[1] - mean_f) for p in window) / var   # bytes per second
    if free <= reserve:
        return 0.0
    if slope >= 0:
        return FORECAST_CAP_DAYS
    return min(FORECAST_CAP_DAYS, (free - reserve) / (-slope) / 86400)


def render(now: int, free: int, total: int, reserve: int, journal: int | None, docker: dict | None,
           days: float | None) -> bytes:
    rows: list[str] = []

    def gauge(name: str, help_text: str, value: float) -> None:
        rows.extend([f"# HELP {name} {help_text}", f"# TYPE {name} gauge",
                     f"{name} {int(value) if float(value).is_integer() else round(value, 3)}"])

    gauge("nexolab_disk_monitor_last_run_timestamp_seconds", "Last completed disk monitor run in Unix seconds.", now)
    gauge("nexolab_disk_free_bytes", "Free bytes available to unprivileged users on the root filesystem.", free)
    gauge("nexolab_disk_total_bytes", "Total bytes of the root filesystem.", total)
    gauge("nexolab_disk_reserve_bytes", "Protected free-space reserve that releases must never cut into.", reserve)
    gauge("nexolab_disk_headroom_bytes", "Free bytes above the protected reserve (negative when inside it).",
          free - reserve)
    gauge("nexolab_disk_journal_ok", "1 when the journal size was measured.", journal is not None)
    if journal is not None:
        gauge("nexolab_disk_journal_bytes", "Bytes used by the systemd journal.", journal)
    gauge("nexolab_disk_docker_ok", "1 when Docker usage was readable (read-only docker system df).",
          docker is not None)
    if docker is not None:
        gauge("nexolab_disk_docker_images", "Number of Docker images.", docker["image_count"])
        gauge("nexolab_disk_docker_images_bytes", "Docker image bytes (docker system df).", docker["images_bytes"])
        gauge("nexolab_disk_docker_images_reclaimable_bytes", "Docker image bytes not used by any container.",
              docker["images_reclaimable_bytes"])
        gauge("nexolab_disk_docker_build_cache_bytes", "Docker build cache bytes.", docker["build_cache_bytes"])
        gauge("nexolab_disk_docker_build_cache_reclaimable_bytes", "Reclaimable Docker build cache bytes.",
              docker["build_cache_reclaimable_bytes"])
    gauge("nexolab_disk_forecast_ok", "1 when a 24 h free-space trend was available.", days is not None)
    if days is not None:
        gauge("nexolab_disk_forecast_days_to_reserve",
              f"Days until free space reaches the reserve at the 24 h trend (capped at {int(FORECAST_CAP_DAYS)}).",
              days)
    return ("\n".join(rows) + "\n").encode()


def atomic_write(path: Path, data: bytes, mode: int = 0o644) -> None:
    parent = path.parent
    st = parent.lstat()
    if not stat.S_ISDIR(st.st_mode):
        raise ValueError(f"{parent} must be a real directory")
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", dir=parent)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(tmp, mode)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except FileNotFoundError:
            pass
        raise


def cmd_monitor(args: argparse.Namespace) -> int:
    output = Path(args.output)
    if output.name != FIXED_NAME:
        print(f"output file must be named {FIXED_NAME}", file=sys.stderr)
        return 2
    now = int(time.time())
    free, total = filesystem(Path(args.root))
    history_path = Path(args.history)
    points = update_history(load_history(history_path), now, free)
    days = forecast_days(points, now, free, args.reserve_bytes)
    docker = None if args.no_docker else docker_usage()
    journal = journal_bytes(Path(args.journal_dir))
    atomic_write(history_path, json.dumps({"schema": 1, "points": points}).encode(), 0o600)
    atomic_write(output, render(now, free, total, args.reserve_bytes, journal, docker, days))
    print(f"DISK_MONITOR_OK free={free} headroom={free - args.reserve_bytes} "
          f"forecast_days={'n/a' if days is None else round(days, 1)} docker={'ok' if docker else 'n/a'}")
    return 0


def preflight(free: int, need: int, reserve: int) -> tuple[bool, int]:
    if need < 0 or reserve < RESERVE_BYTES:
        raise ValueError("need must be >= 0 and the reserve >= 20 GiB")
    margin = free - need - reserve
    return margin >= 0, margin


def cmd_preflight(args: argparse.Namespace) -> int:
    free, _ = filesystem(Path(args.root))
    ok, margin = preflight(free, args.need_bytes, args.reserve_bytes)
    print(json.dumps({"status": "DISK_PREFLIGHT_OK" if ok else "DISK_PREFLIGHT_SHORT", "free_bytes": free,
                      "need_bytes": args.need_bytes, "reserve_bytes": args.reserve_bytes, "margin_bytes": margin,
                      "short_bytes": max(0, -margin)}, sort_keys=True))
    return 0 if ok else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    mon = sub.add_parser("monitor", help="measure and write the Prometheus textfile")
    mon.add_argument("--output", required=True, help=f"path ending in {FIXED_NAME}")
    mon.add_argument("--history", required=True, help="small JSON history used for the forecast")
    mon.add_argument("--root", default="/")
    mon.add_argument("--journal-dir", default=str(JOURNAL_DIR))
    mon.add_argument("--reserve-bytes", type=int, default=RESERVE_BYTES)
    mon.add_argument("--no-docker", action="store_true")
    mon.set_defaults(func=cmd_monitor)
    pre = sub.add_parser("preflight", help="free - need - reserve for a release; exit 1 when short")
    pre.add_argument("--need-bytes", type=int, required=True)
    pre.add_argument("--root", default="/")
    pre.add_argument("--reserve-bytes", type=int, default=RESERVE_BYTES)
    pre.set_defaults(func=cmd_preflight)
    args = parser.parse_args(argv)
    if getattr(args, "reserve_bytes", RESERVE_BYTES) < RESERVE_BYTES:
        print("the reserve can be raised but never lowered below 20 GiB", file=sys.stderr)
        return 2
    if getattr(args, "need_bytes", 0) < 0:
        print("--need-bytes must not be negative", file=sys.stderr)
        return 2
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
