"""Offline RTU frames and the same observer used by scheduled acquisition."""
import json
from types import SimpleNamespace
import unittest

from managed_main import AcquisitionMetrics
from modbus_rtu import ModbusProtocolError, ModbusRTUClient, append_crc
from test_modbus_rtu import SequencedSerial
from xjp60d import XJP60DReader
from xjp60d_sections import read_section


def reply(unit, data):
    return append_crc(bytes([unit, 3, 2]) + data.to_bytes(2, "big"))


class XjpResponseDiagnosticsTests(unittest.TestCase):
    def setUp(self):
        self.metrics = AcquisitionMetrics(SimpleNamespace(le01mp_unit_ids=()))
        self.port = SequencedSerial([])
        self.client = ModbusRTUClient(
            "unused", timeout=0.001, retries=1, request_observer=self.metrics.observe,
            serial_factory=lambda **options: self.port,
        )
        self.addCleanup(self.client.close)

    def normal(self):
        return self.client.instrumentation_scope(device_family="xjp60d", target_id="section-02")

    def target(self):
        snapshot = self.metrics.snapshot(configured_logical_targets=1)
        return snapshot["targets"][0]

    def test_wrong_status_after_timeout_never_supplies_a_value(self):
        self.port.responses = [reply(2, 191), b"", reply(64, 0x1100)]
        with self.normal(), self.assertRaisesRegex(ModbusProtocolError, "expected 2, received 64"):
            read_section(XJP60DReader(self.client), 1, 2)
        self.assertEqual([int.from_bytes(r[2:4], "big") for r in self.port.writes], [256, 257, 257])
        target = self.target()
        self.assertEqual(target["outcomes"], {"success": 1, "protocol_error": 1, "timeout": 1})
        self.assertEqual(target["retry_attempts_total"], 1)
        roles = target["xjp60d_responses"]
        self.assertEqual(roles["value"]["successes"], 1)
        self.assertEqual(roles["value"]["wrong_unit"], 0)
        self.assertEqual(roles["status"], {
            "attempts": 2, "retries": 1, "timeouts": 1, "successes": 0, "wrong_unit": 1,
            "wrong_unit_on_retry": 1, "last_expected_unit": 2, "last_received_unit": 64,
            "last_mismatch_attempt": 2,
        })

    def test_mismatch_keeps_the_requested_unit_when_the_section_address_changes(self):
        reader = XJP60DReader(self.client)
        self.port.responses = [
            reply(8, 191), reply(8, 0x1100),
            reply(32, 192), b"", reply(64, 0x1100),
            reply(8, 193), reply(8, 0x1100),
        ]
        with self.normal():
            self.assertEqual(read_section(reader, 7, 2).quality, "valid")
            with self.assertRaisesRegex(ModbusProtocolError, "expected 32, received 64"):
                read_section(reader, 31, 2)
            self.assertEqual(read_section(reader, 7, 2).quality, "valid")
        self.assertEqual([r[0] for r in self.port.writes], [8, 8, 32, 32, 32, 8, 8])
        target = self.target()
        self.assertEqual(target["requests_total"], 7)
        status = target["xjp60d_responses"]["status"]
        self.assertEqual((status["attempts"], status["successes"], status["wrong_unit_on_retry"]), (4, 2, 1))
        self.assertEqual((status["last_expected_unit"], status["last_received_unit"]), (32, 64))
        self.assertEqual(status["last_mismatch_attempt"], 2)
        self.assertIsNone(target["xjp60d_responses"]["value"]["last_expected_unit"])

    def test_value_mismatch_does_not_issue_status_or_retry_and_survives_later_success(self):
        self.port.responses = [reply(65, 120), reply(2, 195), reply(2, 0x1100)]
        reader = XJP60DReader(self.client)
        with self.normal():
            with self.assertRaises(ModbusProtocolError):
                read_section(reader, 1, 2)
            self.assertEqual(len(self.port.writes), 1)
            target = self.target()
            self.assertIsNone(target["last_success_at"])
            self.assertNotIn("status", target["xjp60d_responses"])
            target["xjp60d_responses"]["value"]["wrong_unit"] = 999
            self.assertEqual(read_section(reader, 1, 2).quality, "valid")
        current = json.loads(json.dumps(self.target()))
        self.assertEqual(current["requests_total"], 3)
        value = current["xjp60d_responses"]["value"]
        self.assertEqual((value["wrong_unit"], value["wrong_unit_on_retry"]), (1, 0))
        self.assertEqual((value["last_received_unit"], value["last_mismatch_attempt"]), (65, 1))
        self.assertEqual(value["successes"], 1)

    def test_corrupt_frame_does_not_identify_another_unit(self):
        corrupted = bytearray(reply(65, 1))
        corrupted[-1] ^= 1
        self.port.responses = [bytes(corrupted)]
        with self.normal(), self.assertRaisesRegex(ModbusProtocolError, "CRC mismatch"):
            self.client.read_holding_register(2, 266)
        self.assertEqual(len(self.port.writes), 1)
        target = self.target()
        self.assertEqual(target["outcomes"], {"protocol_error": 1})
        value = target["xjp60d_responses"]["value"]
        self.assertEqual(value["wrong_unit"], 0)
        self.assertIsNone(value["last_received_unit"])

    def test_repeated_foreign_units_do_not_create_labels_or_targets(self):
        self.port.responses = [reply(unit, 10) for unit in range(50, 75)]
        with self.normal():
            for _ in range(25):
                with self.assertRaises(ModbusProtocolError):
                    self.client.read_holding_register(2, 267)
        report = self.metrics.snapshot(configured_logical_targets=1)
        self.assertEqual(len(report["targets"]), 1)
        self.assertEqual(len(report["request_series"]), 1)
        row = self.target()["xjp60d_responses"]["status"]
        self.assertEqual((row["wrong_unit"], row["last_received_unit"]), (25, 74))

    def test_service_unscoped_and_other_requests_are_excluded(self):
        for op, family, address in [
            ("discovery", "xjp60d", 256), ("normal", "other", 256),
            ("normal", "xjp60d", 300), ("normal", "unclassified", 256),
        ]:
            with self.client.instrumentation_scope(device_family=family, operation=op, target_id="other"):
                self.port.responses = [reply(2, 12)]
                self.client.read_holding_register(2, address)
        self.port.responses = [append_crc(bytes.fromhex("0204020001")), append_crc(bytes.fromhex("02030400010002"))]
        with self.normal():
            self.client.read_input_register(2, 256)
            self.client.read_holding_registers(2, 256, 2)
        targets = self.metrics.snapshot(configured_logical_targets=1)["targets"]
        self.assertTrue(targets)
        for row in targets:
            self.assertNotIn("xjp60d_responses", row)

    def test_metrics_endpoint_separates_first_try_timeout_from_retry_success(self):
        from http.client import HTTPConnection
        from http.server import HTTPServer
        from threading import Thread
        from managed_main import ManagedHealthHandler

        metrics = self.metrics

        class Handler(ManagedHealthHandler):
            agent = SimpleNamespace(
                settings=SimpleNamespace(node_id="test"),
                acquisition_snapshot=lambda: metrics.snapshot(configured_logical_targets=1),
            )

        self.port.responses = [reply(2, 210), b"", reply(2, 0x1100)]
        with self.normal():
            self.assertEqual(read_section(XJP60DReader(self.client), 1, 2).quality, "valid")
        server = self.enterContext(HTTPServer(("127.0.0.1", 0), Handler))
        thread = Thread(target=server.handle_request, daemon=True)
        server.timeout = 2
        thread.start()
        self.addCleanup(thread.join, 3)
        connection = HTTPConnection(*server.server_address, timeout=2)
        self.addCleanup(connection.close)
        connection.request("GET", "/metrics")
        response = connection.getresponse()
        self.assertEqual(response.status, 200)
        target = json.load(response)["acquisition"]["targets"][0]
        counts = target["xjp60d_responses"]["status"]
        self.assertEqual((counts["attempts"], counts["retries"], counts["timeouts"]), (2, 1, 1))
        self.assertEqual((counts["successes"], counts["wrong_unit"]), (1, 0))
        self.assertEqual(target["outcomes"], {"success": 2, "timeout": 1})
        self.assertEqual(target["requests_total"], len(self.port.writes))
