#!/usr/bin/env python3
"""Read-only check of the build caches in `/home/nexolab/nexolab-compat-1019` (#1710, #1876). Owner-run.

Two directories are checked: `node_modules` and `.next` (root-owned, about 913 MiB on 2026-12-12). The checkout itself
is never a candidate and is never touched. The script deletes nothing and writes nothing. For each directory it
reports:
- owner, size (inode-deduplicated) and newest change;
- whether git ignores it, and whether it holds any tracked file;
- whether a running process uses the checkout (working directory, executable, root or open file);
- whether a systemd unit or a cron entry names the checkout (a relative `node_modules/...` command under
  `WorkingDirectory=<checkout>` uses the caches without naming them), or a container mounts the cache.

A directory with any finding is KEEP. One with none is a CANDIDATE that still needs the owner's decision and the
broker path for removal; it is never removed here.

    sudo python3 -I -B nexolab-compat-cache-check.py
"""
from __future__ import annotations

import json
import os
import pwd
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path("/home/nexolab/nexolab-compat-1019")
TARGETS = ("node_modules", ".next")
# persistent, runtime (#2341 review: a stopped, restarting or timer-started service still needs its caches) and user
# unit locations, including transient user units under /run/user/<uid>/systemd
UNIT_DIRS = (
    Path("/etc/systemd/system"),
    Path("/run/systemd/system"),
    Path("/lib/systemd/system"),
    Path("/usr/lib/systemd/system"),
    Path("/etc/systemd/user"),
    Path("/run/systemd/user"),
    Path("/usr/lib/systemd/user"),
    Path("/home/nexolab/.config/systemd"),
)
RUN_USER = Path("/run/user")  # only its */systemd subtrees are scanned (transient user units)
SCAN_LIMIT_FILES = 20_000
CRON_PATHS = (Path("/etc/crontab"), Path("/etc/cron.d"), Path("/var/spool/cron/crontabs"))
PROC = Path("/proc")
GIT_SAFE = ["-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-c", "core.hooksPath=/dev/null"]
WALK_LIMIT_FILES = 400_000
WALK_LIMIT_S = 120.0


def run(argv: list[str]) -> tuple[int, str]:
    try:
        result = subprocess.run(argv, capture_output=True, text=True, timeout=120, check=False)
    except (OSError, subprocess.TimeoutExpired) as error:
        return 127, str(error)
    return result.returncode, result.stdout


def usage(path: Path) -> dict:
    """Inode-deduplicated size, file count and newest mtime; bounded in files and time."""
    seen: set[tuple[int, int]] = set()
    size = files = 0
    newest = 0.0
    deadline = time.monotonic() + WALK_LIMIT_S
    complete = True
    for directory, dirnames, filenames in os.walk(path, followlinks=False):
        for name in dirnames + filenames:
            try:
                st = os.lstat(os.path.join(directory, name))
            except OSError:
                continue
            newest = max(newest, st.st_mtime)
            if (st.st_dev, st.st_ino) in seen:
                continue
            seen.add((st.st_dev, st.st_ino))
            size += st.st_blocks * 512
            files += 1
        if files > WALK_LIMIT_FILES or time.monotonic() > deadline:
            complete = False
            break
    return {"bytes": size, "files": files, "newest_mtime": int(newest), "complete": complete}


def git_state(target: str) -> dict:
    # --no-optional-locks: `git status` would otherwise refresh and rewrite the index (as root under sudo), which
    # this read-only check must never do (#2341 review)
    # GIT_SAFE as in the Operator Broker (#2341 review): no fsmonitor hook, untracked cache or hooks may run as root
    git = ["git", "--no-optional-locks", *GIT_SAFE, "-c", f"safe.directory={ROOT}", "-C", str(ROOT)]
    code, head = run([*git, "rev-parse", "HEAD"])
    if code != 0:
        return {"repository": False}
    _, branch = run([*git, "symbolic-ref", "-q", "--short", "HEAD"])
    _, tracked = run([*git, "ls-files", "--", target])
    # no `git status` (#2341 review): with stale stat data it runs configured clean filters, as root under sudo.
    # rev-parse, symbolic-ref, check-ignore and ls-files read refs, ignore rules and the index only.
    return {"repository": True, "head": head.strip(), "branch": branch.strip() or None,
            "ignored": run([*git, "check-ignore", "-q", target])[0] == 0, "tracked_files": len(tracked.split())}


