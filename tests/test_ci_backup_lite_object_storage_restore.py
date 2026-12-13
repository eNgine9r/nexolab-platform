"""#2391: the restored API serves the site's equipment images with the site's own settings, and a failed restore
explains itself in the journal."""
from __future__ import annotations

import importlib.util
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _load(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / filename)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


ir = _load("nexolab_dr_isolated_restore_2391", "nexolab-dr-isolated-restore.py")
bl = _load("nexolab_backup_lite_2391", "nexolab-backup-lite.py")


def env(settings=None) -> dict:
    return ir.restored_telemetry_env(database_url="postgresql+psycopg://u:p@db:5432/n", bucket="b",
                                     object_storage_host="nx-dr-t-object-storage", access_key="a", secret_key="s",
                                     organization_id="00000000-0000-0000-0000-000000000001", issuer="i",
                                     audience="aud", settings=settings or {})


class TelemetrySettingsTests(unittest.TestCase):
    def test_only_allow_listed_integer_settings_are_accepted(self) -> None:
        self.assertEqual(ir.parse_telemetry_settings(None), {})
        self.assertEqual(ir.parse_telemetry_settings({"EQUIPMENT_IMAGE_MAX_BYTES": 8388608}),
                         {"EQUIPMENT_IMAGE_MAX_BYTES": "8388608"})
        for raw in ({"EQUIPMENT_IMAGE_MAX_BYTES": "8388608"}, {"EQUIPMENT_IMAGE_MAX_BYTES": 10},
                    {"EQUIPMENT_IMAGE_MAX_BYTES": 60 * 1024 * 1024}, {"DATABASE_URL": "x"},
                    {"EQUIPMENT_IMAGE_MAX_BYTES": True}, ["EQUIPMENT_IMAGE_MAX_BYTES"]):
            with self.subTest(raw=raw):
                with self.assertRaises(ir.Refused):
                    ir.parse_telemetry_settings(raw)

    def test_the_restored_service_gets_the_site_settings(self) -> None:
        base = env()
        self.assertNotIn("EQUIPMENT_IMAGE_MAX_BYTES", base)  # unset in production: the default on both sides
        raised = env({"EQUIPMENT_IMAGE_MAX_BYTES": "8388608"})
        self.assertEqual(raised["EQUIPMENT_IMAGE_MAX_BYTES"], "8388608")
        self.assertEqual({k: v for k, v in raised.items() if k != "EQUIPMENT_IMAGE_MAX_BYTES"}, base)
        # the restored stores and no production endpoint
        self.assertEqual(base["OBJECT_STORAGE_ENDPOINT_URL"], "http://nx-dr-t-object-storage:9000")
        self.assertEqual((base["MQTT_ENABLED"], base["BROKER_CONTROL_ENABLED"], base["RETENTION_ENABLED"]),
                         ("false", "false", "false"))

    def test_a_setting_cannot_replace_a_restore_value(self) -> None:
        # the allow-list holds no key the restore itself sets
        self.assertTrue(set(ir.TELEMETRY_SETTINGS).isdisjoint(env()))


class DiagnosticsTests(unittest.TestCase):
    def receipt(self) -> dict:
        images = [{"id": "img-1", "status": 503, "sha256": None, "error_code": "object_storage_unavailable",
                   "error_message": "stored image size exceeds the allowed limit"}]
        return {"failed_checks": ["object_storage.images_served_by_api"],
                "checks": [{"name": "object_storage.images_served_by_api", "passed": False, "detail": images},
                           {"name": "postgresql.restored", "passed": True, "detail": {"x": 1}}]}

    def test_the_final_line_carries_each_failed_check(self) -> None:
        detail = ir.failed_detail(self.receipt())
        self.assertEqual(list(detail), ["object_storage.images_served_by_api"])
        self.assertIn("stored image size exceeds the allowed limit", detail["object_storage.images_served_by_api"])
        long = self.receipt()
        long["checks"][0]["detail"] = ["x" * 5000]
        self.assertLessEqual(len(ir.failed_detail(long)["object_storage.images_served_by_api"]), 400)

    def test_the_runner_reason_includes_the_detail(self) -> None:
        line = json.dumps({"status": "FAIL", "failed_checks": ["object_storage.images_served_by_api"],
                           "failed_detail": ir.failed_detail(self.receipt())})
        result = bl.CommandResult(1, line + "\n", "")
        reason = bl._reason(result)
        self.assertTrue(reason.startswith('exit 1: ["object_storage.images_served_by_api"] detail: '), reason)
        self.assertIn("object_storage_unavailable", reason)
        self.assertLessEqual(len(reason), 1600)

    def test_the_probes_record_the_api_error(self) -> None:
        for probe in (ir.PROBE, ir.TOKEN_PROBE):
            with self.subTest(probe=probe[:40]):
                self.assertIn('"error_code"', probe)
                self.assertIn('"error_message"', probe)
                self.assertIn("def parse(body):", probe)


if __name__ == "__main__":
    unittest.main()
