"""Offline, read-only check before switching the NEXOLAB textfile exporter (#2529)."""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
import re
import runpy
import stat
import time

ROOT = Path(__file__).resolve().parents[3]
read_metrics = runpy.run_path(str(ROOT / "scripts/serve-prometheus-textfile.py"))["read_metrics"]
GIB = 1024**3
LEGACY = {
    "nexolab_dr_last_verified_backup_timestamp_seconds",
    "nexolab_dr_last_off_host_copy_timestamp_seconds",
    "nexolab_dr_last_restore_rehearsal_timestamp_seconds",
    "nexolab_dr_last_bundle_verification_success",
}
# The existing local writers emit scalar gauges, with a single status label on Backup Lite.
SAMPLE = re.compile(r'([a-zA-Z_:][a-zA-Z0-9_:]*(?:\{status="[A-Za-z0-9_-]+"\})?)\s+'
                    r'([+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)')


def samples(content: bytes) -> dict[str, float]:
    values: dict[str, float] = {}
    for line in content.decode("utf-8").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        match = SAMPLE.fullmatch(line.strip())
        if not match or not math.isfinite(value := float(match[2])):
            raise ValueError("unsupported or non-finite sample")
        if match[1] in values:
            raise ValueError("duplicate series")
        values[match[1]] = value
    return values


def check(directory: Path, now: float) -> dict:
    if not stat.S_ISDIR(directory.lstat().st_mode):
        raise ValueError("expected a real metrics directory")
    # Reject special files before the exporter can block opening a FIFO.
    files = [item for item in directory.iterdir() if item.suffix == ".prom"]
    if any(not stat.S_ISREG(item.lstat().st_mode) for item in files):
        raise ValueError("unsafe textfile")
    previous = samples(read_metrics(directory / "disaster-recovery.prom"))
    disk = samples(read_metrics(directory / "disk-space.prom"))
    merged = samples(read_metrics(directory))
    if not LEGACY <= previous.keys() or not previous.items() <= merged.items():
        raise ValueError("missing or changed legacy DR samples")
    if not disk.items() <= merged.items():
        raise ValueError("disk samples changed during validation, repeat the check")

    def gauge(key: str) -> float:
        name = "nexolab_disk_" + key
        if name not in disk:
            raise ValueError("missing disk gauge " + key)
        return disk[name]

    age = now - gauge("monitor_last_run_timestamp_seconds")
    if not 0 <= age <= 3600:
        raise ValueError("stale or future disk sample")
    free, total, reserve = gauge("free_bytes"), gauge("total_bytes"), gauge("reserve_bytes")
    if not (0 <= free <= total and reserve >= 20 * GIB and gauge("headroom_bytes") == free - reserve):
        raise ValueError("inconsistent capacity or unsafe reserve")
    groups = {
        "forecast": ("days_to_reserve",),
        "journal": ("bytes",),
        "docker": ("images", "images_bytes", "images_reclaimable_bytes",
                   "build_cache_bytes", "build_cache_reclaimable_bytes"),
    }
    for group, fields in groups.items():
        available = gauge(group + "_ok")
        if available not in (0, 1):
            raise ValueError("invalid availability flag")
        for field in fields:
            key = group + "_" + field
            if available and gauge(key) < 0:
                raise ValueError("negative measurement")
            if not available and "nexolab_disk_" + key in disk:
                raise ValueError("measurement for unavailable group")
    return {"files": len(files), "legacy_preserved": len(previous), "samples": len(merged),
            "age_seconds": int(age), "free_bytes": int(free), "reserve_bytes": int(reserve)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(check(args.directory, time.time()), sort_keys=True))
    except (OSError, ValueError) as error:
        parser.exit(1, f"Disk scrape check failed ({type(error).__name__}). Check files, age and capacity.\n")