def processes_using(path: Path) -> list[dict]:
    prefix = str(path) + "/"
    users = []
    for entry in PROC.iterdir():
        if not entry.name.isdigit():
            continue
        links = [entry / name for name in ("cwd", "exe", "root")]
        denied = False
        try:
            links.extend((entry / "fd").iterdir())
        except FileNotFoundError:
            continue  # the process ended during the scan
        except PermissionError:
            denied = True
        found = None
        for link in links:
            try:
                target = os.readlink(link)
            except FileNotFoundError:
                continue  # a closed descriptor, a kernel thread's exe, or the process ended
            except PermissionError:
                denied = True
                continue
            except OSError:
                continue
            if target == str(path) or target.startswith(prefix):
                found = link.name
                break
        if found:
            users.append({"pid": int(entry.name), "via": found})
        elif denied and entry.exists():
            # #2341 review: a live process we may not inspect is unknown evidence, never «not using it»
            users.append({"pid": int(entry.name), "via": "UNKNOWN: access denied"})
    return users


def files_naming(paths: tuple[Path, ...], needle: str) -> list[str]:
    hits = []
    for base in paths:
        candidates = [base] if base.is_file() else (sorted(p for p in base.rglob("*") if p.is_file())
                                                    if base.is_dir() else [])
        if len(candidates) > SCAN_LIMIT_FILES:
            # incomplete evidence is never «no reference» (#2341 review): it keeps the caches
            hits.append(f"UNKNOWN: more than {SCAN_LIMIT_FILES} files under {base}; not scanned")
            continue
        for candidate in candidates:
            try:
                if needle in candidate.read_text(errors="replace"):
                    hits.append(str(candidate))
            except OSError:
                hits.append(f"UNKNOWN: unreadable {candidate}")
    return hits


def unit_locations() -> tuple[Path, ...]:
    """The fixed unit directories plus each user's runtime unit tree under /run/user/<uid>/systemd."""
    return UNIT_DIRS + tuple(sorted(RUN_USER.glob("*/systemd")))


def container_mounts(path: Path) -> list[str]:
    code, ids = run(["docker", "ps", "-aq"])
    if code != 0:
        return [f"UNKNOWN: docker ps failed ({code})"]
    hits = []
    for container in ids.split():
        code, mounts = run(["docker", "inspect", "--format", "{{json .Mounts}}", container])
        if code != 0:
            # an uninspected container is unknown evidence, never «no mount» (#2341 review)
            hits.append(f"UNKNOWN: docker inspect {container} failed ({code})")
            continue
        try:
            for mount in json.loads(mounts):
                source = mount.get("Source") or ""
                if source == str(path) or source.startswith(str(path) + "/") or str(path).startswith(source + "/"):
                    hits.append(f"{container}:{source}")
        except ValueError:
            hits.append(f"UNKNOWN: {container}")
    return hits


def check(target: str) -> dict:
    path = ROOT / target
    row: dict = {"path": str(path)}
    if path.is_symlink() or not path.is_dir():
        row.update(verdict="KEEP", reasons=["not a plain directory"])
        return row
    st = os.lstat(path)
    row["owner"] = pwd.getpwuid(st.st_uid).pw_name
    row["usage"] = usage(path)
    row["git"] = git_state(target)
    # #2341 review: a unit with WorkingDirectory=<checkout> and a relative `node_modules/...` command, or a server
    # whose working directory is the checkout, uses both caches without naming them; the checkout is what counts
    row["processes"] = processes_using(ROOT)
    row["units"] = files_naming(unit_locations(), str(ROOT))
    row["cron"] = files_naming(CRON_PATHS, str(ROOT))
    row["containers"] = container_mounts(path)
    reasons = []
    if not row["usage"]["complete"]:
        reasons.append("size scan incomplete")
    if not row["git"].get("repository"):
        reasons.append("the checkout is not a git repository")
    elif not row["git"]["ignored"] or row["git"]["tracked_files"]:
        reasons.append("not ignored by git or holds tracked files")
    for key in ("processes", "units", "cron", "containers"):
        if row[key]:
            reasons.append(f"named or used by {key}")
    row["verdict"] = "KEEP" if reasons else "CANDIDATE"
    row["reasons"] = reasons
    return row


def main() -> int:
    if os.geteuid() != 0:
        # without root, other users' processes and some unit files cannot be read: the evidence would be incomplete
        print(json.dumps({"root": str(ROOT), "verdict": "KEEP", "reasons": ["run as root (sudo)"]}))
        return 0
    if not ROOT.is_dir():
        print(json.dumps({"root": str(ROOT), "verdict": "KEEP", "reasons": ["checkout not found"]}))
        return 0
    report = {"root": str(ROOT), "checkout_kept": True, "deletes_nothing": True,
              "targets": [check(target) for target in TARGETS]}
    print(json.dumps(report, indent=2, sort_keys=True))
    total = sum(t.get("usage", {}).get("bytes", 0) for t in report["targets"] if t["verdict"] == "CANDIDATE")
    print(f"COMPAT_CACHE_CHECK candidates={sum(t['verdict'] == 'CANDIDATE' for t in report['targets'])} "
          f"bytes={total} (no change)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
