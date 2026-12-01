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

# 2. Reporting devices: every telemetry source grouped by device, with its newest measurement and a status.
query reporting-devices "
SELECT node_id, equipment_id, count(*) AS series, string_agg(DISTINCT metric, ' ') AS metrics,
       max(captured_at) AS last_measurement,
       CASE WHEN max(captured_at) > now() - interval '5 minutes' THEN 'live'
            WHEN max(captured_at) > now() - interval '24 hours' THEN 'stale'
            ELSE 'silent' END AS status
  FROM telemetry_latest
 GROUP BY node_id, equipment_id
 ORDER BY status, node_id, equipment_id;"

# 3. Every series with its last value (for exact retirement candidates).
query reporting-series "
SELECT node_id, equipment_id, channel_id, metric, unit, value, quality, captured_at,
       CASE WHEN captured_at > now() - interval '5 minutes' THEN 'live'
            WHEN captured_at > now() - interval '24 hours' THEN 'stale'
            ELSE 'silent' END AS status
  FROM telemetry_latest
 ORDER BY node_id, equipment_id, channel_id, metric;"

# 4. Cabinet sensor bindings (active) with the cabinet name.
query cabinet-sensor-bindings "
SELECT e.name AS cabinet, e.code, e.lifecycle_status, b.node_id, b.channel_id, b.label, b.slot_key, b.bound_at
  FROM refrigeration_sensor_bindings b JOIN refrigeration_equipment e ON e.id = b.equipment_id
 WHERE b.unbound_at IS NULL
 ORDER BY e.name, b.label;"

# 5. Cabinet controller bindings (active).
query cabinet-controller-bindings "
SELECT e.name AS cabinet, e.code, c.node_id, c.controller_family, c.controller_equipment_id, c.unit_id, c.bound_at
  FROM refrigeration_controller_bindings c JOIN refrigeration_equipment e ON e.id = c.equipment_id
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
