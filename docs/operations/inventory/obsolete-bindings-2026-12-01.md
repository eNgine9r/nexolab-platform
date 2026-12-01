# Obsolete cabinet bindings — reversible cleanup list (#1963)

Source: owner-run read-only registry report `nexolab-instrument-report-20261201T125325Z` (2026-12-01 12:53:25 UTC,
`cabinet-sensor-bindings.csv`, `reporting-devices.csv`, `reporting-series.csv`). Organization
`00000000-0000-0000-0000-000000000001`, node `edge-01`.

Rule: a sensor binding is obsolete when its channel has had **no record at all for more than 24 hours** while the
Device Agent keeps producing records for every configured channel. Every obsolete channel below belongs to a legacy
identity that the commissioned section profiles replaced.

## Remove from the cabinet (7 bindings)

| Cabinet (code)               | Channel  | Label | Slot     | Bound at (UTC)   | Telemetry identity | Last record (UTC) |
| ---------------------------- | -------- | ----- | -------- | ---------------- | ------------------ | ----------------- |
| CoolJet (CS-001)             | `106-02` | 106/2 | front-01 | 2026-08-28 05:20 | `K106`             | 2026-11-05 14:17  |
| CoolesSlim VCC L1250 (11111) | `126-04` | 200   | front-02 | 2026-09-17 12:46 | `K126`             | 2026-11-05 14:15  |
| CoolesSlim VCC L1250 (11111) | `127-03` | 205   | front-03 | 2026-09-17 12:46 | `K127`             | 2026-11-05 14:15  |
| CoolesSlim VCC L1250 (11111) | `128-01` | 209   | front-01 | 2026-09-17 12:46 | `K128`             | 2026-07-31 10:28  |
| CoolesSlim VCC L1250 (11111) | `128-03` | 211   | front-04 | 2026-09-17 12:46 | `K128`             | 2026-07-31 10:28  |
| CoolesSlim VCC L1250 (11111) | `129-02` | 216   | front-05 | 2026-09-17 12:46 | `K129`             | 2026-11-05 14:15  |
| CoolesSlim VCC L1250 (11111) | `131-06` | 232   | front-06 | 2026-09-17 12:46 | `K131`             | 2026-11-05 14:15  |

## Keep (actual)

- CoolJet: `rs485-sdm120:1-S01` … `S06` (Dixell XJP60D sections, unit 1) and `rs485-sdm120:7-S01`, `S02`
  (unit 7) — reporting every poll.
- CoolesSlim VCC L1250: controller binding `EMBRACO-2` (unit 2) — reporting; see
  `embraco-temperature-diagnosis-2026-12-01.md` for its temperatures.

After cleanup CoolesSlim VCC L1250 has **no temperature sensor** until a real probe is added or the Embraco
temperature scale is confirmed.

## How (reversible, history kept)

1. After the frontend release `7353d995`, open each cabinet → «Огляд». The panel shows
   «⚠ Без даних понад добу: …» with exactly the channels above.
2. «Прибрати з вітрини (N)» → «Прибрати». The server closes the bindings (`unbound_at`, audited); measurements
   are not touched.
3. To undo: «Додати датчики» → «Показати неактивні канали…» → select the channel. The binding is recreated; the
   cabinet charts start at the new binding time, earlier data stays in Live Data.

The agent does not perform this cleanup itself: it has no production access, and the action belongs to an
operator with `MANAGE_EQUIPMENT`.

## Other obsolete records (no action in the product UI)

| Record                                                                | Observation                                                                                                                                                        | Recommendation                                                               |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Legacy XJP60D identities `K1`, `K2`, `K101`–`K138`                    | silent since 2026-07-31 / 2026-11-05 (communication errors)                                                                                                        | hidden from working lists (#1990); history kept                              |
| `LE01MP-200`…`203` (W1–W4)                                            | silent since 2026-08-26 / 2026-11-05                                                                                                                               | hidden from the energy working list (#1990); switch shows them               |
| `SDM120M-1`                                                           | silent since 2026-11-04; most likely replaced by `SDM120M:commissioning-0ae914347f704234:1` (unit 1, commissioned 2026-11-05) — inferred from timing, not verified | hidden (#1990)                                                               |
| Commissioning `dixell-xjp60d` unit 2 (`rs485-sdm120`), state `active` | produces no data; units 1 and 7 run as section profiles                                                                                                            | owner decision to deactivate through commissioning; no Modbus write involved |
| Commissioning `embraco-sync` unit 2, state `recovery_required`        | controller reports every 10 s                                                                                                                                      | owner review of the activation record; acquisition itself works              |
