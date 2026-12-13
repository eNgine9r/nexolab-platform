# Pilot simplicity audit — cabinets, sensors, energy meters (#1950)

Date: 2026-12-01. Basis: merged code on `main` `271ec242`, CI browser acceptance (#1970), owner registry report
2026-12-01 12:53 UTC. Production verification of release `7353d995` is still pending (grant window).

## Main scenario

| Step                                 | State after release `7353d995`                                                                             | Evidence                 | Remaining gap                                                                                                           |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Create a cabinet                     | Name only; code and passport filled automatically; location optional                                       | #1953, CI e2e #1970      | —                                                                                                                       |
| Add sensors                          | «Додати датчики»: connected sensors first, silent legacy channels hidden, sensors of another cabinet named | #1954, #1964, #1990, e2e | Deployed backend lists catalog channels only for a cabinet with a location (#1969 blocked by #1447)                     |
| Rename / remove sensors              | In place, history kept; «Прибрати з вітрини» for sensors silent > 24 h                                     | #1954, #1990             | —                                                                                                                       |
| Readings, charts, statistics, export | Cabinet page, shared chart system, CSV of raw measurements                                                 | #1955, #1965, e2e        | —                                                                                                                       |
| Compare cabinets                     | `/refrigeration/compare`, up to 8 cabinets on one chart                                                    | #1983                    | —                                                                                                                       |
| Bind a controller                    | One click for an Embraco controller that reports on the cabinet node                                       | #1985                    | Dixell section controllers are used as sensors (no controller card); Embraco temperatures need a verified scale (#1603) |
| Bind an energy meter                 | Card «Електролічильники» on the Overview, link/unlink, live power and energy                               | #1996 (frontend)         | Hidden until backend #1995 is deployed (blocked by #1447 and DR #1428)                                                  |
| Actual equipment in lists            | Energy, Live picker and cabinet pickers hide equipment silent > 24 h; switch shows it                      | #1990                    | —                                                                                                                       |
| Freshness                            | Shared resolver; stale values never shown as current                                                       | #1990, #1996             | Agent does not declare `stale_after_seconds` until #1992/#1993 are merged and deployed                                  |

## Findings that matter to an operator today

1. **No free live sensor for a new cabinet.** The site has 8 reporting temperature probes (XJP60D unit 1 S01–S06,
   unit 7 S01–S02), and all 8 are bound to CoolJet. A new cabinet can only take a probe from CoolJet (the picker
   names it) or wait for new hardware.
2. **CoolesSlim VCC L1250 has no reporting temperature sensor.** Its six probes are legacy and silent; its Embraco
   controller reports state and compressor speed, but no temperature without a verified scale.
3. **Energy meters cannot be linked yet** on the deployed server; the two SDM120M meters are visible on the energy
   page.

## Integration test findings (2026-12-01, #2004)

The full pilot flow ran in the isolated browser acceptance against the merged backend (CI run 46725602786: 7 passed),
including linking an SDM120M to a cabinet. It found and fixed two defects that a user would have met:

1. **#2006** — after the live stream stopped (a page without live charts, such as the cabinet Overview), the browser
   kept serving a cached snapshot for up to 15 minutes; newly reporting meters and controllers were invisible to the
   pickers until a reload.
2. **#2008** — the controller and meter pickers filtered by the location id instead of the cabinet's node, so they
   offered nothing for a cabinet with a location.

The Device Agent Fleet acceptance proved the declared freshness end to end (CI run 46709990120). The consolidated
frontend release is now `2d423452` (supersedes `7353d995`).

## Operator usability audit (2026-12-02, #1950/#1962/#1963)

An ordinary operator's path was re-checked on `main` and the production release `5165cb71`: create a cabinet, add a
controller, sensors and an energy meter, read temperatures, charts, statistics, export, compare and move a sensor.

| Finding                                                                                        | Fix                                                                                         |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| «Графіки» of a cabinet embedded the whole Live page (global counters, filters, all channels)   | Chart, periods, statistics, export and connection status only (#2023)                       |
| Comparison chart showed the same Live page parts                                               | Same embedded mode (#2023)                                                                  |
| Create button was an icon only; cards opened through an eye icon                               | Text buttons «Додати вітрину» and «Відкрити»; the cabinet name opens the cabinet (#2023)    |
| English and technical copy ("Digital equipment twin", condenser/RPM labels, a constant "Live") | Ukrainian operator copy; status comes from freshness only (#2023)                           |
| Overview tiles showed raw quality codes (`valid`, `sensor_error`)                              | «Норма», «Помилка датчика», «Немає зв’язку» (#2023)                                         |
| Sensor notice talked about server versions                                                     | One plain instruction: select the location in the passport (#2023)                          |
| Moving a sensor between cabinets took remove-there, open-here, add-here                        | «Перенести на цю вітрину» with one confirmation; history stays with the old cabinet (#2021) |

Not changed in this pass (no new scope): sidebar wording, passport drawer statuses, the four location fields in the
create dialog. The 7 obsolete sensor bindings of `obsolete-bindings-2026-12-01.md` are removed by an operator through
«Прибрати з вітрини»; measurements stay in history.

## Not changed (scope discipline)

No new product areas were added. ISO/IEC 17025 work stays deferred; DR, access rights and historical measurements are
unchanged.
