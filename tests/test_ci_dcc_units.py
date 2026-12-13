"""Static contract for the owner-installed Development Control Center units (#2071 DCC-05)."""
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
UNITS = ROOT / "docs/operations/dev-session/control-center/systemd"


def directives(name):
    values = {}
    for line in (UNITS / name).read_text().splitlines():
        line = line.strip()
        if line and not line.startswith(("#", "[")) and "=" in line:
            key, value = line.split("=", 1)
            values.setdefault(key, []).append(value)
    return values


class DccUnitTests(unittest.TestCase):
    def common(self, unit):
        self.assertEqual(unit["User"], ["nexolab-dev"])
        self.assertEqual(unit["Group"], ["nexolab-dev"])
        self.assertEqual(unit["Slice"], ["user-1001.slice"])
        for key, value in {"NoNewPrivileges": "yes", "CapabilityBoundingSet": "", "ProtectSystem": "strict",
                           "ProtectHome": "read-only", "PrivateTmp": "yes", "PrivateDevices": "yes",
                           "RestrictSUIDSGID": "yes", "MemorySwapMax": "0", "UMask": "0077"}.items():
            self.assertEqual(unit.get(key), [value], key)
        inaccessible = unit["InaccessiblePaths"][0].split()
        for path in ("-/home/nexolab", "-/var/lib/docker", "-/run/docker.sock", "-/home/nexolab-dev/.claude/channels"):
            self.assertIn(path, inaccessible)
        for key in ("CPUQuota", "MemoryMax", "TasksMax"):
            self.assertIn(key, unit)
        self.assertTrue(all("/home/nexolab-dev/.local/lib/nexolab-dev-dcc/current/" in command for command in unit["ExecStart"]))
        self.assertTrue(all(command.startswith("/usr/bin/python3 -I -B ") for command in unit["ExecStart"]))

    def test_dashboard_service(self):
        unit = directives("nexolab-dev-dcc.service")
        self.common(unit)
        self.assertEqual(unit["Restart"], ["always"])
        self.assertEqual(unit["WantedBy"], ["nexolab-dev-session.service"])
        self.assertIn("nexolab-dev-session.service", unit["After"][0])
        self.assertNotIn("ReadWritePaths", unit)
        self.assertIn("-/home/nexolab-dev/.config/nexolab-notify", unit["InaccessiblePaths"][0].split())
        self.assertEqual(unit["CPUQuota"], ["20%"])
        self.assertEqual(unit["MemoryMax"], ["160M"])
        command = unit["ExecStart"][0]
        self.assertIn("--port 8765", command)
        self.assertIn("--serve-host nexolab-edge-01.tail7f9b04.ts.net:9443", command)
        for forbidden in ("funnel", "0.0.0.0", "sudo", "docker", "tailscale "):
            self.assertNotIn(forbidden, command)

    def test_drain_service_and_timer(self):
        unit = directives("nexolab-dev-notify-drain.service")
        self.common(unit)
        self.assertEqual(unit["Type"], ["oneshot"])
        self.assertEqual(unit["ReadWritePaths"], ["/home/nexolab-dev/.local/state/nexolab-dev"])
        self.assertTrue(unit["ExecStart"][0].endswith("dev_supervisor.py drain"))
        self.assertEqual(unit["MemoryMax"], ["64M"])
        timer = directives("nexolab-dev-notify-drain.timer")
        self.assertEqual(timer["Unit"], ["nexolab-dev-notify-drain.service"])
        self.assertEqual(timer["WantedBy"], ["nexolab-dev-session.service"])
        self.assertEqual(timer["OnUnitActiveSec"], ["2min"])

    def test_no_unit_is_enabled_at_boot_directly(self):
        for name in ("nexolab-dev-dcc.service", "nexolab-dev-notify-drain.timer"):
            wanted = directives(name)["WantedBy"]
            self.assertNotIn("multi-user.target", wanted)
            self.assertNotIn("timers.target", wanted)


if __name__ == "__main__":
    unittest.main()
