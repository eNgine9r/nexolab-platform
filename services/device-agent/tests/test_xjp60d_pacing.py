"""Offline tests for scheduled XJP60D status pacing (#2525)."""
import os
import unittest
from unittest.mock import patch

from modbus_rtu import ModbusProtocolError, ModbusRTUClient, append_crc
from xjp60d import XJP60DReader
from xjp60d_sections import read_section


class StatusPacingTests(unittest.TestCase):
    def setUp(self):
        self.client = ModbusRTUClient("unused")
        self.events = []
        self.outcome = {256: 215, 257: 0x1102}

        def read(unit, address):
            self.events.append((unit, address))
            result = self.outcome[address]
            if isinstance(result, Exception):
                raise result
            return result

        self.client.read_holding_register = read
        sleep = patch("xjp60d.time.sleep", side_effect=self.events.append)
        sleep.start()
        self.addCleanup(sleep.stop)

    def scope(self, family="xjp60d", operation="normal"):
        return self.client.instrumentation_scope(
            target_id="test", device_family=family, operation=operation
        )

    def reader(self, gap):
        with patch.dict(os.environ, {}, clear=True):
            if gap is not None:
                os.environ["XJP60D_STATUS_GAP_MS"] = gap
            return XJP60DReader(self.client)

    def test_section_preserves_address_status_quality_and_default_pair(self):
        for gap in (None, "0", "5", "10", "20"):
            with self.subTest(gap=gap), self.scope():
                self.events.clear()
                result = read_section(self.reader(gap), 1, 6)
                delay = [] if gap in (None, "0") else [int(gap) / 1000]
                self.assertEqual(self.events, [(6, 256), *delay, (6, 257)])
                self.assertEqual((result.value, result.alarm, result.quality), (21.5, "high", "valid"))

    def test_unscoped_service_and_unrelated_polls_never_pause(self):
        reader = self.reader("20")
        with self.scope():
            for op in ("discovery", "commissioning", "preflight"):
                with self.scope(operation=op):
                    reader.read_channel(1, 1)
            with self.scope(family="sdm120"):
                reader.read_channel(1, 1)
        reader.read_channel(1, 1)
        self.assertEqual(self.events, [(1, 256), (1, 257)] * 5)

    def test_failure_before_status_does_not_wait_or_issue_status(self):
        self.outcome[256] = ModbusProtocolError("bad value")
        with self.scope(), self.assertRaises(ModbusProtocolError):
            self.reader("10").read_channel(1, 1)
        self.assertEqual(self.events, [(1, 256)])

    def test_failed_status_never_synthesizes_a_good_reading(self):
        self.outcome[257] = ModbusProtocolError("bad status")
        with self.scope(), self.assertRaises(ModbusProtocolError):
            self.reader("10").read_channel(1, 1)
        self.assertEqual(self.events, [(1, 256), 0.01, (1, 257)])

    def test_reject_invalid_gap_before_any_read(self):
        for gap in ("", "-1", "1", "21", "1.5", "true", "nan"):
            with self.subTest(gap=gap), self.assertRaisesRegex(ValueError, "XJP60D_STATUS_GAP_MS"):
                self.reader(gap)
        self.assertEqual(self.events, [])


class RetryTimingTests(unittest.TestCase):
    def test_first_status_timeout_retries_once_without_second_gap(self):
        from test_modbus_rtu import SequencedSerial

        port = SequencedSerial([
            append_crc(bytes.fromhex("01030200d7")), b"", append_crc(bytes.fromhex("0103021103")),
        ])
        attempts = []
        client = ModbusRTUClient(
            "unused", serial_factory=lambda **kwargs: port, request_observer=attempts.append,
            timeout=0.001, retries=1,
        )
        with patch.dict(os.environ, {"XJP60D_STATUS_GAP_MS": "5"}):
            reader = XJP60DReader(client)
        with client.instrumentation_scope(device_family="xjp60d", target_id="test"):
            with patch("xjp60d.time.sleep") as wait:
                result = reader.read_channel(1, 1)
        wait.assert_called_once_with(0.005)
        self.assertEqual([a.outcome for a in attempts], ["success", "timeout", "success"])
        self.assertEqual([a.attempt for a in attempts], [1, 1, 2])
        self.assertEqual([int.from_bytes(w[2:4], "big") for w in port.writes], [256, 257, 257])
        self.assertEqual(result.quality, "sensor_error")
        self.assertIsNone(result.value)
