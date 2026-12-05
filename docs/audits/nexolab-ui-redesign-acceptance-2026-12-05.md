# NEXOLAB UI redesign: acceptance A1–A11, evidence and gaps (2026-12-05)

Issue #2137, parent #1950. Source: the UI/UX redesign brief, section 8.

## What this document is

For each acceptance scenario it lists the automated tests that give evidence, the parts of the scenario no test asserts, and what remains unverified outside CI.

- **Bench** means the CI acceptance stacks with test data. It is not the Raspberry Pi and not the laboratory.
- **No scenario is verified on the Raspberry Pi, with the WAN blocked, or by a laboratory technician.** Those checks need the release on the site and the owner; they are listed at the end.
- A test is cited only when its assertions were read. Titles are quoted from the test files at `main` `26b32486`.

## Summary

| Scenario                                         | Bench evidence | Largest part without a test                                   |
| ------------------------------------------------ | -------------- | ------------------------------------------------------------- |
| A1 Overview: deviation and stale channel         | partly         | deviation and stale channel together; first window on a phone |
| A2 Overview → 24-hour history                    | yes            | opening from the «Потребує уваги» card (target only)          |
| A3 «Графіки» with 8 series                       | partly         | zero and negative readings in e2e; focus on a new reading     |
| A4 Rename a bound channel                        | partly         | both sides of the rename moment on the chart and in the file  |
| A5 Viewer and engineer rights                    | yes            | a user change inside one organization                         |
| A6 No WAN, API loss, sensor error, partial reply | partly         | no WAN; partial telemetry reply; Overview without the API     |
| A7 Phone and keyboard walk of A2                 | yes            | after closing a selector; a real phone                        |
| A8 Energy export                                 | partly         | confidence for an incomplete period                           |
| A9 Standalone instrument, failed save, retry     | partly         | a browser e2e of the quick form on an isolated bench          |
| A10 Sensor on the scheme                         | partly         | placement by touch; leaving with unsaved work in e2e          |
| A11 Acknowledgement during a reordering refresh  | yes            | —                                                             |

## Scenarios

### A1. Overview: one cabinet with a deviation and one stale channel

Evidence:

