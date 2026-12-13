# Embraco Sync unit 2 — why there are no valid temperatures (read-only diagnosis)

Date: 2026-12-01. Scope: read-only (registry report, Device Agent local health endpoint, broker `docker.logs`, source
code). No Modbus write, no configuration change.

## Observation

Registry report 12:53 UTC, `EMBRACO-2` on `edge-01`: 13 series every 10 s. `compressor.speed` (1923 rpm),
`refrigeration.control_state` (1 = cooling), relay and alarm bits are `valid`. All temperature registers (cabinet,
evaporator, condenser, ambient, door, auxiliary, evaporator 2) and setpoint/hysteresis have `value = NULL`,
`quality = unknown`.

## Evidence

- Communication is healthy: the Device Agent health endpoint lists the 13 `embraco:2-*` targets at a 10 s interval,
  no cooldown; the agent log of the last hour has no read errors.
- `services/device-agent/embraco.py`: temperature registers are decoded only when an engineering scale is configured
  (`EMBRACO_TEMPERATURE_SCALE`, `EMBRACO_CONTROL_SCALE`). Without it the agent publishes the raw register in
  `raw_value`, `value = NULL`, `quality = unknown` — by design, so that a guessed scale never becomes a °C value.
- The scale is not configured: on 2026-11-20 the controller HMI contradicted the earlier ×0.1 assumption; raw counts
  suggest ×0.01, which is **unverified** (blocker #1603). The dashboard shows a provisional, clearly marked estimate
  for cabinet and evaporator only and never marks it valid.

## Cause

Missing **verified engineering scale and probe assignment** for Embraco Sync v1.00.04, not a fault of the controller,
bus or software.

## What closes it (hardware evidence, owner/technician)

1. At the cabinet, record the HMI cabinet and evaporator temperatures with the time, at least at two different
   temperatures (for example running and after a defrost).
2. For the same minutes, read `raw_value` read-only:
   `SELECT channel_id, raw_value, captured_at FROM telemetry_latest WHERE node_id = 'edge-01' AND equipment_id = 'EMBRACO-2' AND metric LIKE 'temperature.%';`
   (or from history for the recorded minutes).
3. If `signed(raw) × scale` matches the HMI within its resolution for both points, the owner sets
   `EMBRACO_TEMPERATURE_SCALE` (and, if confirmed, `EMBRACO_CONTROL_SCALE`) for the Device Agent through the approved
   deployment path. From then on new readings are `valid`; earlier rows stay as recorded.

Until then CoolesSlim VCC L1250 shows compressor state and speed from the controller, and no cabinet temperature.
