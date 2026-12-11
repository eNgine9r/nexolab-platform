# Backend and Device Agent activation after DR #1428 (#2004)

Status: **plan; not started.** Owner-run on `nexolab-edge-01`. Nothing here may start before every DR gate below is
green. No Modbus write, no poll-cadence change, no hardware change.

## What is activated

| Component         | Running now                                                                    | Target                                                                  |
| ----------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Telemetry Service | image `recovery-75ceb4654afb` (source `75ceb465`, schema head `20261116_0039`) | image built in CI from a pinned `main` SHA, schema head `20261210_0045` |
| Device Agent      | `nexolab/quick-agent:1490`                                                     | image built in CI from the same SHA                                     |
| Frontend          | `7353d995` (deployed separately through the broker grant)                      | unchanged; it already contains the matching UI                          |

User-visible result: sensors from any location on a node (#1969), freshness from the declared poll interval
(#1992/#1993), energy meters linked to a cabinet (#1995; the card appears by itself), image hardening (#1979), the
time-limited «Поза роботою» mode of a cabinet (#2239; until this activation the frontend names it as unavailable).

Schema change from `0039` to `0045`, all with a downgrade:

| Revision | Change                                                             | Downgrade loses                             |
| -------- | ------------------------------------------------------------------ | ------------------------------------------- |
| 0040     | table `commissioned_channel_names`                                 | operator channel names set after activation |
| 0041     | nullable column `live_dashboards.view_settings`                    | saved dashboard view settings               |
| 0042     | table `telemetry_committed_receipts`                               | committed-receipt records                   |
| 0043     | evidence immutability triggers, context FK `RESTRICT` (PostgreSQL) | nothing (rules only)                        |
| 0044     | table `refrigeration_energy_meter_bindings`                        | meter links                                 |
| 0045     | nullable column `refrigeration_equipment.out_of_service_until`     | declared «Поза роботою» windows (they end)  |

0043 matters for rollback: the old image may update session evidence, which the new triggers reject. Rolling back to
the old image therefore **requires** the schema downgrade to `0039` first.

## Gates (all required)

1. DR #1428 recovered: site backup installed, first encrypted backup, off-device copy (#1631) **and** isolated restore
   (#1632) passed — `dr-site-activation-1428.md`, `dr-1428-owner-checklist.md`.
2. Isolated rehearsal on a restored copy of production (not synthetic data): the target image runs `alembic upgrade
head` on the restored database; record the duration; the refrigeration browser acceptance passes against it.
3. CI evidence on the pinned SHA: supply-chain gate green (the #1447 exception ends 2026-12-08 — after that a fresh
   decision or fixes are needed), Device Agent Fleet Acceptance with the freshness assertion, the PostgreSQL migration
   round-trip `0044 → 0039 → 0044` (#2005), refrigeration browser acceptance incl. the energy-meter link.
4. A fresh `backup.start` receipt taken immediately before the window; free space `free − 8 GiB ≥ 20 GiB`.

## Activation (one window, about 30 minutes)

1. **Backup**: `backup.start`; keep the receipt id.
2. **Backend**: stop the Telemetry Service only and switch the image; migrations run before readiness
   (`0039 → 0045`). Whether readings taken during this stop are kept depends on the ingestion mode and must be
   confirmed in the rehearsal (gate 2): with committed receipts (manual acknowledgement) the backend keeps a persistent
   MQTT session and the agent holds unacknowledged readings in its SQLite outbox (Committed Receipt Acceptance covers
   an ingestion outage); without that mode the backend uses a clean session and readings published during the stop can
   be lost. Keep the stop as short as the measured migration time.
3. **Verify backend**: readiness OK; ingestion resumes and the agent outbox drains to zero; `/refrigeration` shows the
   cabinets with current readings; Live Data shows fresh telemetry; the energy page lists the two SDM120M meters.
4. **Device Agent**: switch the image, same configuration and volumes (`EMBRACO_TEMPERATURE_SCALE` stays unset until
   #1603 has HMI evidence). Verify: health green, scheduler targets unchanged, `telemetry_latest.stale_after_seconds`
   is set for new rows (for example XJP60D sections and SDM120M).
5. **Operator checks**: cabinet Overview shows «Електролічильники»; link one SDM120M to a cabinet and see its power;
   remove the 7 obsolete bindings listed in `inventory/obsolete-bindings-2026-12-01.md`.

## Rollback

Forward fixes come first. A rollback to the previous backend needs the schema back at `0039`, and the downgrades
**never discard operator data**: `0040` (channel names), `0041` (saved dashboard views), `0042` (committed-receipt
outbox) and `0044` (meter links) refuse while their data exists. `0045` does not refuse: dropping the deadline only
ends the declared «Поза роботою» windows, so the cabinets' flags show again and nothing measured is lost. Preflight,
read-only:

```sql
SELECT 'channel_names', count(*) FROM commissioned_channel_names
UNION ALL SELECT 'dashboard_views', count(*) FROM live_dashboards WHERE view_settings IS NOT NULL
UNION ALL SELECT 'receipt_outbox', count(*) FROM telemetry_committed_receipts
UNION ALL SELECT 'meter_links', count(*) FROM refrigeration_energy_meter_bindings;
```

| Situation                           | Action                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent problem only                  | Previous agent image `quick-agent:1490`; the new payload field is ignored by both backends (`extra="allow"`)                                                                                                                                                                                                                                                                                                                                                                        |
| Backend problem, preflight all zero | Stop the new backend → `alembic downgrade 20261116_0039` with the **new** image → start `recovery-75ceb4654afb`                                                                                                                                                                                                                                                                                                                                                                     |
| Backend problem, preflight not zero | 1) let the receipt outbox drain (agents connected) until `receipt_outbox = 0`; 2) export the remaining rows with `pg_dump --data-only -t commissioned_channel_names -t live_dashboards -t refrigeration_energy_meter_bindings` into the window's evidence folder next to the backup receipt; 3) owner-approved clear of exactly those rows; 4) downgrade and old image as above. The export is re-applied after the next successful activation. Telemetry samples are never touched |
| Schema or data damage               | DR restore of the pre-window backup (step 1), then re-apply the export of step 2 if one exists                                                                                                                                                                                                                                                                                                                                                                                      |

The rehearsal (gate 2) runs this path on the restored copy **with** a channel name, a saved view and a meter link
present: the refusal, the export, the clear, the downgrade and the old image starting. CI covers the `0044` refusal and
the round trip `0044 → 0039 → 0044` with existing cabinets (`tests/test_energy_meter_binding_migration_postgres.py`),
and the `0045` round trip (`tests/test_equipment_out_of_service_migration_postgres.py`).

## Not part of this activation

Calibrated Embraco temperatures (#1603), new sensors for cabinets without a live probe, and formal ISO/IEC 17025 work.
