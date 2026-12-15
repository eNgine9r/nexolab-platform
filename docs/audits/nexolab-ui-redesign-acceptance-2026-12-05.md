# NEXOLAB UI redesign: acceptance A1–A11, evidence and gaps (2026-12-05)

Issue #2137, parent #1950. Source: the UI/UX redesign brief, section 8. Updated on 2026-12-05 after the second round of gap closing and on 2026-12-09 after the third, the fourth and the fifth (see «Closed since the first version of this document»). The summary carries the status per scenario since 2026-12-10.

## What this document is

For each acceptance scenario it lists the automated tests that give evidence, the parts of the scenario no test asserts, and what remains unverified outside CI.

- **Bench** means the CI acceptance stacks with test data. It is not the Raspberry Pi and not the laboratory.
- The Product Owner reported the first three LAN checks on the laboratory PC. See «Site evidence reported on 2026-12-10» for their scope and the remaining checks.
- A test is cited only when its assertions were read. Titles are quoted from the test files at `main` `26b32486` (first version) and `3840f728` (second round).

## Summary

Status on 2026-12-11, after the release of `ce27c7ff` on the LAN and `:443` (before it `13496544`, from the evening of 2026-12-10). «Bench» is CI on the acceptance stacks (it ran GREEN on `ce27c7ff`). «Site» is a check by a person on the installation; a cell says PASS only when a person reported it, with the release it was made on.

| Scenario                                         | Bench                         | Site                                                                | Still open on site                                                       |
| ------------------------------------------------ | ----------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| A1 Overview: deviation and stale channel         | PASS                          | PASS, overall confirmation — owner, laboratory PC, `8a162f49`       | the 5-second time, the number of sensor rows; a look after `13496544`    |
| A2 Overview → 24-hour history                    | PASS                          | PASS — owner, laboratory PC, `8a162f49`                             | a stale reading and a gap on the real chart; a look after `13496544`     |
| A3 «Графіки» with 8 series                       | PASS                          | not verified                                                        | sheet section 11: eight real series over the power-off gap of 2026-12-10 |
| A4 Rename a bound channel                        | PASS                          | not verified                                                        | sheet section 12: a rename on the installation, on the owner's decision  |
| A5 Viewer and engineer rights                    | PASS                          | not verified                                                        | sheet section 5                                                          |
| A6 No WAN, API loss, sensor error, partial reply | partly                        | not verified                                                        | sheet section 8, with the WAN disconnected — needs the owner's agreement |
| A7 Phone and keyboard walk of A2                 | PASS                          | phone: PASS — owner, real phone on the laboratory Wi-Fi, `8a162f49` | the keyboard half of sheet section 4                                     |
| A8 Energy export                                 | PASS                          | not verified                                                        | sheet section 7, with real meters                                        |
| A9 Standalone instrument, failed save, retry     | PASS (simulated Device Agent) | not verified                                                        | a real instrument: #1699, after DR #1428                                 |
| A10 Sensor on the scheme                         | PASS                          | not verified                                                        | sheet section 6: touch on a real phone, two operators on one scheme      |
| A11 Acknowledgement during a reordering refresh  | PASS                          | not verified                                                        | sheet section 7, with a real alert                                       |

