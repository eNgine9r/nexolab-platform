# Pilot monitoring — functional acceptance (2026-12-02)

Release under acceptance: `e3aaa362` (consolidated: #2022 move a sensor, #2025 and #2032 operator simplification),
live since 2026-12-02 ~17:50 UTC on LAN, `:8443`, `:8444` (build `k7qt4O3r6CJ78xglonZk9`, broker receipts 579/580) and
`:443` (build `NtAVO6E126hhiq_TTE2Wt`, receipts 582/583). Rollback target `ae4e57c4` (verified by the tool).

Evidence classes: **CI** = isolated browser/component acceptance on the released head `4c57b18d` (workflow runs
below); **Prod** = read-only checks against the production interfaces without an operator session; **Open** = needs an
operator or hardware and is not claimed as passed.

## Operator path: from a connected device to its readings

| Step                           | Result                                                                                                   | Evidence                                                                                                   |
| ------------------------------ | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Open the cabinets              | Menu «Холодильне обладнання» → catalog; «Відкрити» or the cabinet name opens it                          | CI: Refrigeration Browser Acceptance 46902609819; Prod: `/refrigeration` 200 on all four                   |
| Create a cabinet               | Name only; code and passport automatic; location optional                                                | CI: e2e «creates and copies refrigeration equipment», «pilot: create a cabinet by name…»                   |
| Add sensors                    | «Додати датчики»: connected sensors first; re-read on open and every 10 s while open                     | CI: e2e pilot (#1967); component «re-reads connected sensors when «Додати датчики» opens» (CI 46902609708) |
| Rename / remove sensors        | In place; history kept; silent > 24 h can be removed in one step                                         | CI: e2e pilot; component tests of the sensors panel                                                        |
| Move a sensor between cabinets | «Перенести на цю вітрину», one confirmation; history stays with the old cabinet; partial failure is safe | CI: component tests (move, failed first step, full cabinet, failed second step)                            |
| Readings and their state       | Actual / «Дані застаріли» / «Немає зв’язку» / «Помилка датчика»; stale never shown as current            | CI: cabinet-sensors and sensor-configuration tests; e2e pilot readings                                     |
| Charts, statistics, export     | Cabinet «Графіки»: chart, periods, statistics, CSV; cabinet-scoped sensor picker                         | CI: e2e pilot CSV export; explorer embedded tests                                                          |
| Compare cabinets               | `/refrigeration/compare`, up to 8 cabinets on one chart                                                  | CI: comparison component tests; Prod: `/refrigeration/compare` 200                                         |
| Bind a controller              | One compact card, one primary action; wizard only as a secondary link                                    | CI: e2e Embraco digital twin; picker and binding-state tests                                               |
| Overview                       | Tiles with the operator's sensor names and plain quality; equipment silent for 24 h leaves the grid      | CI: temperature-chart and overview-tiles tests; Prod: `/` 200                                              |
| Mobile width                   | No horizontal overflow at 360/375/768/1440 px on catalog, cabinet and charts                             | CI: e2e viewport checks in the refrigeration acceptance                                                    |
| Live data path                 | Identity, routes and chunks 200; API 400/401 fail-closed; session 401; WebSocket 101; `:443` OAuth gate  | Prod: 2026-12-02 17:54 UTC on LAN, `:8443`, `:8444`, `:3105`, `:443`                                       |
| Acquisition                    | Device Agent: MQTT connected, queue 0, last sample seconds old                                           | Prod: agent health 17:54 UTC (`degraded` only for the intentionally disconnected Embraco Sync unit 2)      |

## Open (not claimed as passed)

- **Reconnect of a disconnected device:** the UI recovers on its own (cabinet sensors refresh every 10 s; a series that
  reports again re-enters Overview and pickers). On hardware this is proven only when Embraco Sync unit 2 is
  reconnected by the Product Owner.
- **Obsolete sensor bindings:** 7 bindings of `obsolete-bindings-2026-12-01.md` are removed by an operator with
  «Прибрати з вітрини» (history kept).
- **Energy meter link and declared freshness on production:** merged backend/agent changes activate only after DR
  #1428.

## Release discipline

After `e3aaa362` production updates pause; the next consolidated release collects the following work.

## Update 2026-12-03: release `206c841f`

Live on all interfaces (LAN/`:8443`/`:8444` receipts 736/737, `:443` 734/735), verified 08:06 UTC as above. Added for
the operator, with CI acceptance on the merged heads: creating a cabinet leads to «Додати датчики» in one step; the
catalog's controller link opens the cabinet's Контролер tab; the comparison offers Температура / Потужність /
Компресор and a CSV export; the cabinet Графіки tab is one chart system with the cabinet's sensor names; the
controller history is on Контролер; the Overview names sensors and alerts in operator words. Open items unchanged
(Embraco reconnect, 7 obsolete bindings by an operator, backend/agent after DR #1428).
