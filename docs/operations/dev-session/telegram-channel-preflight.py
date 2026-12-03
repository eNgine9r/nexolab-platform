#!/usr/bin/env python3
"""Read-only, offline preflight; never read credentials or launch Claude."""

import argparse
import json
import os
import platform
import shutil
import unittest
from pathlib import Path


def assess(*, identity, architecture, claude, bun, socket, disk_bytes, memory_kib):
    checks = {
        "development_identity": identity,
        "arm64": architecture in ("aarch64", "arm64"),
        "claude_on_path": claude,
        "bun_on_path": bun,
        "tmux_socket_exists": socket,
        "disk_reserve": disk_bytes >= 20 * 1024**3,
        "host_memory_reserve": memory_kib >= 900 * 1024,
    }
    return {
        "checks": checks,
        "local_preflight_pass": all(checks.values()),
        "organization_policy_verified": False,
        "plugin_verified": False,
        "pairing_verified": False,
        "telegram_delivery_verified": False,
        "activation_authorized": False,
    }


def inspect():
    import pwd

    with open("/proc/meminfo", encoding="ascii") as stream:
        memory = next(int(line.split()[1]) for line in stream if line.startswith("MemAvailable:"))
    return assess(
        identity=pwd.getpwuid(os.geteuid()).pw_name == "nexolab-dev",
        architecture=platform.machine(),
        claude=shutil.which("claude") is not None,
        bun=shutil.which("bun") is not None,
        socket=(Path.home() / "nexolab.sock").is_socket(),
        disk_bytes=shutil.disk_usage("/").free,
        memory_kib=memory,
    )


class Tests(unittest.TestCase):
    def test_local_pass_never_authorizes_activation(self):
        result = assess(identity=True, architecture="aarch64", claude=True, bun=True,
                        socket=True, disk_bytes=20 * 1024**3, memory_kib=900 * 1024)
        self.assertTrue(result["local_preflight_pass"])
        self.assertFalse(result["activation_authorized"])
        self.assertFalse(result["telegram_delivery_verified"])

    def test_missing_bun_and_low_resources(self):
        result = assess(identity=True, architecture="aarch64", claude=True, bun=False,
                        socket=True, disk_bytes=20 * 1024**3 - 1, memory_kib=899 * 1024)
        self.assertFalse(result["local_preflight_pass"])
        for name in ("bun_on_path", "disk_reserve", "host_memory_reserve"):
            self.assertFalse(result["checks"][name])

    def test_wrong_identity(self):
        result = assess(identity=False, architecture="x86_64", claude=True, bun=True,
                        socket=False, disk_bytes=25 * 1024**3, memory_kib=1200 * 1024)
        self.assertFalse(result["local_preflight_pass"])
        self.assertFalse(result["checks"]["development_identity"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(Tests)
        return 0 if unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful() else 1
    try:
        result = inspect()
    except (OSError, KeyError, StopIteration, ValueError, ImportError):
        result = {"error": "local_preflight_unavailable", "activation_authorized": False}
    print(json.dumps(result, indent=2))
    return 0 if result.get("local_preflight_pass") else 1


if __name__ == "__main__":
    raise SystemExit(main())