- **Bench, A6 «partly»:** API loss, a sensor error and a partial reply are under test; «no WAN» cannot be shown on a bench. The static reading of the released bundle and runtime (no external host, same-origin contract) is in the A6 section below; it is not a substitute for the check with the WAN disconnected.
- **Site evidence is on `8a162f49`.** The release of `13496544` rebuilt the Overview from modules with the same default arrangement. The owner's confirmations of A1, A2 and the phone half of A7 were made before it; the first item of sheet section 10 repeats the first-window look on the new release.
- **Not a criterion of A1–A11:** the personal Overview (#2224) has its own nine checks in sheet section 10; none is reported yet.
- **Release `ce27c7ff` (2026-12-11):** two fixes of the keyboard focus on the Overview (#2252, #2255) that belong to the keyboard half of A7, and the fixes #2247 (Energy startup) and #2249 («Графіки» search). Sheet section 13 lists the site checks for them; none is reported yet. No site evidence is reported on `13496544` or `ce27c7ff`.
- The site sheet: `docs/operations/redesign-site-checks-2026-12.md`.
- **Bench on the release candidate `f896f8b2` (2026-12-13).** The browser stacks were dispatched on `main` `b0aa2f30`, whose code equals `f896f8b2` (only documentation and state differ). All runs were GREEN:

  | Stack                                                                     | Run         | Result        |
  | ------------------------------------------------------------------------- | ----------- | ------------- |
  | Authenticated Dashboard (A1–A4, A7, A8, A9 with a simulated Device Agent) | 49159733557 | 50 passed     |
  | Refrigeration Browser (A10)                                               | 49159744820 | 12 passed     |
  | Offline Auth (A6, the disconnected runtime)                               | 49159742134 | 10 + 1 passed |
  | Alerts Browser (A11)                                                      | 49159736653 | 1 passed      |
  | Security Browser (A5)                                                     | 49159739326 | 1 passed      |

  The candidate is the AI Lite activation package (`docs/operations/ai-lite-activation-package.md`); it also carries the redesign of `main` since `42cb3a3a`.

- **Release `f896f8b2` on the installation (2026-12-14).** Since 06:38 UTC the LAN and `:443` report `f896f8b2` / `DAzOp9KloHNSRkmgqe5Ox` (Operator Broker 1.20.1, receipts 1165 and 1166).
  - Post-release reads without a signed-in person pass: identity, pages, the sign-in gate, the WebSocket and live telemetry.
  - These reads are not a scenario check; no site scenario is reported on this release yet.

## Scenarios

### A1. Overview: one cabinet with a deviation and one stale channel

Evidence:

- `e2e/refrigeration-layout.production.e2e.ts`, «pilot: create a cabinet by name, add and rename sensors, see readings, charts and export (#1967)»: a sensor error row shows «—», «Помилка датчика» and the last valid reading; the «Потребує уваги» card names the cabinet and the reason; the first window is measured at 1366 × 768 and 390 × 844 (282 px of the plot on the PC); no «Норма» is shown.
- `src/features/dashboard/overview-sensor-rows.test.ts`, «puts the cabinet with a deviation first and never shows a failed poll as a number» and «names freshness and the alarm separately, and both when both apply».
- `src/components/dashboard/overview-sensor-list.test.tsx`, «names each deviation with its cabinet, reason and last valid reading, and links to the history».

- the pilot e2e, step 9 (#2153): the cabinet that needs attention is the first group; the other cabinet's sensor is «Застаріло · N хв тому» and keeps its last reading; the failed row, the stale row and the «Потребує уваги» card end inside the first window at 1366 × 768 without scrolling, and both rows end inside it at 390 × 844.

Not covered: eight sensors in the first window (the bench has two rows); the 5-second reading target (a person is needed).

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

- the pilot e2e (#2163): −2.5 °C and a measured 0 °C are readings in the cabinet's sensor panel («-2.5°C», «0.0°C», never «—»), −2,5 is the minimum of the sensor's «Статистика інтервалу» row, and both rows are numbers in the exported CSV.

- `src/features/charts/keyboard-zoom.test.ts` and `src/components/charts/chart-renderer-host.test.tsx` (#2189): the arrow keys step the cursor to the neighbouring point and stop at the ends; «+», «−» and «0» zoom around the cursor and back to the whole loaded period; a new reading keeps the focus, the renderer and the chosen point.
- `e2e/live-chart-system.production.e2e.ts` (#2189): ArrowRight and ArrowLeft move the read-out to the next point and back; «+» narrows the visible interval and «−» and «0» widen it; after a published measurement the plot is still focused on the same point.

Not covered: the gap and the zero in the rendered picture (canvas pixels are not inspected; the gap is asserted in the segment model and the adapter).

### A4. Rename a bound channel that has earlier history

Evidence:

- the pilot e2e: the new name in the cabinet panel, «Історія вимірювань збережена.», the same `channel_id`, history still returned by the API, the new name in the CSV rows, and — added by this Work Package — the new name in the chart legend of the cabinet.
- `src/features/charts/operator-names.test.ts`, «prefers the user's name, then the commissioned name» and «tells equal names apart with the device, then the channel».

- the pilot e2e (#2151): one measurement is taken after the sensor joins the cabinet and before the rename; after the rename it is the minimum of the renamed sensor's «Статистика інтервалу» row and a CSV row under the new name, and no row of that channel carries the old name.

Not covered: two objects with one name told apart in the browser; the drawn curve itself.

### A5. A duty operator reads; an engineer has a separately granted edit right

Evidence:

- `e2e/authenticated-dashboard.production.e2e.ts`, «grouped navigation shows destinations allowed for the viewer» and «navigation follows a restricted selected membership on mobile and desktop».
- `e2e/security-rbac.production.e2e.ts`, «enforces authenticated organization roles and immutable audit attribution»: hidden edit action and HTTP 403 for the viewer, publish by the engineer.
- `e2e/local-auth.production.e2e.ts`, «administrator provisions every product role with bounded server-side access» and «changing a denied account uses the newly verified session after login».
- `src/components/live/live-data-workspace.test.tsx`, «resets the hook scope when organization changes».

- `src/hooks/use-dashboard-security.test.ts`, «clears credentials, persisted organization and retained read models on logout» and «drops cached authenticated UI immediately when a peer invalidates credentials»: a user change empties the client caches, so the next user reads with their own rights. (The tests existed; this document had not cited them.)

Not covered: one edit permission granted outside a role and used through the screen; the live selection is stored per organization, so the next user of the same organization starts from the previous choice of channels (access to each channel is still decided by the server).

### A6. No WAN, loss of LAN/API, sensor error, partial reply

Evidence:

- `e2e/live-terminal-offline-retry.production.e2e.ts`, «Live Data Retry restarts one terminal shared WebSocket transport»: «Немає зв’язку з потоком даних», retry, new value after recovery.
- `e2e/live-chart-system.production.e2e.ts`, «Live preserves explicit comparison during inventory outage and reload».
- the pilot e2e: the sensor error on the Overview.
- `e2e/equipment-registry.production.e2e.ts`: an injected HTTP 503 shows «Частина реєстру обладнання недоступна» (a partial reply of the registry).

- `e2e/refrigeration-layout.production.e2e.ts`, «acceptance A6: the Overview names a lost connection, keeps the last readings and recovers» (#2161): the stream is closed and every request to the server fails. The status line reads «Немає з’єднання» with its Ukrainian explanation and «Повторити», nothing keeps spinning, the last readings stay and turn «Застаріло» with their age, none becomes a zero, nothing says «Норма», the alerts card names the outage. After the server is back one retry reconnects and a new measurement makes the row current. The same test shows a sensor error clearing with the next valid reading.
- `src/components/dashboard/telemetry-status-bar.test.tsx` and `src/lib/alerts/operator-copy.test.ts` (#2161): the explanation of each state in operator words; the client's own message under «Технічні дані» or in the tooltip.

- `src/features/dashboard/overview-sensor-rows.test.ts`, `src/components/dashboard/overview-sensor-list.test.tsx` and `src/hooks/use-dashboard-telemetry.test.ts` (#2187): a partial reply. A sensor that is placed on a cabinet and missing from the reply keeps its row — «Немає вимірів», «—» instead of a number, counted as «без достовірного виміру», named in «Потребує уваги»; nothing is added before a complete reply has arrived.
- `e2e/refrigeration-layout.production.e2e.ts`, the A6 scenario (#2187): the pilot's sensors answered and the sensor placed by the touch scenario never measured; it is listed without a number and with its reason, and its first measurement turns the row into an ordinary one.

- On the installation after the release (2026-12-10, read by the agent, no credentials): the nine pages of the LAN interface (`/`, `/login`, `/live`, `/equipment`, `/energy`, `/alerts`, `/settings`, `/reports`, `/cameras`) answer 200 and their HTML names no other host in any `src` or `href`; the 36 script and style files they load at once contain no address of another host except XML namespaces, documentation links inside error texts and one `.invalid` placeholder. The LAN artifact's own contract says `same_origin_browser_bundle=no-absolute-host-origin`. This is a reading of files, not the WAN test: lazily loaded parts were not all reached, and nothing was disconnected.
- Repeated on `13496544` the same evening (LAN interface, no credentials): twelve pages name no external host in any script, style, image or frame tag; the 47 script and style files they load contain other hosts only as text — XML namespace names (`www.w3.org`, `schemas.openxmlformats.org`, `purl.org`), documentation links inside library messages (`react.dev`, `github.com`) and the placeholder `nexolab.invalid`. None of them is a resource the page fetches. This is a reading of what is served, not a run with the WAN disconnected.

- Repeated on `ce27c7ff` on 2026-12-11 (LAN interface, no credentials): the same twelve pages answer 200 and name no external host in any script, style, image or frame tag; the 48 script and style files they load contain other hosts only as text — XML namespace names (`www.w3.org`, `schemas.openxmlformats.org`, `purl.org`), documentation links in error messages (`nextjs.org`, `react.dev`, `github.com`) and local parsing bases (`localhost`, `nexolab.invalid`); no stylesheet imports or loads anything from another host. This is a reading of files, not a check with the WAN blocked.

- A partial reply of the history request (2026-12-13), when some series of a chart are missing:
  - `src/lib/telemetry/history-reliability.test.ts`, «aborts the remaining series after the first failure»: one failed series rejects the whole multi-series load and stops the other requests, so a chart is never completed without it.
  - `src/components/live/live-telemetry-explorer.test.tsx`, «partial history reply (acceptance A6)»:
    - while series still load, a chart drawn from some of them says «Завантаження історії… Завантажено каналів: 1 з 3.»;
    - when one series failed, the chart workspace is gone, «Не вдалося завантажити історію» is shown, and «Повторити завантаження історії» retries.

Not covered: **operation with the WAN blocked**. CI cannot prove it; it is a site check (section 8 of `docs/operations/redesign-site-checks-2026-12.md`) after the owner agrees to the disconnection.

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

- `src/features/energy/energy-export-coverage.test.ts` and `src/components/energy/energy-export-dialog.test.tsx` (#2157): the preview names the first and the last measurement of the period, and the start or the end of the period that has no measurements (more than ten minutes), before the file is made; a period that ends in the future is judged up to the moment the data were frozen.
- `e2e/energy.production.e2e.ts` (#2157): the preview of a covered period on the real export service.

- `src/features/energy/energy-export-screen-period.test.ts`, `src/components/energy/energy-export-dialog.test.tsx` and `e2e/energy.production.e2e.ts` (#2182): a new export opens with the period of the chart on the screen — the same rolling period, or the fixed window to the second — and the preview request carries exactly that period; the dialog says «Період як на графіку на екрані.».

Not covered: the file of a rolling period is not compared with the chart point by point (the exact values of a file are checked for a typed period); gaps inside the period are marked in the file, not in the preview.

### A9. A standalone instrument without a cabinet; a failed save and a retry

Evidence:

- `src/components/equipment/quick-device-setup.test.tsx`, «adds a named standalone instrument without creating a refrigeration passport», «keeps a failed read honest and reuses the saved records on retry», «#1923 lets the operator correct the address after a failed check and updates the same record».

- the same file, «acceptance A9: a failed save keeps the input, the retry cannot create a second record, readings open» (#2140): the reason is shown, the name and the address stay editable, the retry uses the same idempotency key, «Показати показники» leads to «Графіки» of the instrument.

- `src/components/equipment/commissioning-wizard-screen.test.tsx`, `src/components/equipment/quick-device-setup.test.tsx` and a step of `e2e/equipment-registry.production.e2e.ts` (#2180): unsaved operator input in the form and in the advanced wizard is not dropped silently; an adapter poll that changed the draft raises no question.

- `e2e/equipment-instrument-add.production.e2e.ts`, «acceptance A9: a standalone instrument is added after a failed save and a corrected address» (#2184, #2198): the real page, API and database of the dashboard acceptance stack. A cut save leaves the input and 0 records; the retry stores 1 record and the wrong address does not answer; the address is corrected in the same record; the server then holds exactly 1 record, `active`; «Показати показники» opens the readings of that instrument with a current reading. The same form fits 375 px. **The Device Agent, the adapter and the instrument are simulated by the test** and marked as partial evidence.
- `src/components/equipment/quick-device-setup.test.tsx`, `src/features/equipment/commissioning-operator-copy.test.ts` and `src/components/equipment/rs485-address-search.test.tsx` (#2191, #2193, #2196): what is missing under an unavailable button, an address out of range, refusals of the server in the operator's words, the scan announced in steps.

Not covered: a real Device Agent, an RS-485 bus and a real instrument (owner hardware acceptance #1699, after DR #1428); «waiting for the first measurement» as its own state — the simulated instrument measures at once.

### A10. A sensor on the scheme by touch or keyboard; leaving, saving after an error, reopening

Evidence:

- `e2e/refrigeration-layout.production.e2e.ts`, «stages multiple chamber sensors and persists them in one atomic transaction» (keyboard move, save, version conflict, reload) and «places five sensors through the bounded quick-placement interaction budget» (pointer placement).
- `src/components/refrigeration/refrigeration-layout-editor.test.tsx`, «supports keyboard movement, undo, redo and cancel» and «preserves local changes when a stale draft save returns a version conflict».
- `src/features/navigation/unsaved-changes.test.tsx`, «asks while an editor is dirty and forgets it after save or unmount».

- `src/components/refrigeration/refrigeration-layout-editor.test.tsx`, «#2145 names a failed connection, keeps the moved sensor and saves it on the next attempt» (#2146): the failure is named as a connection failure, the editor stays in edit mode with the moved position, the next save succeeds and the stored draft has exactly that position.

- `e2e/refrigeration-layout.production.e2e.ts`, «places and moves a sensor by touch, keeps unsaved work when leaving is refused, saves and reopens» (#2149): a 360 × 800 touch context in which every pointer action is a touch. A sensor is chosen, the photo is tapped, the marker is dragged with a finger; leaving is refused through a cabinet tab, the navigation menu and the top bar; the scheme is saved and, after a reload, the stored position equals the dragged one.
- `src/components/dashboard/topbar.test.tsx` (#2149): the alerts bell, «Нова сесія», sign-out and the organization switch ask about unsaved work and stay when refused.
- `e2e/refrigeration-layout.production.e2e.ts`, «scheme conflict: the second operator views the saved version, keeps the own work, then takes it» (#2177): two browser contexts work as two operators on one scheme. After the refused save the panel shows the saved version on the photo, read-only, with the differences («у вас підпис …», «у вас інше місце на фото», «є лише в актуальній версії»); the same button returns to the own name and place; taking the saved version asks first and writes nothing; the next save succeeds at the first try. The first read is failed on purpose and repeated. The panel fits 360 px.
- `src/components/refrigeration/camera-scoped-layout-editor-implementation.test.tsx` and `src/features/refrigeration/refrigeration-structural-cache.test.ts` (#2177): the look reads the server's current state past the client caches; a late answer for another cabinet is not shown.

- `src/features/navigation/back-button-guard.test.ts`, `src/features/navigation/unsaved-changes.test.tsx` (#2209): the browser's Back button with unsaved work asks the same question; a refusal keeps the page, an agreement goes back, after a save Back is passed on without a question; Forward, followed links, a page replaced by the application, a reload and a Back with nowhere to go.
- `e2e/refrigeration-layout.production.e2e.ts`, the touch scenario at 360 px, and `e2e/equipment-registry.production.e2e.ts` (#2209), on the production build: after Back and a refusal the address, the «Схема» tab, the moved sensor and «Незбережені зміни» are unchanged; in the connection wizard a refusal keeps the typed input and an agreement lands on the previous page after exactly one question.

Not covered: after a new record is saved, a link followed and Back pressed twice, the empty new-record form can show once (stated in #2209); touches closer than about half a second apart (the test paces them; two unpaced runs lost the click that followed the drag); a real phone and a real photo.

### A11. A reason typed while a refresh reorders the rows

Evidence:

- `src/components/alerts/alerts-workspace.test.tsx`, «keeps the choice and the typed reason with the alert and acknowledges that alert» (added by this Work Package): a poll puts a new alert on top and moves the chosen one; the choice, its history and the typed reason stay; the acknowledgement goes to the chosen alert and its new state is shown on its row only.
- the same file, «drops the typed reason and the old history when a poll moves the selection».
- `e2e/alerts.production.e2e.ts`, «production alerts enforce deterministic lifecycle on Next.js, FastAPI, PostgreSQL and MQTT»: acknowledgement through the page; the stored transition carries the actor and — added by this Work Package — the typed reason.

Not covered: nothing known.

## Gaps in the order they should be closed

Nothing is left that a CI bench can show for the criteria as written. What remains needs the release on the installation or a person:

1. **A6, no WAN.** Site check on the Raspberry Pi with the WAN blocked. The current release `f896f8b2` is there since 2026-12-14; the disconnection is agreed with the owner separately. Steps: `docs/operations/redesign-site-checks-2026-12.md`, section 8.
2. **Every scenario on the Raspberry Pi and with a laboratory technician**, including the 5-second target of A1 and two operators on one scheme (A10). Steps and what to record: the same sheet, sections 1–7, and sections 11 (A3) and 12 (A4), added on 2026-12-10 so that every scenario has site steps. No result is entered here until a person has performed the check.
3. **A9 with a real instrument.** Owner hardware acceptance (#1699), after DR #1428.

Smaller, not required by the criteria: the rendered picture of a chart (A3); one edit right granted outside a role (A5).

## Closed since the first version of this document

- **A11** (#2138): a refresh that reorders the rows; the reason stored on the transition.
- **A4, legend** (#2138): the new name in the chart legend after a rename.
- **A9, failed save** (#2140): the quick form keeps the input and cannot create a second record.
- **A7** (#2142): the path by keyboard and at 320 and 360 px. No product defect was found.
- **A10, failed save** (#2146): the scheme editor named a connection failure as a failed validation; it now names the reason, keeps the work and the save can be repeated.
- Found on the way: the stream status on «Графіки» said «live» and «Telemetry Service» (#2144).

Second round (2026-12-05):

- **A10** (#2149): touch placement and drag in a browser test; leaving with unsaved work through a tab, the menu and the top bar.
- **A4** (#2151): a measurement taken before the rename stays with the sensor in the statistics and the file.
- **A1** (#2153): a deviation and a stale channel together, inside the first window on the PC and the phone.
- **A8** (#2157): the export preview names the part of the period without measurements.
- **A3** (#2163): a measured zero and a negative reading in the panel, the statistics and the file. No product defect was found.
- **A6** (#2161): the Overview during a lost connection and after recovery; a sensor error that clears.

Third round (2026-12-09):

- **A10, two operators** (#2177, #2178): the second operator sees the saved scheme without losing the draft and can take it or save over it. Found by review and fixed in the same Work Package: the «current version» could have come from a client cache up to five minutes old.
- **A9, unsaved input** (#2180): the instrument form and the advanced wizard ask before unsaved operator input is dropped.

Fourth round (2026-12-09):

- **A8** (#2182): the export starts from the period of the chart on the screen.
- **A9** (#2184, #2198): the browser scenario on a bench with a simulated Device Agent; the form at 375 px.
- **A6, partial reply** (#2187): a placed sensor without a measurement keeps its Overview row. Before, it was absent from the list and from the count.
- **A3** (#2189): keyboard zoom; arrow steps and focus on a new reading under test.
- **A5**: the existing tests of the cache after a user change are now cited.
- From #1923 on the way: what is missing under «Додати прилад» (#2191), refusals of the server in the operator's words (#2193), the address scan announced in steps (#2196), the wizard keeps its step after the first save (#2200), Ukrainian wording without internal names (#2202).
- **Found by an intermittent failure of an existing browser scenario** (#2204): in «Схеми обладнання» a second filter chosen before the page address caught up wiped the first. The scenario was right and is unchanged; the page now keeps both.

Fifth round (2026-12-09):

- **A10, the browser's Back button** (#2209): unsaved work in the scheme editor and the connection wizard is protected also against Back and the «back» gesture; before, only links, tabs, closing and reloading asked.
- **«Графіки»** (#2207): the tabs «Live Data» and «Saved Dashboards» and the messages around them are in Ukrainian, with the names the page already used in its text.
- **From #1923** (#2211): one known address can be checked alone instead of a search of all 247.

Product defects found by these tests and fixed in the same Work Packages:

- On a phone, after a sensor was chosen the page said «натисніть потрібну точку на фото» while the photo was entirely below the screen (0 px reachable); it now scrolls into reach (638 px on the bench) (#2149).
- On a phone the scheme tools cut the cabinet's name to five letters; they take their own line (#2149).
- The top bar left the scheme editor without asking about unsaved work (#2149).
- During a lost connection the Overview status line, the alerts card, «Енергомоніторинг» and the Overview history showed the client's own English message («Telemetry WebSocket reconnect limit reached», «Alerts API request failed.»); each now explains the state in operator words (#2161).
- The summary above the sensor list used wrong word forms («2 датчиків», «1 застарілих»); it reads «Датчиків: 2 · застарілих: 1» (#2153).
- The energy export preview did not say which part of the period the measurements cover (#2157).

Also in this round: on a phone the chart periods are one row and the cabinet's plot in the first window grew from 96 px to 229 px on the bench (#2160); the pilot test no longer depends on the calendar date (#2156) and has its own time limit.

## Site evidence reported on 2026-12-10

Serhii, the Product Owner, reported that the first three checks worked on the laboratory PC on the LAN release `8a162f49`. The report covers live readings after sign-in (§1), the Overview's first-screen triage (§2, A1), and opening the selected sensor's 24-hour history from the Overview (§3, A2).

The report was an overall confirmation. It did not include a measured A1 response time, the number of sensors visible before scrolling, or separate observations for stale readings or gaps in the chart. Those details remain unverified on site.

Later the same day the Product Owner confirmed §4 (A7) on a real phone connected to the laboratory Wi-Fi: opening a sensor from «Огляд» showed that sensor's 24-hour chart, and the screen fit without horizontal scrolling (recorded in pull request #2223). The keyboard half of §4 is not reported.

All of this evidence is on the release `8a162f49`. Nothing is reported yet on `13496544`.

## Not verified outside CI

- The redesign is on the Raspberry Pi since 2026-12-10. Since 2026-12-11, 06:55 UTC the LAN and `:443` both report `ce27c7ff` (builds `WbQZ3lI3gD-0bA_qrpmvw` and `3NNd0NPEC4wprBm_V4JN7`); before, `13496544` from the evening of 2026-12-10, and `8a162f49` before that. Pages answer, the sign-in gate answers, telemetry keeps storing readings, and the served bundles contain the released code. Receipts and reads: `docs/operations/redesign-release-candidate.md`, the two «executed» sections. These are reads without a signed-in person; they are not a scenario check.
- Since 2026-12-14, 06:38 UTC the LAN and `:443` report `f896f8b2` / `DAzOp9KloHNSRkmgqe5Ox`. The post-release reads (identity, pages, sign-in gate, WebSocket 101, live telemetry) are in `.project/CURRENT_STATE.md` and #2288. They too are reads without a signed-in person.
- Later the same day three more shared UI releases replaced `f896f8b2` on LAN and `:443`, each through the Operator Broker
  after the owner's approval. Their post-release reads are in `.project/CURRENT_STATE.md` and `.project/LAST_CHECKPOINT.json`:
  - `ad41bb32` / `h3EZdJmhdfh0MZyxPTphp`, monitoring entry (#2444, receipts 1174 and 1175);
  - `c97d16c9` / `AIMkWFI58z2hZ09x2omDA`, operator profile (#2452, receipts 1177 and 1178);
  - `052e4b49` / `tPrfbFJF51dWu7K69_eRA`, compact navigation (#2460, receipts 1186 and 1188), matched on both at
    2026-12-14T13:15:52Z.
- On 2026-12-15 at 05:31:49 UTC, the [door release](../operations/doors-0039/README.md) replaced that UI with
  `f28456d8` / `SG9lEGodrgerwVgLkp0rl` (receipts 1201 and 1202, #2484). The assistant-only package #2475 is retired
  because it removes the door workspace.
- On 2026-12-15 at 09:03:35 UTC, after the owner's approval, the
  [combined release](../operations/contextual-assistant-release-package.md) replaced `f28456d8` on LAN and `:443` with
  `4d811f8e` / `YncOPt5JIelT-87T4OxOA` (receipts 1207 and 1208, #2487). It adds the «AI Асистент» panel and keeps the
  door workspace. The post-release reads are anonymous: identity, pages, sign-in gate, WebSocket 101 and live
  telemetry. No operator criterion changes status from a build or an anonymous page read.
- Two operators on one scheme on the working installation (#2173).
- Offline operation with the WAN blocked.
- A walk-through by a laboratory technician, including the 5-second target of A1.
- Real meters, real alerts, and the eight-sensor first window (the bench has two sensor rows).
- Performance on the Raspberry Pi after the layout changes.
