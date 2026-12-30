"""UTC corrections must not change agent uptime or data availability."""
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from main import AgentState


class ClockContinuityTests(unittest.TestCase):
    def setUp(self):
        self.origin = datetime(2026, 1, 1, tzinfo=timezone.utc)
        self.settings = SimpleNamespace(node_id="offline", device_mode="demo")
        self.utc = self.enterContext(patch("main.datetime"))
        self.mono = self.enterContext(patch("main.time")).monotonic
        self.status = self.enterContext(patch("main.clock_status"))
        self.status.return_value = {"synchronized": None, "kernel_state": None, "source": "unavailable"}
        self.set_clocks(0)
        self.state = AgentState()

    def set_clocks(self, elapsed, change=0):
        self.utc.now.return_value = self.origin + timedelta(seconds=elapsed + change)
        self.mono.return_value = 3000 + elapsed

    def read(self, elapsed, change=0):
        self.set_clocks(elapsed, change)
        return self.state.snapshot(2, self.settings)

    def test_normal_drift_and_unavailable_status(self):
        sample = self.read(62.8, 0.3)
        self.assertEqual(sample["uptime_seconds"], 62)
        self.assertIsNone(sample["clock"]["synchronized"])
        self.assertEqual(sample["clock"]["source"], "unavailable")
        self.assertIsNone(sample["clock"]["last_step"])
        self.assertEqual(sample["clock"]["step_count"], 0)
        self.assertEqual(sample["queue_depth"], 2)
        self.assertEqual(sample["status"], "ok")

    def test_correction_before_first_health_read_persists_after_sync(self):
        self.state.update(last_sample_at=self.origin.isoformat(), samples_total=1)
        before = self.read(5, 3600)
        self.assertEqual(before["uptime_seconds"], 5)
        self.assertEqual(before["clock"]["last_step"], {
            "direction": "forward", "offset_seconds": 3600.0, "observed_at_uptime_seconds": 5
        })
        self.status.return_value = {"synchronized": True, "kernel_state": 0, "source": "adjtimex"}
        after = self.read(90, 3600.1)
        self.assertEqual(after["started_at"], self.origin.isoformat())
        self.assertEqual(after["uptime_seconds"], 90)
        self.assertEqual(after["last_sample_at"], before["last_sample_at"])
        self.assertTrue(after["clock"]["synchronized"])
        self.assertEqual(after["clock"]["step_count"], 1)
        self.assertEqual(after["clock"]["last_step"], before["clock"]["last_step"])
        self.assertNotIn("last_step", self.status.return_value)

    def test_backward_then_forward_step_is_counted_once_each(self):
        self.status.return_value = {"synchronized": False, "kernel_state": 5, "source": "adjtimex"}
        first = self.read(3, -240)
        self.assertEqual(first["uptime_seconds"], 3)
        self.assertEqual(first["clock"]["last_step"]["direction"], "backward")
        self.assertEqual(first["clock"]["last_step"]["offset_seconds"], -240.0)
        self.assertFalse(first["clock"]["synchronized"])
        self.assertEqual(self.read(6, -240)["clock"]["step_count"], 1)
        again = self.read(10)
        self.assertEqual(again["clock"]["step_count"], 2)
        self.assertEqual(again["clock"]["last_step"]["direction"], "forward")
        self.assertEqual(again["clock"]["last_step"]["offset_seconds"], 240.0)
        self.assertEqual(again["uptime_seconds"], 10)

    def test_material_threshold_and_snapshot_isolation(self):
        self.assertIsNone(self.read(3, 1.99)["clock"]["last_step"])
        sample = self.read(4, 2)
        sample["clock"]["last_step"]["direction"] = "invalid"
        self.assertEqual(self.read(5, 2)["clock"]["last_step"]["direction"], "forward")
        self.assertEqual(self.read(6, 2)["clock"]["step_count"], 1)

    def test_health_and_readiness_keep_the_same_clock_event_across_sync(self):
        from http.client import HTTPConnection
        from http.server import HTTPServer
        import json
        from threading import Thread
        from dual_bus_main import DualBusAdaptiveRegistryHealthHandler
        from managed_main import ManagedDeviceAgent

        agent = object.__new__(ManagedDeviceAgent)
        agent.acquisition_snapshot = lambda: {}
        agent.settings, agent.state = self.settings, self.state
        agent.queue = SimpleNamespace(health_depth=lambda: (2, False), contention_snapshot=lambda: {})

        class Handler(DualBusAdaptiveRegistryHealthHandler):
            pass

        Handler.agent = agent
        server = self.enterContext(HTTPServer(("127.0.0.1", 0), Handler))
        thread = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(server.shutdown)

        def probe(path):
            connection = HTTPConnection(*server.server_address, timeout=2)
            try:
                connection.request("GET", path)
                response = connection.getresponse()
                self.assertEqual(response.status, 200)
                return json.load(response)
            finally:
                connection.close()

        self.set_clocks(7, -120)
        first = probe("/health")
        self.assertIsNone(first["clock"]["synchronized"])
        self.assertEqual(first["clock"]["last_step"]["offset_seconds"], -120)
        self.assertEqual(first["uptime_seconds"], 7)
        self.set_clocks(10, -120)
        self.status.return_value = {"synchronized": True, "kernel_state": 0, "source": "adjtimex"}
        second = probe("/ready")
        self.assertTrue(second["clock"]["synchronized"])
        self.assertEqual(second["clock"]["step_count"], 1)
        self.assertEqual(second["clock"]["last_step"], first["clock"]["last_step"])
        self.assertEqual(second["uptime_seconds"], 10)
        self.assertEqual(second["queue_depth"], 2)
        self.assertEqual(second["started_at"], first["started_at"])
