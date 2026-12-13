# Monitoring audit 2026-12-04 — all pages, simplification and one naming system

Source: a code audit of every route and component on main `a174d56d` (2026-12-04). It covers four areas reviewed in parallel plus the agent's own verification of the P0. The browser acceptance of each fix runs in CI e2e and in the final acceptance; results are added per work package. Goal: simple, fast, understandable and stable equipment monitoring (KISS, DRY, the fewest actions, one source of data). ISO/IEC 17025 stays deferred.

Priority: **P0** — data hidden or lost, or a wrong action. **P1** — functional error or technical names in the main scenario. **P2** — duplication, consistency, extra steps. **P3** — polish and size.

Existing issues are extended, not duplicated:

- #1852 (names)
- #1845, #1853 (Overview/Live, navigation)
- #1918 (layout editor)
- #1923 (adding an instrument)
- #1927 (energy)
- #1939 (sessions/reports)
- #1963 (inventory and retirement)
- #1638, #1804 (charts)

## Work packages (execution order)

| WP                        | Scope                                                                                                                                                                                                                                                                                                                                                       | Issue               | Status                                                                                                                                    |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| A (P0)                    | A renamed cabinet sensor kept a new `bound_at`, so its earlier readings disappeared from cabinet charts, statistics, CSV and comparison                                                                                                                                                                                                                     | #2089               | frontend merged #2090; backend #2096 waits for the vulnerability-exception decision (libssl3t64 3.5.10)                                   |
| B (P0/P1 correctness)     | Wrong alert acknowledged after a poll changes the selection; session notes lost on a failed save; sessions on other nodes hidden; a 24 h-old Overview value shown as «Норма»; `sensor_error` readings shown as numbers in Live; controller «на зв’язку» never expiring; destructive actions without confirmation (node revoke, discard draft, unbind meter) | new + #1939, #1845  | merged: #2093, #2095, #2098, #2101, #2103, #2104                                                                                          |
| C (P1 names)              | One naming system for sensors and devices on every page, chart, legend, picker, alert and CSV                                                                                                                                                                                                                                                               | #1852               | merged: #2099 (Live, Overview, charts), #2107 (saved dashboards, alerts), #2108 (cabinets, schemes, comparison, energy), #2109 (sessions) |
| D (P1/P2 scenarios)       | Cabinet flow (create → sensors → names → controller/meter → data); instrument flow (connect → readings); `/alerts` without navigation; remaining climate-chamber coupling                                                                                                                                                                                   | #1950, #1923, #1962 | after C                                                                                                                                   |
| E (P2 duplication and UI) | Shared label maps (alert severity/state, security roles/permissions, equipment status, freshness/quality), one period list, one custom-range form, one CSV convention, shared page shell and gate                                                                                                                                                           | #1845, #1638        | partly merged: #2106 (alert states and severities, quality label, periods), #2108 (cabinet metric/unit labels)                            |
| F (P1/P2 performance)     | One WebSocket per page under local auth (credential provider not memoised); Overview polling (4 session + 2 alert requests per cycle); re-render on every WebSocket sample; per-node N+1 on Nodes                                                                                                                                                           | #1804               | merged: #2103 (one credential provider), #2105 (visible non-overlapping polling, 250 ms WebSocket batches)                                |
| G                         | Final browser acceptance on PC and phone; consolidated release                                                                                                                                                                                                                                                                                              | #1950               | last                                                                                                                                      |
| Backend (after DR #1428)  | Suspend/retire an active instrument with history kept; server-side atomic sensor move; label in place                                                                                                                                                                                                                                                       | #1963, #2089        | source only until DR #1428                                                                                                                |

## Naming system (WP C) — decision

Today, two independent name sources disagree:

- the commissioned channel-name registry (`/api/v1/equipment/commissioned-channels`, used by Overview and Live);
- the cabinet sensor binding `label`, which is where an operator renames a sensor.

A rename in a cabinet therefore does not reach Overview, Live, alerts or CSV. Several more places build labels from raw IDs, for example `${equipment_id} · ${channel_id} · ${metric}`, the `XJP60D-S:rs485-sdm120:1 · rs485-sdm120:1-S06 · temperature.probe · °C` seen by the operator.

**One resolver** (extending `features/charts/operator-names.ts`, no second helper) is used everywhere. Its priority order:

1. The name set by the user: the cabinet binding label, with the most recent open binding of that node/channel winning.
2. The commissioned channel name.
3. A short automatic name. The channel suffix `-S06` gives «Датчик 6»; energy metrics give «Потужність», «Напруга», «Струм», «Споживання енергії». No function is invented from an assumed physical position.
4. The technical ID, only in details or a tooltip.

Equal names get a short device qualifier (for example «Датчик 6 · XJP60D»). Metric and unit labels come from one module. Telemetry identities, Modbus addresses, history keys and bindings never change, and the technical source stays available under «Технічні дані».

## Findings by page

### Overview (`/`)

- **Purpose:** current state of all monitored equipment.
- **Problems:**
  - A value up to 24 h old is shown as current with «Норма» (`temperature-chart.tsx:72-77,513`, `overview-tiles.ts:21`). P1 (B).
  - The tile colour and the chart line colour can differ (`temperature-chart.tsx:395-398` vs `overview-chart.ts:285`). P2.
  - Settings are lost: the period resets on reload; hidden series reset on each period change; new channels are hidden after the visibility setting is saved once (`use-overview-temperature-visibility.ts:86-94`). P2.
  - Raw backend error text is shown (`dashboard-shell.tsx:233`, `temperature-chart.tsx:307`). P2.
- **Technical names:**
  - raw channel id on «initializing» tiles;
  - `${channelId} · ${nodeId} · ${equipmentId}` for unnamed duplicates (`overview-chart.ts:311`);
  - raw node id (`live-inventory-panel.tsx:103`);
  - KPI text hard-codes «edge-01», «LE-01MP 200–203», «XJP60D», «kW» (`dashboard-state.ts:188-241`).
- **Duplication:** two name sources on one page (the visibility dialog uses the climate catalog, tiles use the registry). Overview polls 4 session requests and 2 alert requests every 5–10 s.
- **Performance:** a full re-render on every WebSocket sample (`use-dashboard-telemetry.ts:351-371`).

### Live data (`/live`) and saved dashboards

- **Purpose:** selected series, history and current values.
- **Problems:**
  - `sensor_error` readings are shown as numbers (`live-telemetry-explorer.tsx:129-139`). P2.
  - Duplicate series names are possible with commissioned names (`live-chart.ts:111`). P2.
  - An opened saved dashboard is not in the URL, so a reload returns to the library (`live-dashboard-workspace.tsx:51`). P1.
  - Saved-dashboard alerts ignore the selected period (`use-dashboard-alert-events.ts:51-55`). P2.
- **Technical names:**
  - table columns `node_id`/`equipment_id`/`metric`;
  - the line `${equipment_id} · ${friendly ?? channel_id} · ${metric}`;
  - filters show raw quality and alarm codes;
  - the chart title «Обладнання EMBRACO-2»;
  - the picker groups by raw `equipment_id`;
  - Saved Dashboards use `${channel_id} · ${metric}`, raw units (`degC`, `rpm`) and English texts («Persisted history», «Export XLSX», «Apply», «Reconnecting»).
- **Duplication:**
  - three chart panels (about 90 % identical);
  - three statistics builders;
  - two custom-range forms with three validators (7 / 31 days);
  - four period lists;
  - three connection-status copies;
  - three channel pickers (one with a hard-coded `DEVICE_NAMES` map);
  - copied telemetry-hook plumbing.
- **Extra steps:** «Обрати датчики» focuses the filter search instead of opening the picker; there are two search boxes; there is no CSV export on Live.
- **Performance:**
  - every sample rebuilds every chart scene and the whole table (`use-live-telemetry.ts:700-742`);
  - a custom period always loads 7 days;
  - `live-telemetry-explorer.tsx` is 1356 lines.

### Telemetry selection (sessions, reports, alerts scope)

- `metricLabel` is set to the raw metric (`telemetry-selection-adapter.ts:57`); the point label is `channel · metric · unit` (`hierarchy.ts:167-169`). P1 (C).

### Refrigeration catalog, cabinet, comparison, schemes, controllers

- **P0:** a rename hid earlier history (WP A, #2089). The same cut happened silently on a scheme save that promoted a fallback label (`sensor-configuration.ts:264-274`), and the same fix covers it.
- **Correctness:**
  - Moving a sensor between cabinets takes two non-atomic steps; a failed second step leaves it unbound (server move endpoint: backend). P1.
  - A just-added sensor is offered for removal as «Без даних понад добу» (`cabinet-sensors.ts:194-199`). P2.
  - The binding time is shown as the reading time (`detail:114`). P2.
  - Controller «на зв’язку» is computed once and never expires (`controller-monitoring.ts:125`). P1.
  - There is no way to unbind or replace a controller. P2.
- **Technical names:**
  - `${metric} · ${channelId}`;
  - the picker title `${name} (${channelId})`;
  - the default label is the channel id (`sensor-configuration.ts:422-424`);
  - the scheme manager shows «Канал {id} · {metric} · {unit}», «RS-485 bus … climate-catalog seed» and an unrounded value with a fixed «°C»;
  - scheme markers always show «°»;
  - thermodynamics reason codes;
  - the Контур tab is English;
  - controller detail shows node/Modbus/profile/«FC03/FC06/FC16»;
  - controller history shows «Relay N», «ON/OFF», «raw»;
  - meter labels come from an id regex («SDM120M · адреса 1 (0ae9)»);
  - layouts show a raw chamber UUID.
- **Climate-chamber leftovers:**
  - a chamber filter and select next to a free-text location (two «location» fields);
  - the fallback sensor path needs a chamber;
  - inventory numbers come only through the chamber catalog;
  - Embraco scaling is tied to `EMBRACO-2`.
- **Duplication:**
  - two sensor pickers;
  - two rename flows (64 vs 128 characters);
  - three CSV formats (`;` with Ukrainian headers vs `,` with English snake_case);
  - three period lists;
  - three chart systems;
  - two copies of the controller panels;
  - eight freshness rules;
  - two layout editors and canvases.
- **Extra steps:** cabinet → data is 7 stages. Removable:
  - the passport detour when no chamber is set;
  - raw default names;
  - controller and meter series appearing only on separate tabs.
- **Performance:**
  - catalog polling every 10 s against a 30 s cache (2 of 3 polls are no-ops);
  - a 1 s clock re-renders the whole grid;
  - duplicate 10 s refreshes while the picker is open.

### Energy (`/energy`)

- **Technical names:**
  - raw node ids in the selector;
  - `nodeId · busId` and «Live»;
  - «REST, WebSocket і PostgreSQL history»;
  - the fallback `SDM120M · ${busId} · Unit ${unitId}`.
- The linked cabinet is not shown (P1/P2, #1927).

### Alerts (`/alerts`)

- **P1:**
  - after the 5 s poll moves the selection, the typed reason and the button act on another alert (`alerts-workspace.tsx:145-148,489-531`);
  - there is no sidebar or topbar.
- **P2:**
  - old history shows under a new alert;
  - the heading is `equipment_id · channel_id` plus the raw metric;
  - developer texts («Sprint 13 · Production Alerts», «Actor визначає backend із verified JWT»);
  - severity and state maps are duplicated in four places with different wording;
  - KPIs count only the loaded page.

### Test sessions and reports

- **P1:**
  - the list hard-codes `nodeId: "edge-01"`;
  - the workspace shows fixed channels `106-03/106-04`/`LE01MP-200..203` instead of the session's bindings;
  - a note is lost on a failed save.
- **P2:**
  - the typed completion reason is lost on error;
  - wrong chart title;
  - raw values and English text in the wizard and audit;
  - a report retry creates a duplicate version (new idempotency key per click);
  - copied security gates and shells.
- **P3:** an 8-step wizard with a one-field step.

### Equipment, adding an instrument, nodes, settings, users

- **P0 (backend):** an active instrument cannot be suspended or retired with its history kept (#1963).
- **P0/P1:**
  - node revoke (irreversible), credential rotation and suspend run without confirmation, with an English default reason;
  - «Скасувати чернетку» has no confirmation;
  - no unsaved-changes guard in the wizard, the metadata drawer or the users screen.
- **P1:**
  - success ends at «Відкрити прилади» instead of the readings (`instrumentLiveLink` exists);
  - there are six «add device» entry points;
  - English and technical labels across the registry, asset details, discovery inbox, nodes, users and version.
- **Navigation:**
  - «Вузли» (MQTT credentials) and «Схеми обладнання» sit in the main menu;
  - «Поштомати» is a placeholder;
  - a hard-coded «v0.1.0».
- **Authorization:** all page gating is client-side; data and actions are enforced by the API consistently. `/equipment` is readable by URL with `dashboard.read` (server allows it), while the menu hides it.
- **Duplication:**
  - seven near-identical gate components;
  - the page shell is copied on every page instead of `PlatformAccountBoundary`;
  - two credential-provider factories;
  - the permission and role label maps differ between Settings and Users.
- **Performance:**
  - `/equipment` always loads the full registry;
  - the wizard polls adapters every 2 s for its whole lifetime;
  - the discovery scan polls every 1 s;
  - N+1 operational state on Nodes.

### Cameras, lockers

- Cameras: `readCameraInventory()` always returns `[]`, so the page is a placeholder with English «Local camera readiness». P2.
- Lockers: placeholder text. P3.

### App-wide data layer

- **P1:** under local auth every `securedAdapter()` creates a new credential provider, so the route-persistent client opens a new WebSocket per hook and loses request de-duplication and its cache (`route-persistent-client.ts:83-98`, `auth-runtime.ts:21-28`). Measure: WebSocket connections per page in DevTools (expected 1).
- **P2:** session workspace polls 7 endpoints every 5 s without an in-flight guard; about 25 pollers ignore tab visibility; the security session is fetched twice on several pages.
- **P3:**
  - Supabase is always bundled;
  - dead modules (`history-series.ts`, `sensor-telemetry-selection.ts`, `sensor-placement-management.ts`);
  - all `package.json` dependencies are used.

## Progress 2026-12-04

Every PR below merged at exact-head GREEN with all review threads resolved. CI ran unit, component, e2e (authenticated dashboard, Live, alerts, sessions, refrigeration layout, performance) and static checks.

### WP B — correctness

- #2093: the alerts page
  - keys the typed reason and the transition history by the alert, so a poll that moves the selection no longer acts on another alert;
  - gets the shared page shell.
- #2095: sessions
  - are no longer filtered to `edge-01`;
  - keep a session note until it is saved;
  - make note saves idempotent per text.
- #2098: freshness
  - an old Overview value reads «Застаріло · N хв тому»;
  - sensor and communication errors show «—» in Live;
  - controller «на зв’язку» expires.
- #2101: node suspend, rotate and revoke, discarding a draft, and unlinking a meter ask for confirmation.
- #2104: quick add opens the readings.

### WP C — one naming system (`src/features/charts/operator-names.ts`)

Every page now shows the user's cabinet name, then the commissioned name, then a short automatic name («Датчик 3», «Напруга 1», «Електролічильник 1», «XJP60D · адреса 7»). A qualifier is added only when names would collide, in this order: device, metric, channel, node. Technical IDs are only in tooltips and detail lines, and stored labels and identities never change.

- #2099: Live, Overview and charts.
- #2107: saved dashboards (legend, cards, table, statistics, editor) and the alerts page and alarms.
- #2108: cabinets, schemes, comparison, CSV and energy meters. The metric is never guessed when it is unknown.
- #2109: the session workspace. It shows the session's own channels and meters, keeps them after the session finishes, and puts the attribution quality in words.

### WP E — duplication

- #2106: one wording for alert states and severities (`src/lib/alerts/labels.ts`; «resolved» had three names), one measurement-quality label, one list of history periods.
- #2108: cabinet metric and unit labels reuse the shared map.

### WP F — performance

- #2103: one credential provider under local auth, so one WebSocket per page.
- #2105: one polling rule (`src/lib/visible-polling.ts`).
  - No overlapping polls and no polling in a hidden tab; an overdue poll runs when the tab is visible again.
  - In a hidden tab, Overview drops from about 36 requests per minute to 0, and the session workspace from about 84 to 0.
  - Overview applies WebSocket samples in 250 ms batches instead of one render per sample.

### Also fixed

A sensor added a moment ago is no longer offered for removal as «Без даних понад добу».

### Still open

- WP D:
  - the cabinet flow (passport detour);
  - the controller and meter series on separate tabs;
  - the climate-chamber coupling.
- WP E:
  - the gate and shell components;
  - the CSV conventions;
  - the role and permission maps;
  - the remaining Live and dashboard state words.
- WP F: N+1 on Nodes.
- WP G: browser acceptance on a PC and a phone after the release.
- Backend #2096: waits for the Product Owner's decision on the vulnerability exceptions.

## Verification

Each work package records its CI run and acceptance here. The consolidated release follows the merges above.
