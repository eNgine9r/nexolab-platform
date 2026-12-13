from __future__ import annotations

import json
import unittest

from main import TelemetryRecord, stale_after_for_interval, with_declared_freshness


def record(**overrides: object) -> TelemetryRecord:
    values: dict[str, object] = dict(
        event_id="e-1",
        node_id="edge-01",
        captured_at="2026-12-01T12:53:21+00:00",
        metric="temperature.probe",
        value=25.4,
        unit="degC",
        quality="valid",
        source="xjp60d-sections",
        equipment_id="XJP60D-S:rs485-sdm120:1",
        channel_id="rs485-sdm120:1-S01",
    )
    values.update(overrides)
    return TelemetryRecord(**values)  # type: ignore[arg-type]


class DeclaredFreshnessTests(unittest.TestCase):
    """#1991: the agent declares the freshness deadline of each reading from the real poll interval."""

    def test_deadline_follows_the_poll_interval(self) -> None:
        self.assertEqual(stale_after_for_interval(5), 30.0)
        self.assertEqual(stale_after_for_interval(60), 105.0)
        self.assertEqual(stale_after_for_interval(7200), 5415.0)

    def test_declares_only_for_a_known_interval_and_keeps_an_existing_value(self) -> None:
        self.assertEqual(with_declared_freshness(record(), 60).stale_after_seconds, 105.0)
        self.assertIsNone(with_declared_freshness(record(), 0).stale_after_seconds)
        self.assertIsNone(with_declared_freshness(record(), "60").stale_after_seconds)
        self.assertEqual(
            with_declared_freshness(record(stale_after_seconds=12.0), 60).stale_after_seconds, 12.0
        )

    def test_payload_carries_the_deadline_only_when_declared(self) -> None:
        from dataclasses import asdict

        declared = asdict(with_declared_freshness(record(), 60))
        self.assertEqual(json.loads(json.dumps(declared))["stale_after_seconds"], 105.0)
        self.assertIsNone(asdict(record())["stale_after_seconds"])


if __name__ == "__main__":
    unittest.main()
