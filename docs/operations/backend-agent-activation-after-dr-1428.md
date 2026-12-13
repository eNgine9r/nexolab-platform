# Backend and Device Agent activation after DR #1428 (#2004)

Status: **prepared; not started** (updated 2026-12-13). Owner-run on `nexolab-edge-01`. Target source: `main`
`0f810ee5074a352cdb5ccd9e1f8ee8b78b539171` (#2241, #2245, #2264, #2266 merged after exact-head GREEN); arm64 offline
bundle built in CI from that SHA (Offline Bundle run `48808672202`, upgrade path from `20261116_0039`). Nothing here may
start before every gate below is green. No Modbus write, no poll-cadence change, no hardware change.

## What is activated

| Component         | Running now                                                                    | Target                                                                       |
| ----------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Telemetry Service | image `recovery-75ceb4654afb` (source `75ceb465`, schema head `20261116_0039`) | image built in CI from a pinned `main` SHA, schema head `20261210_0045`      |
| Device Agent      | `nexolab/quick-agent:1490`                                                     | image built in CI from the same SHA                                          |
| Frontend          | `ce27c7ff` on LAN and `:443` (broker grant)                                    | built from the same SHA, released **after** the backend (section «Frontend») |

User-visible result: sensors from any location on a node (#1969), freshness from the declared poll interval
(#1992/#1993), energy meters linked to a cabinet (#1995; the card appears by itself), image hardening (#1979), the
time-limited «Поза роботою» mode of a cabinet (#2239; until this activation the frontend names it as unavailable), and
for the Dixell line (#2230): the move of К.120 to 31–36 with its identity (#2261), controllers registered without probes
as «Без датчиків» (#2265), probes added later to an enrolled controller in place (#2236).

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

## Update 2026-12-12: ADR 0014 gates and the frontend now on `main`

- **Frontend: already ahead of the backend.** With the owner's approval, `:3105` and the LAN gateway run the same-origin frontend from `main` `42cb3a3a` (#2330). This is a single frontend for both entrances; the Docker dashboard is only the rollback. Its API surface was checked against the deployed backend `75ceb465`:
  - no new endpoint dependency;
  - new request fields are ignored, and the features that need them stay hidden (for example the Smart Layout scheme-wide marker size, which needs migration `0046`).

  After the backend window the frontend needs **no** further release for these features to appear. A later frontend release is a normal `frontend` release (ADR 0014): `deploy.https-frontend` on the single runtime. `deploy.lan-frontend` is no longer used.

- **Release category (ADR 0014, `scripts/classify-release-gate.py --component backend`):** `postgres-migration`, with revisions `0040`–`0046`. Its gates:
  - CI on the exact head;
  - compatibility (the Device Agent started on a copy of the production `edge.db`);
  - a **verified backup** no older than 26 hours;
  - a **migration rehearsal** on a restored copy (upgrade and downgrade, timed);
  - rollback images and steps.
- **«Verified backup»** stays the #1428 gate (A, B, C, D) until ADR 0014's transition criteria hold:
  1. Backup Lite installed (#2373, #2376);
  2. two nightly `LOCAL_RESTORE_VERIFIED` runs with unchanged monitoring;
  3. key custody (B) recorded.

  From then on, the gate 1 row below is met by Backup Lite.

- **Gate 2, migration rehearsal.** Backup Lite's same-host restore is the rehearsal target. Load the release's Telemetry Service image, then run one `mode=local` restore with that image in `images.telemetry`. It runs `alembic upgrade head` (`0039 → 0046`) on the restored copy only, and its receipt records the migration time.
- **Classification of the range `75ceb465` → `main` (2026-12-12):** `critical-infra`, not only `postgres-migration`, because production compose changed.
  - `compose.central.yaml` and `compose.backend.yaml` change only the retention environment:
    - `TELEMETRY_RETENTION_DAYS` 365 → 30;
    - `RETENTION_TELEMETRY_DELETE_ENABLED=false` (deletion stays **off**);
    - bounded batch settings.
  - #2370 adds bounded container logs.
  - The classifier counts any compose change as `critical-infra`, which needs the off-device copy (C) and controlled acceptance. The owner may instead review this compose diff and accept it as part of the `postgres-migration` release. The decision is recorded with the window approval.
- **Gate 3, CI bundle.** The bundle `0f810ee5` predates Smart Layout migration `0046`, the retention session-window guard (#2364) and the bounded container logs (#2370). **Rebuild** the Offline Bundle from the `main` SHA chosen for the window, then re-run the classifier on that SHA.

## Gates (all required)

| #   | Gate                                                                                                                                                                                                                                                                                                                                                                                                                                   | State on 2026-12-11 (read-only through the Operator Broker)                                                                                                                                                                                                  |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0   | Free space: `backup.start` needs ≥ 28 GiB; the window needs `free − 8 GiB ≥ 20 GiB` plus ~5 GiB for the bundle (archive ~0.6 GiB, extracted images, loaded layers) — about **33 GiB**; with the backup captured on an external SSD (`dr-1428-external-capture.md`), about **25 GiB** on the root SSD                                                                                                                                   | **22.16 GiB** free (2026-12-11 15:59 UTC; about 2.2 GiB above the reserve)                                                                                                                                                                                   |
| 1   | DR #1428: first encrypted backup (A2), key custody (B), off-device copy (C, #1631), isolated restore (D, #1632) — `dr-1428-owner-checklist.md`                                                                                                                                                                                                                                                                                         | config and `nexolab-dr-backup.service` installed, timer absent, **no bundle**; package `dr-a-20261126T102935Z` intact (`SHA256SUMS` `aec18fc9…`) and identical to `main`                                                                                     |
| 2   | Rehearsal on the restored copy: `alembic upgrade head` (`0039 → 0045`) timed; the rollback path below exercised; the refrigeration browser acceptance against it; **the new Device Agent started on a copy of the production `edge.db` with the same environment keeps registry revision 57, the 6 К.115 targets, the paused К.120 record and every identifier** (`quick-agent:1490` is a site build, so this is checked, not assumed) | needs gate 1                                                                                                                                                                                                                                                 |
| 3   | CI on the pinned SHA: supply chain GREEN (the #1447 exception is valid **through 2026-12-24**, CI and merge only; build the bundle before then), Device Agent Fleet Acceptance, migration round trips, refrigeration browser acceptance                                                                                                                                                                                                | merged after exact-head GREEN; bundle run `48808672202` **SUCCESS**, artifact `nexolab-offline-arm64-runtime-0f810ee5074a-tooling-0f810ee5074a` (576 MiB, `sha256:6219c1c6…`) **expires 2026-12-14 15:45 UTC**, rebuild from the same SHA for a later window |
| 4   | A fresh `backup.start` receipt immediately before the window                                                                                                                                                                                                                                                                                                                                                                           | —                                                                                                                                                                                                                                                            |

### State of the gates on 2026-12-13 (read-only; no host change)

| #   | State                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0   | **Met.** 52 GiB free on the root SSD (Operator Broker `storage.summary`, receipt 1129). The window's peak is about 5 GB, which leaves about 47 GiB, well above the 20 GiB reserve (#1877).                                                                                                                                                                                                                                                                                                                         |
| 1   | **Partly met.** Backup Lite is installed (#2393, with #2389 and #2392), and a manual run reached `VERIFIED` (`LOCAL_RESTORE_VERIFIED`, zero deletions). The owner confirmed separate key and passphrase storage (B). Open: the off-device copy (C) and the independent restore (D). ADR 0014's switch to the Backup Lite gate needs two nightly verified runs, but the owner keeps manual mode, so the owner either accepts verified manual runs as the policy or the #1428 gate (C, D) stays. **Owner decision.** |
| 2   | **Ready to run, after gate 3.** Load the window's Telemetry Service image, then run one Backup Lite restore with that image in `images.telemetry`: `alembic upgrade head` `0039 → 0046` on the restored copy, timed. The downgrade and the `0046` export path stay as written below.                                                                                                                                                                                                                               |
| 3   | **Waits for the window SHA.** Rebuild the arm64 Offline Bundle (`offline-bundle.yml`, `workflow_dispatch`) from the chosen `main` SHA, with the site origins of run `48808672202`, and re-run the classifier on it. At `main` `903862cc` the classifier gives `critical-infra`: production compose changed (retention environment, bounded logs). The revisions `0040`–`0046` are statically reversible, and a reviewer still reads each one.                                                                      |
| 4   | At the window: a fresh verified Backup Lite set (no older than 26 hours).                                                                                                                                                                                                                                                                                                                                                                                                                                          |

**Owner decisions before any window:** gate 1 policy; the window and its `main` SHA; for `critical-infra`, either acceptance of the reviewed compose diff or the off-device copy (C).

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

## Frontend

**No frontend release belongs to this window.** The single same-origin frontend from `main` (`42cb3a3a`, ADR 0013) already serves HTTPS and LAN through `:3105`, and its features that need the new backend appear by themselves once the backend reports them. The earlier two-artifact procedure (`deploy.lan-frontend` with a same-origin build and `deploy.https-frontend` with an `external_origin` build) is **retired**: an `external_origin` build on `:3105` would send LAN browsers to the Funnel origin, which needs internet and Google (`unified-frontend/lan-gateway-switch.md`), and would break the offline LAN entrance.

A later frontend release is a normal `frontend` release (ADR 0014): one same-origin artifact (`api_base_url=same-origin`, `websocket_url=same-origin`, local auth, `external_https_stage=false`) through `deploy.https-frontend`, the gateway's `lan-gateway-upstream.py check` afterwards, and `phase=rollback` to the previous same-origin build.

## Dixell after the window (each step approved separately)

Runbook `dixell-k115-k125-commissioning.md` section 14. The agent verifies every step read-only.

| Step | Action                                                                                             | Verified                                                                 |
| ---- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| D0   | Baseline 15 min of К.115                                                                           | no exhausted retries, value age ≤ interval                               |
| D1   | К.120: registry `section_address_change` 7 → 31 (user with `equipment.manage`)                     | read of 31–36 passed, audit `device_address 7 → 31`, record still paused |
| D2   | If К.120 has a wizard session: `POST /api/v1/equipment/commissioning/sessions/{id}/address` 7 → 31 | session at 31, same `telemetry_equipment_id`                             |
| D3   | Resume К.120 (registry lifecycle `active`)                                                         | `rs485-sdm120:7-S01/S02` fresh from 31/32; nothing polled at 7           |
| D4   | К.117–К.119, К.121–К.125: wizard profile «0 — без датчиків», one at a time                         | six addresses answer, 0 polling targets, registry row «Без датчиків»     |
| D5   | К.116 at 7, same profile                                                                           | own identity `XJP60D-S:rs485-sdm120:7.2`; `7-S0x` keep following К.120   |
| D6   | Signed-in check of «Реєстр обладнання» (11 controllers), «Огляд», scheme and chart of К.120        | operator                                                                 |

Rollback: D1/D2 `rollback: true` (no read at 7, stays paused) and the reverse session call; D3 pause К.120; D4/D5
the activation rollback of that controller. History is never deleted or rewritten.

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
UNION ALL SELECT 'meter_links', count(*) FROM refrigeration_energy_meter_bindings
UNION ALL SELECT 'layout_display_drafts', count(*) FROM refrigeration_layout_drafts WHERE display_settings IS NOT NULL
UNION ALL SELECT 'layout_display_revisions', count(*) FROM refrigeration_layout_revisions WHERE display_settings IS NOT NULL;
```

| Situation                           | Action                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent problem only                  | Previous agent image `quick-agent:1490`; the new payload field is ignored by both backends (`extra="allow"`)                                                                                                                                                                                                                                                                                                                                                                        |
| Backend problem, preflight all zero | Stop the new backend → `alembic downgrade 20261116_0039` with the **new** image → start `recovery-75ceb4654afb`                                                                                                                                                                                                                                                                                                                                                                     |
| Backend problem, preflight not zero | 1) let the receipt outbox drain (agents connected) until `receipt_outbox = 0`; 2) export the remaining rows with `pg_dump --data-only -t commissioned_channel_names -t live_dashboards -t refrigeration_energy_meter_bindings` into the window's evidence folder next to the backup receipt; 3) owner-approved clear of exactly those rows; 4) downgrade and old image as above. The export is re-applied after the next successful activation. Telemetry samples are never touched |
| Schema or data damage               | DR restore of the pre-window backup (step 1), then re-apply the export of step 2 if one exists                                                                                                                                                                                                                                                                                                                                                                                      |

**`0046` (Smart Layout marker sizes, when the window includes it).** Its `downgrade()` does **not** refuse. It drops `display_settings` from the layout drafts and the layout revisions, so saved scheme-wide and per-marker sizes would be lost. When either `layout_display_*` count is not zero:

1. Before the downgrade, export them as in `smart-layout-ai-lite-update-package.md` (rollback, step «marker settings»). That means two `COPY (SELECT id, display_settings … WHERE display_settings IS NOT NULL) TO STDOUT` exports into the window's evidence folder.
2. After a later re-upgrade, restore them by the procedure there:
   - drafts with one `UPDATE` per row;
   - immutable revisions inside the documented trigger-disabled transaction, only where `display_settings IS NULL`.

The old backend ignores marker sizes in any case: the frontend hides them without `0046`, and a viewer's own size stays in the browser.

The rehearsal (gate 2) runs this path on the restored copy **with** a channel name, a saved view and a meter link
present: the refusal, the export, the clear, the downgrade and the old image starting. CI covers the `0044` refusal and
the round trip `0044 → 0039 → 0044` with existing cabinets (`tests/test_energy_meter_binding_migration_postgres.py`),
and the `0045` round trip (`tests/test_equipment_out_of_service_migration_postgres.py`).

## Not part of this activation

Calibrated Embraco temperatures (#1603), new sensors for cabinets without a live probe, and formal ISO/IEC 17025 work.
