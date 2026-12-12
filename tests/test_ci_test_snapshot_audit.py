"""Exercise the #2342 read-only snapshot audit on synthetic, in-memory telemetry."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import sqlite3
import sys
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "docs/operations/storage/test-snapshot-audit.py"
BEFORE = "2025-12-31 23:59:59+00"
CUTOFF = "2026-01-01 00:00:00+00"
AFTER = "2026-01-01 00:00:01+00"
BOUND = 10


class SnapshotAuditTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        spec = importlib.util.spec_from_file_location("nexolab_test_snapshot_audit", SCRIPT)
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
        cls.audit_module = module
        cls.sql = module.AUDIT_SQL.replace("__CUTOFF__", f"'{CUTOFF}'").replace("__BOUND__", str(BOUND))

    def setUp(self) -> None:
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
            CREATE TABLE telemetry_samples (
                id INTEGER PRIMARY KEY, event_id TEXT UNIQUE, node_id TEXT, equipment_id TEXT,
                channel_id TEXT, metric TEXT, captured_at TEXT, received_at TEXT
            );
            CREATE TABLE telemetry_latest (
                sample_id INTEGER, event_id TEXT, node_id TEXT, equipment_id TEXT,
                channel_id TEXT, metric TEXT, captured_at TEXT, received_at TEXT,
                UNIQUE(node_id, equipment_id, channel_id, metric)
            );
        """)

    def sample(self, number, *, node="A", device="sensor", channel="1", metric="t",
               captured=CUTOFF, received=AFTER, latest=False):
        row = (number, f"e{number}", node, device, channel, metric, captured, received)
        self.db.execute("INSERT INTO telemetry_samples VALUES (?,?,?,?,?,?,?,?)", row)
        if latest:
            self.db.execute("INSERT INTO telemetry_latest VALUES (?,?,?,?,?,?,?,?)", row)

    def audit(self, *, rows=0, late=0, profiles=0, series=0, wrong=0, obsolete=0):
        before = self.db.total_changes
        self.db.execute("PRAGMA query_only = ON")
        try:
            result = self.db.execute(self.sql).fetchall()
        finally:
            self.db.execute("PRAGMA query_only = OFF")
        self.assertEqual(self.db.total_changes, before)
        self.assertEqual(len(result), 1)
        self.assertEqual(dict(result[0]), {
            "new_rows": rows, "late_rows": late, "recent_profiles": profiles,
            "new_series": series, "wrong_latest": wrong, "obsolete_latest": obsolete,
        })

    def test_empty_and_inclusive_id_bound(self):
        self.audit()
        self.sample(BOUND, captured=BEFORE, latest=True)
        self.audit(obsolete=1)

    def test_history_without_any_projection_is_reported_per_series(self):
        self.sample(11)
        self.sample(12)
        self.sample(13, channel="2")
        self.audit(rows=3, profiles=1, series=2, wrong=2)

    def test_mixed_profiles_keep_all_four_series_dimensions(self):
        self.sample(8, device="retired", captured=BEFORE, latest=True)
        self.sample(9, channel="inactive", captured=BEFORE, latest=True)
        self.sample(10, captured=BEFORE)
        self.sample(11, latest=True)
        self.sample(12, metric="humidity", latest=True)
        self.sample(13, channel="2", latest=True)
        self.sample(14, device="other", latest=True)
        self.sample(15, node="B", latest=True)
        self.audit(rows=5, profiles=3, series=5, obsolete=2)

    def test_capture_time_wins_then_id_breaks_tie(self):
        self.sample(11, captured=AFTER)
        self.sample(12, captured=AFTER, latest=True)
        self.sample(13, captured=CUTOFF)
        self.audit(rows=3, profiles=1, series=1)
        self.db.execute("UPDATE telemetry_latest SET sample_id=11, event_id='e11'")
        self.audit(rows=3, profiles=1, series=1, wrong=1)

    def test_replay_either_timestamp_before_cutoff_counts_once(self):
        self.sample(11, captured=BEFORE)
        self.sample(12, received=BEFORE)
        self.sample(13, captured=BEFORE, received=BEFORE)
        self.sample(14, captured=CUTOFF, received=CUTOFF, latest=True)
        self.audit(rows=4, late=3, profiles=1, series=1)

    def test_global_high_water_mark_does_not_mask_missing_or_stale_series(self):
        self.sample(10, captured=BEFORE, latest=True)
        self.sample(11)
        self.sample(12, channel="missing")
        self.sample(13, channel="current", latest=True)
        self.audit(rows=3, profiles=1, series=3, wrong=2, obsolete=1)

    def test_projection_checks_sample_identity_event_identity_and_timestamp(self):
        self.sample(11)
        self.sample(12, latest=True)
        self.sample(13, channel="2", latest=True)
        self.sample(14, channel="3", latest=True)
        self.db.execute("UPDATE telemetry_latest SET sample_id=11 WHERE sample_id=12")
        self.db.execute("UPDATE telemetry_latest SET event_id='mismatch' WHERE sample_id=13")
        self.db.execute("UPDATE telemetry_latest SET captured_at=? WHERE sample_id=14", (BEFORE,))
        self.audit(rows=4, profiles=1, series=3, wrong=3)

    def test_latest_without_corresponding_new_history_is_not_obsolete(self):
        self.db.execute("INSERT INTO telemetry_latest VALUES (21,'e21','A','extra','1','t',?,?)",
                        (CUTOFF, AFTER))
        self.audit(wrong=1)

    def fixture(self):
        scope = {
            "issue": 2342, "version": 1, "columns": self.audit_module.COLUMNS,
            "kind": "historical-test-scope-inventory-only", "report_sha256": "a" * 64,
            "execution_permitted": False, "applied": False, "includes_later_readings": False,
            "schema_at_check": "fixture", "node": "A",
            "captured_before_utc_exclusive": "2026-01-01T00:00:00Z", "sample_id_upper_inclusive": 10,
            "profiles": [["controller", "old", True, 1, 4, 2], ["controller", "kept", False, 1, 6, 0]],
            "legacy_profiles": 1, "retained_profiles": 1, "legacy_series": 1,
            "expected_records": 10, "linked_records_included": 2, "post_boundary_rows_when_checked": 1,
        }
        old = {"node_id": "A", "equipment_id": "old", "source": "controller"}
        kept = dict(old, equipment_id="kept")
        db = {
            "read_only": "on", "schema": "fixture", "as_of": "synthetic",
            "history": [dict(old, samples=4, outside=0), dict(kept, samples=6, outside=0)],
            "latest": [dict(old, series=1), dict(kept, series=1)], "new_keys": [kept],
            "links": [dict(old, linked=2)], "contexts": 2, "leases": 1,
            "series": {"new_rows": 2, "late_rows": 0, "new_series": 1, "wrong_latest": 0, "obsolete_latest": 1},
        }
        return scope, db

    def load_scope(self, m):
        raw = json.dumps(m).encode()
        return self.audit_module.read_scope(raw, hashlib.sha256(raw).hexdigest())

    def test_matching_counts_do_not_authorize_removal(self):
        scope, db = self.fixture()
        report = self.audit_module.inspect(self.load_scope(scope), db)
        self.assertEqual(report["differences"], [])
        self.assertEqual(report["active_bindings"], 1)
        self.assertIs(report["execution_permitted"], False)
        self.assertNotIn("controller", json.dumps(report))
        db["read_only"] = "off"
        with self.assertRaises(ValueError):
            self.audit_module.inspect(scope, db)

    def test_rejects_modified_manifest_and_nonliteral_bounds(self):
        scope, _ = self.fixture()
        with self.assertRaises(ValueError):
            self.audit_module.read_scope(json.dumps(scope).encode(), "0" * 64)
        for field, bad in [
            ("execution_permitted", True), ("expected_records", 11),
            ("sample_id_upper_inclusive", "10 + 2"), ("sample_id_upper_inclusive", True),
            ("captured_before_utc_exclusive", "2026-01-01T00:00:00Z'"),
        ]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.load_scope({**scope, field: bad})
        scope["profiles"][1][1] = "old"
        with self.assertRaises(ValueError):
            self.load_scope(scope)

    def test_detects_redistribution_and_reused_identity(self):
        scope, db = self.fixture()
        db["history"][0]["samples"] += 1
        db["history"][1]["samples"] -= 1
        db["history"][1]["outside"] = 1
        db["links"][0]["equipment_id"] = "kept"
        db["new_keys"][0]["equipment_id"] = "old"
        self.assertEqual(set(self.audit_module.inspect(scope, db)["differences"]), {
            "historical_count_changed", "session_links_changed", "legacy_or_unknown_source_resumed",
            "old_id_outside_cutoff",
        })

    def test_read_only_envelope_and_no_interpolated_keys(self):
        scope, _ = self.fixture()
        scope["profiles"][0][1] = "owner's identifier"
        sql = self.audit_module.sql_for(self.load_scope(scope))
        self.assertTrue(sql.strip().startswith("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;"))
        self.assertTrue(sql.strip().endswith("ROLLBACK;"))
        self.assertNotIn("owner's identifier", sql)
        self.assertNotIn("__", sql)
