#!/usr/bin/env python3
"""Read-only #2342 inventory. A matching inventory never authorizes removal."""

import argparse
import hashlib
import json
import re
import socket
import subprocess
import sys
from datetime import datetime
from pathlib import Path

# Do not use the global maximum id to infer that every continuing series is current.
AUDIT_SQL = """
WITH recent AS (
    SELECT id, event_id, node_id, equipment_id, channel_id, metric, captured_at, received_at
    FROM telemetry_samples WHERE id > __BOUND__
), ranked AS (
    SELECT recent.*, ROW_NUMBER() OVER (
        PARTITION BY node_id, equipment_id, channel_id, metric
        ORDER BY captured_at DESC, id DESC
    ) AS position_in_series FROM recent
), winners AS (
    SELECT * FROM ranked WHERE position_in_series = 1
), wrong AS (
    SELECT 1 FROM winners w LEFT JOIN telemetry_latest l
        USING (node_id, equipment_id, channel_id, metric)
    WHERE l.sample_id IS NULL OR l.sample_id <> w.id OR l.event_id <> w.event_id
        OR l.captured_at <> w.captured_at
    UNION ALL
    SELECT 1 FROM telemetry_latest l LEFT JOIN winners w
        USING (node_id, equipment_id, channel_id, metric)
    WHERE l.sample_id > __BOUND__ AND w.id IS NULL
)
SELECT
    (SELECT count(*) FROM recent) AS new_rows,
    (SELECT count(*) FROM recent
     WHERE captured_at < __CUTOFF__ OR received_at < __CUTOFF__) AS late_rows,
    (SELECT count(*) FROM (SELECT DISTINCT node_id, equipment_id FROM recent) p) AS recent_profiles,
    (SELECT count(*) FROM winners) AS new_series,
    (SELECT count(*) FROM wrong) AS wrong_latest,
    (SELECT count(*) FROM telemetry_latest WHERE sample_id <= __BOUND__) AS obsolete_latest
"""

# Only validated numeric and UTC bounds reach SQL. No profile identifiers are interpolated.
INVENTORY_SQL = """
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SELECT json_build_object(
    'read_only', current_setting('transaction_read_only'),
    'schema', (SELECT version_num FROM alembic_version),
    'as_of', transaction_timestamp(),
    'series', (SELECT row_to_json(a) FROM (__AUDIT__) a),
    'latest', (SELECT json_agg(l) FROM (
        SELECT node_id, source, equipment_id, count(*) AS series,
               count(*) FILTER (WHERE sample_id > __BOUND__) AS newer
        FROM telemetry_latest GROUP BY 1,2,3) l),
    'new_keys', (SELECT json_agg(r) FROM (
        SELECT DISTINCT node_id, source, equipment_id
        FROM telemetry_samples WHERE id > __BOUND__) r),
    'leases', (SELECT count(*) FROM session_channel_bindings
               WHERE activated_at IS NOT NULL AND released_at IS NULL),
    'contexts', (SELECT count(*) FROM telemetry_session_contexts),
    'links', (SELECT json_agg(k) FROM (
        SELECT b.node_id, b.equipment_id, count(*) AS linked
        FROM telemetry_session_contexts c JOIN session_channel_bindings b ON b.id = c.binding_id
        GROUP BY 1,2) k),
    'history', (SELECT json_agg(h) FROM (
        SELECT node_id, source, equipment_id, count(*) AS samples,
               count(*) FILTER (WHERE captured_at >= __CUTOFF__ OR received_at >= __CUTOFF__) AS outside
        FROM telemetry_samples WHERE id <= __BOUND__ GROUP BY 1,2,3) h)
);
ROLLBACK;
"""

COLUMNS = ["source", "equipment_id", "legacy_profile", "series", "samples_in_snapshot", "linked_in_snapshot"]


def require(condition):
    if not condition:
        raise ValueError("invalid scope or observation")


