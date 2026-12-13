#!/usr/bin/env bash
# NEXOLAB read-only instrument registry report (#1980 for #1963). Owner-run on the Pi.
#
# Reads only: every query runs in a READ ONLY transaction (PGOPTIONS default_transaction_read_only=on) through
# `docker exec` into the central PostgreSQL container. No secrets, tokens or credentials are written. Nothing is
# changed, retired or deleted. Output: CSV files in a new directory, to copy into ~nexolab-dev/operator-inbox/.
#
#   bash nexolab-instrument-report.sh [output-directory]
set -euo pipefail

CONTAINER="${NEXOLAB_POSTGRES_CONTAINER:-nexolab-central-postgres-1}"
OUT="${1:-$HOME/nexolab-instrument-report-$(date -u +%Y%m%dT%H%M%SZ)}"
mkdir -p -- "$OUT"

query() {
  local name="$1" sql="$2"
  docker exec -i -e PGOPTIONS='-c default_transaction_read_only=on' "$CONTAINER" \
    sh -c 'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" --csv' \
    <<<"$sql" >"$OUT/$name.csv"
  printf '%-32s %6s rows\n' "$name" "$(( $(wc -l <"$OUT/$name.csv") - 1 ))"
}

# 1. Commissioned devices: adapter (stable transport identifier), bus, Modbus address, profile, activation state.
query commissioned-devices "
SELECT DISTINCT ON (plan->>'node_id', plan->>'bus_id', plan->>'unit_id')
       plan->>'node_id' AS node_id, plan->>'bus_id' AS bus_id,
       plan->>'stable_transport_identifier' AS adapter, plan->>'unit_id' AS modbus_address,
       plan->>'profile_id' AS profile, plan->>'profile_version' AS profile_version,
       state, started_at, completed_at
  FROM equipment_commissioning_activation_attempts
 ORDER BY plan->>'node_id', plan->>'bus_id', plan->>'unit_id', started_at DESC;"

# Freshness of a series follows its own deadline (stale_after_seconds), as the platform does; without a deadline
# the freshness is unknown and never reported as live (AGENTS.md: stale telemetry must never be shown as live).
SERIES_STATUS="
  CASE WHEN stale_after_seconds IS NOT NULL
             AND captured_at + make_interval(secs => stale_after_seconds) > now() THEN 'live'
       WHEN captured_at <= now() - interval '24 hours' THEN 'silent'
       WHEN stale_after_seconds IS NULL THEN 'freshness_unknown'
       ELSE 'stale' END"

# 2. Reporting devices: every telemetry source grouped by device, with its newest measurement and the count of
#    series per freshness status (live / stale / freshness_unknown = reported within 24 h; silent = older).
query reporting-devices "
WITH series AS (SELECT node_id, equipment_id, metric, captured_at, $SERIES_STATUS AS status FROM telemetry_latest)
SELECT node_id, equipment_id, count(*) AS series, string_agg(DISTINCT metric, ' ') AS metrics,
       max(captured_at) AS last_measurement,
       count(*) FILTER (WHERE status = 'live') AS live,
       count(*) FILTER (WHERE status = 'stale') AS stale,
       count(*) FILTER (WHERE status = 'freshness_unknown') AS freshness_unknown,
       count(*) FILTER (WHERE status = 'silent') AS silent
  FROM series
 GROUP BY node_id, equipment_id
 ORDER BY max(captured_at), node_id, equipment_id;"

# 3. Every series with its last value and freshness (for exact retirement candidates).
query reporting-series "
SELECT node_id, equipment_id, channel_id, metric, unit, value, quality, captured_at, stale_after_seconds,
       $SERIES_STATUS AS status
  FROM telemetry_latest
 ORDER BY node_id, equipment_id, channel_id, metric;"

# 4. Cabinet sensor bindings (active) with the cabinet name.
query cabinet-sensor-bindings "
SELECT b.organization_id, e.name AS cabinet, e.code, e.lifecycle_status, b.node_id, b.channel_id, b.label, b.slot_key, b.bound_at
  FROM refrigeration_sensor_bindings b JOIN refrigeration_equipment e ON e.organization_id = b.organization_id AND e.id = b.equipment_id
 WHERE b.unbound_at IS NULL
 ORDER BY e.name, b.label;"

# 5. Cabinet controller bindings (active).
query cabinet-controller-bindings "
SELECT c.organization_id, e.name AS cabinet, e.code, c.node_id, c.controller_family, c.controller_equipment_id, c.unit_id, c.bound_at
  FROM refrigeration_controller_bindings c JOIN refrigeration_equipment e ON e.organization_id = c.organization_id AND e.id = c.equipment_id
 WHERE c.unbound_at IS NULL
 ORDER BY e.name;"

# 6. Registered instruments and their acquisition sources.
query registered-instruments "
SELECT i.inventory_key, i.display_name, i.instrument_kind, i.manufacturer, i.model, i.lifecycle_state,
       s.business_key AS signal, a.node_id, a.equipment_id, a.channel_id, a.metric, a.valid_to
  FROM instruments i
  LEFT JOIN instrument_signals s ON s.instrument_id = i.id AND s.organization_id = i.organization_id
  LEFT JOIN instrument_signal_acquisition_history a ON a.signal_id = s.id AND a.organization_id = s.organization_id
 ORDER BY i.inventory_key, s.business_key, a.valid_from;"

printf 'Report written to %s\nHand it to the agent:\n  sudo cp -r %q /home/nexolab-dev/operator-inbox/ && sudo chown -R nexolab-dev:nexolab-dev /home/nexolab-dev/operator-inbox/%s\n' "$OUT" "$OUT" "$(basename -- "$OUT")"