- `e2e/refrigeration-layout.production.e2e.ts`, «pilot: create a cabinet by name, add and rename sensors, see readings, charts and export (#1967)»: a sensor error row shows «—», «Помилка датчика» and the last valid reading; the «Потребує уваги» card names the cabinet and the reason; the first window is measured at 1366 × 768 and 390 × 844 (282 px of the plot on the PC); no «Норма» is shown.
- `src/features/dashboard/overview-sensor-rows.test.ts`, «puts the cabinet with a deviation first and never shows a failed poll as a number» and «names freshness and the alarm separately, and both when both apply».
- `src/components/dashboard/overview-sensor-list.test.tsx`, «names each deviation with its cabinet, reason and last valid reading, and links to the history».

Not covered:

- a deviation and a stale channel on the screen at the same time in e2e («Застаріло» is checked in unit tests only);
- that the problem cabinet, its reason and freshness are inside the first window (the window is measured, not asserted), and anything for the phone.

### A2. From the Overview to the 24-hour history of the flagged sensor

Evidence:

- the pilot e2e: one click on the row opens the cabinet's «Графіки» with «24 години» pressed and exactly this series in the legend; «Назад до Огляду» returns to `/`. Runs on a PC and a phone.
- `src/features/dashboard/overview-sensor-rows.test.ts`, «groups sensors by cabinet, keeps zero and negative readings and links to the 24-hour history».

Not covered: opening the history through the «Потребує уваги» card (only its target is checked); the Overview's search and scroll after «Назад».

### A3. «Графіки» with 8 series, a zero, a negative reading and a gap

Evidence:

- `e2e/live-chart-system.production.e2e.ts`, «Live Data uses the canonical synchronized Chart System without acquisition side effects»: 8 series, operator names with the technical ID in the tooltip, «Одиниці °C, В.», one continuity break, hide, show and «Лише», «Скинути масштаб», keyboard Home on the plot.
- `src/features/charts/continuity.test.ts`, «breaks at invalid quality and never turns it into zero».
- `src/features/charts/echarts-adapter.test.ts`, «initializes one persistent instance and maps gaps to independent line series».
- `src/components/charts/chart-renderer-host.test.tsx`, «supports deterministic keyboard inspection over real visible chart points».
- `src/components/charts/chart-shell.test.tsx`, «appears only while a series is hidden and restores every series through one callback».

Not covered: zero and negative readings in the chart e2e (the fixture is positive); arrow-key cursor steps and keyboard zoom; «a new reading does not move focus»; the gap in the rendered picture (it is asserted in the segment model and the adapter).

### A4. Rename a bound channel that has earlier history

Evidence:

- the pilot e2e: the new name in the cabinet panel, «Історія вимірювань збережена.», the same `channel_id`, history still returned by the API, the new name in the CSV rows, and — added by this Work Package — the new name in the chart legend of the cabinet.
- `src/features/charts/operator-names.test.ts`, «prefers the user's name, then the commissioned name» and «tells equal names apart with the device, then the channel».

Not covered: measurements from before the rename on the chart and in the file (history is counted through the API; the CSV check reads rows after the rename); two objects with one name told apart in the browser.

### A5. A duty operator reads; an engineer has a separately granted edit right

Evidence:

- `e2e/authenticated-dashboard.production.e2e.ts`, «grouped navigation shows destinations allowed for the viewer» and «navigation follows a restricted selected membership on mobile and desktop».
- `e2e/security-rbac.production.e2e.ts`, «enforces authenticated organization roles and immutable audit attribution»: hidden edit action and HTTP 403 for the viewer, publish by the engineer.
- `e2e/local-auth.production.e2e.ts`, «administrator provisions every product role with bounded server-side access» and «changing a denied account uses the newly verified session after login».
- `src/components/live/live-data-workspace.test.tsx`, «resets the hook scope when organization changes».

Not covered: selection and cache after a user change inside the same organization (the live selection is stored per organization); one edit permission granted outside a role and used through the screen.

### A6. No WAN, loss of LAN/API, sensor error, partial reply

Evidence:

- `e2e/live-terminal-offline-retry.production.e2e.ts`, «Live Data Retry restarts one terminal shared WebSocket transport»: «Немає зв’язку з потоком даних», retry, new value after recovery.
- `e2e/live-chart-system.production.e2e.ts`, «Live preserves explicit comparison during inventory outage and reload».
- the pilot e2e: the sensor error on the Overview.
- `e2e/equipment-registry.production.e2e.ts`: an injected HTTP 503 shows «Частина реєстру обладнання недоступна» (a partial reply of the registry).

Not covered: **operation with the WAN blocked** (CI cannot prove it; it is a site check); a partial telemetry reply; the Overview when the API is lost; an endless spinner or a false zero during an outage; recovery after a sensor error.

### A7. The A2 path on a phone, and by keyboard on a PC

Evidence:

- the pilot e2e: the path by touch-size viewport 390 × 844 and no horizontal page scroll on the Overview and on the cabinet's «Графіки» (360 and 1440 px).
- `e2e/authenticated-dashboard.production.e2e.ts`, «Overview visibility dialog contains keyboard focus and restores its opener» (320, 390 and 1280 px).

- the pilot e2e, step «8b. Acceptance A7» (#2142): on a PC the path is walked by keyboard only — Enter on the focused sensor link, a period chosen with Enter and restored with Space, Enter on «Назад до Огляду»; at 320 and 360 px the path is walked by pointer, neither screen scrolls sideways, and the sensor row and the chosen period are whole controls on the screen.

Not covered: the path by keyboard after closing a selector; a real phone and a screen reader.

### A8. Two meters, different quantities, an interval, the available export

Evidence:

- `e2e/energy.production.e2e.ts`, «energy export preserves original PostgreSQL observations, XLSX aggregation and acquisition on mobile»: two meters and three quantities, a custom Europe/Kyiv period, exact values in the CSV, an empty cell for a sensor error, the offset in the time column, XLSX aggregation columns.
- `src/features/energy/energy-export-time.test.ts`, «formats Kyiv independently of browser timezone with visible offset».
- on the page (#2122, #2124, #2127): meter, quantity and unit in the rows, the legend and the read-out.

Not covered: the confidence level for an incomplete period; that the export interval equals the interval on the screen (the test types its own period). The export dialog's units are handled in #2135.

### A9. A standalone instrument without a cabinet; a failed save and a retry

Evidence:

- `src/components/equipment/quick-device-setup.test.tsx`, «adds a named standalone instrument without creating a refrigeration passport», «keeps a failed read honest and reuses the saved records on retry», «#1923 lets the operator correct the address after a failed check and updates the same record».

- the same file, «acceptance A9: a failed save keeps the input, the retry cannot create a second record, readings open» (#2140): the reason is shown, the name and the address stay editable, the retry uses the same idempotency key, «Показати показники» leads to «Графіки» of the instrument.

Not covered: a browser e2e of the quick form on an isolated bench; exactly one record checked on the server; «waiting for the first measurement» after success.

### A10. A sensor on the scheme by touch or keyboard; leaving, saving after an error, reopening

Evidence:

- `e2e/refrigeration-layout.production.e2e.ts`, «stages multiple chamber sensors and persists them in one atomic transaction» (keyboard move, save, version conflict, reload) and «places five sensors through the bounded quick-placement interaction budget» (pointer placement).
- `src/components/refrigeration/refrigeration-layout-editor.test.tsx`, «supports keyboard movement, undo, redo and cancel» and «preserves local changes when a stale draft save returns a version conflict».
- `src/features/navigation/unsaved-changes.test.tsx`, «asks while an editor is dirty and forgets it after save or unmount».

- `src/components/refrigeration/refrigeration-layout-editor.test.tsx`, «#2145 names a failed connection, keeps the moved sensor and saves it on the next attempt» (#2146): the failure is named as a connection failure, the editor stays in edit mode with the moved position, the next save succeeds and the stored draft has exactly that position.

Not covered: placement by touch in a browser test; leaving with unsaved work in e2e.

### A11. A reason typed while a refresh reorders the rows

Evidence:

- `src/components/alerts/alerts-workspace.test.tsx`, «keeps the choice and the typed reason with the alert and acknowledges that alert» (added by this Work Package): a poll puts a new alert on top and moves the chosen one; the choice, its history and the typed reason stay; the acknowledgement goes to the chosen alert and its new state is shown on its row only.
- the same file, «drops the typed reason and the old history when a poll moves the selection».
- `e2e/alerts.production.e2e.ts`, «production alerts enforce deterministic lifecycle on Next.js, FastAPI, PostgreSQL and MQTT»: acknowledgement through the page; the stored transition carries the actor and — added by this Work Package — the typed reason.

Not covered: nothing known.

## Gaps in the order they should be closed

1. **A6, no WAN.** Site check on the Raspberry Pi with the WAN blocked; together with the Overview without the API and a partial telemetry reply as tests.
2. **A10.** Placement by touch in a browser test; leaving with unsaved work in e2e.
3. **A4.** Measurements from both sides of the rename on the chart and in the file.
4. **A9.** A browser e2e of adding a standalone instrument to its readings on an isolated bench.
5. **A1, A3.** A stale channel together with a deviation in e2e; zero and negative readings in the chart e2e; focus when a new reading arrives.
6. **A8.** The confidence level of an incomplete export period.
7. **A5.** A user change inside one organization.

## Closed since the first version of this document

- **A11** (#2138): a refresh that reorders the rows; the reason stored on the transition.
- **A4, legend** (#2138): the new name in the chart legend after a rename.
- **A9, failed save** (#2140): the quick form keeps the input and cannot create a second record.
- **A7** (#2142): the path by keyboard and at 320 and 360 px. No product defect was found.
- **A10, failed save** (#2146): the scheme editor named a connection failure as a failed validation; it now names the reason, keeps the work and the save can be repeated.
- Found on the way: the stream status on «Графіки» said «live» and «Telemetry Service» (#2144).

## Not verified outside CI

- The redesign on the Raspberry Pi: it is not deployed. `:443` runs `3ac0322f` and the LAN runs `c3420ffc`.
- Offline operation with the WAN blocked.
- A walk-through by a laboratory technician, including the 5-second target of A1.
- Real meters, real alerts, and the eight-sensor first window (the bench has two sensor rows).
- Performance on the Raspberry Pi after the layout changes.