def read_scope(raw, digest):
    require(len(raw) <= 65536 and hashlib.sha256(raw).hexdigest() == digest)
    m = json.loads(raw)
    require(m["issue"] == 2342 and m["version"] == 1 and m["columns"] == COLUMNS)
    require(m["kind"] == "historical-test-scope-inventory-only")
    require(m["execution_permitted"] is False and m["applied"] is False)
    require(m["includes_later_readings"] is False and re.fullmatch("[0-9a-f]{64}", m["report_sha256"]))
    require(type(m["sample_id_upper_inclusive"]) is int and 0 < m["sample_id_upper_inclusive"] < 2**63)
    stamp = m["captured_before_utc_exclusive"]
    require(datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ").strftime("%Y-%m-%dT%H:%M:%SZ") == stamp)
    rows = m["profiles"]
    require(rows and len({r[1] for r in rows}) == len(rows))
    for source, key, legacy, channels, samples, linked in rows:
        require(isinstance(source, str) and source and isinstance(key, str) and key)
        require(type(legacy) is bool and all(type(v) is int for v in (channels, samples, linked)))
        require(0 < channels <= samples and 0 <= linked <= samples)
    require(sum(r[2] for r in rows) == m["legacy_profiles"])
    require(sum(not r[2] for r in rows) == m["retained_profiles"])
    require(sum(r[3] for r in rows if r[2]) == m["legacy_series"])
    require(sum(r[4] for r in rows) == m["expected_records"])
    require(sum(r[5] for r in rows) == m["linked_records_included"])
    return m


def sql_for(m):
    sql = INVENTORY_SQL.replace("__AUDIT__", AUDIT_SQL)
    return sql.replace("__BOUND__", str(m["sample_id_upper_inclusive"])).replace(
        "__CUTOFF__", "TIMESTAMPTZ '" + m["captured_before_utc_exclusive"] + "'"
    )


def inspect(m, db):
    require(db["read_only"] == "on")
    rows = m["profiles"]
    expected = {(m["node"], r[0], r[1]): r[3] for r in rows}
    retained = {(m["node"], r[0], r[1]) for r in rows if not r[2]}
    latest = {(l["node_id"], l["source"], l["equipment_id"]): l["series"] for l in db["latest"]}
    new = {(r["node_id"], r["source"], r["equipment_id"]) for r in db["new_keys"] or []}
    links = {(r["node_id"], r["equipment_id"]): r["linked"] for r in db["links"] or []}
    history = db["history"] or []
    counts = {(r["node_id"], r["source"], r["equipment_id"]): r["samples"] for r in history}
    s = db["series"]
    checks = {
        "schema_changed": db["schema"] != m["schema_at_check"],
        "historical_count_changed": counts != {(m["node"], r[0], r[1]): r[4] for r in rows},
        "old_id_outside_cutoff": any(r["outside"] for r in history),
        "projection_changed": latest != expected or s["obsolete_latest"] + s["new_series"] != sum(expected.values()),
        "legacy_or_unknown_source_resumed": not new.issubset(retained),
        "session_links_changed": db["contexts"] != m["linked_records_included"]
            or links != {(m["node"], r[1]): r[5] for r in rows if r[5]},
        "later_rows_missing": s["new_rows"] < m["post_boundary_rows_when_checked"],
        "late_delivery": s["late_rows"] > 0,
        "wrong_latest": s["wrong_latest"] > 0,
    }
    return {
        "as_of": db["as_of"], "execution_permitted": False,
        "differences": sorted(k for k, v in checks.items() if v),
        "active_bindings": db["leases"], "linked_records": db["contexts"],
        "id_bounded_records": sum(counts.values()), "later_observations": s,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scope", type=Path)
    parser.add_argument("--sha256", required=True)
    args = parser.parse_args()
    try:
        m = read_scope(args.scope.read_bytes(), args.sha256)
        require(socket.gethostname().split(".")[0] == m["host"])
        options = ("-c default_transaction_read_only=on -c statement_timeout=300s "
                   "-c lock_timeout=1s -c max_parallel_workers_per_gather=0 -c work_mem=8MB -c jit=off")
        result = subprocess.run(
            ["docker", "exec", "-i", "-e", "PGOPTIONS=" + options, "nexolab-central-postgres-1",
             "psql", "-X", "-Atq", "-w", "-v", "ON_ERROR_STOP=1", "-U", "nexolab", "-d", "nexolab"],
            input=sql_for(m), capture_output=True, text=True, timeout=310, check=True,
        )
        report = inspect(m, json.loads(result.stdout))
    except (OSError, subprocess.SubprocessError, ValueError, IndexError, KeyError, TypeError):
        print("Inventory unavailable. Check the scope, host, schema and database limits.", file=sys.stderr)
        return 2
    print(json.dumps(report, sort_keys=True))
    return 1 if report["differences"] else 0


if __name__ == "__main__":
    sys.exit(main())
