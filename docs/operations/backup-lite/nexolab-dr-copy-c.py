#!/usr/bin/env python3
"""Off-device copy C in two commands (#1631 tool, owner-run as root on nexolab-edge-01).

  prepare --partition /dev/sdX1 --confirm-serial <SERIAL>
      once per new medium: formats that partition ext4 with the label nexolab-dr-c and enrols it as a
      dedicated_media destination. Refused for the disk that holds /, the backups or the key, for a mounted
      partition, or when the disk's serial differs from --confirm-serial (read it with
      `lsblk -dno NAME,MODEL,SERIAL`). Formatting erases that medium only.

  copy
      mounts the medium by its label (nodev,nosuid,noexec), copies the newest Backup Lite set that reached
      LOCAL_RESTORE_VERIFIED with the installed #1631 tool (authenticated with the key before copying, read back,
      custody receipt), re-verifies the destination, reports its retention (nothing is deleted) and unmounts.

  status
      read-only: whether the medium is present and the newest custody receipt.

Only encrypted bundles leave the host; the key is read by the #1631 tool to authenticate and is never copied.
Exit codes: 0 done, 1 a step failed (the medium is unmounted, nothing on the host changed), 2 refused.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import signal
import subprocess
import sys
from datetime import datetime
from pathlib import Path

LABEL = "nexolab-dr-c"
LABEL_DIR = Path("/dev/disk/by-label")
MOUNTPOINT = Path("/mnt/nexolab-dr-c")
SUBDIR = "nexolab"
BACKUP_DIR = Path("/var/backups/nexolab/dr")
RECEIPTS_DIR = Path("/var/backups/nexolab/dr-custody")
KEY_FILE = Path("/etc/nexolab/dr-backup.key")
COPY_TOOL = Path("/usr/local/lib/nexolab-dr/nexolab-dr-offdevice-copy.py")
VERIFIED_STATUS = "LOCAL_RESTORE_VERIFIED"
PARTITION = re.compile(r"^/dev/(sd[a-z]+[0-9]+|nvme[0-9]+n[0-9]+p[0-9]+|mmcblk[0-9]+p[0-9]+)$")
SERIAL = re.compile(r"^[A-Za-z0-9._-]{1,64}$")


class Refused(Exception):
    """Nothing was changed."""


class StepFailed(Exception):
    """A step failed after a change began; the medium is unmounted in every case."""


class Interrupted(StepFailed):
    """SIGTERM/SIGHUP/SIGINT: raised inside the wait; the active child gets SIGTERM first (the #1631 tool removes its
    partial file), and every finally block (the unmount) runs before the exit."""


CHILD_GRACE_SECONDS = 60
_INTERRUPTED = False


def _terminate(signum, _frame) -> None:
    global _INTERRUPTED
    if _INTERRUPTED:  # already unwinding: let the cleanup finish
        return
    _INTERRUPTED = True
    raise Interrupted(f"stopped by signal {signum}; the active step was stopped and the medium unmounted")


def run(argv: list[str], timeout: int = 600, check: bool = True) -> subprocess.CompletedProcess:
    """#2419 review: on an interruption or a timeout the child first gets SIGTERM and up to CHILD_GRACE_SECONDS to
    clean up (the #1631 copy removes its .partial file); only then SIGKILL. Never SIGKILL first."""
    process = subprocess.Popen(argv, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        out, err = process.communicate(timeout=timeout)
    except BaseException:
        if process.poll() is None:
            process.send_signal(signal.SIGTERM)
            try:
                process.communicate(timeout=CHILD_GRACE_SECONDS)
            except subprocess.TimeoutExpired:
                process.kill()
                process.communicate()
        raise
    result = subprocess.CompletedProcess(argv, process.returncode, out, err)
    if check and result.returncode != 0:
        raise StepFailed(f"{' '.join(argv[:4])} exited {result.returncode}: {(result.stderr or result.stdout)[-400:]}")
    return result


def parent_disk(device: str) -> str:
    name = run(["lsblk", "-no", "PKNAME", device]).stdout.strip().splitlines()
    if not name or not name[0]:
        raise Refused(f"{device} is not a partition of a disk")
    return "/dev/" + name[0].strip()


def disks_of(device: str) -> set[str]:
    """Every physical disk under a block device (partition, LVM, dm-crypt, RAID): lsblk's inverse tree."""
    listed = run(["lsblk", "-nslo", "NAME,TYPE", device]).stdout.split("\n")
    disks = {"/dev/" + parts[0] for parts in (line.split() for line in listed) if len(parts) == 2 and parts[1] == "disk"}
    if not disks:
        raise Refused(f"cannot resolve the physical disk under {device}; nothing was formatted")
    return disks


def disks_of_path(path: Path) -> set[str]:
    """#2419 review: --nofsroot drops the [/subvolume] or bind-mount suffix; any non-device source refuses."""
    source = run(["findmnt", "-n", "-o", "SOURCE", "--nofsroot", "--target", str(path)]).stdout.strip()
    if not source.startswith("/dev/"):
        raise Refused(f"{path} is on {source or 'an unknown source'}, not a block device; nothing was formatted")
    return disks_of(source)


def mounted(device: str) -> bool:
    return bool(run(["lsblk", "-no", "MOUNTPOINTS", device]).stdout.strip())


def copy_tool(*args: str, timeout: int = 7200) -> dict:
    result = run([sys.executable, "-I", "-B", str(COPY_TOOL), *args], timeout=timeout, check=False)
    if result.returncode != 0:
        raise StepFailed(f"#1631 {args[0]} exited {result.returncode}: {(result.stderr or result.stdout)[-400:]}")
    lines = [line for line in result.stdout.splitlines() if line.strip()]
    return json.loads(lines[-1]) if lines else {}


def mount_medium(device: str) -> None:
    MOUNTPOINT.mkdir(mode=0o700, parents=True, exist_ok=True)
    if run(["findmnt", "-n", str(MOUNTPOINT)], check=False).stdout.strip():
        raise Refused(f"{MOUNTPOINT} is already mounted; unmount it first")
    run(["mount", "-o", "nodev,nosuid,noexec", device, str(MOUNTPOINT)], timeout=120)


def unmount_medium() -> None:
    run(["sync"], timeout=300, check=False)
    if run(["findmnt", "-n", str(MOUNTPOINT)], check=False).stdout.strip():
        run(["umount", str(MOUNTPOINT)], timeout=300)


def newest_verified_set(backup_dir: Path | None = None) -> tuple[Path, Path, dict]:
    backup_dir = backup_dir or BACKUP_DIR
    best: tuple[str, Path, Path, dict] | None = None
    for marker in sorted(backup_dir.glob("*.verified.json")):
        if marker.is_symlink():
            continue
        try:
            data = json.loads(marker.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        stem = marker.name[: -len(".verified.json")]
        bundle, receipt = backup_dir / f"{stem}.nxs", backup_dir / f"{stem}.receipt.json"
        if (not isinstance(data, dict) or data.get("status") != VERIFIED_STATUS or not bundle.is_file()
                or not receipt.is_file() or (data.get("bundle") or {}).get("file") != bundle.name):
            continue
        when = str(data.get("verified_at") or "")
        if best is None or when > best[0]:
            best = (when, bundle, receipt, data)
    if best is None:
        raise Refused(f"no Backup Lite set in {backup_dir} reached {VERIFIED_STATUS}")
    return best[1], best[2], best[3]


def prepare(partition: str, serial: str) -> dict:
    if not PARTITION.match(partition):
        raise Refused("--partition must be a partition such as /dev/sdb1")
    if not SERIAL.match(serial):
        raise Refused("--confirm-serial must be the disk serial printed by lsblk -dno NAME,MODEL,SERIAL")
    disk = parent_disk(partition)
    protected = disks_of_path(Path("/")) | disks_of_path(BACKUP_DIR) | disks_of_path(KEY_FILE)
    if disk in protected or disks_of(partition) & protected:
        raise Refused(f"{disk} holds the root file system, the backups or the key; choose a separate medium")
    actual = run(["lsblk", "-dno", "SERIAL", disk]).stdout.strip()
    if actual != serial:
        raise Refused(f"{disk} has serial {actual or '(none)'}, not {serial}; nothing was formatted")
    if mounted(partition):
        raise Refused(f"{partition} is mounted; unmount it first")
    if (LABEL_DIR / LABEL).exists():
        raise Refused(f"a medium labelled {LABEL} is already attached; remove it or use copy")
    run(["mkfs.ext4", "-F", "-q", "-L", LABEL, partition], timeout=1800)
    mount_medium(partition)
    try:
        (MOUNTPOINT / SUBDIR).mkdir(mode=0o700, exist_ok=True)
        enrolled = copy_tool("enroll", "--destination", str(MOUNTPOINT / SUBDIR), "--kind", "dedicated_media",
                             "--label", LABEL, timeout=300)
    finally:
        unmount_medium()
    return {"status": "C_MEDIUM_READY", "disk": disk, "partition": partition, "label": LABEL, "enrolment": enrolled}


def copy() -> dict:
    device = (LABEL_DIR / LABEL)
    if not device.exists():
        raise Refused(f"no medium labelled {LABEL} is attached (run prepare once for a new medium)")
    bundle, receipt, marker = newest_verified_set()
    RECEIPTS_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    mount_medium(str(device))
    try:
        destination = MOUNTPOINT / SUBDIR
        copied = copy_tool("copy", "--bundle", str(bundle), "--source-receipt", str(receipt), "--key-file",
                           str(KEY_FILE), "--destination", str(destination), "--receipts-dir", str(RECEIPTS_DIR))
        reverified = copy_tool("verify-destination", "--destination", str(destination), timeout=3600)
        kept = copy_tool("retention", "--destination", str(destination), timeout=300)
    finally:
        unmount_medium()
    return {"status": "C_COPY_OK", "bundle": bundle.name, "verified_at": marker.get("verified_at"),
            "copy": copied, "verify_destination": reverified, "retention_report": kept,
            "note": "store the medium apart from the Pi; the key stays on the Pi and with its custodian"}


def status() -> dict:
    receipts = sorted(RECEIPTS_DIR.glob("*.custody-receipt.json")) if RECEIPTS_DIR.is_dir() else []
    newest = None
    if receipts:
        try:
            data = json.loads(receipts[-1].read_text(encoding="utf-8"))
            newest = {"file": receipts[-1].name, "copied_at": data.get("copied_at"),
                      "destination_kind": data.get("destination_kind")}
        except (OSError, ValueError):
            newest = {"file": receipts[-1].name}
    return {"status": "C_STATUS", "medium_attached": (LABEL_DIR / LABEL).exists(),
            "newest_custody_receipt": newest, "checked_at": datetime.now().astimezone().isoformat(timespec="seconds")}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    prep = sub.add_parser("prepare", help="once per new medium: format and enrol (erases that medium)")
    prep.add_argument("--partition", required=True)
    prep.add_argument("--confirm-serial", required=True)
    sub.add_parser("copy", help="copy the newest verified set to the attached medium")
    sub.add_parser("status", help="read-only")
    args = parser.parse_args(argv)
    for signum in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
        signal.signal(signum, _terminate)
    try:
        if args.command == "status":
            result = status()
        else:
            if os.geteuid() != 0:
                raise Refused("run as root (sudo): the backups and the key are root-only")
            if not COPY_TOOL.is_file():
                raise Refused(f"{COPY_TOOL} is missing (install Backup Lite first)")
            result = prepare(args.partition, args.confirm_serial) if args.command == "prepare" else copy()
    except Refused as error:
        print(json.dumps({"status": "C_REFUSED", "reason": str(error)[:400]}), flush=True)
        return 2
    except (StepFailed, OSError, ValueError, subprocess.TimeoutExpired) as error:
        print(json.dumps({"status": "C_FAILED", "reason": str(error)[:400]}), flush=True)
        return 1
    print(json.dumps(result, sort_keys=True), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
