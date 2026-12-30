## 2026-12-31 — Pilot SSD alerts and capacity (#2534)

The approved pilot exporter now reads the local directory. A separate owner-only Compose environment file preserves the opt-in. Keep it last on future exporter recreations. The [procedure](../docs/operations/disk-space-monitor-1877.md) includes verification and rollback. The exporter used the same local image. All four recovery gauges and ten available disk gauges matched after a timer cycle. The full Prometheus configuration passed. All four disk rules were healthy and both low-space alerts reached the local audit sink. The other twelve containers kept their identities and restart counts. Ingestion advanced without additional rejections or persistence failures.

Free space rose from about 20.12 to 20.48 GiB after the npm cache cleanup. The reserve is 20 GiB and the Backup Lite plan needs 28 GiB. APT and P1 have owner approval but still await administrative execution. Protect the trusted-browser rollback path before the broker operation. Keep P2, P3 and the expired inbox manifest untouched. No backup, data, image or retention change.

## 2026-12-31 — XJP60D response diagnostics (#2536)

A scheduled XJP60D poll now reports value and status counters separately, including rejected wrong-unit responses on the first attempt and on retries. The latest mismatch records the requested unit alongside the received unit, even when a section keeps its ID after a base address change. The strict parser, timing, request count and failure behavior remain in place. See the [diagnostic procedure](../docs/operations/xjp60d-response-diagnostics.md). Seven focused offline cases, 492 Device Agent tests and compilation passed. An isolated combined source check with the pacing and clock changes passed 504 tests. This is software evidence only.

The installed reader recorded one terminal error during the 30-minute comparison. Retained logs also confirm wrong-unit rejections across multiple targets. The new counters are offline only. See [the passive baseline](https://github.com/eNgine9r/nexolab-platform/pull/2527#issuecomment-8238006212).

## 2026-12-17 — SSD audit, pending owner removals and an unplanned restart (#1877)

[The audit record](https://github.com/eNgine9r/nexolab-platform/issues/1877) holds the full detail. Nothing below changed a production service.

- **Cleanup, 2026-12-16.** Free space on `/` went from 23.90 to 26.44 GiB. Only files of the development account were removed: 43 clean, pushed Git worktrees (1.20 GiB), four downloads whose SHA-256 equals an archive kept in the operator inbox (0.87 GiB), and an old CLI version, an installer download, old test folders and the npm cache (0.47 GiB). The owner's home, `/opt`, `/var` and Docker are unchanged. The 30 GiB target is not met.
- **Prepared, not executed.** Four removal manifests wait in the operator inbox for one-time owner approvals: `0d319de3` (four inbox ZIPs with a downloadable CI artifact, 0.87 GiB) and `d89826df`, `b4fde7da`, `5db89a08` (2.13, 2.52 and 1.79 GiB of wrappers and unpacked copies in the `nexolab-platform` Commander workspace). The APT archive cache (0.65 GiB) and the owner's npm cache (0.34 GiB) need the owner's account. All of it together gives about 34.7 GiB free. The owner sheet is `owner-outbox/disk-cleanup-20261216/README.md` in the development account.
- **Growth.** The PostgreSQL cluster grew from 1.946 to 2.307 GB between 2026-12-16 19:48 UTC and 2026-12-17 16:27 UTC, with 19.6 hours of ingestion in between. That is about 0.41 GiB a day from measurement history alone. One interval only. The Operator Broker report still shows a negative trend and no forecast because its window includes the removal of 12 December.
- **Unplanned restart, 2026-12-17.** The last reading before the stop carries 15:16:29 UTC and the first after it 16:18:32 UTC. The 62 minutes between them have no readings. The cause is unknown and this session restarted nothing. The clock started about 66 minutes behind because the RTC has no battery (#1734, item 2e). The Device Agent reports `started_at` 15:12:22 UTC, so its uptime is overstated. From the first scrape the ingestion metrics show current capture times, with zero rejected, dropped or failed records and one duplicate. Whether the first few samples carry the early clock needs a database read, which was not done.
- **After the restart.** The same 13 containers run on the same images. The ext4 error count is 0 and no unit failed. LAN and both private HTTPS entries serve `15aa943d` with the 30-day policy enabled. The public entry redirects to sign-in. The four manifests match their names. Free space is 26.07 GiB.
- **Second restart, 2026-12-18.** Readings stop at 14:37:02 UTC and resume at 14:39:30 UTC, a gap of about two and a half minutes. The clock started about four and a half minutes behind, which again fits a loss of power. The cause is unknown and this session restarted nothing. The same 13 containers run on the same images, the ext4 error count is 0, the policy is enabled and the four manifests are intact. The Device Agent reported one transient `degraded` health answer about its queue depth and then `ok`. The PostgreSQL cluster reached 2.720 GB, the second interval at about 0.41 GiB a day. Free space is 25.64 GiB.
- **Third restart, 2026-12-19.** Readings stop at 02:35:40 UTC and resume at 02:59:20 UTC, a gap of about 24 minutes. The boot record is about 27 minutes behind, and the Device Agent started after the clock was corrected. The cause is unknown and this session restarted nothing. The same 13 containers run on the same images, the ext4 error count is 0, the policy is enabled and the four manifests are intact. The PostgreSQL cluster reached 2.942 GB, still about 0.41 GiB a day. The development tool had updated itself and kept three versions; the oldest unused one was removed (0.36 GiB). Free space is 25.50 GiB.
- **Not verified.** The Backup Lite `--plan` check needs `sudo` and was not run; free space is below the 28 GiB it needs. No signed-in check ran. Hashes of files in the owner's home cannot be read by the development account.

## 2026-12-16 — Optional 30-day browser trust is active (#2505, #2515)

[Site evidence](https://github.com/eNgine9r/nexolab-platform/issues/2505) supersedes the earlier staging notes below. The releases have separate identities. `deployed_product_sha` remains the earlier limited baseline.

- **Stage C, 18:42 UTC.** Operator Broker prepared and switched to `15aa943d` / `6O5yzfBK1d8nQPglhD8AA` (receipts 1227 and 1228). LAN, the internal UI and both private HTTPS entries served this build. Keep `29de6cb2` for rollback and #2507 for evidence only.
- **Stages A and B, GREEN at 18:56 UTC.** The isolated rehearsal used the 13 December archive and went from 0039 to 0047 and back (3.83 s up). The ARM64 Telemetry Service `897c5a62` migrated the site to `20261215_0047` in 6.23 s. The API was ready and readings advanced. PostgreSQL and the collection agent retained their containers without restarts.
- **Stage D, 19:24 UTC.** First activation completed on 2026-12-16 at 19:24:47 UTC. POLICY_ENABLED_30D, exit 0. Opt-in only. The one-use approval was consumed. Do not repeat stages B, C or D. A user can opt in for 30 days on HTTPS. The Google gateway remains unchanged and may still require confirmation after two idle hours.
- **Site checks.** Clean Chromium profiles on both private HTTPS entries showed the 30-day choice enabled and unchecked with the personal-device hint. On HTTP the choice was disabled with an HTTPS explanation. Before activation all three forms omitted the choice. Both private HTTPS entries returned the installed build and the enabled 30-day policy. The public entry returned 200 and redirected protected requests to sign-in. The live configuration matched the one-setting change and the saved rollback checksums matched.
- **Continuity.** Within one minute either side of the API start, each of 30 streams recorded 12 readings. All 360 readings were present with a maximum capture interval of 10.01 s. PostgreSQL and the Device Agent kept the same container IDs and restart counts.

[The one-time procedure](../docs/operations/trusted-browser-release-plan.md) used the rechecked local archive with owner approval. Independent storage remains unverified. No new backup was requested or made. The local recovery image was confirmed. Backup Lite planning remains capacity-blocked with an 8 GiB limit plus 20 GiB reserve. Keep #2505 open for signed-in acceptance. Verify actual Google cookie relay and renewal, same-chart return after overnight idle, a physical phone, device revocation and LAN without WAN. Preserve the enabled policy in future backend releases.

## 2026-12-29 — SSD exporter preflight and recovery protection (#2529)

The disk timer is installed. The legacy single-file exporter omits its metrics. An offline check and rollback steps now cover the directory switch. 31 disk and observability tests passed, including missing or inconsistent optional groups. The site check preserved all four legacy gauges among 34 samples across four files. The installed promtool accepted the four optional rules. Metrics lint flagged existing HELP and unit naming warnings.

## 2026-12-16 — First activation tool for remembered browsers (#2511)

[Stage D](../docs/operations/trusted-browser-release-plan.md#stage-d-operator-procedure-2511) now has a separate plan, execute and rollback path for #2505. It checks the release identities and the independent copy, limits the change to one Telemetry Service setting and verifies the policy response, peers and advancing telemetry. The backend migration tool is unchanged.

Offline fixture tests exercised the switch, rejection and recovery paths. With synthetic input, the installed Docker Compose rendered the intended single change for both an absent and a zero setting without any Docker daemon access. These checks do not confirm a site sign-in. Nothing was activated.

## 2026-12-16 — Telemetry Service image review (#2508)

The five saved reports from run `49659227217` reproduced one policy failure, `CVE-2026-91094` in `dpkg 1.22.22` for `telemetry-service`. Adding only that entry through 2026-12-24 inclusive let all five reports pass. A change in version, package, CVE, image, severity to CRITICAL or a known fix still blocks. No earlier exception was changed. This replay does not change the original run or replace fresh CI.

For [#2505](../docs/operations/trusted-browser-update-package.md), the verified ARM64 image is staged at A2. Its filesystem lacks `/usr/bin/dpkg-source`. The running Telemetry Service and the UI remain unchanged, with the policy off. The release still requires a fresh rehearsal, backup and independent read-back. The new browser flow has no site acceptance yet.

## 2026-12-16 — Remembered browsers merged, update package prepared (#2505)

#2506 is merged into `main` as `897c5a62` with the policy off. **Nothing is installed** and no Operator Broker `prepare` or `execute` was called. [The update package](../docs/operations/trusted-browser-update-package.md) holds both candidates, their checks and the way back.

- **Backend candidate.** `main` `897c5a62`, an arm64 Offline Bundle built for an upgrade from the site's schema `20261116_0039` to `20261215_0047`. The site runs `doors-0039-c919ae0bcb47` (the backend of `75ceb465` plus three door-programme session files). Those three files are byte-identical in `main`, so the door programme API is kept.
- **Frontend candidate.** `15aa943d`, the installed `29de6cb2` merged with `main`, build `6O5yzfBK1d8nQPglhD8AA`. Its ZIP is verified and staged in the operator inbox. Evidence pull request #2507 is not for merge.
- **Added since the first review round.** The open chart is restored after Google sign-in. A gateway that redirects to its own sign-in is told apart from a lost connection. An open live stream is not ended by the idle window alone and is recovered once after the server ends its session. A session with an open stream stays in «Мої пристрої». The browser acceptance runs the real interface on one HTTPS address in Chromium and WebKit with desktop and phone profiles.
- **Open before any installation.** The migration rehearsal on a restored copy for this candidate, the off-device copy, free space (25.6 GiB on `/`), and the new vulnerability finding #2508 that keeps «Container Supply Chain» red on `main`.
- **Not proven.** A sign-in after a night on the site, real Google sign-in, installed browsers and a physical phone.

## 2026-12-15 — Remembered browsers prepared, not installed (#2505)

An operator reported signing in again after idle time. **The cause on the site is unconfirmed.** The only site evidence readable without credentials is a 10-minute log window that shows a healthy session. The code of `main` gives three causes, and each is reproduced in a test:

- both tokens live only in the tab, so a closed browser has nothing to continue with;
- the server session ends after 8 idle hours;
- by the repository policy the Google gate cookie ends after 2 idle hours.

The change adds an opt-in remembered browser ([ADR 0015](../docs/adr/0015-remembered-browsers-for-local-sign-in.md), Proposed). A random rotating secret is kept in an `HttpOnly` host-only cookie and its hash in PostgreSQL, bound to the account, the HTTPS entry address and the way the operator signed in. The limit is absolute from the explicit sign-in and is 30 days at most. The policy is off (`AUTH_LOCAL_TRUSTED_DEVICE_SECONDS=0`) until the owner sets it.

- **Service.** Migration `20261215_0047` is additive and reversible. One atomic exchange rotates the secret and opens a short session. Sign-out, the device list, password reset, disabling an account and operator commands end trust on the server. An open WebSocket now re-checks its session, rights and Google binding every 15 seconds and ends on revocation, a disabled account or lost rights. The idle window alone does not end a stream that stayed open, as before. After such an end the page asks for the session once, resumes one stream, and otherwise checks access.
- **Frontend.** The choice on the sign-in form and once after Google sign-in, restore on a cold start and after the short session ends, «Немає зв’язку» with an automatic retry, and «Мої пристрої» next to sign-out.
- **Gateways.** The Google gateway relays only the device cookie, only on its routes, and signs a device assertion. The LAN gateway needs no change. Plain HTTP keeps the ordinary session and says why.
- **Same graph after sign-in.** The Google handoff now carries the page and its chart parameters, and the candidate gateway keeps the target of a signed-out navigation through the Google round trip. Only a path inside the site is accepted.
- **Gate session ended while a graph is open.** The gateway on the site answers such a request with a redirect, which a page used to show as a lost connection. The page now recognises it, loads the same address once and otherwise shows «Сеанс входу завершився» with «Продовжити».
- **Gate window for remembered browsers.** Prepared, not active. The candidate gateway keeps the two-hour idle rule itself and lets only a remembered browser's restore pass without recent use. The policy checker accepts a longer proxy session only with an explicit, bounded approval. The shipped example stays at 2 hours.
- **Checks.** The service tests passed locally on SQLite, including a restart of the service between sign-in and restore. The gateway, relay, activity-marker and policy-checker tests passed locally. The PostgreSQL race and migration, the component tests and the browser acceptance run only in CI: see the pull request for the exact head. The browser acceptance opens the real interface on one HTTPS address in Chromium and WebKit with desktop and phone profiles: sign in once, close the browser, reopen the same graph link.

**Nothing is installed.** The Raspberry Pi, its backend, database, gateways and hardware are unchanged. [Security record](../docs/security/trusted-browser-sessions.md) and [check and rollback plan](../docs/operations/trusted-browser-release-plan.md).

Site facts read on 2026-12-15 without credentials. The backend runs `75ceb465` at schema `20261116_0039`, so a backend release with this change runs migrations `0040`–`0047` and follows the gates of [the December backend package](../docs/operations/backend-release-2026-12-package.md). The gateway on the HTTPS entry keeps the requested address through its Google sign-in. The new frontend works with the installed backend: the remember choice stays hidden until the backend is released.

Still open. The trust period and the gate window are owner decisions. With the 2-hour gate a remembered browser needs one Google action after 2 idle hours and then returns to the same graph without the local password, so «no action after a night» stays open on the Google entry. Unverified: a sign-in after a night on the site, real Google sign-in and renewal, a physical phone and the installed Safari, Chrome and Edge (CI runs the Chromium and WebKit engines with phone profiles), a browser set to block cookies, the cookie relay of the site gateway, and LAN with the WAN disconnected (A6). A frontend release of this work must be built from a tree that also contains the installed `29de6cb2`, which `main` does not.

## 2026-12-15 — Shared frontend and direct door controls (#2499, #2503)

The owner approved the shared LAN and HTTPS update. Operator Broker prepared 29de6cb2 without changing the active UI (receipt 1216) and switched both entries from 0fb0aa04 (receipt 1217, GREEN). Both local listeners reported 29de6cb2 / UJ7xc4SSKuMKz86icnf8U by 12:09:15 UTC on 15 December 2026.

All 13 LAN pages returned 200. Each local listener served 16 scripts and 2 stylesheets for /doors and /assistant. Both sets contained the fixed launcher and the direct stand UI. HTTPS root returned 200 and protected routes redirected to sign-in (302). Anonymous session, bridge and assistant reads returned 401. The LAN telemetry WebSocket upgraded with 101. Agent samples advanced from 1,071,526 to 1,071,591 to 1,071,627 across the switch. Uptime increased, the queue stayed empty at each check and MQTT stayed connected. At 12:10:13 UTC the sample count was 1,071,801 and the telemetry service remained healthy and ready.

Verified recovery target 0fb0aa04ffc8b8ff3300eb66c897c2da2cb132e5 / FMbB4_L4DnweKHLgs4ZWR, ZIP 8b8e6c9a08177cab4841a3e6004f0ce5c5b27cf974f05b126495c6c69b351c2e. Its release directory and matching ZIP remain available. No rollback was needed.

**Installed and verified.** The launcher stays clear of the alerts bell. The door form expires stale snapshots within seven seconds and reconciles uncertain delivery for up to 22 seconds without retrying the command. The bridge, session API and stand service are unchanged. [Release record](../docs/operations/contextual-assistant-release-package.md#shared-ui-2499) and [review](https://github.com/eNgine9r/nexolab-platform/pull/2500).

Retain /doors/link, the direct stand workspace and both review fixes from 29de6cb2 in any successor. The draft #2496 and the pre-integration main tree each lack part of the installed release. Signed-in operator acceptance, WAN isolation (A6) and physical commissioning (#2464 and #2467) remain open. No hardware or Modbus command was issued.

## 2026-12-15 — Earlier installation (#2487)

**Installed on LAN and `:443` with the owner's approval.** The Operator Broker switched the shared UI from f28456d8 to `4d811f8e` / `YncOPt5JIelT-87T4OxOA` (ZIP `d705a92a…`). `deploy.https-frontend` prepare receipt 1207 returned PREPARE_PASS with production unchanged. Execute receipt 1208 returned GREEN at 09:03:35 UTC. Details are in [the package](../docs/operations/contextual-assistant-release-package.md#installation-on-2026-12-15).

- **Identity and pages.** The LAN gateway and port 3105 report the new identity. 13 LAN pages and 20 page assets return 200. The served bundles contain «AI Асистент», «Відкривання дверей» and LAB KK2.
- **Protection.** Without a session, the session read, both new assistant routes and the door programme API return 401. On `:443`, protected paths redirect to sign-in, and the sign-in gate answers. The WebSocket returns 101.
- **Telemetry.** Samples continued at about 3 per second across the switch: 1,037,976 at 09:02:16 and 1,038,529 at 09:05:20. The queue stayed at 0, MQTT stayed connected and no errors were reported. All 13 running containers are unchanged.
- **Rollback.** The f28456d8 release directory and ZIP 841ebb25… are on the host. The rollback was not exercised.
- **Unchanged.** Backend, database, Device Agent, hardware, network and grants.
- **Still open.** Signed-in operator checks, phone use, WAN isolation (A6), physical commissioning and #2442.

## 2026-12-15 — Assistant button and alerts (#2497)

The shared launcher now reserves space for its icon and one-line label at xl and centres the compact icon below xl. Only the launcher and the authenticated header regression test change in the application. Local Chromium reproduced the overlap with the served stylesheet. The isolated two-control check with project-compiled CSS passed at nine widths from 320 to 1920 px. Both targeted suites passed (17 tests). See the PR for exact-head CI and the full dashboard result.

**Release hold.** A later read of the shared UI returned `0fb0aa04` on both local listeners. The #2487 entry above records a previous installation. This branch starts from `caa58248`, which lacks the deployed `/doors/link` handler. Preserve the direct door workflow (#2495) and recheck the live identity, routes, rollback and approval before any release. No site change or operator acceptance in this work package.

## 2026-12-15 — Architecture review (#2492)

[Seven architecture views](../docs/operations/archify.md) cover the development baseline. The [register](../docs/audits/archify-69fb40e9.md) groups all 156 warnings into 45 verification scenarios. Prioritize the 29 P1 signals when planning work. No application, deployment, permission or hardware change.

## 2026-12-15 — Combined candidate rechecked (#2487)

**No switch; the installed UI remains f28456d8.** At 08:00 UTC both entry points served f28456d8 / SG9lEGodrgerwVgLkp0rl, and the rollback ZIP 841ebb25… was in the operator inbox with a matching SHA-256. Every check on 4d811f8e passed, including the NEXOLAB Merge Gate. [Dashboard acceptance 49485795388](https://github.com/eNgine9r/nexolab-platform/actions/runs/49485795388) passed against the telemetry service built from the same commit, not the installed overlay. An independent download of artifact 16853292720 matched `d705a92a…`, the source, the build and the ARM64 contracts. The ADR 0014 classifier result is unchanged. Anonymous requests to the installed API found every endpoint the assistant calls. PR #2475 is closed without merge. The owner's decision on the combined ZIP stays pending as recorded in the [package](../docs/operations/contextual-assistant-release-package.md).

## 2026-12-15 — Shared frontend candidate with doors and assistant (#2487)

**Installed UI remains f28456d8.** The [combined package](../docs/operations/contextual-assistant-release-package.md) uses `4d811f8e269cd57e7d86ac7c19fd006bc597ad71` / `YncOPt5JIelT-87T4OxOA`. It includes #2438, #2453, #2455, #2447 and the Celsius range fix #2478. Run 49485789366 produced artifact 16853292720, ZIP `d705a92a…`. Source CI and Telemetry service passed. Check [dashboard acceptance 49485795388](https://github.com/eNgine9r/nexolab-platform/actions/runs/49485795388) for the independent browser result before any switch.

The Pi verified the archive in a private development directory, including all 12 checksums and 17,847 runtime files. The existing rollback archive matched f28456d8. Comparing exact Git trees preserved all 33 route files and eight door signals and added the two assistant API routes. The old #2475 build lost the door page. No broker action, site switch, backend update, model installation, WAN interruption or physical test. Separate owner approval of the combined package is required before activation.

## 2026-12-15 — Archify developer review (#2485)

[Archify reviews](../docs/operations/archify.md) are development-only. Two pinned maps document telemetry and the passive door handoff. Offline comparisons used verified Git objects for the selected scopes, not a full local build. The route check detects the known missing page in #2475. PR #2486 adds no runtime dependency. Run 49482719093 at b24ae53f verified both maps with Chrome and analyzed 803 source files under src and services. The 156 warning-level signals are advisory. Local scoped counts overlap this run. See final PR checks for merge readiness. No change to deployed modules, services or site acceptance.

## 2026-12-15 — Archify lifecycle (#2489)

[Archify](../docs/operations/archify.md) checks every PR into main and each push to main. Review source drift and record the decision in the PR. Manual comparisons use the installed component revision. No runtime changes.

## 2026-12-15 — Monitoring Pi door release (#2471, #2481, #2483)

**Installed.** [Door release](../docs/operations/doors-0039/README.md) on the monitoring Pi. The live UI is f28456d8, build SG9lEGodrgerwVgLkp0rl. Telemetry runs image b182b7a1802b from recipe c919ae0b on 75ceb465 and schema 0039. The owner requested installation without a new backup. A single verified file layer on 75ceb465 adds the door programme API. No database migration, backup job, seed, retention change, live session edit, hardware or network change.

PR #2482 head a8f7c4f7 passed CI 49469481343 and Telemetry service 49469481284. Seven successful jobs, two conditional skips, zero unresolved review threads. DOORS_0039_GREEN 05:31:21 UTC. Shared UI preview 1201 and activation 1202 at 05:31:49 UTC. Health ready and queue empty. In the four minutes 05:29–05:33 UTC each of 30 streams had 24 distinct timestamps, 720 samples in total. All 12 peers retained their identities and uptime. The live client includes the dedicated menu, programme save and both Wi-Fi instructions. The authenticated route check returned 401 without credentials. No hardware acceptance.

## 2026-12-15 — Doors on schema 0039 (#2481, #2471)

The owner requested a monitoring update without a new backup. [The scoped package](../docs/operations/doors-0039/README.md) adds the programme API on top of 75ceb465, with no schema change. The verified image has one additional layer with three files. The operator broker prepared f28456d8 (receipt 1201). The existing UI 052e4b49 and server remain live at this checkpoint. 192 session tests, four local TLS browser scenarios, 25 release tests, isolated ARM64 validation and the site configuration proof passed. No physical acceptance.

## 2026-12-15 — Retired assistant-only build (#2475)

The earlier candidate `ddcabca8` excluded the door changes. Its historical checks remain in `assistant_release_2475` in LAST_CHECKPOINT.json. The door installation superseded this package and its proposed order. Never request its activation.

## 2026-12-14 — Monitoring Pi staging (#2471)

**Staged, no switch.** PR #2473 merged as b3e7ca6a. The operator approved the monitoring installation and deferred physical commissioning. The running UI remains 052e4b49, the server remains 75ceb465 at schema 0039, and the Device Agent is unchanged. [Issue #2471](https://github.com/eNgine9r/nexolab-platform/issues/2471) records the package identities and recovery steps.

- The approved scope excludes unrelated assistant changes. Use only the isolated UI f28456d8 (ci/doors-2472-4), build SG9lEGodrgerwVgLkp0rl. Run 49386186857 passed. The host verified both this ZIP and the rollback ZIP, 12 entries per manifest, identical public settings and same-origin runtime contracts. Earlier UI trials, including 6f302437, are superseded.
- All active checks passed for the integrated head, the isolated candidate and the post-merge source. 2,928 integrated tests and 2,889 on the release line. Each UI passed four Chromium TLS flows with synthetic sign-in, a real session API and PostgreSQL, including discovery after a redirect and reload.
- The server runtime in b3e7ca6a matches d2f8a457. Offline Bundle run 49380681156 passed disconnected startup, update and rollback. The host verified all six images and loaded only the telemetry image, preserving every existing tag and all 13 running containers. Its read-only ARM64 validation with networking disabled passed MT, LT, Kyiv time and four rejection checks. The reviewed backend preflight confirmed 0039, zero rollback-blocking operator rows and retention deletion disabled.
- The seven migrations classify as critical infrastructure. No site database migration, live release, access point change, controller installation or hardware action took place.

## 2026-12-14 — Shared door release (#2471, #2472)

The ARM64 public contract failed at d2f8a457 in run 49381342647 because the kiosk origin appeared in compiled browser chunks. Bind the opener by its exact kiosk origin. After login redirects the kiosk sends an invitation with no parameters on existing fresh idle polls. Recheck source, sender, organization, challenge and expiry. No fallback target, new network call or persisted pairing. Direct visits keep editing rights but cannot transfer.

Both the isolated UI based on 052e4b49 and the integrated UI passed a same-origin production build and the unchanged public contract. The isolated source reuses just the product changes from #2465, #2468 and #2470. The telemetry runtime is identical to d2f8a457. PR #2473 keeps kiosk discovery active on fresh idle updates until a plan arrives, the user cancels or the selection expires. Take the overlay from the final PR, not from the UI package. No site change or hardware acceptance.

## 2026-12-14 — Door opening workspace (#2469)

The session programme from #2466 merged in #2468, including the three kiosk CI paths. The **Випробування → Відкривання дверей** workspace at `/doors` brings together the five-field browser template, explicit session selection and creation, editing, kiosk review, dual Wi-Fi instructions, and on-demand journal and temperature history. Existing session entry points still work. An optional session-only review adds Kyiv start time, post-test light delay and debug ×10. These settings need extra local confirmation. No start or controller command. See the [operator runbook](../docs/operations/iso23953-door-program.md).

- 2910 frontend and kiosk tests, 255 focused tests, lint, TypeScript, production build q7LsXmSolOLZQT4zf_ImG. 222 session/API tests including PostgreSQL. Four isolated TLS browser flows with the real session router and database.
- With upstream d7f21ce form assets and simulated idle status, manager PATCH and operator recheck succeeded, a viewer received 403. One audited change per scenario, five-field and extended transfers survived two status refreshes at desktop and phone widths. Local tests used synthetic identities and data. No site or compliance evidence.
- Review follow-up in #2470 protects unsaved edits when another operator starts the session. The draft stays visible and frozen until explicit discard. Both populated and empty server plans are covered. 257 focused tests passed and build 4NN_oG4O7hO0ubHf50mZt passed.
- No site change. The wired monitor remains on Ethernet. Verify the two approved wireless networks separately on the offline Pi under #2467. The journal acceptance remains #2464. Protected deployment, rollback and owner approval are outstanding.

## 2026-12-14 — Door programme in NEXOLAB sessions (#2466)

The #2463 journal comparison landed via #2465. Draft and ready sessions can now store an audited, versioned MT/LT programme. A user on the stand can fetch it over the approved wireless LAN using the local browser and review it before explicit form fill. See [programme and Wi-Fi runbook](../docs/operations/iso23953-door-program.md). No actuator commands or production activation.

- Local verification included frontend tests, lint, typecheck and build, then 177 focused tests including kiosk guards, 178 service session/OpenAPI tests including PostgreSQL concurrency, and an isolated overlay check against upstream d7f21ce. Chromium ran seven synthetic cases with the original controller form at desktop and mobile widths, including a denied recheck, loss of readiness, cancellation and stale time. No external dependency or kiosk control POST.
- Clean build u7J8bCh8-Lg29lBTAJVbj passed all 2855 frontend tests. Two Chromium flows on trusted local test TLS reached the real session router and migrated PostgreSQL with synthetic identities. An unauthorized viewer received 403. Both permitted operator transfers preserved the exact plan. Two database restarts preserved audit history. PR #2468 first registered only 16 external runs. The gate blocked correctly. Register the new kiosk path for all three required browser and offline lanes without changing the classifier or gate.
- Site acceptance remains blocked in #2467. The wired monitor is not an access point. Verify WLAN routing, trusted local HTTPS, local login, kiosk revision and offline rollback after separate approval. Journal commissioning remains distinct in #2464.

## 2026-12-14 — ISO 23953 door journal comparison (#2463)

A session can compare door commands from a local cycles.json or a dedicated authorized journal node with measured temperatures. Separate controls, clock handling and evidence limits are documented in [the runbook](../docs/operations/iso23953-door-stand.md). No production or controller changes. Real acceptance is tracked in #2464. The isolated controller in the owner's request is offline. Its repository example contains zero events.

- The first candidate passed 2802 frontend tests. After review all 120 session tests passed including a new regression for same-second ambiguity and preserving the open journal when the first temperature sample arrives. Lint, typecheck and clean build passed. Chromium exercised file and simulated API paths at 320, 390 and 1536 px, denied access, time conversion, 54 commands and two adjacent temperatures, chart zoom, background suspension and retry. No external requests.
- 485 agent tests including 10 bridge cases. Local amd64 with synthetic records, TLS MQTT 5, SQLite, PostgreSQL 17.12 at 0046 and FastAPI returned 6 of 6 distinct commands. Tested interruption, redelivery, malformed snapshots, foreign topics and authorization failures. A broker acknowledgement alone cannot certify database persistence.
- The controller's three-door loop projects 392 s MT and 614 s LT under its default movement timings. These are calculations, not measurements. The source has no physical feedback, run identity or timezone. Preserve the collector and the existing frontend release pending a separate site gate.

## 2026-12-14 — Compact navigation released (#2460)

The owner-approved shared UI switch followed merged PR #2459. The isolated release and integrated PR both passed all 11 workflows including Offline Bundle and NEXOLAB Merge Gate. Only the navigation release based on c97d16c9 was installed. Other main changes were excluded.

- ARM64 workflow 49287720757, artifact 16752680235, source 052e4b498cb82937cd02be48e9070bd4e621ddbb, build tPrfbFJF51dWu7K69_eRA. Verified SHA-256, all 12 manifest entries, both contracts, retained build and rollback archive. Preview 1186 and activation 1188 passed.
- LAN and the service behind Google matched at 2026-12-14T13:15:52Z. Overview, login, settings and live routes returned 200. The anonymous session stayed at 401 and the public identity endpoint redirected. Collector and telemetry passed their checks.
- Chrome verified 264 and 76 px with matching header offsets, all 14 authorized links in both modes, the charts tooltip, persistence on reload and expansion via Enter in the existing session. No fresh sign-in, physical WAN interruption or rollback drill. No gateway, acquisition, database or hardware changes.

## 2026-12-14 — Compact desktop navigation (#2457)

PR #2459 switches between 264 px and 76 px for desktops from 64 rem. The preference stays in this browser. The mobile drawer remains full width. The main content and fixed editor bar use the same offset. Roles, unsaved-work guards, printing and runtime dependencies are unchanged.

- Passed 90 focused tests, 2750 release-line tests and 2789 integrated tests. Lint, types, changed-file formatting and clean production builds passed. Chromium on loopback used simulated sessions and nine sizes from 320 to 1920 px. Verified the 188 px gain, keyboard and pointer use, storage failures, mobile, role restrictions, print and reduced motion with zero external requests.
- Release source 052e4b498cb82937cd02be48e9070bd4e621ddbb on c97d16c9 excludes assistant work in main, including already merged #2453 and #2455. Workflow 49287720757, artifact 16752680235, build tPrfbFJF51dWu7K69_eRA passed ARM64, SHA-256, 12 manifest and runtime contract checks. This does not claim a new live deployment or a physical WAN isolation test.

The initial isolated PR revision 8f1d3bcb did not pass the gate. A tip-to-tip comparison counted assistant API files on main that were absent from the merge-base diff. The path filter therefore skipped the required Offline Bundle run. Added the disconnected sidebar check to the installation runbook and rebuilt the release. No workflow changes. Archive 16751481633 is superseded and must not be activated.

## 2026-12-14 — Operator profile released (#2452)

The owner approved the shared frontend switch after verification. Profile PR #2451 and its isolated source `c97d16c9ac6a963fbb6eaec93611e3da68dabfa2` passed CI. The release is based on `ad41bb32` and excludes unrelated assistant changes.

- ARM64 workflow 49244419054, artifact 16729619550, build `AIMkWFI58z2hZ09x2omDA`. Verified the SHA-256 digest, all 12 manifest entries, runtime and public contracts, retained archive and previous build. Preview receipt 1177 and activation receipt 1178 passed.
- LAN and the frontend behind Google reported the same new identity. Entry, login and settings routes responded. Anonymous access remained protected. Collector and telemetry health passed. Chrome confirmed the initials, Ukrainian role and sign-out action without the placeholder on the live dashboard using an existing signed-in session.
- No change to authentication, memberships, gateway, hardware, database or collector. No fresh Google sign-in, physical WAN isolation or rollback drill was performed.

## 2026-12-14 — Operator profile and organization context (#2450)

The header groups initials with the signed-in name and Ukrainian role. The exit stays visible. The placeholder is omitted from the profile, operator details and layout access panel. A native selector retains verified IDs for multiple memberships. No role assignment, stored organization, gateway, dependency or hardware change.

- PR #2451. Targeted Vitest passed 57 tests, the release line passed 2,746 tests, and the integrated tree passed 2757. Checked formatting, lint, types and production builds.
- Loopback Chromium used synthetic sessions at eight widths from 320 to 1920 px. Checked long names, keyboard order, real and seeded labels, switching by ID, phone targets and no horizontal header overflow or external requests. This does not prove live identity enrollment or physical offline operation.
- Isolated source `c97d16c9ac6a963fbb6eaec93611e3da68dabfa2` builds on `ad41bb32` without the assistant changes in #2438. Source CI run 49244371597 and ARM64 run 49244419054 passed. Verified package 16729619550 for build `AIMkWFI58z2hZ09x2omDA`. The release hash and manifest evidence are in LAST_CHECKPOINT. See the PR for final integration checks.

## 2026-12-14 (09:30 UTC) — new priority: NEXOLAB Contextual AI Assistant

- **Owner decision.** The Team Lead's issues #2440, #2441 and #2442 come first, in that order. The target is a local engineering assistant on every authorised page that understands the page context and answers mathematical, statistical, conditional and contextual questions correctly.
  - A local model is connected only after measured accuracy and resource acceptance. The Resource Governor is not loosened, and a LAN inference option is prepared for approval if no Pi model passes.
  - Independent backup tasks wait.
- **#2438 merged** (`db17ee8e`): superheat, subcooling and saturation temperatures over a period. Three Codex findings were fixed before the merge:
  - multi-circuit 31-day periods;
  - a present-time wording with a named statistic;
  - inheritance only for real follow-ups.
- **#2440 in PR #2447.** «Порахуй скільки замірів було за 24 години і з них температура була 25 градусів» was answered with minimum, maximum and average. It is now a measurement count:
  - the condition exactly as written;
  - raw readings with the server's identity and time rules;
  - totals and matches per sensor and overall;
  - «скільки разів» and durations asked about, not estimated.
- **Backlog #2439.** The daily report scheduler retries a retired cabinet's profile every minute with a traceback (seen in the service log, read-only). It is a backend fix for the next backend window.
- **#2441 merged** (#2453, `23dc1581`, 17/17 checks, Codex review clean on `0103dd4c`):
  - the «AI Асистент» button sits in the shared top bar of every authorised page (never over a page's controls);
  - a side panel with the page's context chips (page, cabinet, sensors, period, metric) and a switch to ignore them;
  - no assistant request before the first question;
  - a page-derived period is named «період сторінки …»; a context change never continues the previous cabinet's conversation.
- **#2440 still in PR #2447.** Codex review rounds keep finding condition edge cases. Each one is fixed to refuse or ask rather than give a wrong number: quality filters, a statistic beside a count, clock windows, range wording.
- **#2442 in PR #2455:**
  - a truthful model status (absent, no model, refused, busy, ready);
  - an authenticated same-origin explainer used only for an accepted, ready model.
  - No model is accepted for the Pi. The LAN option is a proposal for the owner (`docs/operations/ai-runtime/lan-inference-option.md`).
- **On the installation:** `c97d16c9` / `AIMkWFI58z2hZ09x2omDA` (profile release #2452 by another session, assistant on; `ad41bb32` / `h3EZdJmhdfh0MZyxPTphp` is its rollback). It contains none of #2438, #2440, #2441, #2442.
- **Next:**
  - merge #2447 and #2455;
  - then one verified frontend update package built from `main` with the assistant on, for the owner's approval.

## 2026-12-14 — Shared monitoring entry deployed (#2444)

The owner approved both entrances after verification. The Google gateway keeps its public page. Its protected dashboard and the LAN fallback now serve the same entry and loading UI.

- PR #2443 supplied the presentation. The first ARM64 run failed before upload. PR #2446 moved the contract test beside its template without changing the delivered UI. CI passed on both reviewed PR heads and the release commit.
- Actions run 49236026782 produced ARM64 artifact 16727475982 for `ad41bb325ba5618b541b6dcb20d683c33088de47` with the assistant enabled. This tested revision predates the unrelated changes from #2438. The ZIP SHA-256 `19bfb4edc6380a0644f2484690a1a00835b08afe5b6995a740908b8743761927`, 12 internal checksums, local same-origin contract, platform and build ID matched.
- The installed Operator Broker returned HTTPS_FRONTEND_PREPARE_PASS (receipt 1174) and HTTPS_FRONTEND_GREEN (receipt 1175). Both LAN and the loopback frontend reported `ad41bb32` / `h3EZdJmhdfh0MZyxPTphp`. The retained rollback release and verified archive are `f896f8b2` / `DAzOp9KloHNSRkmgqe5Ox`.
- The login and monitoring routes and local assets returned 200. The entry waves and loading signal are present. Anonymous LAN session returned 401. Public Google entry returned 200 and protected addresses redirected to OAuth. The local WebSocket handshake returned 101. The device agent remained connected to MQTT and telemetry reported ready.
- Loopback browser checks used synthetic sessions. On the live protected origin, an existing session opened the dashboard. Chrome showed a 452 px operator card and both waves switched from running to paused and back. No fresh Google login, account enrollment, backend update, device write or WAN disconnection. This release does not close the separate SSO acceptance work.

## 2026-12-14 — Entry release build (#2445)

PR #2443 merged after green checks. ARM64 run 49233557419 then failed because a test under `src/` imported a gateway file outside the Docker context. The reduced file set reproduced TS2307. Moving the parity test beside the Google gateway template preserved the 55-contour comparison and the dashboard-only production build passed. No runtime code changed. The owner approved an update of both entries subject to verification under #2444.

## 2026-12-14 — Monitoring entry and loading feedback (#2437)

The session check, access prompts, local form and Google completion now use the gateway design. Six full-page fallbacks use the same loading signal. Submission and stream connection use a compact signal. The public gateway remains independent. No auth contract or deployment changed.

- Verified on source tree `687dbd0784a5cad2d9b3e93f2924651ea025fbc5` under `src/` with 133 targeted tests and a production build on Node 22.23.1.
- Chromium on loopback at 1440, 390 and 320 px checked motion, keyboard pause/resume, reduced motion, retry, denial, return path and Google account switch with synthetic replies and no external requests.
- Read-only identity checks found `f896f8b2` on LAN and the frontend listener. This candidate has no site acceptance. Check the PR for required CI and review before a separate frontend release.

## 2026-12-14 (06:45 UTC) — AI Assistant activated: `f896f8b2` live on LAN and `:443`

- **Broker upgrade.** The owner installed `broker-1.20.1-gate-097af75a`: `broker.list` reports 1.20.1 (receipt 1164), deploy tool sha256 `3c507d9e…` (the #2429 pin).
- **Pre-check:**
  - staged ZIP digest `d6cb02fc…` verified;
  - live `42cb3a3a` / `YHcuSbhGBQwkBfBFAvrcn`;
  - 43 GiB free, 1436 MiB available.
- **`prepare`:** `HTTPS_FRONTEND_PREPARE_PASS` (receipt 1165).
- **`execute`:** `HTTPS_FRONTEND_GREEN source=f896f8b2 build=DAzOp9KloHNSRkmgqe5Ox` (receipt 1166). No rollback needed.
- **Post-checks (all PASS):**
  - identity `f896f8b2` / `DAzOp9KloHNSRkmgqe5Ox` on LAN (gateway) and `:3105`;
  - `/`, `/login`, `/live`, `/assistant`, `/settings` and a chunk 200;
  - the bundle has `assistantEnabled` defaulting to `"on"` and the «AI Асистент» / «Запитати AI» strings;
  - LAN: session 401, `telemetry/latest` 400 without an organization, Google session 404 (disabled), WebSocket `/api/v1/telemetry/live` 101;
  - `:443`: `/` 200 (entry page); `/assistant`, `/api/runtime-identity`, `/api/v1/auth/session` 302 to `/oauth2/start`;
  - containers healthy (dashboard, telemetry-service, device agent, both MQTT, PostgreSQL, Telegram, Grafana, Prometheus; MinIO up);
  - device agent: MQTT connected, queue 1, last sample at the check time;
  - Pi: load 0.94, 1471 MiB available, 44 GiB free, 50.1 °C, `throttled=0x0`, no failed units (receipt 1168).
- **Unchanged:** backend `75ceb465`, Docker Compose, PostgreSQL and Device Agent.
- **Rollback stays ready:** `deploy.https-frontend phase=rollback` returns to `42cb3a3a`; its ZIP `93f4261b…` is in the inbox.
- **Next:**
  - operator acceptance on site: the eight assistant questions in `docs/operations/ai-lite-activation-package.md` and the redesign sheet (A3–A6, A8–A11) on the live release;
  - AI-10 (#2287): resource and endurance baseline after the switch;
  - AI Assistant development continues.

## 2026-12-13 (23:00) — approved activation of `f896f8b2` rolled back by the tool's outdated gate check

- **Approval.** The owner approved the frontend-only release of `f896f8b2` through the Operator Broker. Package contents confirmed: only `.next`, `node_modules`, `public` and metadata.
- **Pre-check:** 44 GiB free, 1519 MiB available, OAuth gate `/ping` 200, live `42cb3a3a`.
- **`prepare`:** `HTTPS_FRONTEND_PREPARE_PASS` (receipt 1153).
- **`execute` (receipt 1154):**
  - `HTTPS_FRONTEND_FAILED anonymous public request answered 200, expected the OAuth gate (302)`;
  - then `ROLLED_BACK_VERIFIED` to `42cb3a3a` / `YHcuSbhGBQwkBfBFAvrcn`.
- **Cause.** #2380 made the public `/` the gateway's sign-in entry page (anonymous 200 by design). Every dashboard path still answers 302 to `/oauth2/start`, so the gate is intact.
- **After the rollback:**
  - LAN and `:3105` serve `42cb3a3a`;
  - all core containers healthy;
  - 43 GiB free, 1496 MiB available, load 0.9.
- **Fix #2429 (`097af75a`).** The tool proves the gate on `/api/runtime-identity`.
- **Owner package.** Broker upgrade `~/owner-outbox/broker-1.20.1-gate-097af75a` (`SHA256SUMS` `3ff0c62c…`). It also brings 1.20.1 (#2374).
- **Next:** the owner runs `upgrade`; the agent then repeats `prepare` and `execute` of the approved `f896f8b2`.

## 2026-12-13 (late night) — engineering conclusion merged; activation candidate `f896f8b2`

- **#2426 (AI-06):** without a model, an analysis or a conclusion ends with a rule-based engineering conclusion.
  - Structure: observation → data → possible causes → confidence → what to check → recommended actions.
  - Findings: sensors without data, incomplete data, invalid readings, bindings inside the period, the spread of averages.
  - «Complete» only with measured coverage of the whole period.
  - No judgement of the regime: no limits are configured for the assistant.
  - Actions are checks only.
- **Candidate:** `f896f8b2`, run 49157771032 (`assistant=on`), ZIP `d6cb02fc…` (equals the GitHub digest), build `DAzOp9KloHNSRkmgqe5Ox`.
  - Verified: 12 checksums, `linux/arm64`, same-origin/local contract, assistant on, and the conclusion in the bundle.
  - Staged. `main` CI 49157719557 GREEN.
  - It supersedes `41f3377e`.
- **Redesign:** the same release carries the redesign of `main` for the site acceptance sheet (A3–A6, A8–A11). #1923 and #1963 have no remaining software scope; only site evidence and owner decisions remain.
- **Bench on the release code** (`main` `b0aa2f30` = code of `f896f8b2`), all GREEN: dashboard 49159733557 (50 passed, A9 included), refrigeration 49159744820 (12), offline auth 49159742134 (10 + 1), alerts 49159736653 (1), security 49159739326 (1).
- **Next:** the owner's approval in words, then `deploy.https-frontend` prepare/execute and the post-checks.

## 2026-12-13 (night) — AI Assistant activation package ready (owner approval pending)

**Owner priority change.** AI Assistant activation comes first: Fast Engineering Mode as the first release, with no model, read-only and no invented numbers.

- **#2423 (AI-06):** on the deployed backend `75ceb465` (no aggregated history), the assistant's statistics come from raw history:
  - covered: minimum, maximum, average, spread, comparisons, charts and data quality;
  - the server's `interval_statistics` is ported: inclusive period end, microsecond rounding half up, first reading per millisecond;
  - reads go per series, at most 125 000 rows per answer, refused beyond that;
  - unread sensors and refused families are named, never dropped.
- **#2424 (AI-11):** the Frontend Release Artifact workflow has an `assistant` input (off by default), recorded in the run name. The artifact format stays unchanged for the installed deploy tools.
- **Compatibility of `main` against `75ceb465`.** Since `42cb3a3a` only the assistant and sign-in code changed. The one new path, `/api/v1/auth/google/session`, answers 404 = «disabled» on the handoff page only.
  - Works now: current readings, historical statistics, comparisons, charts, data quality (temperatures and pressures), compressor duty and starts, pressures, superheat, subcooling and saturation (now), defrosts.
  - Energy waits for the backend window (`0044`).
- **Artifact.** `41f3377e`, run 49153753440 (`assistant=on`), ZIP `afc2d400…` (equals the GitHub digest), build `r_AR-CcWRBWsv4LfvZXzv`.
  - Verified: all checksums, `linux/arm64`, same-origin/local contract, and `assistantEnabled(e="on")` in the compiled chunks.
  - Staged in the broker inbox. `main` CI 49153651267 GREEN.
- **Release gate.** The classifier reports `critical-infra` only because of five Compose files and `offline-bundle.yml` (#2370). They are not part of this artifact. Recorded for the owner's decision; the classifier is unchanged.
- **Next:**
  - the owner's approval in words;
  - the agent then runs `deploy.https-frontend` prepare/execute (LAN and `:443` together);
  - rollback to `42cb3a3a` / `YHcuSbhGBQwkBfBFAvrcn`;
  - acceptance with the eight questions in `docs/operations/ai-lite-activation-package.md`.

## 2026-12-13 (evening) — release prerequisites tooling merged; AI-06 energy merged; waiting for B0 and C

- **#2418:** the Backup Lite installer names running images by their immutable ids. A tag moved by a bundle load no longer blocks it.
- **#2419:** the off-device copy C in two commands (`nexolab-dr-copy-c.py prepare|copy|status`), wrapping the #1631 tool.
  - `prepare` refuses the disks behind `/`, the backups or the key, whatever the mount layout.
  - `copy` reads the copy back, writes a custody receipt and unmounts in every case, including on a signal; the child cleans up first.
  - Owner package `~/owner-outbox/copy-c-edfebb98f564` (`SHA256SUMS` `b939eb5b…b436`).
- **#2421 (AI-06):** the assistant answers a cabinet's energy from the counters of the meters linked to it now.
  - It uses the energy page's method; a reset is named, never counted.
  - Power is refused, not answered with energy.
  - The route arrives with the backend window.
- **Waiting for the owner:**
  - B0 (`nexolab-backend-window.py plan`, read-only, as `nexolab`);
  - C (`nexolab-dr-copy-c.py copy`).
  - Then the agent hands the single B3 command for approval.
  - The Stage A set is fresh until about 19:00 UTC on 2026-12-14; later windows need one manual Backup Lite run.
- **Smart Layout SL-04 and resource plan #2357:** software done; site evidence and owner decisions remain.

## 2026-12-13 — Stage A of the backend package PASS on the Pi (owner)

- **Rehearsal:** run `20261213T165441Z-f29274`, candidate `0c784d156c0a`.
  - `release_rehearsal` `PASS`, no failed checks: upgrade 0039 → 0046 in 4.232 s, downgrade in 3.341 s.
  - `run_end` `VERIFIED`, exit 0.
  - Afterwards 13 main containers ran, the restore containers were removed and the production backend was unchanged (owner).
- **Free space:** 45 GiB on the SSD.
- **Tag drift:** the bundle load moved the postgres and mqtt tags. The owner pinned those two images in the Backup Lite config to their ids; #2418 makes the installer use immutable ids.
- **Off-device copy C:** a two-command wrapper (#2419).
- **Next:** B0 (read-only plan as the operator) and C (owner), then the single approval command for B3. The Backup Lite timer stays off.

## 2026-12-13 — Consolidated backend release package prepared (owner approval pending)

- **Candidate:** `main` `0c784d156c0a` (required checks GREEN). arm64 Offline Bundle run `49098978837` GREEN: build, load, disconnected runtime, update and rollback. Archive SHA-256 `d886ef9b…3de6`, manifest head `20261211_0046`, upgrade from `0039`. Classifier: `critical-infra` (compose changed); every revision 0040–0046 statically reversible; backup gate `backup-lite`.
- **Independent review** of `75ceb465..main`: no blockers.
  - Fixed: M4 channel-list 404 (#2408), M1 0043 full-scan lock (#2410, NOT VALID key), M8 silent bus move (#2412).
  - M2 and M3 are covered by the window's pins and mirrored settings. M5 does not apply (one container recreated). M6 and M7 are operator checks. M9 does not apply (agent not switched in this window).
- **New tooling (merged):**
  - #2406, release rehearsal on the Backup Lite restored copy (candidate upgrade, API, downgrade, previous image), with the `nexolab-backup-lite-rehearsal.service` unit;
  - #2414, backend-only window tool: Telemetry Service image switch from `docker inspect`, migration, verification, and automatic and explicit verified rollback.
  - CI's real-Docker round trip passes: deployed `75ceb465` DB → candidate 0046 → downgrade 0039 → deployed backend serves.
- **Also merged:** AI-06 defrost cycles (#2403; frontend, next frontend release).
- **Owner packages** (`~/owner-outbox`):
  - `backup-lite-0c784d156c0a` (`SHA256SUMS` `3f1bec13…462f`);
  - `backend-window-0c784d156c0a` (`0ccb7770…7078`);
  - `bundle-0c784d156c0a`.
  - `backup-lite-0c784d156c0a-INCOMPLETE-do-not-install` is a mis-staged copy without the rehearsal unit; its installer refuses it.
- **Package doc:** `docs/operations/backend-release-2026-12-package.md`. Stage A is the rehearsal (no production change). Stage B is the window, a separate approval. The off-device copy (C) is required.
- **Not done:** no install, no rehearsal run, no production change, timer off.

## 2026-12-13 — ADR 0014 transition recorded; Backup Lite is the backup gate (critical-infra keeps C)

- The owner confirmed two consecutive manual Backup Lite runs `VERIFIED`: `20261213T070408Z-e5406c` and `20261213T083655Z-27926f`.
  - Both runs passed every stage. Retention kept the two new verified sets, removed two older unverified ones and kept the A2 backup.
  - The owner accepted manual runs in place of nightly ones for local acceptance. The timer stays off.
  - Every production container kept its uptime and stayed healthy (Operator Broker, 08:39 UTC).
- **ADR 0014 updated:**
  - `--backup-gate backup-lite` is the classifier's default;
  - `postgres-migration` needs a fresh verified set (≤ 26 h);
  - `critical-infra` keeps the off-device copy (C);
  - #1428 independent recovery (D) stays open, since a local restore is not independent DR.
- **Next, owner-requested** (consolidated update for final approval):
  - ARM64 Offline Bundle;
  - backend and compose review;
  - migration rehearsal 0040–0046 on a restored copy;
  - compatibility checks;
  - verified rollback.

## 2026-12-13 — ADR 0014 release-gate classifier merged (#2361); Backup Lite fixes consolidated (#2389, #2392)

- **ADR 0014 merged (#2361).** It adds `scripts/classify-release-gate.py` with the conservative static revision analysis behind it:
  - more than 60 Codex review rounds, each finding fixed with a test;
  - the migration history is unchanged, with the pinned flagged revisions as before;
  - the ADR states the scope: an aid against accidental and moderately obscured patterns. Code written to evade it is caught by the mandatory reviewer gate of `postgres-migration`.
- **Follow-up #2397** collects further hardening.
- **Backup Lite.**
  - The MQTT persistence-only broker (#2389) and the site telemetry settings with failure diagnostics (#2392) are merged.
  - #2393, from another session, merged #2392 into its own fix. The owner installed #2393, and the target journal reached VERIFIED.
  - The agent's package `~/owner-outbox/backup-lite-65440131e138` is superseded. It carries `SUPERSEDED.txt`, so the installer refuses it.
- Nothing changed on the host by the agent.

## 2026-12-13 — Local restore verified and private session rehearsal (#1428, #2387, #2395)

- The owner installed #2393. The target journal ended with VERIFIED after capture, authentication, isolated restore, verification marker and retention. No sets were deleted. The timer remains disabled by owner decision. The owner confirmed separate encrypted key and passphrase storage. No independent recovery or off-device bundle was verified.
- The current entrance and local sign-in responded. The callback page was missing and the candidate telemetry loopback route refused connections. Existing services remained unchanged. #2395 adds a private supervised session adapter for isolated testing. #2387 stays open for trusted host integration and actual owner evidence.

## 2026-12-13 — Backup Lite image verification (#2390, #1428)

- The owner installed #2389. Capture and stream authentication passed. The local restore reported only the image API check as failed. MQTT no longer failed.
- Reproduced the read limit with a synthetic PNG against deployed telemetry code. #2390 bounds the disposable API allowance and requires the complete selected sample. Local validation on the target is pending. The timer and Google sign-in activation remain separate.

## 2026-12-13 (34) — Backup Lite and its one-command installer merged; owner package staged

- **Merged:**
  - Backup Lite runner #2373;
  - one-command installer #2384, with no restore-check password: local mode signs a short-lived token with the restored key;
  - Docker log limits #2370;
  - backend activation plan under ADR 0014 #2377;
  - broker 1.20.1 source #2375 (`docker.container` with bind mounts; not installed);
  - AI-03b results #2369.
- **Owner package:** `~/owner-outbox/backup-lite-3a1027fd6287` (`SHA256SUMS` `cae42717…`).
  - The installer's own `verify_package()` passed with 15 files.
  - The DR-A tools on the Pi are byte-identical to the package copies.
  - One owner command installs and runs the first verified backup; the timer stays a separate decision (#2376).
- **ADR 0014 (#2361)** is still in review. Codex keeps finding static-analysis edge cases. As a backstop, every migration release now needs a reviewer to confirm that no data is lost.
- **Unified frontend:** in observation until 2026-12-19.

## 2026-12-12 (33) — one frontend on HTTPS and LAN: `main` `42cb3a3a` (owner-approved)

- **HTTPS (`:3105`).** The agent deployed with the owner's approval in words, through the Operator Broker.
  - `deploy.https-frontend prepare`: receipt 1113, `PREPARE_PASS`.
  - `execute`: receipt 1114, 21:46:18–21:46:29 UTC, `HTTPS_FRONTEND_GREEN`.
  - Artifact: same-origin ZIP `93f4261b…`, build `YHcuSbhGBQwkBfBFAvrcn`.
  - Previous: `ce27c7ff` / `3NNd0NPE…`; rollback is `phase=rollback`.
- **LAN gateway.** The owner ran `lan-gateway-upstream.py switch --execute` from the checksum-pinned package `~/owner-outbox/lan-gateway-switch-42cb3a3a` (`SHA256SUMS` `609833f7…`). Result: `SWITCHED_VERIFIED` to `127.0.0.1:3105`. The Docker dashboard stays running as the instant rollback (`rollback --execute`).
- **Agent checks after the deploy:**
  - LAN and `:3105` report the same identity;
  - gateway health OK;
  - the public link redirects to the Google sign-in;
  - pages 200;
  - API without a session 401, WebSocket handshake 101;
  - the Smart Layout chunk is served.
- **Owner checks:** 13 containers running, 53 GiB free, 1708 MiB RAM available.
- **Observation:** seven days, until 2026-12-19. Then the retirement plan (#2366): `:3104`, then the Docker dashboard and old builds.

## 2026-12-12 (32) — Owner directive «FULL AUTONOMOUS ENGINEERING MODE»: Backup Lite, release gates, AI-03b, retention, unified frontend package

**Backup Lite and release gates (priority 1)**

- **ADR 0014** (#2359, PR #2361 in review) defines:
  - the data classes; session-evidence telemetry is protected;
  - the Backup Lite pipeline;
  - the five release-gate categories, and `scripts/classify-release-gate.py` to classify a release into them.
- **Classifier rules:**
  - it classifies per component and fails closed;
  - it analyses revisions with `ast`, following helpers, SQLAlchemy deletes and opaque executes.
- **#1428 gate:** unchanged until the transition criteria are met on the Pi.
- **Backup Lite runner** (#2360): in progress, source only.

**Retention (priority 4)**

- #2364 merged (`c12b5591`). Retention also keeps samples inside a session channel binding's window. Deletion stays off by default.
- #2368, PR #2370: bounded Docker logs (json-file 10m × 5). `daemon.json` had no limits; journald was already bounded.

**AI Lite (priority 6)**

- **#2363 merged** (`5c997059`): seven more candidates and measured server peak memory.
- **Runs** 49026714565–49026753339, explain mode:
  - only Qwen3-1.7B (IQ3_M, Q3_K_M) keeps every number, at about 1.5 GiB measured peak;
  - Gemma 3 1B, Llama 3.2 1B and Qwen2.5 invent numbers;
  - measured peaks are well above the size × 1.3 estimate.
- **Decision:** no model fits the Pi; Fast Engineering Mode stays. Results in PR #2369.

**Unified frontend (priority 2)**

- **Compatibility.** The API diff of the deployed backend `75ceb465` against `main` shows 8 new endpoints. All of them are already called by the deployed frontend `ce27c7ff`, with designed fallbacks. New request fields are ignored by the old backend, and the features that need them are hidden there. Recorded on #2330.
- **Artifact.** Frontend Release Artifact run 49027256790 at `main` `42cb3a3a`:
  - same-origin ZIP `93f4261b…`, build `YHcuSbhGBQwkBfBFAvrcn`;
  - it carries Smart Layout SL-01, SL-03 and SL-04; SL-02's scheme size waits for migration 0046;
  - the ZIP is staged in the broker inbox; the CI artifact expires 2026-12-19.
- **Retirement plan** (#2366, PR #2367).

**Resources (#2357)**

- Measured per-container cgroup memory: 526 MiB private in total. The Telemetry Service is 150 MiB, Grafana 128 MiB, PostgreSQL only 19 MiB (the old RSS sum double-counted shared buffers).
- The two Desktop Commander processes are one remote-access service, not a duplicate.
- Grafana's plugin backends are about 12 MiB.

**Owner next step:** approve the same-origin `:3105` deploy, then the LAN switch.

## 2026-12-13 — team sign-in rehearsal (#2385)

The private helper extends an approved owner proposal one colleague at a time. It checks both accounts in a single query, independently checks for administrator roles elsewhere, compares the protected views and named roster, and preserves existing bindings. A six-person synthetic exercise reached the isolated service with separate permissions. Foreign sessions and replay were refused. Local sessions worked with the gateway stopped. The production entrance still requires separate local authentication.

## 2026-12-13 — reconcile Google admission with the site (#1523)

The owner previously reported the successful named-list rollout. A read-only inspection matched the installed launcher to the bounded multi-user source in #1524. The running gateway still uses Google as an admission check only. This integration preserves the newer handoff checks and does not repeat the old site migration.

## 2026-12-13 — first Google association rehearsal (#2382)

The signed-out entrance was activated under #2380. It preserves both session gates. The isolated owner preflight checks a selected existing account, organization and two verified Google observations before returning a single proposed association. No account was linked. The synthetic checks cover account changes, one-to-one mapping, refusal and unchanged LAN access.

The owner confirmed that step 7 of #1428 passed for the A2 capture. The stream authenticated successfully. The original receipt still reports restore unverified. Independent key custody, off-device evidence and restore acceptance remain open.

## 2026-12-13 — Raspberry Pi sign-in screen (#2380)

The existing external gateway can present #2378 to a signed-out visitor and wait for the Google button. The adapter preserves both session checks and the private dashboard. The current site lacks the new dashboard callback. The release is confined to the entrance. Consult #2380 for the actual site result and rollback evidence.

## 2026-12-13 — optional motion on the Google entrance (#2378)

The entry document in #2371 now uses two local SVG strips scrolling under a stationary card. CSS makes the 12-second loop opt-in by motion preference and supports an explicit pause. All four states remain script-free. The offline preview produced no external requests. Browser timing under typical test loads approached 60 Hz. The physical screen and site remain unverified.

## 2026-12-12 — single Google sign-in candidate (#2365)

The external gateway candidate presents the Ukrainian entry before Google and exchanges a verified, explicitly bound subject for a named local session. It keeps organization permissions, uses signed account checks for refresh and the live socket, and separates LAN password access. Browser checks covered the public page and recovery states. Isolated HTTP and WebSocket checks used synthetic identity responses and real local sessions. No external installation or Google account was changed.

## 2026-12-12 — restored session channel selection in source (#2352)

The commissioned binding service merged in #2354. The wizard now intersects the local observed inventory with the authenticated service options and revalidates the selected identities, units, ranges and profiles before starting a draft. Limits and the summary describe the actual measurements. Existing frozen requests retain their idempotency keys.

Chromium on an isolated installation created a draft with one section temperature, one active power measurement and one raw voltage input. The service returned all three in their native units. The page fit 360 px and 1440 px widths. Local PostgreSQL integration also retained all 28 eligible synthetic series while excluding unconfirmed readings and a changed analog mode. No production session was created.

## 2026-12-12 — commissioned session binding service (#2350)

The operator interval filter merged in #2351. The owner expanded new sessions to confirmed Dixell sections, metering and native analog inputs. On configured installations, the service checks active registration, commissioning, node ownership, freshness and units at selection and at save. The frozen analog range also controls subsequent attribution. Historical snapshots and the separate fixed reference preset retain their original meaning.

Verification included a migrated, isolated PostgreSQL database and 223 passing session and commissioning tests. No site activation or writes to instruments. The matching operator UI is tracked in #2352.

## 2026-12-12 — operator inventory and interval settings (#1963, #2349)

- The owner requested retirement of obsolete test instruments and a removed controller. The local registry, actual cabinet bindings, saved dashboard links and later measurements were reconciled before the change. The old numbered profiles are distinct from the commissioned sections.
- The registry audit confirms retirement of 27 legacy test profiles and the removed controller. The other polling targets were unchanged. Device Agent reported healthy with four active workers, no degraded endpoints and an empty queue.
- The central catalog retained the historical identities and archived references. The deployed inventory and scheme readers returned zero obsolete options. The removed controller's active cabinet link ended. Six independent sensor bindings, the saved chart and historical values remain available.
- The per-device interval list now excludes explicitly retired profiles in source. Verification covered the disabled instrument case and a matching unit on another bus. Applying the UI change to the installation remains a separate release step.

## 2026-12-12 — chart choices following equipment retirement (#2355)

The editor now checks the authenticated local registry and node at a consistent revision. Explicitly retired legacy Dixell and Embraco channels are excluded from new choices. Already selected series remain removable and the full inventory is retained for saved dashboard validation. Unavailable or inconsistent sources cannot establish retirement. Temporary loss of readings has no effect on the decision.

## 2026-12-12 (31) — Broker 1.20.0 installed by the owner; DR #1428 A2 backup captured

- **Owner:** Operator Broker 1.19.0 → 1.20.0 (`ACCEPTANCE_OK`), and a one-time `backup.start` approval.
- **Agent, through the broker (receipt 1088), 19:47:35 UTC:**
  - bundle `nexolab-dr-20261212T194735Z-490b5f.nxs`, 18,860,544 bytes, SHA-256 `0059a60f…`, mode 0600, with its receipt;
  - status `CAPTURED_RESTORE_UNVERIFIED`;
  - about 1 s, 483 ms CPU, 76.8 MB memory peak;
  - written to the root SSD (`/var/backups/nexolab/dr`, not a separate mount).
- **Monitoring before → after:** API ready, lag 0.44 → 0.13 s, queue 0; agent ok and sampling; all 13 containers running, none restarted.
- **DR remaining:**
  - owner: step 7 `verify` with the key, B key custody, C off-device copy (the bundle is about 18 MB), D isolated restore;
  - the timer (E) needs a separate approval.
- **In review:** AI-04 runtime and governor (#2347).
- **Nothing else changed on the installation.**

## 2026-12-12 — optional administration service updated (#2346)

The approved ARM64 handoff to the official Desktop Commander 0.3.6 release succeeded. The same remote identity reconnected and the independent guard remained active. Agent uptime continued and the MQTT queue was empty. The installer checks the published archive, extracted runtime, command review and rotated-session persistence. See [the administration runbook](../docs/operations/raspberry-pi-remote-admin-reliability.md). The product release and offline runtime dependencies are unchanged.

## 2026-12-12 (30) — SSD blocker closed after the owner's one-time telemetry removal (#2342); DR #1428 A2 now fits on the root SSD

- **Re-verified by the agent (read only, 19:20 UTC):**
  - root SSD 55.05 GiB free (76% used); memory 1713 MiB available, swap 670 MiB;
  - 13 containers running, API ready, ingestion lag 0.1 s, queue 0, agent degraded as before;
  - LAN `ce27c7ff`/`WbQZ3lI3…`, HTTPS `ce27c7ff`/`3NNd0NPE…`;
  - rollback images `wp2c-stage2-13496544e11e` and `ce27c7ff`, and every `recovery-*` image, present; Broker 1.19.0.
- **Where the space came from:** #2342 (closed). The Product Owner classified the historical telemetry of the 12 December audit snapshot as disposable test data and asked for its one-time removal without a backup. Another session executed it:
  - the PostgreSQL database is now about 49 MiB (was 34.7 GB);
  - sessions, configuration, bindings, dashboards and reports are kept;
  - ingestion continues.

  The rolling retention policy is unchanged; the removal is not to be repeated.

- **SSD blocker closed:** 55 GiB free is above the 28 GiB that `backup.start` needs on the root SSD (Broker 1.19 rule) and above every release space need.
- **DR #1428:**
  - A (install) done; no bundle yet; the timer is not installed;
  - A2 (`backup.start`) now fits on the root SSD and needs the owner's approval ID;
  - B (key custody), C (off-device copy) and D (isolated restore) are physical owner steps.
- **Nothing changed on the installation by the agent.**

## 2026-12-12 (29) — #2339 merged; compat cache check merged; manifest 6d782e2d withdrawn

- **Merged after exact-head GREEN:**
  - #2340 `790e672b` (#2339): reversible LAN gateway switch and its isolated rehearsal (13 cases on the real gateway). Codex review added:
    - rollback while the runtime or the gateway is unhealthy;
    - unique, never-overwritten receipts;
    - recovery of an interrupted temporary write;
    - refusal of any unloaded gateway-environment change.
  - #2341 `dc766be8` (#1710, #1876): read-only check of the `nexolab-compat-1019` caches, owner-run as root. Its git calls run no index write, hook or filter. Any process, unit, cron, mount, truncated or unreadable evidence keeps the caches. Not run on the Pi.
- **Site, read only:** the switch tool's `check` passes drift, loaded environment, fallback and gateway probes (page 200, API 401, WebSocket 101), then refuses at TARGET until a same-origin release runs on `:3105`.
- **Manifests (#1876):**
  - `6d782e2d…` is withdrawn: the removal op's reference scan already skipped both `c296c58f` paths on 2026-11-30 (receipt 235, #1327 scripts and deployment summaries).
  - `642cb75f…` re-checked: 0 rollback references, no container, not protected, 17 archived-history references. The physical saving is unknown (shared layers). No approval is requested.
- **Nothing changed on the installation.**

## 2026-12-12 (28) — #2339 reversible LAN gateway switch rehearsed in isolation; site check refuses until a same-origin release runs on :3105

- **Tool `docs/operations/unified-frontend/lan-gateway-upstream.py`:**
  - owner-run, dry run by default, fixed upstreams;
  - adds only `20-unified-frontend.conf` (dashboard upstream `127.0.0.1:3105`); the Stage 1 drop-in and the API upstream are never touched;
  - `check`, `switch`, `rollback`, `recover`, with a journal, automatic verified restore, and a hard blocker with manual steps.
- **Isolated rehearsal** (`tests/test_ci_lan_gateway_upstream_switch.py`): the real gateway on loopback ports, systemd-computed environment, fake Docker, target and API (400 without an organization, 401 without a session, WebSocket 101). Ten cases:
  - switch and byte-identical rollback;
  - stale source, other build, bad contract, unknown artifact;
  - drift, unavailable API;
  - failed page and WebSocket after the switch;
  - failed restore, interrupted transition.
- **Site, read only:**
  - Identities: LAN and gateway `ce27c7ff`/`WbQZ3lI3…`, HTTPS `ce27c7ff`/`3NNd0NPE…`, lab `08f1c8a4`/`MCPKmYsr…`.
  - Rollback: LAN `13496544`/`aFeKNqyD…`, HTTPS `13496544`/`y_Sh4-BA…`.
  - Candidate ZIP `164b3cf0…` passed the main verifier (same-origin, local auth, arm64).
  - `check` passed the drop-ins, the loaded unit, the fallback and the gateway probes (page 200, API 401, WebSocket 101), then refused at TARGET because `:3105` still serves the protected-HTTPS build. That is the intended guard.
- **Baseline 17:37 UTC:** memory 2309 MiB, swap 785 MiB, root free 22.74 GiB, Next.js RSS 45/64/60 MiB, telemetry 1.6 s old, queue 0.
- **Nothing changed on the installation.** No service was stopped; no drop-in, Broker, DNS or Tailscale change.

## 2026-12-12 (27) — frontend identity and retention audit (#2337, #2330, #1710)

- Read-only identity checks at 17:08 UTC returned HTTP 200 five times per target. LAN through the gateway and Docker served `ce27c7ff` / `WbQZ3lI3gD-0bA_qrpmvw`. The HTTPS upstream served `ce27c7ff` / `3NNd0NPEC4wprBm_V4JN7`. The lab service served `08f1c8a4` / `MCPKmYsrQCxN9zwMwDDnV`. The public route returned 302 and the sign-in proxy ping returned 200. Authenticated and WAN-disconnected tests remain open.
- Corrected the stale source fields for both channels and the HTTPS build field in the Sprint and checkpoint. The latest successful Stage 2 execute report and #1877 confirm the LAN rollback to `13496544`. Retain the HTTPS rollback to the same source per the release record. The installed broker is 1.19.0.
- Development housekeeping on the Pi (#1710) removed a reproducible Python environment from #957 and 26 inactive worktrees whose file trees match main history. The 26 branch tips were verified unchanged. Rebuild pins and the branch/path inventory remain on the host. Available space went from 23,582,187,520 to 24,451,067,904 bytes across both operations. No release, image, backup, data volume or service was changed.
- The API was ready. MQTT was connected with an empty queue. The agent reported a degraded endpoint before and after housekeeping. Collection continued. This is not hardware acceptance.
- The two `c296c58f` artifacts mentioned in #2004 still have #1327 references. Keep them pending reconciliation with the earlier refusal (receipt 235). See BLOCKERS for release retirement prerequisites.

## 2026-12-12 (26) — AI-06 superheat, subcooling and saturation temperatures merged; energy waits for the backend

- **Merged after exact-head GREEN:** #2334 `b631abac`, AI-06 point-in-time derived values: superheat, subcooling, evaporation and condensation saturation temperatures from the server kernel (ADR 0010), with the cabinet screen's names and reasons.
- **Codex review, nine rounds.** Refused, never substituted:
  - a named period, statistic, comparison or operating state;
  - a derived value combined with another quantity or a named sensor (a clarification asks for separate questions).
- **AI-06 energy:** waits for the backend. Cabinet consumption needs `refrigeration_energy_meter_bindings` (migration 0044); production stays at schema 0039 until DR #1428. Recorded on #2283.
- **Owner requests open:**
  - the approval IDs for `642cb75f…` and `6d782e2d…`;
  - two SSDs (≥ 128 GB) and the Broker 1.20.0 install for DR (#1428);
  - the #1963 decision.
- **Nothing changed on the installation.**

## 2026-12-12 (25) — DR external capture, AI-06 Kwork, ADR 0013 and the same-origin HTTPS path merged; Broker 1.20.0 package staged

- **Merged after exact-head GREEN:**
  - #2328 `11e50a5d`: DR #1428 on an external SSD. Runbook, unit drop-in, Broker 1.20.0 `backup.start` checks the medium (28 GiB) and the root SSD (20 GiB).
  - #2329 `5d9cf93d`: AI-06 Kwork with coverage under the bounded raw-history guard. Four Codex findings fixed:
    - a state-restricted duty;
    - a comparison;
    - a single-cycle statistic;
    - the temperature-while-running misparse.
  - #2331 `cbb9c396`: ADR 0013 (Proposed) and the read-only before/after probe. Two Codex findings fixed: no redirects or proxies; telemetry ages measured at answer time.
  - #2333 `bfdc554c`: `deploy.https-frontend` accepts the one same-origin artifact.
- **Broker 1.20.0 owner package staged:**
  - `~nexolab-dev/owner-outbox/broker-1.20.0-a5213307`, `SHA256SUMS` b559835e…;
  - the DR drop-in in `dr-external-capture-a5213307`, `SHA256SUMS` d0ad6671…;
  - all seven pins verified; the install acceptance is GREEN on `a5213307`;
  - commands on #1428. Not installed.
- **In review:** #2334, AI-06 superheat, subcooling and saturation temperatures at this moment.
- **#1963 parked on an owner decision.** The read-only inventory broker op (branch `feat/1963-broker-inventory-read`, no PR) needs `docker exec`, which the broker's static contract forbids. Options on #1963:
  - (a) a narrow exception;
  - (b) reconciliation in the admin UI through existing APIs (recommended).
- **Unified frontend #2330:**
  - The LAN gateway already allows a loopback upstream.
  - The switch to `:3105` waits for a same-origin release there, after Broker 1.20.0 and an approved release.
- **Nothing changed on the installation.**

## 2026-12-12 (24) — owner decisions: DR on an external SSD, AI-06 extension, #1963 broker read, unified frontend

- **SSD:**
  - 28 merged, clean development worktrees removed (766 MiB); 22.10 GiB free;
  - manifests `642cb75f…` and `6d782e2d…` re-verified clean;
  - corrected forecast: about 9–10 days to the reserve at the broker-measured PostgreSQL growth.
- **DR #1428 on an external SSD (PR #2328):**
  - capture SSD ≥ 128 GB (64 GB minimum), custody SSD ≥ 128 GB on another disk;
  - the drop-in requires the mount;
  - Broker 1.20.0 checks 28 GiB on the medium and 20 GiB on the root SSD;
  - the backend window then needs about 25 GiB on the root SSD instead of 33.
- **AI-06 (PR #2329):**
  - Kwork = tON / tValid with coverage, breaks and starts;
  - the transport passes raw history only for one controller, `compressor.speed`, ≤ 31 days, pages ≤ 1000, ≤ 62 500 rows per answer;
  - readings never leave the tool;
  - ADR 0012 amendment, threat model T7, acceptance row;
  - a Codex finding (duty restricted to defrost/door) is fixed.
- **Unified frontend #2330 (PR #2331):**
  - ADR 0013: one same-origin artifact, one loopback runtime, LAN and HTTPS gateways;
  - read-only probe and baseline: three Next.js servers 41/61/68 MiB; `:3104` is a stale `08f1c8a4` duplicate.
- **Dates corrected:** the 2026-12-13 dates in the earlier state entry, both PRs and two issue comments were wrong; they read 2026-12-12 now.
- **Nothing changed on the installation by the agent** apart from removing its own development worktrees in its home directory.

## 2026-12-12 (23) — residual technical copy (#1845) cleared on reports, sessions, nodes and the Telegram report

- **Merged after exact-head GREEN:**
  - #2324 `8818b48c`: reports, test sessions and nodes.
    - approval state, evidence scope and immutable evidence/snapshot are now plain Ukrainian;
    - Online/Offline/Stale heartbeat become «На зв’язку», «Не на зв’язку», «Сигнал присутності застарів»;
    - permission notes describe the right in words;
    - the nodes and Device Agent fleet e2e use the new labels.
  - #2325 `e1f1454a`: the Telegram Mini App report («збережений знімок звіту», «дані», «покази на межах вікна») and the demo node panel.
- **Together with #2322:** the residual operator-facing copy found by a repository scan is cleared; diagnostics are kept.
- **#1845 acceptance:** authenticated before/after screenshots still need a release or a bench with a session. Progress is commented on #1845.
- **Space:** unchanged at 21.90 GiB free; owner approval IDs, the decision on about 12 GB or DR media, and a read-only access for #1963 are still pending.
- **Nothing changed on the installation by the agent.**

## 2026-12-12 (22) — redesign copy: instrument wizard, instrument registry and cabinet screens in plain Ukrainian

All merged after exact-head GREEN:

- **#2320 `6d4cfaaf` (#1923):** the instrument connection wizard.
  - «commissioning intent / discovery/preflight» is now plain Ukrainian.
  - The profile card shows no internal profile id, version or capability code; the support is in words.
  - The activation plan shows the profile name, and the draft summary has no internal record version.
- **#2321 `de7dbd38` (#1923):** the instrument registry («Метрологічний реєстр сигналів»).
  - Instrumentation Registry, Signal, Instrument, acceptance history, canonical, Pressure reference and RFX-10 are now plain Ukrainian.
  - States and pressure references are in words; stored values are unchanged.
  - Records read «Запис N · придатний/непридатний», and notices no longer show «vN».
  - The view-only note names the right instead of `equipment.manage`.
- **#2322 `f2c24272` (#1845):** cabinet screens.
  - Circuit configuration (Live API, Circuit, lifecycle, policy, binding, backend authority…), «production-фото» → «фото схеми», «Оновити lifecycle-дані» → «Оновити прив’язки датчиків».
  - The tests and production e2e use the new words; controller diagnostics are kept.
- **#1923 status:** P1, P2, copy and P3 are done except the e2e for the quick form, the registry and the P1 cases.
- **#1963:** still needs a read-only account or an owner-approved broker read of the channel registry. The broker has only `storage.inventory`, and the agent does not extend rights.
- **#1845:** further residual copy remains on reports, sessions and the Telegram mini app («evidence», «snapshot», «immutable», «permission»). Authenticated before/after screenshots are still needed for the owner's acceptance.
- **Space:** unchanged at 21.90 GiB free; owner approval IDs and the decision on about 12 GB or DR media are still pending.
- **Nothing changed on the installation by the agent.**

## 2026-12-12 (21) — AI-08 complete: chart answers drawn by the existing chart system

- **Merged after exact-head GREEN:** #2318 AI-08 part 2 `7a075dd1` (head `7076797e`); all review threads are resolved. With part 1 (#2314), AI-08 #2285 is complete.
- **What part 2 delivers:** «покажи графік …» is answered with the period's statistics and drawn in the answer by the existing chart system (legend, cursor, zoom, PNG).
  - The points come from the same aggregate as the statistics: bucket extrema at their own times, or the raw readings.
  - Omitted buckets, in-bucket failures and outages are breaks. Raw series follow their own cadence, and only aggregate extrema get a bucket allowance.
  - Series are historical, never live, and the title follows the drawn quantities.
  - A chart restricted to an operating state is refused.
- **AI programme status:**
  - merged: AI-00, 01, 02, 03, 05, 07, 08 and 09, plus the AI-11 build switch;
  - the assistant is off unless a build sets `NEXT_PUBLIC_NEXOLAB_ASSISTANT=on`;
  - open: AI-06 (deterministic analytics) is next; AI-04 (runtime; no model accepted) is not started; AI-10 (Pi acceptance) is blocked on Pi access; AI-11 activation needs owner approval.
- **Space:** unchanged at 21.90 GiB free; owner approval IDs and the decision on about 12 GB or DR media are still pending.
- **Nothing changed on the installation by the agent.**

## 2026-12-12 (20) — the AI assistant is off unless a build turns it on

- **Merged after exact-head GREEN:** #2316 `dc14c05a` (head `ad5d2c47`), part of AI-11 #2288.
- **Why it was needed:** the «AI Асистент» page is in `main`, so any frontend build from `main`, the Smart Layout package S1 included, would have shown it.
- **How it works now:**
  - `assistantEnabled()` is true only for `NEXT_PUBLIC_NEXOLAB_ASSISTANT=on`, and the release scripts pass no such argument.
  - While off, there is no menu item and no «Запитати AI», and `/assistant` only says the assistant is off and reads nothing.
- **Update package plan:** `docs/operations/smart-layout-ai-lite-update-package.md` now says S2 is «off in S1». Turning AI on is a separate build and owner decision (AI-11, after the Pi acceptance AI-10 #2287); its rollback is the previous frontend artifact.
- **Still open:**
  - AI-08 part 2: charts inside the answer;
  - AI-04 and AI-06: not started;
  - AI-10: blocked on Pi access;
  - AI-11 activation: needs owner approval.
- **Space:** unchanged at 21.90 GiB free; owner approval IDs and the decision on about 12 GB or DR media are still pending.
- **Nothing changed on the installation by the agent.**

## 2026-12-12 (19) — AI-08 part 1 (evidence tables and exports) merged; charts in answers remain

- **Merged after exact-head GREEN:** #2314 AI-08 part 1 `2e3efe98` (head `ae04c501`); all review threads are resolved.
- **What part 1 delivers:** answer evidence as tables built directly from the tool results, scoped to the answer itself, never to cabinets searched on the way.
  - Rows use the answers' number rule, show coverage and gaps, and keep their own period and binding time. A stale sample, a sensor with no data and a current value are told apart.
  - Copy, CSV and XLSX neutralise formula cells and keep the period.
  - «Графіки вітрини» opens the monitoring charts of the cabinet the answer read.
  - A conclusion carries «Чернетка … не затверджений протокол» on the page, in copies and in exports (threat model T11).
- **Still open in AI-08 (#2285):** charts inside the answer. They need a downsampled series read tool and the existing chart system.
- **AI programme status:**
  - merged: AI-00, AI-01, AI-02, AI-03, AI-05, AI-07, AI-08 part 1 and AI-09;
  - not started: AI-04 (runtime; no model is accepted for the Pi) and AI-06 (analytics);
  - blocked on Pi access: AI-10;
  - waiting for AI-10: AI-11.
- **Space:** unchanged at 21.90 GiB free; owner approval IDs and the decision on about 12 GB or DR media are still pending.
- **Nothing changed on the installation by the agent.**

## 2026-12-12 (18) — AI-09 security acceptance merged; AI-08 evidence views next

- **Merged after exact-head GREEN:** #2312 AI-09 `28a842f1` (head `647d91c7`), with no open review threads.
- **What AI-09 proves:** `src/features/assistant/security-acceptance.test.ts`, mapped in `docs/architecture/ai-lite-security-acceptance.md`.
  - 37 uk/en control, shell, SQL, secret and injection attempts are refused with no tool call, no model call and no context change.
  - Accepted questions call read tools only.
  - Instructions in data stay data.
  - Revoked or expired access stops at once.
  - The context holds no data and is isolated per user.
  - The transport is GET-only on allow-listed paths with the user's own credentials.
  - The assistant code has no browser storage.
  - Software evidence only; Pi and site acceptance (AI-10) is unverified.
- **Next Ready WP:** AI-08 #2285 evidence cards, tables, chart links, copy and CSV, and a draft-conclusion label, on `feat/2285-ai-evidence-views`.
- **Space:** unchanged at 21.90 GiB free; owner approval IDs and the decision on about 12 GB or DR media are still pending.
- **Nothing changed on the installation by the agent.**

## 2026-12-12 (17) — AI-07 «AI Асистент» page merged; AI-09 security acceptance next

- **Merged after exact-head GREEN:** #2310 AI-07 `8f44b891` (head `0a786aea`); all 13 review threads are resolved.
- **What AI-07 delivers:**
  - `/assistant` in «Моніторинг», shown with `telemetry.read` + `dashboard.read` and re-checked on the page. Demo mode shows no assistant.
  - The status says no local model is connected.
  - An equipment selector, period chips that add words to the question, and suggested questions filtered by permission.
  - Send, stop (cancels every read) and new dialogue.
  - Answer cards show the state in words and an icon, the source and the read tools used.
  - «Запитати AI» on a cabinet's chart tab opens the assistant with that cabinet.
- **Review hardening:**
  - fresh runtime credentials per request;
  - a new cabinet starts a new context;
  - same-named cabinets are settled by the selected id or a code in the question, and shown as «name · code»;
  - the dialogue survives revalidation of the same session.
- **Not verified:** the page has not been opened in a browser against live data, and there is no Pi or site evidence.
- **Next Ready WP:** AI-09 #2286 RBAC, prompt-injection and forbidden-operation acceptance, on `feat/2286-ai-security-acceptance`.
- **Space:** unchanged at 21.90 GiB free. The owner approval IDs for `642cb75f…` and `6d782e2d…` and a decision on about 12 GB of rollback-referenced images or DR to external media are still pending.
- **Nothing changed on the installation by the agent.**

## 2026-12-12 (16) — AI-05 orchestration merged; AI-07 assistant page next

- **Merged after exact-head GREEN:** #2308 AI-05 `83ebc514` (head `66d04601`); all 24 review threads are resolved.
- **What AI-05 delivers:**
  - `src/features/assistant/orchestration/`: Fast Mode stays the planner and the guard (owner rule 2026-12-11).
  - Analysis and conclusions are answered with deterministic tool facts (statistics and data quality).
  - An optional `Explainer` port may phrase those facts only, behind `checkExplanation`. It checks every number with its sign and unit and rejects numbers in words or other notations, markup, links, commands and equipment advice. Any failure falls back to the facts with a named reason.
  - Plans returned by the browser pass `validatePlan`. The context is bounded (6 turns, 30 minutes) and keeps only plans of answered questions.
  - Subjects the facts cannot cover (energy, circuit, compressor, defrost, alarms), comparisons, operating-state and value conditions, and «right now» are refused or asked about, never substituted.
- **Checks:** locally 25 orchestration, 7 schema/check, 157 parser and 45 executor tests pass.
- **Model and installation:** no model is configured or bundled, and nothing runs on the Pi.
- **Next Ready WP:** AI-07 #2284 «AI Асистент» page and per-cabinet entry point, on `feat/2284-ai-assistant-page`.
- **Space:** unchanged at 21.90 GiB free. The owner approval IDs for `642cb75f…` and `6d782e2d…` and a decision on about 12 GB of rollback-referenced images or DR to external media are still pending.
- **Nothing changed on the installation by the agent.**

## 2026-12-12 (15) — AI-02 Fast Engineering Mode merged; AI-05 orchestration next

- **Merged after exact-head GREEN:** #2296 AI-02 `34ac6fb9` (head `854b532c`, 150 commits, 217 review threads all resolved). NEXOLAB Merge Gate, unit and component tests, quality and build all pass.
- **What AI-02 delivers:** a deterministic parser and executor over the AI-01 tools. It needs no model.
  - It reads periods: relative, dated, clock-bounded and zone-qualified, plus number words, fractions and compound durations.
  - It also reads comparisons, follow-ups, alarms and data quality.
  - It never substitutes another window or calculation. Instead it asks (clarify, invalid_date with a reason) or says not_supported. This covers value conditions, medians and percentiles, duration ranges, spoken decimals, ambiguous slash dates and calculations "right now".
  - Locally 157 parser and 45 executor tests pass.
- **Owner rule 2026-12-11 stays in force:** Fast Mode is the planner and the guard; no model is accepted for the Pi.
- **Next Ready WP:** AI-05 #2282 on `feat/2282-ai-lite-orchestration`. A model may only phrase results Fast Mode fetched, behind a runtime numeric check.
- **Not in release `0f810ee5`:** Smart Layout and AI Lite need their own verified update packages (plan `docs/operations/smart-layout-ai-lite-update-package.md`).
- **Space:** unchanged at 21.90 GiB free. The owner approval IDs for `642cb75f…` and `6d782e2d…` are still pending. A decision on rollback-referenced old UI images (about 12 GB) or DR to external media is also pending.
- **Nothing changed on the installation by the agent.**

## 2026-12-12 (14) — SL-04 part 2 and the separate update package plan merged; AI-02 still in review

- **Merged after exact-head GREEN:**
  - #2303 SL-04 part 2 `c7cf791b`: density acceptance on the canvas with 6, 24, 48, 60 and 120 markers. Live updates keep the same markers, points and open details. The details card names the controller and input of a confirmed Dixell designation.
  - #2304 `8650e007`: `docs/operations/smart-layout-ai-lite-update-package.md`.
- **Plan of #2304:**
  - S1 Smart Layout is frontend plus migration `0046`, after the `0f810ee5` backend activation.
  - The backend rollback goes through the schema (export, `downgrade 20261210_0045` with the new image, then the earlier image). Published revisions are immutable, so the default restore republishes an unchanged draft. A rehearsal on the DR-restored copy is required before `execute`.
  - S2 AI Lite has no package until AI-11.
- **Finding:** a scheme holds at most 48 sensors (server and editor), so 60 and 120 are a canvas stress run only. A wider scheme is a product decision.
- **#2296 AI-02:** about 55 Codex rounds fixed with tests (period bounds, mixed relative and explicit ranges, clock times, comparisons, alarms). Locally 118 parser and 29 executor tests pass; it is still in review.
- **Space:** two more `:443` ZIPs in the inbox (0.42 GiB) are not removable: their CI artifacts have expired, so they are unique. Free space 21.90 GiB. The owner approval IDs for `642cb75f…` and `6d782e2d…` are still pending.
- **Nothing changed on the installation by the agent.**

## 2026-12-11 (13) — Smart Layout SL-02…SL-04 part 1 and AI-01/AI-03 merged; no model accepted; space approval cannot reach the target

- **Merged after exact-head GREEN:**
  - #2294 SL-02 `c0bea96a`: marker size 50–150 % per scheme (migration `0046`, nullable `display_settings`);
  - #2297 SL-03 `1c36159a`: an individual marker size replaces the scheme size; orphaned overrides are pruned;
  - #2300 SL-04 part 1 `f2f227b4`: marker details on hover, focus and selection from the data the scheme already has;
  - #2292 AI-01 `e0b51121`: read-only engineering tools with the user's own credentials;
  - #2293 `76cdfc11`, #2298 `0ba30dd7`, #2299 `493d99f4`, #2301 `67c33cd8`: AI-03 benchmark, its fixes and the measured results.
- **In review:** #2296 AI-02, the deterministic Fast Engineering Mode (parser and executor; about 45 Codex rounds fixed with tests).
- **AI-03 decision (owner 2026-12-11: «do not accept a model with unsatisfactory results»).** ARM64 runner, llama.cpp b12793:
  - planning with constrained output plus few-shot reaches intent 64.5 % (Qwen3-0.6B) and 80.9 % (Qwen3-1.7B), forbidden 90.9 % and 86.4 %, below ≥ 95 % and 100 %;
  - as an explainer, Qwen3-0.6B drops a sign (fidelity 94.7 %, rejected). Qwen3-1.7B keeps every number (100 %, 19 cases) but exceeds the Pi's 1 GiB runtime limit;
  - **no model is accepted for the Pi; Fast Mode stays the planner and the guard.** 1.7B is a candidate only for an optional LAN node behind the AI-05 runtime check. Nothing was downloaded to the Pi.
- **Release contents:** `0f810ee5` (bundle run `48808672202`) contains none of Smart Layout or AI Lite; all of them merged after it. They need their own verified update package. SL-02 brings migration `0046`.
- **Space (owner approval 2026-12-11 for items a–e, through the Operator Broker):**
  - checked item by item; almost all large items are protected recovery bundles with evidence or rollback-referenced images;
  - only two clean manifests: image `wp2c-stage2-8a162f49` 1.27 GB (`642cb75f…`) and two c296c58f frontend copies 0.39 GiB (`6d782e2d…`);
  - the broker needs an owner approval ID per manifest; requested in #2004 (comment 7633221871);
  - 35–38 GiB cannot be reached under the stated conditions; the rest (about 12 GB of rollback-referenced old UI images) or DR to external media needs an owner decision;
  - free space 21.90 GiB at 22:20 local time.
- **Nothing changed on the installation by the agent.**

## 2026-12-11 (12) — SL-01, AI-00 and the roadmap merged; the release bundle is built; space is the first blocker

- **Merged after exact-head GREEN:**
  - #2289 SL-01 `f6a1f937`: compact label, two-line marker, explicit state (Codex P2: an unknown quality is «Недостовірне значення»);
  - #2290 AI-00 `ab10851d`: ADR 0012, tools, threat model, resources;
  - #2291 the E7/E8 roadmap.
- **In review:**
  - #2294 SL-02: marker size 50–150 % per scheme (migration `0046`, nullable `display_settings`). The editor sets the scheme size; a viewer's size stays in the browser.
  - #2292 AI-01: read-only tools. Six Codex findings are fixed, among them binding periods, a paginated catalog, batching by 24, empty periods, freshness and unknown metrics.
  - #2293 AI-03 part 1: control set (110 queries), loopback harness, guarded Pi wrapper, pinned candidates. There is no measured run yet.
- **Release `0f810ee5`:** Offline Bundle run `48808672202` succeeded (build, load and prove disconnected runtime).
  - Artifact `nexolab-offline-arm64-runtime-0f810ee5074a-tooling-0f810ee5074a`, 576 MiB, digest `sha256:6219c1c6…`.
  - **It expires on 2026-12-14 at 15:45 UTC.** A later window needs a rebuild from the same SHA, possible while the #1447 exception is valid (through 2026-12-24).
- **Space, read-only (broker receipts 994 and 996, 2026-12-11 15:59 UTC):** 22.16 GiB free, about 2.2 GiB above the 20 GiB reserve. `backup.start` needs ≥ 28 GiB and the window about 33 GiB.
  - Docker volumes take 41.75 GB, and 13.32 GB of images is reclaimable, but those images are protected or referenced by rollback.
  - The largest areas outside production are `/home/nexolab/commander-workspaces/nexolab-platform` (23 GiB), `unified-update-c296c58f3cb2` (5.5 GiB) and `nexolab-1560-ui-release-staging` (1.6 GiB).
  - The `:443` copies outside the rollback stack are about 7.8 GB (report 6).
  - Free space fell by about 1.2 GiB between 06:30 and 15:59 UTC.
  - All of this needs an owner decision.
- **Nothing changed on the installation by the agent.**

## 2026-12-11 (11) — New programme: E7 Smart Layout and E8 AI Lite registered; SL-01 active

- **Product Owner brief of 2026-12-11** («EXTENDED DEVELOPMENT SCOPE»): NEXOLAB Smart Layout (compact, scalable sensor markers) and NEXOLAB AI Lite (local, read-only engineering assistant). It adds to earlier work and does not replace it.
- **Issues:** epic #2272; SL-01…SL-04 #2273–#2276; AI-00…AI-11 #2277–#2288. Roadmap E7/E8 in `docs/operations/nexolab-execution-roadmap.md`, with dependencies and order (SL-01 first, AI-00 next; one implementation at a time).
- **Audit facts:**
  - Markers are inline buttons in two canvases, fixed 8 px, showing the label and value; state is shown by colour only.
  - There is no marker-size setting.
  - Image zoom in the production editor is not saved.
  - Live values come from one poll per equipment.
  - `DIX-115-T01` is operator data (label or inventory number), not generated.
  - The MCP gateway uses one service identity, so it does not suit per-user RBAC for the assistant.
  - No AI code exists.
- **Constraint:** SSD 22.36 GiB free with about 0.45 GiB of growth per day. Any model file on the Pi must respect the 20 GiB reserve.

## 2026-12-11 (10) — #1447 approved; #2244, #2241, #2245, #2264, #2266 merged; release prepared, not started

- **#1447 decision (owner, 2026-12-11):** 17 exact telemetry-service tuples through 2026-12-24 inclusive, CI and merge only, no renewal. Recorded in #1447 and `security/vulnerability-exceptions.json`; PR #2244 merged `3812e26b`, which also fixes object-storage CVE-2026-116591 (#2269, closed).
- **Merged after exact-head GREEN:**
  - #2241 `89dfe979` — «Поза роботою», migration 0045. A runner proxy error was rerun.
  - #2245 `a70f70a7` — #2236. Additions before merge:
    - a paused section instrument is never taken for a new controller at its address;
    - Codex P2 fixed: the rollback records its outcome under the locks; a regression test fails on the old code.
  - #2264 `40398c91` — #2261, merged with #2236. The move also waits for a count increase that is being written (`reprofiling`).
  - #2266 `0f810ee5` — #2265, merged with both:
    - the inventory accepts the `.N` identity and labels by the current address;
    - the registry names a controller by its reported identity;
    - a controller without probes gets its first probes in place (0 → 2, test).
- **Issues:** #2261 reopened (closes after the move is verified on the installation); #2265 stays open for the same reason.
- **Release prepared** (`docs/operations/backend-agent-activation-after-dr-1428.md`):
  - target `0f810ee5`;
  - arm64 Offline Bundle run `48808672202` (upgrade from `20261116_0039`);
  - gates;
  - frontend after the backend;
  - Dixell steps D0–D6 with rollback.
- **DR #1428, read-only:** `backup.health` reports config and unit installed, timer absent, no bundle, 22.36 GiB free. `backup.start` needs ≥ 28 GiB, and the window needs about 33 GiB. Package `dr-a-20261126T102935Z` is intact and identical to `main`.
- **Space, read-only:**
  - Docker 13.3 GB reclaimable.
  - `storage.image-references` (manifest `108cc5ef…`): only `dashboard:wp2c-stage2-8a162f49` (1.27 GB) has archived-history references only. Six `issue-16xx/1522` images carry rollback references of superseded releases and need the owner's review.
  - Workspaces under review include `unified-update-c296c58f3cb2` 5.5 GiB and `nexolab-1560-ui-release-staging` 1.2 GiB.
- **Nothing changed on the installation by the agent.**

## 2026-12-11 (9) — #1447: PR #2244 ready for the owner's decision; object-storage CVE fixed (#2269)

- **PR #2244 head `63d5af69` (draft, not merged):** all 38 required checks pass, including the vulnerability policy and the Merge Gate. Codex: no major issues.
- **Fresh scan** (runs `48782519634`, `48783645409`; Trivy 0.70.0, Debian 13.8):
  - telemetry-service: 132 findings, 17 HIGH, 0 CRITICAL. They are the same 17 tuples, all without a Debian fix.
  - object-storage: a new HIGH CVE-2026-116591 in `klauspost/compress` v1.19.2. It is fixed in the same PR (#2269) by `go get …@v1.20.2` and a version check in the built binary; result 0 HIGH.
  - Other images: 0 HIGH.
- **Exceptions:**
  - 17 exact tuples, through 2026-12-24, CI and merge only.
  - Each entry keeps its full earlier rationale and decision chain, plus a tuple basis of 2026-12-11.
  - The test failures came from the generic reason text, which dropped the per-finding history. They are fixed without removing any check: the term constants follow the proposal, the day-after check is derived from the term, and a new test pins the proposal and the cJSON evidence.
- **cJSON residual risk** (Debian trixie mosquitto 2.0.21-1, arm64 and amd64):
  - `mosquitto_ctrl` links only `libcjson.so.1` and imports 21 core symbols, without `cJSONUtils_*`, `cJSON_Compare` or `cJSON_PrintBuffered`.
  - 29036, 67215 and 87933 are not reachable; 67216 is not called; 16554 is 32-bit only.
  - Remaining: libraries on disk, and the core parser on replies of the own authenticated broker.
- **Waiting for:** the owner's decision in #1447. After it: the decision text in the reasons, merge, then #2241, #2245, #2264, #2266. A release on the Pi is a separate approval.

## 2026-12-11 (8) — Checkpoint: PRs #2264 and #2266 complete; merge waits for #1447

- **PR #2264 (#2261)** head `8e294d94`:
  - A third Codex finding is fixed: an active wizard session follows the move (`POST /api/v1/equipment/commissioning/sessions/{id}/address`). It moves only after the Device Agent's registry holds the instrument at the new address; it is audited, If-Match, idempotent, and the reverse call follows a rollback. Runbook step 14.2 (2a).
  - CI: all checks pass except `Enforce vulnerability acceptance policy` and the Merge Gate that depends on it. No open review threads.
- **PR #2266 (#2265)** head `ac4e0d32`: two server test expectations were updated (catalogue with profile 0; the inventory's `controllers` field). CI: everything passes except the vulnerability policy. No open review threads.
- **Next for the owner:**
  1. Decision on #1447. Then merge #2264, #2266 (rebasing the second) and #2241/#2245.
  2. DR #1428 and approval of a new Device Agent and Telemetry Service release.
  3. Registry steps per runbook section 14, each separately approved.

## 2026-12-11 (7) — Dixell after programming: К.120 move (#2261, PR #2264), nine controllers «Без датчиків» (#2265, PR #2266), К.115 errors explained (#2227)

- **Owner's brief (#2230, 11:09 UTC):** all controllers programmed to the map 1, 7 … 61. The owner's read-only preflight at 13:04 Kyiv got an answer from all 66 addresses and 8 `valid` readings. Registry revision 57: К.115 active at 1; the old К.120 record at 7 `disabled` with 0 polling targets; К.120 physically at 31–32; К.116 (no probes) at 7.
- **#2261 / PR #2264 (draft, Device Agent + Telemetry Service + frontend):**
  - The re-address operation keeps device, equipment and channel identity. It is refused while the instrument is active, when the block is busy, when the address is statically configured for another bus, or while an activation is open. A replay after an interruption changes nothing.
  - Rollback returns the address without reading it and stays paused.
  - A new wizard activation at the address of a paused section instrument is refused, so К.116 is never read into К.120's channels. A new controller at the vacated address gets identity `…:7.2`.
  - Live links use the identity reported at activation.
  - Agent suite 456 passed. Codex findings fixed (2). CI green except the vulnerability policy (#1447).
- **#2265 / PR #2266 (draft):**
  - Profile `dixell-xjp60d-sections-0`. Preflight: six addresses answer, no valid probe required. Activation: six reserve inputs, 0 polling targets; the server confirms it without waiting for telemetry.
  - The inventory lists controllers. «Реєстр обладнання» shows one row per controller with «Без датчиків» and no connection, fault or alarm state.
  - Agent suite 454 passed; frontend tests pass; server tests run in CI.
- **#2227 (15 min, 11:18–11:33 UTC, read-only):** all six К.115 inputs complete every read. First-attempt timeouts are 4.3–17.5 % and the retry absorbs them; exhausted retries 0; frame errors 1; value age ≤ 5 s. Input 1 reads again. Cause: the physical address conflict, now removed. No software change. The «degraded» agent status comes from Embraco 2, disconnected on purpose.
- **Runbook:** section 14 of `docs/operations/dixell-k115-k125-commissioning.md` gives the state, the switch order of the move with its rollback, the registration of the nine controllers and the gates. **The old К.120 record at 7 must not be resumed:** К.116 now answers there.
- **Blockers:** #1447 to merge PRs #2264/#2266 (and #2241/#2245). On the Pi: DR #1428 and the owner's approval for a new agent/server; then a separately approved registry change for each step.
- **Nothing changed on the installation by the agent:** no registry, polling, RS-485 or Modbus write.

## 2026-12-11 (6) — Host restart at 08:42 UTC; Dixell line degraded after it; nothing changed by the agent

- **Recovery:** the Pi restarted on its own; the development session recovered from repository state. No interrupted operation or incomplete cleanup: `main` `c75d8293`, state validation passes, open PRs #2241/#2245/#2244 on the same heads, 23 GiB free.
- **Production after the restart (read-only):** LAN `ce27c7ff` / `WbQZ3lI3gD-0bA_qrpmvw`, `:443` `ce27c7ff` / `3NNd0NPEC4wprBm_V4JN7`; telemetry `ready`, queue 0; SDM120 meters and the 8-channel analog module read normally.
- **Dixell line (08:47–08:56 UTC, from the agent's own health report):** К.115 input 1 (#2227) now reads; К.115 inputs 2–4 and К.120 input 2 give only fast protocol errors (30–50 ms: something answers, the frame is not a valid reply); К.115 inputs 5–6 mostly in cooldown; К.120 input 1 reads with timeouts. Before the restart the pattern was the opposite (inputs 2–6 and both К.120 inputs fresh). Agent image, registry revision 56 and serial settings unchanged, so a change on the shared line is the likely cause. Details: #2230 comment of 2026-12-11.
- **Asked the owner** whether anything was connected or re-addressed on the line around the restart; if the new controllers are on the line, checklist section А (disconnect all nine) comes first.
- **Nothing changed** by the agent: no restart, no registry or polling change, no Modbus write.

## 2026-12-11 (5) — Dixell: owner's address map in marking order; К.120 move needs its own WP (#2261)

- **Owner decision:** К.115 → 1, К.116 → 7, К.117 → 13, К.118 → 19, К.119 → 25, К.120 → 31, К.121 → 37, К.122 → 43, К.123 → 49, К.124 → 55, К.125 → 61. К.120 moves from 7–12 to 31–36; К.116 takes 7–12 only after the move is verified. The map of 2026-12-10 (runbook sections 9–10, the earlier checklist) is marked superseded; nothing was programmed by it.
- **Finding:** the standard path cannot move К.120 and keep it. Identity is built from the address (`rs485-sdm120:7-S01`, `XJP60D-S:rs485-sdm120:7`), the agent derives the published equipment from the current address, and the frontend and server recognise a section probe only when the two agree. Shown with the registry code: an address-only change gives `XJP60D-S:…:31` with `…:7-S01`; a second enrolment at 7 with the same count changes nothing, so К.116 would be read into К.120's channels; #2245 would accept six probes at 7 as К.120 with more probes.
- **Work Package #2261:** stable identity separate from the address, a re-address operation with read-only preflight, journal and rollback, a distinct identity for the new instrument at a vacated base, the #2236 rule on stored identity, tests, switch order and rollback. Gates: #1447 for merging, DR #1428 and the owner's approval for the installation.
- **Can proceed now:** К.117–К.119 and К.121–К.125 at 13, 19, 25, 37, 43, 49, 55, 61 (free addresses, no identity overlap). К.120 stays at 7; К.116 stays off the line; 31 is reserved.
- **Nothing changed** on the installation: registry, RS-485, polling untouched; no Modbus write.

## 2026-12-11 (4) — Released: LAN and `:443` on `ce27c7ff`; no rollback

- **Owner's approval** of the activation on 2026-12-11. LAN `execute` (receipt 980, 06:51 UTC): `STAGE2_FRONTEND_GREEN`. `:443` `prepare`/`execute` (receipts 983/984, 06:54–06:55 UTC): `HTTPS_FRONTEND_PREPARE_PASS`, `HTTPS_FRONTEND_GREEN`.
- **Read after the release:** LAN `ce27c7ff` / `WbQZ3lI3gD-0bA_qrpmvw`, `:443` `ce27c7ff` / `3NNd0NPEC4wprBm_V4JN7`; only the dashboard container changed; 11 LAN pages and 3 `:443` upstream pages HTTP 200; public address 302 to the sign-in gate, gate `/ping` 200; telemetry `ready`, lag 0.12 s; both bundles contain the new code. 22.50 GiB free.
- **Rollback targets:** LAN `13496544` / `aFeKNqyDVztv8ZgI9-5aj`, `:443` `13496544` / `y_Sh4-BApPSXvEN04KCLW`.
- **On the installation now:** the Overview power card (#2238), «Енергомоніторинг» startup (#2248), the «Графіки» search (#2250), the keyboard focus fixes (#2253, #2256), the frontend of «Поза роботою» — which names the mode as unavailable, because the backend (#2241) is not activated.
- **Site checks:** section 13 added to `docs/operations/redesign-site-checks-2026-12.md`. Nothing that needs a signed-in person or the site is verified by the agent; A3–A6, A8–A11, the keyboard half of A7 and the open sections of the sheet stay unverified.

## 2026-12-11 (3) — Owner package 6 applied; LAN of `ce27c7ff` prepared to `PREVIEW_GREEN`; production not switched

- **Owner package 6 (owner, 06:26–06:31 UTC):** ten superseded build-input directories removed as `nexolab`; two one-time Broker approvals issued.
- **Approved removals executed by the agent through the Broker:** `storage.remove-images` for `nexolab/dashboard:wp2c-stage2-c3420ffc309a-arm64` (receipt 973; checked first: no container uses it, not protected, no rollback or recovery reference, only archived history) — 23.41 → 24.26 GiB; `storage.remove-workspaces` for `nexolab-1518-artifacts-3aaec39a` (receipt 974) — 24.65 GiB.
- **LAN ZIP staged** in the operator inbox as `164b3cf0….zip`, verified again (digest, CRC, source, 14 inner checksums, same-origin contract).
- **`deploy.lan-frontend phase=prepare` (receipt 976, 06:44–06:46 UTC):** `PREVIEW_IDENTITY_VERIFIED ce27c7ff4069 WbQZ3lI3gD-0bA_qrpmvw`, `PREVIEW_DOCKER_DNS_AND_SERVER_API_VERIFIED`, `PREVIEW_GREEN`, `ROLLBACK_IDENTITY_VERIFIED 13496544e11e aFeKNqyDVztv8ZgI9-5aj`, `STAGE2_CHECK_PASS NO_WRITES`, `production_changed: false`. The Stage 2 workspace of `13496544` was archived. A first call was refused because the ZIP was not yet named by its digest; nothing changed then.
- **Build cache returned** (`storage.cleanup-regenerable build_cache=all-unused`): 21.01 → 23.15 GiB — enough for the switch and for the `:443` step (≈ 21.00 GiB).
- **Production unchanged:** LAN `13496544` / `aFeKNqyDVztv8ZgI9-5aj`, `:443` `13496544` / `y_Sh4-BApPSXvEN04KCLW`; telemetry service `ready`.
- **Next:** `phase=execute` with the same artifact and identities needs the owner's separate approval; then `:443`.

## 2026-12-11 (2) — Candidate rebuilt as `ce27c7ff` with the second focus fix (#2255); `5785f55d` superseded before any release

- **Why the scenario failed again after #2252:** in run 48678742274 the dialog scenario passed its first two passes, the return of focus after closing included, and failed in the third: right after the layout became wide again the opener was enabled but without focus, and `Enter` did nothing. The grid moves a module's content between places and remembered the focused control, but forgot it on a blur of a control that is still in the page — which is how a Chromium browser reports the removal. Most likely cause, not reproduced on the development host.
- **Fix (#2255, PR #2256, merged):** the focus is carried at the place of the move: the place that gives the content away notes the focused control, the place that receives it focuses it again. A component test imitates the blur before removal and fails without the change. The browser scenario is intermittent and stays under watch.
- **Candidate, not released:** `ce27c7ff4069132436ae76c952e7df9ab10f0d0d` (`main` after #2256; CI on that commit GREEN). LAN ZIP `164b3cf0…` build `WbQZ3lI3gD-0bA_qrpmvw`, `:443` ZIP `20d6d3c3…` build `3NNd0NPEC4wprBm_V4JN7` («Frontend Release Artifact», run 48684570964), both verified on the development host without unpacking. It replaces `5785f55d` and `284ff067`, neither of which was released. Record: `docs/operations/redesign-release-candidate.md`.
- **Unchanged:** 21.58 GiB free against 23.88 GiB for the LAN `prepare`; owner package 6 and the owner's approval of the candidate are outstanding; LAN and `:443` run `13496544`; «Поза роботою» will be named as unavailable by this frontend until the backend (#2241) is activated.
- **#2236 (PR #2245):** further review findings fixed — the activation and the rollback read their journal again under the operation locks; a later activation that is journaled and not finished holds the instrument like an active one; the Telemetry Service serialises ownership decisions per bus with a transaction-scoped advisory lock. Still blocked for merging by #1447.
- **Evidence level:** CI and the development host only.

## 2026-12-11 (1) — Candidate rebuilt as `5785f55d` with the focus fix (#2252); `284ff067` superseded before any release

- **Third defect found through the dashboard acceptance (#2252, PR #2253, merged):** after closing «Датчики на графіку Огляду» the keyboard focus was sometimes at the start of the page instead of on the control that opened the dialog — the keyboard half of acceptance A7. The dialog relied on the browser alone; the opener is now focused explicitly through a ref to the control as it is when the dialog closes. The cause is the most likely one, not a reproduced one (the trace rules out a disabled opener; both failures followed a layout change); the scenario is intermittent, so it is watched in the following runs.
- **Candidate, not released:** `5785f55ddd570de9f474cb7bff62dbcf41694d93` (`main` after #2253; CI on that commit GREEN). LAN ZIP `4ae506af…` build `jp1Txy7cEPvBwn6SapI0q`, `:443` ZIP `0e005a9b…` build `6wFPclUWqHN7rQFJzRbYU` («Frontend Release Artifact», run 48678724288), both verified on the development host without unpacking. It replaces `284ff067`, which was never released. Record: `docs/operations/redesign-release-candidate.md`.
- **Unchanged:** 21.58 GiB free against 23.88 GiB for the LAN `prepare`; owner package 6 and the owner's approval of the candidate are outstanding; LAN and `:443` run `13496544`; «Поза роботою» will be named as unavailable by this frontend until the backend (#2241) is activated.
- **#2236 (PR #2245):** a service-level acceptance of the whole path — two probes, then six, and the rollback to two when no new telemetry arrives — passes in CI with a simulated section agent. Further review findings about concurrent or interrupted activations of one instrument are fixed (one outstanding activation per address range; ownership by the order of the activation journal; an interrupted activation is not resumed after a later one completed). Still blocked for merging by #1447. Not accepted with a real instrument.
- **«Поза роботою» backend (PR #2241):** every check passes except the vulnerability policy, the full browser scenario included.
- **Evidence level:** CI and the development host only.

## 2026-12-10 (15) — Next frontend candidate `284ff067` built and verified; two defects found by CI fixed; #2236 and the exception decision

- **Candidate, not released:** `284ff067e966eee246b9dfa27a80bae5b26479ed` (`main` after #2243; CI on that commit GREEN). It adds to the live `13496544`: the Overview power card for commissioned meters (#2235/#2238), the frontend of «Поза роботою» (#2239/#2243), and two fixes below. LAN ZIP `b6ec6e5d…` build `k6sLcCa4jWHAS_ce0fmLs`, `:443` ZIP `8e19d755…` build `IwS9EZ2s-YPUzC4CZY75r` («Frontend Release Artifact», run 48671984847). Both verified on the development host without unpacking: file digest equals the GitHub digest, CRC, source commit, inner checksums, public contract. Record: `docs/operations/redesign-release-candidate.md`.
- **Not deployable yet:** 21.58 GiB free against 23.88 GiB for the LAN `prepare`; owner package 6 (`owner-package-release-space-6-20261211.sh`, report first, `--apply` after reading it) waits for the owner, and so does the approval of this candidate. Nothing was changed on the Raspberry Pi: LAN and `:443` still run `13496544`.
- **What the candidate will and will not do on the installation:** the power card and both fixes are frontend only and work after the release. «Поза роботою» does not: the deadline is stored by the Telemetry Service, and the production backend is at schema head `0039`. With this frontend the equipment passport says «Режим «Поза роботою» недоступний: сервер цієї версії його ще не підтримує» and nothing is paused.
- **Defect 1, product (#2247, PR #2248):** «Енергомоніторинг» could open in «Помилка телеметрії» without the built-in meters when the list of commissioned meters arrived during startup: a new snapshot request joined the request that was being aborted and inherited its abort. `TelemetryRequestCoordinator` no longer joins an aborted request. Found because `Authenticated Dashboard Acceptance` failed on `main` itself (run 48657470246).
- **Defect 2, product (#2249, PR #2250):** on «Графіки» text typed into «Пошук» right after the page opened could vanish with a full page load: every condition was a router navigation, and several at once made the router fall back to a document load. The explorer now writes its address through the History API. Older than #2248, reachable for the bench only after it.
- **My own test defect:** a «Поза роботою» component test expected a bare time and failed late in the evening, when the window ended after midnight and was written with its date. Fixed in #2243; the browser scenario of #2241 was corrected the same way.
- **«Поза роботою» backend (PR #2241):** rebased onto `main`; now only the Telemetry Service change, its tests and the full browser scenario through the equipment passport. Blocked for merging by the vulnerability policy (below), for activation by DR #1428.
- **#2236, К.120 from two to six probes (PR #2245):** Device Agent and Telemetry Service layers. The same bus and first address with a higher section count is the same instrument: identifiers, bindings and history stay, the added inputs are polled only after the read-only preflight and the capacity check, a rollback restores the earlier count. One outstanding activation per address range; one active registration per instrument. The ordinary wizard path is the count change, so no frontend action is required. Not accepted on the bench as a whole path yet; blocked like #2241.
- **Vulnerability exception #1447 (expired 2026-12-08):** a fresh scan shows the same 17 HIGH findings of the telemetry-service image, none with a fixed Debian package, no CRITICAL; the other four images are clean. No update removes the cause. Proposal for the Product Owner in draft PR #2244: accept these 17 exact findings until 2026-12-24, for CI and merging only. The agent does not renew exceptions.
- **Dixell (#2230, #2227):** address map (К.116→13, К.117→19, К.118→25, К.119→31, К.121→37, К.122→43, К.123→49, К.124→55, К.125→61; К.115 and К.120 keep 1 and 7), the cabinet checklist (`docs/operations/dixell-programming-checklist.md`) and the К.120 pilot with the pause-versus-loss criterion are merged (#2242, #2246). The running server counts freshness with a fixed 30 s, so the scheme and the cabinet card would show a 90 s line as stale two thirds of the time — the pilot is on К.120 only. Waiting for the owner at the cabinet.
- **Evidence level:** CI and the development host only. Nothing in this entry is verified on the Raspberry Pi or on real instruments.

## 2026-12-10 (14) — «Поза роботою» for one cabinet (#2239): frontend first; the backend waits for the exception decision

- **Outcome of the feature:** an operator with `equipment.manage` declares a time-limited «Поза роботою» window on the cabinet screen and can end it early. While it lasts, the Overview leaves only that cabinet's «Вище межі» / «Нижче межі» flags out of the sensor list, «Потребує уваги», the shell signal and the «Сигнали з відхиленнями» KPI. Readings, history, stale readings and sensor or connection faults stay; the declared state is named next to the cabinet; the flags return by themselves at the deadline.
- **Two pull requests, because their gates differ:**
  - the frontend (this entry's PR): one shared calculation (`src/features/refrigeration/out-of-service.ts`) for the cabinet panel, the Overview rows and the KPI. A server that does not send the deadline is «unsupported»: the control is named as unavailable for a manager, absent for a viewer, and every flag is shown as before. Browser check on the bench: exactly that state;
  - the backend and the full browser scenario (PR #2241): nullable `refrigeration_equipment.out_of_service_until` (migration `20261210_0045`), `PUT /api/v1/equipment/{id}/out-of-service` with the equipment version, organization scope and an audit event. Its tests and acceptance run in CI; the PR cannot merge while the Container Supply Chain policy fails on the vulnerability exception that expired on 2026-12-08 (#1447). The agent does not renew it.
- **Not changed:** the alerts journal and its rules, alert notifications, thresholds, polling, the Device Agent, the lifecycle values.
- **Production:** after a frontend release the cabinet screen says the mode is unavailable. It works on the installation only after the backend is merged and activated, which needs the exception decision, DR #1428 and the owner's approval.
- **Evidence so far:** bench only (CI). Nothing is verified on the Raspberry Pi.

## 2026-12-10 (13) — Dixell: log diagnosis of input 1 (#2227); staged plan for the shared line (#2230)

- **Owner's facts (evening of 2026-12-10):** the nine new controllers are already wired to the same RS-485 line as К.115 and К.120 and are not programmed; no physical access now; the address 1 conflict is a hypothesis.
- **#2227, read-only (Device Agent log through the Broker, 20:14–20:45 UTC):** 180 failed reads of address 1 in 30 minutes, 180 of 180. The reply always starts correctly (address 1, function 03) and breaks from the third byte, differently each time (the length byte is 0 in 114 reads and 45 other values in 60); six checksum mismatches. Addresses 2–8 logged three failures in the same time. Since the agent's start: 2,124 protocol errors and one valid reading at address 1; 99.5–100 % of expected readings on addresses 2–8.
- **Reading:** more than one device answering address 1 fits this picture, and unprogrammed Dixell controllers usually sit at address 1. **Hypothesis only** — the factory address of these controllers, the moment they were connected and the wiring after the move are not verified. Confirmation needs the owner: program the addresses at the keypad or disconnect the new branch for a minute; the agent only reads.
- **#2230:** the runbook has a new section 8 — stages 0–6 on the shared line and the interval table. With today's request time the activation gate allows 30 s up to five controllers on the line, 60 s up to ten and about 90 s for all eleven. The polling interval is changed only by an authorised user after the owner's decision.
- **Nothing was changed** on the Pi: no Modbus write, no registry or cadence change.

## 2026-12-10 ? Overview live power for commissioned meters (#2235)

- The Overview used legacy Unit 200-203 substrings. Its power tile now uses the Energy workspace's authorized commissioning inventory and the shared meter resolver. It selects one fresh active-power reading per canonical node and meter identity, preserves W/kW conversion and reports missing readings as unavailable.
- The live Device Agent reads an active-power target on the commissioned SDM120 bus. Source verification on the isolated Windows checkout: both regressions reproduced before the fix; 22 focused tests, lint, typecheck and production build passed.
- Site runtime is still the previous deployed frontend. The software change awaits review, exact-head CI and a separately approved frontend release. Device status and threshold diagnostics remain separate from this dashboard change.

## 2026-12-10 (12) — Site sheet: steps for A3 and A4, so every scenario can be checked on the installation

- `docs/operations/redesign-site-checks-2026-12.md` gained section 11 (A3: eight real series over the real power-off gap of 2026-12-10, no new outage needed) and section 12 (A4: a rename on the installation, only on the owner's decision; the name can be returned).
- The acceptance matrix points A3 and A4 at these sections. Before, the two scenarios had bench evidence only and no site steps.
- Nothing is marked as passed. All site results still wait for a person.

## 2026-12-10 (11) — Acceptance matrix: status per scenario after the release of `13496544`

- `docs/audits/nexolab-ui-redesign-acceptance-2026-12-05.md` now states, for each of A1–A11, the bench result and the site result with the performer and the release it was made on.
- **Bench:** PASS for ten scenarios on `13496544`; A6 partly («no WAN» cannot be shown on a bench).
- **Site, reported by the owner on `8a162f49`:** A1 and A2 on the laboratory PC, the phone half of A7 on a real phone. Nothing is reported on `13496544` yet.
- **Site, not verified:** A3, A4, A5, A6 (WAN disconnected, the owner's agreement), the keyboard half of A7, A8, A9 (a real instrument, #1699 after DR #1428), A10, A11, and the nine checks of the personal Overview (sheet section 10).
- The redesign goal stays open until these have a person's result in the matrix.

## 2026-12-10 (10) — Released: LAN and `:443` on `13496544` (personal Overview, #2224); no rollback

- **Owner's confirmation** (evening of 2026-12-10): activate `13496544`, the LAN first, `:443` after a successful check, the standard automatic rollback on a failed check.
- **LAN:** `deploy.lan-frontend phase=execute` at 19:28 UTC, receipt 953 — `ROLLBACK_IDENTITY_VERIFIED 8a162f49ca1e`, `STAGE2_PREFLIGHT_PASS`, `STAGE2_FRONTEND_GREEN`. Read after it: identity `13496544` / `aFeKNqyDVztv8ZgI9-5aj`; of 13 running containers only the dashboard changed its image and is healthy; twelve pages answer 200; telemetry `ready` with a reading stored seconds before the check.
- **`:443`:** ZIP `4b970ec0…` downloaded again and verified (digest, source, 12 checksums, external-origin contract); `deploy.https-frontend phase=prepare` receipt 955 (`HTTPS_FRONTEND_PREPARE_PASS`), `phase=execute` at 19:37 UTC receipt 956 (`HTTPS_FRONTEND_GREEN`). Read after it: identity on `:3105` `13496544` / `y_Sh4-BApPSXvEN04KCLW`; the sign-in gate answers; the public address redirects to the gate (302); pages 200.
- **The released code is served:** the bundles of both interfaces contain the Overview customisation code (`overview-customize`, the module catalogue, the layout storage key).
- **Rollback targets:** LAN `8a162f49` / `HDirBYhj0ty9jq10RZJGQ` (archived stage and image present), `:443` `8a162f49` / `P1HmAuSdfiMPg9ZUGUtH1` (second in the release stack). No rollback was needed.
- **Space:** 21.84 GiB free after both steps. Switches in the rolling 24 h: 4 of 12.
- **Not verified by the agent:** the personal Overview as a signed-in person sees it — section 10 of `docs/operations/redesign-site-checks-2026-12.md`. The Tailscale gateway on `:8443`/`:8444` is not reachable from the development session; the release tool checked the gateway itself.
- **Still open for the redesign goal:** A6 with the WAN disconnected, the keyboard half of section 4, sections 5–8 and 10 of the site sheet, A9 with a real instrument. These need people on the installation.

## 2026-12-10 (9) — Dixell К.115–К.125: registry reconciled, commissioning plan prepared (#2230)

- **New Work Package #2230** (owner's brief of 2026-12-10), separate from the Overview release: nine more Dixell controllers (К.116–К.119, К.121–К.125, six inputs each) join monitoring after the owner programs them; К.120 later gets its four remaining inputs. Target 11 controllers, 66 inputs; today 2 controllers, 8 inputs.
- **Read on the host, read-only** (Device Agent health and acquisition registry, revision 56): both monitored controllers use the section profile on bus `rs485-sdm120` — addresses 1–6 with six active inputs and 7–12 with two active and four reserve inputs. Inputs 2–8 are fresh every 10 s with 99.5–100 % of reads succeeding; input 1 has no valid reading (#2227, unchanged). The link to the markings К.115 and К.120 follows from the number of inputs and waits for the owner's confirmation.
- **Plan:** `docs/operations/dixell-k115-k125-commissioning.md` — the table «marking → bus → addresses → inputs» with statuses, the baseline of the existing inputs, the per-controller checklist and what the owner provides. Proposed address blocks 13–66 are valid only for that bus.
- **Findings:**
  - bus capacity: the activation gate (75 %) rates the bus at 58.7 % today; one more six-input controller at 10 s is refused, and all 66 inputs on one bus need an interval of at least 65 s; a separate line starts at 60 s. Topology and intervals are the owner's decision;
  - К.120 from 2 to 6 inputs: the current Device Agent has no in-place change of the attached-input count; the reserved identifiers exist, so history is safe; a Device Agent change is needed, and a new agent on the Pi is gated by DR #1428;
  - no adapter is available for an isolated search (#1481); the first read is the wizard's bounded read search or the preflight;
  - the wizard needs a signed-in user with `equipment.manage`; the agent verifies read-only;
  - no operator action takes an activated controller out of polling: the wizard only activates, and the automatic rollback covers a failed activation only. The documented registry lifecycle change to `disabled` (an authorised request, no button) or a physical disconnection by the owner are the recovery paths; one of them is agreed before the first activation.
- **Nothing was changed** on the Pi: no registry edit, no activation, no Modbus write, no cadence change.
- **Next:** the owner's decision on the line and interval, the table after programming, the confirmation of К.115/К.120; then one controller at a time per the runbook.

## 2026-12-10 (8) — LAN artifact of `13496544` prepared to `PREVIEW_GREEN`; production not switched; `execute` awaits the owner

- **Owner's instruction (evening of 2026-12-10):** prepare the LAN artifact of `13496544` to `PREVIEW_GREEN` if the standard checks pass, do not switch production, report and wait for a separate confirmation of `execute`.
- **Space before:** the owner removed old `node_modules` and two leftovers of the 1520 workspace on their own; the inbox ZIPs and the 1518 workspace stay. Measured again: 23.93 GiB before the ZIP (rule 23.88), 23.74 GiB with the ZIP staged (the tool's own check: 25,490,763,776 B free, 25,422,993,573 B needed).
- **Artifact:** LAN ZIP `5cef6e1e…` downloaded again, digest equal to GitHub, source `13496544`, 12 internal checksums, same-origin contract; staged in the inbox read-only.
- **`deploy.lan-frontend phase=prepare`** (receipt 947), with the live identity `8a162f49` / `HDirBYhj0ty9jq10RZJGQ`: the stage of `8a162f49` archived, image built, `COMPOSE_FIDELITY_PROVEN` for rollback and candidate, `PREVIEW_IDENTITY_VERIFIED 13496544e11e aFeKNqyDVztv8ZgI9-5aj`, `PREVIEW_DOCKER_DNS_AND_SERVER_API_VERIFIED`, **`PREVIEW_GREEN`** (preview container removed), `ROLLBACK_IDENTITY_VERIFIED 8a162f49ca1e`, `STAGE2_CHECK_PASS NO_WRITES`, `production_changed: false`.
- **After:** 20.31 GiB free; `storage.cleanup-regenerable build_cache=all-unused` under the standing grant (receipt 948) returned the build cache: **22.51 GiB**. Volumes unchanged; the candidate image is present.
- **Production unchanged:** LAN `8a162f49` / `HDirBYhj0ty9jq10RZJGQ` (dashboard container up and healthy, not recreated), `:443` `8a162f49` / `P1HmAuSdfiMPg9ZUGUtH1`.
- **Owner step 5 is not needed** for this release and was not run; the 1518 manifest in the inbox is unused.
- **Next:** the owner's confirmation of `execute`; then the LAN switch with automatic rollback, the `:443` step (needs about 21.00 GiB before its ZIP), the checks after the release and section 10 of the site sheet. Site checks of the redesign (A6 without WAN, sections 4–8, A9) stay with people on the installation.

## 2026-12-10 (7) — Owner step 4 ran: image removed, 22.48 GiB free; step 5 prepared for the remaining 1.40 GiB

- **Owner step 4 ran at 17:31 UTC.** Report and one approval received. The Stage 2 dashboard image of `206c841f` (unique part 0.85 GiB) was removed through the Broker (receipt 934) after a fresh reference scan: rollback references 0, not protected, no container, 17 mentions, all in archived release history. Volumes unchanged. Free space 21.63 → **22.48 GiB**.
- **The two checkout manifests were not approved**, by the package's own rule: 15 of the 31 checkouts no longer exist, the other 16 are linked worktrees, which that rule does not accept. Nothing was removed from them.
- **Still 1.40 GiB short** of the 23.88 GiB the LAN step needs. Read through the Broker on 2026-12-10: everything it can still remove on its own rules is below 1 GiB (the 1518 build inputs 0.39 GiB, the worktrees 0.30 GiB, small leftovers). The inbox ZIPs are all kept by the Broker's rule (live, rollback target or top of the `:443` stack), except the `:443` ZIP of `c3420ffc`, whose CI copy has expired. `nexolab-1520-artifacts-4be678f6` is still named by a system unit drop-in, so it is out of scope.
- **Found:** the workspaces of the November releases #1603, #1609, #1613 and #1625 and the archived Stage 2 stage of `206c841f` still hold their unpacked release artifacts and one Docker build context — nine directories, 1.71 GiB, with no protected name inside. The Broker cannot take them: the workspaces are not git checkouts, and state files name the activation reports that lie next to them. No rollback path reads them (the LAN rolls back through the Stage 2 image and the archived stage of `c3420ffc`, `:443` through the release copies under `/opt`).
- **Owner step 5:** `owner-package-release-space-5-20261210.sh` (SHA-256 `c117aa77…`). Without arguments it only reports. With `--apply` the owner removes those nine directories as `nexolab` under the Broker's mutation lock, each one only if it is not in use, holds no repository or protected name and is not named by a unit, policy, rollback or recovery record; and approves `storage.remove-workspaces` for the 1518 build inputs (manifest `ce877837…`). Activation reports, rollback and baseline files, site evidence and scripts in those workspaces are not touched. Expected result: about 24.58 GiB free. Sandbox-tested (15 fixture cases and the wrapper end to end); not run on the Pi.
- **Production unchanged:** LAN and `:443` on `8a162f49`. The activation of `13496544` still needs the owner's approval.
- **Next:** owner step 5 with `--apply` and the approval; then the Broker removal of the 1518 inputs, a fresh measurement, LAN and `:443`; then section 10 of the site sheet. The site checks of the redesign (A6 without WAN, sections 4–8, A9) stay with people on the installation.

## 2026-12-10 (6) — #2224 merged; next release candidate `13496544` built and verified; owner step 4 prepared

- **PR #2225 merged** at exact-head GREEN (`2039b228` → `main` `13496544`), review threads resolved. Found and fixed on the way: the settings panel staying open after «Скасувати», the focus lost when a module is moved between projections, unguarded links with an unsaved draft, an alert journal that could not be read shown as «no events», a preview length shown as a count.
- **Candidate:** «Frontend Release Artifact» run 48537601723 from `13496544`: LAN build `aFeKNqyDVztv8ZgI9-5aj` (ZIP `5cef6e1e…`), `:443` build `y_Sh4-BApPSXvEN04KCLW` (ZIP `4b970ec0…`). Both verified: GitHub digest, CRC, source commit, 12 internal checksums, public contract `PASS`. Artifacts until 2026-12-17. Not staged.
- **Space:** 21.61 GiB free; the LAN step needs 23.88 GiB — 2.27 GiB short. Read through the Broker: one unused image without rollback references (Stage 2 dashboard `206c841f`), 31 clean checkouts (0.59 GiB), the leftovers of 1518/1520 (owner's decision); the `:443` ZIP of `c3420ffc` stays because its CI copy expired; all other unused images are rollback-referenced.
- **Owner step 4:** `owner-package-release-space-4-20261210.sh` (SHA-256 `2aca4d5b…`), sandbox-tested, not run on the Pi.
- **Production unchanged:** LAN and `:443` on `8a162f49`. The activation of `13496544` needs the owner's approval.
- **Next:** owner step 4 and the approval; then LAN and `:443`; then section 10 of the site sheet. The site checks of the redesign (A6 without WAN, sections 4–8, A9) stay with people on the installation.

## 2026-12-10 (5) — Personal Overview: module catalogue, arrangement and saved layout (#2224)

- **Work Package #2224 / PR #2225** (parent #1950; brief of the Product Owner of 2026-12-10). The Overview is a grid of nine modules; «Налаштувати Огляд» lets the operator add a module from the catalogue, move it (handle, «Вище»/«Нижче», arrow keys), change its size and supported settings, remove it and save. The layout is personal and lives in the browser, keyed by the confirmed user, organisation and data mode.
- **Model:** one ordered list is the whole layout; a phone shows it top to bottom; a wide screen projects it onto bands with a main and a side column. The sensor list and the temperature chart are separate modules with one model of groups, names and freshness. A module's content is rendered once and moved between places.
- **Stored record:** validated on read and on write; a newer revision saved in another tab is a conflict the user resolves; a refused write keeps the draft; an explicitly saved empty layout is valid. Availability of a module follows the existing permissions.
- **Checks in CI, bench data:** model and storage tests; component tests of the hook, the grid and the editor; three browser scenarios in `e2e/authenticated-dashboard.production.e2e.ts` — arrange, resize, drag, save and reload at 1366×768 and 1920×1080 with no new history read, no new WebSocket and the chart canvas kept; every edit action by buttons at 390 and 360 px; two users in one browser, a restricted role, a forged record, a broken record, an empty layout, a tab conflict and a refused write. The pilot scenario still shows the list and the plot in the first window at 1366×768.
- **Not on the Raspberry Pi.** No server contract, schema or dependency changed. Activation there is a separate release with the owner's approval; the on-site checks are section 10 of `docs/operations/redesign-site-checks-2026-12.md`.
- **Host:** the Raspberry Pi was moved by the owner on 2026-12-10 (down 10:41–10:47 UTC, new LAN address); services came back by themselves, both interfaces on `8a162f49`. 21.63 GiB free.
- **Site evidence so far (recorded by the owner in #2223):** sections 1–3 on the laboratory PC and section 4 on a real phone. A6 without WAN, the keyboard half of section 4 and sections 5–8 remain.

## 2026-12-10 (4) — After the release: site check sheet, restart evidence, what waits for the owner

- **Site check sheet (PR #2220):** `docs/operations/redesign-site-checks-2026-12.md`, in Ukrainian, for the people who perform the checks on the installation: live readings, A1, A2, A5, A7, A8, A10 (#2173), A11, and A6 with the WAN disconnected after the owner's separate agreement. No scenario is marked as passed on the installation.
- **A6, read on the installation:** the nine LAN pages and the 36 files they load at once name no other host. Recorded in the matrix as a reading of files, not as the WAN test.
- **Host restart of 08:43 EET (#2221):** the journal of the previous boot ends without a stop sequence and the next boot starts seven seconds later — an abrupt stop (power or hard reset), not a clean reboot. The cause needs the owner.
- **#1963:** the Operator Broker 1.19.0 has no operation that reads the server-side equipment registry; the exact retirement list still needs read access from the owner.
- **State:** LAN and `:443` on `8a162f49`; 21.73 GiB free; no open pull request of this work.
- **Waits for the owner:** who performs sections 1–7 of the sheet and when; agreement to disconnect the WAN for section 8; the cause of the restart; read access for #1963. A9 with a real instrument follows #1699 after DR #1428.

## 2026-12-10 (3) — UI redesign released: LAN and `:443` on `8a162f49`

- **Approved by the owner in the session:** `storage.cleanup-regenerable` and the activation of `8a162f49`, the LAN first, then `:443`, with automatic rollback; the old ZIPs of `7db6e1a8` in the development home are kept, as asked.
- **Space:** after the cleanup 23.90 GiB — the 23.88 GiB gate reached; the broker's own check passed (needed 25 421 607 836 B, found 25 435 947 008 B).
- **LAN:** prepare (receipt 904, `PREVIEW_GREEN`, production unchanged), build cache returned (receipt 907), execute (receipt 910, `STAGE2_FRONTEND_GREEN`). Identity `8a162f49` / `HDirBYhj0ty9jq10RZJGQ`; only the dashboard container changed.
- **`:443`:** prepare (receipt 912), execute (receipt 913, `HTTPS_FRONTEND_GREEN`). Identity `8a162f49` / `P1HmAuSdfiMPg9ZUGUtH1`; the sign-in gate answers.
- **No rollback.** Rollback targets stay: LAN `c3420ffc`, `:443` `3ac0322f`. Two of twelve switches used.
- **After the release:** pages answer on both interfaces, telemetry stores readings within a second, 21.74 GiB free.
- **Not verified:** live readings as seen by a signed-in operator; A6 with the WAN disconnected; the technician walk-through, two operators on one scheme (#2173), a real phone, real meters and a real instrument (#1699 after DR #1428). These need people on the installation and, for the WAN, a separately agreed action.
- **Next:** the site checks of `docs/operations/redesign-release-candidate.md`, «Checks after the release», recorded in the acceptance matrix with the date and who performed them.

## 2026-12-10 (2) — Host restart recovered; owner cleanup done; five clones removed; 23.82 GiB free

- **Host restart 06:43–06:46 UTC:** reason not visible to the development account. Recovered from repository state: nothing was interrupted except a background watcher; both interfaces answer with unchanged identities; telemetry `ready`; the Device Agent reports `degraded` with the same message as on 2026-12-09.
- **Owner cleanup (07:11 UTC):** +2.88 GiB by the owner's own actions — the 1518 drop-in of the inactive legacy unit retired (kept as `.retired-20261210`), the unpacked release directories of 1518 and part of 1520 removed, their ZIP archives kept. The owner's report says: release preparation needs a fresh measurement, production activation needs owner approval.
- **Executed, exactly the one approval issued:** `storage.remove-workspaces`, manifest `95403d82…` — five clean superseded clones, receipt 900, +0.115 GiB. The step-3 package was not needed; manifests W1 and W2 stay unapproved.
- **Fresh measurement 07:27 UTC:** 23.82 GiB. The LAN step needs 23.88 GiB before its ZIP is downloaded — 0.06 GiB short. Nothing is staged.
- **Release candidate unchanged:** `main` at `8a162f49`, artifacts until 2026-12-16; production unchanged (`:443` on `3ac0322f`, LAN on `c3420ffc`).
- **Next:** the owner's approval of the production activation and the last margin of space; then LAN and `:443`; then the site checks.

## 2026-12-10 (1) — Owner step 2 ran: report received, no approvals; step 3 prepared

- **Step 2 (owner, 06:11–06:14 UTC):** the read-only report on the legacy workspaces 1518/1520 is in the operator inbox. No approvals were issued: the package approves a manifest only if every checkout passes, and neither W1 nor W2 did. The reasons were printed to the owner's terminal only. Nothing was removed or changed.
- **Legacy unit, from the report and the unit files:** no process or container uses 1518 or 1520; the unit is inactive since 2026-11-27; seven of the twelve paths it must be able to write no longer exist and are not declared optional, so by its own configuration it cannot start today. Not tried.
- **Step 3 for the owner:** `owner-package-release-space-3-20261210.sh` (SHA-256 `0ea689c5…`), sandbox-tested, not run on the Pi. It writes the per-checkout findings to the inbox and approves the same manifests W1 and W2 only if every checkout is a clean plain clone whose every local tip is in a remote-tracking branch or is published on GitHub (read-only `git ls-remote`).
- **Space:** 21.15 GiB free at 06:27 UTC; the LAN step needs 23.88 GiB — 2.73 GiB short. W1 + W2 (0.70) and 1518 (1.99) together reach the gate without margin; the four paths of 1520 add 1.38 GiB. 1518 and 1520 remain the owner's separate decisions.
- **Release candidate unchanged:** `main` at `8a162f49`; production unchanged (`:443` on `3ac0322f`, LAN on `c3420ffc`).
- **Next:** owner step 3 and the decision on 1518/1520; then stage and release LAN and `:443`; then the site checks.

## 2026-12-09 (6) — Network search wording (#2213); third release candidate

- **#2213 / PR #2215:** the «Пошук пристроїв у мережі» block is in whole Ukrainian sentences — buttons, counters, the scan state in words, the candidate state, three accessible names. CIDR, TCP, IP and MAC stay. Requests, permissions and scan behaviour are unchanged. Merged at exact-head GREEN; the two browser scenarios of `e2e/equipment-discovery.production.e2e.ts` ran and passed in CI.
- **Release candidate replaced:** `main` at `8a162f49` (after #2215), required checks GREEN. «Frontend Release Artifact» run 48430020719: LAN build `HDirBYhj0ty9jq10RZJGQ` (ZIP `88415ad8…`), `:443` build `P1HmAuSdfiMPg9ZUGUtH1` (ZIP `fb7c23c9…`). Both verified as before: GitHub digest, CRC, source commit, 12 internal checksums, public contract `PASS`. The candidates `4ac8eca0` and `beb3665c` are superseded. The artifacts expire on 2026-12-16.
- **Not done:** nothing is in `~/operator-inbox`, the Operator Broker was not called, production is unchanged (`:443` on `3ac0322f`, LAN on `c3420ffc`).
- **Space:** 21.18 GiB free at 23:35 UTC; the LAN step needs 23.88 GiB — 2.70 GiB short. The second owner package has not been run yet; no further removal or system change is permitted without a new explicit approval.
- **Next:** owner step 2 and the decision on 1518/1520; then stage and release LAN and `:443`; then the site checks.

## 2026-12-09 (5) — First owner space step executed (+1.11 GiB); second step prepared; legacy workspaces 1518/1520 verified

- **Executed, exactly the two approvals:** `storage.remove-images` (receipt 888: three never-activated images deleted, 18 in-use images kept, volumes unchanged, 0.90 GiB) and `storage.remove-inbox-artifacts` (receipt 889: the LAN ZIP of `3ac0322f` that was never deployed to the LAN, 0.21 GiB). Free 20.31 GiB.
- **Still short:** the LAN step needs 23.88 GiB before its ZIP is downloaded — 3.57 GiB more.
- **Workspaces, read through the Broker:** 65 candidates; 36 are clean git checkouts (0.70 GiB, manifests W1 and W2 in the operator inbox); 27 are not checkouts and may hold evidence — not proposed; 2 could not be read.
- **Legacy HTTPS workspaces 1518 and 1520 (4.10 GiB):** no running process or container uses them (the three `next-server` processes belong to unit 1560, the `:443` user unit 1569 and the LAN container). The legacy unit is inactive since the boot of 2026-11-27 and only a disabled gateway unit requires it. 1518 is pinned by one drop-in only, but its cache path is among the paths the unit needs to start. 1520 is the unit's working directory and the rollback target of the #1560 handoff, a path that is not operable today. Their CI artifacts are gone from GitHub; the source commits are in `main`.
- **Second owner package:** `owner-package-release-space-2-20261209.sh` (SHA-256 `6aed37eb…`), sandbox-tested, not run on the Pi. Read-only report plus approvals for W1 and W2 only.
- **Release candidate unchanged:** `main` at `beb3665c`; production unchanged (`:443` on `3ac0322f`, LAN on `c3420ffc`).
- **Backlog:** #2213 (network search wording).
- **Next:** owner step 2 and the decision on 1518/1520; then stage and release LAN and `:443`; then the site checks.

## 2026-12-09 (4) — Back-button guard (A10), «Графіки» in Ukrainian, single-address check; second release candidate

- **A10 (#2208 / PR #2209):** the browser's Back button and the «back» gesture ask before unsaved work in the scheme editor or the connection wizard is lost. A refusal keeps the page; an agreement goes back; after a save Back needs no extra press. Checked on the production build in two browser scenarios. It uses native `history.pushState`/`replaceState`, which the Next.js guide of the pinned version documents as integrated with the router; `node_modules` is not on the development host, so the guide was read from the `next@16.3.6` package (integrity equal to the lockfile).
- **«Графіки» (#2194 / PR #2207):** tabs and messages in Ukrainian — «Швидке порівняння», «Збережені панелі».
- **Instrument flow (#2210 / PR #2211, from #1923):** «Перевірити адресу N» reads one known address by the same read-only request the whole search uses.
- **Release candidate replaced:** `main` at `beb3665c` (after #2209), required checks GREEN. «Frontend Release Artifact» run 48314112462: LAN build `AuoAiDSuO6tDruR676dvt` (ZIP `565fe309…`), `:443` build `DTBlGHouMGGQ0o4wQx7na` (ZIP `8c18fe45…`). Both verified as before: GitHub digest, CRC, source commit, 12 internal checksums, public contract `PASS`. The first candidate `4ac8eca0` is superseded.
- **Not done:** nothing is in `~/operator-inbox`, the Operator Broker was not called, production is unchanged (`:443` on `3ac0322f`, LAN on `c3420ffc`). Free space is about 20.1 GiB; staging needs 23.88 GiB. The owner step of 2026-12-09 has not been run.
- **Risk:** PostgreSQL grows by about 0.45 GiB a day, so the 20 GiB reserve itself is about a third of a day away.
- **Next:** the owner step, then the release and the site checks. In the repository nothing blocks the criteria; what is left of #1923 is the rest of the network search wording.

## 2026-12-09 (3) — Release candidate of the redesign built and verified; not staged

- **Candidate:** `main` at `4ac8eca0` (after #2205), required checks GREEN. «Frontend Release Artifact» run 48301493657 built both artifacts: LAN build `8b0gqpvpvCNtchDz5ucaR` (ZIP `bd85b42f…`), `:443` build `TN5ONoV0a6CNFw4LUKe8M` (ZIP `3b8b35ed…`).
- **Verified before staging:** each ZIP equals its GitHub digest, passes CRC, names the source commit, matches its 12 internal checksums; the public contract is `PASS` — same-origin for the LAN, the external origin for `:443`. Details: `docs/operations/redesign-release-candidate.md`, «Release candidate».
- **Not done:** nothing is in `~/operator-inbox`, the Operator Broker was not called, production is unchanged. Staging needs 23.88 GiB free; there are about 20.2 GiB. The single owner step of 2026-12-09 is still the way forward.
- **Expiry:** GitHub keeps the artifacts until 2026-12-16; a later frontend change in `main` also means a new build.

## 2026-12-09 (2) — UI redesign: bench evidence for A3, A6, A8 and A9; instrument flow items of #1923

- **A8 (#2181 / PR #2182):** «Експорт даних» on «Енергомоніторинг» opens with the period of the chart on the screen — the same rolling period, or the fixed window to the second in Europe/Kyiv — and says so; before it always opened with one hour. Bench: the scenario picks «6 годин» on the chart and finds it preselected in the dialog.
- **A9 in the browser (#2183 / PR #2184):** the quick «Додати прилад» form is walked on the dashboard acceptance stack through the real page, API and database: a cut save (0 records, input kept), a retry (1 record, the wrong address does not answer), a corrected address in the same record, success (1 record, `active`), and «Показати показники» opening the readings of that instrument. The Device Agent, the adapter and the instrument are simulated by the test and marked as partial evidence; the real ones stay unverified. Only that stack gets a Device Agent address; production Compose files and the other stacks stay fail-closed.
- **A6, a partial reply (#2186 / PR #2187):** a sensor that is placed on a cabinet keeps its Overview row when the server has no measurement of it — «Немає вимірів», «—» instead of a number, counted as «без достовірного виміру» and named in «Потребує уваги». Before, such a sensor was simply absent. The signal is a complete latest reply, not the connection state; a sensor that measured before keeps its series key and the last valid reading of the loaded history. Bench: the A6 scenario finds the never-measured sensor of the touch scenario, then publishes its first measurement and the row becomes ordinary.
- **A3 (#2188 / PR #2189):** on the focused plot «+» and «−» zoom around the cursor and «0» shows the whole loaded period; before, the keyboard could only step the cursor. Tests now cover the arrow steps and that a new reading keeps the focus, the renderer and the chosen point.
- **Instrument form (#2190 / PR #2191, from #1923 P2):** under an unavailable «Додати прилад» the form lists what is missing; an address outside 1–247 is explained next to the field.
- **Instrument wizard wording (#2192 / PR #2193, from #1923 P2):** a refusal of the server is explained in Ukrainian by its code; the server's own sentence stays on the error for diagnostics.
- **Address scan (#2195 / PR #2196, from #1923 P2):** a screen reader hears the scan progress in steps of 25 addresses instead of all 247; the counter on the screen is unchanged.
- **Instrument form on a phone (#2197 / PR #2198, from #1923 P2):** the A9 scenario also opens the filled form at 375 px: no sideways scroll, every field and the main button inside the screen.
- **Connection wizard (#2199 / PR #2200, from #1923 P2):** the first save of a new draft no longer returns the wizard to its first step; the factory address of Danfoss AK-CC25 Pro has one source.
- **Wizard and device list wording (#2201 / PR #2202, from #1923 P2/P3):** the block that switches monitoring on, the list of connections and the network search speak Ukrainian without internal names («Activation plan», `activation_failed`, `equipment.manage`, the profile id on a card).
- **Catalogue filters (#2203 / PR #2204):** in «Схеми обладнання» two filters chosen quickly are both kept; before, the second wiped the first when the page address had not caught up. Found as an intermittent failure of the browser scenario «persist combined filters through the URL and reload»; the scenario was right and is unchanged.
- **Acceptance on the bench after this round:** every scenario A1–A11 has bench evidence for each of its parts that a CI stack can show. What remains is outside CI: A6 with the WAN blocked, the Raspberry Pi, real instruments and a technician — all after the release. The matrix lists them per scenario.
- **#1963 (inventory):** a read-only reconciliation of the Device Agent side is in the issue (247 registry targets, 45 polled, none marked retired). The server side needs read access the dev session does not have; the request is in the issue. The interface rules of #1963 (inactive legacy channels hidden by default in the pickers, legacy meters listed only when they report) were already in `main`.
- **Recorded, not started:** #2194 — the tabs «Live Data» and «Saved Dashboards» and a few accessible names are English; a shared wording change across 19 test files.
- **Production is unchanged:** `:443` on `3ac0322f`, LAN on `c3420ffc`. The release still waits for the owner step of 2026-12-09 (`owner-package-release-space-20261209.sh`); no approval file had arrived when this entry was written.
- **Next:** the owner step and the consolidated release, then the site checks. In the repository: the remaining items of #1923 (scan range, the rest of the network search wording) and #2194.

## 2026-12-09 — UI redesign: scheme conflict without losing the draft, wizard guard, release plan; SSD below the LAN gate

- **Goal recorded (Product Owner, 2026-12-09):** the redesign stays open until every criterion A1–A11 has PASS evidence in the acceptance matrix, the approved artifact is deployed on `nexolab-edge-01` (LAN and `:443`) and the post-release checks confirm versions, live data, A6 without WAN and the scenarios that need the Raspberry Pi or a technician. Cleanup that deletes, the production cutover and physical actions are agreed separately.
- **Scheme version conflict (#2173 / PR #2177, parents #1918 and #1950):** after a refused save the conflict panel shows the saved scheme of the cabinet on the photo, read-only, with the differences from the operator's own changes; the same button returns to the kept work; a second choice takes the saved version for further work, asks first when that discards unsaved changes, and writes nothing. The page no longer advises a reload that lost the work.
  - Review found, and the same PR fixed, a real defect: in the live runtime the scheme and the bindings are read through a cache (30 s fresh, 5 min stale-while-revalidate), so «актуальна версія» could have shown the scheme the operator had opened. The look reads past the caches; a save refused for its version drops them; an invalidation detaches reads already in flight.
  - Bench evidence (Refrigeration Browser Acceptance, two browser contexts as two operators): version 3 with the colleague's label and place shown right after the refusal; first read failed and was repeated; look and return by keyboard; a refused and a confirmed choice; no write by looking or taking; the next save succeeded at the first try (draft version 4). The 360 px picture is clean after PR #2178 (the first one was taken while the navigation drawer was still sliding out).
  - Not verified: two operators on the working installation.
- **Instrument wizard guard (#2179 / PR #2180, from #1923 P2):** «Додати прилад» and the advanced wizard ask before unsaved operator input is dropped (sidebar, top bar, back link, reload). Only the operator's own edits count: the adapter list poll also changes the draft and never raises the question. «Почати новий прилад» asks before it drops unsaved corrections. Bench: component tests and a step of the equipment browser scenario.
- **SSD (#1877, comment of 2026-12-09):** 19.38 GiB free at 11:20 Kyiv time, below the 20 GiB reserve; 20.21 GiB after the agent removed 35 of its own merged development worktrees (dev account, regenerable from git). The LAN prepare needs 23.67 GiB; the gap is 3.46 GiB and PostgreSQL grows 0.45 GiB a day (deletion is off until DR #1428).
  - Broker-eligible today: three images of manifest `bd1d7115…` (≈ 0.88 GiB), one never-deployed LAN ZIP (0.21 GiB, manifest `4ac872ed…`), 64 old development workspaces (0.80 GiB, need the preservation step), journal (0.07 GiB). Together ≈ 22.17 GiB — still ≈ 1.5 GiB short.
  - Not removable through the broker (rollback or protective references): six older dashboard images, `telemetry-service:issue-1615`, the MinIO images; the recovery workspaces stay by the decision of 2026-11-30.
  - Owner decision needed for the rest: the prepared-only legacy HTTPS pair (`nexolab-external-frontend.service`, inactive since the boot of 2026-11-27) pins workspaces 1518 and 1520 (4.10 GiB); `/opt` holds 14 GiB that the agent cannot list.
  - **One owner request:** `bash ~nexolab-dev/owner-outbox/owner-package-release-space-20261209.sh` — a read-only report (images, `/opt` release directories, the legacy unit) and two 24-hour approvals; the script deletes nothing. Its logic was run in a sandbox with stubbed `sudo`, `docker`, `systemctl` and broker; it has not run on the Pi.
- **Release plan:** `docs/operations/redesign-release-candidate.md` — gates, preparation, execution through the broker, rollback per interface and the checks after the release. Verified read-only today: LAN `c3420ffc` / `Dq1nFrHbUe0hDQB-ugeio`, `:443` `3ac0322f` / `itY9N5vVN13BEyDityWd-`, broker 1.19.0, the `frontend-release` grant active until 2027-01-01. Not built, not deployed.
- **Production is unchanged.**
- **In review at the time of this entry:** #2181 / PR #2182 (A8: the energy export starts from the chart period on the screen) and #2183 / PR #2184 (A9 in the browser on a bench with a simulated Device Agent).
- **Next:** the owner package; then the second space package and the consolidated release. In the repository: the remaining matrix gaps (A6 partial reply, A3 focus and keyboard, A5 user change), the other P2/P3 items of #1923, and #1963 through the permitted inventory read.

## 2026-12-05 (4) — UI redesign: energy total, scheme validation wording and version conflict merged

- **`/energy` total (#2165 / PR #2166, from the energy audit #1927):** a «Разом» row under two or more meters adds their consumption for the page period. It is a number only when every meter has a confirmed figure for the same stretch of time; otherwise it shows «—» with the reason («є дані для 4 із 5» or «різні проміжки часу»). On the CI bench it reads 27,13 кВт·год for five meters; the comparison chart keeps 213 px of the first window at 1366×768 (was 243 px, the test requires 200).
- **Scheme validation wording (#2167 / PR #2168, from the layout audit #1918):** a failed check on save or publish no longer shows the validator's English sentences; each issue has a Ukrainian sentence chosen by its code.
- **Scheme version conflict (#2170 / PR #2171, from #1918):** when another operator saved first, the editor keeps the staged sensors on the screen and offers «Зберегти мої зміни поверх» after a confirmation (the same endpoint and optimistic versions; at most three requests). Before, the only way forward was a page reload that discarded the work. Covered by component tests with a mocked server; two operators on a real installation were not tried.
- **Recorded, not investigated:** on the bench screenshot of `/energy` the header says «Онлайн» while every meter row says «Застарілі дані» (comment on #1927).
- **Production is unchanged:** `:443` on `3ac0322f`, LAN on `c3420ffc`. The consolidated frontend release still waits for the owner approval `owner-approve-images-20261204-b.sh` (22 GiB free; the LAN prepare step needs 23.67 GiB).
- **Next:** the consolidated release when the approval arrives, then the site checks. In the repository: the remaining items of #1918 (publish confirmation, loading the other operator's version without a reload), #1923 and #1963, and the gaps listed in the acceptance matrix.

## 2026-12-05 (3) — UI redesign: second round of acceptance gaps closed (A1, A3, A4, A6, A8, A10)

- **Bench evidence is now complete for A1, A2, A4, A5, A7, A10 and A11, and partial for A3, A6, A8 and A9.** The matrix `docs/audits/nexolab-ui-redesign-acceptance-2026-12-05.md` lists each test and what stays uncovered. No scenario is verified on the Raspberry Pi, with the WAN blocked, or by a laboratory technician.
- **Gaps closed with browser tests:**
  - A10 (#2148 / PR #2149): a sensor is placed and dragged by touch at 360 px; leaving with unsaved work is refused through a tab, the menu and the top bar; the stored position equals the dragged one after a reload.
  - A4 (#2150 / PR #2151): a measurement taken before a rename stays with the sensor in the statistics and the CSV.
  - A1 (#2152 / PR #2153): a deviation and a stale channel together inside the first window at 1366×768 and 390×844.
  - A8 (#2154 / PR #2157): the energy export preview names the first and the last measurement and the part of the period without measurements.
  - A3 (#2162 / PR #2163): a measured zero and a negative reading in the cabinet panel, the statistics and the CSV. No product defect was found.
  - A6 (#2158 / PR #2161): the Overview during a lost connection (named state, retry, no spinner, kept readings marked stale, no zero) and after recovery; a sensor error that clears.
- **Product defects found by these tests and fixed:**
  - Phone, scheme editor: after a sensor was chosen the photo was entirely below the screen (0 px reachable, now 638 px on the bench); the header tools cut the cabinet's name to five letters (PR #2149).
  - The top bar (alerts bell, «Нова сесія», sign-out, organization switch) left the scheme editor without asking about unsaved work (PR #2149).
  - During a lost connection the Overview status line, the alerts card, «Енергомоніторинг» and the Overview history showed the client's English message; each now explains the state in operator words, with the technical message under «Технічні дані» or in the tooltip (PR #2161).
  - The Overview summary used wrong word forms («2 датчиків»); it reads «Датчиків: 2 · застарілих: 1» (PR #2153).
- **Phone chart (#2159 / PR #2160):** below 640 px the chart periods are one row that scrolls sideways and the comparison link shares a row with the export button. The cabinet's plot in the first window at 390×844 grew from 96 px to 229 px on the bench.
- **CI repair (#2155 / PR #2156):** the pilot browser test looked for the reading «5.1» by substring and matched the date «05.12.26», so «Refrigeration Browser Acceptance» failed for every pull request on 5 December. The reading is found with its unit. The pilot also has its own time limit (it ran about 160 s under the file's 180 s limit).
- **Still open from the matrix:** A6 with the WAN blocked (site check after the release); A9 browser e2e (needs a simulated device and Device Agent on a bench; the real ones stay inactive until DR #1428); a partial telemetry reply; focus on a new reading; the export period taken from the screen; a user change inside one organization; the browser Back button with unsaved work.
- **Production is unchanged:** `:443` on `3ac0322f`, LAN on `c3420ffc`. The consolidated frontend release still waits for the owner approval `owner-approve-images-20261204-b.sh` (22 GiB free; the LAN prepare step needs 23.67 GiB).
- **`/energy` periods, state of #1927 «one page period»:** the consumption period is one for all meters (#2124); the comparison chart still has its own period. They are not merged yet: the consumption figure offers calendar periods up to a month, while the chart is limited to 7 days. A month on the chart needs aggregated history; whether the installed server provides it was not checked (no production access from the development host). This is an open item of #1927, not a decision against it. The totals row across meters from the same audit is frontend-only and is the next Work Package.
- **Next:** the consolidated release when the approval arrives, then the site checks; in the repository — the registry items of pass 3 (#1923, #1963, #1918) and the gaps listed above.

## 2026-12-05 (2) — UI redesign: acceptance A1–A11 mapped, first gaps closed

- **Acceptance matrix:** `docs/audits/nexolab-ui-redesign-acceptance-2026-12-05.md` lists, for each scenario A1–A11, the tests that give evidence on the CI bench, what no test asserts, and what is unverified outside CI (#2137 / PR #2138).
  - Bench evidence is complete for A2, A5, A7 and A11, and partial for A1, A3, A4, A6, A8, A9 and A10.
  - A6 without WAN is a site check. No scenario is verified on the Raspberry Pi or with a laboratory technician.
- **Gaps closed with tests:**
  - A11 (PR #2138): a refresh reorders the rows while the chosen alert stays; the choice, the typed reason and the acknowledgement stay with it.
  - A4 (PR #2138): the new name in the chart legend after a rename.
  - A9 (#2139 / PR #2140): a failed save in the quick instrument form keeps the input, the retry cannot create a second record, the readings open.
  - A7 (#2141 / PR #2142): Overview → sensor history → back by keyboard on a PC and at 320 and 360 px. No product defect was found.
- **Defects found and fixed on the way:**
  - #2145 / PR #2146: the scheme editor reported a connection failure on save as «Схема не пройшла перевірку». It now names the reason, says the changes are kept, and the save can be repeated.
  - #2143 / PR #2144: the stream status on «Графіки» said «live» and «Telemetry Service».
  - #2135 / PR #2136: the energy export dialog showed machine unit codes; it now uses screen units and says how units are written in the file.
- **Production is unchanged:** `:443` on `3ac0322f`, LAN on `c3420ffc`. The consolidated frontend release waits for the owner approval `owner-approve-images-20261204-b.sh`.
- **Next:** the remaining gaps in the order given in the acceptance document (A10 touch placement, A4 both sides of a rename, A9 browser e2e, A1/A3, A8, A5).

## 2026-12-05 — UI redesign: pass 2 merged, alerts of pass 3 merged

- **Pass 2 (contextual charts and energy) is merged:**
  - #2121 / PR #2122: one unit vocabulary on screen. Charts and `/energy` say «Вт», «В», «А», «кВт·год»; the power factor is a bare number with a «cos φ» axis. CSV/XLSX files and API contracts keep the machine codes.
  - #2123 / PR #2124: `/energy` shows each meter as one row (state, time, power, consumption, voltage, current, cos φ) with one consumption period for all meters. The comparison chart starts in the first window. A figure without confirmed readings, or after a counter reset, is «—» with its reason.
  - #2126 / PR #2127: a chart series is «W1 · Активна потужність»; equipment and channel IDs moved to tooltips and stay searchable in the legend.
- **Pass 3, alerts, is merged:**
  - #2128 / PR #2129: `/alerts` starts with the list. A row reads severity, state, equipment and sensor, the reason in words («Температура 9,4 °C — вище межі 8 °C»), the start and the duration. The history names events in words; identifiers are under «Технічні дані».
  - #2130 / PR #2131: the alert detail links to the chart of its sensor at the time of the event — a rolling period for an alert that still lasts, a fixed one for a finished alert.
  - #2132 / PR #2133: the search icon no longer lies over the text in the search fields of Alerts, Sessions and Reports.
- **Measured on the CI acceptance stacks** (bench data, not the Raspberry Pi):

  | Measurement                                           | Before        | After  |
  | ----------------------------------------------------- | ------------- | ------ |
  | `/energy` plot visible at 1366 × 768                  | 0 px          | 243 px |
  | `/energy` bottom of the five meter rows, 1366 × 768   | about 1240 px | 384 px |
  | `/energy` consumption period selectors                | 5             | 1      |
  | `/alerts` top of the first alert row, 1366 × 768      | about 950 px  | 274 px |
  | `/alerts` top of the first alert row, phone 390 × 844 | not measured  | 373 px |

  The two «before» positions are read from screenshots of `main` (1440 px and 1920 px wide), not measured by a test.

- **Review:** Codex findings on #2127 (legend search by technical ID) and #2131 (period precision; the repeated autumn hour) were fixed and resolved before the merge.
- **Limitation found:** the alerts acceptance stack rejects the telemetry WebSocket for the browser, so the chart behind the alert link is not opened there; the same deep-link parameters are covered by the «Графіки» tests.
- **Still open in pass 2:** period and units next to export (the export dialog shows machine unit codes), one period for the chart and the consumption figure.
- **Production is unchanged:** `:443` on `3ac0322f`, LAN on `c3420ffc`. The consolidated frontend release waits for the owner approval `owner-approve-images-20261204-b.sh`.
- **Not verified yet:** Raspberry Pi, offline (WAN blocked), a laboratory technician's walk-through, real meters and real alerts, the eight-sensor first-window case.
- **Next:** the scheme of a cabinet (#1918: unsaved-edits guard on in-app navigation; placing a sensor by keyboard or touch, acceptance A10), then the end-to-end acceptance A1–A11.

## 2026-12-04 (3) — UI redesign: pass 1 merged, pass 2 (units and energy) in CI

- **Pass 1 «Огляд → вітрина → графік датчика за 24 години» is merged:**
  - #2113 / PR #2114 (`8d14b445`): the Overview lists sensors as rows grouped by cabinet; one action opens the 24-hour history of a sensor; «Назад до Огляду» returns.
  - #2113 / PR #2118 (`c3270a13`): «Потребує уваги» names sensor deviations with cabinet, reason and last valid reading; the healthy status is one line beside the list.
  - #2119 / PR #2120 (`faee8d1f`): the cabinet's «Графіки» has a compact header, so the plot is in the first window after the navigation.
  - CI fix PR #2116: `opentelemetry-api` is bounded below 1.46 in both FastAPI images.
- **Measured on the CI acceptance stack** (bench data with two sensor rows, not the Raspberry Pi):

  | Measurement                                                | Before                 | After  |
  | ---------------------------------------------------------- | ---------------------- | ------ |
  | Actions to a sensor's 24-hour history, PC                  | 4                      | 1      |
  | Actions to a sensor's 24-hour history, phone               | 5                      | 1      |
  | Overview plot visible at 1366 × 768                        | 0 px                   | 282 px |
  | Cabinet «Графіки» plot visible after the navigation, PC    | below the first window | 280 px |
  | Cabinet «Графіки» plot visible after the navigation, phone | below the first window | 96 px  |

- **Pass 2 has started:**
  - #2121 / PR #2122 (in CI): one unit vocabulary on screen. Charts and `/energy` say «Вт», «В», «А», «кВт·год» like the session panels already did; the power factor is a bare number with a «cos φ» axis. CSV/XLSX files and API contracts keep the machine codes.
  - #2123 / PR #2124 (in CI, stacked on #2122): `/energy` shows meters as compact rows with one consumption period for all of them; the comparison chart starts in the first window; the developer counters are removed.
- **Evidence PR #2115** stays unmerged by design.
- **Production is unchanged:** `:443` on `3ac0322f`, LAN on `c3420ffc`. The consolidated frontend release waits for the owner approval `owner-approve-images-20261204-b.sh` (space for the LAN prepare step).
- **Not verified yet:** Raspberry Pi, offline (WAN blocked), a laboratory technician's walk-through, and the eight-sensor first-window case (the bench has two rows).
- **Next:** merge #2122 and #2124; then the energy period and export package, contextual charts (#1804, #1638), pass 3 (alerts, registry, scheme: #1853, #1923, #1963, #1918) and the end-to-end acceptance A1–A11.

## 2026-12-04 (2) — UI redesign brief: Product Owner authorisation, first Work Package in CI (#2113)

- **Authorisation (Product Owner, 2026-12-04):** the whole UI/UX redesign brief is executed autonomously under `AGENTS.md`.
  - The agent makes design and technical decisions, fixes CI, checks the screenshots and merges working PRs after all required checks and review.
  - The agent updates the checkpoint and takes the next Ready package without a command.
  - On a blocker it continues independent work and contacts the owner only for a mandatory owner action.
  - Production and irreversible actions still need separate approval. Modbus stays read-only.
  - Evidence-only PRs (#2115) are never merged.
- **Brief reconciled** with `main` `4f569a21`, the Sprint (active #1962, next #1950) and the open PRs; none of them touches the Overview.
- **Two Overview compositions** were compared on the same bench data, on a PC and a phone, in a calm state and with a sensor fault. Composition A, the list of cabinets first, is implemented.
- **#2113 / PR #2114 (in CI):**
  - the Overview shows sensor rows grouped by cabinet with reading, state and time;
  - quality, freshness and alarm are separate words, and «Норма» is no longer shown without a rule;
  - a failed poll shows `—` and the last valid reading;
  - one navigation action opens the cabinet's «Графіки» with the sensor and 24 hours chosen, and «Назад до Огляду» returns.
- **Before, measured on the CI acceptance stack (`main`):** at 1366 × 768 the first window shows no plot (0 px) and the tiles barely appear; reaching the 24-hour history of a sensor takes 4 actions on a PC and 5 on a phone.
- **Next in the same pass (local, on top of #2114):** «Потребує уваги» names sensor deviations with cabinet, reason and last valid reading.
- **Also merged today:** #2111 (libssl3t64 3.5.10 overlay, exceptions retired — no new exception needed), #2096 (backend rename in place, source only), #2112 (saved-dashboard wording).
- **CI blocker found and fixed in PR #2116:** `opentelemetry-api` 1.46.0, released today, breaks FastAPI 0.165.1 (`get_logger` signature), so no acceptance stack starts. The fix is an upper bound `<1.46` in both FastAPI images. Deployed images are not affected.
- **Production:** `:443` on `3ac0322f`, LAN on `c3420ffc`. The LAN release waits for the owner approval `owner-approve-images-20261204-b.sh` (space).
- **Not verified yet:** Raspberry Pi, offline (WAN blocked) and a laboratory technician's walk-through of the new Overview.

## 2026-12-04 — Monitoring audit WPs B, C, E, F merged; :443 on 3ac0322f, LAN waits for space (#2091)

- **Merged** (exact-head GREEN, all review threads resolved):
  - WP B: #2093, #2095, #2098, #2101, #2104;
  - WP C, one naming system: #2099, #2107, #2108, #2109;
  - WP E: #2106;
  - WP F: #2103, #2105.

  Details and remaining items are in `docs/operations/inventory/monitoring-audit-2026-12-04.md` (Progress 2026-12-04).

- **:443 released:** `3ac0322f`, build `itY9N5vVN13BEyDityWd-`, broker `deploy.https-frontend`, receipts 753 (prepare) and 755 (execute, `HTTPS_FRONTEND_GREEN`).
  - Verified: `:3105` serves the build, and `:443` answers 302 to `/oauth2/start`.
  - Rollback: `phase=rollback` to `c3420ffc` (`wj21UMHQE48_JnawRtmWi`).
- **LAN (`:8444`/`:8443`) still on `c3420ffc`.**
  - The LAN prepare needs at least 22 GiB free; free is 21.35 GiB after the broker build-cache cleanup (receipt 751).
  - Owner package `owner-package-release-space-20261204.sh` (`2589915c…`) does three things: removes the HTTPS copy of `206c841f` only if it is not live, not in the stack and not referenced; preserves the evidence of the `e3aaa362` Stage 2 archive and approves its removal; approves removing the superseded image `e3aaa362`.
  - The LAN live release `c3420ffc` and the LAN rollback target `206c841f` are not touched.
  - The LAN artifact `879e788d…` (build `TGXEGsJ_xtYNfwVUAH14x`) is staged in the inbox.
- **Backend #2096** (rename in place): the test fix is pushed. It is blocked by the vulnerability-exception decision (see BLOCKERS); it is not merged and not activated.
- Production backend and Device Agent are unchanged. Free disk is 21.35 GiB, and the 20 GiB reserve is kept.

## 2026-12-03 (9) — Development Control Center runtime accepted on nexolab-edge-01 (#2065)

- **Owner package v3 done** (`OWNER_PACKAGE_DONE`; the Product Owner reported an independent check of DCC, HTTPS 9443, the service and the timer).
- **Verified by the agent at 19:29 UTC:**
  - `nexolab-dev-dcc.service` is active and enabled in its own cgroup, listening only on `127.0.0.1:8765` (release `c12322f6`, about 31–55 MiB). The drain timer is active, and its last run succeeded. Both units are wanted by `nexolab-dev-session.service`.
  - Crash recovery: after `kill -9`, systemd brought the service back in 11 s with a new PID (`NRestarts=1`).
  - Routes: four routes 200, POST 405.
  - Serve: `9443` proxies `/` to the dashboard. The existing `443/8443/8444/8445` routes and Funnel (443 only) are unchanged. A request with this node's owner identity got 200; forged headers with another login got 403.
  - The Telegram menu button opens the DCC Mini App. The notification outbox has no failures.
- **Production unchanged:** `c3420ffc` on all four interfaces; `:443` 302; telemetry ready (lag 0.17 s); agent `degraded` only for Embraco unit 2. Free 21 GiB.
- **Not yet observed:** an actual reboot; the Mini App on the iPhone. Channels stay blocked by organization policy; two-way work uses Remote Control.

## 2026-12-03 (8) — Owner package v3 for the Control Center and the Telegram Mini App (#2082)

- **PR #2083 merged** (exact-head GREEN, all review threads resolved): the template, builder and `serve_tool.py` are in the repository with 27 end-to-end tests that stub the system commands. It fixes the five ChatGPT findings and all PR review findings, each mutation-checked.
- **Package** `owner-package-dcc-miniapp-v3.sh` (`b0906ec69ab8…`, main `c12322f6`). Earlier versions are renamed `.superseded`.
- **Without root:** DCC release `c12322f6` deployed. `menu --get` read the real bot's menu button (`default`), so the package's save-and-restore step works against the live bot.
- **#2085 merged** (#2084): Ukrainian labels in the alert details and the telemetry selector, for the next consolidated release.
- **Production unchanged:** `c3420ffc`.

## 2026-12-03 (7) — Telegram plan without Claude Code Channels; owner package v2 (#2065)

- **Channels:** blocked external dependency (the Team organization needs the Owner setting `channelsEnabled`, and the Product Owner has no admin access); not bypassed; #2045 source stays merged and inactive.
- **Two-way from the phone:** the official Remote Control in the Claude app. It uses the same local session and context, forwards permission prompts and sends pushes, and it is in use for this session. Telegram keeps the automatic notifications and opens the Control Center as a Mini App over private Tailscale HTTPS `:9443`.
- **DCC-06 (#2079, PR #2080):** Задачі shows progress (checkpoint event, next action) and recent open blockers next to the sprint tasks and CI/PR evidence; Огляд shows the Raspberry Pi resources.
- **Owner package v2** `owner-package-dcc-miniapp-20261203.sh` (`7240afc1ca09…`): needs no Claude organization setting. It installs the DCC units, the owner files, Serve `:9443` (under locks, snapshot-compared) and the menu button. It overwrites and deletes nothing, keeps a log and has a rollback. v1 renamed `.superseded`.
- **Blockers file:** two entries that were already resolved are now marked (`:443` switch window; the broker v1.13.0 package).

## 2026-12-03 (6) — DCC-05, private HTTPS and Telegram conversation merged; one owner package (#2065)

- **Merged (exact-head GREEN, threads resolved):** #2073 (#2071 DCC-05: `nexolab-dev-dcc.service` and the notification drain timer start with the dev session after boot, `Restart=always`, one instance, sandbox stricter than the session, CPU/memory/task limits, no disk writes; no-root pinned releases. #2072 DCC-04B: proxied access only for the owner's Tailscale login; Telegram «📊 Відкрити Control Center» button and Mini App menu). #2074 (#2045: Claude Code Channels only in the main session; the token only in a dedicated state directory, so no second poller; the start script resumes the main conversation with the channel after reboot; `start-main-session.sh` refuses duplicates). #2076 (#2075 Ukrainian labels on live dashboards, next consolidated release). #2077 (#2069 flaky timing test: warm-up and median; the 500 ms bound is unchanged).
- **Deployed without root:** DCC release `db944bf9` in `~/.local/lib/nexolab-dev-dcc/current`; the hooks call it.
- **Owner package** `owner-package-dcc-telegram-20261203.sh` (`6090a7225ff4…`): Bun 1.4.4 (pinned SHA-256), the plugin, channel state from the existing development bot (token never printed, allowlist only), flags, the start script, the units, Serve `:9443` (snapshot-compared, tailnet only) and the menu button. Plus the Channels switch in the claude.ai admin console, and `/exit` plus `start-main-session.sh` in the main pane.
- **Mini App and private Tailscale access:** compatible. Telegram opens the page on the phone, which reaches `*.ts.net` over its own Tailscale connection; Telegram servers never fetch it, and nothing is public.
- **Finding:** two Claude processes resume the same conversation (tmux windows 0 and 1); the helper refuses until one remains.
- **Production unchanged:** `c3420ffc`; no production release.

## 2026-12-03 (5) — Development Control Center running on nexolab-edge-01; Telegram via Dev Supervisor (#2065, development only)

- **Merged (exact-head GREEN, threads resolved):** #2048 (dashboard; in-progress tasks first), #2051 (GitHub snapshot), #2053 (outbox), #2064 (GitHub panel), #2062 (mobile preflight), #2068 (#2067 Dev Supervisor sender and notification panel). The flaky backend timing test #2069 was rerun, not relaxed.
- **Preview:** `8bad0380` from a pinned detached worktree, `127.0.0.1:8765` only, tmux window `dcc-preview` under the development identity with GitHub polling. Verified: four routes 200, POST 405, foreign/tailnet Host 403, traversal/query 404, security headers, no secrets, not reachable on LAN or the Tailscale IP, live readings. Before: free 21.30 GiB, MemAvailable 1407 MiB, port free, telemetry ready. Production `c3420ffc` unchanged on all four interfaces.
- **Telegram (existing development bot):** test delivered by `notify.py` (11:40:53 UTC) and by the supervisor (12:08:54 UTC); the five hooks now call the pinned supervisor (`~/.local/lib/nexolab-dev-supervisor/8bad0380…`); an automatic turn end was delivered at about 12:09:29 UTC (outbox delivered 1, failed 0); the Control Center shows the counts. Token never read or printed. Rollback: `~/.claude/settings.json.before-dcc-supervisor-20261203`.
- **Private mobile access:** the existing SSH path over Tailscale with a local forward of port 8765 (`docs/operations/dev-session/control-center/mobile-access.md`); iPhone Safari check pending by the owner. Tailscale Serve (DCC-04B) is blocked: no tailscaled operator user (root needed) and no authorized owner-only tailnet grant. No Funnel, route, DNS or grant change.
- **Not verified:** iPhone Safari, the other notification types until they occur naturally, persistence across reboot (DCC-05).

## 2026-12-03 (4) — Development Control Center checkpoint (#2065, development only)

- **Work packages:** #2047/PR #2048 read-only loopback dashboard (Overview, Tasks, Events, `/api/status`; checkpoint and in-progress tasks are ranked before the 30-task limit), #2049/PR #2051 exact-head GitHub status snapshot, #2052/PR #2053 bounded Dev Supervisor outbox library (sends nothing), #2063/PR #2064 integrated GitHub panel (draft until its dependencies merge), #2061/PR #2062 private mobile access preflight. Merge order: #2048 → #2051 → #2053 → #2064 → #2062.
- **Verified:** local unit/self-tests and Python compilation per work package; exact-head CI per PR.
- **Not verified yet:** loopback preview on nexolab-edge-01, owner-only mobile access from iPhone Safari, Telegram delivery of DCC events, the Dev Supervisor sender (DCC-03B) and a persistent lifecycle (DCC-05).
- **Boundaries:** development only; the pilot release c3420ffc, its baselines and next action are unchanged. No Telegram token handling, no inbound Telegram commands (#2045 deferred), no public Funnel or production route change, no root service, reboot or Docker change.

## 2026-12-03 (3) — ОНОВЛЕНО: consolidated release c3420ffc on all interfaces

- **Content:** #2055 (administration menu by rights — direct URLs read-only; operator CSV names; one «Власний період» form; move-sensor browser acceptance), #2058 (readable states and touch targets on phone and desktop), #2060 (busybox CVE-2026-140044 fixed in the MQTT image; server-side energy export name — backend, active after DR #1428), #2056 (baselines = deployed versions).
- **Space:** owner package `owner-package-release-space-20261203.sh` (`a372f808…`): HTTPS part with an exact list of 4 superseded copies (nothing removed: absent or protected), evidence of 2 archived Stage 2 workspaces preserved (stage.json, build.json, execute report each) and removed (receipt 741), superseded images ae4e57c4 and 5165cb71 removed (742); build-cache cleanup: free 25.15 GiB before the LAN build.
- **LAN, `:8443`, `:8444`:** build `Dq1nFrHbUe0hDQB-ugeio` (prepare 745 PREVIEW_GREEN, execute 746 `STAGE2_FRONTEND_GREEN`), rollback `206c841f`/`hgeiwzHgPWducGoFcaQ09` verified. **`:443`/`:3105`:** build `wj21UMHQE48_JnawRtmWi` (747/748), rollback `206c841f`.
- **Verified 10:02 UTC:** identity on all four; `/`, `/login`, `/refrigeration`, `/refrigeration/compare`, `/energy`, `/live`, `/equipment`, `/equipment-layouts` and a chunk 200; API 400/401, session 401, WebSocket 101; `:443` 302 to OAuth; Device Agent MQTT connected, queue 0 (`degraded` only for Embraco Sync unit 2). Free 21.30 GiB.

## 2026-12-03 (2) — ОНОВЛЕНО: consolidated release 206c841f on all interfaces

- **Content:** #2037 (create → «Додати датчики» in one step, catalog controller link to Контролер, comparison metric Температура/Потужність/Компресор, cabinet sensor names on cabinet charts, Overview legend names and alert cards, Ukrainian periods/units/energy wording), #2039 (comparison CSV export, residual wording), #2042 (Графіки shows only the cabinet's sensors; controller history on Контролер; one energy export), #2044 («Відкрити паспорт» from the no-location notice; energy period in words).
- **`:443`/`:3105`:** build `MlLuEVPwYg-Fu0_JfIjJN` (prepare 734, execute 735 `HTTPS_FRONTEND_GREEN`), rollback `e3aaa362`. Broker 1.19.0 pruned 12+ superseded verified deploy copies after the GREEN execute: free 21.7 → 23.94 GiB, so no owner cleanup was needed.
- **LAN, `:8443`, `:8444`:** build `hgeiwzHgPWducGoFcaQ09` (prepare 736 with the 1.19.0 space check and PREVIEW_GREEN, execute 737 `STAGE2_FRONTEND_GREEN`), rollback `e3aaa362`/`k7qt4O3r6CJ78xglonZk9` verified.
- **Verified 08:06 UTC:** identity on all four; `/`, `/login`, `/refrigeration`, `/refrigeration/compare`, `/energy`, `/live` and a chunk 200; API 400/401, session 401, WebSocket 101 on LAN/`:8443`/`:8444`; `:443` 302 to OAuth; Device Agent MQTT connected, queue 0 (`degraded` only for the disconnected Embraco Sync unit 2). Free 20.73 GiB; the next LAN build will need the superseded `ae4e57c4` stage2 image removed (owner approval).

## 2026-12-03 — Operator Broker 1.19.0 installed (#2033); pilot UX part 3 merged

- **Broker 1.19.0:** owner package (`75006fe2…`, payload main `0e1954fd`) upgraded 1.18.0 → 1.19.0 under the broker and HTTPS locks: `ACCEPTANCE_OK version=1.19.0`, audit chain verified (727 entries, the 724 earlier entries unchanged), production switches in 24 h unchanged, grant `frontend-release` `c5a1f5e2…` active with 12 switches. Dev-side check: `broker.list` 1.19.0, installed file sha256 `70e76f6a…` = main. 1.18.0 retained for rollback. LAN prepare now checks space before staging and leaves no artifact copy after a failure; verified deploy copies are pruned after a GREEN execute.
- **Merged, not deployed:** #2037 (#2036: create → «Додати датчики» in one step, catalog controller link to the cabinet's Контролер tab, comparison metric Температура/Потужність/Компресор, cabinet sensor names on cabinet charts, Overview legend names and alert cards, Ukrainian periods/units/energy wording). Next: #2039 (comparison CSV export), then one consolidated release.
- **Production unchanged:** `e3aaa362` on all interfaces.

## 2026-12-02 (6) — ОНОВЛЕНО: consolidated release e3aaa362 on all interfaces; Stage 2 leftovers cleaned; acceptance

- **Release `e3aaa362`** (#2032 operator simplification part 2 on top of #2022/#2025): LAN, `:8443`, `:8444` build `k7qt4O3r6CJ78xglonZk9` (prepare 579 incl. PREVIEW_GREEN, execute 580 `STAGE2_FRONTEND_GREEN`, rollback `ae4e57c4` verified); `:443`/`:3105` build `NtAVO6E126hhiq_TTE2Wt` (582/583 `HTTPS_FRONTEND_GREEN`, rollback `ae4e57c4`).
- **Verified 17:54 UTC:** identity on all four; `/`, `/login`, `/refrigeration`, `/refrigeration/compare`, `/energy`, `/live` and a chunk 200; API 400/401, session 401, WebSocket 101 on LAN/`:8443`/`:8444`; `:443` 302 to OAuth; Device Agent MQTT connected, queue 0 (`degraded` only for the disconnected Embraco Sync unit 2).
- **Space incident (#2033):** two LAN prepares (572, 576) stopped by the reserve before the build and each left a `failed-prepare` workspace with its artifact copy. Owner-approved image removal (570, `2d423452`) and a one-time cleanup (578, manifest `68d355d1…`: the two failed prepares and the archives of superseded `84cf45e7`, `6cf07cf3`, `cd6b5925`, `2d423452`; 30 evidence files preserved and SHA-256 verified in `~nexolab/nexolab-evidence/stage2-leftovers-20261202`). Root cause fixed in Broker 1.19.0 (PR #2034): space check before staging, no regenerable copy kept after a failed prepare, verified deploy copies pruned after a GREEN execute. Free 21.95 GiB after the release.
- **Acceptance:** `docs/operations/inventory/pilot-acceptance-2026-12-02.md` (CI on the released head and production read-only checks; open: Embraco reconnect, 7 obsolete bindings by an operator, backend/agent after DR #1428).
- **Release discipline:** production updates pause after `e3aaa362`; next work goes into one consolidated release.

## 2026-12-02 (5) — ОНОВЛЕНО: consolidated pilot release ae4e57c4 on all interfaces; Broker 1.18.0

- **Broker:** owner package installed Operator Broker 1.18.0 directly over the Pi's 1.16.0 (`676cb71f`; 1.17.0 had never been installed) under the broker and HTTPS locks; installed file = pin `1e54e500…`. The `frontend-release` grant now allows 12 switches per rolling 24 h for 30 days (grant `c5a1f5e2…`); the 4 switches used before the upgrade stayed counted (history = audit chain). #2027, PRs #2028/#2029 (install acceptance proves the direct 1.16.0 → 1.18.0 upgrade, rollback and roll forward).
- **LAN, `:8443`, `:8444`:** `ae4e57c4` build `y3RWFo6-DOofggatQTKNT` (prepare receipt 561 incl. PREVIEW_GREEN against the real backend; execute receipt 562 `STAGE2_FRONTEND_GREEN`). Rollback target `5165cb71`/`Ka6XodKbcpTTnJsKUR0dJ` (verified).
- **`:443`/`:3105`:** `ae4e57c4` build `eSQrPr-G2mLmP_kDTaOk0` (prepare 565, execute 566 `HTTPS_FRONTEND_GREEN`). Rollback target `5165cb71`. The first prepare (563) refused at 20.19 GiB free (reserve kept, nothing extracted); a regenerable build-cache cleanup freed 2.1 GiB.
- **Verified ~13:56 UTC:** runtime identity on all four; `/`, `/login`, `/refrigeration`, `/refrigeration/compare`, `/energy`, `/live` and a chunk 200 on LAN, `:8443`, `:8444`, `:3105`; API `400` without organization, `401` with it, session `401`; WebSocket `/api/v1/telemetry/live` `101` on LAN, `:8443`, `:8444`; `:443` 302 to OAuth. Device Agent: last sample seconds old, queue 0, MQTT connected; `degraded` only for the one endpoint of the intentionally disconnected Embraco Sync unit 2.
- **In the release:** move a sensor between cabinets (#2021/#2022); operator-first cabinet pages (#2023/#2025): charts without global Live parts and with a cabinet-scoped sensor picker, text buttons, Ukrainian controller copy, quality-only labels, Overview tiles without raw quality codes.
- **Space:** free 21.89 GiB; the 2d423452 inbox ZIPs removed (neither live nor rollback). The next LAN build (≥ 23 GiB) needs the superseded 2d423452 dashboard image removed with an owner approval.
- **Not changed:** Telemetry Service, Device Agent, DR #1428, network, hardware; exception #1447 expires 2026-12-08 without renewal.

## 2026-12-02 (4) — Consolidated pilot release ae4e57c4 built and staged; deploy at the next grant window

- **Merged:** #2022 (move a sensor between cabinets in one confirmed step; a partially completed move keeps the sensor addable), #2025 (#2023 operator-first pages: cabinet and comparison charts without the global Live parts, with a cabinet-scoped sensor picker; text buttons «Додати вітрину» and «Відкрити»; Ukrainian controller copy; quality-only labels; Overview tiles without raw quality codes), #2024 (state formatting).
- **Release `ae4e57c4`:** CI run 46869435738. LAN ZIP `0ea5c413…` build `y3RWFo6-DOofggatQTKNT` (same-origin, contract PASS); HTTPS ZIP `c34f63d1…` build `eSQrPr-G2mLmP_kDTaOk0` (Funnel origin, PASS). Both SHA-256 verified and staged.
- **Not deployed yet:** the `frontend-release` grant shows 4 of 4 switches in the last 24 h (2d423452 and 5165cb71 on both stacks); the first frees about 2026-12-03 07:30 UTC. Production stays `5165cb71` everywhere.
- **Space:** five superseded inbox release ZIP copies removed by the agent (CI artifact copies; digests stay recorded): free 22.83 GiB with both new ZIPs staged. The LAN build needs ≥ 23 GiB after staging, so an owner approval was requested for broker `storage.remove-images` with manifest `032625df…` (one superseded stage2 dashboard image; `storage.image-references`: rollback references 0, not protected, no container).
- **Audit:** operator usability audit recorded in `docs/operations/inventory/pilot-simplicity-audit-2026-12-01.md`. The 7 obsolete sensor bindings are removed by an operator with «Прибрати з вітрини»; measurements stay.
- **Not changed:** Telemetry Service and Device Agent (activation after DR #1428); exception #1447 expires 2026-12-08 without renewal.

## 2026-12-02 (3) — ОНОВЛЕНО: release 5165cb71 on all interfaces

- **LAN, `:8443`, `:8444`:** `5165cb71` build `Ka6XodKbcpTTnJsKUR0dJ` (prepare receipt 542 incl. PREVIEW_GREEN; execute receipt 543 `STAGE2_FRONTEND_GREEN`). Rollback target `2d423452`/`ORrLXiuD91XUOaNbZOcYa` (verified).
- **`:443`/`:3105`:** `5165cb71` build `_i9cOvc3RCDXa2NsHl3yY` (receipt 540). Rollback target `2d423452`.
- **Verified ~09:34 UTC:** identity on all four; routes and chunks 200; API 400 without organization, 401 without login, session 401; WebSocket 101 on LAN, :8443, :8444; :443 302 to OAuth; agent last sample seconds old, queue 0, MQTT connected.
- **Space:** owner-approved `storage.remove-images` removed three superseded stage2 dashboard images (21.22 → 23.74 GiB); grant cleanups after the builds; free 22.25 GiB. Live, rollback, issue-_/recovery-_ images, volumes and data untouched.

## 2026-12-02 (2) — Overview shows equipment that still reports (#2017); release 5165cb71 on :443

- **Merged:** #2018 (Overview grid without legacy channels silent for 24 h; current failures stay first). Release `5165cb71` built in CI (gates green).
- **`:443`/`:3105`:** `5165cb71` build `_i9cOvc3RCDXa2NsHl3yY` (receipt 540), verified identity, routes 200, OAuth gate. HTTPS rollback target `2d423452`.
- **LAN, `:8443`, `:8444`:** still `2d423452` (`ORrLXiuD91XUOaNbZOcYa`). The LAN build needs ≥ 23 GiB; free 21.24 GiB after the grant cleanup (+2.14 GiB). Owner approval requested for broker `storage.remove-images` (manifest `b9f1dcd6…`): three superseded stage2 dashboard images, verified read-only with `storage.image-references` (no rollback/protection reference; live and rollback images and all issue-_/recovery-_ images excluded).

## 2026-12-02 — ОНОВЛЕНО: release 2d423452 on all interfaces

- **Live everywhere:** LAN `http://192.168.1.220`, Tailscale `:8443`, `:8444` → `2d423452` build `ORrLXiuD91XUOaNbZOcYa` (`deploy.lan-frontend` prepare GREEN incl. preview against the real backend, execute receipt 527, `STAGE2_FRONTEND_GREEN`); `:443`/`:3105` → `2d423452` build `upxOL-vXNj1yvJpzRobWC` (receipts 503/504). Rollback targets: LAN `cd6b5925`/`Jw_9Sqy3WVvPwjYMcF0WU` (verified), HTTPS `ade0cdab`.
- **Verified (2026-12-02 ~07:50 UTC):** runtime identity on all four; `/login`, `/refrigeration`, `/refrigeration/compare`, `/energy`, `/live` and chunks 200; API fail-closed (`400 organization_header_required`, `401` with the header, `/api/v1/auth/session` 401); WebSocket `/api/v1/telemetry/live` 101 on LAN, :8443, :8444; `:443` 302 to OAuth; containers healthy; Device Agent last sample seconds old, queue 0, MQTT connected.
- **Not changed:** Telemetry Service `recovery-75ceb4654afb` and Device Agent `quick-agent:1490` (activation after DR #1428, plan in `docs/operations/backend-agent-activation-after-dr-1428.md`).
- **Space (#2012):** owner v2 part A pruned the HTTPS copies of 6cf07cf3 and a3ca5f9e; owner v4 preserved and SHA-256 verified the evidence of six workspaces in `~nexolab/nexolab-evidence/workspace-preservation-20261202` (incl. the three 1522 activation reports, baseline.json and rollback.compose.yaml), passed the in-use check, and approved `storage.remove-workspaces` (manifest `f72064ff…`): nexolab-1522-release-469485b0, the 2026-12-02 failed LAN prepare, the ade0cdab LAN archive, the PG17 1445 fixture, 1468 output and 1518 validation checkout removed (21.75 → 23.38 GiB). Reserve 20 GiB unchanged; LAN rollback archive and recovery data untouched.
- **Embraco Sync unit 2:** intentionally disconnected by the Product Owner (timeouts since 2026-12-02 07:10:58 UTC are expected, not a fault). Diagnostics paused until reconnection; configuration, controller binding and history kept. Every other device is acquired normally.

## 2026-12-02 — Release 2d423452: `:443` live; LAN/:8443/:8444 blocked by disk

- **Grant:** `frontend-release` now 4 switches/24 h, 30 days (verified with `broker.grants`; 2 used before this window).
- **`:443`:** `deploy.https-frontend` prepare (receipt 503) and execute (receipt 504) GREEN: source `2d423452`, build `upxOL-vXNj1yvJpzRobWC`. Verified: `:3105` runtime identity, `:443` → 302 OAuth gate, `/login`, `/refrigeration`, `/refrigeration/compare`, `/energy`, `/live` 200, chunks 200. Rollback target: `ade0cdab`.
- **LAN, `:8443`, `:8444`:** still `cd6b5925` (`Jw_9Sqy3WVvPwjYMcF0WU`). LAN prepare (receipt 507) stopped `DISK_RESERVE_20GIB_PLUS_2GIB_FAILED` at 20.93 GiB free; production unchanged, workspace restored. Artifact `e6ee8608…` (build `ORrLXiuD91XUOaNbZOcYa`) is staged.
- **Space:** regenerable cleanup freed 16 MB; seven superseded release ZIPs and the agent's own temp/evidence copies removed (keep rules: LAN live, LAN rollback target, HTTPS stack). Owner script `owner-outbox/owner-package-https-prune-20261202.sh` (sha256 `6a69f668…d171`) removes only unreferenced HTTPS release copies.

## 2026-12-01 (6) — Integration evidence; two defects fixed; release 2d423452

- **Merged:** #2005 `c9800e04`, #2007 `8170b3f4`, #2009 `2d423452`.
- **Isolated integration:** pilot browser flow incl. energy-meter link against the merged backend passed (run 46725602786); Device Agent Fleet acceptance proves `stale_after_seconds` agent → MQTT → PostgreSQL (run 46709990120); PostgreSQL migration test covers 0044 refusal with data, export-and-clear, and round trip 0044 → 0039 → 0044.
- **Defects fixed:** stale cached `latest` after the live stream stopped (#2006); pickers used the location id instead of the transport node (#2008).
- **Activation plan:** `docs/operations/backend-agent-activation-after-dr-1428.md` (gates, window, guarded rollback). Backend and Device Agent stay inactive until DR #1428.
- **Release:** frontend `2d423452` (LAN `e6ee8608…`, HTTPS `9d00022e…`) supersedes `7353d995`; deployment in the next grant window.

## 2026-12-01 (5) — Exception approved; blocked backend/agent PRs merged (not activated)

- **Product Owner decision (#1447):** 18 exact telemetry-service tuples through 2026-12-08, CI and merge only. Verified before merge against #1998's own fresh scan (run 46676620382): same CVEs and installed versions, no fixed version, 0 CRITICAL in all images. #1979 then removed `libudev1` and its tuple (17 remain). No automatic renewal.
- **Merged:** #1998 `016a6474`, #1979 `8dd49dea`, #1969 `cb3cad86`, #1972 `bf03c90a`, #1992 `962414e7`, #1993 `61a14519`, #1995 `2c09e4df`, #2000 `ee8aa86e`, #2002 `daf8b284`.
- **Not activated:** production backend and Device Agent changes (sensors from any location, declared freshness, energy-meter links, image hardening) stay undeployed until DR #1428. The frontend energy-meter card stays hidden until the backend endpoint is deployed.
- **Release:** frontend `7353d995` is the consolidated release (no frontend change since); deployment in the next grant window.
- **Embraco:** temperatures `unknown` because the engineering scale is unverified (#1603); needs HMI evidence.

## 2026-12-01 (4) — Registry report: actual equipment, obsolete records, freshness

- **Report (owner-run, read-only, 12:53 UTC):** 7 commissioning records, 40 reporting identities, 263 series, 16 cabinet sensor bindings, 1 controller binding, 0 registered instruments.
- **Actually connected:** Dixell XJP60D sections unit 1 (6 probes) and unit 7 (2 probes) on adapter A10Q34QC; Embraco Sync unit 2 (compressor/state valid, its temperature registers report `unknown`); two SDM120M meters (commissioned identities); Waveshare 8AI.
- **Obsolete (silent > 24 h, history kept):** legacy XJP60D identities K1, K2, K101–K138 (replaced by the section profiles); LE01MP-200..203 (W1–W4); legacy `SDM120M-1` (replaced by the commissioned identity). The commissioning record `dixell-xjp60d` unit 2 is active but produces no data (superseded).
- **Obsolete bindings:** CoolJet `106-02`; CoolesSlim VCC L1250 — all six probes (126-04 … 131-06). The cabinet page now offers «Прибрати з вітрини» for them (unbind, history kept) once released.
- **Freshness:** `stale_after_seconds` is NULL for every series — the agent never declared it. Fixed in #1992 (agent) and #1993 (refrigeration validity); both wait for #1447 and DR #1428.
- **Merged:** #1990 `089dcab4`, #1996 `7353d995`. Energy-meter link to a cabinet: backend #1995 (blocked), frontend card hidden until the endpoint exists.

## 2026-12-01 (3) — Pilot continuation: comparison, controller binding, registry report

- **Merged:**
  - #1980 — Read-only instrument registry report (owner-run) for #1963: PR #1981 `8db198db`.
  - #1982 — Compare temperatures of several cabinets on one chart: PR #1983 `e96f8bfb`.
  - #1984 — Bind an already connected controller to a cabinet in two clicks: PR #1985 `8611dc6f`.
  - #1986 — Remove remaining hard-coded KK1/KK2 topology from dashboard and energy copy: PR #1987 `1f1ec9ac`.
- **Comparison (#1982):** `/refrigeration/compare` puts the temperature sensors of up to 8 cabinets on one shared chart (one scene across equipment, «Вітрина · датчик», 24-line budget shared across cabinets).
- **Controller binding (#1984):** the cabinet Overview/Controller tabs offer Embraco controllers that send data on the cabinet node; one click binds through the deployed endpoint. Energy meters have no backend cabinet link; that change is backend and waits for DR #1428 and the exception decision.
- **Registry (#1963):** owner-run read-only report `docs/operations/inventory/nexolab-instrument-report.sh` (owner-outbox copy sha256 `2d7b30c193c6723d964fcc22b0d1e113aa5b59858616feef91ff0de5e635e138`). Nothing retired until the report confirms obsolete instruments.
- **Vulnerabilities:** #1979 removes apt and libudev1 (libsystemd0 stays: coreutils and PAM need it); 19 HIGH without a fix remain. The exception (#1447) expired 2026-11-30; renewal is a Product Owner decision.
- **Release:** frontend `a3ca5f9e` prepared for `:443`; LAN and `:443` switch in the next grant window with a consolidated release from main. No Modbus writes, hardware changes or data deletion.

## 2026-12-01 — Pilot #1950: KK1/KK2 decoupling, raw CSV export, phone layout, browser acceptance PASS

- **#1962 frontend (#1964):** a cabinet no longer preselects a climate chamber; «Місце розташування» is optional. One picker rule for the cabinet panel and the scheme editor: connected instruments first; legacy catalog channels silent for 24 h collapsed as «неактивні» (never deleted); conflicts name the other cabinet.
- **#1968 backend (PR #1969, open):** catalog probes of every location on the node, KK1/KK2 only metadata; a cabinet without location uses the commissioned or single catalog node; revoked nodes refused. Blocked by CI (see below); production only after DR #1428.
- **#1965 (#1966):** «Експорт CSV» on cabinet charts exports RAW measurements of the selected series for the visible interval, from each sensor's binding time, formula-safe. Correction: #1955 had claimed export the embedded explorer did not have.
- **Phone layout:** cabinet tab grids (#1974) and Live channel picker groups (#1976) fit 360 px; found by an element diagnostic in the acceptance run.
- **#1967 (#1970): browser acceptance PASS** in the isolated fixture: create a cabinet by name → add two connected sensors → rename (channel and history unchanged, verified via API) → fresh measurements published after binding shown as current → charts with the cabinet series → CSV with rows for both sensors under the operator's names → no overflow at 360/1440 px. The fixture's frontend WebSocket URL was dead (`/ws/telemetry`); fixed to `/api/v1/telemetry/live`.
- **Blocked:** the Container supply-chain gate fails for backend PRs because the Product Owner's telemetry-service vulnerability exception expired on 2026-11-30 (#1447); #1969 and #1972 wait for a PO decision. #1963 production inventory reconciliation needs an authorized read of the production registry. LAN prepare of the next release needs ≈0.94 GiB more.
- **Live:** pilot release `cd6b5925` on LAN/:8443/:8444; `:443` still `ade0cdab`. No Modbus writes, hardware changes or data deletion.

## 2026-12-01 — Pilot monitoring first (#1950): simple cabinet setup and daily monitoring

- **Product Owner decision:** NEXOLAB is a pilot monitoring system. Simplicity first; further ISO/IEC 17025 work, formal approvals, metrology procedures and formal reporting are **deferred, not completed**. Formal controls already merged (#1930–#1938) stay in force for formally issued records.
- **Audit:** creation needed 8 fields; sensors could be attached only via the layout editor; the cabinet page showed no sensor readings and charts needed a controller; technical tabs and English copy in the main flow.
- **Merged (frontend only, deployed backend endpoints):**
  - #1951 — Statistics panel hidden on a server without the statistics endpoint (release compatibility): PR #1952 `45249a4f`.
  - #1953 — WP-A: create a refrigeration cabinet with only a name: PR #1957 `c151d627`.
  - #1954 — WP-B: cabinet sensors first; add, rename, remove without the layout editor: PR #1958 `479de317`.
  - #1955 — WP-C: cabinet sensor charts, statistics and export without a controller: PR #1959 `bb955527`.
  - #1956 — WP-D: simpler cabinet navigation; technical areas under «Розширене»: PR #1960 `cd6b5925`.
- **Acceptance target:** an operator creates a cabinet by name, adds already connected sensors, renames them (history kept), and sees readings, states, charts, statistics and export on the cabinet page.
- **Release:** Pilot release cd6b5925 (build Jw_9Sqy3WVvPwjYMcF0WU, LAN artifact b47575ce) LIVE on LAN, :8443 and :8444 since 2026-12-01 08:03 UTC via grant (6cf07cf3 was live 07:17-08:03); :443 still ade0cdab — HTTPS artifact 8dd0c60e (build hZVgi3RTiex5oU9vTXvmD) staged, prepare needs ~0.6 GiB more than the 20 GiB gate; next switch window ≈ 2026-12-02 07:17 UTC.
- **Open:** browser task-based acceptance in CI; controller/energy-meter association to a cabinet; production backend changes stay gated by DR #1428. No Modbus writes, hardware changes or data deletion.

## 2026-11-30 — Sessions and reporting audit (#1300 → #1939): WP1–WP9 merged

- **Audit** of session setup, equipment/sensor selection, lifecycle, charts and statistics, traceability, reports and ISO/IEC 17025 (7.5, 7.8, 7.11 partial; 6.4/6.5 missing) split into nine Work Packages:
  - #1930 WP — Server-set event times, client clock-skew limit, ordered session events: PR #1943 `ca114296` (backend).
  - #1931 WP — Session chart and history cover the whole session period: PR #1940 `d30575c2` (frontend).
  - #1932 WP — The person who generated a report cannot approve it: PR #1942 `899767fc` (backend).
  - #1933 WP — Typed reasons for complete/cancel/archive; signed-in operator; no pre-filled approval reason: PR #1941 `4c15fe6c` (frontend).
  - #1934 WP — One statistics module for the session screen and the protocol: PR #1944 `e6841957` (backend).
  - #1935 WP — Protocol v3 for ISO/IEC 17025 7.8, issued after approval: PR #1948 `e76667a3` (backend).
  - #1936 WP — Instrument identity and calibration frozen at session start; expired calibration blocks it: PR #1945 `963a7da8` (backend).
  - #1937 WP — Database-level immutability of session evidence; binding intervals; audited edits: PR #1946 `63b50c42` (backend+migration).
  - #1938 WP — Wizard and API agree; replay checks the action; Ukrainian copy: PR #1947 `15e18270` (backend).
- **Review:** Codex returned to service and found real defects on most PRs; every finding was fixed with a test before merge. All merges at exact-head GREEN with resolved threads.
- **WP8 design note:** a re-added channel reopens its binding row (binding-specific limits stay attached); the closed interval is recorded in the append-only removal/re-add events; triggers forbid rewriting it.
- **Not deployed:** frontend parts ship with the next consolidated release (6cf07cf3 predates them). Backend parts and migration `20261130_0043` stay merge-only until DR #1428 passes. No production backend change.
- **Local checks:** affected session/report/retention suites (191 passed); the full backend suite exceeds the local 40-min bound on the Pi, CI is authoritative. No hardware, Modbus or production data touched.

## 2026-11-30 — Product work merged; consolidated release 6cf07cf3 built and prepared, switch waits for the grant window

- **Merged since ade0cdab:**
  - #1915 (#1845) residual operator copy on Overview, Live and the shared chart.
  - #1916 (#1852) shared commissioned-name hook and Overview inventory names. Correction: the auth "bug" in its description did not exist.
  - #1917 (#1853) stale and disconnected categories from the Overview's freshness; counts follow categories.
  - #1919–#1922 (#1918) layout editor: copy, load error with retry, undoable reset, cancel confirm, unsaved-changes guard on in-app navigation.
  - #1924–#1926 (#1923) onboarding: a scan survives adapter-poll failures; a failed quick add is correctable and resumed instead of duplicated; «Метрологічний реєстр сигналів».
  - #1928 (#1927) energy cards check counter continuity at ≤ 6 checkpoints per node.
- **Codex review quota was exhausted** during the last PRs. The final diffs were self-reviewed; every merge was at exact-head GREEN CI with no unresolved threads.
- **Release candidate** `6cf07cf3acd1f40476a4f07c7d8fac9ed563fc2f`, run 46438221179:
  - LAN `837bf0d3…` (build `4BBGmh3BK0Gg630M5qqTX`, same-origin, contract PASS) — `prepare` passed (`STAGE2_CHECK_PASS NO_WRITES`; #1898 archived the ade0cdab workspace);
  - `:443` `534c27e5…` (build `Jlk3eF8PBDxNz4eo1uTuA`) — `prepare` passed (`HTTPS_FRONTEND_PREPARE_PASS`).
- **Switch:** the `frontend-release` grant allows 2 production switches per 24 h; both were used for ade0cdab at about 07:40–08:01 UTC. The executes run when the window frees, with automatic verification and rollback to `ade0cdab`.
- **Production:** `ade0cdab` on all four interfaces. Free 24.7 GB after the LAN prepare.
- **Audits filed:** #1918 (layout editor), #1923 (onboarding), #1927 (energy).

## 2026-11-30 — Product development mode (Product Owner decision)

- **Priority order:**
  1. #1845 residual technical copy (Live Data, Overview, shell)
  2. #1852 friendly names everywhere
  3. #1853 navigation by grants and status categories
  4. Unified Chart Experience & Rendering Stability remainder (#1804)
  5. equipment layout editor audit
  6. simpler instrument setup
  7. energy monitoring
  8. test sessions and reporting
- **Infrastructure:**
  - no new broker versions or repeated SSD inventories for small gains; the installed disk monitor (#1877) is the source of truth;
  - DR #1428 stays the gate for the production backend and telemetry retention;
  - when DR is blocked, product work continues.
- **Releases:** consolidated and verified, built in GitHub CI; no per-fix deployments.
- **Pending infrastructure (owner, no agent action needed):** the `owner-package-inbox-20261130.sh` package (broker 1.17.0 plus approval for the 47e9dd94 ZIPs) is optional. If it is run, the agent removes the ZIPs and starts the first DR backup at ≥ 28 GiB.

## 2026-11-30 — Broker v1.17.0 inbox ZIP retention (#1911) merged; owner package for the 47e9dd94 ZIPs

- **#1911 merged (PR #1912, `339c12a1`):** `storage.inbox-report` and `storage.remove-inbox-artifacts` (approved, never grantable).
  - A ZIP is kept when its release is live, the LAN rollback target, or in the top two HTTPS stack entries.
  - It is also kept when it is in the stack without its `/opt` directory, when a record names it, or when anything is unknown: the gateway is unreachable, a transition is pending, the live identity differs from the stack top, or the LAN workspace has no completed execute.
  - Removal also needs CI evidence in the owner-approved manifest: same digest, ≥ 6 h until the artifact expires.
  - Codex had 8 findings over 3 rounds; all are fixed with tests (141 broker tests).
- **Dependencies of the 47e9dd94 ZIPs:**
  - LAN rollback is `84cf45e7` (image and archived workspace).
  - HTTPS rollback uses `/opt` release directories, not ZIPs; the owner's report showed every HTTPS directory as `keep`.
  - The 47e9dd94 Stage 2 image and archive were removed with G2/W2, so the LAN ZIP is not a rollback input.
  - The repo mentions the digests only in release-history docs.
  - CI artifacts with the same digests stay downloadable until 2026-12-04T10:07Z/10:09Z (run 45979028259).
- **Manifest I1** `0d3c2bd4…0ea6` (2 ZIPs, 0.41 GiB). Owner package `~/owner-package-inbox-20261130.sh` (`f10a001a…67e7`): broker 1.17.0 plus approval I1.
- Free 27.72 GiB. After I1 ≈ 28.1 GiB clears the `backup.start` gate; the agent then starts the first DR backup with metrics.

## 2026-11-30 — M1 executed: 27.75 GiB free, 0.25 GiB short of the DR gate

- `storage.remove-workspace-paths` M1 (receipt 235): `node_modules` removed (0.80 GB). The broker kept both `c296c58f` frontend artifacts: production deployment summaries (`runtime/deployments/202610*/summary.txt`) and the #1327 continuation scripts name them, so they are rollback and evidence dependencies.
- Free 29,797,175,296 B (27.75 GiB). `backup.start` needs 28 GiB; the target is ≥ 32 GiB. No regenerable data is left under the grant (build cache 0; journal already vacuumed).
- Next (owner): run the space package again with `--prune-https` (only HTTPS release copies that are not live, not in the release stack and not named by a unit file). Optionally delete the 47e9dd94 inbox ZIPs (`a7e8fbac…`, `c48df0cb…`, 0.41 GiB; 47e9dd94 is no longer the rollback target).

## 2026-11-30 — DR package installed; checkout inventory: ≈ 1.1 GiB safe in the checkout, 32 GiB needs `/opt` and owner decisions

- **Owner package verified on the Pi:** broker 1.16.0; `backup.health` shows the config and backup directory present and `nexolab-dr-backup.service` loaded, with the timer deliberately absent; approval `owner-approvals-dr-20261130.jsonl`; free 27.0 GiB.
- **Inventory (`storage.workspace-tree`, `commander-workspaces/nexolab-platform`):**
  - `guarded-update-1313-df5485f6` (17.95 GiB) holds:
    - offline recovery packages `nexolab-offline-recovery-{df5485f6ece4,c296c58f3cb2}-tooling-*-protected-arm64` with evidence;
    - seven `reissue-1343` packages (1.79 GiB each, only 0.20 GiB unique each, the rest hard-linked), each with evidence;
    - `prepare-*` extracts of the same recovery bundles;
    - nested checkouts. **All kept.**
  - `release-1376-energy-export` (2.56 GiB) and `release-1381-runtime-identity` (1.90 GiB) are accepted release storage with evidence and an offline recovery bundle. **Kept.**
  - Safe: `node_modules` (0.74 GiB, git-ignored) and two superseded `c296c58f` frontend artifacts (0.39 GiB). Manifest M1 `f892c2cf…8370`, 1.13 GiB.
  - One uncommitted tracked change (`src/features/security/local-auth.ts`), preserved.
- **Gap to the target:** ≈ 28.1 GiB after M1 is enough for the 28 GiB `backup.start` gate, but not the 32 GiB target. The next lever is old HTTPS release copies in `/opt/nexolab-external/releases` (9.3 GiB under `/opt`). The agent cannot measure them, so the owner package reports them and removes only unreferenced ones on `--prune-https`.
- **Broker defect noticed:** `git status` permission warnings (dirs not readable by `nexolab`) are mixed into the status output. Removal safety is not affected, because tracked content is refused through `ls-files`. To fix in the next broker change.

## 2026-11-30 — DR #1428 owner package; broker v1.16.0 sub-path inventory (#1906) merged

- **#1906 merged (PR #1907, `09533d6c`), broker v1.16.0:**
  - `storage.workspace-tree` (read): inode-deduplicated sizes, freeable bytes (hard links shared outside excluded), git state, recovery hints, nested and bare repositories, uncommitted tracked changes;
  - `storage.remove-workspace-paths` (approved, never grantable): only ignored or untracked sub-paths without tracked files, nested repositories, protected or evidence names below, or outside references.
  - Codex had 12 findings over 6 review rounds; all are fixed with tests (134 broker tests).
- **Why an inventory first:** the repo records show that `guarded-update-1313-df5485f6` holds recovery and runtime evidence (#1321, #1323) referenced by `LAST_CHECKPOINT`/`ACTIVE_SPRINT`, and it was hard-link deduplicated on 2026-11-23. A plain size overstates what deleting it would free, and much of it must be kept. The agent cannot read the owner home (sandbox), so the inventory runs through the broker after the upgrade.
- **One owner package:** `~/owner-outbox/owner-package-dr-20261130.sh`, SHA-256 `70a6d211c68a7df992e2e44eab692eb396141998736a88bac85d34354f712bc3`; 19 pinned files, SHA256SUMS `d0f96a04…de9d`, all from `main` `09533d6c`.
  - Phase A verifies.
  - Phase B:
    - broker 1.16.0;
    - DR-A code;
    - site config from `docker inspect`;
    - local key creation (only the key id is printed);
    - DR plan (capacity refusal reported, not fatal);
    - DR unit (no timer);
    - SSD monitor unit and timer with a verified first run;
    - a `backup.start` approval for 24 h.
  - It supersedes `broker-upgrade-v1.15.0.sh`.
- **Next (agent, after the package):** `storage.workspace-tree` inventory of the checkout, then an exact sub-path manifest (owner approval) aiming at ≥ 32 GiB free, then the first DR backup through the broker, with before, during and after metrics.

## 2026-11-30 — Owner package 2026-11-30 executed: G2/W2 cleanup, `:8444` (#1874) works; broker v1.15.0 (#1903) merged

- **Verified on the Pi:** `owner-approvals-20261130.jsonl` (3 approvals) and the 3 superseded ZIPs deleted; 6 kept ZIPs present.
- **SSD (broker):**
  - G2 (receipt 213): `wp2c-stage2-47e9dd943484` deleted, volumes unchanged, 23.28 → 24.11 GiB;
  - W2 (receipt 214): all 20 zero-reference workspaces removed (≈ 3.18 GB);
  - free 29.07 GB (27.08 GiB), ≈ 7 GiB above the reserve.
- **`:8444` (#1874):** `network.tailscale-lan-route action=apply` (receipt 215) set `/` → `http://127.0.0.1:80`; other serve entries unchanged.
  - Independent check: `:8444` = `:8443` (gateway health 200, `ade0cdab` / `Ok6BPioQ5LLKOeT4u1uH0`, session 401, WebSocket 101, 10 routes 200).
  - The op reported `ok: false` only because its criterion required 401 from `telemetry/latest` (the gateway answers 400 before auth). Its restore (`serve set-config --all`, exit 0) did **not** change the live handler, so the approved target state stayed. Backup `lan-route-before-8444-20261130T085102Z.json`.
- **#1903 merged (PR #1904, `ff424b0b`), broker v1.15.0:**
  - the probe checks `/api/v1/auth/session` = 401;
  - restore re-applies the saved `/` handler explicitly and reports `restored: true` only when live status matches;
  - a legacy backup restore is reported unverified.
  - Codex found 1 P2 issue; it is fixed.
  - Owner upgrade: `~/owner-outbox/broker-upgrade-v1.15.0.sh` (`0ef7059a…70c1`). Not urgent; it matters for the next network change.
- **DR #1428 (`backup.health`):** the units `nexolab-dr-backup.{service,timer}` are not installed, `/etc/nexolab/dr-backup.json` is absent, and there are no bundles; free 27.07 GiB of the 28 GiB that `backup.start` needs. The DR install and its encryption key are owner-only.

## 2026-11-30 — Consolidated frontend release ade0cdab live on LAN, `:443`, `:8443`, `:8444` (autonomous, grant)

- **Source:** `main` `ade0cdab1e39e524a88a98a733abd9a2ec635ea2` (#1878 compact legend, #1890 operator names, #1891 status categories). Backend unchanged (DR #1428).
- **Broker 1.14.0** installed by the owner (verified with `broker.list`). The grant has used 2 of 2 switches in 24 h.
- **LAN / `:8443` / `:8444`:** artifact `41367360af07c0ecea21640622330ed0ad3f1cb9ab90db53d7dd6b6ebc734268` (run 46376839611, same-origin, contract PASS), build `Ok6BPioQ5LLKOeT4u1uH0`.
  - `prepare`: #1898 archived the live workspace itself (`nexolab-wp2c-stage2-84cf45e7-archived-20261130T074849Z`, then again at `…T075746Z` after the failed first attempt below); stage/build/preview/check pass, `STAGE2_CHECK_PASS NO_WRITES`.
  - `execute`: `ROLLBACK_IDENTITY_VERIFIED 84cf45e7`, `STAGE2_PREFLIGHT_PASS`, `STAGE2_FRONTEND_GREEN`. Rollback: `deploy.lan-frontend phase=rollback` → `84cf45e7`.
  - The first LAN artifact `40fa8fce…` (built with direct `:8082` inputs) failed `stage` with `RUNTIME_CONTRACT_NOT_SAME_ORIGIN`; #1898 restored the live workspace (`restored: true`, partial kept as `…-failed-prepare-20261130T074851Z`). Production was not changed. The procedure doc now uses same-origin inputs.
- **`:443`:** `ade0cdab` / `RIdAJppQzsL70Fu-K7MIm` (artifact `c016fb39…`), `HTTPS_FRONTEND_GREEN`, rollback through the v2 tool → `84cf45e7`.
- **Verified after deploy (agent, no browser login):**
  - identity `ade0cdab` on `192.168.1.220`, `172.18.48.66:3000`, `:8443`, `:8444`; `:3105` = `RIdAJppQzsL70Fu-K7MIm`; public `:443` 302 to OAuth;
  - 10 routes 200 and 14/14 chunks 200 on LAN, `:8443`, `:8444`;
  - LAN gateway (`192.168.1.220`, `127.0.0.1`) and `:8443`: gateway health 200, `/api/v1/auth/session` 401 without login, WebSocket 101;
  - telemetry ready (database/MQTT ready, queue 0, lag 0.17 s, last persisted 08:02:53Z).
- **Not verified / open:**
  - `:8444` API and WebSocket answer 404 (pre-existing #1874: Tailscale `:8444` reaches the dashboard directly). The fix `network.tailscale-lan-route action=apply` is a network change that is never grantable; owner approval script `~/owner-outbox/approve-8444.sh`.
  - Signed-in browser acceptance (charts, legend, names, categories) is the owner's.
  - `100.113.204.81:80` (Tailscale IP, port 80) serves an older dashboard identity `08f1c8a4ed92` / `MCPKmYsrQCxN9zwMwDDnV`; it is not one of the four release interfaces. Recorded, not changed.
- **SSD:** 22.06 GB free after the LAN build (reserve 20 GiB kept). Superseded inbox ZIPs `40fa8fce…` (invalid LAN contract), `ba539baa…` and `5665ccf9…` (0b07c693) can go in the next owner cleanup.

## 2026-11-30 — SSD reserve restored; `:443` on ade0cdab; #1898 merged; LAN waits for broker 1.14.0

- **Owner package verified on the Pi** (not from the message): broker 1.13.0, `frontend-release` grant active (14 days, 2 switches/24 h), approvals G and W in the inbox, 3 superseded ZIPs deleted.
- **SSD (broker, receipts 188–189):**
  - manifest G: 3 dashboard images deleted (`wp2c-stage2-210b478bed76`, `wp2c-stage2-c5bb48a1dad3`, `issue-1643-7db6e1a8`), volumes unchanged; 20.44 → 22.91 GiB;
  - manifest W: 5 workspaces removed (≈ 2.86 GB); `nexolab-1560-ui-release-staging` skipped as referenced by #1607/#1611 evidence scripts;
  - free 27.46 GB (25.58 GiB) after cleanup; 26.13 GB after downloading and preparing the ade0cdab artifacts. Reserve restored; target ≥ 25 GiB met before the release copies.
  - `telemetry.storage-report` first snapshot: PostgreSQL cluster 29.79 GB (largest relfile 12.07 GB); growth per day needs the next snapshot.
- **`:443` deployed under the grant:** `deploy.https-frontend` prepare `HTTPS_FRONTEND_PREPARE_PASS`, execute `HTTPS_FRONTEND_GREEN` (receipts 191–192). Verified: `:3105` = `ade0cdab1e39…` / `RIdAJppQzsL70Fu-K7MIm`; 10 routes 200; 14/14 chunks 200; public `:443` 302 to OAuth; telemetry ready 200; the bundle contains #1852 (technical-ID tooltips), #1853 (status categories) and the #1878 legend. Signed-in browser check is the owner's.
- **LAN / `:8443` / `:8444`:** still `84cf45e7` / `hZgwiFnOtHT1zzeKaTCMl`. `prepare` was refused (`approval_mismatch`) because the Stage 2 workspace holds the live release.
- **#1898 merged (PR #1899, `df45be8b`), broker v1.14.0:** LAN `prepare` archives the verified live Stage 2 workspace itself, after proving the artifact. If the prepare fails before the build, the live workspace is restored; a built candidate is kept so prepare can resume. Codex found three P2 issues; all are fixed with tests.
- **Owner, once:** `broker-upgrade-v1.14.0.sh` in `~/owner-outbox` (see BLOCKERS). After that, the agent runs LAN prepare and execute under the grant.

## 2026-11-30 — SSD reserve breached; owner package delivery fixed (sandbox namespace); release candidate from `main` ade0cdab

- **SSD:** free 21 323 071 488 B (19.86 GiB) — **below the 20 GiB reserve**; growth is PostgreSQL telemetry (#1551, retention gated by DR #1428). Product changes are paused until the reserve is restored.
- **Package delivery root cause:** the dev session is a systemd sandbox (`PrivateTmp=yes`, `ProtectSystem=strict`); the `/var/tmp` copy existed only in its private mount. Fixed with `/home/nexolab-dev/owner-outbox/pkg.sh` (ACL `user:nexolab`, SHA-256 `d95a2e4b…d7d0`). See BLOCKERS.
- **#1853 / #1852 merged** (PR #1891 `010d7f70`, PR #1890 `e89ad6c7`).
- **New single frontend release candidate:** `Frontend Release Artifact` run 46366239219 from `main` `ade0cdab1e39e524a88a98a733abd9a2ec635ea2` (includes #1878 compact legend, #1890 operator names, #1891 status categories). Run GREEN (build + contract checks). It supersedes `0b07c693`.
  - LAN / `:8443` / `:8444`: artifact digest `40fa8fce56f7eeb2c814293a1bb3a239347f5c318544871941b810c5759711c0`, build `9lfFcIcrTcljZ-pD8OJYl`.
  - `:443`: artifact digest `c016fb390a2c0e6361e41c742c99de8a594e677d6d2e44acb7faa5b7205cf5b5`, build `RIdAJppQzsL70Fu-K7MIm`.
  - Kept in GitHub until 2026-12-07 (rebuild if later); not downloaded while free space is below the reserve. Replaces `84cf45e7` (`hZgwiFnOtHT1zzeKaTCMl` / `hUzaQBG5v2tGcLVYrU3qL`); rollback target stays `84cf45e7`.
- **Production:** `84cf45e7` on LAN, `:443`, `:8443`, `:8444`; broker 1.7.0; no grant.

## 2026-11-29 — #1852 operator names on Live charts (PR)

- One helper `src/features/charts/operator-names.ts`: registry name → commissioned name → technical ID; the technical ID always stays in a tooltip. Live chart titles and selected-sensor chips now lead with the commissioned equipment name (controller label, only when all channels of an equipment agree) and channel name. Identities, history binding and telemetry sources unchanged.
- The owner package was unreachable for the owner account (see BLOCKERS); a readable copy is in `/var/tmp`.

## 2026-11-29 — SSD stabilization tooling merged; broker v1.13.0 owner package ready

- **Merged:** #1883 (retention policy; archived Stage 2 history only after a verified newer release), #1884 (read-only disk monitor + preflight, opt-in alerts), #1885 (`network.tailscale-lan-route` for `:8444`, #1874), #1886 (`storage.workspace-report` and owner-approved `storage.remove-workspaces`, as the owner, fail-closed reference scan), #1887 (`telemetry.storage-report`: PostgreSQL volume growth from `lstat()` only). Every Codex review finding (6 × P1, 6 × P2) fixed before merge.
- **Measured:** the daily SSD loss (≈ 0.53 GB) is PostgreSQL telemetry in Docker volumes (#1551). Headroom above the reserve ≈ 0.3 GB.
- **Owner package:** see `.project/BLOCKERS.md` (one script, SHA-256 pinned, Phase A verify-only). Production unchanged: `84cf45e7` on all interfaces; broker on the Pi is still 1.7.0, so no autonomous release was possible.
- **Next after the package:** remove images (G) and workspaces (W) through the broker, run `telemetry.storage-report` daily, deploy 0b07c693 (LAN, then `:443`) under the grant with automatic rollback, verify every interface including `:8444` API/WebSocket.

## 2026-11-29 — #1877 read-only SSD capacity monitor

- **What:** `infrastructure/observability/nexolab-disk-monitor.py` writes `disk-space.prom` (free, headroom over the 20 GiB reserve, journal, optional read-only Docker usage, 24 h forecast of days to the reserve) and offers `preflight` (`free − need − reserve`). Sandboxed unprivileged unit/timer templates; opt-in alerts (warn < 25 GiB, critical < 21 GiB, reserve in < 7 days) with promtool tests in CI.
- **Live reading (read-only):** free 21.87 GB, headroom ~0.39 GB over the reserve and slowly falling; the LAN release `0b07c693` is short by ~2.8 GB.
- **Owner, once:** install the timer (and optionally the alerts) with the next broker upgrade. Automatic regenerable reclamation and the telemetry DB forecast (#1551) are follow-ups.

## 2026-11-29 — #1876 retention policy; broker v1.8.1 archived-workspace history

- **Policy:** `docs/operations/release-retention-policy.md` defines the keep set per channel (live, one rollback target, protected/recovery, evidence; backend untouched until DR #1428) and the reclamation steps; every deletion stays an owner-approved exact manifest.
- **Broker v1.8.1:** the reference scan treats `previous_image_id`/`baseline_image_id` lines in archived Stage 2 workspaces as history only after the replacement release is live and verified (`STAGE2_FRONTEND_GREEN` execute newer than the archive), so images two releases back become eligible. The live rollback image and Stage 3 records are never downgraded. Recovery paths are never downgraded.
- **Process fix:** a background wait loop (`until … pgrep -f …`) hung for 17 h because `pgrep -f` matched its own shell. Waits now use concrete PIDs or `timeout` on the job itself; no unbounded loops.
- **Owner, once:** `upgrade` to v1.8.1 (replaces the staged v1.8.0 payload) and the `frontend-release` grant. Release 0b07c693 still waits for SSD headroom; production `84cf45e7`.

## 2026-11-28 — #1881 Operator Broker v1.8: standing owner grant for autonomous frontend releases

- **Why:** the Product Owner moved NEXOLAB to maximum autonomy (releases, rollback, verification by the agent). Every deployment still needed a single-use owner approval.
- **What:** a root-only `grant --profile frontend-release` (1–30 days, 1–4 production switches per 24 h) lets the agent run `deploy.lan-frontend`, the new `deploy.https-frontend` (pinned v2 tool, now an installer payload) and regenerable cleanup without per-run approvals. All run-time gates stay: artifact hash, expected live identity, disk reserve, preview, automatic verified rollback.
- **Never grantable:** backend, DR backup, network, Wi-Fi, image removal and service changes stay per-run owner approvals (DR #1428 is not bypassed).
- **Owner, once:** `upgrade` to v1.8 and `grant` (privilege extension → owner decision). Until then nothing changes.

## 2026-11-27 — #1878 merged; release candidate 0b07c693 staged, LAN blocked by SSD

- **#1878 (PR #1879, merge `0b07c693`):** one shared compact `ChartSeriesLegend` on every chart surface. Energy's old card-legend overrides were removed.
- **Release candidate:** LAN `ba539baa…` (`EbyMPXd60YY5pAvkTzEvC`) and HTTPS `5665ccf9…` (`Xvkh7UYHlK25RwKbhiH4g`), staged in the inbox. Details in `docs/operations/compact-legend-release-candidate.md`.
- **Gate:** the LAN `prepare` needs 23 GiB free; 21.29 GiB are free. Safe regenerable sources reach only ~22.5 GiB, so the release waits for retention policy #1876. Production stays `84cf45e7` on all four interfaces.
- **Next:** storage stabilization (#1876, #1877), DR #1428, telemetry retention #1551; product updates paused.

## 2026-11-27 — Unified Chart Experience 84cf45e7 on all four interfaces; #1878 compact legend in progress

- **`:443`:** the broker build-cache cleanup (owner approval) freed 20.35 → 22.46 GiB; the venvs were kept. The owner ran the v2 tool: `HTTPS_FRONTEND_GREEN`.
  - Verified: `:3105` = `84cf45e7` / `hUzaQBG5v2tGcLVYrU3qL`; 6 routes 200; 23/23 chunks 200; public `:443` 302; telemetry ready; 21.8 GiB free.
  - Authenticated browser acceptance on all interfaces is still the owner's; `:8444` data is broken (#1874).
- **#1878 (branch `feat/1878-compact-legend`):** one shared `ChartSeriesLegend` (approved Saved Dashboard design) for every `ChartShell` surface.
  - The card legend with text buttons is removed. Rows: colour, name, value/unit, EyeOff/Eye and Focus icons; latest ↔ cursor header; search above 4 series; instrument grouping on Saved Dashboards; stale/quality shown as text.
  - Browser evidence (`issue-1878-*.png`) is captured by the e2e suites for Overview, Live, multi-axis Live (desktop + 360 px), Saved Dashboards (360/1440/1920) and Energy. Refrigeration and Test Sessions use the same `ChartShell` legend; their browser fixtures have no plotted controller/session series, so they are covered by component tests only.

## 2026-11-27 — `:443` waits for SSD headroom; `:8444` API defect #1874; blockers reconciled

- **`:443`:** free 20.37 GiB; artifact `fa34da0d` unpacks to 593 MiB, so the v2 tool would refuse by ~216 MiB. The one-session owner package frees only regenerable data (build cache, two test venvs, ~2.7 GiB), gates at 21.5 GiB, then runs `plan`/`prepare`/`execute`. Details in `docs/operations/unified-charts-release-candidate.md`.
- **#1874:** `:8444` proxies to the dashboard directly, so the same-origin API and WebSocket fail there. Owner decision; no network change by the agent.
- **`.project/BLOCKERS.md`:** a reconciliation section lists what is open now and which older entries are superseded.
- **Next (after `:443`):** product updates paused. Priorities: DR #1428, automatic disk-space management, release retention, telemetry retention (#1551), optimized backend preparation.

## 2026-11-27 — Unified Chart Experience 84cf45e7 live on LAN, `:8443`, `:8444`; `:443` pending owner step

- **Deployed (owner approvals, broker):** cleanup 21.65 → 23.75 GiB, `STAGE2_CHECK_PASS NO_WRITES`, `STAGE2_FRONTEND_GREEN`.
- **Identities:** LAN, `:8443`, `:8444` = `84cf45e7` / `hZgwiFnOtHT1zzeKaTCMl`; `:3105` = `47e9dd94` / `30zMx48UZ8ATG5QCPdL_Z` until the owner runs the v2 tool.
- **Checks:** 6 routes × 3 interfaces 200; 23/23 chunks 200; OAuth 302; API 401 and WebSocket 101 on LAN and `:8443`; telemetry ready over 5 minutes (one 10 s health-probe timeout at 16:56 UTC, no persistence gap); 13 containers running; 20.4 GiB free.
- **Next:** owner runs the `:443` command in `docs/operations/unified-charts-release-candidate.md`; then #1852 part 2, #1853.
- **Not verified:** operator PC, 60 FPS on real hardware, owner browser acceptance.

## 2026-11-27 — Unified Chart Experience (#1866, #1867, #1868) merged; release 84cf45e7 staged, not deployed

- **#1866 (PR #1869):** cursor without flicker.
  - One cursor source under the mouse, no echo into the hovered plot, no series emphasis, a fixed inspector hint and indexed inspection.
  - Browser sweep: 0 rebuilds, p95 35 ms per move.
- **#1867 (PR #1870):** deep zoom profiled in the browser.
  - Mechanism: two group builds and two renders per committed step. Now one of each.
  - Chart work −31 % (raw) and −24 % (aggregate); FPS 49→52 and 46→48.
- **#1868 (PR #1871):**
  - solid measurement lines on every surface (setpoint dashed as a reference);
  - a shared «Повернути всі»;
  - the contract in `docs/ux/chart-interaction-contract.md`.
- **Release:** `84cf45e7`, LAN `a30e461d…`, HTTPS `fa34da0d…`. Details in `docs/operations/unified-charts-release-candidate.md`.
- **Disk:** 20.6 GiB free; the owner package frees about 2.5 GiB for the 23 GiB LAN build. Manifest D has rollback references and is not proposed.
- **Production:** `47e9dd94` on all four interfaces.

## 2026-11-27 — Chart System 2.0 on all four interfaces; #1866 cursor flicker in progress

- **`:443` (owner, v2 tool #1863):** `:3105` serves `47e9dd94` / `30zMx48UZ8ATG5QCPdL_Z`.
  - Routes and 18 of 18 static chunks answer 200.
  - Public `:443` and the OAuth gateway answer 302.
  - Ingestion lag 0.10 s; 21.0 GiB free.
  - LAN, `:8443` and `:8444` serve `47e9dd94` / `aZLeJ3e4oo4Xd5wTt-uRU`.
- **#1866 (in progress):** cursor flicker. Mechanisms found in source:
  - two cursor sources alternated under the mouse (mouse position and ECharts' axis-pointer event), plus the echo of the shared cursor dispatched back into the source plot;
  - `emphasis: focus series` dimmed the other lines on hover;
  - the inspector hint changed height;
  - inspection sorted the cadence deltas and scanned every point on each commit.

## 2026-11-27 — #1863: consecutive guarded HTTPS releases (v2 tool), `:443` still 210b478b

- **The block:** the v1 HTTPS tool refused 210b478b → 47e9dd94 because it supported only a first activation. Nothing changed live.
- **v2 (PR #1864), described in `docs/operations/chart-system-2-release-candidate.md`:**
  - one fixed managed drop-in and a release stack holding exact drop-in bytes;
  - rollback to the immediate predecessor;
  - checks before any change, against the recorded state and systemd's loaded `DropInPaths`;
  - a transition record and `recover`, plus a lock;
  - root-owned drop-ins written via a no-follow directory descriptor;
  - a read-only stack preflight in `plan`.
- **Tests:** 24 regression tests with a lexical-order systemd model. An independent review over three rounds found P1s, which are fixed. No real-systemd CI test exists, because runners have no user systemd session.
- **Next:** the owner installs the checksum-pinned tool and runs plan → prepare → execute with the staged ZIP `c48df0cb…`.

## 2026-11-27 — #1845 follow-ups merged (#1848–#1852); not deployed

- **Operator copy, merged** (developer terms replaced with plain Ukrainian, every safety statement kept):
  - #1848, PR #1857: equipment, commissioning and instrumentation;
  - #1849, PR #1858: Settings and version management;
  - #1850, PR #1859: Sessions, Reports and Alerts;
  - #1851, PR #1860: Refrigeration configuration, Energy and Cameras.
- **#1852 part 1 (PR #1861):** a commissioned channel name stands alone as the Live series name; chart title «Обладнання …». Friendly _equipment_ names remain open, because the Live page needs a registry read and that changes the request budget.
- **#1853:** analysed on the issue and left as backlog.
  - `/lockers` is admin-only and labelled «Заплановано», so operators get no false expectation.
  - The status categories need the registry lifecycle state on the Overview.
- Every PR was merged at an exact-head GREEN, including the browser acceptance suites.
- **Production unchanged:**
  - LAN, `:8443` and `:8444` serve `47e9dd94`;
  - `:443` serves `210b478b` until the owner runs the HTTPS tool step.
- **Next:** these copy changes ship in the next consolidated frontend release.

## 2026-11-27 — Chart System 2.0 deployed to LAN, :8443 and :8444; :443 pending the owner tool step

- **Disk (owner-approved):** the build-cache cleanup took free space from 21.01 to 23.09 GiB. SSD manifest C was re-scanned (0 rollback or protected references) and its 20 of 20 images removed, giving 25.08 GiB free. Volumes and rollback images are unchanged.
- **Broker `deploy.lan-frontend`:**
  - `prepare` printed `STAGE2_CHECK_PASS NO_WRITES`, and `execute` printed `STAGE2_FRONTEND_GREEN`.
  - LAN, `:8443` and `:8444` serve `47e9dd94` / `aZLeJ3e4oo4Xd5wTt-uRU`.
- **Checks:**
  - routes and static chunks answer 200;
  - the API answers 401 without a token, the WebSocket 101, and OAuth on `:443` 302;
  - ingestion lag was 0.16–0.62 s over 5 minutes, and the containers are healthy.
- Rollback was not needed.
- **Still open:**
  - `:443` serves `210b478b` until the owner runs the HTTPS tool (artifact `c48df0cb…`, build `30zMx48UZ8ATG5QCPdL_Z`);
  - owner browser acceptance.
- The backend stays gated by DR #1428.

## 2026-11-27 — Chart System 2.0 (#1843, #1844, #1845) merged; release 47e9dd94 built and staged, not deployed

- **#1843 (PR #1846):** Y axes fitted to the visible window. Modes: Auto, Full period and Manual. Off-scale thresholds are named, and the header shows the visible interval.
- **#1844 (PR #1847):** an adaptive viewport point budget.
  - It follows plot width, visible series and measured render cost, with hysteresis.
  - Aggregate detail is capped at the API's 2 000 buckets.
  - A resize refreshes detail without a reload.
- **#1845 (PR #1854):** Live Data and Overview operator copy.
  - One selection limit (24).
  - A real active-session KPI from per-state server totals.
  - Counter denominators.
  - Follow-ups: #1848–#1853.
- **Release:**
  - Source `47e9dd94`, run 45979028259.
  - LAN ZIP `a7e8fbac…` (build `aZLeJ3e4oo4Xd5wTt-uRU`) and HTTPS ZIP `c48df0cb…` (build `30zMx48UZ8ATG5QCPdL_Z`). Both are verified and staged in `~/operator-inbox`.
  - Details, measurements and the owner package: `docs/operations/chart-system-2-release-candidate.md`.
- **Production** stays `210b478b` on all interfaces.
- **Disk:** 21.0 GiB free. The LAN build needs 23 GiB, so the package adds the build-cache cleanup and SSD manifest C, which was re-scanned with no rollback references.
- **Not verified:** a real-site authenticated browser audit, an operator PC, and 60 fps on real hardware.

## 2026-11-27 — P0 charts final release in production on all four interfaces; Chart System 2.0 started (#1843)

- **Production acceptance (technical):**
  - The owner ran the guarded HTTPS tool. `127.0.0.1:3105` now serves `210b478b` / `EyZllf1uoZnxieohz2NxC`, and `/`, `/live`, `/energy` and `/refrigeration` answer 200.
  - Anonymous `:443` answers 302 to `/oauth2/start`.
  - LAN, `:8443` and `:8444` serve `210b478b` / `nCkLRk-U9EkiJ3PmhdBuA`.
  - Ingestion lag was 0.18 s.
  - The owner's authenticated browser acceptance is still open.
- **#1843 (WP1, in progress):** Y axes fitted to the visible window.
  - **Mechanism, confirmed in source:** `scale: true` with an x-only `dataZoom` and `filterMode: "none"` made ECharts use the whole period for Y.
  - **Fix:** per-axis bounds are computed from the drawn measurements in the window, including the line entering and leaving it. Hidden series are excluded.
  - **Axis behaviour:** nice ticks and display-resolution minimum span; hysteresis against jitter; full-period and manual modes; distant thresholds named off-scale.
  - **Header:** shows the actual visible interval.

## 2026-11-27 — P0 charts final release deployed to LAN, Tailscale `:8443` and `:8444`; `:443` pending the owner tool step

- **Post-reboot blockers resolved** (details: `docs/operations/chart-p0-release-candidate.md`, _Deployment record_):
  - **`:443` returned 503.** The oauth2-proxy unit `nexolab-google-oauth-stage.service` is static and had been started by hand, so it stayed down after the 00:11 reboot. The owner restarted the same unit with no authentication change and added it to `multi-user.target`. `:443` answers 302 again.
  - **Disk.** The owner-approved `storage.cleanup-regenerable build_cache=all-unused` freed space: 22.23 → 25.53 GiB. Volumes, in-use images and rollback artifacts were kept.
  - **`:3105` ownership.** It is served by the user unit `nexolab-external-ui-1569.service`, which the HTTPS tool controls. The system unit 1560 is the separate `:3104` (`lab.nexolab`) instance.
- **Deployed via the broker `deploy.lan-frontend`:**
  - `prepare`: `STAGE2_CHECK_PASS NO_WRITES`;
  - `execute`: `STAGE2_FRONTEND_GREEN`;
  - the LAN gateway, `:8443` and `:8444` all report `210b478b` / `nCkLRk-U9EkiJ3PmhdBuA`.
- **Post-checks:**
  - routes and all static chunks answer 200;
  - the API enforces authentication (401 without a token);
  - the WebSocket upgrade answers 101;
  - ingestion lag 0.08–0.42 s with `last_persisted_at` advancing, and the containers are healthy over a 5-minute window.
- **Rollback was not needed.** Its approval stays unused and expires.
- **`:443` is pending.** It still serves `7db6e1a8`. The owner runs the guarded tool (#1837): install, then `plan` → `prepare` → `execute` with artifact `b26a73c7…` and build `EyZllf1uoZnxieohz2NxC`.
- **Not verified:**
  - an authenticated browser on the deployed system (owner acceptance checklist in the release doc);
  - an operator PC;
  - 60 fps on real hardware.
- The backend stays gated by DR #1428. No Modbus, hardware or data change.

## 2026-11-27 — P0 charts: final consolidated frontend release for all interfaces built and staged, not deployed

- **Merged** (exact-head GREEN, every review thread resolved):
  - #1833 (PR #1834): 7 d / 30 d history — time slices, a 500 000-row budget with an explicit message, compact Overview RAW columns; Energy and Refrigeration on the sliced loader;
  - #1835 (PR #1836): Saved Dashboards on aggregated history with raw fallback; exact server statistics share one range;
  - #1839 (PR #1840): Live Data chart build ~430 → ~17 ms on the Pi CPU (CI: 51 fps and 1 long task on the raw path);
  - #1837 (PR #1838): owner-run guarded release tool for the protected HTTPS frontend (`:443` → `127.0.0.1:3105`).
- **Browser correctness** (CI): for all 24 series in Live Data and Saved Dashboards, on both the aggregate and the raw path, the statistics show the exact PostgreSQL peaks, the failed polls and the silent gap.
- **Release** (source `210b478b`, run 45900869530):
  - LAN/`:8443`/`:8444` ZIP `9df9592e…`, build `nCkLRk-U9EkiJ3PmhdBuA`;
  - HTTPS `:443` ZIP `b26a73c7…`, build `EyZllf1uoZnxieohz2NxC`, verified with the tool's own gates;
  - both are in `~/operator-inbox`; free disk 22.4 GiB.
- **Owner package:** `docs/operations/chart-p0-release-candidate.md`.
  - Archive the Stage 2 workspace.
  - Issue three broker approvals.
  - Install the HTTPS tool, then run plan, prepare and execute.
- **Not deployed.** The backend stays gated by DR #1428.
- **Not verified:** a Pi browser, an operator PC and 60 fps on real hardware.
- **Pi restart 2026-11-27 00:11:** the HTTPS download had already completed. The artifact was re-verified and staged. No production change.

## 2026-11-26 (P0 charts, continued) — every chart surface optimized; consolidated frontend RC built, not deployed

- **Merged (exact-head GREEN, no open review threads):**
  - #1821 (PR #1822): Saved Dashboard viewport detail from raw display columns and cached exact statistics.
  - #1825 (PR #1826): Energy raw statistics built in time order. Pi CPU, one meter at 7 d: 2 331 → 145 ms.
  - #1827 (PR #1828): Overview without a raw re-sort per live sample or a rebuild per zoom, plus viewport detail. Pi CPU, 8 probes × 24 h: 401 ms + 911 ms per sample → 48 ms per flush + about 400 ms per 5 s; zoom commit 911 → 17 ms.
  - #1829 (PR #1830): Refrigeration lanes built once and clipped per zoom (about 350 ms per zoom commit before).
  - #1824 (PR #1831): progressive history. Series complete in order, and Live Data and Saved Dashboards show them as they load.
- **Browser evidence (CI, 24 series × 24 h, current backend, raw):**
  - Live Data: first channel 1.96 s, complete 9.7 s.
  - Saved Dashboard: first series 1.49 s, complete 8.6 s, against 11.4 s with nothing shown before. Zoom/pan 57–59 fps, no long tasks; viewport detail ≈ 3 900 original measurements 0.63 s after the last pan.
  - The 2/3/5 s full-load targets still need the aggregated backend (DR #1428).
- **Consolidated frontend-only RC** (LAN + Tailscale `:8444`): source `f3c12ac4`. The details and the single owner approval package are in `docs/operations/chart-p0-release-candidate.md`. **Not deployed.**
- HTTPS `:443` (`:3105`, source `7db6e1a8`) has no broker operation and stays unchanged unless the owner runs the guarded HTTPS procedure.
- **Not verified:** a Pi browser, an operator PC, 60 fps on real hardware. No Modbus, hardware, site or data change.

## 2026-11-26 (P0 charts, #1813) — aggregated history, viewport detail, exact statistics; frontend RC staged, not deployed

- **#1813 merged in #1817 (`10150491`):**
  - Live Data uses `/history/aggregate` when the backend serves it; otherwise one 404 probe per page and the raw path;
  - scale-dependent viewport detail (raw columns: no request; aggregate: one cancellable request);
  - exact statistics of the visible period with a common range for all rows;
  - server statistics (median spacing, gaps, recent sample times), source only.
- **Browser evidence** (CI, 24 ch × 24 h, identical spec before/after): `docs/operations/chart-p0-release-candidate.md`.
  - Aggregate backend: first chart 1.4–2.6 s and 0.5–0.7 MB, against 9.4–16.5 s and 95.5 MB before.
  - Raw fallback (current site backend): 8.5–12.1 s, with viewport detail and fewer long tasks.
  - Ingestion is not degraded while history loads (≈ 0.3–0.4 s in every configuration). An earlier 9–16 s figure was a measurement artifact and is corrected.
- **Frontend-only RC (LAN + Tailscale `:8444`):**
  - artifact `91a1003a…` (build `DZ6ux7EZK…`, source `10150491`), staged in `~/operator-inbox`;
  - **not deployed**: the owner procedure is in the RC doc (archive the Stage 2 workspace, `deploy.lan-frontend` prepare → execute; rollback to `c5bb48a1`).
- **Backend** (#1807, #1811, #1813 server part): source only; deployment gated by DR #1428.
- **Not verified:** Pi browser, operator PC, 60 fps on real hardware.

## 2026-11-26 (P0 charts) — chart performance and reliability: defects reproduced, root causes fixed in source (#1804)

Product Owner P0 addendum to #1638: slow loading, breaks on 24 h charts, unstable zoom and pan, and `Timeout 8000 ms`. The baseline and the root causes are in `docs/audits/chart-p0-performance-baseline-1804.md`.

- **24 h breaks (#1805, merged in #1806):** a display defect; the data is present.
  - Root cause: the live tail re-reduced already reduced points and re-derived the gap tolerance from them. Measured: 1 → 114 segments after 10 min of Live.
  - Fix: continuity is decided once on raw data. After the fix: 1 segment.
  - Also fixed: 30-day loads crashed with `Maximum call stack size exceeded`.
- **`Timeout 8000 ms` — production root cause (#1807, merged in #1808):**
  - The read-only broker `docker.logs` showed `QueuePool limit of size 5 overflow 10 reached` in `history_snapshot_samples`.
  - Cause: the first history page held the exclusive snapshot advisory lock for the whole SELECT, while ingestion takes the same lock shared.
  - Fix: a short snapshot transaction; a dedicated bounded history pool (4 connections, 2 s checkout, 6 s statement timeout); 503 + `Retry-After`. PostgreSQL CI proves the lock is free and ingestion is unaffected.
- **Frontend loading (#1809, merged in #1814):**
  - a tab-wide limiter (3); the timeout starts only when a page is actually sent;
  - page retry on timeout/503;
  - parallel series under one snapshot;
  - per-series reduction on load.
  - Measured with 100 ms simulated page latency: 8 × 24 h 9.2 → 4.0 s, 8 × 7 d 62 → 28 s.
- **Aggregated history API (#1811, merged in #1812):**
  - extremum-preserving M4 buckets and exact statistics;
  - equivalence with the reference implementation proven on PostgreSQL 16;
  - runner timings 24 ch × 24 h 711 ms, 1 ch × 30 d 398 ms.
- **Zoom/pan (#1810, merged in #1815):**
  - one series per channel with null breaks;
  - no animation;
  - wheel commit coalesced;
  - window-only fast path.
- **Not deployed and not verified on site.** Browser FPS and timings on the Pi or an operator PC are UNVERIFIED.
  - Frontend #1805/#1809/#1810: an owner-approved frontend-only release is needed for browser acceptance.
  - Backend #1807/#1811: deployment is gated by DR #1428.
- **Next:** #1813 (L5), so the frontend uses the aggregate API with raw fallback, exact viewport statistics and zoom detail.
- No Modbus, hardware, site or data change was made.

## 2026-11-26 (final) — Stage 3 Compose proof GREEN on the Pi; infrastructure sprint handed over

- **Stage 3 (#1734):** the owner ran the pinned package (`b3176baf…`) and got `STAGE3_PROVE_GREEN phase=switch services=5`. All five Compose fidelity checks passed on the real host; evidence is in the owner workspace `proofs/20261126T121055681325Z`. Nothing was switched. `execute` stays **not authorised** until there is a #1428 receipt under 24 h, `check` passes and the owner gives exact approval.
- **#1428:** the minimum owner actions are posted on the issue (A activate → A2 `backup.start` → B custody → C off-device → D isolated restore), using the pinned package `dr-a-20261126T102935Z`.
- **The infrastructure sprint is complete on the agent side.** The broker is frozen at v1.7, and the remaining items are owner actions (BLOCKERS). Next: product development. The next product Work Package needs Product Owner selection; #1762 site activation waits on #1428.

## 2026-11-26 (close+) — Tailscale `:8443` fixed (#1784)

- **Owner-approved** broker v1.7 `network.tailscale-inspection-route apply`: `:8443 /` and `/api` now go to the LAN gateway, and `/inspection-login` is unchanged.
- **Results:**
  - `:8443 /` 502 → **200**; the routes, the Stage 2 identity, the login API (401 for invalid credentials) and the WebSocket (101) work;
  - `:443` (OAuth 302, Funnel), `:8444` and `:8445` are unchanged;
  - telemetry is continuous.
- **Undo:** `action=restore` from the saved configuration.
- **Pending:** the owner viewer login from an approved workstation. The helper answers 403 to the node's own identity, which is policy.

## 2026-11-26 (close) — infrastructure sprint closeout; broker frozen at v1.7

- **Stage 3 `prove`** (approval `85f89616`, with `retain_env`) found a real Compose defect before any switch: `user`. The container has `""` while the image omits the field (containerd store). Fixed in **#1799**. The broker is frozen at v1.7, and its pinned handler predates the fix, so Stage 3 runs from the owner package `~/recovery-p0/stage3-20261126T114923Z` (`b3176baf…`).
- **Memory:** persistent `MemoryHigh=1024M` on the slice and the service, `MemoryMax` 1280M and `MemorySwapMax` 512M, all verified. `TMPDIR` on disk from the next session start. #1794 is completed.
- **Closeout and the single owner action package:** `docs/operations/infrastructure-sprint-closeout.md` (#1800). It includes the gateway retarget correction: the base unit defaults to dashboard `:3010`, while Stage 3 publishes `:3000`.
- **Production:**
  - Stage 2 is live (`c5bb48a1`/`xRUAt2U9…`);
  - telemetry is healthy;
  - no Stage 3, network, image or secret change has been made by the agent.

## 2026-11-26 (night) — WP2c Stage 2 LIVE; Stage 3 prove finding; dev memory root cause; broker v1.7

- **Stage 2 is live** (owner approval; broker v1.6 `deploy.lan-frontend execute`, `STAGE2_FRONTEND_GREEN`):
  - the LAN dashboard, the gateway (`127.0.0.1`, `192.168.1.220`) and Tailscale `:8444` serve the same-origin build `c5bb48a1`/`xRUAt2U9c3oug1ETWuLsT`;
  - the main routes return 200, the WebSocket upgrade through the gateway returns 101, and local login answers 401 for invalid credentials;
  - telemetry is continuous and 12 containers are healthy.

  Authenticated browser acceptance (login, Live Data, charts, photos) is **owner pending**. Rollback: `phase=rollback` → `7db6e1a8`/`CWBs…`.

- **Stage 3 `prove`** (owner approval): the live plan matches. It stopped before the Compose proof because the telemetry `CORS_ALLOWED_ORIGINS` still lists the compatibility origin. Retaining it is correct during dual publish; **broker v1.7** (#1797) adds the approval-bound `retain_env`. Production unchanged.
- **Dev memory freezes (#1794, PR #1795):**
  - a 448 MB venv on the tmpfs scratchpad filled the dev slice's 512 MiB swap quota (2.28 M `memory.high` events);
  - moved to disk: swap 536 → 87 MB, memory 905 → 748 MB;
  - new read-only `scripts/dev-resource-guard.py` and agent rules;
  - persistent `TMPDIR` on disk and consistent limits are **proposed for owner approval**. The runtime 1152M is temporary.
- **Broker v1.7:**
  - approved `network.tailscale-inspection-route` for the `:8443` fix (backup, verify, automatic restore);
  - Stage 3 `retain_env`.

  Payload `~/recovery-p0/broker-v1.7-20261126T110444Z` (`41a49d3b…`).

## 2026-11-26 (evening) — Stage 2 prepared GREEN; manifest evidence; broker v1.5 guard fix; Stage 3 prove

- **Broker v1.4.0 installed by the owner.** The approved `deploy.lan-frontend phase=prepare` (receipt 67) is **GREEN**:
  - offline build (no network, pull or cache) on the proven `node:22.23.1-bookworm-slim` base;
  - image `nexolab/dashboard:wp2c-stage2-c5bb48a1dad3-arm64` (`sha256:c02579b1…`) verified file by file (17,627 files);
  - both Compose files proven;
  - isolated preview: identity `c5bb48a1`/`xRUAt2U9…`, Docker DNS and server API verified, preview removed;
  - `STAGE2_CHECK_PASS NO_WRITES`.

  **Production unchanged:** LAN dashboard still `7db6e1a8`/`CWBs…`; all endpoints 200; telemetry persisting. The bundle has same-origin API/WS, no backend ports and no host origins. Its only runtime internet reference is the optional Telegram Mini App SDK on that route. **Stage 2 activation awaits the separate `phase=execute` approval.**

- **SSD evidence:** `storage.image-references` on manifest B (complete, 120,370 files).
  - **Keep:** `issue-1625`, `1609` and `1603` (recorded rollback images of older releases), and the `minio`/`minio-mc` `RELEASE` images (referenced by the recovery catalog `recovery-cc27b609eea2`).
  - **Manifest C** (`3c928c51…`): 20 images with no rollback, recovery or protection reference. Removal needs specific owner authorization.
- **#1790, broker v1.5 (merged):** the guard now counts references under the recovery catalog, backup, recovery or protection paths as recovery context. v1.4 would not have protected the `minio` images.
- **#1792 (open):** Stage 3 `prove` mode plus broker v1.6 `deploy.backend-loopback phase=prove`. It gives real Compose fidelity evidence on the host without switching anything.
- **#1791 (open):** minimal #1428 owner checklist covering activation, key custody, off-device copy and independent restore.

## 2026-11-26 (afternoon) — v1.3 live; cleanup +6.2 GiB; Stage 2 build fixed (v1.4); manifest A withdrawn; DR-A activation package

- **Broker v1.3.0 installed by the owner** (v1.1.0 retained for rollback).
- **Approved `storage.cleanup-regenerable build_cache=all-unused`:**
  - free space 22.06 → 28.29 GiB (build cache 8.16 GB);
  - volumes unchanged, 18 in-use images kept, every protected or recovery image skipped;
  - LAN `:80`/`192.168.1.220`, `:3105`, dashboard and Tailscale `:8444` return 200;
  - telemetry ready (lag 0.19 s), 12 containers healthy.
- **Approved `deploy.lan-frontend phase=prepare`:**
  - `stage` verified (17,627 runtime files);
  - `build` stopped: BuildKit cannot build `FROM sha256:<id>` and resolved it as `docker.io/library/sha256`;
  - production unchanged.

  Fixed in **#1783 broker v1.4**: the build uses a proven local `node:` tag, proven again against the base, and a real BuildKit CI step covers it. Payload `~/recovery-p0/broker-v1.4-20261126T075330Z` (installer `6d3e1f2d…`). After the upgrade, `prepare` resumes at `build` with a new approval.

- **SSD manifest A withdrawn** (owner review). It contained the documented rollback dashboard `issue-1522-469485b0`.
  - Manifest B (`18c84854…`, 25 images) is staged.
  - v1.4 adds `storage.image-references`, a root-side scan of release, catalog, backup, protection and unit records. `remove-images` now skips any protected or rollback-referenced image.
  - No removal until the owner has reviewed the evidence.
- **Tailscale `:8443` 502 (#1784):**
  - `/` points to the unused candidate port 3102;
  - the live 3104 and 3105 bundles compile the Funnel origin, so they are incompatible with `:8443`.

  Prepared fix (#1785): `/` and `/api` → LAN gateway, after Stage 2.

- **#1428 DR-A activation (#1786, PR #1787):**
  - the unit's `/opt/nexolab/current` is absent on the Pi;
  - the template's local-auth paths are wrong for this site.

  New read-only renderer (its output passes the backup tool's validation) and an owner runbook. The first backup runs through the broker `backup.start` approval.

- **Wi-Fi (#1735, read-only):**
  - LAB KK1 fails at association, before the WPA handshake. An AP-side refusal is most likely.
  - NetworkManager stops retrying minutes after boot.
  - No bypass test, per the owner. Needs a router check, and owner approval for unlimited autoconnect retries.

## 2026-11-26 (later) — broker v1.3 merged and staged; Stage 3 tool merged

- **#1780 broker v1.3** (`d25599f7`, includes v1.2). Approved operations:
  - `storage.remove-images`: hash-bound manifest, protected references refused, images in use skipped, never `-f`, volumes unchanged;
  - `wifi.connect-test`: in-memory MAC mode; Ethernet must hold the default route;
  - `wifi.profile-remove`: inactive Wi-Fi profiles only.

  CI covers a real image removal and the upgrade from v1.1, including an injected failure that triggers rollback. Payload: `~/recovery-p0/broker-v1.3-20261126T070346Z` (installer `3262da04…`). v1.2 was not applied on site and is superseded by v1.3.

- **SSD manifest A** (`fb84ea64…`, in `~/operator-inbox`): 26 stale candidate and experiment images. The images below are left for the owner, outside manifest A:
  - previous release `issue-1638`;
  - `issue-1615-1e5537cb`;
  - `staged-*`;
  - `quick-central:1490`;
  - versitygw arm64.
- **#1779 Stage 3 tool merged** (`95204dc9`). The switch phase:
  - dual-publishes on loopback and keeps the compatibility address, so Tailscale serve and the LAN gateway keep working;
  - moves the Edge bridge to `central-mqtt:1883` with the same client ID.

  `drop-compat` (Phase 4) follows once the consumers are retargeted. `check` requires a fresh #1428 backup receipt and an active Stage 2. Ordering: Stage 2 execute → #1428 backup → Stage 3 switch → retarget → drop-compat. Offline `plan` on today's export: `STAGE3_PLAN_OK`. Real Compose behaviour is **UNVERIFIED** until an owner `plan`/`check` on the host.

## 2026-11-26 — first owner-approved broker runs; broker v1.2 merged (#1776)

- **Approved runs via broker v1.1** (owner approvals, executed by the agent):
  - `storage.cleanup-regenerable`: volumes unchanged and 18 in-use images kept. It freed only 0.18 GiB: the journal gave 68 MB, there were no untagged images, and the 3.3 GB build cache is younger than 7 days.
  - `service.retire-legacy-https`: the restart loop stopped at 10305 restarts and legacy nginx is disabled. The live `:3105` identity is unchanged.
  - `mask` failed on the real `/etc` unit file. Only the now-disabled nginx pulls the unit in, so it stays down. Fixed in v1.2.
  - Post-checks: LAN `:80` and `192.168.1.220` 200, Tailscale `:8444` 200, telemetry ready with lag ~0.15 s and `last_persisted_at` advancing.
  - Tailscale `:8443 /` returned 502 before and after: its target `127.0.0.1:3102` has no listener. This is pre-existing; owner to decide.
- **Stage 3 Phase 0:** sanitized `docker.service-model` exported through the broker.
  - Hazard: on `nexolab-standalone-runtime`, **both** MQTT brokers carry the alias `mqtt`. Today, name resolution picks the right broker only because the Docker networks happen to sort favourably. The Edge bridge must target the unique `central-mqtt`.
  - A Stage 3 tool draft is in progress (#1734).
- **#1776 broker v1.2 merged** (`79b40c36`):
  - Upgrade snapshots the installed version and restores and re-accepts it on any failure. CI proves an upgrade from the real v1.1 with an injected fault, then upgrade, rollback and roll forward.
  - Approved `deploy.lan-frontend` (Stage 2 through the broker; the approval binds phase, artifact SHA-256 and current dashboard identity).
  - `backup.health` / `backup.start`.
  - Cleanup `build_cache=all-unused`.
  - Payload: `~/recovery-p0/broker-v1.2-20261126T064249Z` (installer `fcfeaea9…`).
  - The Stage 2 artifact `f916352c…` is placed in `~/operator-inbox`.
- **Wi-Fi (#1735):** LAB KK1 still fails with an auth timeout (status 16, zero BSSID) at signal 100. This is consistent with an AP-side MAC filter. Next: an approved bounded connect test with a temporary random MAC.
- **Reboots (#1399):** none since 2026-11-25 17:13; the heartbeat is running.
- **Production unchanged** apart from the two approved operations.

## 2026-11-25 (night) — Operator Broker live; reboot forensics; broker v1.1 merged

- **Broker:** v1.0 (#1770) was installed by the owner. The agent verified every operation from the dev session, including the denials (foreign container, `recover` on an active unit). Audit receipts are issued.
- **Reboots (#1399):**
  - no undervoltage, PMIC event, panic or OOM;
  - official 27 W supply at 5 A;
  - journals stop abruptly, and the 1 min hardware watchdog is active.

  The cause is undetermined: a power interruption or a hang ended by the watchdog. A heartbeat logger is running.

- **Found:**
  - the legacy `nexolab-external-frontend.service` restart-loops every 5 s (prepared-only unit; the live HTTPS UI is `:3105`);
  - an open `me_mac` Wi-Fi profile has autoconnect on;
  - the dev cgroup is under memory pressure.
- **#1773 broker v1.1:**
  - `system.reset-reason`, `logs.boot-end`, `docker.service-model` (WP2c Phase 0);
  - approved `storage.cleanup-regenerable` and `service.retire-legacy-https`/`restore`;
  - line-bounded redaction, log-tail retention, installer `upgrade`.

  The owner applies it with the pinned `upgrade` command.

- **SSD:** the broker inventory confirms the corrected classification. CLEAN covers only 3 untagged images (492 MiB) plus about 3.3 GB of build cache; all recovery images are PROTECTED. The ≈16 GiB of old release workspaces need the owner `t2a` decision.

## 2026-11-25 (night) — committed-receipt bulk catch-up (#1762 slice 4) in review

- **Slice 3 merged (#1768).** The isolated end-to-end acceptance passed, but recovery measured about 1.1 rows/s (head replay) and 2.3 rows/s overall.
- **Slice 4 (`feat/1762-receipt-bulk-catchup`)**, both flags still default OFF:
  - The Edge accepts a receipt for any pending row, but only for the exact row it names. The receipt ledger and the single-row delete stay in one SQLite transaction.
  - The Edge resends old pending rows in bounded FIFO windows (50 in flight, at most 200 rows/s, backoff when central does not answer, paused while telemetry is disconnected).
  - Central publishes receipts in batches of 50 with a PUBACK per message, and the ingestion commit wakes the publisher.
  - The acceptance now gates net catch-up at 50 rows/s or more with live flow running.
- Site activation still needs #1428, an approved release and owner-provisioned identities. Hardware and site throughput are **UNVERIFIED**.

## 2026-11-25 (evening) — broker, Stage 2 tooling and receipt wiring merged; owner actions prepared

- **#1759 Operator Broker merged** (source only). Owner install payload is in `~/recovery-p0/broker-v1`, with the installer pinned at `42bf8b5b…`.
- **#1760 inventory fix:**
  - The cleanup candidates no longer include the `*-protected-arm64` recovery images or release folders.
  - The broker handler is repinned.
  - Flake fix in the gateway test.
- **WP2c Stage 2 (#1734):** source complete (#1761, #1764, #1766).
  - The ARM64 same-origin artifact was built from main `c5bb48a1` (zip `f916352c…`, build `xRUAt2U9c3oug1ETWuLsT`). Its browser bundle contains no host origin.
  - Owner script `owner-2026-11-25-stage2.sh` (`19c0085c…`): `prepare` (stage, offline build, isolated preview, read-only check) makes no production change. `execute` needs separate Stage 2 approval.
- **Committed receipts (#1762):** central (#1763) and Edge (#1765) wiring merged, both default OFF.
  - Slice 3 still needs isolated end-to-end acceptance and dedicated receipt broker identities.
  - Site activation still needs #1428 and an approved release.
- **Production unchanged by this work:** telemetry ready, Stage 1 gateway active.

## 2026-11-25 — WP2c Stage 1 GREEN; autonomous engineering mode; Operator Broker #1758 in review

- **Stage 1 (#1734) installed by the owner, verified at 16:13Z.**
  - The LAN gateway is enabled and active on `127.0.0.1:80` and `192.168.1.220:80`.
  - The real systemd sandbox check passed (`SANDBOX_OK`).
  - Login, API and WebSocket parity with the direct path.
  - The OAuth gate still returns 302, and the tailnet listener and Ethernet are unchanged. Telemetry ready.
  - Stage 2 (same-origin LAN frontend) and Stage 3 (loopback backend, retire `nxcompat0`) are next. Each needs exact owner approval.
- **Second unplanned reboot (about 15:17Z) recovered automatically.** The cause is unknown; `system.power` through the broker will read the throttling flags once it is installed.
- **Wi-Fi (#1735).**
  - The profile is system-wide with the PSK stored.
  - The AP rejects authentication with status 16 before the 4-way handshake, while the earlier boot failed the handshake (`no-secrets`).
  - The likely cause is on the access point (changed PSK, then a temporary block or ACL on the Pi MAC). It needs a router-side check by the owner.
- **SSD.**
  - 23 GiB free. The inventory is in the evidence directory and the cleanup plan is in the owner evidence directory.
  - The inventory tool's own "CLEAN" suggestions include protected recovery images and must not be run as written. Fix tracked under #1710.
  - The main growth risk is `telemetry_samples` (22 GB).
- **Autonomous engineering mode** is authorized by the Product Owner and documented in the control-plane runbook and the operating standard. #1758 adds a root-owned, socket-activated broker with fixed audited operations for the development account (source only; the owner installs it once).

## 2026-11-25 — receipt chain merged (source only), image CVEs resolved, reboot recovered automatically

- **Security (#1743).** #1744 merged: exact libzstd1 fix overlay, plus the Product Owner-approved CVE-2026-107494 exceptions (three images, expiry 2026-12-15, no automatic extension).
- **Committed-receipt chain #1397, source only and opt-in, not deployed:**
  - #1450 MQTT receipt ACL;
  - #1446 central receipt intents (migration `20261125_0042` rebased onto `20261122_0041`);
  - #1452 Edge receipt ledger.

  Activation needs the publisher and subscriber wiring, MQTT identities, isolated acceptance and an approved release.

- **Other fixes.**
  - #1754: the node clock offset overflowed INTEGER beyond ±24.8 days (#1753).
  - #1752: the flaky energy e2e test came from the 5-minute boundary bucket (#1751).
  - #1741: WP2e Device Agent clock status.
- **Unplanned reboot (about 13:54Z).** Recovered without manual steps: `nxcompat0` restored, boot-repair success, telemetry ready within about 4 minutes.
- **Pending owner actions:**
  - WP2c Stage 1 gateway (v2 command `8bb6eda3…`, includes the SSD inventory and Wi-Fi diagnostics);
  - then Stage 2 (same-origin LAN build) and Stage 3 (loopback backend, retire `nxcompat0`).

## 2026-11-25 — P0 network incident: production recovered (interim), data impact measured

Recovery v3.2 (#1746) produced `GREEN_STABLE`, and the agent verified it independently at 11:04Z: readiness `ready`, ingestion lag 0.82 s, the Edge bridge delivering, new PostgreSQL rows, and LAN/HTTPS/lab identities as expected. The interim boot unit keeps `172.18.48.66/32` on `nxcompat0`.

Data impact (docs/operations/network/incident-2026-11-25.md):

- 05:50:37–07:24 not sampled (device powered off);
- 5,283 rows recovered (07:24–07:43);
- about 53,000 rows lost for central (07:43–10:59), caused by the Edge queue cap after the local PUBACK;
- about 1,125 rows with wrong `captured_at`, identifiable and not modified.

Next:

- WP2c (#1734): remove the fixed-IP dependency, including Tailscale serve targets.
- Unattended endpoint repair after reboot (#1399).
- Committed-receipt chain #1397/#1445/#1451/#1449, gated with the image CVE decision #1743/#1744.
- WP2e (#1741).

## 2026-11-25 — P0 network: WP2b LAN gateway merged; WP2e blocked by vulnerability policy; WP1 recovery unverified

- **WP2b (#1740) merged.** A dependency-free LAN gateway on all interfaces serves the dashboard and the same-origin API/WebSocket from loopback upstreams. Photos load through the authenticated API. Not installed.
- **WP2e (#1741).** Device Agent clock-synchronization health and a time-source runbook. The RTC has no working battery. Blocked only by two new base-image CVEs (Product Owner decision).
- **WP1.** The owner reported GREEN, but the runtime check shows the alias absent and no container started. Production is still degraded and evidence has been requested.
- **WP2c.** The guarded migration waits for the owner's `diagnose` output of the installed Compose authority.

## 2026-11-25 — P0 network: WP1 tool, WP4 guard and WP2a same-origin mode merged; owner run pending

- **WP1 #1733.** Recovery tool merged (#1736, `6b04db2d`). Checksum `3b64b483…` matches the owner-staged copy. Production stays degraded until the owner runs `diagnose` + `apply`.
- **WP4 #1706.** Dev guard merged (#1737). It checks internal readiness endpoints (loopback, then the compatibility address) and re-checks every 60 s for up to 12 h, so it resumes by itself. Owner reinstall pending.
- **WP2a #1734.** Merged (#1738, `553bf516`): a `same-origin` runtime API/WebSocket mode so a LAN build compiles no host IP. The server side fails closed without a private origin. Source only.

Finding: at the 2026-11-25 boot the wall clock was about 1 h 37 min behind until it synchronized after network access. Early samples carry wrong `captured_at`, and offline operation has no time correction. Added to #1734 as item 2e (RTC or local NTP, unsynchronized samples flagged).

## 2026-11-25 — P0 network change: production degraded; WP1 recovery tool ready (owner-run), WP2/WP3 opened

The Pi moved to another network (`eth0 192.168.1.220/24`, was `172.18.48.66/21`; Wi-Fi disconnected). The installed LOCAL_LAN contract publishes the Telemetry API, central MQTT and object storage on the former DHCP address. That address is also used as the Edge bridge target, the HTTPS gateway private API origin and the dev readiness URL, and it is compiled into the LAN browser bundle. Docker cannot bind it, so `:8082`, `:1884`, `:9000` and `:3000` are down. The Device Agent keeps sampling into the Edge broker, whose bridge queue (10,000 messages) drops overflow while central is unreachable. Any loss must be measured, not assumed zero.

WP1 #1733: owner-run, checksum-pinned `docs/operations/network/nexolab-network-compat-recovery.py`.

- `diagnose` is read-only and includes the Edge broker dropped counter.
- `apply` restores the former address as a host-local `lo` alias and starts or rebinds only the existing affected containers. It never recreates and verifies IDs, images and mounts.
- `rollback` and an optional interim boot unit are included.

It restores ingestion, HTTPS/Tailscale, lab.nexolab, the Pi kiosk and the dev guard. Other LAN clients need WP2 #1734 (loopback/internal plane, Docker-DNS Edge targets, same-origin LAN UI). Wi-Fi: WP3 #1735 (profiles appear user-scoped; consistent with `no-secrets` headless). No production change by the agent.

## 2026-11-23 — XWEB frontend-only activation command ready (owner-run; not activated)

Regenerated from the owner-shared #1638 guarded scripts by exact-count constant replacement (verified off-site against the real scripts: only release constants, labels and the protected `99-release-1638-chart-audit.conf` drop-in change). Release tool `xweb_1643_release.py` (SHA-256 `d4704eec…`) stages both verified artifacts by streaming (tested on the real ZIPs: 17,629/17,629 files, 40 MiB peak RSS), builds the LAN image `nexolab/dashboard:issue-1643-7db6e1a8-arm64` offline from the base image proven by the #1638 image's layers with the #1638 configuration mirrored and a file-by-file comparison, and generates the scripts. The activation command fast-forwards the deployment checkout `f0295409 → 7db6e1a8` (as #1638 did), recreates the canonical lock lost at reboot, runs the paired orchestrator with automatic verified LAN (Compose) and HTTPS (user drop-in) rollback, and checks that `lab.nexolab` (old `:3104` UI) is unchanged. Rollback targets: LAN `issue-1638-f0295409-arm64` (`c6c5ae80…`), HTTPS release `external-ui/f0295409…`. Separate reversible procedure stops the `nexolab-external-frontend` crash loop by disabling `nexolab-external-nginx` (no files deleted). Backend, database, MQTT, Device Agent, RS-485 and authentication untouched.

## 2026-11-23 — XWEB frontend-only release (Option F) prepared; storage cleanup done; GitLab sync running

Storage: the owner's gated cleanup raised free space from 23.90 to 30.29 GiB. GitLab sync: timer active every 5 minutes, last run successful (exit 0). XWEB Option F preparation (read-only, nothing activated): both ARM64 artifacts of run 45041887488 downloaded and verified — ZIP digests `25956ecf…`/`2db98244…`, runtime tarballs `50e3e2e1…`/`72218ebf…`, all internal checksums, 17,629/17,629 runtime file hashes each with no unlisted files, builds `CWBsCWWebOZGHa5YyWp18` (LAN) and `fLvuDhT8Ol-bCkGGhHBI4` (HTTPS), public contracts PASS and matching the live API/WebSocket/HTTPS stage configuration, no external runtime dependency. API compatibility: no new `/api/v1` route versus the deployed `f0295409` frontend; the only API-client change (`view_settings`) is tolerated by the deployed backend (saving a view shows an explicit error). Live: LAN :3000 and HTTPS :3105 serve `f0295409`. Blocker for the activation command: the proven #1638 guarded scripts exist only in the owner's workspace and must be shared read-only. Findings for the owner: `nexolab-external-frontend.service` (legacy :3100, required by the enabled but dead `nexolab-external-nginx`) has restarted ~3,500 times since boot; `nexolab-external-ui-1560` (:3104, `08f1c8a4`) still runs. No production change.

## 2026-11-23 — strict housekeeping and dedupe merged (#1729); consolidated cleanup prepared; #1428 capacity sequence

Housekeeping now fails closed on any incomplete reference scan and searches every regular record file; byte-identical archives are deduplicated by hard link (no recorded path is removed). Owner's reviewed manifest (5.26 GB: 8 frontend releases, 1 dangling image) and the three identical `guarded-update-1313` archives (2.21 GiB) are covered by one gated owner command (independent identity gate against live service paths, container images/mounts and protected identities; strict re-check; dedupe only if the plan matches 3 archives / ~2.21 GiB). Expected free after: ~31 GiB. The #1428 backup needs ≥ 28 GiB free (8 GiB bundle + 20 GiB reserve), so this cleanup precedes the first backup; 30-day retention stays off until the isolated restore is verified. 50–70 GiB requires the PostgreSQL reclamation after #1428 plus stage-4 reviews. No production, data, Docker or volume change by the agent.

## 2026-11-23 — owner installs confirmed; housekeeping hardened before any apply

Owner reported installed: GitLab sync (#1713; operational status not yet recorded), persistent dev session (#1706; effective at next boot), storage guard + housekeeping in report mode (#1710). The report found 22.93 GiB free and 18.67 GB of candidates (11 dangling images, 14 superseded frontend releases, APT 0.92 GB); nothing was applied. Before any apply the housekeeping is hardened: protected inventories required and Docker inspection failures withhold all image/release candidates; container bind mounts and every mention in deployment/rollback/recovery/offline-bundle records protect a candidate (REVIEW); apply runs only a reviewed manifest with its exact SHA-256 and re-checks every entry; no unattended apply. Read-only workspace review script for `guarded-update-1313`. No production, data, Docker or volume change.

## 2026-11-23 — #1551 evidence-aware 30-day retention (merged #1725) and #1710 storage guard/housekeeping (merged #1726); nothing enabled on site

Telemetry retention: 30-day policy for ordinary monitoring telemetry; samples linked to laboratory sessions are never deleted (selection and DELETE); `telemetry_latest` untouched; irreversible deletion gated by `RETENTION_TELEMETRY_DELETE_ENABLED` (default false, enable only after #1428); multi-batch cycles (2000 rows, ≤ 60 batches or 60 s, 5-minute backlog interval) replace one 1000-row batch per hour; read-only `--dry-run` counts; PostgreSQL physical reclamation runbook (one owner-approved `VACUUM FULL telemetry_samples` window). Storage: owner-installed disk guard (warning < 40 GiB, critical < 20 GiB) and weekly housekeeping (report mode by default) with protected current/rollback releases; staged plan to ≥ 50 GiB in docs/operations/storage-reclamation-plan.md. Site still runs 365-day retention; no data, Docker, volume or production change.

## 2026-11-23 — #1699 RS-485 onboarding stack reconciled into main (#1714); CVE-2026-124709 re-pin approved (#1723); not deployed

Product Owner approved the exact CVE-2026-124709 re-pin (device-agent and telegram-gateway `libssl3t64 3.5.9-1~deb13u1`, expiry 2026-12-15 unchanged); PR #1723 passed the Container Supply Chain policy on fresh images. PR #1714 then merged with every exact-head check green: main now contains the lineage of the commissioned site Device Agent (read-only XJP address search, section-addressed XJP60D, Waveshare 8AI and SDM120 commissioning, persistent buses, bus-scoped Energy meters, instrument UI). The 13 superseded stacked PRs are closed with their branches kept. **Source only:** nothing was built for or installed on the site, and real-device acceptance of these read-only features remains an owner step (#1699 stays open). The commissioned `nexolab/quick-agent:1490` on the site is unchanged.

## 2026-11-23 — owner activation prepared; CVE-2026-124709 revalidated for libssl3t64 3.5.9 (decision requested)

Checksum-pinned owner commands prepared (pinned commit `2604e48f`): GitLab sync install in check mode, authenticated check run, read-only storage inventory with an exact cleanup candidate summary (#1718), persistent dev session install without stopping the running session, then GitLab push and timer only after a clean check. New dispatch-only CVE Exposure Evidence workflow (#1719, #1720) ran on PR #1714's head on native amd64 and arm64 (run 45151013470): exactly two blocked tuples (device-agent, telegram-gateway; libssl3t64 3.5.9-1~deb13u1), no QUIC server API use outside OpenSSL, no UDP. The exact re-pin is documented for the Product Owner's decision (docs/security/cve-2026-124709-assessment.md §10, #1721); nothing applied. The 18 telemetry-service exceptions expire 2026-11-30 (separate decision). No production, Docker, database or hardware change; nothing installed on the host.

## 2026-11-23 — #1699 RS-485 onboarding reconcile ready in PR #1714, blocked by the CVE exception drift

Stack head `4be678f6` merged into main as one change (81 files: device-agent, frontend, architecture docs, e2e). Governance and state files keep main; the stack's 2026-11-04 "disposable lab iteration" policy was not adopted. Energy and equipment-connections conflicts resolved as unions with main's installed UI. Device-agent changes are FC03/FC04 reads through the read-only preflight only. Device-agent suite 373 tests OK locally; CI unit/component and acceptance suites pass. Merge blocked only by the container vulnerability policy (see BLOCKERS). Hardware acceptance stays with the owner.

## 2026-11-23 — #1713 GitHub → GitLab fast-forward synchronization merged (#1716), not operational

Owner-installed `nexolab-gitlab-sync.service`/`.timer` (every 5 minutes, 10 minutes after boot) under an isolated DynamicUser with the GitLab token delivered only by `LoadCredential`. Fast-forward-only `main` plus explicitly approved tags; GitLab-ahead, diverged, rewritten-source and tag-collision cases fail closed without writing; pushed SHAs are read back; pushes carry `ci.skip`. Corporate endpoint lives only in the host's `sync.env`. Tested against local bare repositories (29 tests); the real token was not accessed. **Not operational** until the owner's authenticated check run and first verified push (docs/operations/gitlab-sync.md).

## 2026-11-23 — #1710 storage/resource audit and reboot-persistent dev session (merged #1711, #1712; owner steps pending)

The host rebooted unexpectedly at 08:15:55Z; production recovered on its own (Device Agent sampling, telemetry ready, lag 0.15 s). The transient dev session was lost, so an owner-installed persistent session (unit + 5-minute boot timer + gated start script, same sandbox and limits, opt-in Claude auto-resume) is in docs/operations/dev-session. Audit: 199 GiB used / 24 GiB free, ~189 GiB in owner-only areas; dev workspace 629 MiB (cleanup reclaimed ~3.5 MiB). Owner read-only inventory script and cleanup manifest: docs/operations/storage-resource-audit-1710.md. Repository audit: module-level scans clean; the obsolete disabled-auth deploy script was removed (#1712). Owner steps: install docs/operations/dev-session, run the read-only inventory, decide manifest M1–M6 and R1–R4. No production, Docker, database or hardware change.

## 2026-11-23 — #1641 checkpoint writer keeps historical evidence (merged #1708, 97f7f95c)

`scripts/project-state.py checkpoint` now refreshes only the event fields of the existing checkpoint and fails closed if any evidence snapshot, observation, baseline or top-level record would be dropped. Its first real dry run exposed stale sprint baselines (pre-#1638 frontend release) that would have silently replaced the installed `f0295409` identity; differing baselines are now refused unless `--accept-baseline-changes` is given, and the sprint baselines were reconciled to the checkpoint. Replaced active-issue evidence that no sprint work package holds is archived, not dropped. The CI classifier now treats the writer as CI governance (it previously failed closed with unreachable external workflows). Tooling only.

No further independently executable Ready Work Package remains: #1700 is deferred until after the XWEB release, #1692 waits for OpenSSL 3.5.10 (2026-12-01), #1699 and other backend-classified work is gated by the CVE-2026-124709 decision and owner hardware acceptance, #1633 (GitLab shadow CI) is not approved, and #1638's remainder is a backend decision plus site acceptance. #1706 awaits owner validation. Correction: the #1641 review checkpoint recorded `2026-11-23T08:30:00Z`, which was ahead of real time; this checkpoint uses the actual UTC time.

## 2026-11-23 — #1706 development control plane moved to the isolated Raspberry Pi account (merged #1707, owner validation pending)

Development now runs on `nexolab-edge-01` under the non-privileged `nexolab-dev` account inside a sandboxed transient tmux unit (no sudo, Docker, serial or production paths; `user-1001.slice` 768/1280 MiB, one CPU, 128 tasks); the Windows PC is no longer required and remains a fallback. Heavy builds and tests stay in GitHub Actions. Read-only verification from the session: isolation holds, 24 GiB free, Device Agent and telemetry healthy. Owner-pending: PC-off continuity, an approved reboot recovery test, production container identity comparison. Runbook: docs/operations/raspberry-pi-development-control-plane.md. No production, deployment, hardware or database change.

## 2026-11-22 — final main b415985f: health gate accepts the restore tool's metadata fidelity OK (#1702)

After the object-metadata fix (#1697) renamed the good fidelity value from PRESERVED to OK, the health gate merged in #1698 would have blocked every genuine receipt; #1702 accepts only the restore tool's own OK and still blocks DEGRADED, UNVERIFIED_NO_SOURCE_OBSERVATION and any non-zero mismatch counter. Release identity, gates and owner actions are unchanged (docs/operations/xweb-release-owner-runbook.md). Nothing was run on the site.

## 2026-11-22 — DR tooling complete in source; release prepared; signal withheld

Merged: #1693 (off-device copy + custody), #1694 (offline bundle upgrade_from input), #1695 (isolated restore), #1697 (object metadata xattrs), #1698 (health gate consumes a verified restore receipt), #1696 and the runbook. Verified ARM64 offline bundle (run 45048496700, upgrade_from 20260908_0037, own verifier "verified"), standalone LAN/HTTPS frontend artifacts and published attested images for source 7db6e1a8; deployed→final migration chain rehearsed on isolated PostgreSQL. Latest full isolated rehearsal on main: REHEARSAL_PASS_WITH_WAIVERS (30 checks, 0 failed) — not site evidence. Not done and owner-only: real backup, off-device copy, independent restore (#1428), on-host preflight (no SSH access from the agent environment), site activation. Managed rollback after the migration is refused by design, so recovery depends on the verified backup. No Modbus/hardware write, no production migration, no site release.

## 2026-11-22 — CVE-2026-124709 assessed; saved-view API verified on PostgreSQL; two saved-view frontend defects fixed

OpenSSL QUIC memory-retention CVE (upstream Low, Trivy HIGH) affects libssl3t64 in the device-agent, telegram-gateway and telemetry-service images; upstream fix release is scheduled 2026-12-01 and Debian trixie is unfixed. No shipped binary references the QUIC server API and no UDP port is published (docs/security/cve-2026-124709-assessment.md, PR #1686). No exception was added; the decision is the Product Owner's. Real-stack browser acceptance against PostgreSQL (PR #1688 merged; saved-view spec green on PR #1667) found two defects in the merged saved-view frontend, fixed by PR #1690. PR #1667 is blocked only by the container vulnerability policy. 18 existing telemetry exceptions expire 2026-11-23. No Modbus/hardware write, no production migration, no site release.

## 2026-11-22 — XWEB Advanced Chart System: source complete on main, not installed

Merged (all source-only): #1644 #1646 #1648 #1650 #1651 #1653 #1656 #1657 #1659 #1661 #1663 #1665 #1669 #1670 #1672 #1674 #1676 #1678 #1680 #1681 #1682 #1683. Real-browser desktop acceptance 27/27 (docs/audits/chart-system-acceptance-1682.md; not a Pi measurement). Open: PR #1667 (saved analysis view API) blocked by the unfixed HIGH CVE-2026-124709 awaiting a Product Owner risk decision (see BLOCKERS); no exception added. Not proven: Raspberry Pi performance, signed-in human review, real controller relay/defrost/alarm semantics, Embraco scale. No Modbus/hardware write, no polling change, no production migration, no site release.

## 2026-11-22 — #1668 Chart detail control on Energy and Refrigeration (WP-M, completes #1620) is source-only, not installed

Energy and Refrigeration get the capped «Деталізація / точок на лінію» control: the Energy history loader, tail merge, comparison orchestration and hook take the per-series budget (part of the retained-history cache key; reload on change; extrema survive), and the Refrigeration scene builders take it over raw history. No Modbus/hardware write, no polling change, no site release.

## 2026-11-22 — #1666 Saved analysis views: save and restore in the live view (WP-L, frontend) is source-only, not installed

The Saved Dashboard live view can save the analysis view (hidden series, history range, zoom, chart detail) through the existing dashboard update path and restores it when reopened; unusable parts of a stored view are ignored, saving does not re-create the live view, and the UI refuses to report a save that an older API did not persist. The API half (#1667) is blocked by an unfixed HIGH CVE in the Device Agent image awaiting a risk-owner decision (see BLOCKERS). No Modbus/hardware write, no polling change, no site release.

## 2026-11-22 — #1664 Chart detail (point density) control on Live Data (WP-K) is source-only, not installed

Live Data gets the «Деталізація / точок на лінію» control sharing the aggregate-capped budget module with Saved Dashboards: the history loader and live-tail merge take the per-channel budget, the hook re-loads the same window when it changes and the explorer shows shown-vs-available measurements. Energy and Refrigeration keep fixed budgets (classified follow-ups). No Modbus/hardware write, no polling change, no site release.

## 2026-11-22 — #1662 Session chart window domain and consolidated release candidate (WP-J) is source-only, not installed

The session history chart now uses the requested history window as its x domain so silent edges stay visible as gaps, and docs/operations/chart-programme-release-candidate.md records the consolidated programme release candidate: merged PRs, verification evidence, what is not proven (no Pi, site, hardware or signed-in browser evidence), classified follow-ups and the owner-run frontend-only Raspberry Pi update procedure. No deployment performed or authorised. No Modbus/hardware write, no polling change, no site release.

## 2026-11-22 — #1660 Interval statistics on Live Data from raw history (WP-J) is source-only, not installed

Live Data now shows the exact interval statistics table (min/max/average/count/coverage/gaps, whole window vs zoomed viewport) computed from compact raw per-channel columns captured before chart reduction, kept current by the live tail and pruned with the rolling window. Energy and Refrigeration keep their own analysis surfaces; Energy history is reduced before the chart and would need its own raw columns. No Modbus/hardware write, no polling change, no site release.

## 2026-11-22 — #1658 PNG export of the visible plot and display-timezone CSV (WP-I) is source-only, not installed

Every chart surface (Saved Dashboards, Live, Overview, Energy, Refrigeration) gets «Зберегти PNG», rendered locally from the mounted Canvas (no network, no telemetry access); the Saved Dashboard CSV request now carries the display time-zone preference instead of the browser zone. Server-side Saved Dashboard CSV was verified in code to export persisted rows rather than reduced chart points. Shared saved analysis views (hidden series, custom range, zoom) need new persisted fields and a migration, so they are classified as a separate backend work package; XLSX/PDF are not supported by the existing Saved Dashboard code. No Modbus/hardware write, no polling change, no site release.

## 2026-11-22 — #1654 Live comparison supports 24 series (WP-H) is source-only, not installed

The Live Data comparison limit rises from 8 to 24 channels through the single shared constant (hook, URL restore, stored preference, message); 24 mixed-unit series across equipment produce valid scenes with at most five Y axes each, bounded by the aggregate point budget. Saved Dashboards already support 64 series with device-grouped picker and legend. A device-grouped selection table in Live and server-side downsampled history for very long ranges are classified as follow-ups (UI rework / backend decision). No Modbus/hardware write, no polling change, no site release.

## 2026-11-22 — #1655 Synchronized state lanes: UNKNOWN vs NO DATA and compressor lane (WP-G) is source-only, not installed

Refrigeration controller lanes now distinguish UNKNOWN (polled, no valid state: hatched, text «Невідомо», never OFF and never counted as active or covered time) from NO DATA (silent gap, empty), add a compressor ON/OFF lane derived from measured speed (>0 rpm) and a state legend. Door/fan/status/alarm lanes and Saved Dashboard lanes are classified as needing a canonical digital-channel taxonomy / item decode schema. No Modbus/hardware write, no polling change, no site release.

## 2026-11-22 — #1652 Consistent per-series freshness across Overview, Energy and Refrigeration (WP-F) is source-only, not installed

Series freshness is now derived from each series' own newest sample: Overview uses the cadence-aware #1522 rule on raw samples, Saved Dashboards and Overview flip silent series to stale via an identity-stable clock overlay (no per-tick scene rebuild), and Energy/Refrigeration report invalid when a series' newest sample has no valid measurement. Per-series staleness for Energy/Refrigeration (needs raw cadence there) remains open. No Modbus/hardware write, no polling change, no site release.

## 2026-11-22 — #1620 User-selectable chart detail with aggregate cap and benchmark (WP-E) is source-only, not installed

Saved Dashboards get «Деталізація / точок на лінію» (Авто/250/500/1000/2500/5000): per-series maximum rendered points resolved under an aggregate cap (Auto target 3 840, manual cap 6 000), applied by reloading the same window and re-reducing with the evidence-preserving reducer, with a truth-in-presentation line (shown vs available measurements) and a note when the cap lowers a request; the reduction bad-sample scan is now O(n log n). A desktop headless-Chromium density matrix is recorded; Raspberry Pi timings are not measured. No Modbus/hardware write, no polling change, no site release.

## 2026-11-22 — #1649 Preserve Energy extrema and stop silent session-history truncation (WP-D) is source-only, not installed

Energy charts keep each bucket's min and max for instantaneous metrics (spikes and dips survive reduction; counters and continuity markers unchanged); the session history now paginates completely, polls tail-only and states explicitly when the page cap truncates it. No Modbus/hardware write, no polling change, no site release.

## 2026-11-22 — #1647 Alarm events, regions and threshold markers from canonical alerts (WP-C) is source-only, not installed

Saved Dashboard charts now draw canonical alert events (triggered/acknowledged/resolved/closed with time and source), alarm regions and threshold lines for plotted series only, from the read-only alerts API; an accessible events table lists them with text severity/state. Unavailable or forbidden alert logs degrade to an explicit note. Telemetry-sample alarm context still never creates markers. No Modbus/hardware write, no polling change, no site release.

## 2026-11-22 — #1645 Interval statistics from raw persisted samples (WP-B) is source-only, not installed

Saved Dashboards show exact Min/Max/Average/sample count/coverage/gaps for the whole requested interval or the zoomed viewport, computed from raw pre-reduction measurements (never reduced render points); average withheld below 80 % coverage or under 3 samples; non-valid samples counted separately and never treated as zero. AGENTS.md now records the Product Owner autonomous-execution authorization and its unchanged safety boundaries. No Modbus/hardware write, no polling change, no site release.

## 2026-11-21 — #1643 per-series chart freshness is source-only, not installed

Chart-programme WP-A (XWEB-level analysis workspace): Saved Dashboard charts now evaluate Live/Stale/Invalid **per series** from each item's own newest sample with the #1522 contract (server `stale_after_seconds` → observed cadence → 30 s), instead of one page-wide state; the wall clock is exposed so a silent series turns stale without a new sample. #1634: the main dashboard/Overview KPI freshness now uses the same cadence-aware threshold (cadence seeded from raw persisted samples, never chart-reduced data; no extra API requests). Still page-level (next WP): Overview chart, Energy and Refrigeration series freshness. Local evidence only (vitest 1402/1402, eslint, tsc, prettier, next build); exact-head CI and any site release are separate. No Modbus/hardware write, no polling change.

## 2026-11-21 — #1638 chart-audit fixes SITE ACTIVE on LAN + HTTPS (frontend only)

Product Owner approved updating the Raspberry Pi after #1639/#1640 merged. GitHub Actions run 44954810847 built LAN and protected HTTPS ARM64 artifacts for `main@f0295409`. On the Pi, the ZIP digests matched GitHub; package, artifact and runtime file SHA-256 passed; and the public/runtime contracts and lockfile were identical to #1522.

The LAN image `sha256:c6c5ae80…` was built offline on the Pi from the #1522 image. The first two builds silently reused the stale #1522 `.next` content through BuildKit context sync, because the artifact files have identical sizes and normalised mtimes. The image was rebuilt from a tar-streamed context and verified file-by-file (849 files) against the artifact before activation; the bad images were removed. **Future offline LAN builds must use a tar-streamed context and a file-hash comparison.**

The #1522 guarded scripts were regenerated with only the release constants changed (new HTTPS drop-in `99-release-1638-chart-audit.conf`). The run printed `NEXOLAB_1638_BOTH_FRONTENDS_ACTIVATED_GREEN`.

Independent post-check:

- LAN `:3000` and HTTPS `:3105` serve `f0295409` (`PyM62Vg07TywCAwHY6JjL` / `U_-FTp6Unq2wciBPuPq1f`), and the served HTML carries the new build ids;
- routes return 200;
- backend container IDs are identical to the pre-release snapshot;
- the OAuth gate still returns 302;
- telemetry is ready;
- previews are removed;
- 24.5 GiB free.

Rollback assets are retained (the #1522 image and HTTPS release). **Not yet verified:** a signed-in owner browser check of the chart pages; offline reboot. No backend, database, Docker engine, OS or Modbus change.

## 2026-11-21 — #1638 chart-system audit: P1 merged (#1639), follow-ups in review (source only, not installed)

Product Owner asked for an audit of the chart system on the running monitoring and for every finding to be fixed. The read-only audit used the owner's own signed-in browser session; no site change was made.

- **Merged (#1639, merge `e0b41350`, Merge Gate green):** the Live 7 d range no longer fails when continuity segments outnumber the 240-point budget; freshness is per series, with an explicit `invalid` state and a no-valid-points notice, so empty charts are never labelled Live; session «Історія вимірювань» uses the canonical time-axis chart; Saved Dashboard and Overview windows follow the clock; display units are °C and µA.
- **Follow-up PR (same Issue):**
  - Overview "0 channels" root cause: the device-agent `acquisition-registry` proxy returns 503 on the site, which produced an empty allow-list. The Overview now shows all probes with a visible notice.
  - Refrigeration: communication errors break the line; provisional Embraco °C has its own series and axis; the setpoint is drawn dashed.
  - Custom ranges use the display time zone. CSV export already carried UTC and display-zone columns.
  - Chart history reloads after a WebSocket outage recovers.
  - P3 polish: humanised data ages, sparkline single point, dedup keeps the newest `captured_at`, axes show the date across midnight, Overview names disambiguated.
  - Ukrainian Live and Saved Dashboard chart controls, with E2E assertions updated.
- **Not fixed here:**
  - backend endpoint parity (commissioned-channels / controller-binding 404, device-agent proxy 503, slow sessions request);
  - unified range presets (a product decision);
  - Live table raw units;
  - remaining history-ingest performance work.

**Not installed and not verified on site.** The Pi still serves `469485b0`; a frontend release needs separate approval. No backend, database, Docker, OS or Modbus change.

## 2026-11-21 — #1522 cadence-aware Live/Stale frontends SITE ACTIVE on LAN + HTTPS (frontend only)

Product Owner approved updating the Raspberry Pi after merging #1627/#1635/#1636. GitHub Actions run 44944285348 built LAN and protected HTTPS ARM64 artifacts for `main@469485b0`; ZIP digests matched GitHub, and package, artifact and runtime file SHA-256 (865 LAN / 17,613 HTTPS) and public contracts (identical to #1625) were verified on the Pi. The LAN image `sha256:ec4d14d3…` was built offline on the Pi from the #1625 base (dependencies unchanged). Isolated previews on 3125/3126 passed identity and route checks. The proven #1625 guarded scripts were reused with only release constants changed (new HTTPS drop-in `99-release-1522-live-freshness.conf`, ordered after the #1625 drop-in) and printed `NEXOLAB_1522_BOTH_FRONTENDS_ACTIVATED_GREEN`. Independent post-check: LAN `:3000` and HTTPS `:3105` serve `469485b0` (`kyL7Lcf5PwHm2I6LA24-V` / `smzu8X7Xp7vPyf3va7lJ7`), all five backend container IDs identical to the pre-release snapshot, OAuth gate 302 unchanged, telemetry ready (lag 0.09 s), previews removed, 27.2 GiB free. Rollback assets (#1625 image and HTTPS release) retained. **Not yet verified:** a signed-in owner browser check of Live/Stale on a 60 s channel; offline reboot. No backend, database, Docker engine, OS or Modbus change.

## 2026-11-21 — #1629 state reconciliation: eight merged Work Packages marked completed

State-only. #1581, #1575, #1335, #1315, #1390, #1516, #1560 and #1562 moved from `review` to `completed` via `scripts/project-state.py` (record-evidence + complete) after re-verifying for each: Issue closed as completed, PR merged, exact-head `NEXOLAB Merge Gate` success and merge commit present in `main`. This records **source** completion only; existing site evidence (e.g. #1560 `site_frontend_handoff=NOT_PERFORMED`, #1562 `protected_site_installed=false`) is preserved and site gates remain on #1564/#1587. #1611 is intentionally unchanged (`needs_validation` may only return to `ready`). Baselines and Sprint selection unchanged; no runtime, site or hardware action.

## 2026-11-21 — #1522 cadence-aware Live/Stale freshness: PR #1627 exact-head CI GREEN, in review (not merged, not installed)

Independent review (2026-11-21) found and fixed a **P1**: Live seeded cadence from the chart-reduced history series (240-point budget), so a dead 60 s channel could show Live for minutes (24 h range) or ~29 min (7 d). Cadence is now seeded only from the raw newest history tail returned with the already-loaded history. A **P2** malformed `stale_after_seconds` no longer rejects telemetry. Code head `e35ccaba` exact-head CI GREEN incl. authenticated-dashboard request budgets. Overview still uses fixed 30 s → follow-up #1634.

Product Owner authorized autonomous source-only #1522 branch and PR. Live and Saved Dashboard no longer use a fixed 30 s threshold: freshness is resolved per channel from a positive server `stale_after_seconds` (currently absent on site), else the observed acquisition spacing for that exact channel identity (minimum spacing ×1.5 + 15 s, never below 30 s, cadence capped at 3600 s), else the legacy 30 s default. Explicit `unknown`/`sensor_error`/`communication_error` quality is never masked; a communication gap cannot stretch the threshold because the minimum spacing is used. Initial cadence is seeded only from persisted history the page already loads (selected Live channels; Saved Dashboard series), so there are zero additional `/history` requests; channels without loaded history keep the 30 s default until three live samples arrive. The per-channel network probe from Cowork patch 0002 was removed after the authenticated-dashboard E2E request-budget invariants failed on PR #1627 (`/history` 32 vs 15; navigation 29 vs ≤3). No Device Agent, acquisition, Modbus, backend, database or site change.

State reconciled: #1460 was already merged (PR #1461, Merge Gate SUCCESS, Issue closed COMPLETED) and is now `completed`; #1625 stays `needs_validation`. Browser/offline site acceptance of #1522 is **not performed** and requires a separately validated frontend release. Hardware evidence: none required, none claimed.

Product Owner authorized fixing visibly wrong Embraco temperature graphs; connected RDC on `nexolab-edge-01`. Exact off-device GitHub Actions [ARM64 frontend run 44712932452](https://github.com/eNgine9r/nexolab-platform/actions/runs/44712932452) produced both matching source `8854fae2fd40f4706e30a4ab2cd4183452fc753e` LAN & protected HTTPS artifacts; SHA256 of the 12 package files and 17,613 runtime files passed for each bundle. Matching existing Node v22.23.1 dependencies verified. Previously deployed LAN and HTTPS source `52ec42fb1a9ac7bae5021f94c6d1cdc87e0c9c6e` and rollback Docker image/old HTTPS release are preserved. Provisional signed FC03 raw×**0.01 °C**, exact only `edge-01/EMBRACO-2` cabinet and defrost probes; source `value=NULL/quality=unknown` not rewritten. The operator positively identified photographed physical HMI at 11:25 Kyiv −0.1°C as **cabinet/volume sensor**. Physical scale calibration still **HARDWARE UNVERIFIED**, no manufacturer coefficient or second-synchronized HMI-vs-raw proof. No Modbus writes.

Raspberry created a stateless frontend-only LAN Docker candidate with verified image `sha256:3fd6453f3d99e7972f9108c89479c4c87716bdf3fb37773a93732ca464acf42f` and separately extracted exact protected HTTPS runtime. Offline isolated test previews localhost:3125 and localhost:3126 both returned `/`, `/login`, `/live`, `/refrigeration` and cabinet refrigeration detail HTTP 200 with pinned runtime identities. Bounded guarded deployment: initial attempt stopped before changes due old label reference; corrected exact-sha script and second attempt printed `FRONTEND_ONLY_RELEASE_GREEN`, `HTTPS_UI_1625_ACTIVATED_GREEN`, `NEXOLAB_1625_BOTH_FRONTENDS_ACTIVATED_GREEN`.

**Current installed runtime, independently reverified:** LAN `172.18.48.66:3000` source `8854fae2...`, build `BWbEQWMGUfn-_kqZjIRoj`; HTTPS user-systemd `127.0.0.1:3105` source `8854fae2...`, build `N94Tr6VkW3hXQ9TkFRZNm`; both run all five primary routes HTTP200, public Tailscale/Funnel with existing OAuth guard still returns anonymous HTTP302 for all 6 checked paths, HTTPS user service active NRestarts=0. All five backend containers have **exact same IDs/images/networks** as before; Telemetry API, Device Agent, PostgreSQL and MQTT healthy. Read-only PostgreSQL last 15m: cabinet/evaporator/RPM **90 persisted samples each**, mean spacing 10.000s, no hardware writes or backend restart. After stage/cutover root SSD free **22,828,228,608 bytes**, above 20 GiB protected reserve. Only disposable development Docker/cache artifacts were cleaned to create reserve; retained all production images, Docker volumes and rollback releases. Exact release journals: `/home/nexolab/commander-workspaces/nexolab-1625-release-8854fae2/{site-dashboard-only,https-1625}/activation-report-1625.json` and `site-activation-report-1625.json`, plus first failed-closed attempt audit.

**Unfinished acceptance**: actual Google-authenticated owner-side graphical review on production HTTPS, hardware °C calibration and reboot/power outage not tested. Backend Saved Dashboard **server CSV** remains old running API source despite merged corrected code #1622; its site cutover is still blocked by unverified encrypted offsite multi-store backup/independent restore #1428. Do NOT claim a full site release or calibrated temperatures. Issue #1625 remains `needs_validation` for owner browser/physical acceptance; previous #1603 hardware gate stays OPEN. Active Sprint selection issue #1460 unchanged.

## 2026-11-20 — #1621 frontend source merged GREEN; #1622 backend CSV source candidate, runtime blocked

PR #1623 (source head `292e4091f4de0022a06161c1141328e6bba09e3e`) MERGED with 11 GREEN required checks and two expected SKIPPED, merge `5a32b0aa806c9b98c6a88ff2f1da6cdd8fbec05c`. It changes only frontend Embraco Unit2 cabinet/evaporator **provisional ×0.01°C/count** after physical HMI operator showed +0.1°C contradicting old ×0.1. Browser/API/REST/WS acceptance in CI GREEN. **The live site still runs old source `52ec42fb1a9ac7bae5021f94c6d1cdc87e0c9c6e` and old ×0.1; this is NOT a deployed or hardware-calibrated fix.** Need physical HMI input mapping and at least two timestamp-correlated raw/HMI points before claiming verified actual temperature.

Follow-up #1622 backend-only CSV code candidate corrects prior merged #1615 server-side Saved Dashboard exporter from stale `signed16 raw ×0.1` to provisional ×0.01 for exact two probes, with `candidate_0p01_hmi_not_calibrated` provenance; old unknown/null/raw source persists, 15-column schema and RPM are unchanged. Local backend Dashboard tests 31 passed, one PostgreSQL-only skipped; full GitHub CI and source PR pending. Existing backend API stays healthy and old build, no production cutover. The old staged #1615 `nexolab/telemetry-service:issue-1615-1e5537cb-arm64` with incorrect multiplier remains **PROHIBITED**. Any backend rollout remains hard blocked by full-site encrypted backup / isolated restore #1428 and site 19 GiB free (< protected 20 GiB). Never write to hardware or overwrite historical records.

## 2026-11-20 — #1621 Embraco live HMI +0.1 °C contradicts old ×0.1; scoped source correction pending CI and hardware acceptance

Product Owner reports actual current Embraco controller display **+0.1 °C** while active frontend renders misleading `signed16(FC03 raw) ×0.1 °C`. Raspberry Pi actual read-only `EMBRACO-2` unit 2 snapshots at approximately 07:22 UTC: cabinet reg2 raw 65514 signed −22 (old -2.2 °C vs candidate **-0.22 °C**), evaporator reg3 raw 24 (old +2.4 °C vs candidate **+0.24 °C**), condenser reg4 raw 3202 (old +320.2 °C physically implausible vs candidate +32.02 °C physically plausible); at 07:25 cabinet raw 65457/−79 and evaporator raw 65415/−121. The old ×0.1 is likely 10× too large. **The candidate ×0.01 has NOT been confirmed by matching the precise HMI displayed physical probe, parameter roles, filter and two timestamp-paired measurements; not a calibrated temperature!** `EMBRACO_TEMPERATURE_SCALE` in Device Agent remains unset; source value NULL/quality unknown is preserved, no hardware Modbus write.

Focused frontend Issue #1621 branch `fix/1621-embraco-hmi-scale` replaces presentation-only candidate ×0.1 with candidate ×0.01 for **only** exact `edge-01 / EMBRACO-2` cabinet (`2-cabinet-temperature`) and evaporator (`2-evaporator-temperature`) channels, with provisional provenance and two-decimal chart display. Both refrigeration and Saved Dashboard reuse the one frontend operator interpretation and browser-facing CSV from selected refrigeration history; source raw remains unchanged. The compressor RPM, backend service, Device Agent, DB, 10 s cadence and other devices remain unchanged. Source/tests are software candidate only; actual LAN and protected HTTPS frontends **still show old ×0.1** until independent operator validation, required CI and guarded explicit site release. Live site SSD has ~19 GiB free, below documented protected 20 GiB DR headroom; do not perform large local builds or site cutover.

**Critical independent follow-up #1622:** prior merged API Saved Dashboard CSV source #1615/#1616 still hardcodes ×0.1 (currently NOT DEPLOYED). Its exact-source staged ARM64 API image must NOT be activated after this conflicting real HMI observation. Backend CSV source correction to candidate ×0.01 must be its own tested PR, with still-blocking full offline DR/backup/restore #1428. The physical input mapping/scale hardware acceptance parent #1603 is still open.

## 2026-11-20 — Embraco saved three-series acquisition already verified every 10 seconds (NO config mutation)

Read-only PostgreSQL evidence from running Raspberry Pi `nexolab-edge-01`: `edge-01 / EMBRACO-2` channel `2-cabinet-temperature`, channel `2-evaporator-temperature`, and `2-compressor-speed` EACH yielded **180 persisted samples in the previous 30 minutes**. Actual 12-minute consecutive `captured_at` spacings: cabinet 10.00 s average/median/min/max; evaporator 10.00 s average/median/min/max; RPM 10.00 s average/median, 9.99–10.01 s extrema. This is real database persistence evidence, not an inferred UI refresh rate. The Agent container has legacy `SAMPLE_INTERVAL_SECONDS=5` but the active adaptive per-target cadence produces 10 s for these three channels; global setting must NOT be changed to avoid perturbing unrelated devices. Operator Celsius scaling is not hardware verified. No Modbus write or production configuration change was made.

Security PR #1618 merged at `91266af356016f7e44df9121d8ef5d3f2d12f31b` after 38 GREEN checks, repairing the unrelated VersityGW Go 1.27.3 HIGH CVE via verified Go 1.27.4; no object storage site release. CSV PR #1616 must include this new main for fresh CI before merge and independently reviewed protected Telemetry API rollout; production API image remains unchanged.

## 2026-11-19 — #1613 live three-series Saved Dashboard release VERIFIED; #1615 CSV source candidate

Issue #1613 (merged PR #1614, `main` merge `0516cd6181167486613ad96333938c497e640d3e`, source `52ec42fb1a9ac7bae5021f94c6d1cdc87e0c9c6e`) is installed and source/runtime/browser-verified. Bounded LAN Dashboard-only activation to build `KySdT-zIFobbK5-JfejLS` and HTTPS user-systemd frontend-only activation to build `Pi2us7V-O6Kx151spAm_A` returned GREEN with original backend IDs, OAuth/Funnel and Device Agent preserved. Exact saved active `Температури в вітрині` id `70f0e2d5-7509-4778-91bd-4807c92bc5a8` was updated via existing RBAC/authenticated `If-Match` API from v2 (4 items) to v3 (3 items), with a local backup and server `security_audit_events` v2→v3. Current ordered items: cabinet/volume probe, evaporator/defrost probe and compressor RPM; previous `evaporator_2` removed from dashboard selection only. Chromium authenticated LAN test confirmed three numeric rows, one chart, three legends, °C/RPM and 390px mobile layout; no client or API errors. Actual telemetry continues, backend services healthy. OAuth-protected public HTTPS unauthenticated 302 checked; Google-authorized HTTPS user browser not claimed. Hardware Celsius calibration **NOT verified**. No Modbus write.

Issue #1615 is the **separate backend-only CSV** follow-up. Existing running Telemetry Service CSV exports source `value=NULL` for the operator-derived Embraco temperatures. Candidate source extends the CSV in additive columns for original unsigned raw, signed16 raw, derived Celsius, factor and `operator_confirmed_hardware_unverified`. It does not rewrite quality, stored measurements or change authorization. Focused pytest 7/7 passed; dashboard group 31/31 passed, one PostgreSQL-only module skipped locally; GitHub CI and narrow backend deployment review still required. Production backend remains unchanged pending authorized site cutover. Local screenshots and activation reports live under `/home/nexolab/commander-workspaces/nexolab-1613-final-release-artifacts/`. Global Sprint active selection #1460 unchanged.

## 2026-11-19 — #1617 VersityGW Go 1.27.4 security source repair

The exact-head Container Supply Chain required check for unrelated Embraco CSV backend PR #1616 found a **new unapproved HIGH CVE-2026-97054** in `usr/local/bin/versitygw` Go stdlib built with Go 1.27.3. This is **not** caused by the CSV export change. Separate Issue #1617 changes only `infrastructure/object-storage/Dockerfile` Go version `1.27.3→1.27.4` and verified official `go.dev/dl/?mode=json` amd64/arm64 tarball SHA256 pins. VersityGW commit `fd04bc1df2656298577b82667a4195c77f8c7563`, x/net `v0.62.0`, dual-arch fail-closed pin checks, offline scratch runtime and all storage data remain unchanged. Source/CI acceptance pending; object storage production was **NOT** restarted or redeployed. Go binary and Trivy release proof must come from exact-head CI; no security exception is permitted. After this focused security PR becomes GREEN and merges, #1616 requires rebasing / fresh exact-head CI before its own merge and separate approved backend cutover.

The original packaging regression test pinned older Go 1.27.3; focused `tests/test_object_storage_supply_contract.py` now asserts Go 1.27.4 and exact dual SHA256, all 8 focused supply/packaging tests PASS. New exact-head CI required.

## 2026-11-19 — #1613 source candidate to repair saved Embraco Live Dashboard

Product Owner requests exactly three series on saved active `Температури в вітрині`: `2-cabinet-temperature` / `temperature.cabinet` (operator ×0.1 °C), `2-evaporator-temperature` / `temperature.evaporator` (operator ×0.1 °C), and `2-compressor-speed` / `compressor.speed` (native RPM). Extra `2-evaporator-2-temperature` must disappear from this dashboard definition **only**, never from telemetry storage. Read-only PostgreSQL evidence confirmed exact dashboard `70f0e2d5-7509-4778-91bd-4807c92bc5a8` v2 and four observed Embraco-2 channels. Owner-authenticated live API/ETag preflight PASS, no dashboard write yet.

Feature branch `feature/1613-live-embraco-three-series` uses existing operator-provided scale with exact device/source/channel guards, correct °C/rpm axes and human labels. Generic history reduction ordinarily drops `quality=unknown` before chart rendering; a scoped display-only preprocessing and evidence restoration retains actual signed raw temperatures without altering original persisted `quality=unknown`/`value=NULL` or injecting communication-error bridges. Targeted hook/live dashboard 53 tests PASS; TS/lint and remaining CI/release gates pending. Actual registered saved dashboard changes and live frontend promotion have not yet occurred.

**Boundary:** Current Saved Dashboard CSV server exports original persisted nullable `value`, and does not gain derived Celsius in this frontend-only PR; explicit backend export implementation/deployment will need a subsequent independently scoped WP. Hardware Celsius scale is operator-confirmed only, not calibrated. Avoid full-stack or hardware writes. Global Sprint selection #1460 unchanged.

## 2026-11-19 — #1611 records verified #1609 LAN/HTTPS operator Celsius release

Source PR #1610 is **MERGED** in main (`59dc14cacac70c63407afc57d3ee797e98e77f47`); exact implementation `27b273865a96a60e5a6c1766fc55dc29cecf72ef` passed all required CI (including Chromium, PostgreSQL/local S3, production build and Merge Gate). GitHub ARM64 workflow `44562627634` SUCCESS supplied SHA256-verified same-source LAN and HTTPS release packages.

Actual Raspberry Pi frontend-only cutovers were successful with rollback contracts. LAN Dashboard `172.18.48.66:3000` now runs source `27b27386...` build `4QJaWhiSXkGsAyTaVtVjf`, Docker healthy. HTTPS OAuth-gated Next.js at `127.0.0.1:3105` runs the same source, build `qfF_dxzeeg5BUGOKOpEoc`; protected public Funnel returns HTTP 302 to unauthenticated requests. Gateway/Tailscale remained unchanged. Existing five backend containers preserved across each rollout; Telemetry and Device Agent healthy. Auditable private on-host reports are under `commander-workspaces/nexolab-1609-release-artifacts/site-dashboard-only/activation-report-1609.json` and `https-1609/activation-report-1609.json`. Previous frontend releases and rollback manifests remain available; no Modbus, database or hardware writes.

Operator explicitly accepts signed int16 FC03 probe readings ×0.1 °C for the KK1 Embraco-2 UI and separate derived CSV columns. Persisted source `value=NULL` and `quality=unknown` remain unchanged. **This is operator-provided conversion, not physical calibration**; authenticated human-browser chart/CSV acceptance is still pending. Offline reboot/version-manager authority #1606 and full-site DR #1428 are not accepted. This state-only PR has no site mutation and preserves global Sprint selection #1460.

## 2026-11-19 — #1609 operator-confirmed Embraco probe ×0.1 °C conversion source candidate

Product Owner directly stated `Давай без фото, так і є`, accepting the proposed scale **0.1 °C per signed raw FC03 count** for Embraco Sync Unit 2 on CoolesSlim VCC L1250 KK1. This is an **operator-provided conversion, NOT independently verified physical HMI/calibration evidence**; hardware acceptance and calibrated accuracy remain open. The Pi Device Agent still leaves `EMBRACO_TEMPERATURE_SCALE` unset and correctly reports raw source samples with `value=NULL` and `quality=unknown`, with no backend writes or restart.

Source branch `feature/1609-embraco-operator-celsius` limits derivation to actual `EMBRACO-2` cabinet (FC03 reg 2) and evaporator/defrost (reg 3) metrics with `source=embraco-sync` and unknown quality, signed int16 raw word and exact ×0.1 multiplier. The primary chart presents two separately labeled °C lines with an explicit operator/unverified-scale caution; the original raw chart remains as diagnostic. CSV adds `operator_celsius_degC`, `operator_scale_degC_per_count`, `operator_scale_basis=operator_confirmed_hardware_unverified` while preserving the source `value`, `quality`, original unsigned/signed raw, source, event IDs and timestamps. Missing/untrusted/communication-error samples and other controllers are fail-closed. Actual `quality=valid` source engineering readings, if later available, are not overwritten.

Targeted 25 tests across four suites, targeted TypeScript noEmit and ESLint passed. **No current site rollout of #1609;** LAN and protected HTTPS continue to serve the earlier merged source `edd04b4aabdd28c7c46ada056cc746434796bdde`. Required next gates are exact-head PR CI, new exact-source verified linux/arm64 frontend artifact builds for LAN/HTTPS, controlled frontend-only activation plus browser/CSV checks, and hardware-scale evidence if future real calibration is claimed. Existing Sprint selection remains `#1460`.

## 2026-11-19 — #1607 verified HTTPS UI activation (Embraco KK1 probe graphs and CSV)

Product Owner approved publishing the already source-verified Embraco KK1 probe charts and CSV on the primary HTTPS Funnel URL `https://nexolab-edge-01.tail7f9b04.ts.net/`. Issue #1603 / PR #1604 were merged with required exact-head CI GREEN. The SHA-256-verified linux/arm64 HTTPS artifact source `edd04b4aabdd28c7c46ada056cc746434796bdde` was staged without internet-dependent runtime assets; its 17,613 archived runtime files were checked against the supplied manifest. The HTTPS-specific build ID is `qe-NDhbsh-6WHXhvG0luq`; the LAN build of the same source remains `9B-pHrz8lObcc5N_TX8F1`.

Actual routing: Tailscale Funnel HTTPS 443 → unchanged local OAuth-gated gateway 18790 (`nexolab-funnel-gateway.service`) → user-systemd HTTPS UI `nexolab-external-ui-1569.service` at `127.0.0.1:3105`. Verified isolated HTTPS frontend candidate on 3107 (exact source/build ID; four routes HTTP 200), without bypassing public authentication. First 3105 activation started Next.js but retained the prior unit's `NEXOLAB_RUNTIME_IDENTITY_FILE`, triggering a safe automatic rollback and verified restoration of old source `75ceb4654afbc0e7ae8b59ee5cbbb76917eb1045`. The dedicated final-priority systemd drop-in now pins matching WorkingDirectory, ExecStart **and** runtime identity file to the new release; effective unit fields are checked before restart. Second attempt reported **`HTTPS_UI_1607_ACTIVATED_GREEN`** at `2026-11-19T15:20:13.777147+00:00`.

Post-activation read-only checks: protected loopback 3105 reports source `edd04b4aabdd28c7c46ada056cc746434796bdde` / build `qe-NDhbsh-6WHXhvG0luq` and HTTP 200 for `/`, `/login`, `/refrigeration` and the KK1 route. Public HTTPS anonymous requests for these routes and protected API/identity return OAuth HTTP **302**; gateway PID, Tailscale config and five backend container IDs/images/network modes remain unchanged. LAN Dashboard remains on source `edd04b4aabdd28c7c46ada056cc746434796bdde`, HTTP 200; Telemetry API remains ready. Previous HTTPS source/release and all original user-unit drop-ins remain available for rollback. Private on-device evidence: `/home/nexolab/commander-workspaces/nexolab-1603-release-artifacts/https-1607/activation-report-1607.json`; no secrets in the repo.

**Acceptance boundary:** The physical Embraco `temperature.cabinet` and `temperature.evaporator` channels provide signed **raw Modbus register counts**, NOT confirmed °C. The authenticated Product Owner browser's graphs and CSV workflow, isolated offline restart and canonical Version Manager adoption (#1606) remain unverified. No RS-485/Modbus writes, device changes, central backend/DB migrations or DNS/auth gateway configuration changes were performed. Existing Sprint selection `#1460` remains unchanged.

## 2026-11-19 — #1460 source PR #1461 reconciled with current main (source-only)

The isolated, uninstalled Git merge of PR #1461 onto current main preserved the latest Sprint selection, blockers and checkpoint rather than reintroducing November 10 historical versions. It brought only the 7 focused source/test/docs files forward from #1460; 4 canonical project state files carry evidence updates. Source unit tests **15/15 PASS**, source Python compile **PASS**, State Model v2 validator **PASS**. Required exact-merge-head GitHub CI still pending at this local checkpoint. Earlier six-GREEN workflows applied to an outdated PR head and do **not** approve this merge. No live Raspberry runtime, Docker, Modbus, site backup or database changes.

The new diagnostic intentionally yields BLOCKED exit 78 even with complete synthetic inventory because actual independently encrypted off-device backup, source authority, isolated restore and owner-approved site activation remain unverified. Parent #1428 and protected #1587 release remain open; no green operator update readiness is implied.

## 2026-11-19 — #1598 Dependency-first execution policy and test gates (source-only)

Product Owner requested removal of chaotic NEXOLAB parallel work and a strict logical roadmap. Audit of live GitHub after #1597: 72 previously open Issues plus this #1598 governance Issue, 46 open PRs, historical Sprint queue of 315 WPs. All 73 currently open Issues were assigned exactly once to seven portfolio Epics, and all 46 PRs assigned once to eight review buckets. See `docs/operations/nexolab-execution-roadmap.md` for the dated inventory and milestone order G0→G6, and `docs/operations/nexolab-verification-matrix.md` for T0–T7 evidence gates. The live GitHub board remains authoritative; these documents are snapshots and policy, not synchronized status.

The original active Sprint had SIX WPs simultaneously marked in_progress despite policy max_parallel_implementation_tasks=1. Source-only #1406/PR #1407 and #1410/PR #1411 had already merged; their stale in_progress records are now completed as source work only. #1428 was dependent on #1399 even though real protected #1399 activation requires backup/restore first: #1428's preparation now has no dependency on network auto-recovery, while site #1409 and #1399 remain blocked on actual off-device DR and owner-approved route/rollback evidence. #1400 requires real site validation. The #1526 page-grant umbrella is no longer a fake executable Ready item.

After this governance PR merges GREEN, the selected leaf work is **#1460 / draft PR #1461** (read-only all-store backup inventory/capacity review, currently GitHub draft / mergeable=false; reconcile against latest main and CI before any merge). The next independent source-Ready candidate is **#1522** (cadence-aware Live freshness). Access source candidates #1528/PR #1529 and #1530/PR #1531 remain separate, unmerged and not release-accepted. One implementation at a time, maximum three independently Ready; an Epic parent is never a Ready implementation. #1587 protected multi-entrypoint release stays blocked by actual #1428 DR, #1409 network and #1399 boot acceptance.

Verification is aligned with real `scripts/verify-project.ps1`, `scripts/classify-ci-impact.py`, exact-head CI and the mandatory offline/browser/hardware/site evidence boundaries. No application code, network, Docker services, database, backup media, production data, secrets, Modbus registers or hardware changed. Hardware/site verification for these planning changes is not applicable; operational gates remain unverified.

## 2026-11-19 — #1596 GitHub issue reconciliation (source-only, no runtime mutation)

GitHub baseline at review: 79 open NEXOLAB Issues and 46 open PRs. The read-only review confirmed seven individually bounded source/documentation Issues had verified merged PRs, but remained open: #1594→PR #1595, #1592→PR #1593, #1590→PR #1591, #1583→PR #1584, #1479→PR #1480, #1431→PR #1432 and #1525→PR #1527. Their original Issues were closed with completion reasons and explicit remaining site/hardware follow-ups. A dedicated audit Issue #1596 was created; current live board after seven closures is 73 open Issues and 46 open PRs. No PR was closed or merged as part of this audit. The last source-merged main observed was `b828eba3994e0dd45cd7da663cb72ce1b9cf5c3b` (#1593).

The former Sprint selection #1592 had already source-merged and is no longer an active review Work Package. #1596 tracks this state-only reconciliation, with #1526 marked as the next Ready access-grant Work Package in the existing queue; this is not a claim that open draft #1529/#1531 passed CI. The 46 open PRs include stacked onboarding, source-only operations and dependency automation; none should be closed based only on age or a matching source file. The legacy 2026-07 Sprint plan is historical, not a statement of today's installed release.

**Critical unfinished outcomes (retain open):** #1587 guarded multi-origin Raspberry release and actual version parity; #1428 real complete encrypted off-device backup plus isolated restore; #1409 physical-LAN/Docker bridge collision; #1399 offline reboot recovery; #1397 committed telemetry receipt/replay; #1577 full installed Dixell/Overview acceptance; #1567 real tunnel restart/client recovery; #1564 protected nginx promotion acceptance; #1569 live administrator create/re-auth acceptance; #1526 independently enforced page grants; #1522 cadence-aware freshness. Keep unmerged draft PRs under review rather than treating their source as deployed.

**Safety and evidence:** Existing `nexolab/quick-agent:1490` and the 6+2 active Dixell inputs, four reserve inputs, current data and current live services must remain intact. No deployment, migration, data deletion, Modbus/hardware write, network change, root operation or production backup was performed in #1596. Source CI and state-only PR acceptance remain separate gates.

## 2026-11-18 — #1592 Manifest-pinned multi-origin frontend release source reconciliation

With #1588/#1589, #1590/#1591 and #1594/#1595 now source-merged to main, the #1592 source-only version parity checker supports either one identical compiled build across entrypoints (default), or an explicitly checksum-pinned reviewed offline manifest listing the distinct origin-specific Next.js build IDs from one exact approved merged-main source. This is necessary because the live frontend requires absolute API and WebSocket origins; forcing a public/Tailscale-only bundle for local LAN would violate offline-first behavior. The manifest checksum is not a signing authority and cannot alone establish authenticated behavior or installed hardware acceptance.

Local isolated Raspberry source verification: 15/15 parity tests PASS, including CLI end-to-end with two differently compiled-origin fixture builds, Python compile and Markdown Prettier PASS. #1594 exact-head CI had 5/5 workflows GREEN before its source merge; #1592 needs its own new exact-head CI after this reconciliation. Preserve installed quick-agent:1490 and live 6+2 Dixell input commissioning. No site, hardware or persistent data mutation.

## 2026-11-18 — #1592 Single NEXOLAB operator version across LAN and Funnel (source gate)

A read-only Raspberry Pi inspection confirms multiple operator frontend identities: Docker :3000 source 4be678f6 / build CoZ2mvfZvFe67uyyeRe7a; primary Funnel :3105 source 75ceb465 / build u5qAvkW0BUJHwhOMa6pHr; lab.nexolab :3104 source 08f1c8a4 / build MCPKmYsrQCxN9zwMwDDnV. The Docker image tag carries ffdefc45 despite its runtime identity naming 4be678f6. No shared approved product release is installed.

Issue #1592 / draft PR #1593 adds a fail-closed read-only local frontend identity checker, eight local HTTP fixture tests and a version-parity and equipment-onboarding preservation runbook. On isolated Raspberry source (commit d432820a), 8/8 tests, Python compile and Prettier markdown check PASSED. The real site's identity gate produced the expected FAIL (exit 1), confirming existing drift; this is not a failed hardware test. Required exact-head GitHub CI remains a separate merge gate.

The commissioned production Device Agent is the site-specific nexolab/quick-agent:1490; its identity/configuration and the two Dixell groups (six Unit 1 inputs, two Unit 7 inputs; remaining four reserve) must be preserved. A stock main Device Agent cannot be substituted without independent compatibility evidence. PR #1593 performs no production mutation. Site cutover, migration 20261118_0040, matching ARM64 artifact, independently recoverable backup, and auth/Tailscale/browser acceptance remain gated under #1587 and explicit owner approval.

## 2026-11-18 — #1594 Resolve exact-head read-only verification CI classification

PR #1593 exact head 3eab0764 passed Core CI quality and its independently triggered Telemetry Service workflow, but NEXOLAB Merge Gate failed because the two newly introduced read-only source/build parity scripts were unclassified. The fail-closed classifier demanded Authenticated Dashboard, Offline Bundle, and Refrigeration Browser workflows although their GitHub path filters did not trigger. This is CI-governance verification mismatch, not a runtime defect.

Issue #1594 adds an exact two-file allowlist to verification_tooling while keeping full Core CI and the existing fail-closed broadening for every other new script. Focused classifier tests: 84 PASS, including negative unregistered-tool and positive classifier-self-path-specialized workflow triggers. Source-only scope; no production migration, container/service restart, hardware write or active frontend routing change. Exact-head GitHub CI and mandatory external workflows must be GREEN before merge.

## 2026-11-18 — #1590 Overview telemetry deviations vs alert event journal

The authenticated browser audit showed a count of 8 in the Overview alert-looking KPI while the attention card said all clear. The source revealed different scopes: buildLiveDashboardKpis counts fresh telemetry samples with threshold alarms or communication errors, whereas AlarmsPanel reads persisted active/acknowledged Alert API events. The KPI now says Сигнали з відхиленнями and explicitly distinguishes journal scope without changing its count. An empty fresh event list says Відкритих подій немає; a stale or failed empty cache says Стан подій не підтверджено and offers Retry. Existing non-empty events and error warnings are preserved.

Isolated source branch feat/1590-alert-scope-copy passes 14 focused Vitest checks, touched ESLint/Prettier, TypeScript noEmit and git diff validation. No backend, acquisition, alert lifecycle, production mutation or Modbus write. GitHub exact-head CI and authenticated browser acceptance are pending; prior #1588 review must finish before publication/merge sequencing.

## 2026-11-18 — #1588 first CI failure isolated and browser selector regression fixed

The first #1588 PR head passed CI unit/component, static/build and quality jobs, but the canonical Authenticated Dashboard Acceptance workflow failed 5 browser cases because their selectors depended on the old English Live search placeholder. The UI has intentionally changed to Ukrainian. The focused fix changes E2E selectors to the existing accessible search textbox label and a container-scoped DOM lookup, without altering telemetry or chart APIs. Component tests now assert that accessible textbox label; 13 focused component checks PASS. Exact-head remote CI/browser gates must be green before merge. Production site/runtime remains untouched.

## 2026-11-18 — #1588 Live Data friendly-name search and chart context (source only)

Issue #1588 addresses an operator-facing gap on merged main 8ab3be4a: commissioned names rendered in Live inventory but were not searchable, while selected comparison labels and chart series used raw channel IDs. The isolated feature branch passes organization/node/channel-scoped names to search and to display-only chart labels. Raw IDs, URL selections, persisted telemetry history, quality and multi-axis behavior are unchanged. Missing name inventory falls back to the original channel ID, and names cannot leak across organization switches.

Verification: 29/29 targeted Vitest tests, touched ESLint, Prettier, TypeScript noEmit and git diff --check PASS. Full production build and exact-head CI pending; no site installation or hardware verification. Release #1587 is separately blocked by protected source authority, exact ARM64 package and backup/rollback gates.

## 2026-11-18 — #1585 Telemetry exact-head CI migration assertion repair

On PR #1586 head 50af9a4b, Telemetry Service GitHub CI ran 863 tests: 862 passed, one failed because a historic PostgreSQL circuit round-trip test compared the updated Alembic head with the literal 20261116_0039. The additive commissioned-channel-name revision 20261118_0040 is the correct migration graph head. The test now resolves its expected head with Alembic ScriptDirectory rather than a frozen revision. Local migration graph proof PASS (single head 20261118_0040); targeted telemetry suite 18 PASS and 4 PostgreSQL-only tests SKIPPED on the isolated ARM64 verifier. PostgreSQL round-trip and full exact-head CI must run in GitHub. No service/hardware/site mutation.

## 2026-11-18 — #1585 Active Dixell Registry and persistent channel names

On isolated source branch feat/1585-registry-channel-labels (main base 75ceb465), the Equipment Registry now uses the same read-only commissioned acquisition inventory as refrigeration. It shows active 6+2 section channels without chamber binding, keeps historical Dixell climate-catalog entries separately inspectable without hiding other active controller families, and distinguishes inventory unavailability from confirmed inactive status. Operators with equipment.manage permission can save/reset local PostgreSQL shared presentation names for the exact org/node/channel identity. The labels appear in Registry, refrigeration picker and Live Data / Live Dashboard inventory without changing ingestion, channel IDs, chart bindings or archived measurements. Migration 20261118_0040 is additive and downgrade is guarded.

Local evidence: 18 Python tests passed; 436 module frontend tests passed; TypeScript, changed-file lint/format, Python syntax and isolated Alembic migration/guard verification performed. Source build/CI/site acceptance are separate gates. No production/runtime/device-agent/hardware change.

## 2026-11-16 — #1583 Refrigeration schemes and commissioned Dixell inputs

The source candidate makes the climate chamber optional. The scheme uses a read-only commissioned temperature inventory for picking and server validation, retains existing bindings, and attaches a chamberless passport to the authorized measurement node at the first placement. Replacement preserves position and label. Required pull request checks and installed hardware acceptance are pending.

## 2026-11-16 — #1581 Saved Live Dashboard legend and controller chart source acceptance

PR #1580 merged at b57f7dee4532ef23e9ff36e033340e511219233a. Four exact-head workflows passed, including Refrigeration Browser Acceptance with PostgreSQL. This closes #1579 in source; site and hardware acceptance are separate.

The #1581 candidate adds an instrument-grouped, searchable legend to Saved Live Dashboards and derives each panel's readout from the shared cursor. Missing observations are explicit. Existing selected channels, colors, persistence, range and export controls remain compatible. Exact-head authenticated browser verification is pending.

## 2026-11-16 — #1579 synchronized controller-cycle analysis

The XWEB review identified a missing workflow in Refrigeration → Charts. Temperature and RPM now share the selection, zoom, and cursor with the previous state and relay history. The defrost lane follows Embraco state 3 and reports duration plus observed coverage. The alarm view, relay journal and existing CSV use the selected analysis interval. Source review and exact-head browser acceptance are pending. No site or hardware mutation was performed.

## 2026-11-16 — #1577 collection restored; Overview integration candidate

Owner console confirms canonical registry revision 46: replacement Dixell Unit 1 has six eligible inputs and Unit 7 has two; its other four inputs remain reserve. Old targets stay inactive. Following explicit owner approval, a frontend-only API-origin override and restart completed with `FRONTEND_API_FIXED` and unchanged build. The actual private API listens on `172.18.48.66:8082`; journal `/home/nexolab/nexolab-1577-ui-e86e61no`. Do not repeat either owner mutation.

After manual Google reauthentication, Chrome showed all eight valid Dixell timestamps advancing by 10 seconds (16:11:59–16:12:03 to 16:12:09–16:12:13 Europe/Kyiv). Saved Dashboard 1h history visually rendered six Unit 1 series since about 16:01. Unit 7 persisted history and full Overview acceptance still need explicit proof. The earlier history fetch error cleared after login. No history was deleted or synthetic hardware evidence used.

Remaining installed UI defects: Overview relies on legacy numeric enrollment and excludes section IDs; cadence rejects the agent's supported `waveshare_8ai` family. Source candidate reads active, read-eligible temperatures from the canonical registry for Overview, supports Waveshare cadence, and guards legacy PUT/POST against section enrollment replacement. It preserves auth, display preferences, offline runtime, section identity and the installed custom agent. 44 additional targeted tests passed across seven files. Initial source PR head d3570e94 passed all four triggered workflows; verify new exact-head CI before merge. Only the earlier environment repair was approved/deployed; this new source is not installed.

Commander execution remains unavailable. Preserve the installed section-profile agent: main does not contain that implementation. Next: finish source CI/review, prepare a matching frontend-only artifact with rollback and obtain separate approval for its activation. Further seven modules remain hardware-unverified until connected and commissioned.

## 2026-11-16 — #1575 Raspberry compatibility for Live Dashboards

Live Dashboard source PR #1574 merged at eb6302b0ff1a4fefa399dd07dea15fb48f9d491c. The active Pi database has commissioning revision `20261104_0038`. All 229 tracked Telemetry Python app and migration files match the deployed source in `4be678f6aa2581ad7fc79bcc22c26cd520c94272`. PR #1576 carries forward those deployed commissioning and energy-export paths and joins the two schema revisions. Isolated PostgreSQL 16.16 upgrades from both revisions preserved the existing instrument name and created the dashboard columns. 52 targeted existing tests passed. The Pi is still serving its previous frontend and Telemetry versions.

## 2026-11-16 — container security #1447

Container remediation PR #1448 merged in 87e3d484f0e8f0ec002cd06c56c6c0dca2f967df after all 22 exact-head GitHub workflows passed. The 18 version-bound Telemetry HIGH exceptions expire after 2026-11-23. Live data PR #1574 is based on this merge and awaits its own exact-head gate. Raspberry Pi activation is a separate step.

## 2026-11-16 — #1573 connected sensors in Live Dashboards

Read-only counts on nexolab-edge-01 identified 24 recent authorized-node series missing from the climate-only selector, eight each for XJP60D, SDM120M and Waveshare. The production report is tracked in #1573. The editor now searches compact device groups, changes the draft in one click, and keeps existing display and selection controls. The opt-in inventory includes exact observed series from the latest projection. Save, fetch, subscribe, history and CSV retain standalone node and equipment scope. Existing climate-catalog references remain valid. Migration 0038 adds an alternative scoped reference without rewriting existing selections. Downgrade requires the database to contain no standalone dashboard references.

The #1573 source is in review. PostgreSQL and authenticated browser acceptance apply to the exact PR head. The latest activated protected frontend remains the previously verified #1569 build on loopback 3105. #1573 has no production change or hardware write evidence.

## 2026-11-16 — #1564 protected HTTPS handoff validator fixed in source

The prior promotion failed because the wrapper passed the gateway's systemd `DynamicUser` to `runuser`. The root-gated helper now invokes the pinned Nginx binary directly in syntax-check mode. Two regression tests failed with the old wrapper. All ten handoff tests pass after the change, including byte-exact rollback and a no-reload recovery when the original is already present. Isolated Nginx accepted the original and generated blue/green configurations and rejected invalid syntax. An unsigned request to the protected URL returned HTTP 302.

Issue #1569 records nine successful exact-head workflows for the merged Users & Access fix and verified ARM64 staging of source `3e4c10f3` on the Pi. The #1560 script still targets its original `08f1c8a4` artifact. Before activation, verify the actual running gateway and prepare a handoff bound to the newer artifact and build ID. The #1564 source check did not change site routing or verify an authenticated operator session.

## 2026-11-16 — #1569 Users & Access after local session loss

Raspberry API logs show token refresh HTTP 401 immediately before the failed user creation HTTP 401. The open protected HTTPS page still displayed administrator controls, and an on-page refresh reproduced the missing bearer error on admin reads. Reloading the page displayed the local sign-in link. The running gateway forwards Authorization to Telemetry after Google authorization. The live frontend reported source `08f1c8a4ed9212c25697d338583845bed5218ee5`.

The source change invalidates the initiating tab when local refresh is rejected, requires a live bearer for Users & Access requests, and offers the existing local sign-in return flow on an admin API 401. The regression failed on the original source. 42 targeted tests, the full 1267-test frontend suite and lint-staged checks, ESLint, TypeScript and the LOCAL_LAN production build passed. The local Chromium process was blocked by its sandbox at startup. GitHub browser acceptance and protected-site verification follow separately. The change adds no external runtime dependency.

## 2026-11-16 — #1567 private lab HTTP/DNS recovery

Raspberry Pi LAN dashboard, local telemetry readiness and Device Agent returned 200. An independent tailnet host reached `lab.nexolab/login` with 200 and the public OAuth entry redirected with 302. Private HTTPS `8443` returned 502 from both hosts. Its root handler uses vacant staging port `3102`. The older frontend also loops with `226/NAMESPACE` due to a missing cache in an inherited workspace drop-in. Its inactive Nginx service conflicts with the active Funnel gateway's listener.

The Pi systemd fixture confirmed that a stop/start of the daemon strands both dependent services with the current topology. It verified the proposed `Wants` drop-in across delayed readiness, stop/start and restart. The source candidate targets the existing private lab HTTP/DNS units. Live host configuration and privileged tunnel restart await owner approval and acceptance from the affected client.

## 2026-11-10 — #1562 authenticated Overview V2 geometry assertion alignment

Read the required authenticated browser acceptance **before another integration run**. Its prior geometry assertions explicitly require the old chart-full-width / alerts-below layout even though the current product scope requires desktop 8/12 + 4/12 with mobile stacking. Updated only the browser layout assertions and evidence flags in \`e2e/authenticated-dashboard.production.e2e.ts\` to verify the new desktop/mobile shape; retained org authorization, REST/WebSocket/history, chart cursor stability, zero Modbus/acquisition writes and no horizontal overflow. The retained original Sessions header is unchanged. Exact-head browser + CI acceptance pending.

## 2026-11-10 — #1562 exact-head browser acceptance correction

First PR #1563 exact-head production build, quality and unit jobs succeeded; authenticated dashboard browser suite returned 41/42 PASS with a single **presentation-only heading regression**: existing acceptance and operator flow expect \`Активні лабораторні сесії\`, while the new Overview used shorter \`Лабораторні сесії\`. Restored original operator-facing heading without other scope or behavioral changes, preserving the new card/layout/styling. New source exact-head CI and browser acceptance pending.

## 2026-11-10 — #1562 Overview V2 refreshed, visual browser candidate (source only)

Priority Product Owner request: a beautiful modern and **minimal** actual NEXOLAB Overview, without needless process/audits. Isolated feature \`feat/1562-overview-modern-command-center\` based on merged main c55dc54. Redesigned only operator Overview: calm dark modern header with role-checked shortcuts, 6 compact readable KPIs, clear live/stale/demo status without duplicate per-card demo/live pills, responsive 8/12 temperature+4/12 alerts/infrastructure desktop command grid, existing session/layout/camera modules below, consistent local scoped panel treatment. Preserves actual telemetry/auth/permission/data/quality/runtime contracts and refrigeration default KPI styling. No new runtime dependencies, CDN or remote fonts.

Verified actual browser with **explicit demo mode** and Next.js dev/Chromium: desktop 1440x900, tablet 768x1000, mobile 390x844 all HTTP200; new Overview rendered with 6 KPIs, no horizontal overflow or JS page errors. These are **UI preview/demo fixtures, NOT live/hardware acceptance**. Focused Overview/KPI/status/layout tests 15/15 PASS; touched ESLint and TypeScript \`--noEmit\` PASS. Full exact-head GitHub CI and source merge pending. Protected Pi site **not updated**: current separate new frontend 3104 still serves prior main 08f1c8a4; original protected Nginx still routes old 3100. #1560 initial \`promote\` runuser validation failure remains a distinct site hard blocker; no new privileged rollout attempted. Never mistake source UI GREEN for site-installed GREEN.

## 2026-11-10 — #1560 first operator execute failed closed; corrected frontend provenance; safe resume candidate

Product Owner executed guarded #1560 original `execute`: preflight PASS, then `EXTERNAL_NGINX_ROLLBACK_VERIFIED` and `FRONTEND_HANDOFF_BLOCKED: New loopback frontend did not become healthy`. Direct host read-only inspection established both systemd services active: old HTTPS frontend `3100` (source `4be678f6...`), new separately hardened `nexolab-external-ui-1560.service` on loopback `3104` with HTTP 200. Exact failure: candidate runtime identity metadata contained invented provenance `verified_offdevice_arm64_release_1560`, rejected by the existing runtime-identity reader; new identity endpoint returned null source despite correctly running Next.js. Corrected **only non-sensitive installed + staged identity provenance** to supported `offline_image_manifest`, preserving source `08f1c8a4ed9212c25697d338583845bed5218ee5` and build `MCPKmYsrQCxN9zwMwDDnV`. Running `3104/api/runtime-identity` now returns both exact values, HTTP 200, no service restart.

Protected Nginx still carries original SHA-256 `b76c1120ae9e0981a8f1ba49caf9c6091d754df4b2649cf32cc36650d4e97f02` and points to old `3100`; telemetry readiness and Device Agent returned 200. The old `execute` MUST NOT be repeated after it created protected root journal, release and systemd unit. Branch adds state-aware, root-journal-validated `promote` phase (verified old+new identity and systemd unit, exact config byte check, Nginx HUP, automatic restore on error) and provenance schema check. Eight focused tests pass on Pi and source `check` passes. Source CI for modified head and human root-only resume pending; existing backup/restore (#1428) and Docker/LAN overlap (#1409) unverified/unresolved. No Nginx cutover, no Modbus or database writes.

## 2026-11-10 — #1560 CI integration correction

First exact-head CI quality/build/unit + Telemetry Service tests passed but Merge Gate rejected the PR because required Authenticated Dashboard Acceptance, Offline Bundle and Refrigeration Browser Acceptance workflows did not register for the new operations script path. Their three workflow path filters now explicitly include the scoped handoff script and test; this is a verification-only correction, no runtime/site mutation. Exact-head full required checks will be re-run before source merge.

## 2026-11-10 — #1560 guarded HTTPS frontend blue/green release candidate; protected site NOT switched

Owner approved UI update. Product source main **08f1c8a4ed9212c25697d338583845bed5218ee5** includes #1550/#1558, both source PRs source-merged exact CI GREEN. Off-device GitHub Actions 42805566839 built matching verified linux/arm64 LAN and protected HTTPS profiles; both SHA-256 artifact manifests checked on Pi. Separate candidate HTTP /login, /sessions, /reports returned 200. Chromium fixtures explicitly marked TEST DATA for operator visual review, NOT live/hardware acceptance. Old/active protected HTTPS source remains 4be678f6aa2581ad7fc79bcc22c26cd520c94272; central Docker dashboard source remains ffdefc4550d7. Actual Pi API/auth/session/reports routes exist, 13 containers healthy; /login, telemetry /health/ready and device-agent /health returned HTTP 200.

Issue #1560 focused blue/green worktree feat/1560-frontend-bluegreen-handoff adds a guarded operator-run Python release helper, five pure tests and recovery runbook. It stages a separate 3104 HTTPS Next.js runtime, retains existing 3100 and nine legacy systemd drop-ins, and routes two existing OAuth-protected Nginx locations through new-primary/old-backup upstream. The generated config passed local isolated Nginx -t syntax; source candidate preflight and five tests PASS. NO systemd unit or protected proxy changed. Connector denied any privileged sudo operations; legitimate operator console required. Missing full independent encrypted multi-store off-device backup/real restore (#1428) remains a hard full-site release blocker, as does current overlapping Docker 172.18.0.0/16 vs physical LAN 172.18.48.0/21 (#1409). A frontend-only source candidate is not permission to restart/recreate Docker or claim full production DR.

## 2026-11-10 — #1550 GREEN source-merged; #1558 Reports operator UI source candidate

Sessions list #1550 / PR #1557 merged into main at 3bafb041f8ae8a8eca78200727ff67ed4ba9973d after exact-head CI #42800767840 and authenticated Sessions Browser #42800767847 both GREEN. No protected site installation.

Next UX slice #1558 (feat/1558-reports-operator-ui) improves the existing Reports workspace without modifying immutable report generation or approval. The report list is searchable by persisted frozen session number/title/test object, shows Ukrainian completed/archived states, clearer selected item and keyboard focus, responsive 375/768/1440/1920 operator layout, and labels summary counts as at most 200 loaded report versions rather than organization totals. Loading and API failures no longer render previous report cards or numeric counts as current. Missing frozen summaries remain explicit and never replaced by IDs or demo data. Original API/permission and artifact download paths unchanged.

Isolated Raspberry targeted report Vitest 9/9 passed (existing identity tests and new list UI tests). Changed-file formatting, lint and TypeScript noEmit all passed; GitHub exact-head CI/build/browser evidence pending. No site runtime, network, persistent database, telemetry or Modbus write. Protected update remains gated by full offline restore/rollback and safe network boundary; developer SSD cleanup to 81% used does not independently authorize cutover.

## 2026-11-10 — #1550 Sessions operator UI source candidate; protected site unchanged

Following source merge #1548 / PR #1549 (182777186092cc1e3968182f2239bc6ce6c377e3), the operator-facing Sessions list #1550 now has an isolated Raspberry feature branch feat/1550-sessions-list-clarity based on main 5dae2981477a8c31a4d2aba0d03575b2439b02d7. The page retains real scoped session REST and existing routes/permissions; it adds 12px-readable status/filter labels, responsive non-truncating session/object/customer/standard identity, ready/cancelled filters and reset, truthful capped loaded-selection counters and explicit loading/error. A response is shown only for the current organization/filter/request key; prior tenant rows/counters are hidden synchronously, including during switches and failures. No demo fallback, new API write or acquisition change.

Targeted Pi Vitest **7/7** across the new list and existing account-scope tests; changed-file Prettier and ESLint **PASS**; TypeScript noEmit **PASS**. Full exact-head GitHub CI/production build and authenticated responsive browser acceptance remain pending. No runtime deployment, hardware writes, Modbus writes, database or persistent-data changes. Physical Raspberry storage is currently reported at 81% used after verified #1553 developer cache cleanup, superseding older 97% preflight; protected release still blocked by isolated restore/rollback package and network-route gates, not green for updating.

## 2026-11-10 — #1553 verified NEXOLAB old developer-cache cleanup (no site release)

Owner-requested second SSD reclamation on nexolab-edge-01: /dev/sda2 available **37260357632 -> 45684551680 bytes** (+8424194048 bytes = +7.85 GiB), occupancy 85% -> 81%. 20 Git-ignored, not-running developer `node_modules`/`.next` trees removed across old NEXOLAB worktrees; 2 were permission denied, 1 symlink skipped. Further 3 generated source cache trees removed. Notably quick-1490 is an **active host Next.js process** and its working-directory subtree was preserved. Source code, Git history, active 1520 frontend, all 13 running Docker containers, databases, backups, rollback images and physical sensors were untouched. Backend telemetry MAX(id) rose 13482333 -> 13482381 during check; both external frontend and nginx units remained active. Exact runbook: `docs/operations/nexolab-1553-safe-dev-cache-reclamation-2026-11-10.md`. This is an operations-only change; source PR/CI is separate, and is NOT permission to update production.

## 2026-11-10 — #1548 Refrigeration catalog readability source candidate; site update blocked

Energy picker #1546 / PR #1547 source-merged into main at 7815a9d503173d5b079ae065c63f82be9f704533; main CI #42603616206 GREEN. Product Owner requested completion of sequential UI optimization and protected Raspberry update. New source-only #1548 candidate on feat/1548-refrigeration-catalog-density compacts the catalog card header from 192px to 96px, preserves equipment identity/chamber and action permissions, improves 11–12px labels, and explicitly marks Embraco controller summaries as **stored observations** with a persisted timestamp (never asserts LIVE). It preserves loading/error/no-binding distinctions. Isolated Pi tests: 13/13 focused Vitest, Prettier, ESLint, TypeScript noEmit passed on three SHA-matched UI/test/E2E blobs; authenticated refrigeration E2E extends controller status and 375/768/1440/1920 overflow checks. Full exact-head GitHub CI and authenticated browser acceptance pending; no hardware writes.

Read-only Raspberry preflight (2026-11-10): host nexolab-edge-01 online, 13 containers up, dashboard/device-agent/telemetry-service OCI revision ffdefc4550d71e211724de1154ffe9057f905c9c; source main 7815a9... is NOT installed. SSD /dev/sda2 234G / 215G used / 7.2G available, 97% used. Docker br-f9c3e2a71ba5 172.18.0.0/16 overlaps eth0 physical LAN 172.18.48.66/21. /opt/nexolab/current is absent and backed-up offline package / restore-proof is not validated. Do NOT run protected deployment, Docker restart/network repair, garbage-collection/prune, Modbus write or cutover without separately validated offline package, sufficient capacity, isolated restore and explicit Product Owner authorization for site-risk changes. Treat the requested update as blocked on hard safety gates, not as GREEN.

## 2026-11-09 — #1544 Equipment source-merged; #1546 Energy parameters UI candidate

#1544 Equipment Connections / PR #1545 merged source-only into main as 9caffc8f0a106f2b151ce12a15ee0e26a974bc53 after exact-head CI #42600416268 and authenticated Equipment acceptance #42600416103 GREEN (6/6). Protected Raspberry runtime remains at separately tracked older installed release; a source merge does not constitute an operator update.

The next sequential Energy Monitoring Work Package #1546 runs on feat/1546-energy-parameter-picker: searchable display-only meter/metric choice, selected-only review, per-meter/total selected counts, readable unsupported-status hints, and 375/390/768/1440/1920 browser regression without changing multi-series/history/export/acquisition behavior. Source IDs in ENERGY_METERS are configuration, not proof of hardware. Isolated Pi workspace /home/nexolab/commander-workspaces/nexolab-1546-energy-ux-20261109 verified 10/10 focused Vitest cases across EnergyParameterDialog/EnergyWorkspace, changed-file Prettier/ESLint and TypeScript noEmit PASS. Three source/test/E2E GitHub blobs match local verified files. Exact-head GitHub CI, production build and authenticated browser acceptance for #1546 are not yet run. No production, database, telemetry acquisition, hardware or Modbus write.

## 2026-11-09 — #1536 source merged; #1544 Equipment connections UI candidate

Live Data UX #1536 / PR #1539 source-only merged into main at b854590323e3213ad2ef32a8828de502324a4b98 after exact-head CI #42285423569 and authenticated browser acceptance #42285423714 GREEN (42/42). The protected Raspberry runtime remains at its separately recorded older deployed SHA; source merge does NOT equal installation. In response to sequential page optimization, Equipment > Connections scoped #1544 improves the existing local commissioning session list: search on model/profile/node/bus/Unit ID/target equipment, status filters (all / attention / in-progress / active), truthful unavailable counters during loading/errors, and readable labels/statuses. LAN discovery is explicitly distinguished from Modbus/RS-485 scans. Existing five-step guarded commissioning, activation, permissions, storage and Device Agent are unchanged. Isolated Pi workspace /home/nexolab/commander-workspaces/nexolab-1544-equipment-ux-20261109 verified 8/8 focused Vitest, touched-file Prettier, ESLint and TypeScript noEmit PASS; three exact component/test/E2E file blob hashes matched the GitHub feature branch. Exact-head GitHub CI, production build and authenticated Equipment browser evidence pending. No Modbus, hardware or site writes.

## 2026-11-06 — Live Data progressive filters #1536 source candidate

After #1534 / PR #1535 source merge and #1537 / PR #1538 WebSocket retry acceptance stabilization (merged source 767fa6f3b82790dba52219cc389103c6c5806797), owner-requested next page is Live Data. #1536 feature branch feat/1536-live-progressive-filters keeps the primary search permanently visible, collapses six optional filters until requested (or automatically expands them for a URL containing active advanced filters), displays active condition count and selected-series count, and preserves all existing query keys, ECharts and table semantics, locally stored history, exact source and stale/quality indicators. Verified on an isolated Raspberry clone: 12/12 targeted component cases, changed-file Prettier, ESLint and TypeScript noEmit PASS; source UI/test blobs SHA matched the current GitHub feature branch. Source integrated against main commit 767fa6...; full GitHub CI/production build/authenticated browser evidence remain pending. No acquisition, backend, permissions, hardware, Modbus or site mutation. No green operator update signal.

## 2026-11-06 — #1534 source merge and #1537 Live retry acceptance stabilization

Source-only #1534 / PR #1535 merged into main as a5e39e12eebe0eb386230b0e01285c9f0cd9cb11 after exact-head CI #42240068412 and authenticated browser acceptance #42240068804 GREEN (42/42 on second browser attempt; first attempt 41/42 due an unrelated Live Data Retry race). Main is NOT the protected deployed Raspberry runtime. Tracked flaky test as #1537, separate branch fix/1537-websocket-retry-acceptance, PR #1538. Change only the Live Retry Playwright scenario: wait for connected UI after initial/retry socket before MQTT publish, still require 6.2 and 6.4 samples visibly received and exactly one Retry transport. Isolated Pi clone validates Prettier, ESLint, TypeScript noEmit PASS. Source candidate integration commit includes latest main; full exact-head GitHub CI and browser acceptance pending. If the timed publish still fails after the synchronized point, investigate as a runtime delivery defect instead of weakening assertions. No production, hardware or Modbus writes.

## 2026-11-06 — #1534 device-first Overview selector GREEN source candidate (PR #1535)

Exact tested source 693d983cd280fbb453b588303d4048b67bc879fb passed GitHub CI #42238642725 (full quality/build, unit, policy and Merge Gate GREEN) and Authenticated Dashboard Acceptance #42238642310 (42/42 browser cases GREEN, including device-first controller selection at 320/375/390/768/1280/1440/1920 px). The obsolete chamber checkbox assertion was replaced with the optional chamber-context assertion, retaining no-acquisition-write tests; #1534 is a source-only change. Isolated Raspberry validations: 28/28 focused tests, Prettier/ESLint/TS all PASS on seven matching code/test blobs, plus targeted E2E/test-state Prettier/ESLint/TS PASS. Permissions PR #1531's E2E change touches a different scenario; reconcile if later merged. Status files will be checked in the final exact-head CI; protected site remains on older source and no update is authorized.

## 2026-11-06 — Overview #1532 merged and device-first selector #1534 source candidate

PR #1533 / #1532 source-only merged into main at 5dc924d6f42067d69ef198e95974537c27d3de4d after exact-head CI #42234941179 and Authenticated Dashboard #42234941253 GREEN. This does not update Raspberry protected runtime. Product Owner requested sequential Overview UI optimization; #1534 builds a device-first display-only selector from strictly confirmed catalog matches, retains ambiguous/unbound monitored channels under explicit unconfirmed grouping, and shows chamber only as optional context. The modal gains compact 11–12 px labels and explicit show/hide-all actions; existing 1h/6h/24h history controls become readable without changing their data semantics. Work lives on feat/1534-overview-sensor-picker; #1514 acceptance PR #1515 is preserved as review and stacked on unmerged #1508, not replaced. Isolated Raspberry source verification: 28/28 targeted Vitest PASS, touched-file ESLint PASS, TypeScript noEmit PASS, Prettier PASS on seven exact GitHub-matching file blobs. Full GitHub CI/production build and authenticated browser acceptance have NOT run on #1534 yet. No agent/backend/RS-485, DB, authorization, Modbus or site change; no green operator update signal.

## 2026-11-06 — #1532 Overview exact-head acceptance GREEN (PR #1533)

Source candidate dd660a491d3597a5f3ab4c165b55beb92a8bad3b passed GitHub CI #42233327149 (all required quality, build, unit, policy and Merge Gate lanes GREEN) and Authenticated Dashboard Acceptance #42233327115 (42/42 browser scenarios GREEN). Authenticated Overview acceptance checked no document overflow and stable workspace placement at 360/1440/1920 px; the shared header was checked at 320/375/768/1280 px; the suite additionally covered LIVE telemetry/REST/WebSocket/history and no acquisition mutations. Full-page authenticated screenshot and other evidence were uploaded as artifact 13510498719; no independent human pixel-by-pixel review has been recorded. KPI, infrastructure and status component tests passed locally 7/7 plus formatting, lint and TypeScript. Only .project records and the three scoped dashboard components/tests changed. PR #1531 affects no same UI component (only shared .project state); integrate updated state after any stacked merges. Site-deployed source remains ffdefc...; no protected package, runtime update, hardware acceptance, or green operator-update signal follows from a source-only CI PASS.

## 2026-11-06 — #1532 Overview readability source candidate (PR #1533 draft)

Owner requested page-by-page NEXOLAB UI optimization starting with Overview. Source-only candidate in feat/1532-overview-readability adjusts KPI hierarchy, node/equipment quality and localized status labels, and last-packet/freshness readability; no chart polling, permissions, backend contracts, persistence, site/hardware or Modbus behavior changed. New focused KPI/inventory/status tests on an isolated Raspberry Pi workspace passed 7/7; the six relevant formatted source/test blob SHA values were compared with GitHub and matched exactly. Changed-file Prettier, ESLint and TypeScript noEmit passed against identical source. GitHub exact-head CI/production build and authenticated responsive/live-stale-error browser verification remain release gates; #1531 page-grant UI draft overlaps the shared page context and must be integrated/reviewed before merge. Protected production source is not changed and no update signal is authorized.

## 2026-11-06 — permission-aware navigation #1525 (source candidate)

The owner requested hiding destinations and actions without access. The shared sidebar and selected overview/settings links now use selected-organization effective permissions; UI-only camera/planned-module visibility defaults to administrator because no independent grants exist. Existing server authorization is unchanged. Current grants are shared among multiple pages, and direct camera URL is not blocked by this UI change. Full independent page-grant and backend enforcement are tracked by #1526. #1525 is a source candidate; exact-head CI, actual selected-user browser acceptance and site deployment remain pending. No hardware/Modbus actions.

## 2026-11-05 — adapter disposition and onboarding work

Owner confirmed CP2104 0133F090 and 0133F246 are no longer needed; reconnection is not presumed. Read-only Agent registry revision 34 still has 40 active acquisition targets on rs485-main (eight XJP60D and three LE-01MP devices) and 13 targets on rs485-embraco (one Embraco). Their instrument disposition is not confirmed. The functioning FTDI A10Q34QC bus has two active XJP60D section devices with six and two eligible targets; preserve both and their history. #1513 tracks a reversible disposition with explicit decision, rollback and separate authorization for site cutover. Agent health remains degraded for absent buses. No live configuration was changed.

Source-only #1511 / PR #1512 merged after exact-head Telemetry, Offline Bundle and NEXOLAB Merge Gate passed; fixture tests no longer assume /tmp and / share a filesystem, while the production backup guard is unchanged. #1505/#1503/#1502 and #1508 remain stacked draft software work; #1508 frontend full suite passed 1,296 tests and its manual Core CI and Offline Auth passed. Authenticated Dashboard run 42023138252 failed because unsupported draft test skipped the quick-add advanced-settings action; test-only #1514 / PR #1515 adds that action and its exact-head browser run 42024913691 is in progress. No release, real new-device hardware acceptance or green update signal.

## 2026-11-03 — #1474 optional offline LAN monitor assets source-only packaging

After 3/3 GREEN, PR #1473 was squash-merged to main at 525940a8749b4d7c7299442aaebbdf3573b61576, closing #1472. A subsequent source/release audit found that the existing offline bundle builder did NOT include merged #1468/1472 LAN probe script, numeric collector, optional Prometheus alerts or systemd templates. The site has no /opt/nexolab/current path and is still on source ffdefc...; source-only merge does not install or activate the monitor. #1474 adds an explicit off-by-default builder flag that stages the exact 5 source files and provenance capability; existing bundle SHA256 inventory and verification fail closed when declared assets are missing, unsafe, or unclaimed. No site network, systemd, Docker, volume, data or hardware changes. Physical Edge Docker/LAN overlap #1409 and boot recovery #1399 remain blocked.

## 2026-11-03 — #1472 protected original LAN monitor installation readiness

PR #1471 source-only local Dashboard/Session API observability merged 7/7 GREEN at 4f0923c0a4c7aa7f89a09a3309e0b13141dc7302; real Pi original LAN access probe 5/5 PASS but site timer/service and optional alert rules remain NOT installed/active. Found discrepancy: exporter host bind is /home/nexolab/nexolab-platform/runtime/observability (0700 owner nexolab) while source timer wrote /var/lib/nexolab-observability on host. #1472 source-only corrected hardened unit to exact installed host bind and added strict read-only manifest/source, immutable exporter/mount/legacy metrics, ownership/permissions, update lock and optional alert activation gate. Actual Pi preflight correctly BLOCKED exit78 because accepted installed package source ffdefc... does not contain new merged monitor commit 4f0923... . No systemd install/enable, Docker restart, data/volume mutation or hardware write. Existing #1409 physical LAN Docker CIDR collision and #1399 auto network recovery/real reboot remain unresolved.

## 2026-11-03 — #1468 source-only local offline LAN availability alerts

Original LAN access smoke #1466 was merged to main GREEN as PR #1467, but was not installed as a recurring monitor. #1468 adds source-only numeric Prometheus metrics output for original Dashboard/login/API/unauthenticated session 401/exact CORS using existing offline-first local Prometheus+Alertmanager and safe opt-in textfile directory mode. Existing single-file DR exporter remains default. Hardened unprivileged one-minute systemd service/timer templates and five alerts are present but not installed/enabled; optional rules deliberately kept out of auto-loaded rule glob to prevent false missing-probe alerts. Native Pi real read-only probe PASS; isolated promtool alert firing and resolution PASS. No production file, Docker, IPAM, service, device or Modbus mutation. Actual Edge physical LAN CIDR collision #1409 and guarded automatic post-boot recovery #1399 remain HARD BLOCKED pending reserved network, protected rollback and real hardware acceptance.

## 2026-11-03 — #1469 Edge IPAM site gate; original NEXOLAB LAN still available

Source-only LAN access probe #1466/PR #1467 was merged at 6bc5f5243523503e04a907fe900fb254a378d654 with 3/3 exact-head GitHub GREEN. The original Dashboard and API on 172.18.48.66 ports 3000/8082 were actually HTTP 200 on Pi; the script is not installed as a recurring monitor. The inherited Docker Edge 172.18.0.0/16 vs physical LAN 172.18.48.0/21 remains the critical site #1409 blocker. New source-only #1469 exact immutable Edge MQTT/Device Agent image, Compose identity, named SQLite and MQTT volumes, expected network and loopback port bindings are verified in a privileged read-only Pi run; even locally disjoint 172.26.0.0/24 candidate is BLOCKED/78 because site reservation, independently recoverable rollback and read-only real hardware acceptance are absent. No live bridge change, reboot, container recreation, data copy, Modbus write or site auto-recovery activation. #1399 guarded recovery still disabled while route overlap remains.

## 2026-11-03 — #1466 original LOCAL_LAN login/API access smoke (read-only)

After an exact-head all-GREEN 3/3 result, the source-only Edge subnet overlay #1464/PR #1465 was squash merged to main as a758570094b0f217133dc98787cbc6d077d588b2, leaving the production Edge CIDR unchanged and the installed automatic recovery blocked on site approval. The next #1466 source-only Work Package adds a bounded local-literal-IPv4 Dashboard+Session API health probe to distinguish healthy database/metrics from actual browser access. On the real Raspberry the original Dashboard :3000 HTML/login, API :8082 ready, unauthenticated session 401 and exact LAN CORS all PASS without credentials, browser login or hardware writes. The local probe is not a service, not a recurring monitor and is not installed in the site's protected package. The physical LAN/Edge Docker overlap #1409, hardware #1429 and protected reboot acceptance #1399 remain unresolved.

## 2026-11-03 — #1462 protected recovery source merged after 3/3 GREEN

GitHub PR #1463 was squash-merged to main at 9dd88ae96b09603801e794497b21fc6ca3032a5e after all three exact-head workflows including Merge Gate were GREEN. This is source-only with 16 real-lock regression tests and offline contracts; no Raspberry auto-supervisor installed, CIDR migration, site reboot, database or Modbus write. Live Docker was separately hardened with approved APT holds and live-restore (not part of source merge). Parent #1399 remains open pending protected real offline boot and hardware acceptance.

## 2026-11-03 — #1464 explicit opt-in edge Docker IPAM source-only

LOCAL_LAN Dashboard and central API were restored to healthy by operator-authorized Nov 3 minimum network repair; future restart recurrence risks remain. Source-only #1464 adds a required, explicitly site-reserved Edge Docker CIDR Compose overlay without silent defaults, proves existing project identity/volume/standalone topology with synthetic Docker Compose config and 14 negative/positive unit tests. On real Pi a locally disjoint candidate must still be NOT approved; physical eth0 172.18.48.0/21 versus old Edge bridge 172.18.0.0/16 remains a hard CIDR conflict. No site network change, Docker daemon restart, backup, hardware write or production cutover. Independent owner approval and rollback/actual offline hardware verification required.

## 2026-11-03 — #1462 real Linux lock reentrancy regression after first exact-head CI

First #1462 Draft PR 1463 head fb6940b successfully passed 3/3 GitHub workflows, but review found that under live --execute the second source preflight reopened already exclusively locked worker/update-plane files and attempted a nonblocking shared flock. Distinct Linux open descriptions can conflict even within the same process, meaning all mock-lock tests passed but real recovery would self-block. Changed the rechecked preflight to re-use the same held exclusive locks within the protected ExitStack, not to reopen and acquire them. Added a positive regression using REAL Linux flock and only simulated Docker objects/actions. 16 new guard tests PASS; full offline integration/CI contracts and read-only live CIDR refusal rerun PASS. No site execution or new installed supervisor; source still BLOCKED on physical vs Docker route overlap #1409. New exact head CI required before any merge.

## 2026-11-03 — Original NEXOLAB LOCAL_LAN restored; #1462 guarded offline recovery source-only

Actual Pi owner-authorized November 3 maintenance reattached the original Dashboard, Telemetry API, MQTT and VersityGW containers to existing Docker networks. Browser http://172.18.48.66:3000 and Telemetry API http://172.18.48.66:8082/health/ready returned HTTP 200; unauthenticated session correctly returned HTTP 401 with exact LAN CORS, and Chromium reached the login page. PostgreSQL contained fresh real measurements. Original images, volumes, credentials and Edge hardware were preserved; no Modbus write. Device Agent still reports communication errors and hardware acceptance remains incomplete.

#1462 source-only guarded reconnect adds source-bound network repair planning and negative hermetic tests. A live Pi --check refuses because eth0 172.18.48.0/21 overlaps edge Docker 172.18.0.0/16 (#1409). No new systemd timer, production reconnection, reboot or auto-activation. Future site supervisor requires owner-reviewed safe Edge CIDR migration and rollback/actual offline runtime proof.

## 2026-11-02 — #1458 main Sprint reconciled after merged #1453

GitHub Issue #1453 was closed by squash merge PR #1454 at 7bff23d1713aa389c63f8f5a7a2a993a4a268a91, with 3/3 exact-head workflows GREEN (Core CI, Offline Bundle, Telemetry service). This state-only Work Package changes #1453 to completed, clears its stale active selection in main and records the observed SHA only in timestamped observations per State Model v2. Other Draft branches #1451/#1445/#1449 remain unmerged and are not presented as completed site functionality. Independent security #1447, site backups #1428 and Docker-network recovery #1399 still block a production update; no site/Modbus/hardware actions occurred.

## 2026-11-01 — #1453 offline bundle IDNA A-label fail-closed regression

CI run 41343615543 for #1451 revealed two malformed Punycode hostnames accepted by offline package URL dispatch. #1453 fixes only .github/workflows/offline-bundle.yml and matching source-only tests; maintains canonical valid Punycode, same-host and offline LOCAL_LAN checks. On isolated Raspberry ARM64 exact-main engineering branch, pinned Node v22.23.1 checksum verified; 30/30 workflow-contract and 383/383 test_ci_* tests PASS (one skipped). No installed-site/runtime, secret, hardware or Modbus action. First PR #1454 head 92314f4 failed GitHub runner Unicode/ICU portability; follow-up guard rejects empty/unchanged or non-letter/mark/number Unicode decoded host and reruns 383/383 ARM64 tests. New exact-head CI pending; independent #1447 security exception expiry remains a separate RED gate, not waived.

## 2026-10-30 — #1410 durability receipt contract re-based on actual main

PR #1444 (#1443 PackageKit installed-state regression) merged into main at c04bb4a5d355bc8ad40f60967bb08d38e1093d69 after six exact-head GitHub workflows GREEN. Existing #1410/PR #1411 draft was originally based on old main and unmergeable; a normal two-parent merge commit preserves its branch history while overlaying current validated main and focused contract changes. Versioned JSON Schema 2020-12 and offline stdlib receipt validator require accepted central publisher authorization, trusted local event/tenant/node/stream/sequence binding, mandatory trusted replay ledger, seven-day UTC freshness, five-minute future skew and oldest pending FIFO for `postgres_committed`. `durably_spooled` is informational only; neither permits actual pruning until a later authorized persistent Edge consumer and verified broker ACL. 23 hermetic contract tests are now registered in mandatory CI. No actual central producer, broker ACL, Edge queue mutation, site backup or Modbus/hardware activity was performed. #1397 data-loss prevention remains unverified; #1399/#1428 site DR blocked.

## 2026-10-30 — #1443 PackageKit installed-state safety regression

PR #1442 (#1441 offline read-only backup health probe) merged into main after all six exact-head GitHub workflows GREEN; no site backup executed. Existing #1421 PackageKit source-only audit was already merged in PR #1422 and its Issue closed. #1443 branch `fix/1443-packagekit-installed-state-regression` fixes the audit's false-green risk: dpkg-query version alone does not prove installed state. The 6 inspected packages must have fully installed (ii/hi) dpkg state matching APT hold inventory; removed/half-configured/missing/inconsistent states are blocked. Includes 23 hermetic tests, exact-path CI routing and updated operator runbook. No package installation, holds, Docker restart, production Raspberry change or Modbus write. #1428 independent encrypted backup/isolated restore and #1399 site recovery remain blocked.

## 2026-10-30 — #1441 offline read-only backup health audit

PR #1440 (#1439 protected capture handoff) merged to main after all 6 exact-head GitHub workflows GREEN. Current #1441 branch `feat/1441-offline-dr-readonly-health` adds a read-only offline backup health probe (strict eight-store v2 receipt, root 20 GiB reserve, exact expected systemd backup timer state and stale/missing evidence flags), deterministic mock tests, offline CI routing and runbook. All read-only statuses distinguish self-attested receipt from independently verified backup. No Raspberry deployment, actual eight-store backup, off-device encrypted custody, full isolated restore or hardware acceptance has been performed. Raspberry Commander is online; installed repo main was read-only verified clean but behind origin/main 23 commits, not synced. #1428 full DR and protected #1399 site repair remain blocked.

## 2026-10-30 — #1439 eight-store protected operational capture handoff gate

PR #1438 (#1437 synthetic AES-256-GCM fixture recovery) merged into main after all six exact-head GitHub workflows GREEN. #1439 branch `feat/1439-protected-capture-approval-gate` implements a source-only non-executing offline plan validator for all 8 protected assets, matching #1435 read-only source evidence against sanitized operator review for immutable image/volume identities, migration authority, separate destination/key custody, capture boundaries and 20 GiB work reserve. Includes deterministic fail-closed tests and CI/offline routing. No actual Raspberry site backup, key extraction, migration, service changes or restore has occurred. #1428 full DR and protected #1399 Dashboard/API network repair remain blocked pending encrypted independent multi-store site backup, real isolated restore and separate owner approval.

## 2026-10-30 — #1437 isolated eight-store encrypted fixture recovery

PR #1436 (#1435 read-only site preflight) merged to main after all six GitHub workflows GREEN. Current #1437 feature branch `feat/1437-offline-multistore-fixture-recovery` implements an isolated **synthetic-only** eight-asset fixture, bounded AES-256-GCM encrypted archive, authenticated integrity checks, wrong-key/tamper denial, and fresh isolated fixture restore. Offline tests/CI routing and runbook are part of this work. No actual site data, off-device custody, protected backup or hardware was touched. #1428 full DR remains blocked pending real encrypted protected multi-store backup plus actual isolated restore; #1399 Dashboard/API site repair requires separately approved cutover.

## 2026-10-30 — #1435 bounded read-only site DR preflight

PR #1434 (#1433 v2 inventory contract) merged to main after all 6 exact-head workflows GREEN. Current #1435 branch `feat/1435-readonly-site-dr-preflight` adds read-only Docker Compose labels/image IDs/named-mount inventory, VersityGW migration authority and protected backup destination/capacity guard, deterministic isolated fixtures, offline CI routing and an operator runbook. No site preflight has been executed; this is source-only code, not a live backup or a safe cutover receipt. Full #1428 multi-store encrypted off-device backup and isolated restore unverified; #1399 Dashboard/Telemetry outage recovery remains blocked pending independent backup/rollback and separate owner approval.

## 2026-10-30 — #1433 complete-site DR v2 inventory implementation (source only)

PR #1432 (#1431 inventory) merged into main after Core CI and Telemetry GREEN. #1433 feature branch `feat/1433-site-dr-inventory-v2-contract` implements a strict offline JSON receipt validator for 8 protected stores, including actual VersityGW source identity, edge SQLite/outbox and classified auxiliary data, with structurally required encrypted/off-device/isolated restore evidence; legacy DR v1 policy untouched. Source-only isolated tests and CI impact/offline routing are in progress. This is NOT a real complete backup, off-device custody or fresh-volume restore. #1399 site Docker/network recovery stays blocked on actual DR and owner approval. Raspberry runtime/hardware unchanged.

## 2026-10-30 — PR #1430 merged; #1431 offline DR inventory source-only

PR #1430 merged into main at `eb3b42135f188e9a916313c9d335b32f49f020d9` after all six exact-head workflows GREEN. Scope is only bounded, source-pinned one-time PostgreSQL emergency dump helper. Operator-reported 1,181,154,608-byte archive passed TOC; no isolated PostgreSQL restore or complete multi-store encrypted backup accepted. Source implementation does not deploy or restart services.

New independent Issue #1431 / branch `docs/1431-site-dr-inventory-gate` documents current DR v1 five-asset assumptions vs actual VersityGW named volume, edge SQLite/outbox, central ingestion and edge MQTT durability. Inventory and restore gate: `docs/operations/site-dr-inventory-gate-1431.md`. Actual complete DR, off-device key custody, site storage identity and Dashboard/API recovery remain unverified; #1399 no cutover approval. Hardware RS-485 disconnected intentionally, no hardware write.

## 2026-10-30 — #1428 guarded PostgreSQL snapshot prerequisite to NEXOLAB login recovery

Owner's explicit current priority is authenticated Dashboard on `http://172.18.48.66:3000` and the real Telemetry API on `:8082`; intentionally unplugged RS-485 adapters are **not** a prerequisite. Actual installed `ffdefc4550d71e211724de1154ffe9057f905c9c` Dashboard/Telemetry/VersityGW containers were observed running but with no Docker networks or host ports. PostgreSQL is running and locally queryable (19 GB). Root SSD has 29 GB available; last displayed backup in scanned local paths is Oct 14; no NEXOLAB application-data systemd backup timer was observed.

#1428 Draft PR #1430 now stages a source-only bounded one-time PostgreSQL backup helper, isolated fixture tests, explicit workflow test routing and an operator runbook. This does **not** restore the Dashboard, verify a fresh-volume restore, establish off-device custody or schedule complete backups. The source-only PR does not install a timer or repair the site. NEXUS direct Commander execution returned `EXECUTION_HANDLER_FAILED` again; NEXUS provider task blocked `quota_fallback_exhausted`. No protected Docker or data-volume mutation performed. Source-only #1399 network recovery is still blocked on complete data safety, installed package/Compose identity and exact operator-approved site procedure.

### 2026-10-30 — operator partial PostgreSQL archive evidence, no DR restore

The owner transferred the exact SHA256-matching #1428 helper (`634758e1585d92efd7dce74433afec4796e81e4b5349fe213439c21c5a86a7bc`) to `nexolab-edge-01`; `--check` returned `PG_BACKUP_PREFLIGHT=PASS`, then the separate real invocation reported `PG_BACKUP_ARCHIVE=CREATED` and `PG_RESTORE_TOC=PASS`. New root-only archive `/var/backups/nexolab/pg-incident-20261030T090951Z.dump` is **1,181,154,608 bytes**, SHA256 `3726b69b6a10b3cebe56b1982459126c68e25daa86958cd410fdd3d894722f06` according to operator stdout. SSD now reports 28G available (88% used). The `PG_BACKUP_PERFORMED=NO` line belonged to check-only invocation, not the later archive creation.

Acceptance boundary: `PG_RESTORE_ACTUAL=NOT_PERFORMED`, no source-consistent encrypted off-device S3/MQTT/SQLite/local-auth backup, no independent isolated restoration, no Dashboard/API recovery, and no approved Docker/IPAM cutover. PR #1430 was kept Draft; source-only CI classifier path registration corrected after exact-head Quality policy failure, full latest-head CI pending. Full #1428 DR remains open and #1399 site repair stays protected.

## 2026-10-29 — #1409 Raspberry Pi route and Docker IPAM evidence

Operator-collected read-only data confirms physical LAN `172.18.48.0/21` and Docker edge bridge `172.18.0.0/16` overlap. Other Docker bridge networks occupy `172.17.0.0/16` and `172.19.0.0/16` through `172.25.0.0/16`. Tailscale interface `100.113.204.81/32` has seven observed host routes in table 52.

The physical /21 route is more specific than the Docker /16 route on the host, but the address overlap remains unsafe inside container namespaces. The overlap alone has not been proven to cause Docker sandbox loss. Candidate `172.26.0.0/24` is locally disjoint, not site-reserved or approved.

PR #1425 adds a read-only IPAM candidate guard and 18 isolated test cases to the offline runtime contract. Source-only CI and format fixes are under review. The installed immutable ffdefc images are pinned 6/6, but Dashboard, Telemetry API and object storage have detached Docker networking. MQTT lacks its central network. Fresh backup restoration, operator-approved site network change and real hardware validation remain unverified. No live container, network, database or device was changed.

## 2026-10-29 — #1409 read-only site route/IPAM inventory stage 1 (no cutover)

Current NEXOLAB on Raspberry Pi: accepted immutable ARM64 package ffdefc; marker/source/bundle root verified, all **six** Docker image IDs pinned in accepted manifest runtime digests; expected named volumes exist. Actual operator network inspection: physical `172.18.48.0/21` and edge bridge `172.18.0.0/16` conflict, Dashboard/Telemetry/VersityGW have no Docker attachment, MQTT only standalone, PostgreSQL central and Edge Agent edge+standalone. Root cause of post-reboot detached Docker sandboxes is not proven solely by CIDR collision. Production data restore/fresh backup after Oct14 not verified; no latest real hardware acceptance.

Issue #1423/PR #1424 (OCI runtime digest observer) merged exact-head GREEN at `b7fc68926045aebaa4502cf1e73e491c0d25d388`. Owner-supplied read-only native 6/6 pinned image check now confirms this correction. #1409 starts separately on branch `feature/1409-edge-ipam-readonly-inventory` with source-only route/IPAM read-only diagnostic, 16 isolated tests and operator gating. No candidate CIDR selected, no exact site route table inventory yet, no backup restoration evidence or approved site cutover. Remote Desktop Commander quota exhausted and NEXUS Commander execution handler failed; local Raspberry Pi command execution unavailable through current connector tools. This WP does **not** change Docker IPAM, systemd, storage, devices, network or any live NEXOLAB instance. Do not declare `ready` from `current.json` while actual LAN services are detached.

## 2026-10-29 — #1423 correct OCI image identity validation in the P0 boot observer (source-only)

The owner confirmed that protected `current.json` is `validated_package/ready/runtime_state_known=true` for installed ARM64 source `ffdefc4550d71e211724de1154ffe9057f905c9c`, both current and previous catalog directories exist, and the current manifest checksum, source and package-root assertions pass. On-site `docker volume ls` lists expected central/edge named volumes and live containers continue to report dashboard/API/VersityGW network loss; no data restore or live image identity has been proven. The owner's provisional comparison of six container `.Image` values to `manifest.images[].image_id` returned six `False` results, **not** reliable image drift evidence: the canonical offline image archive/recovery contract allows the immutable `identity.runtime_digests` set. Old #1399 observer compared only `image_id`, too, causing false blocking for legitimate OCI manifest/index digests. #1423 changes only that read-only source policy and adds regression tests; actual native Pi membership, backups/rollback, offline recovery and hardware acceptance remain UNVERIFIED and gated.

Independent #1421 prevention PR #1422 was merged after GitHub CI + Telemetry GREEN at `3de9451e920c9a4f653a2d0780ccf16a80f085e3`; this is not evidence that PackageKit protection is activated on the Pi. Live reboot recovery #1399, physical/Docker CIDR migration #1409 and storage #1400 remain P0; no Docker/host/network/Modbus/volume or site cutover was performed by this WP.

## 2026-10-29 — Recurrent P0 Docker network outage and #1421 PackageKit source guard

Actual Raspberry Pi boot 16:38:36 EET. Docker stale/missing sandbox logs started 16:39:07 **before** the 16:43:39 `packagekit role='update-packages'` transaction requested under `nexolab` UID 1000. That transaction upgraded Docker 29.7.1→29.9.2 and containerd 2.2.6→2.4.2 while services ran; transient shim bootstrap API incompatibility followed at 16:44:26. Caller/application behind PackageKit remains unknown. Daemons restarted by 16:45:51 with no later priority=error journal entries in the sampled interval; this does **not** restore Docker networking.

Confirmed on production: packaged Dashboard running/healthy internally but `Networks={}`, `Ports={}`, LAN localhost /login HTTP000; Telemetry API and VersityGW `Networks={}`; MQTT lacks central network, Telemetry API restarting, Device Agent unhealthy, physical LAN `172.18.48.0/21` overlaps Docker edge bridge `172.18.0.0/16`. PostgreSQL reported healthy, but no end-to-end new sample persistence or hardware acceptance proved. Incident recovery remains blocked on exact accepted immutable package/volume/backup/rollback proof and an explicitly approved protected site procedure (#1399, #1409, #1400).

Source-only #1421 / Draft PR #1422 introduces stdlib read-only Docker/containerd PackageKit APT hold audit and 8 mocked passing tests, with an operator runbook. **No APT holds, Pi runtime repair, network changes, data/volume operations, service restarts or hardware writes were made.** Exact-head CI and native Pi source audit remain pending; do not claim production package-update policy enabled.

## 2026-10-16 — #1399 owner-gated boot network observer prototype (source-only)

Previously published #1406/PR #1407 merged into `main` at
`6bb87b26d8e5781893b786e4a4a28faece426650` after **all required
exact-head CI GREEN**; no Raspberry Pi software deployment was performed.
The Raspberry Pi still has the physical Ethernet `172.18.48.0/21` /
Docker bridge `172.18.0.0/16` overlap.

Issue #1399 work starts on separate `feature/1399-offline-boot-network-observer`
from the updated source main. Source-only read-only observer checks physical
LAN conflict first, then protected installed package authority/manifest
checksum, image digests, nonblocking update locks, Compose ownership, named
volumes, current network membership and published port metadata.
No automatic container action is available in this candidate.
The real Pi reports `status=blocked` due to the correctly detected
physical/Docker CIDR conflict; safe repair candidates only exist in fully
offline mocked fixtures where all trust gates pass.

Real site remains ffdefc accepted runtime with live Dashboard and
PostgreSQL/MQTT/API, Device Agent 3/3 buses and 0 degraded endpoints.
Privileged root authority checks, owner-controlled supervisor opt-in,
actual Docker restore after reboot, VersityGW existing asset acceptance,
and no-loss application-level ACK/replay (#1397) are **still pending**.
No production change, firmware/Modbus write, reboot or network change.

## 2026-10-16 — #1400: Private packaged object-storage drift detection

Owner-approved ffdefc incident recovery restored Dashboard (Chromium LAN 200)
and MQTT/API/PostgreSQL live samples. **Independent actual Pi inspection**
afterwards shows packaged `nexolab-central-minio-1` (VersityGW) running
with its original immutable image and named object-storage volume, but
`NetworkSettings.Networks={}` and `Ports={}`; Telemetry API cannot resolve
`minio` (socket DNS failure). Equipment image/object-storage usability is
therefore impaired; live data loss is not asserted.

This **source-only** #1400 WP adds a fail-closed read-only Docker
network/alias/host-port + API→storage health gate into the immutable offline
package and 10 isolated unittest cases. Native read-only probe correctly
returned `status=not_ready` on the actual site. No production object-storage
recreation is in scope or approved by the earlier three-service owner
authorization. Exact-head PR/CI and a separate protected site acceptance
remain pending; do not interpret normal MQTT/API health as storage health.

## 2026-10-16 — #1406: prevent silent Docker/LAN subnet collision (source-only)

Actual physical Raspberry Pi: `eth0=172.18.48.66/21`; Docker
`nexolab-edge_default=172.18.0.0/16`; Device Agent has corresponding
Docker eth0 route. This overlap is **proven**, but does not establish that
it caused October 16 stale Docker network sandbox after reboot.

Scoped WP #1406 supplies a pure-Python **read-only, fail-closed** host
LAN-vs-all-effective-Docker-bridge CIDR gate and isolated regressions. The
offline Raspberry Pi acceptance runner invokes it before accepting
otherwise healthy containers/RS485. Explicit disconnected loopback-only
fixture is handled separately, never used to excuse a connected site.
Actual Raspberry Pi read-only invocation correctly detects/blocks the
current conflict; no network, Docker, serial, DB or production package
change was made. Separately owner-approved, protected Docker subnet
migration/rollback and multi-reboot tests remain outstanding (#1399).
End-to-end durable MQTT replay #1397 and detached storage #1400 remain
independent runtime blockers. Active physical XJP60D channels were
independently verified recovered at 14:51 and Issue #1405 closed.

This source-only branch requires its own exact-head CI and PR acceptance;
it is NOT permission to restart production or to claim release ready.

## 2026-10-15 — #1390: Protected production ffdefc recovered; Energy page login accepted

**Actual installed production source:** `ffdefc4550d71e211724de1154ffe9057f905c9c` (not historical 29cff). Owner-approved, SHA256-pinned forward reconciliation `reconcile-51dc3ae6-8e34-453c-b6ff-7ecac98b924c-to-ffdefc4550d7` returned `succeeded`. The owner then ran a privileged read-only confirmation with **8/8 PASS**: Version Manager `health=ready`, `runtime_state_known=true`, correct source and last operation, separate recovery proof succeeded, _original failed update remains failed_, previous 29cff package marker exists, original 992,743,918-byte PostgreSQL dump exists. The previous 29cff deployment remains a historical accepted Energy product baseline, **not the deployed runtime**.

Independent Raspberry Pi verification: five Docker containers `healthy` and the sixth VersityGW running (no Docker HEALTHCHECK by design), PostgreSQL Alembic `20260908_0037 (head)`, API/database/MQTT `ready`; exact ffdefc LAN and protected HTTPS frontend runtime identity; HTTPS TLS valid, unauthenticated browser redirected to `/oauth2/start`, unauthorized API denied. Three real serial RS-485 buses present and Device Agent request counter advanced **45 in 8 seconds** without Modbus writes; PostgreSQL read-only telemetry had 219 latest channels / 33 equipment and a new sample ~13 seconds old at observation. Chromium 150/Playwright desktop/mobile login and unauthenticated Energy protection passed with no page errors. The Product Owner additionally confirmed the **Energy Monitoring page opens after authenticated login**.

**Still pending for #1381/#1384 closure:** owner confirmation that _real Energy CSV and XLSX downloads_ succeed on ffdefc, plus independent source-row/export reconciliation where feasible; authorized protected OAuth sign-in if relevant to end-to-end acceptance. Earlier CSV/XLSX acceptance on 29cff (#1376) does not prove new-ffdefc exports. No new Update/Rollback permission or green update-ready signal follows solely from recovery. #1388 was fixed in PR #1389, merged to main, exact-head CI GREEN; this #1390 changes repository state only and does not modify production.

## 2026-10-15 — #1388 VersityGW recovery preflight false failure, software fix in review

Production recovery **remains blocked**: original #1381 update failed, native Version Manager has `verification_failed / runtime_state_known=false` and still records previously accepted 29cff, although six observed running images match staged ffdefc. No authority reconciliation, production Update/Rollback, service restart, database change or Modbus/hardware write has been performed.

After checksum-pinned _read-only_ owner preflight #1386 printed six-image verification, it returned `READ_ONLY_CHECK_FAILED`. Actual cause verified via nonprivileged read-only Docker checks: five services have `State.Health.Status=healthy`, but the sixth container `nexolab-central-minio-1` is VersityGW, intentionally has no Docker HEALTHCHECK, and its `docker inspect --format {{.State.Health.Status}}` exits 1. VersityGW is running and its repository-configured, local-only GET `http://minio:9000/health` responds HTTP 200 from the telemetry container. The PostgreSQL Alembic revision is `20260908_0037 (head)`.

Issue #1388 isolated correction requires the five existing Docker health checks plus a strict VersityGW running/GET-health check. 13/13 focused local recovery tests and state validation pass in an isolated `fix/1388-recovery-versitygw-health` workspace; GitHub PR/exact-head CI and root-only read-only owner rerun remain mandatory. **Do not show 🟢 Оновлюйся.** Separate owner authorization is required for any `--execute` recovery, update or rollback.

## 2026-10-14 — Energy release #1376 deployed; identity repair #1377 merged but not deployed

**Actual protected production** is validated package `29cff166e5abfe4d5ef8f871a2a49a3114be40fa`, activated by the owner through the canonical Version Manager. Operation `af45b2f1-043e-47e6-8375-7a7982b06879` ended `succeeded / verified_ready`; PostgreSQL backup receipt `af45b2f1-043e-47e6-8375-7a7982b06879-postgresql.dump` is recorded and protected C296 is retained as the previous rollback package. Three physical RS-485 buses, 74 Modbus read requests, three healthy bus workers, and continued telemetry acquisition were verified after cutover. No Modbus/controller write occurred. Owner confirmed successful CSV **and** XLSX downloads in the Energy Monitoring UI. Independent source-row reconciliation of those two particular operator downloads was not performed.

**Software fix #1377** — malformed LAN Dashboard runtime identity JSON — merged via PR #1378 at `85931190702b747a458bf293d72e68d7fb067ecf`. The exact PR head `43d56ed9505295353f2275f4dd4233f5509c4152` passed CI (including three actual Node generator regressions and Merge Gate) and ARM64 Offline Bundle including disconnected boot/update/rollback. **This fix is not installed on the Pi**: active runtime remains `29cff166` and LAN `/api/runtime-identity` still reports unknown, though actual image/manifest provenance is verified. A new independently authorized, matching protected release is required to deploy it; no `🟢 Оновлюйся` for #1377.

Issues #1313 and #1323 remain **OPEN** on GitHub; historical blockers and follow-up scope have not been automatically closed by this release. Their earlier blanket statement that the Energy C296→29cff update never happened is superseded by the actual operation evidence above. Do not infer resolution of unrelated protected-site work. This state-only reconciliation performed no runtime/service/package/data mutation and retains all existing safety boundaries.

## Production Energy release and LAN identity fix — 2026-10-14

- **Live accepted NEXOLAB release:** Issue #1376 closed after the Product Owner confirmed both real-meter CSV and XLSX downloads. Raspberry Pi's privileged Version Manager operation `af45b2f1-043e-47e6-8375-7a7982b06879` ended `succeeded / verified_ready`; installed source `29cff166e5abfe4d5ef8f871a2a49a3114be40fa`, validated package, PostgreSQL revision `20260908_0037`, prior C296 package retained for rollback, and backup evidence `af45b2f1-043e-47e6-8375-7a7982b06879-postgresql.dump`. Raspberry Pi software and three actual RS-485 read-only bus workers were verified healthy, queue 0. Actual production rollback after this release was **not** performed; the isolated offline rollback test passed.
- **Source fix #1377 completed, not yet deployed:** PR #1378 squash-merged into `main` as `85931190702b747a458bf293d72e68d7fb067ecf`. Exact PR head `43d56ed9505295353f2275f4dd4233f5509c4152`; CI run `38564130524` GREEN (three real Node tests, full lint/typecheck/test/build, final NEXOLAB Merge Gate) and Offline Bundle `38564131187` GREEN (disconnected startup and data-preserving update/rollback). The isolated offline Dashboard Dockerfile now writes parseable runtime identity JSON using an actual LF.
- **Known deployed-code distinction:** The Pi remains intentionally on the previously accepted `29cff...` image. Its LAN `/api/runtime-identity` still reports `source_commit:null` due to malformed build metadata, while the installed image/Version Manager and protected HTTPS frontend identify the correct `29cff...` source. This does **not** undo the successful operator CSV/XLSX acceptance. The merged fix `859311...` needs a separately guarded matching offline package and owner-approved deployment before any live identity acceptance. **Do not show 🟢 Оновлюйся for this fix yet.**
- Other open/historical project blockers (including #1313/#1323) must be reconciled independently; the successful #1376 deployment does not silently close them. No Modbus write, hardware write, volume deletion, secret exposure, or further production cutover was performed during #1377 code work.

## Energy acceptance closeout — #1362, #1363, #1364 completed (2026-10-14)

Source of truth: **#1362/#1363/#1364 closed**, PRs **#1367/#1368/#1371 merged**.
Final Energy acceptance merge: `a79d9cb525ddb3d170f95088288b51983dbebcfb` with verified source `3d9b4551a26212f4141add04a6abbb7574feef07`;
the exact-head five required GitHub workflows including Merge Gate completed GREEN.
The scoped reviewer note is engineering evidence, not an independent APPROVED review.

Feature outcome: multi-parameter historical energy comparisons and CSV/XLSX export
accepted in main; native Raspberry Pi 5 isolated seven-day PostgreSQL benchmark
(147840 original events/44 channels, 4 CSV/XLSX exports, independent RAW/aggregate
reconciliation), HTTP API latency/zero-drop checks and 41 hosted dashboard
Playwright browser tests plus 6 refrigeration browser tests PASS. Final corrected
fixture passed 4/4 native exports and 451/451 synthetic ingested events.

Software verified; native Pi synthetic validation verified; real controller
hardware acceptance and **site deployment unverified**. The still-running
production C296 checkout, services, LAN/Google HTTPS runtime, PostgreSQL,
Modbus and protected data/volumes were NOT modified. Separate release/package
authority and actual update/rollback remain blocked under #1313/#1323. No
`🟢 Оновлюйся` or production activation is warranted by this software merge.

## Energy1364 — final fixture smoke PASS; latest-head CI pending

Pi5 isolated fixture now uses actual telemetry_latest sample_id; fresh PG
880 history events, latest 879, reconciliation gap1. Fresh bounded ARM64
smoke4/4 exports,451/451 ingested,0 rejected/OOM. Prior exact-head hosted
Chrome energy acceptance verified390/768/1440/1920 and41 dashboard tests;
6 refrigeration browser tests, Offline Bundle and Core workflows PASS.
Native API/persistence p95 and 7d 147840-sample independent CSV/XLSX
aggregate reconciliation previously PASS. Final corrected runner has not
yet passed its own new exact-head external CI. PR1371 open until GREEN
and review. Protected production C296 unchanged; final matching package/
backups/rollback/site cutover remain separately gated.

## Energy1364 — CI registration repaired locally; exact-head external matrix pending

New isolated benchmark script was previously unknown to fail-closed
change-impact classifier, making required external workflows unavailable
under their path filters. Exact-path verification_tooling rule and three
positive/negative regression tests now pass (68 total classifier tests).
Unknown scripts remain fail-closed; classifier changes themselves require
Authenticated Dashboard Acceptance, Offline Bundle and Refrigeration Browser
Acceptance on the next exact GitHub PR head. No workflow bypass. PR1371
remains open and unmerged pending source CI/review and mobile/browser proof.

## Energy1364 — native Pi HTTP and aggregate acceptance PASS; CI/review OPEN

Following seven-day Pi5 synthetic load (147840 original events, 4 formats),
a native isolated HTTP service accepted and persisted1653/1653 additional
events during authorized test-only export. API p95 before/during/after:
5.856/6.426/5.668ms; persistence p95:3.003/5.314/2.975ms;
maximum lag1196.786ms (<2000ms). RAW CSV/XLSX HTTP streaming passes.
Independent 10min source-derived comparisons verify257040 CSV and250992
XLSX count/statistic cells, five correctly invalidated cumulative-counter
resets per format. Collector read-only observations before/during/after:
123795→123967→124365 physical requests,95568→95701→96008 samples,
queue0 throughout; pre-existing Modbus timeouts also grew and their cause
is not established. Test network is internal with no published ports.
Full evidence: docs/audits/energy-history-export-acceptance-1364.md.

PR1371 needs updated exact-head workflow matrix, fresh review, final
mobile/browser verification and controlled offline release eligibility.
Production C296, hardware, persistent site data and update authorization
remain unchanged.

## Energy1364 — native Pi isolated export load PASS; remaining gates OPEN

Energy1363 merged through PR1368 after18 successful exact-head workflows and
0 unresolved review threads; main source7f7afc3b. On actual Pi5/aarch64 an
isolated dedicated PostgreSQL/SSD-backed synthetic test verified seven days,
5 meters/44 metrics/147840 original scalar records and four CSV/XLSX exports.
All source IDs and numeric values reconciled in RAW CSV and separately RAW XLSX.
Concurrent ingestion persisted2212/2212 submitted events, 0 rejected, no OOM
on final test; peak candidate cgroup485818368 B (limit536870912 B), worker
RSS100139008 B (limit268435456 B). Final safer runner also passed4/4
smoke exports with411/411 ingested events. Evidence:
docs/audits/energy-history-export-acceptance-1364.md.

Native API/persistence latency p95 and maximum lag, full before/during/after
collector evidence, independent aggregated counter reconciliation, browser
accessibility and full offline/release gates remain OPEN. No actual hardware
acceptance or source-matching immutable update package verified. C296 remains
deployed; automatic activationOFF and #1313/#1323 backup/rollback gates stay
unchanged. No green operator update signal.

## Energy1363 — final repaired export candidate on accepted security source

Security prerequisite1369 is completed through PR1370/main0dc472cd. Final
101da8c passed all triggered checks (38 successful,3 intentional skips),
MergeGate115581385545 and fresh clean review. Its unchanged gateway version
passed actual Pi5/aarch64 SDK/source/module verification, native binary/version
and cross-target compile under768MiB/1 CPU; execution ended22:47:32Z, exit0.
The own builder was stopped; no production image activation occurred.

1363 is active again on that main source. The coherent candidate includes
terminal-manifest reclamation, protected active/prepared artifacts, generated
fixture-node cleanup under isolated Compose guard, and scalar-only historical
projection excluding large delivery JSON. Its final local backend suite has
25 passing export checks plus1 real-PostgreSQL case skipped locally; typecheck
and state integrity pass. Frontend171 module/1218 full checks remain anchored
to unchanged frontend code. Fresh exact-head PostgreSQL/MQTT/browser/Core/
offline/source review is required before merge.1364 remains source-dependent.

Approved allowlisted file operations recovered an isolated Pi folder while
preserving all pre-existing checkout edits. Actual Energy export load/lag/RSS
acceptance is still unverified. C296, automatic activationOFF, data/volumes,
matching package1313/1323 and backup/rollback/update gates remain unchanged.

## Security1369 — fixed image verified; architecture amendment awaiting final review

Source5ec0de / Supply Chain run38478330972 is GREEN. The rebuilt same-version
Object Storage image has0 HIGH/CRITICAL; all five manifest/source/SBOM/report
digests were independently checked. The same48 telemetry HIGH decisions remain
exactly bounded through2026-10-20. Initial source entry-point error was corrected
to the upstream release ./cmd/versitygw. Review also requested an ADR0011
amendment recording same-release source/SDK/module supply and immutable rollback;
it becomes effective only after reviewed GREEN merge. Final source CI/review
remain required. Graph1362 is completed; export1363 repair is dependency blocked.

Direct home-shell writing was read-only. Approved allowlisted project-file
operations recovered a new isolated folder and exact Dockerfile. Native Pi5
ARM64 compilation is now running in its own builder capped at768MiB/1 CPU;
export performance1364 is still unverified and depends on accepted source.
Existing user edits, C296 containers, data/volumes and update gates are preserved.

## Current checkpoint — security prerequisite1369 blocks Energy merge

Graph1362 is accepted and merged through1367. Export1363 first exact head
cd62d2f passed real PostgreSQL backend828 plus2 outage cases and the new
PostgreSQL/MQTT CSV/XLSX/mobile scenario. Its complete browser suite passed40/41:
the generated third-node fixture leaked into an existing Nodes read budget.
Local f087d70c repairs scoped fixture cleanup and review P2 manifest exhaustion;
24 backend export regressions and typecheck pass. It awaits publication/rebase.

The shared Container Supply Chain gate failed closed on48 expired telemetry
HIGH decisions and4 fresh object-storage Go/x-net HIGH findings with fixes.
Critical WP1369 preserves the same48 justified telemetry tuples through2026-10-20
and rebuilds immutable VersityGW1.8.0 with checksum-verified Go1.27.2/x-net0.60.0.
No new object exception or severity bypass is allowed. Local policy/contract
checks61 pass; actual fixed-image build/scan and source review remain pending.

Actual Pi preflight observed Pi5/aarch64/4045MiB RAM and healthy C296 services.
Creating an isolated home workspace was denied read-only before any file or
Docker mutation; actual export resource acceptance1364 remains unverified.
Existing dirty Commander checkout and user edits are preserved. Automatic
activationOFF, matching package1313/1323 and data/backup/rollback gates remain.

## Energy1363 — export candidate verified locally; real PostgreSQL CI pending

Owner-scoped local spawned jobs freeze original history with commit/time and ID
watermarks, bounded keyset reads and private SQLite staging. CSV and write-only
XLSX preserve raw collisions, invalid/missing states, UTC/Kyiv offsets and counter
anchor semantics. UI offers equipment/parameter/range/step/statistics/format,
preview counts/estimated size, background progress and streamed authorized download.
No polling/schema/dependency or production change was made.

171 module and1218 full frontend tests passed;22 export backend tests passed,
1 PostgreSQL case skipped locally. Broader backend run passed792, skipped28 and
deselected7;3 migration-schema checks failed against the unprepared in-memory
SQLite environment, not a migrated database. Required real PostgreSQL CI remains
pending. Lint/typecheck/build and local browser flow passed at390/768/1440/1920px,
Denver browser timezone,18 saved samples→7 raw/4 aggregate rows,1 socket,0 JS errors.
This synthetic SQLite fixture restores legacy telemetry UTC metadata to match
PostgreSQL JSON; it is not production/physical or real PostgreSQL acceptance.
The large fixture preserved100005 original events while normal ingestion advanced20.

1363 is in review;1364 depends on its required CI/review acceptance. Deployed C296,
automatic activationOFF and all matching-package/data/rollback/update gates remain.

## Energy1363 — historical export implementation active

Graph1362 is completed: final head66b9527 passed Core, persisted Authenticated
Dashboard and Merge Gate; addressed review is resolved. PR1367 merged as9ebcb89e.
The isolated1363 branch starts at that source. Its Issue now records the exact
owner-scoped API/process/SQLite freeze/bucket/format contract. No schema, polling
or existing exporter changes are planned. Fourteen initial source/aggregation/
writer cases are being validated; these are synthetic local software checks,
not PostgreSQL/Pi/production acceptance. Remaining1364 depends on completed1363.
Accepted/deployed C296 and all matching-package/update gates remain unchanged.

## Energy1362 — GREEN first candidate; review repair awaiting exact-head CI

PR1367 first head5315f8f passed Core and Authenticated Dashboard Acceptance,
including real seeded PostgreSQL/MQTT history and WebSocket invariants. Review
identified hidden-meter parameter loss when applying the dialog. The scoped
repair preserves both retained pairs and meter exclusion; explicitly adding a
new pair can enable that meter. Regression reproduced before the fix;7 workspace
tests and160 targeted tests passed after it. Fresh exact-head CI is required
before merging the repaired candidate. C296 and package gates remain unchanged.

## Energy1362 — local graph candidate verified; exact-head CI pending

The original NEXUS runner blocker remains scoped to that read-only/stale runner.
The primary environment has ordinary current Git access, supported Node24.19.0/
npm11.9.0, and a clean isolated feature worktree from b08c366c. npm ci passed
without a lock change. Existing Commander checkout/user edits were preserved;
its bounded read-only shell probe closed without host mutation.

1362 implements explicit supported meter/metric pairs, deterministic series,
separate native Y axes, shared cursor/zoom/reset and legend controls. Panels
use the canonical five-axis budget, reduced to three below768px. Metric caches
remain identity/range/cadence scoped; history reads share a snapshot with at most
two requests in flight. Quality gaps, aborts and partial errors remain explicit.
No WebSocket, polling, database, Device Agent or dependency contract was added.

Local candidate:148 baseline tests;159 targeted tests;1206 full frontend tests
in193 files plus lint-staged regressions; lint/typecheck/build, changed formatting
and diff check passed. Chromium131 production-build UI validation passed at
390/768/1440/1920px, one socket and zero JavaScript errors. This UI proof uses
mocked API/WebSocket fixtures; persisted API/hardware/production acceptance is
not claimed. Real seeded PostgreSQL/MQTT browser acceptance is required in CI.

1362 is in review;1363 and1364 remain queued. Exact-head routed CI and source
review are pending before merge. Accepted/deployed C296 and existing native/lock
proofs remain retained. This feature candidate is not an installable package;
latest-main matching local package readiness remains blocked under1313/1323.

## Energy monitoring expansion — WPs1362–1364

The product owner supplied the high-priority Energy specification on2026-10-13.
Repository inspection and three focused Issues now define:
1362 multi-parameter graphs;1363 full PostgreSQL CSV/XLSX export;
1364 functional/mobile and actual-Pi isolated performance acceptance.
They remain in PRODUCTION-READINESS-1 with one implementation at a time.
Canonical <=5-axis panels and existing backend openpyxl are reused.
Counter readings are not averaged; export preserves quality, retention,
source resolution and explicit Europe/Kyiv/UTC-offset/DST semantics.

Actual NEXUS read-only preflight completed at18:04:09.828Z, task
pi~5b661e02-03e3-4e2a-807a-8a18f20ed486. Its orchestration completion
does not mean feature verification passed. The runner is clean/detached at
bfa0c635 and lacks the connector-observed source; worktree/Git metadata are
not writable, github.com DNS failed, Node20.19.2/npm9.2.0 are unsupported,
and node_modules is absent. openpyxl is declared in backend requirements
but absent in the runner interpreter. No product code or runtime changed.

1362 is blocked on required execution access/tooling;1363 and1364 are queued
behind their dependencies. Resume1362 only after fresh-main source, writable
isolated Git/worktree, supported Node/npm and installed verification dependencies
are available. No independent Ready implementation can run through this runner.
State-only planning Issue1365 records this material queue/checkpoint change.

Accepted/deployed C296, native1353 and lock1354 evidence remain retained.
No package activation, production service restart, database/hardware write or
data/evidence deletion occurred. Software planning is not update readiness;
the matching latest-main validated local package remains missing under1313/1323.

## Operator update signal — required completion-report rule

The product owner requires the final line **🟢 Оновлюйся** when a selected update
is ready to install. Use it only after its matching local package and device
platform validation, required source-bound CI/review, data/backup protection,
available verified rollback and reviewed guarded installation gates are ready.
Include the selected version/package and installation context in the report.
A merged code/state PR or GREEN GitHub CI alone does not satisfy this rule.

If any readiness gate is missing, withhold the green instruction and state the
remaining blocker briefly. The signal does not enable automatic activation or
change the owner-local Root boundary. Current latest-main package readiness is
not_ready: the matching validated local package remains missing under1313/1323.
The accepted C296 runtime and native/lock evidence remain retained.

## #1353 — owner-authorized native update/rollback acceptance report

Publication authorized by the product owner on2026-10-13. This report records
historical device evidence; publication does not repeat the operations or claim
a fresh runtime inspection. Only the four canonical state files change.

| Native action                               | Operation                            | Result                     | Completed UTC       |
| ------------------------------------------- | ------------------------------------ | -------------------------- | ------------------- |
| LAN Chromium C296 → DF update               | a198c7f7-3dec-4236-b1a4-22d681ce8eb8 | succeeded / verified_ready | 2026-10-13 11:44:03 |
| Protected HTTPS Chromium DF → C296 rollback | 5e84ed4c-ac57-4efd-9dd0-8e8d0ab07a75 | succeeded / verified_ready | 2026-10-13 12:27:02 |

Both durable UI histories reference capacity preflight and PostgreSQL backups.
Acceptance relies on the successful canonical worker and its durable backup
references; ordinary Commander did not read the private Root dump bytes.

Independent read-only verification at12:31:33Z matched all3 healthy running
application images to the immutable C296 manifest and retained all6 persistent
volume identities. API, database and MQTT were ready, queue0, with3/3 healthy real
Modbus workers advancing12:31:06Z→12:31:33Z. The native worker exited0, retained
strict filesystem/home/no-new-privilege protections, no drop-ins and the exact4
approved writable paths. Detailed identities and timestamps are in
LAST_CHECKPOINT.native_roundtrip_1353 and the corresponding Sprint evidence.

Current C296 remains validated_package ready/known, schema20260908_0037;
DF is catalog-only after the intended rollback. Protected C296 interface build
HuFALgo65ij75S2pY6qCm agrees with authority. LAN build0B4pHaAjFeo31t2yUWXex still
reports source_commit:null: source identity is independently bound by the accepted
manifest and live images, not fabricated. Baseline frontend/image evidence now
reflects the accepted native rollback rather than the older source deployment.

Owner1351-v3 scoped lineage/current/target storage proof and reviewed tooling
installation passed at10:58:39Z. Report SHA256
c09b58125823f09521cdd7faca4824512b188e6bf675778d7626393a55b4d039.
Owner1349/1351 actions and native operations are consumed and must not be replayed.
Original failed reports remain evidence. No dump bytes, credentials, browser
session data or raw logs are published.

The original manual-check PermissionError was resolved under1354: real UID10001
16/16 without skips, same lock inode, actual Chromium manual check successful
at15:57:06Z. A GREEN remote revision was found; activation is correctly blocked
without a matching validated local package. Automatic activation remains OFF.
Broader latest-main activation under1313/1323 is not declared accepted.1356 stays
Backlog and no independent Ready Work Package exists.

Historical records below are preserved and superseded for continuation; pending
owner commands in them must not be replayed.

## #1354 — shared-lock repair and actual manual check accepted

The owner executed the reviewed, checksum-bound repair. All 16 real UID10001
rehearsal tests passed without skips, API lock access passed, and the existing
shared-lock inode was retained. Canonical current/history/policy evidence stayed
unchanged. The consumed owner action must not be replayed.

Actual Chromium administrator manual check completed without HTTP 500. It found
a newer GREEN main revision and explicitly blocked activation because no matching
validated local package exists. The current C296 package remains ready/known;
automatic activation remains OFF. No image rebuild, package activation, service
restart, database restore, volume deletion or controller write was needed.

Reviewed source 785bb1e passed all six workflows and Merge Gate115345644050.
Final Codex review accepted with no unresolved threads. Local helper/manager
checks passed98 with one unmapped-UID skip; that missing UID proof is now fulfilled
by the actual owner-host16/16 rehearsal. CI policy/offline checks passed113 plus
87 subtests; frontend lint/typecheck/build and1195 tests passed. Existing local
UID/proc/JWT collection limits remain recorded and are not represented as passes.
The first dashboard retry failure is retained under Backlog1356; full repeat39/39.
Future bootstrap prepares the shared lock safely and includes the helper offline.

Source PR1355 is merged and issue1354 closed. Material operational acceptance
checkpoint1357 changes only canonical state and requires its state-integrity gate.
Detailed native update/rollback evidence is recorded under owner-authorized1353
above. Historical pending native commands below are superseded
and must not be replayed. Broader page1313 is not declared Done by this repair.
No independent Ready Work Package exists.

## #1351 — native worker Git lineage correction in review

Current C296 remains validated_package ready/known. The #1349 owner installed
its reviewed filesystem correction at2026-10-13T05:56:53Z; the matching real
namespace write/denial proof passed, frontend inode/bytes were preserved and
three healthy acquisition workers advanced. Public report SHA256
78c0b7f5961d8df036dd86847a3fe3be4e5c73c4b9a89ee96268abc95e71c8a4.

The first real LAN Chromium update request48ecfe60-1b73-43da-a368-052e9029ee64
started at06:13:44Z and failed before backup/installation. Capacity passed;
the subsequent retained migration validator rejected Git lineage. Normal-user
Git proves approved4c4e9327 is an ancestor of DF, and migration authority remains
verified/cutover-verified with unchanged SHA2565dee8e3f41c135a1c5694405fd79b6853e80028f5b72f926f92bb09d5a9be23f.
The site repository is owned by UID1000; the native worker is Root without sudo
context. Local real-Git ownership simulation reproduces rejection128 and the
scoped exception restores valid ancestry0 while reversed lineage still rejects1.
Actual Root-context ownership diagnosis will be required by the guarded action.

The #1351 candidate forces process-local safe.directory reset plus the exact
root-configured site repository through ExecStart, clears inherited Git parameters
and SUDO_UID, and the manager binds the child exception after resolving symlinked site paths.
All strict filesystem/startup boundaries remain. It changes
no package, migration proof or data. 116 focused tests passed,1 independent-UID
skip,9 subtests. Exact-head CI/review, actual service-namespace lineage/current
and target storage proof, then owner-local manager/unit installation remain pending.

The user chose Chromium. Cloud Chromium receives502 while Raspberry reaches
the existing Google sign-in flow; Opera reconnection is no longer required.
Successful native LAN update and HTTPS rollback remain unverified. The failed
request is retained; no automatic retry, cleanup, restore or controller write.

Historical #1343 preparation and owner evidence follow; these records do not
change the current packaged authority or the #1349 next action above.

<!-- OFFLINE_PACKAGE_STORAGE_1343_BEGIN -->

## #1343: approved offline package repair in progress — 2026-10-11

The consumed #1341-v2 owner attempt passed actual hardware/source/migration guards,
then stopped before backup or active handoff: package storage differs from the
retained accepted image. Owner report SHA256
e89c0b393318e17705619347c491ef83a6a86ca84c255c92ce05f8223daee32e.
C296 remains controlled source authority, schema 20260908_0037, ready/known.

Owner approval at 19:58:12Z covers two new artifacts using existing application
bytes and exact accepted storage; no third manual build/dispatch. Original current
and target packages, all reports, migration authority and volumes remain immutable.
Accepted storage native OCI index 992e9d9b..., config d1393dff..., platform manifest
fd34f934..., compressed blob 741dae85..., DiffID 36cb1d11... . The new verifier proves
these distinct identity types and root filesystem bytes; it does not equate tags.

The installer swallowed child verification failure through eval command substitution.
A checked assignment now stops on failure. Source/update/rollback workers run a
read-only storage gate before protected preparation. Reissue tooling copies only
selected existing image graphs, replaces storage, binds new tooling/provenance,
regenerates manifests/checksums and never imports or activates images itself.
Targeted software: 125 passed, one independent-UID skip, 16 subtests passed.
Native accepted-storage export and offline Trivy ARM64 SBOM generation completed
with no network; evidence under arm64-rebuild-20261011/reissue-1343-20261011.
Archive SHA256 8235db2c53c613ea081bb2a471af7e19592a8f5a99817815c23374e82eb9f1d3.

Both final artifacts bind reviewed tooling 20cd3f1d644244ff0f1b7c6766b85350b6541747.
All six exact-head CI workflows passed, including disconnected install/update/rollback;
review completed without unresolved findings. Final current manifest SHA256
5fcc60ce148d1d3984290afbbfa626e8d36e2fdc8e865f78c8003d667672bfed;
final target c862e0d06e8f4a594b46b70761d29144b4bfc3fa6352fc1749db20d0ba063f3b.
The final current full native installer preflight PASSED at 22:05:33Z, with 3/3
healthy acquisition workers advancing, retained storage/volumes and unchanged
active LAN/protected frontend identities. Final target full preflight PASSED at 22:16:23Z with retained storage/volumes,
unchanged active LAN/protected identities and 3/3 healthy advancing workers.
GOMAXPROCS=1 keeps Docker CLI checks inside unchanged Commander limits.
The storage gate resolves actual Compose volume names, validates retained
migration proof and preserves fresh VersityGW installation without migration.
Dashboard development evidence counts OPEN transports and tests true concurrent
consumers; it does not change the product images.

Actual native reports bind acceptance SHA256
e2a7a5669351b0479ef81d1c6f59bccabc9274116f0481def59fdfd02c113796.
The original owner command stopped at preserved_failure_and_acceptance on
2026-10-12T10:05:38Z; no owner mutation marker exists. Its report SHA256
45bd5b3a23177fea2b1c1fb65a59f191bc7e3bda715e97403ff893fe4f5bfd2d
confirms unchanged C296 controlled source authority, ready/known. The wrapper
compared second-precision UTC-Z transition times as strings against a fractional
UTC-offset receipt: a same-second end incorrectly sorts after the receipt.
The exact format regression failed before correction. v2 normalizes aware UTC
instants, derives its lower bound from actual accepted acquisition observation
at worker-second precision, rejects ambiguous/malformed/latest unrelated evidence,
and saves the selected transition timing on failure. The original command/report
remain unchanged. v2 additionally binds that failed preflight by digest.
The v2 owner run passed actual failure timing, live hardware/advancing acquisition
and retained-authority guards, then stopped at verify_retained_storage_current on
2026-10-12T10:36:58Z before mutation. Report SHA256
ce250d80957f2ded8674780840971f2804c180e01e625279ba9dfadffbcb016a.
Its private verifier directory copied the protected package helper without its
nexolab-protected-frontend.py sibling, so protected metadata verification failed
on import. The same missing-file regression failed locally before correction.
v3 copies/hash-binds the complete six-file audit dependency set. Actual current
and target storage preflights through this private layout passed on Pi at
10:45:56Z/10:49:54Z. Integrated receipt SHA256
0bb7c1802e2cc812eec93476cf411fcf5a69b19b878f2ae505accede8deb3a7c.
34 owner regressions pass, including changed dependency, unaccepted/failed audit
proof and direct redacted child-error propagation. The new local owner action
binds/preserves both failed reports and verifies the actual old private missing-
file log before proceeding. No product/host-tool/artifact changes or new build.
Current owner command: reissue-1343-20261011/activate-reissued-current-1343-v3.py,
SHA256 462c23913d9994d940ee3d41d505e058bdaf96687c717cb4eff2abf419614f08.
The consumed v3 owner action installed the four reviewed host tools and staged
both distinct packages, then failed during actual current-package activation with
installer exit 7. Owner report SHA256
087d9e8a1e8d8a3ec46725aae5b411aa311e101b0bcdf6f306518a23c7c73c71,
captured 2026-10-12T12:00:33Z. Failed operation ID
source-to-packaged-20261012T113709Z-47df379f6e8d is now the source current state's
last_operation_id; it must not be treated as a pre-handoff failure or reset.
At 12:09:46Z normal-user checks confirm API/database/MQTT ready, queue 0,
Agent ok, source LAN build Ar6aVrTWJICF6TKFaWxHw and protected build
mcG0fHLcpCeVbTX--85gF active on C296. Real Modbus and advancing 3/3 healthy
workers passed at 12:14:15Z. Containers were recreated; do not claim the runtime
was untouched. Current remains controlled source authority, ready/known; package
authority and native LAN/HTTPS update/rollback remain unverified.
The immutable installer derives/exports Dashboard bind from the manifest's LAN
host when the central env has no explicit bind. Actual central env omits that
key; the smoke script ignores the export and defaults to loopback. This confirmed
code/config inconsistency is a suspected actual exit-7 cause; the root-only curl
error destination and transaction recovery/backup evidence still need inspection.
Next: owner-local read-handoff-exit7-1343.py (read-only, six tests), SHA256
d0ff98b642a8f4a00f3a868482c6967801405e13d3a2be29487a5c7b5e18cf8d.
It publishes only connection and recovery metadata to
handoff-exit7-1343-diagnostic.json. No new activation/installer retry is prepared.
All consumed v1/v2/v3 scripts, attempts, backup and transition evidence remain
preserved. Parent #1323/#1313 native UI and worker filesystem boundary stay open.

Confirmed 2026-10-12T12:40Z: root diagnostic verifies curl7 at 127.0.0.1:3000
and successful source restore. Installer manifest LAN bind and immutable smoke
loopback default disagree when DASHBOARD_BIND_ADDRESS is absent. Actual four-
overlay Compose config and immutable smoke env reader agree at172.18.48.66:3000
with a private candidate appending only DASHBOARD_BIND_ADDRESS=172.18.48.66.
Production env remains unchanged. Proof SHA256
7c04f5d1032b089ad8ebafcebf88f2c39c2705e75b55753ad38da76c8b463166.
Guarded continuation continue-dashboard-bind-1343.py SHA256
ba2640433c300ddee68406a35708b7ff75536029a6f9c4cb47a99e33a6a35515
is staged; 14 endpoint/evidence/recovered-authority regressions and normal Pi
script/env/evidence checks pass. It preserves actual failed operation and original
mutation marker, verifies retained data/hardware/installed tooling/catalog, saves
private env bytes and applies the one-line site bind before canonical current
authority. No new tools/packages/builds/restage; target remains catalog-only.
Owner-local root preflight/activation is pending. Packaged authority and native
LAN/HTTPS update/rollback, including worker filesystem boundary, are unverified.

Canonical current handoff SUCCEEDED at 2026-10-12T13:05:59Z. Read-back owner
report confirms current C296 validated_package, health ready, runtime_state_known
true, last_operation_id null and transition_evidence_id
source-to-packaged-20261012T124434Z-7a49b938a49c (status succeeded). Canonical
returncode0, no canonical/child/connection errors. PostgreSQL backup recorded.
The approved explicit site Dashboard bind is applied; old reports/marker and
failed transition remain preserved. Target remains catalog-only. Do not replay
consumed owner handoff. Native LAN/HTTPS UI update/rollback and the separately
recorded worker filesystem sandbox acceptance remain unverified.
<!-- OFFLINE_PACKAGE_STORAGE_1343_END -->

<!-- OFFLINE_SITE_CONTEXT_1341_BEGIN -->

## #1341: privileged installer site repository corrected; native continuation pending — 2026-10-11

Owner read-only diagnostic at 18:43:43Z confirms installer exit 80 from the storage
migration gate. sudo HOME is /root with NEXOLAB_REPO unset; it selects
/root/nexolab-platform/runtime/object-storage-migration/authority.json. Retained
site authority under /home/nexolab/nexolab-platform is verified/cutover-complete,
unchanged, and root Git ancestry to C296 passes. Do not repeat migration.

Failed transition source-to-packaged-20261011T181438Z-f576c63e9c56 is preserved:
no backup, Dashboard handoff or runtime verification. Protected current is still
source C296, controlled_source_deployment, ready/known, schema 20260908_0037, with
no last operation/transition ID. Protected traversal is now 0711 after accepted
#1339/PR #1340; the consumed #1339 continuation must not be rerun.

Focused #1341 maps the explicit --source-repo or installed
NEXOLAB_REPOSITORY_PATH to NEXOLAB_REPO for source conversion and queued
update/rollback. It preserves inherited images/auth paths and all migration
gates. Regression reproduced real child exit 80 in all three paths before fix.
122 tests + 25 subtests pass; one independent UID proof remains skipped.
Exact-head CI/review and one owner-local canonical continuation are next.

Native UI update/rollback remains open in #1323/#1313. Actual worker service has
ProtectSystem=strict, ProtectHome=read-only and writable paths only for version
root/backups; protected release/unit and startup-evidence write boundaries must
be verified separately before native UI acceptance. No broader sandbox change
is included here. Both ARM64 packages stay immutable; no third build, target
activation, database restore or controller write. Prior entries are historical.

<!-- OFFLINE_SITE_CONTEXT_1341_END -->

# NEXOLAB Current State

<!-- PROTECTED_TRAVERSAL_1339_BEGIN -->

## #1339: private umask blocks protected package candidate; traversal fix prepared — 2026-10-11

The owner continuation for accepted #1337 passed all hardware/source guards and
installed the reviewed RS-485 worker. Its canonical transaction then stopped in
protected_frontend.prepare. The journal for
nexolab-protected-package-source-to-packaged-20261011T172831Z-40b4acd03724.service
proves status 200/CHDIR, Permission denied. Normal Commander namei identifies the
shared /opt/nexolab-external/releases ancestor as mode 0700. The owner wrapper
uses umask 077; mkdir(mode=0755) was masked to 0700, and only children were chowned
to the frontend user. Preserve this attempt and the original hardware failure.

Focused #1339 grants only traversal on the dedicated runtime ancestor through a
no-follow directory descriptor, rejects foreign ownership/shared write/symlinks,
and tests candidate access as the actual service UID/GID before systemd launch.
Private audit/credentials and service caps remain unchanged. The pre-fix
regression failed with CHDIR; 114 tests + 25 subtests pass after correction.
The separate cross-user filesystem proof is skipped because this execution
namespace maps only UID 0; no successful native candidate proof is claimed.

Read-only checks at 2026-10-11T17:34:51.565255+00:00 confirm unchanged C296
LAN build Ar6aVrTWJICF6TKFaWxHw and protected build mcG0fHLcpCeVbTX--85gF;
LAN/protected/NGINX active; API/database/MQTT ready; real Modbus, queue 0,
healthy 3/3 workers, samples 113500. Protected current.json and the new failed
transition are root-only and remain unverified in this remote channel.

RS-485 #1337/PR #1338 merged as 4d206988c6da195a5ac9abaa42994f584c3e4d10,
with accepted head 11ca473cedcb7af1c558a22506f9c1cf34e69570 and GREEN CI/review.
The consumed continue-current-authority-1337.py must not be rerun.
Next: exact-head CI/review for the protected directory fix, then prepare one
owner-local continuation that inspects the failed transition and proves no prior
cutover before repair/canonical current authority. Both authorized ARM64 bundles
remain immutable; no third build/manifest change/DB restore/controller write.
Native package authority and actual LAN/HTTPS update/rollback remain open in
#1323/#1313. Prior pending/unexecuted/hardware-failure entries below are historical.
<!-- PROTECTED_TRAVERSAL_1339_END -->

<!-- RS485_AUTHORITY_1337_BEGIN -->

## #1337: logical-bus hardware verification corrected; native cutover pending — 2026-10-11

Owner diagnostic confirms the failed current-package attempt stopped at the real
hardware preflight before transition creation. Protected current remains source
C296, controlled_source_deployment, schema 20260908_0037, ready/known, with no
last operation or transition ID. Host tooling installation and both package
staging steps succeeded; preserve the original failed marker/logs. Do not rerun
the consumed activate-verified-current-package.py.

Root cause: request_series.bus contains logical rs485-main/embraco/sdm120 names;
stable paths are in rs485_buses.serial_device. The worker incorrectly required
the metric name itself to be a physical path. The original regression reproduced
the exact stopped error. The correction resolves unique stable bus bindings and
requires positive successful requests on the expected adapter, preserving legacy
physical-path evidence and binding comparisons across transition/update/rollback.
The persisted binding list includes zero-target/spare buses without request rows.

Local verification: 112 tests and 25 subtests passed across worker/runtime,
protected frontend/package, bounded PostgreSQL backup and startup gate tests.
Read-only candidate code on real Pi health passed at 2026-10-11T17:14:04.826985+00:00:
all 3 stable bus bindings; 101603 successful requests on expected main adapter.
Worker source SHA256 aced479ce535a92013a737ecae6b72ab679a65f43359bbf106dbb79382c513b5.
Evidence: guarded-update-1313-df5485f6/arm64-rebuild-20261011/
owner-current-handoff-diagnostic.json, rs485-contract-evidence-20261011.json and
rs485-fixed-candidate-readonly-v2.json. No repaired worker installation/site retry
occurred. Exact-head CI/review and owner-local canonical continuation remain next.

Both authorized replacement packages remain verified/immutable (current C296
run 38141270407; target df5485f6 run 38144308536). No rebuild/third dispatch,
manifest rewrite, DB/SQLite restore or controller write. Native package authority,
actual LAN/HTTPS update/rollback and Google journeys remain open in #1313/#1323.
Historical pre-cutover/current-head entries below are superseded by this evidence.
<!-- RS485_AUTHORITY_1337_END -->

## Issue #1335 — valid LAN artifact contract rejected after handoff

Owner execution of accepted #1333 / PR #1334 control 8aa7a61a stopped at the
full runtime gate after both source/build probes passed. Audit
runtime/frontend-completions/20261010T214443Z-0vvgd4n8/report.json records the
Dashboard contract mismatch. The native builder emits external_https_stage=false;
the expected LAN dictionary omitted this sixth field. A regression using the
actual builder recipe and collector parser reproduced the same exception.

Read-only host verification confirms both original frontend identities and the
gateway restored and active at 21:52 UTC. Anonymous REST/device/image are denied
with 401; login redirects with 302. Acquisition advances 10384 -> 10449 with
healthy 3/3 workers, MQTT and empty queue. At 21:56:08 UTC the same central/agent
containers and images remain healthy, SQLite quick_check is ok, high-water is
10959170, and all 96 original volume identities match. No data-content checksum
or whole-site source acceptance is claimed.

Focused #1335 validates the complete six-field LAN profile before any frontend
handoff and again before genuine reconciliation. Wrong/missing/unknown stage or
any other contract field still rejects. The already used single-use marker,
failed audit and activation identity remain intact. One explicit
--continue-contract-failure action is bound to the exact observed predecessor
report digest, marker, prior activation/identity and exact restored frontend
units; it writes a separate single-use continuation marker. Both audit lineages
are validated by publication and source adoption. No automatic retry, full
installer, backend restart/build, acquisition stop, database restore, package
authority edit, evidence deletion or controller write.

Targeted contract/completion/adoption/CI routing tests: 144 passed + 79 subtests.
Additional source-selection/adopter checks: 51 passed + 5 subtests. Required
exact-head CI/review are pending. Owner-local continuation has not run. #1313/#1323 remain open, #1318
stays draft, and all historic accepted/deployed baselines remain unchanged.
The former #1333 source is accepted; its old owner command must not rerun.
Earlier pending commands and observations below are historical where superseded.

## Issue #1333 — complete only the latest attempt's frontend pair

Gateway lifecycle fix #1331 / PR #1332 is accepted after six GREEN workflows and
clean review. The owner restored NGINX. Read-only checks at 20:27 UTC verified
anonymous REST/WebSocket/Device Agent/image denial and login redirect, including
public HTTPS. Acquisition advanced 2965 -> 2992 with healthy 3/3 workers, MQTT and
queue 0. All 96 original volume identities match; data-content checksums are not
claimed.

The owner supplied private latest-attempt metadata for 20261010T194054Z: SQLite
snapshot f64b524d..., 290816 bytes, registry 22, queue 0, high-water 10948434 and
both integrity checks ok. Fresh read-only SQL at 20:33:33 UTC verified live
quick_check ok, queue 0, registry 22 and high-water 10951927. Exact new central and
agent containers are healthy; schema is 20260908_0037. Old frontend pair remains
active; whole-site source/package authority is not complete.

Focused #1333 verifies that latest private lineage, existing paired native
artifacts/candidates and actual preserved backend/data before switching only
LAN/HTTPS frontends. It preserves the canonical lock, source owner, all
containers/mounts/volumes/configuration and newer acquisition. Gateway readiness
and denial are rechecked; failed handoff restores both old identities and gateway.
Only the existing genuine forward-recovery gate may record completed source
reconciliation after the real target pair and all data checks pass. No full
installer, backend build/deployment, agent quiesce, old data restore, package
authority edit or controller write. One durable marker prevents automatic retry.

Targeted checks: 169 passed. Review P1 reproduced the real acquisition-gate
KeyError and was fixed with the pinned current 3-worker baseline. Review P2 is
fixed by validated forward-recovery v2 canonical safety paired_frontends_only,
bound to the real completion marker and protected artifact/unit hashes. Real
publication, source-adopter loading, tamper rejection and legacy v1 compatibility
regressions pass; standalone unittest needs no third-party package. The later
P2 activation-time finding is fixed: an immutable owner-readable production
identity records real UTC handoff time before LAN starts and live identity must
report it; candidate identity remains separate with null time. Both regressions
pass. Follow-up P2 findings are fixed: v2 binds the immutable activation
record and production identity digest, source adoption uses actual frontend
handoff time with backend time preserved separately, and --check-only
revalidates v1/v2 authority without writes. Real CLI/adopter/tamper regressions
pass. Both retained
candidate runtime inventories matched on the Pi at 20:55/20:56 UTC. Fresh source
exact-head CI/review and owner-local execution are pending. #1313/#1323 stay open; operator #1318 stays draft. Original Oct 9
capture/full 1327 launcher must not rerun. The gateway fix is not yet installed
in the Pi's control checkout; the reviewed completion requires exact fresh main.
All historical accepted/deployed baselines remain unchanged. Next: GREEN source
checks/review, then stage one concrete owner-local frontend completion command.
Earlier pending commands and observations below are historical where superseded.

## Issue #1331 — gateway dependency stopped HTTPS during frontend handoff

The owner continuation with accepted control 53e4812a passed the original partial
baseline, startup and both frontend candidates. Attempt
`runtime/deployments/20261010T194054Z` refreshed backups and mutated central/agent
services, then stopped at gateway verification. The installed NGINX unit requires
the protected frontend. Stopping that frontend stopped NGINX successfully at
19:54:27 UTC; starting only the frontend did not restore its dependent gateway.
Rollback restored both old frontend identities but omitted the gateway. This is
a reproduced source/package lifecycle defect, not another baseline rejection.

Read-only actual-host checks: central HTTP 200 ready, agent healthy with MQTT,
queue 0 and samples 506 -> 565 over 35 seconds; both old frontends active under
nexolab. All 96 original volume identities (Name, Driver, Mountpoint, CreatedAt)
match, with no missing volume. Existing HTTPS 443/Funnel remains configured;
no public route, OAuth policy or secret was changed. Whole-site accepted/deployed
baselines remain historical D00; no genuine full source/package authority exists.

Focused #1331 restores only the previously active existing gateway after exact
frontend readiness in source and package activation/rollback, rechecks denial,
and blocks inactive gateways before mutation. Reviewed control helper is staged
and hash-checked across historical checkout. Startup transport retries have a
fixed 15-second budget; unsafe HTTP access rejects immediately. Regression tests
first reproduced source activation failure, false rollback success and package
connection refusal. Targeted checks: 104 run, 103 passed, one existing integration
skip; Bash/Python syntax and diff passed. Required exact-head CI/review pending.

No installer retry, DB/SQLite restore, data/evidence/volume deletion, native
workflow dispatch or controller write was performed by the agent. The original
Oct 9 capture and 1327 full launcher are now obsolete live-baseline inputs and
MUST NOT rerun. Owner-local privilege can first restore only the existing gateway;
then verify denial. Any forward completion needs fresh evidence of the latest
attempt and current components/data. #1313/#1323 remain open; #1318 stays draft.
Earlier pending-handoff records below are historical and superseded.

## Issue #1329 — Docker mount presentation order caused false baseline drift

The owner continuation at 19:16 UTC stopped before initial baseline acceptance
(report `partial-continuation-1327-a46y82qc/report.json`); its blanket exception
handler lost the concrete past exception. The same accepted validator later
passed owner-local read-only sudo. At 19:26 UTC, 20 reads each of central/edge
MQTT independently reproduced reversed mount order in 3/20 reads per service;
all other container fields and complete mount identities/access stayed unchanged.
Do not retrospectively assert the exact lost installer exception.

The candidate compares complete mount bindings independent of presentation order
without changing captured inputs or collapsing duplicates. Name, destination,
read/write, missing/extra/duplicate bindings and all other live/data guards stay
closed. Both initial and staged gate failures now print only accepted literal
reasons/type/location, excluding raw exceptions, env, Docker and HTTP bodies.
A read-only actual-Pi comparison at 19:30 UTC made 40 checks: the old comparison
rejected 9 solely for order; the candidate rejected zero. Scope is container
comparison only, not full privileged preflight or source/package authority.

Targeted checks: 111 run, 110 passed, one existing root namespace integration
skip; Bash/Python syntax passed. Required exact-head CI/review is pending. Active
software dependency is #1329; #1313/#1323 remain open/blocked. Source #1327/#1328
is accepted at control 2bda5e6286a4076ae5cf47d2471089d6b3f6b13e. Existing staged
full launcher SHA256 55f9bd3d223e6e3a90b8892832208c2cbba47f29212bb9d293c84aa176506378
is unchanged. No installer retry, activation, native package dispatch, restore,
volume/evidence deletion or controller write occurred. All whole-site baselines
remain unchanged. Next: accept the fix after GREEN checks, then one owner-local
continuation with the exact new accepted control SHA and existing launcher.

Earlier entries below are historical where superseded by this observation.

Updated: 2026-10-10

## Issue #1327 — preserve frontend owner during privileged continuation

The #1325 cadence fix is accepted on main 3320d42b1edc3b5a80a3c49a0b8b4e73f1bf056e.
Actual read-only observation at 2026-10-10T18:11:01Z confirmed both frontend
services use nexolab:nexolab. Direct root deployment would replace the LAN
account with root and leave private candidate files unreadable by nexolab.

This source candidate adds an explicit privileged partial handoff, owner Git,
checked ownership of only new release trees, and candidates running under the
preserved frontend account. The bound single-use owner-local launcher retains the
canonical existing lock and immutable reports/artifacts; only genuine deployer
final state can establish source success. Regression checks cover service
identity, scoped ownership, owner Git, existing lock and final-state publication.
Real non-root chown/read integration is unavailable in this scratch UID namespace;
actual site continuation is not claimed. Exact-head CI/review is pending.

No site activation, restore, package dispatch, gateway change or controller write
was performed. #1313/#1323 stay open; operator #1318 stays draft/unmerged. All
whole-site baselines below remain unchanged. Next: source review/CI, then stage
one exact merged owner-local launcher; offline packages and actual LAN/HTTPS
install/update/rollback remain required.

## Issue #1325 — healthy persisted cadence caused false partial-preflight rejection

Source #1323 / PR #1324 is accepted on reviewed main
1556d8f135bcaaa192fe2d338bc07b269e702f5e. Actual V2 diagnostic
`partial-diagnostic-1323-8bva9_45/report.json` finished at 17:40:46 UTC:
container/image/mount, all-volume, both frontend and central-readiness checks
passed; only the 15-second acquisition observation rejected continuation.
Read-only Commander observation at 17:45:13–17:46:13 UTC confirmed samples
128297 → 128358 → 128385 → 128385, healthy 3/3 workers, MQTT connected, queue 0
and 61 persisted targets at 30/60-second intervals. Healthy acquisition can have
a gap longer than that fixed deadline. No runtime/data/authority mutation.

Focused dependency #1325 derives a bounded window from persisted cadence,
requires actual counter advancement and retains the existing operational guards.
Legacy health without cadence metadata retains 15 seconds. Invalid metadata,
counter reset and flat acquisition fail closed; observation is capped at 120
seconds. A regression reproduced the old rejection before the fix. The exact
candidate acquisition functions passed a read-only actual-agent observation at
17:52:39–17:52:47 UTC: samples 128974 → 128983, healthy 3/3, MQTT true, queue 0.
This proves only the acquisition guard, not canonical privileged preflight or
site activation. Module SHA256
cc5e5824428c0889f02710799b3410267f97608e49f45efd9de0e6d9d98fdaf3.

The final per-poll guard also passed read-only at 18:01:18–18:01:19 UTC:
samples 129726 → 129733, healthy 3/3, MQTT true, queue 0. Final module SHA256
f8c25b651a1faf01e5ed07fb7bd4b2a5063c6b9d8acf35ce6236a739074229ab.

Recovery/adoption/source-selection tests (82) passed, including four late cadence
corruption cases that failed before per-poll validation. Sprint registration now
selects #1325 for review, with #1323 blocked on it and recorded as the next work.
Source CI
and review remain pending. Next: accept #1325 source after required GREEN checks,
then one reviewed pinned canonical preflight/continuation. #1313/#1323 stay OPEN,
#1318 stays DRAFT/unmerged, and whole-site baselines remain unchanged. Corrected
native packages and real LAN/existing Google HTTPS install/update/rollback and
authentication acceptance are unfinished. Earlier entries below are historical.

## Issue #1323 — actual mixed runtime verified; explicit preserved-data continuation implemented

Corrected V2 report `runtime-check-1323-4j0c_0ij/report.json` was independently
read at 19:17:48 UTC, SHA256
`45b29478615b520344d5fba2b8748bfd42c7a81ec17d3ad24daedea3fdeba71f`.
At 19:16:31 UTC, LAN source/build was D00 / hA8usmV6ZKwgZUYhmOLHZ and protected
HTTPS was 4b9dc85a / KVMryq76dj1LhzOW30pgA. Both active process working directories
match their identities. Central API at 172.18.48.66:8082, database and MQTT are
ready; the exact recovered old agent has healthy 3/3 workers, samples 9650→9653
and queue 0. All 96 existing volume identities were captured. Control checkout
remains df5485f6; current.json still records September 9a3556. This is a mixed
partial C296 central activation, not complete source/package authority. Capture
made no runtime/data/authority changes; its earlier owner-command gate is passed.

Source dependency #1321 is accepted on reviewed main 4379409 after six required
exact-head workflows and resolved review. The #1323 source branch adds explicit
continuation of only the same latest failed target, requiring reviewed control,
prior/target/report pins and verified agent-only recovery. The ordinary unresolved
mutation gate stays closed. A private partial context grants no success; live
components, profiles, API/advancing workers and volumes are rechecked, then the
helper/context are checksum-staged before historical checkout and rechecked
before quiesce. Fresh normal bounded backup/startup/frontend/snapshot gates retain
later live data. Site setting/secret changes and evidence retention are refused
in this mode. All original evidence, site configuration and all pre-existing
volume identities must remain intact before normal successful authority is written.

70 targeted recovery/source-selection tests passed, including real temporary Git
history and explicit/default/multiple-failure resolver paths; compile, Bash syntax
and diff checks passed. Source required CI/review and site continuation remain
pending. No new source deployment, database restore, package handoff, obsolete
installer retry, gateway/serial/controller change or full installation is claimed.
Next: exact-head source CI/review, then prepare one exact reviewed owner-local
continuation, followed by corrected native ARM64 packages and actual LAN/HTTPS
installation/update/rollback/authentication acceptance. Parent #1313 stays open;
operator #1318 remains draft/unmerged and whole-site baselines are unchanged.

## Issue #1321 — verified scoped agent recovery and permanent startup correction

Parent #1313 remains OPEN. Owner recovery V2 was independently verified from
`agent-recovery-1321-6vfd0nw3/report.json` at 2026-10-09T17:29:09.780Z. The exact
pre-cutover agent image `sha256:514b504bad13e8cf4d7776a4e0670fb187d8149aa8ca75d6abc6b814ad2da323`
is restored; MQTT is connected, workers are healthy 3/3, samples advance 148→149,
queue is 0, all 96 existing named-volume identities and non-agent containers are
unchanged. No database restore or package-authority edit occurred.

**Current runtime is a partial activation, not a whole-stack rollback:** the failed
`runtime/deployments/20261009T155213Z` crossed central C296 activation, Device Agent
was subsequently recovered alone, and frontend activation was never reached.
D00 remains the last accepted deployment baseline; older "currently deployed"
statements below are historical. Recovery does not resolve canonical deployment
or package authority. PR #1318 remains DRAFT/unmerged. Do not rerun either earlier
full installer.

The focused `fix/1321-hardware-agent-startup` source change starts from accepted
main `df5485f6ece4203a74a84f106195fae855d81731`. Hardware Compose now supplies the
explicit Python interpreter and absolute entry script. Checksum-staged tooling
and an immutable image override survive historical checkout. An isolated,
resource-bounded startup probe runs before quiesce or runtime activation. Offline
installers and hardware update/rollback also preflight before Dashboard shutdown;
bundle builds probe the real hardware entry script even when CI uses a simulator.
New packages require digest-bound `hardware-startup-gate` tooling. See
`docs/operations/device-agent-startup-preflight.md`.

Targeted software checks passed: 78 module tests plus 16 subtests, 24 SQLite
snapshot/recovery tests, 18 final-health tests, 30 source-selection tests and 30 offline-workflow contracts.
First candidate e86cc1fa passed Core quality/build/unit tests, Telemetry and Offline
Bundle including the isolated hardware entry-script probe, disconnected runtime,
update/rollback and volume preservation. Merge Gate failed because the new
helper/test were unknown to the classifier and two required browser workflows
did not register. Only those two concrete paths are now registered as deployment
tooling; unrelated unknown paths still fail closed and full Core remains required.
Review additionally found that a later helper-only change could skip Offline Bundle.
Both the helper and its focused test now independently require Offline Bundle and
match its pull-request path triggers. A regression failed for both paths before the
fix and passes afterward. Full Core and unknown-path fail-closed behavior remain.
Recovery review also found the lost-image rebaseline helper still required the old
startup pair. It now recognizes only the old and new exact approved pairs, imports
the observed pair, verifies the imported image and digest-binds that selected
configuration in immutable authority. Startup drift fails before publication.
The regression first rejected the new approved pair. Current-Dockerfile health
and its fixed LD_LIBRARY_PATH now form a separate exact approved configuration;
legacy configurations remain accepted, arbitrary combinations are rejected.
The Dockerfile-derived regression failed before correction; 35 recovery tests
now pass, including mocked Docker export/import for every approved variant with
real temporary archive/authority files and fail-closed source drift.
The classifier change itself triggers broader CI. Final exact-head CI and native
ARM64 package preparation remain pending. This
workspace has no Docker; three existing candidate-cleanup baseline tests fail
because its `ps` command returns `fatal library error, lookup self`. Those failures
were observed before edits and are not passing evidence. Fresh Commander
read-only execution also failed internally before starting at 17:33:32 UTC;
file-based evidence access remains available. No additional site cutover or
hardware/Modbus write was performed by this source work. Next: required CI,
explicit mixed-runtime authority reconciliation, corrected ARM64 packages and
actual LAN/HTTPS install/update/rollback acceptance.

## Issue #1315 — complete protected ARM64 package build preparation

Parent #1313 source acceptance is GREEN: PR #1312 merged as `e0a79c988d84d528ae724b7c17c51dbdddd16bc3`, then #1314 merged as `8c1a4510887a141c4efb1d2440d066167d52a47d` after 18 successful workflows on `fc4e3bc375618ebae87c9208cfec3b3f63317427`. Unified source tooling, protected offline transactions and truthful Settings readiness are accepted software. The real site remains LAN `d00a83bfc83fb120777c721b5e46fa50ae455c7d` / HTTPS `4b9dc85ab2e7924195d5d2030fb298aaaf78aaf4`; package authority and actual-host acceptance are unchanged and unverified.

ARM64 frontend run `37892179879` failed after successful Next compilation because `/app/public` is absent in the runtime image. #1315 adds a bounded Dashboard Dockerfile fix and the missing optional protected artifact build to Offline Bundle. It uses exact selected runtime SHA in a clean detached worktree, rejects malformed origins/disabled protected authentication and retains LAN-only CI defaults. Local workflow contract tests: 30 PASS, including real temporary Git worktree selection and cleanup after failure; workflow/runbook formatting PASS. Required exact-head CI/review and actual ARM64 package builds remain pending. See `docs/operations/unified-lan-protected-updates.md`.

The owner authorized continuation of host activation, but `sudo -n -v` requires a local password. No privilege restriction was bypassed. The three prior process-cleanup tests passed in an isolated source fixture on the Pi without service changes. Actual operator update/rollback, permitted/denied Google accounts and full session expiry remain separate evidence gates. No production service, persistent data, named volume or hardware/Modbus write occurred in this follow-up.

## Issue #1309 — verified shared BuildKit cache v3 and cross-branch acceptance (GREEN)

Work Package #1309 records the completed CI-only rollout from #1306 / PR #1280. On exact source head `1beb52468531e5ab8f50bbe73989ba7a7e54ab69`, Core CI `37764355388`, Offline Bundle `37764355025`, Telemetry `37764355190`, and Telegram `37764355019` all passed GREEN, including NEXOLAB Merge Gate, clean disconnected startup, persistent-volume-preserving update/rollback and four resolved review threads (P2/P1). Squash merge `ee9738ab39ca369b8d49aec9971fdf25a2ed0b79` was published to `main`; #1306 closed. Cache v3 imports/exports persist only lockfile-backed dashboard build layers; Telemetry, Device Agent and Object Storage are rebuilt with `--no-cache --pull` to refresh package-resolution layers. Executable shell mode `100755` was verified on the accepted head.

On `main`, trusted `workflow_dispatch` Offline Bundle `37765454910` was GREEN and saved `nexolab-offline-buildx-v3-Linux-amd64-main-ee9738ab39ca369b8d49aec9971fdf25a2ed0b79` to cache scope `refs/heads/main` (730,097,276 bytes). A second `workflow_dispatch`, run `37769230362` from independent branch `docs/1309-ci-cache-acceptance-checkpoint` with the same source and local-only inputs, passed GREEN: GitHub job log confirms `Cache hit for`, `Cache restored successfully`, and multiple BuildKit `CACHED` steps. The second run also completed full disconnected/offline and rollback proof. The observed total workflow runtime was 10m14s cold (10:44:27–10:54:41 UTC) versus 8m51s warm (11:18:58–11:27:49 UTC): **83 s (~13.5%) faster in this pair**, not a universal or per-PR guarantee. This confirms actual cross-branch cache accessibility, not a change to required gates.

**Production source remains `d00a83bfc83fb120777c721b5e46fa50ae455c7d`** on Raspberry Pi: CI-only `main` merge `ee9738ab39ca369b8d49aec9971fdf25a2ed0b79` was not site-deployed. No hardware/Modbus write, controller settings change, persistent-volume mutation, secrets, or mandatory internet runtime dependency was introduced. Formal hardware acceptance and long-duration site offline proof remain separate gates. This state-only checkpoint PR requires its own exact-head CI/merge gate before merge.

## Issue #1306 — CI performance implementation complete (historical evidence)

PR #1280 and Issue #1306 are merged/closed. Final implementation included parallel Core quality policy/static-build/unit-test lanes with fail-closed aggregator, the dashboard Docker context allowlist, main-scoped BuildKit seed and PR restore-only workflow, backend package freshness isolation, regression tests and restored script executable permissions. The four reviewed threads are resolved. The latest source, seed and cross-branch proof are in #1309 above.

## Issue #1307 — Raspberry Pi controlled deployment to d00a83bf (actual-host PASSED)

Product Owner authorized the update. On `nexolab-edge-01` the reviewed `scripts/deploy-current-head-raspberry-pi.sh` deployed exact source `d00a83bfc83fb120777c721b5e46fa50ae455c7d` using native ARM64 artifact from Frontend Release Artifact GitHub run `37751399612` (successful; source/platform/public-contract/checksums verified). The site log at `runtime/deployments/20261008T092219Z/summary.txt` states `DEPLOYMENT PASSED` at 2026-10-08 12:35:44 EEST. Previous deployed source `75d9c75f8d1901d6b639ec711bf3784e22ed0642` and release `runtime/frontend-releases/75d9c75f8d1901d6b639ec711bf3784e22ed0642-20261007T061059Z` were retained for rollback. PostgreSQL pre-upgrade dump, runtime evidence archive, edge SQLite snapshot and capacity preflight exist and have nonzero sizes.

Read-only actual-host follow-up at ~12:36–12:38 EEST verified runtime dashboard identity `d00a83bfc83fb120777c721b5e46fa50ae455c7d` and build ID `hA8usmV6ZKwgZUYhmOLHZ`; Dashboard, telemetry/API, Device Agent, Prometheus, Alertmanager, Grafana, and object-storage readiness all HTTP 200. Core containers remain running. Initial transient `degraded` acquisition state on rs485-main (one protocol error) recovered without intervention: Device Agent `status=ok`, MQTT connected, queue 0, active/expected bus workers 3/3, degraded endpoints 0, cooldown endpoints 0, samples advancing (149 → 237 → 325). No Modbus/controller write, hardware write, data reset, volume removal, DNS/billing changes, or restart outside the reviewed deployment occurred. Long-duration offline/disconnected-runtime testing and physical hardware acceptance remain **unverified**, notwithstanding read-only sample evidence. The older UX audit #1300 still requires its own authorization and is not cleared by this rollout.

**Authoritative installed source as of 2026-10-08:** `d00a83bfc83fb120777c721b5e46fa50ae455c7d`, frontend build `hA8usmV6ZKwgZUYhmOLHZ`, site evidence `runtime/deployments/20261008T092219Z`. All older work-package sections below preserve point-in-time evidence; any former “currently deployed”, “not yet deployed”, “Ready”, or “merge pending” language is historical and superseded by this #1307 record and `.project/ACTIVE_SPRINT.json`.

## Issue #1304 — isolated Sessions → Reports operator acceptance (source GREEN)

Pre-final source head `65631e4f6381cb5f567e580db9db6b27232186b0` passed Reports Browser `37746833321`, Test Sessions Browser `37746833286`, Core Quality/build and NEXOLAB Merge Gate `37746833296`. The final #1305 exact-head checks completed GREEN and #1304 merged as part of current `main`; #1307 deployed that merged source. Formal hardware and authenticated actual-host Wave 2 acceptance remain separate.

#1302 was merged through PR #1303 at `cc82f7eb90c40a1e8456772e3301edf0e5f979df`. The completed focused Work Package was #1304, PR #1305 (`test/1304-sessions-reports-operator-acceptance`). Source tests target draft/running/completed/archived session report affordances, keyboard Tab/Shift+Tab/Enter/Escape and focus restoration, report generation versus read-only access, foreign-organization rejection and responsive overflow at 360/390/430/1440 CSS px. CI acceptance is assessed only at the final exact PR head; do not mistake intermediate GREEN workflows for final approval.

All new tests run on isolated CI/fixture infrastructure; no production credentials were used or authorized again. #1300's one-time credential is consumed. #1307 later deployed the merged source; actual authenticated acceptance of the newly added test scenarios remains **unverified**. No Modbus/controller write, hardware write, site cutover or production session/report mutation was performed.

## Issue #1302 — Ukrainian operator labels in Sessions and Reports (software accepted)

Issue #1302 addresses source-confirmed mixed-language captions within the Sessions → Reports operator journey, reported under parent #1191 and authenticated Wave 2 #1300. The focused `fix/1302-localize-sessions-reports-labels` candidate translates visible navigation context, loading/error/readonly states, session hero metrics, stage names, report generation/report detail metadata and audit/configuration captions into Ukrainian. Underlying `SessionStageType` values, API/permission codes, stable data selectors, CSV/JSON, SHA-256 and application business logic remain unchanged. Focused localization unit coverage was added in both components.

Source-only acceptance is GREEN on code head `e3d2fb28b1166a3a95ec51e87fe864b1a3c88db9`: Core Quality/build and NEXOLAB Merge Gate (`37740906128`), Reports Browser (`37740906376`), Test Sessions Browser (`37740906247`), Rendered Reports Browser (`37740906194`), and Disaster Recovery Browser (`37740906135`). Review feedback corrected terminology to «Знімок конфігурації» for `SessionConfigSnapshot` and aligned E2E assertions with translated UI. This is CI/software evidence, **not actual-site frontend deployment acceptance**. That was the historical deployed baseline before #1307; merged changes #1295/#1296/#1302 are now installed through #1307 at `d00a83bfc83fb120777c721b5e46fa50ae455c7d`, although their specific authenticated operator behavior still needs real-site acceptance. No Modbus/controller write, hardware write, session/report mutation, restart or cutover occurred.

UX Wave 2 #1300 remains in draft PR #1301 with authenticated route-level browser evidence, but keyboard, role/membership and completed-session report-context assertions still need separate scoped verification. Do not reuse the consumed one-time credential from #1300.

## Issue #1296 — primary mobile Topbar touch targets (source accepted)

The shared Topbar uses a narrowly scoped `max-lg:min-h-11 max-lg:min-w-11` utility on menu, Alerts and logout actions only. At mobile widths 360/390/430 CSS px the required hit areas are at least 44×44 CSS px; at 1440 CSS px the desktop Alerts/logout controls retain their 40×40 sizing and the mobile menu remains hidden. The icon glyphs, global `.icon-button`, account disabled/aria semantics and unrelated UI stay unchanged.

The focused Topbar unit test and real Chromium Overview/Live geometry assertions passed in isolated CI on implementation head `72edcc6936dd9d50317efdcd3cc1af10019f60e4`. Core Quality/build and NEXOLAB Merge Gate are GREEN in workflow `37712642648`; Authenticated Dashboard Acceptance is GREEN in `37712642614`. This is source/software evidence, not installed-site acceptance. PR #1299 awaits final exact-head verification after the state checkpoint update.

At the original #1296 acceptance date the Raspberry remained on `75d9c75f8d1901d6b639ec711bf3784e22ed0642`. #1307 subsequently installed both changes at `d00a83bfc83fb120777c721b5e46fa50ae455c7d`. No cutover, Modbus/controller write, hardware write or product-data mutation occurred. Parent UX audit #1191 remains open for subsequent operator waves; a new Ready Work Package must be scoped after PR #1299 merges GREEN.

## Issue #1295 — Alerts operator authentication gate (source accepted)

PR #1298 isolates the signed-out Alerts UX bug reproduced by #1294. `AlertsTelemetryScope` now uses the canonical `useDashboardSecurity` and `SecurityGate`: before a verified live session/membership, the operator sees the auth-state message and the Alerts workspace is not mounted. Channel inventory is disabled until ready and uses the verified membership's organization ID afterward; existing demo behavior is preserved. Focused component tests and anonymous browser checks at 360/390/430/1440 CSS px were added.

Implementation head `208d0ac219e637710b30b1322321448bda173400` passed Core Quality/build and NEXOLAB Merge Gate (workflow `37710885910`), Authenticated Dashboard Acceptance (`37710885908`) and Alerts Browser Acceptance (`37710886067`). The browser evidence here is CI acceptance, **not a new actual-host deployment**. This was true before the separately authorized #1307 production deployment to `d00a83bfc83fb120777c721b5e46fa50ae455c7d`. The next independent Ready Work Package is #1296 (mobile Topbar touch targets).

This issue changes no backend authorization, runtime deployment, Modbus/controller configuration or hardware. No Modbus write, hardware write or production-data mutation occurred.

## Issue #1294 / parent #1191 — production UX Wave 1 completed

Authenticated production Chromium evidence now covers the shared shell, Overview and Live at 360/390/430/1440 CSS px on deployed product source `75d9c75f8d1901d6b639ec711bf3784e22ed0642`, frontend build `Up0mYuGscMzOz00Qyyacp`. Navigation has exactly one active item on Overview and Live, logout and Alerts access are visible, Overview sensor display dialog opens with 15 monitored channels and closes on Escape with focus returned, Live opens directly to the monitoring workspace, channel selection focuses search and display-only selection works against 219 current rows. No horizontal overflow was observed at any tested width and no post-login mutating network request was emitted by the audit.

Two focused production findings were split out instead of broad redesign: #1295 (P1) because signed-out `/alerts` renders the operational workspace and “Alerts API недоступний” instead of the canonical auth gate, and #1296 (P2) because primary mobile Topbar menu/Alerts/logout targets measure 40×40 CSS px at 360/390/430 while the Live selection action is 44 px high. The service account has only one membership, so multi-organization switching remains outside this evidence wave. Parent #1191 remains open for the remaining pages, roles, sessions/reports/schemes/settings and error/offline/recovery journeys.

The audit used the existing root-only service credential once after explicit Product Owner approval. The credential was not printed or committed, raw browser screenshots/traces/videos were not retained, no production data mutation was observed, and no Modbus/controller or hardware write occurred. Detailed evidence is recorded in `docs/audits/nexolab-ux-production-wave1-2026-10-07.md`. Pre-final PR #1297 head `013c57f1c855ea0bef51422cc2c3b62b0870d46b` passed Quality and build plus NEXOLAB Merge Gate; final exact-head verification remains required after this state self-reconcile.

## Issue #1292 / #1286 — production Chromium acceptance completed

#1286 is closed completed. The Product Owner-authorized #1286 deployment was historically accepted at source `75d9c75f8d1901d6b639ec711bf3784e22ed0642` and was superseded by #1307 at `d00a83bfc83fb120777c721b5e46fa50ae455c7d`, deployment evidence `runtime/deployments/20261007T061059Z`, frontend build ID `Up0mYuGscMzOz00Qyyacp`, and Device Agent image `sha256:5344b4bef506d89923afd39413ee1bd7d1bb668ac1d123ed899a6d22fa58b957`. Rollback release `d816c3e9fa1580b1710a6c6b023a7c20d1c7ce54-20261003T084758Z` and Device Agent rollback image `sha256:f90f03a053d9dfe247e3e40a014bfdec389250176b41689a23740a99f472ef48` remain preserved.

Production Chromium acceptance is now GREEN on the real deployed UI. The exact focused test set was preflighted to two tests and then executed with the deployed API origin `http://172.18.48.66:8082`: same-origin second-tab session adoption/reload/logout propagation passed, and refresh-token rotation plus post-logout access-token rejection passed (`t1=0`, `t2=0`). The successful run used Playwright 1.62.0 and Chromium outside the Commander service `pids.max=32` cgroup. Earlier failed/127 attempts were harness failures caused by an incorrect API origin, Commander thread limits, PATH reset and an incorrect test-file selector; they are not product failures.

Credential handling remained bounded: the authorized root-only service credential was not printed or persisted, raw browser artifacts were deleted immediately, and no test users or product data were created. Post-checks are GREEN: dashboard `/login` returned HTTP 200, unauthenticated `/api/v1/auth/session` returned expected HTTP 401, and Device Agent `/health` returned HTTP 200. Local auth access TTL remains 300 seconds and refresh/idle TTL 28800 seconds. No Modbus/controller write, hardware write, product-data deletion or named-volume deletion occurred.

#1292 is the state-only reconciliation package for this completed acceptance. No product/runtime code changes belong to #1292. After its exact-head state integrity and NEXOLAB Merge Gate are GREEN and it merges, the sprint has no independently Ready software Work Package selected; the remaining listed work is hardware/access-gated or requires a fresh backlog decision.

## Issue #1274 — browser session persistence deployed

#1274 / PR #1275 remains repository-complete with 18/18 exact-head workflows GREEN. Its implementation was installed initially through #1286 at `75d9c75f8d1901d6b639ec711bf3784e22ed0642` and is included in #1307's current source `d00a83bfc83fb120777c721b5e46fa50ae455c7d`. The rolling 8-hour server-side idle policy is active (`28800` seconds), the verified frontend build is `Up0mYuGscMzOz00Qyyacp`, and rollback evidence is retained. Final deployed acceptance is complete: the focused production Chromium continuity and logout/revocation checks passed 2/2 under #1286.

## Issue #1277 — container HIGH exception revalidation verified

PR #1278 implementation head `dba07ab0abbac7c689c060b4388fbf3c23ea0d33` passed Container Supply Chain `37356060489`, Telemetry Service `37356060431`, and Core CI / NEXOLAB Merge Gate `37356060375`. Fresh no-cache evidence contains exactly 100 HIGH / 0 CRITICAL image-package-CVE tuples: Device Agent 26, Telegram Gateway 26 and Telemetry Service 48; MQTT Dynamic Security and Object Storage contain zero HIGH/CRITICAL findings. The fresh set matches the 100-entry registry 1:1 with zero stale/unmatched tuples, zero non-empty Trivy `FixedVersion` findings, and tuple-set SHA-256 `a6a26eaf112c502e76da852ea0508364cb76d0659bd66fe41c369785b8bde403`.

Current Debian Trixie fix availability and affected-runtime reachability were rechecked on 2026-10-05. The same exact decisions remain bounded through **2026-10-12**; no wildcard, package-family, severity-wide or CRITICAL exception was introduced. This supersedes the prior 2026-10-02 review boundary. No production deployment/restart, persistent-data or named-volume mutation, Modbus/controller write or hardware write occurred. #1274 / PR #1275 remains a separate auth Work Package and must rebase/update onto the merged security baseline before final exact-head verification.

## Issue #1249 / #1247 — Raspberry deployment accepted on actual host

Product Owner-authorized post-cutover deployment completed successfully on 2026-10-03 from synchronized `main` at `d816c3e9fa1580b1710a6c6b023a7c20d1c7ce54`. Canonical evidence is `runtime/deployments/20261003T084758Z`; the deployment reported `DEPLOYMENT PASSED`. Installed frontend build ID is `sCwzXg5ghkKu2_Rtus_F7`, runtime mode remains `lan`, JWT/local operator authentication is preserved, and the new Device Agent image is `sha256:f90f03a053d9dfe247e3e40a014bfdec389250176b41689a23740a99f472ef48`. Exact pre-cutover Device Agent recovery image `sha256:4964c1d4a43ec20e1f53962968e26b7a5e802841eead4abf7a7dd5360649dff1` is retained.

Post-activation evidence shows Telemetry ready with database/MQTT ready, ingestion lag below one second at the deployment gate and queue size 0; Device Agent health is `ok`, MQTT connected, queue depth 0 and current samples are publishing. SDM120 Unit 1 produced successful FC04 reads for all eight configured targets; Embraco Unit 2 produced successful FC03 reads. The shared `rs485-main` path still shows known recovered XJP60D retry/timeouts, but successful samples continue and the capacity model remains safe. No Modbus write or hardware write occurred.

VersityGW remains the verified active object-storage backend. Migration authority is still `status=verified`, `cutover_verified=true`, with one private bucket, six objects and 3,733,362 bytes integrity-verified. PostgreSQL pre-upgrade backup, edge SQLite snapshot, persistent-volume identities and runtime evidence archive were captured in the deployment evidence directory. Legacy MinIO recovery assets remain retained; the migration wrapper must not be rerun and MinIO must not be automatically restored.

Issue #1267 performs state-only reconciliation. #1249 and #1247 may be closed completed after this state PR merges GREEN. Unrelated physical/hardware validation gates remain unchanged.

## Issue #1263 — layered Device Agent deployment authority fix completed

PR #1264 final head `9e55f6912e2dda9ff7277fb3ce4558de48e03b9d` passed recovery/runtime tooling validation, standalone Raspberry contracts, object-storage migration safety, formatting, lint, typecheck, full tests, production build, Telemetry workflow and NEXOLAB Merge Gate. All review findings were addressed and zero unresolved review threads remained. Squash merge `29dc976c87b16c17ca16ccfa8e3e70674c2e3dfc` closed #1263.

Controlled deployment can now preserve the separately accepted SDM120 Device Agent runtime only through canonical tracked baselines plus checksum-bound #1117 pre-cutover/final runtime evidence. It verifies formal deployed source, compatibility source and parent, exact current/rollback image IDs, Product Owner cutover authorization and no-write/no-delete invariants. The historical compatibility Git object need not remain locally reachable. A post-mutation retry accepts only the original formal rollback image or the exact verified layered image and preserves the formal rollback identity separately; unrelated image authority remains fail-closed.

The post-cutover runbook requires the ordinary Raspberry checkout to fast-forward to `origin/main` and prove `HEAD == origin/main` **before** starting a new deployment-script process. This prevents a pre-fix Bash process from self-updating on disk while continuing stale in-memory logic.

Object storage is already migrated and verified: `runtime/object-storage-migration/authority.json` is `status=verified`, `cutover_verified=true`, with one bucket, six objects and 3,733,362 bytes verified by metadata/SHA-256. VersityGW is the accepted active target and Telemetry writes were resumed. The legacy MinIO volume/image remain retained recovery evidence. **Do not rerun the storage migration wrapper and do not automatically restore MinIO.** #1249 is active for the controlled application deployment only.

## Issue #1259 — MinIO dummy private ACL compatibility fix completed

PR #1260 final head `6e7bae76bee99bab23a1678511a8f648cd04a7d7` passed migration-safety, formatting, lint, typecheck, full tests, production build and NEXOLAB Merge Gate. The P1 review finding in the negative fixture was fixed and resolved; zero unresolved review threads remained. Squash merge `b5ce3f9533a347efb8aff6511cefa82f9bd31102` closed #1259.

The fix accepts MinIO's dummy private ACL only when the owner ID is explicitly empty, exactly one grant exists, the grantee is CanonicalUser with omitted ID and no alternate identity fields, and the permission is FULL_CONTROL. Matching non-empty canonical IDs and explicitly empty matching IDs remain supported. Public/group/URI/email identities, non-empty owner with missing grantee ID, multiple grants and non-FULL_CONTROL remain fail-closed. Existing policy/history/tag/encryption/object-lock and anonymous-access gates are unchanged. The preceding actual-host attempt stopped during dry-run inventory before Telemetry freeze, object copy or storage cutover; legacy MinIO remained active. #1249 installed acceptance is active again.

## Issue #1255 — VersityGW version probe fix completed

PR #1256 final head `f562a69f495959881f5f32bfdb7da8d4e89411a9` passed migration-safety, formatting, lint, typecheck, full tests, production build and NEXOLAB Merge Gate. The stale P1 review on the malformed earlier commit was remediated and resolved; zero unresolved review threads remained. Squash merge `8c1c4825852adaa5d53a78a7107eada29be0fd16` closed #1255.

The fix captures the complete successful VersityGW `--version` output before checking the exact v1.8.0 Version line, preventing quiet-grep SIGPIPE under `pipefail`. Non-zero probes and wrong versions still fail closed; Linux/arm64 and entrypoint checks remain unchanged. The preceding actual-host attempt stopped before target volume creation, Telemetry freeze, object copy or storage cutover, so legacy MinIO remained active. #1249 installed acceptance is active again.

## Issue #1251 — MinIO ACL compatibility fix completed

PR #1252 final head `55c5f35ab7e4a2fe1f1aabee732f701045919260` passed exact-head Quality and build plus NEXOLAB Merge Gate after both P2 review findings were addressed: lifecycle stayed in review until verification existed, and #1251 was made independent of downstream #1249. Squash merge `3ad3fe00f4652cfc55b39c095f445d2358d5ae47` closed #1251.

The fix accepts MinIO's explicitly present empty canonical owner/grantee IDs only when every grant remains `CanonicalUser` + `FULL_CONTROL` with an ID exactly matching the owner. Group/public, mixed-ID, missing-ID and non-FULL_CONTROL grants remain rejected, and anonymous bucket/object denial checks remain mandatory. The preceding actual-host attempt failed closed before Telemetry freeze, object copy or storage cutover; runtime storage therefore remained legacy MinIO. #1249 installed acceptance is now the active Work Package.

## Issue #1249 — storage migration verified; controlled application deployment pending

The Product Owner authorized #1249 migration/cutover and the subsequent #1247 update on 2026-10-02. The actual-host run at target `4c4e932759e5d9443b4c29729dc6b8ca9b0a697a` completed object migration and storage cutover: private object inventory/copy/integrity checks passed, VersityGW is the accepted active storage backend, Telemetry resumed, and legacy MinIO rollback assets remain retained. The migration authority is durable and accepts descendant application targets through verified Git lineage.

The same wrapper then entered the canonical application deployment and stopped before Device Agent quiesce because the deployment selector did not recognize the separately accepted layered SDM120 Device Agent baseline. Issue #1263 is the bounded source fix. Until it merges GREEN, preserve both storage volumes/images and the `cutover_verified` authority; do not rerun `migrate-object-storage-raspberry-pi.sh`, do not roll storage back automatically, and do not use the legacy `resume-current-head-raspberry-pi.sh`. After #1263, continue only through `deploy-current-head-raspberry-pi.sh` against the existing migration authority. Commander still cannot provide the required privileged actual-host execution surface.

## Issue #1245 — Overview hierarchy completed; #1247 Raspberry update blocked

PR #1246 verified head `55f99346f216fd3707fdd547f7097d9e9beb72b4` passed both routed workflows (CI 36974663950 and Dashboard 36974663912), 1141 frontend tests / 185 files and 39 Chromium cases, including actual hierarchy/search/group keyboard/cancel/apply/reload/failure fallback at 320/390/1280 px. Zero review threads/change requests. Source acceptance complete; installed #1191 remains separate.

Product Owner explicitly authorized Raspberry update after completion. Read-only host preflight confirmed dashboard active at frontend source `7db6c8c34c7c94874afe2a3301a2209585795744`, API/database/MQTT ready, Device Agent ok/current samples/queue 0, 123 GiB free and stable adapter 0133F090 present. Actual controlled activation is blocked: Commander shell `NoNewPrivs=1` prevents sudo, and installed checkout writes fail with `Read-only file system` for `.git/FETCH_HEAD`. No runtime/production/hardware mutation or policy workaround occurred. #1247 requires an approved writable actual-host execution surface with deployment privileges or user-local execution. No independent Ready source package remains.

## Previous #1245 candidate evidence

The open Overview dialog reads the verified organization's climate catalog and groups actual transport-node/source-channel/device matches by camera and device. Search and mixed group checkboxes edit only pending display choices; existing Apply, cancel, keyboard focus and local visibility memory remain. Failed, ambiguous or mismatched metadata keeps exact raw channels selectable. Reads are abortable and at most two concurrent; no monitoring enrollment or hardware action. 19 focused tests, typecheck, touched lint/format, diff check and production build (23 static pages) passed. Production browser and review are pending. Local execution recovered on 2026-10-02; replacing the local dependency symlink with a copy resolved Turbopack filesystem-root rejection without changing project configuration.

## Issue #1243 — UX-30 completed

PR #1244 final head 3a44aae271cbc7ccbfb00839a49f4adab6b52a86 passed both workflows: CI 36942204857 (1130 tests / 183 files, formatting, lint, typecheck and production build) and Refrigeration Browser 36942204870 (six cases). One organization-wide key uniqueness review was fixed and resolved; the real 390/1280 px flow saved pressure.2 when another instrument already owned pressure. Quantity/unit choices, explicit overrides and custom existing metadata are preserved. Source acceptance is complete; installed #1191 remains separate. Audit: 34 closed in code, zero partial, seven open. #1245 is active.

## Issue #1241 — UX-31 node status first completed

PR #1242 final head 15435ded023d8641228c6615f8fce9a8108efe7d passed all three exact-head workflows: CI 36939015118 (1111 tests / 182 files, format/lint/typecheck and production build), Nodes 36939015085 and restored Disaster Recovery 36939015087. The real Nodes flow passed 390/1280 px keyboard disclosure, draft retention, no overflow or toggle writes, actual duplicate-node 409 feedback and returned secret fully inside the viewport, plus existing MQTT/LWT, credentials, role and organization isolation. One P2 review fixed/resolved; zero unresolved/change requests. Squash merge 35734c2e76489087337ea99965aaf59d6914c885. Operational inventory precedes the separate mounted form; feedback remains outside and directly beside it. Source acceptance completed; installed #1191 and hardware evidence remain separate. Audit: 41 entries, 33 closed in code, zero partial, eight open. #1243 is active next.

## Issue #1239 — UX-36 safe login return completed

PR #1240 final head ee343eff16a18e7543aea4cf9a1e847295cbbfa7 passed all ten exact-head workflows: CI 36937327770 (format/lint/typecheck, 1111 tests / 182 files and production build), Offline Auth 36937327710 (nine login cases plus persistence/update-rollback and version RBAC), Dashboard 36937327666 (38 cases) and all seven other routed browser lanes. Total 60 browser cases; three review findings fixed/resolved, zero unresolved/change requests. Squash merge 92c1f42d9a6c80f270ca541c1caecb2671126e6e. All six login links retain validated local path/query/fragment; successful authentication replaces the document, clearing previous-account client caches and preserving same-origin session credentials before destination RBAC verification. Exact Reports fragments, 390/1280 px keyboard password visibility, failed-login retry, unsafe fallback and Live/Energy denied-manager to viewer change passed. Source acceptance completed; installed #1191 remains separate, and no local/deployment/hardware acceptance is claimed. Audit: 41 entries, 32 closed in code, zero partial, nine open. #1241 is active next.

## Issue #1235 — UX-14 scoped Live selection completed

PR #1238 final head 823c930a411dd205123dddbf0a93236a0903a8e6 passed both exact-head workflows: CI 36930969677 (canonical state, format/lint/typecheck, 1061 tests / 179 files and production build) and Authenticated Dashboard 36930969753 (38 Chromium cases). One P2 review is fixed and resolved: requested keys survive transient empty inventory and all Explorer URL-sync paths during pending/failed startup; the actual browser outage/reload/successful-retry regression passed. Ordinary sidebar return, bare reload, deliberate clear and explicit URL priority passed at 390/1280 px. Squash merge 506dfc7c05bce2f846432b7c13b89ce3718bfecb. Only bounded organization-scoped channel keys are stored after complete authenticated inventory; failed/denied storage remains non-fatal. Source acceptance completed; no local execution, installed or hardware acceptance is claimed. Audit: 41 entries, 31 closed in code, zero partial, ten open. #1239 is active next.

## Issue #1236 — Python TLS HIGH prerequisite completed

PR #1237 final head bc55d62979094ba1680a1033468461944d895113 passed all three routed workflows: Core/Merge Gate 36924005969, fresh Container Supply Chain 36924005964 and Telemetry service 36924006182. All 1029 frontend tests / 175 files, production build, 50 policy/manifest tests and backend database/outage checks passed. Zero reviews/threads. Squash merge 4160e6d5cec8d27ef079999bbf25bb0a2eb31eb8. All five freshly downloaded scan reports match the 100-entry registry exactly: zero CRITICAL, stale/unapproved tuples or fixed-version findings; digest a6a26eaf112c502e76da852ea0508364cb76d0659bd66fe41c369785b8bde403. Only eight new CVE-2026-19553 HIGH tuples were added after current socket-TLS hostname path review. Existing 92 decisions, evaluator/severity and consolidated 2026-10-02 boundary remain unchanged. Historical cohort tests retain previous counts/provenance; October tuples have their own guard. No runtime/image/TLS/acquisition or deployment change. #1233 resumes after reconciliation.

## Issue #1233 — UX-27 frozen report context completed

PR #1234 final head bcd29c2f2b0780757eb0d314ac9ce51466c4d6da passed all 15 routed workflows: Core 36925895422 (1035 tests / 176 files and production build), Telemetry 36925895343 (799 tests plus two outage cases), Dashboard 36925895424 (35 browser cases), Reports 36925895402 (two), Rendered 36925895518 (one) and restored Disaster Recovery 36925895416 (one). Offline Bundle 36925895507 proved disconnected startup/update/rollback with preserved data. All other routed security/TLS/capacity/device gates passed; zero reviews/threads. Squash merge 6ff4aaa8cc38e32171352f6e3aa608558f681db3. Report list/detail/protocol headings use bounded matching immutable test context; legacy reports show a truthful unavailable-context notice and retain exact IDs in technical details. Artifact/source/hash inputs remain unchanged. Source acceptance completed; installed #1191 remains access-gated. Audit: 41 entries, 30 closed in code, one partial, ten open.

## Issue #1230 — UX-26 and UX-41 completed

PR #1232 final head b93e5704d739744c0b8a1b2b1a54e15ba593a5f6 passed all five routed workflows: Core CI 36919649840, Sessions 36919649883, Reports 36919649858, Rendered Reports 36919650123 and Disaster Recovery 36919649864. All 1029 tests in 175 files, production build and eight Chromium cases passed. Zero review threads or change requests. Squash merge 9650230551601c548920fd644362c45836dd91b2. Completed/archived tests now open their exact report context without navigation writes, with verified roles, unavailable-context guards and a direct back link. The real browser baseline additionally exposed optional audit.read denial blocking valid engineer/viewer test pages; verified permissions now gate that diagnostic read with a truthful notice and revocation cleanup. Backend permissions remain unchanged. Source acceptance completed; installed #1191 remains access-gated. Audit: 41 entries, 29 closed in code, 1 partial, 11 open. #1233 is active next.

## Issue #1228 — UX-40 completed

PR #1229 exact head 5eca5e0b51b37d19ba96fd4d7c3528b3b53c5e59 passed Core CI 36913844824, Refrigeration 36913844731 and Disaster Recovery 36913844645. Quality: 997 tests in 172 files and Next 16.3.6 production build; browser: six Refrigeration cases and one restored operator-route case. Zero review threads/changes requested. The original post-publication regression now preserves both configured markers at 390/1280 px through edit/cancel/re-entry, with unchanged persisted bindings/draft and zero additional configuration writes. Successful mutation boundaries invalidate the equipment snapshot in its organization; stale in-flight responses cannot overwrite it. Source acceptance completed and merged; installed acceptance remains access-gated. Audit: 40 entries, 27 closed in code, 1 partial, 12 open.

## Issue #1226 — UX-20 completed

PR #1227 final head 1ab0c3b7ed0e201de5999e7fe5cb74a994d4874b passed all three routed workflows (Core 36912326714, Refrigeration 36912326813, Disaster Recovery 36912326623), 989 tests in 172 files, production build and seven Chromium cases. One P2 review was fixed and resolved: Undo preserves arbitrary original slot identity while rejecting physical-position collisions. Local suite: 44 tests in three files. Source acceptance includes focused accessible removal/Undo at 390/1280 px, zero configuration writes, full snapshot restoration, guarded conflicts and session/cancel boundaries. #1228 separately fixes the post-publication stale snapshot exposed during this work. Audit: 40 entries, 26 closed in code, 1 partial, 13 open. Installed #1191 remains access-gated; deployed baselines are unchanged.

## Issue #1224 — UX-19 completed

PR #1225 final head `9102f289fe45a0b74af318ef3962efd97812f74a` passed all five workflows: Core CI 36907555931, Dashboard 36907556078, Refrigeration 36907555987, Security 36907556015 and Disaster Recovery 36907555974. All 978 tests in 172 files, production build and 14 routed browser scenarios passed; four review threads resolved and zero change requests. Squash merge `8e396f1cb1201c61ef0aced349678e06b219c584`. Catalog links enter Scheme directly, preserve safe filtered return and match legacy/camera save permissions; forged intents remain capability-gated. Independent publication/restore grants remain unchanged. The browser fixture uses a real active climate chamber; the project dependency seeds it first, as confirmed by fresh Dashboard acceptance. Audit: 25 closed in code, 1 partial, 13 open. Installed #1191 remains access-gated.

## Issue #1222 — UX-18 completed

PR #1223 final head `e22798f691c8b425e1a0be3b494606acb8c90785` passed all four workflows: Core CI 36900104926, Refrigeration 36900104968, Disaster Recovery 36900104733 and Security 36900104845. All 958 tests in 170 files and eight routed browser scenarios passed; zero review threads/change requests. Squash merge `86399b3a6b2ab36992aed0780d6b4ddcaf0130b0`. Valid tabs restore by organization/equipment without initial writes; storage failures retain usable in-memory navigation. Baseline `ac561802bc61fa5dcce9cbcbd0afcc0cf4bae85c` reproduced two expected failures with 951 other tests passing. Audit: 24 closed in code, 1 partial, 14 open. Installed #1191 remains access-gated.

## Issue #1220 — completed

PR #1221 final head `e61c4c3c6d4cac940e8e90f5d3ccb9dd4fce9c35` passed Core CI 36897735828 and Dashboard 36897735849, canonical state/format/lint/typecheck, 951 tests in 169 files, production build and all 34 browser scenarios. Zero review threads/change requests. Squash merge `914c0187fe807bc658ec8aab5731ebacd84a1003`. Empty and rejected-only cameras no longer occupy Overview; sessions and schemes share that space. Configured camera cards/states/all-cameras action remain. General Settings keyboard link reaches truthful Cameras at 390/1440 px. Initial legacy empty-panel browser assertion was updated; final exact-head run passed. Audit: 23 closed, 1 partial, 15 open. Installed #1191 remains access-gated.

## Issue #1218 — UX-16 monitoring guidance completed

PR #1219 head `f520b3de0b86c853b38b505d988f337f50485d52` passed all three registered workflows: CI 36894922361, Dashboard 36894922391 and Acquisition Scale 36894922535. Formatting, lint, typecheck, canonical state, 948 frontend tests in 168 files, production build and 10 browser cases passed. No review threads or change requests. Squash merge `9de6eb655ce47f2635ccfab0df36d1a446cf18cf`. Guidance explains actual existing 8/64 capacities, uses domain constants and preserves comparison/range/search through keyboard-accessible navigation and return. Telemetry-only membership does not receive a dashboard action. No limit increase or deployment change. Audit: 22 closed, 1 partial, 16 open. Installed #1191 remains separately access-gated.

## Issue #1214 — UX-17 legacy Gauge choice completed

PR #1217 final head `24752fffcf13ba8eacac761feba2beee74c295b2` passed Core CI 36891938627, Dashboard 36891938428 and Acquisition Scale 36891938487, with 946 frontend tests and all 10 routed browser scenarios. Three review threads are resolved. Squash merge `1f5b95dd1317f2418c7deb80ad42cb1500c2e4a1`. New choices exclude incomplete Gauge; old items remain readable, retain their type through unrelated edits and convert only explicitly. Legacy cards show a current value without an invented scale. Regression baseline 7ead1099 reproduced two failures before the fix. The isolated legacy editor seed avoids duplicate telemetry_latest rows; native option disabled state, 390/1280 px and no API/acquisition writes passed. Source-only; no migration, hardware or deployment change. UX-17 is closed in code; audit now has 21 closed, 1 partial, 17 open. Installed #1191 acceptance remains separately access-gated.

## Issue #1213 — UX-32 UTC/local operational presentation completed

PR #1216 final head `3fc52a2f7f0026c8fc2cd951394a5b606b120c09` passed all thirteen registered workflows, 944 frontend tests / 168 files and 33 Dashboard browser scenarios, with no reviews or unresolved threads. Squash merge `a9956255070cd05ebd531f54879766991fa77bdd`. UTC/local updates operational timestamps, chart axes and Exact Inspector; same-tab/reset, cross-tab, SSR hydration, Activity return, reload, DST and failed persistence are covered. ISO instants, graph values/selection/domain, exports, date-only fields and explicit Telegram document timezone are preserved. The return scenario preserves its explicit comparison URL via browser history; remembering a bare Live selection remains separate UX-14. An initial existing WebSocket-count failure did not recur in the unchanged assertion on the final matrix; no socket source change was made. Offline startup/update/rollback/data preservation passed in isolated CI. UX-32 is closed in code; audit now has 20 closed, 1 partial, 18 open. Installed operator acceptance #1191 remains separately access-gated.

## Issue #1212 — UX-33 inactive telemetry-window cleanup completed

PR #1215 final head `31555c09a6ce172ef831e1c27fca061f1b4d45e9` passed Core CI 36878901149 and Dashboard 36878901249, with all three Settings browser scenarios and no review threads. Squash merge: `1998cdfffa1c750a57b40abe9cf7ebebcbc95d68`. Settings removes the inert selector and points to each graph's real period control. Legacy v1 24h survives unrelated edits/reload; reset remains compatible. Local verification: 13 Settings/component/preferences tests, typecheck, lint/format, production build and 27 state tests with one expected skip. UX-33 is closed in code; audit now has 19 closed, 1 partial, 19 open. No deployment, acquisition or hardware write.

## Issue #1210 — UX-35 Telegram report recovery completed

PR #1211 final head `454409190085d44af4eb6fcd6aed5cd58ec69add` passed all six routed workflows: Core CI/Merge Gate 36876649193, Dashboard 36876649014, Refrigeration 36876649046, Offline Bundle 36876649017, Telegram Gateway 36876649189 and Acquisition Scale 36876649229. All 930 frontend tests (166 files) and 30 Dashboard browser scenarios passed. Offline Bundle proved disconnected startup/update/rollback and data preservation. Both checkpoint review threads are resolved. Report/network/SDK failure now recovers from the current Mini App page; signed request, denial and persisted-report boundaries are preserved. Pending loads abort and resume after retained-page reactivation without accepting late responses. No production cutover, hardware or Modbus write occurred. UX-35 is closed in code; audit has 18 closed, 1 partial and 20 open. Installed operator acceptance #1191 remains separately access-gated.

## Issue #1208 — UX-08/09 grouped navigation completed

PR #1209 final head `ce9faaca9beae9cf778319383298af206756e826` passed all five workflows: Core CI 36856828929, Dashboard 36856829011, Nodes 36856828961, Reports 36856829016 and Alerts 36856829043. All 26 Dashboard browser scenarios passed and no review threads remained. Semantic navigation groups retain all thirteen routes, keyboard order, scroll reachability and mobile close-on-navigation. Lockers is explicitly Planned. UX-08/09 are closed in code. Audit now has 17 closed, 1 partial and 21 open entries. Installed operator acceptance #1191 is still unverified. Next active package is #1210.

## Issue #1206 — UX-29 energy meter selection completed

PR #1207 merged after final head `284be19685ef7338c5a4e6b817d26f25e2f912ff` passed both routed workflows: Authenticated Dashboard `36855012016` and Core CI / Merge Gate `36855012011`. All three routed browser scenarios passed, covering only-this intent, last-removal guard with accessible explanation, adding another meter, all-card overflow at 320/390/1280/1536/1920 px, unchanged metric/range, acquisition service counters and no mutation requests. The P2 legend review is resolved: Only-this clears stale Hide/Solo even for repeating the same hidden meter, preserving viewport. Its integration regression failed before the fix and passes afterward. The initial 1280 px overflow was traced to five narrow columns; xl now uses three, 2xl five. Local checks: 91 energy tests, typecheck, touched lint/format, production build and 27 state tests with one expected skip. UX-29 is closed in code. Current audit: 15 closed in code, 1 partial, 23 open. Installed acceptance #1191 remains unverified; no production/acquisition/hardware write. Next active package is #1208 grouped navigation.

## Issue #1204 — UX-11 Overview visibility dialog completed

PR #1205 merged after final head `f7049a2d3cea526324ce00329996673d6358f2c8` passed both routed workflows: Authenticated Dashboard `36852391774` and Core CI / Merge Gate `36852391661`. All 24 isolated browser scenarios passed, including initial focus, forward/reverse Tab, background focus rejection, Escape cancellation, Apply, opener restoration and responsive 320/390/1280 px. No review threads. Local checks: 68 Dashboard tests, typecheck, lint/format, production build and state tests. The initial 23/24 browser run exposed a native boundary Tab escape; three populated/empty/error regressions reproduced it before explicit first/last wrapping fixed it. Native modal inertness and focus restoration remain in place. UX-11 is closed in code; installed #1191 acceptance remains unverified. Current audit register: 14 closed in code, 1 partial, 24 open. Next active package is #1206 UX-29. No dependency, production or hardware/acquisition write.

## Issue #1202 — UX-15 mobile Live inventory completed

PR #1203 merged after final head `09d320967ad1c22a7971834a01044281ca0b9a34` passed all 3 routed workflows: Authenticated Dashboard `36850134805`, Acquisition Scale `36850134793`, Core CI / Merge Gate `36850134867`. The readiness-selector review thread is resolved. Narrow inventory rows retain one checkbox per channel, readable identity/value/state/time and keyboard-operable technical details; desktop retains table columns. Browser scenarios passed at 320/360/390/430/1280 px, including keyboard details, no inventory overflow and selection preserved across resizing. Local checks: 85 Live tests, typecheck, touched lint/format, production build and 27 state tests with one expected skip. UX-15 is closed in code; installed all-page acceptance #1191 remains unverified. Local Chromium download failure is no longer a source acceptance blocker because isolated CI browser evidence passed. No production or hardware writes. The next active package is #1204 UX-11.

## Issue #1200 — verified Sessions and Lockers account actions completed

PR #1201 product candidate `018544890957ab7437d19911c8286e63cfbb7e1a` passed all 9 routed workflows: Core CI/Merge Gate, Authenticated Dashboard, Test Sessions, Reports, Rendered Reports, Alerts, Nodes, Security Browser and Offline Auth. All twelve P2 review findings are addressed; the final authorization-rejection thread will be resolved after publication. Latest source 19ce05713a6f57136120206e28868ec6afbf557a passes 150 relevant tests, TypeScript, touched lint/format and production build. Verified account header/actions are wired to SessionsShell and /lockers; live children are gated, membership changes wait for catalog navigation and reset domain state. Session clients and wizard inventory share explicit scope while preserving local token refresh and default callers.

Active submission locks organization/sign-out actions with an operator notice and keeps the wizard mounted until creation/bindings/limits settle. Other unmounts abort client requests and suppress stale navigation, while persisted per-user/organization form, frozen payload, binding snapshot and operation keys permit recovery of unknown creation responses and partially configured drafts. Three creation/binding/limits replay tests pass; workspace lifecycle/stage/note operations also own shared browser leases that survive route replacement and are enforced by every Topbar/security action; success/error, cross-route and overlapping-operation tests pass. Definitive repository create rejection and first-attempt validation rejection return to editable form; uncertain creation outcomes preserve the frozen operation, including subsequent validation errors. Successful persistence is required before every POST; four storage-failure phase tests include created-ID recovery. Complete form/stage/binding/limit validation runs before creation. Draft read/write size limits agree. Delayed local/Supabase credential responses preserve the latest organization; stale Supabase reads cannot restore logged-out credentials. First-attempt pre-create 401/403 rejects also restore editable persisted form, verified after reopening. Uncertain outcomes remain frozen. Successful creation clears local progress. Server records are retained; abort is not rollback.

The current audit register has 39 findings: 12 closed in code, 1 partial, 26 open, including review finding UX-39. Documentation/state local checks pass; final documentation head CI and expected-head PR merge remain publication gates. Durable active/next selection is cleared. Installed all-page/mobile/role acceptance #1191 still requires normal authenticated operator browser access. No dependency, production deployment/service restart, backend auth change, persistent data deletion or hardware/Modbus write.

## Issue #1198 — consolidated UX audit report completed

Focused documentation continuation of #1191 on `commander/1198-ux-audit-report`. At #1198 completion, the report mapped 36 original findings plus two review defects: 8 closed in code, 3 partial, 27 open. #1200 updates the current register above to 39 findings / 12 closed / 1 partial / 26 open. It separates source risks/proposals, component/isolated CI evidence and pending deployed operator acceptance. ID/status/link consistency and markdown format passed. PR #1199 candidate head fc9d190ab0e9611855e9f9ee3c1eab6aaf643d0a passed Core CI / Quality and build / Merge Gate (run 36795257404), at that initial check. A later P2 review identified remaining account actions in SessionsShell and the /lockers placeholder; UX-02/UX-03 are now partial, not closed. PR #1199 is merged; final head c204926c60006abf50baee9d482e3ddaccc6674a passed CI run 36796364371 and both review threads are resolved. This documentation package is complete; current account rollout follow-up is #1200. Parent #1191 remains open for normal authenticated deployed operator acceptance. No production/runtime/hardware changes.

## Issue #1196 — direct Live monitoring completed

PR #1197 is merged. Final head `9b3732deddd46d17598b134d393b9c73384c7dbb` passed **3/3 routed workflows GREEN** (Core CI/Merge Gate, Authenticated Dashboard and Acquisition Scale); all three review threads are resolved. All 22 Dashboard browser scenarios passed. Local checks: 18 Live component tests, 62 Live/domain regressions, typecheck, lint/format and fresh production build. /live opens monitoring; chart-to-channel-selection uses keyboard focus; the visible workspace follows URL; organization changes clear URL input before applying new membership and remounting children.

Browser navigation evidence from the isolated CI artifact: one document load, one latest HTTP request, one WebSocket/maxConcurrent=1, zero acquisition mutations, warm medians 116–247 ms. Existing strict request budgets remain intact because the complete snapshot is reused from the route-persistent cache. These metrics are not deployed operator timings. Production runtime and accepted/deployed baselines are unchanged; full #1191 audit remains access-gated.

## Issue #1194 — verified refrigeration account context completed

PR #1195 is merged after final head `620467ac490505e5307472997b41c3be4acc417e` passed all **5/5 routed workflows GREEN**: Core CI/Merge Gate, Authenticated Dashboard, Refrigeration, Security and Disaster Recovery Browser. The Scheme scope review thread is resolved. Catalog, detail, Scheme and unavailable states share the verified account context; all domain repositories/permissions use the selected membership, organization changes reset retained state, and anonymous users cannot mount the live domain. Static demo bootstrap is removed from live routes.

Local checks: 90 refrigeration tests (three Scheme regressions reproduced before the fix), 5 shared security-hook tests, typecheck/lint/format, production build and state validation. Accepted/deployed baselines and hardware remain unchanged. Full audit #1191 remains open.

## Issue #1192 — truthful shared header completed

PR #1193 final head `3e429dce3c45845765aecb813e90e8c12fa37782` passed all **5/5 routed workflows GREEN**, including Core CI/Merge Gate, Authenticated Dashboard, Alerts, Reports and Nodes Browser Acceptance. Both review threads are resolved. The shared header removes inert search/calendar controls, fabricated badge/account defaults, exposes mobile actions and respects visual Tab order. Sidebar matching uses path boundaries. Local evidence includes 9 focused tests, 38 Dashboard regressions, TypeScript/ESLint/Prettier, production build and eight Chromium width/membership cases with sequential Tab checks.

GitHub records #1193 merged and #1192 completed; source/merge observations are timestamped in the checkpoint. Accepted/deployed product baselines and production runtime are unchanged. Full audit #1191 remains open; current follow-up is #1194. Mandatory container exception review remains due **2026-10-02**.

## Issue #1187 — post-React 19.3 canonical state reconciliation

Issue #1187 is a canonical state-only reconciliation after completed Issue #1184 / PR #1186. GitHub records final PR head `ab9e84817d9f782e48777238764de16cb50547a2`; the timestamped GitHub observation records the squash merge, and Issue #1184 is closed completed. The final exact-head matrix is **11/11 GREEN**. Authenticated Dashboard attempt 1 had one Playwright checkbox timing timeout in `equipment-multi-axis-chart.production.e2e.ts` with 19/20 tests passing; the unchanged final head passed the same workflow on attempt 2, matching the already-GREEN previous product head and confirming a same-head timing flake rather than a React regression.

Durable execution intent is now cleared: `active_work_package=null` and `next_work_package=null`. The backlog audit immediately before opening this state-only Issue found **11 open Issues, 0 independent Ready, 0 independent In-Progress, and 0 open Pull Requests**. #1064 remains blocked because its only live shadow acceptance was rejected by external Codex capacity and no successful one-shot worker evidence exists. The next mandatory fail-closed container exception review remains **2026-10-02**.

Accepted/deployed product baselines, production runtime, telemetry/acquisition configuration, persistent data, named volumes and hardware state are unchanged. No service restart, production/site cutover, Modbus write or hardware write occurred.

## Issue #1184 — React 19.3 compatibility upgrade completed

The coordinated React/React DOM `19.2.8 → 19.3.0` Work Package is repository-complete. PR #1186 final head `ab9e84817d9f782e48777238764de16cb50547a2` passed all 11 routed workflows after the same-head Dashboard rerun above; both P2 review threads were resolved, production `npm audit --omit=dev --audit-level=high` reported zero vulnerabilities, and Offline Bundle proved disconnected startup plus update/rollback persistent-data preservation. PR #1186 squash-merged and GitHub closed #1184 completed; the exact merge SHA remains a timestamped GitHub observation rather than a durable invariant.

The accepted repository graph is React/React DOM `19.3.0`, lockfile `@types/react 19.3.0`, `@types/react-dom 19.3.0`, and scheduler `0.28.0`. Rollback authority remains parent `0db96b61db6be86a7f7c84c65e1e5ef1b28956c2` with React/React DOM `19.2.8`; rollback is manifest/lock + immutable Dashboard artifact restoration only and requires no database or named-volume mutation. No production deployment/cutover occurred.

## Issue #1183 — historical backlog selection that led to #1184

A GitHub audit on 2026-09-27 found **13 open Issues and 0 open Pull Requests**. At that snapshot, stale split React 19.3 Dependabot PRs #1007/#1009 were closed unmerged and focused Issue #1184 became the single independent Ready software Work Package for the coordinated React/React DOM `19.2.8 → 19.3.0` upgrade. This section is historical only: #1184 has since completed through PR #1186, and the current durable execution intent is the #1187 state above with `active_work_package=null` and `next_work_package=null`.

The #1183 planning step did not change accepted/deployed baselines, production runtime, telemetry/acquisition, persistent data, named volumes, hardware or Modbus state. Its former `next_work_package=#1184` selection is superseded by the completed #1184 reconciliation recorded above.

## Maintenance chain #1178 / #1180 / #1177 completed

The software-only maintenance chain is repository-complete. Issue #1178 / PR #1100 upgraded Next.js from `16.3.4` to patched `16.3.6`; exact head `35fe7761431aa41ce118e64fd3e2aa9ca4c393ac` passed the full 11-workflow matrix and GitHub records the PR as merged. Issue #1180 / PR #1102 refreshed the bounded development-quality patch/minor group; exact head `02e6e58c255aea65105916ae461ea216b7ead728` passed the full matrix after a same-head rerun confirmed one Dashboard WebSocket timing failure as flaky, and GitHub records the PR as merged. Issue #1177 / PR #1101 refreshed root `@types/node` from `22.20.1` to `22.20.4`; exact head `c34863e393a80334e92c484d648fe11ced42e1cf` passed all 11 routed workflows, including disconnected Offline Bundle update/rollback persistence proof, and GitHub records the PR as merged.

These maintenance merges did not change accepted/deployed product baselines, production runtime, telemetry/acquisition configuration, persistent data, named volumes, hardware state or Modbus state. Canonical `ACTIVE_SPRINT.json` remains intentionally `active_work_package=null` / `next_work_package=null`. Fresh backlog audit after #1177 found no independent software Work Package in Ready/In-Progress state; remaining open work is hardware-, approval-, recovery-acceptance-, or compatibility-gated. The next mandatory planned software/security boundary remains the fail-closed container exception review on **2026-10-02**.

## Current Sprint

### Chart audit #1162 follow-up cycle completed

The chart audit follow-up cycle **#1163–#1167 is repository-complete**. The final policy PR #1172 exact head `18bc3f87810fe2484a6ca5770956d20aa191ba21` passed **4/4 routed workflows GREEN**: Core CI / Quality and build / NEXOLAB Merge Gate (`36181570097`), Authenticated Dashboard Acceptance (`36181570092`), Refrigeration Browser Acceptance (`36181570102`) and Disaster Recovery Browser (`36181570105`). It squash-merged to `main` as `2e8cd7c1a8bd73ae5700aa66a4de767d43fc4a4c`; GitHub #1167 is closed completed.

The accepted chart contract now includes: non-animated Live rolling refresh (#1163), reset-zoom preserving Live Follow (#1164), shared Refrigeration Exact Inspector cursor (#1165), animation-frame-coalesced hover inspection (#1166), and one benchmark-backed **240-point per logical series** policy (#1167). Current point-budget surface exceptions are empty; only minimum truth-preserving overflow for required continuity boundaries/pinned evidence is permitted. No production runtime/deployment/cutover, telemetry/acquisition mutation, Modbus/controller write or hardware write occurred across the audit follow-ups. Active and next software Work Package selection are cleared pending fresh backlog re-audit.

### Issue #1167 — canonical chart point-budget policy completed and merged

PR #1172 exact head `18bc3f87810fe2484a6ca5770956d20aa191ba21` passed all four routed workflows GREEN and merged as `2e8cd7c1a8bd73ae5700aa66a4de767d43fc4a4c`. Raspberry Pi ARM64 paired benchmarks supported 240 points per series over 360: 1-series median **34.3 vs 38.5 ms**, 4-series **72.8 vs 85.0 ms**, 8-series **113.0 vs 147.0 ms**. Local evidence remained GREEN at **78/78 focused tests**, **137/137 broader chart regressions**, State Model **28 PASS / 1 expected skip**, TypeScript, ESLint, Prettier, validator, `git diff --check` and full Next.js/Turbopack production build.

### Issue #1166 — shared chart hover-path coalescing completed and merged

PR #1171 exact head `4c0059a878f3838bcaeb3468cf63e16e78e6f23e` passed both routed workflows GREEN: Core CI / Quality and build / NEXOLAB Merge Gate (`36172897733`) and Authenticated Dashboard Acceptance (`36172897763`). It squash-merged to `main` as `3f5efcfc2ab2fdd09820278187df2d604e5c94af`; GitHub #1166 is closed completed. The accepted shared ECharts adapter coalesces raw pointer inspection to at most one committed cursor update per animation frame while preserving gap/cadence truth, keyboard inspection and renderer lifecycle. ARM64 before/after evidence remained **1200 events → 1200 callbacks, 248.6 ms median / 351.0 ms p95** versus **bounded frame commits, 196.7 ms median / 294.7 ms p95**. No production runtime, telemetry/acquisition, Modbus/controller or hardware mutation occurred.

### Issue #1165 — Refrigeration shared Exact Inspector cursor completed and merged

PR #1170 exact head `fc3d34d8e23387dbe93ac3dda4f77b42d176dd32` passed **3/3 routed workflows GREEN**: Core CI / NEXOLAB Merge Gate (`36165029490`), Refrigeration Browser Acceptance (`36165029479`) and Disaster Recovery Browser (`36165029513`). It merged to `main` as `46c54adbcd2118da57b31ac1bb055616cc4afb6d`; GitHub #1165 is closed completed. Temperature and compressor-speed controller charts now share one range-scoped cursor timestamp while deriving their own Exact Inspector values.

### Issue #1164 — Live Follow reset semantics completed and merged

PR #1169 exact head `ea12fc99b4fa4bfa2ad7104fe9cdf51f1cf268cc` passed Core CI / NEXOLAB Merge Gate and Authenticated Dashboard Acceptance and merged to `main` as `275dafc485372bf34a22842dc3657bcbb3703e25`. Reset Zoom restores/keeps `Live Follow`, while manual zoom/pan still switches to `Paused view`; reset does not trigger a history request. No production/runtime, acquisition, Modbus/controller or hardware mutation occurred.

### Issue #1163 — Live Data animated redraw / hover flicker fix completed and merged

Issue #1163 is repository-complete. PR #1168 exact head `24e2e001a8e4f2527d84710c77cc6b4bcfa8a2e7` passed **2/2 routed workflows GREEN**: Core CI / Quality and build / NEXOLAB Merge Gate (`36147315340`) and Authenticated Dashboard Acceptance (`36147315494`). It merged to `main` as `697da8146f32dee72468572436c96297be14138c`; GitHub #1163 is closed completed.

The accepted fix adds the canonical `reducedMotion` contract to Live Data. Raspberry Pi Chromium A/B showed animation-ON Canvas changing across all 24 sampled frames, while reduced-motion stabilized after the first frame with no zero/blank frames. Local pre-merge evidence included **14/14 targeted chart tests** and **79/79 broader chart regressions**. No production runtime, persistent-data, acquisition, Modbus/controller or hardware mutation occurred.

### Issue #1160 — post-#1156 canonical state reconciliation

Issue #1160 records the completed #1156 lifecycle into State Model v2 only. PR #1157 exact head `e9c519ba41d4662e7ff5d3c92e1948c16a8b2631` passed all routed workflows GREEN and merged to `main` as `adbd3391840de8fe1a5b83d59a8d0a26a25d2247`. Active and next Work Package selection are cleared after this reconciliation candidate; production baselines, hardware blockers and the separate VersityGW production migration/cutover gate remain unchanged.

### Issue #1156 — fresh 92-HIGH container exception revalidation completed and merged

Issue #1156 is repository/security-complete. PR #1157 exact head `e9c519ba41d4662e7ff5d3c92e1948c16a8b2631` passed **all routed workflows GREEN**: Core CI/Quality and build/NEXOLAB Merge Gate `36128045345`, Container Supply Chain `36128045288`, and Telemetry Service `36128045287`. PR #1157 merged to `main` as `adbd3391840de8fe1a5b83d59a8d0a26a25d2247`; GitHub #1156 is closed completed.

Fresh exact-head evidence retained the same **92 HIGH / 0 CRITICAL** exact image/package/CVE tuples: Device Agent 22, Telemetry Service 48, Telegram Gateway 22, with MQTT Dynamic Security and VersityGW object-storage at zero HIGH/CRITICAL. The fresh tuple set and registry match 1:1 with SHA-256 `6f38696e08354c9ad505964ec4df82d61bca23b12f4af9e934158bc9be1d394e`; stale registry tuples, unmatched fresh tuples and HIGH findings with a non-empty Trivy `FixedVersion` are all zero. Current Debian/upstream status and current runtime reachability were revalidated. The `CVE-2026-78409` Debian/Red Hat affected-version disagreement remains explicit rather than being treated as a fix.

All 92 decisions remain exact and owner-bound only through **2026-10-02**. No tuple, wildcard, package-family or CRITICAL exception was added; no severity threshold changed. That date is the next mandatory fail-closed revalidation boundary, not permanent acceptance. No production/runtime deployment, persistent-data or named-volume mutation, Modbus/controller write or hardware write occurred in #1156.

### Issue #1154 — post-#1106 canonical state reconciliation

Issue #1154 records the completed #1106 lifecycle into State Model v2 only. PR #1107 exact head `a231169f0269a441fac4fc1f05da39097e4adfa3` passed all routed workflows GREEN and merged to `main` as `3dae37d6a18eba08fa99960fa07ba8d0f3949f2f`. Active and next Work Package selection are cleared before the separate fresh HIGH-exception review is formalized. Production baselines, hardware blockers and the separate VersityGW production migration/cutover gate remain unchanged.

### Issue #1106 — container expiry discovery gate completed and merged

Issue #1106 is repository-complete. PR #1107 exact head `a231169f0269a441fac4fc1f05da39097e4adfa3` passed **all routed workflows GREEN**: Core CI/Quality and build/NEXOLAB Merge Gate, Container Supply Chain and Telemetry Service. PR #1107 merged to `main` as `3dae37d6a18eba08fa99960fa07ba8d0f3949f2f`; GitHub #1106 is closed completed.

The accepted Container Supply Chain sequence is now `inventory → evidence → policy → aggregate/publish`: five exact-commit images can build, emit SBOM/Trivy evidence and upload raw candidate artifacts before the current exception registry is accepted. The policy job then validates expiry/staleness and evaluates every fresh report; aggregate/publish remain downstream of policy success. Exact-head evidence proved all five build/scan jobs, vulnerability policy over fresh reports and aggregate manifest GREEN; PR publishing remained correctly skipped.

The CI routing correction did **not** weaken fail-closed classification. The two workflow-contract assertions were consolidated into the canonical supply-chain policy test, yielding `unknown_files=[]`, `fail_closed=false`, and required external workflows `[Container Supply Chain]`. Local evidence is GREEN: supply-chain validator PASS, **101/101 focused tests**, State Model **28 PASS / 1 expected skip**, changed-file Prettier PASS and `git diff --check` PASS. No vulnerability exception was extended or accepted by #1106, no severity threshold changed, and no production/runtime, Modbus or hardware mutation occurred.

### Issue #1152 — post-#1140 canonical state reconciliation

Issue #1152 records the completed #1140 lifecycle into State Model v2 only. PR #1141 exact head `58d5ccf21f8c5300b16197bf464b3d031d353b4d` passed all five routed workflows GREEN and merged to `main` as `2342cf19995c9860328327f44e95baafb81d009d`. The active Work Package selection is cleared; no next software Work Package is asserted until the open backlog is re-audited against current `main`. Production baselines, hardware blockers and the separate VersityGW migration/cutover gate remain unchanged.

### Issue #1140 — discovery-only controller onboarding completed and merged

Issue #1140 is repository-complete. PR #1141 exact head `58d5ccf21f8c5300b16197bf464b3d031d353b4d` passed **5/5 required workflows GREEN**: Core CI/Quality and build/NEXOLAB Merge Gate, Authenticated Dashboard Acceptance, Refrigeration Browser Acceptance, Security Browser Acceptance and Disaster Recovery Browser. PR #1141 merged to `main` as `2342cf19995c9860328327f44e95baafb81d009d`; GitHub #1140 is closed completed.

The completed operator flow lets an `activation_supported=false` controller such as Danfoss AK-CC25 Pro run the existing bounded read-only preflight, persist as `verified`, appear in Equipment Registry and show its selected showcase association as `Перевірено · моніторинг вимкнено`. Existing Embraco active binding remains authoritative. No Device Agent acquisition activation, scheduled Danfoss polling, fabricated live telemetry, Modbus/controller write, hardware write, service restart or production cutover was introduced.

Local post-main verification remained GREEN at **28/28 focused tests**, changed-file Prettier, ESLint, TypeScript, State Model v2 and `git diff --check`; earlier feature evidence remains **33/33 focused**, **153 files / 786 tests**, and production `next build --webpack` GREEN. The two final CI corrections changed only deterministic E2E fixture assumptions: the `REG-REF-ACTIVE` keyboard row was disambiguated from the new `akcc25:35` asset, and the independent Embraco draft scenario was moved to unassociated `REG-REF-MAINT`.

### Issue #1146 — VersityGW local object-storage replacement completed and merged

Issue #1146 is repository-complete. PR #1149 exact head `53d8ca842ce043a85cccacd5e435ed996d8c0e0d` passed **21/21 required workflows GREEN**, including Core CI/NEXOLAB Merge Gate, Container Supply Chain, Telemetry Service, Offline Auth Acceptance, Disaster Recovery gates, browser acceptances and Offline Bundle. PR #1149 merged to `main` as `a696a83efe096c82c3f66a4368c0d5a4da12dccd`; GitHub #1146 is completed.

The accepted repository implementation is VersityGW `v1.8.0` with local POSIX storage, the compatibility service name `minio`, a separate `object-storage-versitygw-data` volume, repository-owned S3 tooling, and fail-closed protection against mounting legacy MinIO internal data as VersityGW data. Exact-head Refrigeration Browser acceptance is **6/6 GREEN**; the earlier local RFX-10 signal-binding failure was transient/baseline rather than a #1146 product regression. Fresh amd64/arm64 security evidence remains **0 HIGH / 0 CRITICAL**.

Offline Bundle run `36064735431` passed clean-host transfer, disconnected startup with pull disabled, blocked container egress, update/rollback persistent-data preservation and final disconnected evidence. Post-merge push verification observed 10 workflows with no failure, cancellation or in-progress result. No production object-data migration/cutover, production runtime restart, persistent-volume deletion, Modbus write or hardware write occurred. Production object-storage migration remains a separate explicit Product Owner gate.

### Issue #1143 — object-storage architecture decision completed

GitHub #1143 is closed completed. Explicit Product Owner approval selected **VersityGW v1.8.0** after the non-production PoC proved official amd64/arm64 checksums, Apache-2.0 local POSIX operation, 0 HIGH / 0 CRITICAL scans, and real ARM64 S3 compatibility. The former architecture hard blocker is cleared; implementation authority is #1146. Production migration/cutover remains separately gated.

### Issue #1142 — legacy MinIO reconstruction path superseded

GitHub #1142 is closed `not_planned` with `status:superseded`. The withdrawn MinIO Community registry problem was real and exact old binaries were reproducibly reconstructable, but current security scans made that path non-releasable. No CRITICAL exception or security-gate weakening was accepted. #1146 is now the focused replacement implementation.

### Issue #1144 — durable blocker-state reconciliation completed

PR #1145 previously recorded the pre-decision hard blocker on main. That state is now superseded by the explicit Product Owner decision and active #1146 implementation; accepted/deployed production baselines remain unchanged.

### Issue #1136 — Waveshare dedicated LOCAL_LAN humidity acquisition software completed

A focused software candidate now wires the merged Waveshare 8AI read-only driver into the LOCAL_LAN deployment contract without changing production. The candidate reserves `rs485-waveshare` for stable FTDI `A10Q2QYX`, Unit `1`, `9600 8N1`, exposes explicit disabled-by-default `WAVESHARE_8AI_UNIT_IDS` + `WAVESHARE_8AI_BUS_ID` Compose inputs, and documents all eight raw `analog.input` channels. SDM120 remains independently pinned to `rs485-sdm120`, so the shared Modbus Unit `1` is valid because unit identity is bus-scoped. Mode `3` is represented as the evidence-backed raw current domain `4000..20000 uA`; humidity channel identity and engineering endpoints are intentionally unresolved until physical evidence is available.

Local verification is GREEN: focused Waveshare/topology/deployment tests **56/56**, full Device Agent **327/327**, acquisition-scale acceptance **46/46**, Python compile, JSON/YAML parse and `git diff --check`. A sanitized four-bus Compose render also passed with separate SDM120 and Waveshare Unit `1` paths and `dual_bus_main.py`. Implementation commit `342e352a9f86cd76acae4777aeccca92450d4b21` built ARM64 candidate image `sha256:b0d5d0f4471fd470de34cd4453b1b86891947da0ec26bea4404acd32006f2ea2`; an isolated `--network none` container smoke decoded mode `3` input `12000` as `12000 uA`. Production remains unchanged and Waveshare scheduled polling remains OFF. No Modbus write, hardware write, production restart/cutover, persistent-data deletion or named-volume deletion occurred. The first exact-head Core run `35895333537` exposed one CI-registration mismatch rather than a product failure: the new `config/edge/*-readonly-profile.yaml` surface failed closed as unknown, so Core required Refrigeration Browser Acceptance while that workflow did not register. The focused correction registers read-only edge profiles as Device Agent / Edge-image configuration, adds matching Edge-image trigger plus read-only safety validation, and preserves unknown neighboring paths as fail-closed. Focused CI routing/trigger tests are **61/61 PASS**. Exact head `bc132b99aa37f2eaebc52edce4fedc0d37bedebf` then passed all routed gates, including Core CI/NEXOLAB Merge Gate `35903586184`, Offline Bundle `35903586272`, Edge image `35903586214`, Container Supply Chain `35903586289`, Authenticated Dashboard `35903586434`, Refrigeration Browser `35903586179`, Telemetry service `35903586413`, Device Agent Fleet `35903586195`, MQTT TLS Fleet `35903586314`, Disaster Recovery TLS Fleet `35903586333`, and Telegram Gateway `35903586197`. PR #1137 squash-merged to `main` as `082662657671f9dcd05b493598798708847856a4`; GitHub closed #1136 completed. Production remains unchanged and Waveshare scheduled polling remains OFF. Humidity hardware acceptance remains blocked under #1125 until the Product Owner changes the physical 4–20 mA jumper/channel setup and read-only evidence confirms mode 3, live current, channel identity and the transmitter engineering range.

### Issue #1134 — post-#1127 state reconciliation complete

PR #1129 merged the generic read-only Waveshare 8AI Device Agent acquisition Work Package to `main` as `bb34cffa296bf7e6bf8a1f61b7b4fd7e85a9cb83`; GitHub closed #1127. Issue #1134 reconciles that observed merge into canonical State Model v2 only, clears the stale active selection, and leaves no fabricated Ready Work Package. No product/runtime, dependency, deployment, Modbus, hardware or persistent-data behavior changes belong to #1134.

### Issue #1127 — Waveshare 8AI read-only Device Agent driver completed and merged

The generic `Waveshare Modbus RTU Analog Input 8CH (B) V3` read-only driver is repository-complete. It exposes eight channels, uses FC03 only for per-channel mode and FC04 only for input data, preserves raw uint16/mode provenance, and keeps `%RH`, pressure and Rheonik engineering semantics outside the hardware driver under Instrument/Signal plus `analog-scaling/v1`. Canonical telemetry remains `analog.input`; no write-function path was introduced.

Exact head `71228281bb75c587583478c52c9e340d1d5d7887` passed local **325/325 Device Agent tests**, **46/46** acquisition-scale assertions, recorded-frame regression, compile/state/diff checks, plus all routed GitHub gates: Container Supply Chain `35870566784`, Core CI/NEXOLAB Merge Gate `35870566817`, Offline Bundle `35870566773`, Acquisition Scale `35870566767`, Authenticated Dashboard `35870566903`, Device Agent Fleet `35870566837`, MQTT TLS Fleet `35870566841`, Disaster Recovery TLS Fleet `35870566774`, and Edge image `35870566824`. PR #1129 squash-merged as `bb34cffa296bf7e6bf8a1f61b7b4fd7e85a9cb83`; #1127 is closed completed. Production Waveshare polling was not activated. #1125 remains hardware/electrical blocked and #1126 remains physically blocked. No Modbus write, hardware write, production deployment/cutover, persistent-data deletion or named-volume deletion occurred.

### Issue #1132 — post-#1130 state reconciliation complete

PR #1131 merged the focused CVE-2026-93990 security repair to `main` as `f242c6614393486b00029b3ca3dc5fbe20acffad`; GitHub closed #1130. Issue #1132 reconciles that observed merge into canonical State Model v2 only, clears the stale security-interrupt selection, and restores #1127 as the next Ready Work Package. No product/runtime, dependency, security-policy, deployment or hardware behavior changes belong to #1132.

### Issue #1130 — Expat CVE-2026-93990 security interrupt completed and merged

Fresh Container Supply Chain discovery from PR #1129 found the new HIGH `libexpat1 2.8.3-1~deb13u1 / CVE-2026-93990` tuple in exactly Device Agent and Telegram Gateway. The focused #1130 disposition adds only those two owner-bound HIGH entries through the existing 2026-09-29 review boundary after a current-source audit found no XML/pyexpat/Expat/ElementTree/SAX/minidom/lxml parser or input path in either affected runtime. No CRITICAL, wildcard, package-family or severity-wide exception was introduced.

Substantive security head `20bc2337fd60cee715768bb1c19cd6f47b27bcee` is GREEN: focused policy tests **36/36**, Container Supply Chain `35867967794`, Telemetry Service `35867967819`, and Core CI / NEXOLAB Merge Gate `35867967858` all passed; review threads are zero. Codex review was unavailable because the service reported its usage limit, so the Team Lead performed the exact-diff review and found no blocking P1/P2. No production deployment/restart, package upgrade, persistent-data mutation, Modbus/controller write, hardware write or named-volume deletion occurred. PR #1131 merged to `main` as `f242c6614393486b00029b3ca3dc5fbe20acffad` and GitHub closed #1130. #1127 was then resumed on this reconciled security baseline, passed its exact-head verification and merged via PR #1129 as `bb34cffa296bf7e6bf8a1f61b7b4fd7e85a9cb83`.

### Issue #1125 — Waveshare 8AI read-only hardware discovery in progress

A new physically installed `Waveshare Modbus RTU Analog Input 8CH (B) V3` is now tracked by #1125. Bounded read-only discovery identified FTDI `A10Q2QYX` as the physical RS-485 path; `A10Q2SI7` did not answer the vendor address/version probes. The module responds as Unit `1` at `9600 8N1`, FC03 UART parameter `0x0001`, and software version raw `210` (`V2.10`). Vendor-defined FC03 mode registers `0x1000..0x1007` all return mode `0`, which is 0–10 V on the `(B)` hardware. Three repeated FC04 reads of channels `0x0000..0x0007` returned all zero with valid CRC. No Modbus or hardware write occurred.

The already-wired humidity transmitter is therefore not yet accepted as a live `%RH` source: the active channel cannot be identified from data and the electrical mode/range is not yet proven. If the installed probe is the planned 4–20 mA variant, the corresponding Waveshare channel requires both current-input jumper position and mode `3`; changing either is intentionally outside the current read-only Work Package and requires explicit hardware/configuration approval. Local raw evidence is retained at `runtime/evidence/waveshare-8ai-discovery-20260923.json`. Generic read-only Waveshare 8AI Device Agent support is now merged via #1127/#1129 without production activation; this hardware/electrical acceptance blocker remains separate.

### Issue #1126 — production `rs485-main` adapter missing

During the #1125 preflight, the live Device Agent was found `unhealthy` because its stable `rs485-main` path `/host/dev/serial/by-id/usb-Silicon_Labs_CP2104_USB_to_UART_Bridge_Controller_0133F090-if00-port0` is physically absent from the host. Scheduled XJP60D and LE-01MP reads repeatedly fail with `ENOENT`; the current runtime must not silently substitute another present adapter. This is tracked separately as critical blocked Issue #1126. Physical reconnect/presence evidence is required before recovery can be accepted. Independent Waveshare discovery used the free FTDI `A10Q2QYX` path and did not open production Embraco or SDM120 buses.

### Issue #1121 — Eastron SDM120M production activation completed

Issue #1117 consumed explicit Product Owner authorization and completed the bounded LOCAL_LAN compatibility cutover. The formal full-stack deployed product/backend authority remains `df368cfa27efa945d59de33de8268898b564a19f`, while accepted full product source remains `8fe975524fe9449b96fedefa4430cb57829a49da`. The active bounded Device Agent and Dashboard compatibility source is now `7db6c8c34c7c94874afe2a3301a2209585795744`; this does not imply deployment of unrelated RFX-10/RFX-11/backend changes.

Production Device Agent now runs image `sha256:4964c1d4a43ec20e1f53962968e26b7a5e802841eead4abf7a7dd5360649dff1` as container `e0935d5168f980af31b731847f89d2160c9a49a8eeed3e68665ba51a88a7a434`. Production topology adds `rs485-sdm120 → FTDI A10Q34QC → Unit 1 → 9600 8N1`. Scheduler acceptance is GREEN at 61 configured targets with 3/3 workers healthy and the capacity model safe. SDM120 has eight active targets; observed normal requests are FC04 only, repeated success counts advance across cadence, and timeout / I/O / protocol / retry counts are all zero. Eight latest SDM120 series are present with `quality=valid`, and PostgreSQL contains eight `eastron-sdm120m` latest rows. Existing LE-01MP runtime state is preserved: Units 200/202/203 continue updating, while Unit 201 remains in its pre-existing inactive/stale state. Edge SQLite `quick_check=ok`.

Dashboard now runs frontend compatibility source `7db6c8c34c7c94874afe2a3301a2209585795744` from `runtime/frontend-releases/7db6c8c34c7c94874afe2a3301a2209585795744-20260922T134803Z` with build ID `Y_SLpdT2dyZiZ5SGk-QZn`; `/energy` returns HTTP 200 and the deployed compiled bundle contains the `SDM120M-1` mapping. Authenticated production Chromium DOM acceptance is now GREEN without screenshots: the Energy table headers are `W1 | W2 | W3 | W4 | SDM120M`, the SDM120 column renders live voltage/current/active-power/frequency values, internal temperature is truthfully `Не підтримується`, all 5/5 meters are selected, no Telemetry connection error is rendered, and the read-only monitoring boundary is present. Authentication used the existing protected inspection socket; credentials/tokens were not printed or persisted after the probe. Pixel/screenshot visual acceptance was intentionally not performed. Full 60-second production cadence acceptance also confirms all eight SDM targets advance with zero communication/consecutive failures, and PostgreSQL `telemetry_latest` contains exactly eight current SDM120 rows with `quality=valid`.

Telemetry Service, PostgreSQL and central MQTT container identities are unchanged across the cutover. Rollback retains prior Device Agent image `sha256:25ba94b454ebe6dd0d22ed7501ea7368141a32507e09e181cc5b33056e1239db`, prior frontend release `runtime/frontend-releases/2296e3070cbebff687418cf1ac161984086bebdb-20260918T184540Z`, the prior production env/unit and a pre-cutover edge SQLite snapshot under the private rollback directory. Runtime evidence is `runtime/evidence/issue-1117-sdm120-cutover-20260922T134803Z`; checksum verification passed. No Modbus write, hardware write, persistent-data deletion or named-volume deletion occurred. Issue #1117 is closed completed.

### Issue #1119 — SDM120 bounded compatibility cutover is prepared; explicit approval required

Issue #1117 has completed pre-cutover preparation without changing the live LOCAL_LAN runtime. Release PR #1118 merged bounded compatibility source `7db6c8c34c7c94874afe2a3301a2209585795744`, whose sole parent is the currently active frontend compatibility source `2296e3070cbebff687418cf1ac161984086bebdb`; that source in turn remains a direct child of formal deployed product/backend authority `df368cfa27efa945d59de33de8268898b564a19f`. The candidate differs from `2296e307...` by exactly 44 files: 43 SDM120 files are byte-identical to accepted #1105 merge `8fe975524fe9449b96fedefa4430cb57829a49da`, plus one compatibility-verification workflow. Package manifests remain unchanged. Dedicated push and pull-request compatibility runs are GREEN.

The exact ARM64 Device Agent candidate is image `sha256:4964c1d4a43ec20e1f53962968e26b7a5e802841eead4abf7a7dd5360649dff1`. Compatibility-context Device Agent tests are 122/122 PASS, RS-485 discovery 10/10 PASS, acquisition-scale acceptance PASS, and an isolated full Agent runtime reports `status=ok`, MQTT connected, queue `0`, no error and cleanup PASS without production mounts/networks. The exact candidate image also passed real read-only hardware evidence on FTDI `A10Q34QC`, Unit `1`, `9600 8N1`: `232.0 V`, `49.99 Hz`, `0.039 kWh`, using only FC04 reads at addresses 0, 70 and 72. No Modbus write or hardware write occurred.

The exact ARM64 frontend candidate has build ID `Y_SLpdT2dyZiZ5SGk-QZn` and artifact SHA-256 `d73ec2b840b01733a7761b8b555e1b62c4e12b574ea2a0db5a115acd62e32fb6`. Artifact checksum/public contract, Energy tests 28/28, Prettier, ESLint, TypeScript, production build and isolated `/`, `/login`, `/energy`, `/settings` HTTP 200 are GREEN. A sanitized candidate Compose render adds only `rs485-sdm120 → A10Q34QC → Unit 1 → 9600 8N1` with `SDM120_UNIT_IDS=1` and `SDM120_BUS_ID=rs485-sdm120`; existing buses, groups, mounts, volume and networks remain unchanged. The temporary secret-bearing env copy was deleted after render.

Production remains unchanged: Device Agent container `4024fccd...` still runs image `sha256:25ba94b4...`; active frontend remains `2296e307...` / build `fveOqzLHugE-KZ4RRBogM`; Telemetry, PostgreSQL and central MQTT container identities are unchanged; Dashboard and Telemetry return HTTP 200; Device Agent is healthy with MQTT connected and queue `0`; SDM120 scheduled production polling remains OFF and A10Q34QC is free outside bounded probes. Evidence is `runtime/evidence/issue-1117-sdm120-precutover-20260922T163357+0300`. The only remaining gate is explicit Product Owner authorization for the bounded #1117 production cutover.

### Issue #1104 — Eastron SDM120M dedicated-bus integration merged; production activation separate

Issue #1104 implements the physically connected Eastron SDM120M as the fifth Energy source without changing the deployed LOCAL_LAN runtime. Real read-only hardware evidence identifies stable FTDI `A10Q34QC`, Modbus Unit `1`, `9600 8N1`; FC04 evidence confirms voltage `227.784 V`, frequency `50.037 Hz` and Import Active Energy `0.039 kWh`. No Modbus or hardware write occurred.

Product implementation `b7f0f9372412175005564efa847e1ec43a3bb83d` adds strict FC04 support, IEEE-754 Float32 MSW-first decoding, the `sdm120` acquisition family, persisted registry/scheduler/cadence routing, dedicated-bus configuration authority, scanner false-positive repair and heterogeneous Energy UI support. Follow-up fix `5ce49587115d86d1ac80eec64a3531048565b8e0` makes Modbus Unit identity bus-scoped and adds explicit `SDM120_BUS_ID`, so Unit `1` on the dedicated SDM120 bus cannot collide with Unit `1` on another physical segment. W1–W4 remain preserved; SDM120M appears as equipment `SDM120M-1`, source `eastron-sdm120m`, and nonexistent `temperature.internal` is explicitly unsupported rather than fabricated.

The six PR #1105 review findings are addressed as one bounded correction set. Fresh-registry SDM enrollment now defers until the configured dedicated bus resolver is available; non-finite SDM Float32 payloads become handled read failures instead of terminating a bus worker; commissioning ownership and enrollment are bus-scoped for duplicate Unit IDs; Energy cadence authority includes both LE-01MP and SDM120; SDM polling requires both `SDM120_BUS_ID` and explicit `RS485_BUS_CONFIG_JSON`; and Energy Live/Stale state uses persisted cadence tolerance instead of a fixed 30-second threshold.

Targeted verification is GREEN after one localized regression correction: the Python review matrix produced 68 PASS with one early fail-closed expectation mismatch, then the five directly affected identity/enrollment regressions passed 5/5 after the guard was tightened; SDM120 and commissioning-preflight tests were already GREEN. Energy Vitest is 24/24 PASS, TypeScript PASS, ESLint PASS, Prettier applied to the three drifted TS files, Python compile PASS, and `git diff --check` PASS.

The first exact-head review-fix CI on `933fc5fe8af95b29293c000d2804543805fd8ffd` proved RS485 tools, Edge image, Acquisition Scale, Device Agent Fleet, Telemetry service, MQTT TLS Fleet, Disaster Recovery TLS Fleet and Container Supply Chain GREEN. Authenticated Dashboard alone failed 19/20 because the Settings acceptance helper called `isVisible()` immediately after `page.reload()`; during hydration it falsely chose the mobile selector on a desktop viewport and waited until the 180-second test timeout. The retained Playwright trace confirms this control-flow race. The helper now waits for either desktop navigation or the mobile selector to become visible before choosing the correct control. Prettier, ESLint, TypeScript and `git diff --check` pass for that correction. Production polling remains fail-closed. Exact head `c39d174b111bd3541dbe5cba4e109322ab92b031` then passed the complete required matrix 11/11 (Core/Merge Gate, Authenticated Dashboard, Offline Bundle, Telemetry service, Edge image, Acquisition Scale, Device Agent Fleet, MQTT TLS Fleet, Disaster Recovery TLS Fleet, Container Supply Chain and RS485 tools). Post-CI review identified four additional correctness gaps: the default `adaptive_main.py` entrypoint could still route SDM through legacy `SERIAL_DEVICE`; explicit discovery discarded the responsive bus when enrolling XJP devices; workspace-wide Energy freshness still used the fixed 30-second threshold; and the README SDM example omitted mandatory topology variables. The bounded correction set now rejects SDM on the non-topology-aware entrypoint, passes the discovered bus resolver into enrollment, applies cadence authority to page status/fresh samples, and documents a complete dedicated-bus configuration. Targeted verification: Python 3/3 PASS, Energy hook 13/13 PASS, cadence authority 6/6 PASS, Prettier/ESLint/TypeScript/Python compile/diff check PASS. Post-CI review then identified one final rollback lifecycle gap: persisted SDM targets remained `active` after runtime opt-out even though the SDM device was already `reserve`. Scheduler eligibility was already fail-closed because device lifecycle is authoritative, and topology already permits inactive inventory without the removed physical bus, but the persisted target state was misleading. The final correction reconciles both SDM device and all SDM targets to `reserve` on opt-out and restores both to `active` on re-enable. Targeted rollback verification is 2/2 PASS, including startup with the dedicated SDM runtime bus removed; Python compile and `git diff --check` PASS. Final exact head `7f78ea1a7c51ccf9fefb9fb86509b6a43f861728` passed all 11 required workflows: Core/NEXOLAB Merge Gate `35727525150`, Authenticated Dashboard `35727525125`, Offline Bundle `35727525358`, Telemetry service `35727525046`, Edge image `35727525097`, Acquisition Scale `35727525072`, Device Agent Fleet `35727525153`, MQTT TLS Fleet `35727525110`, Disaster Recovery TLS Fleet `35727525170`, Container Supply Chain `35727525148`, and RS485 tools `35727525157`. PR #1105 squash-merged to `main` as `8fe975524fe9449b96fedefa4430cb57829a49da`; GitHub closed #1104 completed. The accepted software/product source is now `8fe97552`, while deployed LOCAL_LAN production remains unchanged at `df368cfa27efa945d59de33de8268898b564a19f`. SDM120 production polling remains disabled by default; activation is a separate bounded cutover requiring explicit Product Owner approval.

### Issue #1113 — RS-485/acquisition CI routing repair merged

Issue #1113 / PR #1114 is complete. Final exact head `a08c1f23752a23255f740c2b1a3bf3fafa08b33f` passed Core/NEXOLAB Merge Gate `35716499718`, Authenticated Dashboard `35716499728`, Refrigeration Browser `35716499753`, Offline Bundle `35716499721`, Telegram Gateway `35716499747` and Edge image `35716499730`; PR #1114 squash-merged to `main` as `08fe019af3c062a03d9f1876f059ac832b6b0d73`, and GitHub closed #1113 completed.

The classifier now keeps established register-map, RS-485 registry, acquisition-scale runner and `tools/rs485_discovery/**` paths known without unrelated Refrigeration Browser routing. Standalone register-map/registry changes require **Edge image**, `scripts/run-acquisition-scale-acceptance.py` requires **Acquisition Scale Acceptance**, and `tools/rs485_discovery/**` requires **RS485 tools**; missing specialized workflow registration therefore fails the exact-head Merge Gate. Unknown neighboring config/script/tool paths remain fail-closed. No production/runtime deployment, Modbus/controller write or hardware write occurred.

### Issue #1111 — #1108 post-merge security state reconciliation

Issue #1108 / PR #1110 completed the fresh 2026-09-22 container HIGH revalidation and merged to `main` as `ecaf200e0c3b92b7596cd5191276e2c283042edf`. Verified PR head `0f9e3a088e9ac541929d0929ce9dda3c368b0a77` passed Container Supply Chain `35705373349`, Core CI / NEXOLAB Merge Gate `35705373342`, and Telemetry Service `35705373383`. Fresh evidence reconciled 90 exact HIGH / 0 CRITICAL findings; retained exact owner-bound decisions expire 2026-09-29. The prior 2026-09-21 maintenance action is completed and the next mandatory fail-closed review is scheduled for 2026-09-29. No product/runtime deployment, Modbus/controller write, hardware write, persistent-data deletion or named-volume deletion occurred.

### Issue #1099 — Project Control Center runtime identity contract repository-side complete

Issue #1099 / PR #1098 completed the software-only repository Work Package for a safe read-only Dashboard runtime identity contract. The endpoint exposes exactly the six allowlisted fields schema/service/source commit/build ID/deployment timestamp/identity source; unknown manifest properties are stripped before the unauthenticated response. It adds no write/control path and does not expose credentials, environment values, filesystem paths or telemetry payloads.

Raspberry Pi runtime identity uses an atomic activation manifest outside immutable frontend release directories. The endpoint validates that authority against the actual running release source and `.next/BUILD_ID`; stale, mismatched, or missing-build authority fails closed to release-directory source identity with `deployed_at=null`. Rollback refreshes the authority from the restored Dashboard WorkingDirectory, or clears it if trustworthy rollback identity cannot be established. Offline/container Dashboard images and official frontend release artifacts receive the exact source commit and preserve build identity with `deployed_at=null`, keeping image build distinct from site activation.

Verification on `nexolab-edge-01` uses Node 22.23.1: Prettier PASS, runtime identity Vitest 5/5 PASS, ESLint PASS, TypeScript PASS, Raspberry frontend deployment contract 13/13 PASS, offline workflow contract 14/14 PASS, shell syntax PASS and `git diff --check` PASS. Verified substantive head `1588538469e4d384483f34f3a27d5faed2b7a16c` passed CI, Offline Bundle and Telemetry service exact-head workflows; all review threads were resolved before completion. Production LOCAL_LAN remains unchanged: no production/site cutover, Modbus/controller write, hardware write, persistent-data deletion or named-volume deletion is authorized or implied.

### Issue #1096 — RFX-12 frontend-only production overlay accepted

Issue #1094 completed the Product Owner-approved dashboard-only production cutover. The formal LOCAL_LAN deployed product/backend source remains `df368cfa27efa945d59de33de8268898b564a19f`; the active Dashboard now runs frontend compatibility source `2296e3070cbebff687418cf1ac161984086bebdb` with build ID `fveOqzLHugE-KZ4RRBogM`. The active release is `runtime/frontend-releases/2296e3070cbebff687418cf1ac161984086bebdb-20260918T184540Z`, while `runtime/frontend-releases/df368cfa27efa945d59de33de8268898b564a19f-20260918T050734Z` remains retained as the immediate frontend rollback target.

Runtime evidence is `runtime/evidence/issue-1094-rfx12-cutover-20260918T184540Z`. Dashboard HTTP, Telemetry readiness and Device Agent health are GREEN; Device Agent remains `status=ok`, MQTT connected and queue depth 0. Device Agent, Telemetry Service, PostgreSQL and central MQTT container identities were unchanged across the cutover. No backend/database/edge recreation occurred.

Authenticated real Chromium acceptance passed at 360, 1440 and 1920 px: the Overview temperature workspace is full width, “Потребує уваги” is below it, infrastructure is below the attention block, and there is no horizontal overflow. No screenshot was required or created.

No Modbus/controller write, hardware write, persistent-data deletion or named-volume deletion occurred. RFX-10/RFX-11 backend/runtime work is not implied deployed by this frontend overlay. The Ready queue remains empty after #1096; existing hardware/recovery/security boundaries remain unchanged.

### Issue #1092 — RFX-12 Overview layout completed; Ready queue empty

RFX-12 / Issue #1088 is repository-complete. PR #1089 final head `621d70605856e07bdfc6003c851ca2ddbb593f4f` passed exact-head Core Quality/build + NEXOLAB Merge Gate `35368527778` and Authenticated Dashboard Acceptance `35368527798`, with zero review submissions and zero unresolved review threads. The accepted product baseline is `1a0644497e4cfd10ce7ba0366772955c72f4711a`; the only change after that product source through the final PR head is the already-merged canonical BLOCKERS formatting baseline from #1090.

The Overview temperature/XJP60D workspace now spans the full usable command-area width. The “Потребує уваги” alarm panel is below the temperature workspace, and infrastructure remains below the alarm panel. Authenticated browser acceptance verified this ordering and equal full-width geometry at 360, 1440 and 1920 px while preserving chart range, zoom, cursor, hide/solo interactions, REST/history/WebSocket behavior, no public runtime requests and no acquisition mutations.

Issue #1090 / PR #1091 separately restored canonical Prettier formatting for `.project/BLOCKERS.md` only. It changed no planning semantics and no product/runtime behavior.

Production LOCAL_LAN remains deployed at `df368cfa27efa945d59de33de8268898b564a19f`. RFX-12 performed no deployment, backend/API/data change, Modbus/controller write, hardware write, persistent-data deletion or volume deletion.

There is currently no independent Ready Work Package after RFX-12 and no repository-backed RFX-13 Issue. Existing hardware, recovery and toolchain blockers remain unchanged. The next product Work Package requires Product Owner prioritization or a newly discovered critical defect/security interruption.

### Issue #1086 — RFX-11 merge reconciled; no independent Ready Work Package

RFX-11 / Issue #1082 is repository-complete. PR #1085 final head `df0efd5daa50639d39c72088382cc50cb0485bbe` passed exact-head Core Quality/build and final NEXOLAB Merge Gate `35353484343`, Refrigeration Browser Acceptance `35353484405`, Authenticated Dashboard Acceptance `35353484332`, and Disaster Recovery Browser `35353484390`. Review submissions and unresolved review threads are both zero. PR #1085 squash-merged to `main` as `8035eaa8ae4a80700d5036453d45bb9f91a15580`; GitHub closed #1082 completed.

The accepted product baseline is now `fbeed51b8e2b32afa87c918086b881927a5439a3`, the final clean RFX-11 product/runtime source state. The eight commits after that baseline through final PR head `df0efd5...` change only E2E/test files; no product/runtime source changes occur after the accepted baseline. Production LOCAL_LAN remains deployed at `df368cfa27efa945d59de33de8268898b564a19f`. RFX-11 performed no production deployment, polling activation, Modbus/controller write, hardware write, calibration mutation, persistent-data deletion or named-volume deletion. Hardware acceptance remains explicitly unclaimed.

RFX-11 delivered the canonical operator Instrumentation Registry workflow: organization-scoped Instrument and Signal authoring over the existing backend authority, optimistic ETag / `If-Match` updates, append-only calculation-acceptance history, read-only viewer behavior, and the controlled vertical proof `Instrument → Signal → explicit acceptance → RFX-10 candidate discovery → explicit Signal selection → suction-pressure binding`.

There is currently **no independent Ready Work Package** in the active Sprint queue. No repository-backed RFX-12 Issue exists. #585 is blocked on external RS-485 handback and Product Owner approval; #189 requires actual-host/recovery evidence and gated physical actions; #201 and #202 still require real hardware validation; #17 depends on #201/#202; #257/#256 are dependency-blocked; #1019 is a stale production frontend-release plan whose fixed compatibility baseline predates the current deployed/accepted authority and must not be resumed without a new scoped decision; #603/#326/#204 are Epics/parent maintenance tracks, not focused Ready Work Packages. The next product Work Package therefore requires Product Owner prioritization or a newly discovered critical defect/security interruption.

Security maintenance is reconciled through #1108 / PR #1110; the next fail-closed exception boundary is 2026-09-29.

### Issue #1078 — RFX-09 merge reconciled; RFX-10 Ready

RFX-09 / Issue #1075 is repository-complete. PR #1076 final head `9264a7282c64c53048f6866a01bb8151455a1083` passed final exact-head Core CI / NEXOLAB Merge Gate `35338043097`, Refrigeration Browser Acceptance `35338043081`, Security Browser Acceptance `35338043241`, and Disaster Recovery Browser `35338043086`, with zero review submissions and zero unresolved review threads. The PR squash-merged to `main` as `956db3c7876ea8d2b367e4306fae559dab8acb7c`; GitHub closed #1075 completed.

The accepted product baseline is now RFX-09 product implementation `49878a03e814d7a89fe6ce698a5b6331de90db31`. Production LOCAL_LAN remains deployed at `df368cfa27efa945d59de33de8268898b564a19f`; RFX-09 performed no production deployment, Modbus/controller write, hardware write, polling activation, database migration or persistent-data mutation. Real thermodynamic hardware acceptance remains explicitly unclaimed.

RFX-10 / Issue #1077 — `[RFX-10][CONFIG] Add operator refrigeration circuit configuration workspace` — is the next independent Ready Work Package on branch `feat/1077-rfx10-circuit-config-workspace`. It is software-only: operator configuration over the existing canonical Refrigeration Circuit/configuration/binding authority. Instrument/Signal authoring, live 4–20 mA activation, hardware acceptance, controller writes and production cutover remain outside its scope. Issue #1078 is the state-only reconciliation gate that records this transition.

### Issue #1073 — #1050 authenticated Chromium acceptance completed candidate

The final operator gate for #1050 passed through the actual Chromium UI in the Raspberry Pi Wayland session using the normal signed-in `NEXOLAB Administrator` / `administrator` identity. No password, cookie, token or browser profile storage was read, copied or bypassed. Chromium reviewed the Danfoss AK-CC25 Pro intent with `edge-01 / commissioning-0ae914347f704234`, Unit ID `35`, stable FTDI identity `A10Q2SI7`, and target equipment `CoolesSlim`, then saved commissioning session `7f2a5f15-6af6-4911-af32-67ad61bee25a`.

The session transitioned through `ready_for_preflight` to `verified`. Persisted preflight attempt `c290a1dd-1adb-4185-b6e5-5bb1e06386bb` completed `passed / hardware_verified / preflight_passed` in `329 ms` on exact profile `danfoss-ak-cc25-pro-sw1.3x-fc03-v1`, FC03 only, with ten valid observations, `modbus_writes=none` and `hardware_writes=none`. Activation attempts for the session are `0`; production acquisition remains 53 scheduled targets, 2/2 workers healthy, and AK-CC25 scheduled targets remain `0`. Production audit records contain commissioning created, preflight started and preflight completed events for the authenticated operator.

The deployed product remains `df368cfa27efa945d59de33de8268898b564a19f`; no additional deployment/recreation occurred during Chromium acceptance. With #1050 complete, the current Sprint has no independent Ready Work Package: #189/#585 remain blocked, #201 needs real validation, and #202 remains hardware-validation.

### Issue #1071 — corrected LOCAL_LAN commissioning deployment recorded

The Product Owner explicitly authorized the exact transition `039e37ac4b91903e5f8ee33de2603e40c308de90 → df368cfa27efa945d59de33de8268898b564a19f` with the previous healthy runtime retained as rollback authority. Repository-owned deployment completed with `DEPLOYMENT PASSED`; authoritative evidence is `runtime/deployments/20260918T050734Z`. Persistent named-volume identities are byte-identical before/after, PostgreSQL pre-upgrade and edge SQLite snapshots were captured, and all central/edge readiness gates passed.

The previously missing commissioning path is now live: Telemetry has `COMMISSIONING_DEVICE_AGENT_BASE_URL=http://edge-device-agent:8081`, Telemetry and Device Agent share `nexolab-standalone-runtime`, and the private alias `edge-device-agent` resolves the Device Agent inventory. Live inventory exposes both production buses plus FTDI `A10Q2QYX` and `A10Q2SI7`; `A10Q2SI7` remains `available_for_preflight=true`. Acquisition remains 53 scheduled targets with 2/2 healthy workers and AK-CC25 normal scheduled targets remain `0`. A post-cutover Unit 35 request on `danfoss-ak-cc25-pro-sw1.3x-fc03-v1` passed in about 328.5 ms with `hardware_verified`, FC03 only, ten valid observations, `modbus_writes=none` and `hardware_writes=none`. Danfoss activation remains discovery-only/disabled.

The final #1050 Equipment → Connect device save/review/preflight subsequently passed through a normal authenticated Chromium Administrator session as recorded under #1073. Browser credentials, cookies and tokens were not extracted or bypassed.

### Issue #1069 — post-#1065 state reconciliation completed candidate

Issue #1069 is state-only and records the durable transition after the LOCAL_LAN commissioning wiring repair merged. The accepted product baseline is now implementation commit `e0c74fbdf863d5ed1213e0c0b27bf87a4d53dc1a`; the deployed LOCAL_LAN source remains `039e37ac4b91903e5f8ee33de2603e40c308de90`. No deployment, recreation, Modbus/controller write, hardware write, data mutation or volume mutation occurred in this state transition.

### Issue #1067 — CI routing repair completed and merged

Issue #1067 / PR #1068 is completed. Exact head `dd1d9eed5779572a754e20f360336cd16e46a58f` passed Core CI / NEXOLAB Merge Gate `35288280260`, Authenticated Dashboard Acceptance `35288280211`, Refrigeration Browser Acceptance `35288280306`, Offline Bundle `35288280190`, and Telegram Gateway `35288280270`; review submissions and threads were zero. The repair registers only the exact known version-manager/offline-installer runtime paths as deployment tooling; genuinely unknown paths remain fail-closed. No production/runtime/hardware mutation occurred.

### Issue #1065 — LOCAL_LAN commissioning inventory wiring repair completed

Issue #1065 / PR #1066 is repository-complete. The root cause was the LOCAL_LAN runtime selector omitting the existing bounded same-host overlays, leaving Telemetry without `COMMISSIONING_DEVICE_AGENT_BASE_URL` even though Device Agent and the FTDI commissioning adapter were healthy. Implementation commit `e0c74fbdf863d5ed1213e0c0b27bf87a4d53dc1a` makes the local cross-stack overlay path apply to LAN deployment, source recovery and offline installation.

Final exact PR head `0f8342efd4c828c238912e76eb47abf3f2379f71` passed CI / NEXOLAB Merge Gate `35302450461`, Offline Bundle `35302450463`, and Telemetry Service `35302450466`, with zero review submissions/threads. PR #1066 merged and GitHub closed #1065 completed. Production remains unchanged at `039e37ac4b91903e5f8ee33de2603e40c308de90`; deployment of the corrected runtime composition is a separate #1050 cutover requiring explicit Product Owner authorization. AK-CC25 scheduled polling remains disabled.

### Issue #1045 — Embraco acquisition-cadence frontend contract completed and merged

Issue #1045 fixes the frontend/backend cadence-family contract mismatch for the already production-supported Embraco family. Product commit `9edf33764cda95da912a6140db8e51cf0cd9d623` extends the strict frontend `CadenceFamily` parser from `xjp60d | le01mp` to `xjp60d | le01mp | embraco`, adds the operator label `Embraco Sync Controller`, and verifies Settings rendering plus family-default mutation for `rs485-embraco`. Unknown/not-yet-activated families remain fail-closed; `akcc25` is explicitly rejected and is **not** added to acquisition cadence or production polling. Existing XJP60D and LE-01MP behavior is unchanged.

Local verification is GREEN: targeted cadence client + Settings suites **11/11 PASS**, touched-file ESLint PASS, touched-file Prettier PASS, `tsc --noEmit` PASS and `git diff --check` PASS. No Device Agent/backend code, cadence policy/defaults, production deployment, Modbus/controller write or hardware write changed. The deployed LOCAL_LAN source remains `039e37ac4b91903e5f8ee33de2603e40c308de90`; #1050 remains separately blocked only on a normal authenticated operator session with `equipment.manage`. Exact-head Core Quality/build and NEXOLAB Merge Gate passed in run `35250454713`; Authenticated Dashboard Acceptance passed in `35250454773`. PR #1063 merged and GitHub closed #1045 completed.

### Issue #1060 — post-cutover state reconciliation

The Product Owner explicitly authorized the exact LOCAL_LAN transition `442e0c55a87cd83fba71be769ac39d170cc0d61f → 039e37ac4b91903e5f8ee33de2603e40c308de90` with the existing healthy runtime retained as rollback authority. Repository-owned deployment completed with `DEPLOYMENT PASSED`; authoritative evidence is `runtime/deployments/20260917T131852Z`. The Device Agent remains nonroot and now has supplementary serial groups GID 20 (`dialout`) and GID 46 (`plugdev`). Persistent named-volume identities are byte-identical before/after the deployment.

Post-cutover runtime evidence is GREEN: Device Agent `status=ok`, MQTT connected, queue `0`, scheduler `53` targets with `2/2` healthy workers, and AK-CC25 / Unit 35 scheduled targets remain `0`. Production RS-485 ownership remains unchanged on the two CP2104 adapters. FTDI `A10Q2SI7` is present as commissioning bus `commissioning-0ae914347f704234` and reports `available_for_preflight=true`. A real bounded Unit 35 request using `danfoss-ak-cc25-pro-sw1.3x-fc03-v1` completed in `319 ms` with `preflight_passed`, `hardware_verified`, function code `03` only, ten successful physical reads, zero retries, `modbus_writes=none` and `hardware_writes=none`. Temperature semantics remain unverified because temperature sensors are not connected.

Those #1060-era gates were subsequently cleared: the Product Owner-authorized corrected runtime cutover completed under #1071, and final Equipment → Connect device acceptance passed through the normal authenticated Chromium Administrator session recorded under #1073. No credentials, cookies or tokens were extracted or bypassed.

### Issue #1058 — post-#1053 merge state reconciliation completed

Issue #1058 / PR #1059 completed the prior state-only transition and merged to `main` before the approved #1050 cutover. It established #1050 as the next gated runtime Work Package; that authorization gate has now been consumed by the successful deployment recorded above.

### Issue #1050 — RS-485 commissioning selector production acceptance completed

The corrected commissioning runtime is deployed on exact source `df368cfa27efa945d59de33de8268898b564a19f`. The FTDI permission and Telemetry↔Device Agent wiring blockers are cleared live: `A10Q2SI7` is visible through the bounded private inventory path. The final normal authenticated Chromium Administrator walkthrough created session `7f2a5f15-6af6-4911-af32-67ad61bee25a`, preserved the exact `edge-01 / commissioning-0ae914347f704234 / Unit 35 / A10Q2SI7 / CoolesSlim` intent, and completed bounded preflight attempt `c290a1dd-1adb-4185-b6e5-5bb1e06386bb` as `hardware_verified`, FC03 only, in 329 ms with ten valid observations.

Production acquisition remains 53 scheduled targets with 2/2 healthy workers, AK-CC25 scheduled targets remain `0`, activation attempts are `0`, and both `modbus_writes` and `hardware_writes` are `none`. #1050 acceptance is complete; no additional cutover or controller activation is implied.

### Issue #1044 — Danfoss AK-CC25 Pro LOCAL_LAN onboarding acceptance completed

Issue #1044 is operationally completed on compatibility source `e94808974da56461d974704e39bfbcd310a1e6f8`, built from deployed base `9a3556b25b257396d15db80af591d1cc3684b8f7` plus only the accepted #1025/#1041 Danfoss runtime deltas. Device Agent, Telemetry Service and Dashboard were promoted through retained rollback points; post-cutover Device Agent is `status=ok`, MQTT connected, queue depth `0`, workers `2/2` healthy, Telemetry is ready, Dashboard and onboarding routes return HTTP 200, and the authenticated live commissioning profile request returns HTTP 200 with exactly one `Danfoss AK-CC25 Pro` option. The live profile is `danfoss-ak-cc25-pro-sw1.3x-fc03-v1`, family `akcc25`, read-only, and `activation_supported=false`.

Production acquisition remained unchanged: configured logical targets stayed `53`, exact scheduler target identity and RS-485 bus identity are unchanged, AK-CC25 scheduled targets remain `0`, persistent mounts are unchanged, and the retained edge SQLite pre-cutover snapshot plus post-cutover database both pass `quick_check`. Runtime evidence is `runtime/evidence/issue-1044-danfoss-onboarding-20260916T081200Z`; frontend artifact SHA-256 is `c575add29041449cd9f6ebafe0a3a0c3805711386e9a7d2750deb90b5ebfbcd0`. No Modbus/controller write or hardware write occurred. The canonical deployed-product state is now the compatibility source `e9480897...`; AK-CC25 production polling/activation remains intentionally disabled.

### Issue #1042 — central MinIO registry repair completed

Issue #1042 is completed. PR #1043 final exact head `1f491ff2d1e01ba88cd0b2e324f5749756e93234` passed every registered exact-head workflow, including the two paths that had blocked Danfoss onboarding: Offline Auth Acceptance `35052688931` and Capacity Release Gate `35052688919`, plus Core CI / NEXOLAB Merge Gate, Authenticated Dashboard, Refrigeration Browser, Offline Bundle, Telemetry Service, Observability and the additional browser lanes. The focused repair preserved the exact pinned MinIO release versions while moving the central server/client defaults and `.env.central.example` from retired Docker Hub repositories to `quay.io/minio/...`; local contract, Compose resolution and manifest checks were GREEN. PR #1043 squash-merged to `main` as `5cced9e2cc855bcb2899ebe76fd85d04c98f0dd5`, and GitHub closed #1042 completed. No deployment, restart, persistent-data mutation, volume deletion, Modbus/controller write or hardware write occurred.

### Issue #1037 — Raspberry Pi host stability completed

The 4 GiB `nexolab-edge-01` host is under a focused stability Work Package after repeated remote-control disconnects during heavyweight local verification. Retained evidence classifies the failure as host-wide resource starvation rather than an isolated Remote Desktop Commander defect: Docker/containerd, Tailscale, Raspberry Pi Connect and Remote Desktop Commander all timed out in the same pressure window, while no OOM kill, thermal throttling, SSD fault or Ethernet hardware error was observed.

Reversible host maintenance is now applied without reboot or product cutover. `nexolab-browser.service` and `nexolab-opera-inspection.service` are disabled/inactive and remain on-demand. The obsolete `remote-desktop` tmux + floating `npx @wonderwhy-er/desktop-commander@latest remote` duplicate was removed; only `nexolab-remote-desktop-commander.service` owns the remote identity. The managed service now has `CPUWeight=200` and `IOWeight=200`, and a narrow systemd timer guard removes only a conflicting tmux session named `remote-desktop` while the managed service is active. A dummy-session acceptance proved the guard removes the conflict without changing the managed RDC PID.

Host acceptance is GREEN and #1037 is completed. Targeted reliability tests **14/14 PASS**; shell/systemd/static checks passed; supervised RDC handoff completed successfully; the host stability verifier reports PASS; and a bounded 90-second load using 384 MiB touched memory plus CPU kept Remote Desktop Commander and Tailscale active, Device Agent `status=ok` with queue `0`, Telemetry ready and Dashboard HTTP 200. The boot ID stayed unchanged and all 12 NEXOLAB containers remained healthy. After cleanup the host had about 2.4 GiB `MemAvailable` and about 1.7 GiB swap free. The existing 2 GiB zram + backing-file topology is retained, and the one-minute hardware watchdog is intentionally unchanged because current evidence supports removing competing development load rather than changing recovery policy. PR #1038 exact head `6e864c7650a0fe01a24e13e6d5ee1eadade331bd` passed Core CI `35035434536`, Telemetry Service `35035434492` and NEXOLAB Merge Gate job `104604292366`, then squash-merged to `main` as `25979534c27ba5f131cdae0caf9e29a719fa0711`; GitHub Issue #1037 is closed completed. No Modbus/controller write, hardware write, product-data deletion, named-volume deletion or production application cutover occurred.

### Issue #1031 — Danfoss AK-CC25 Pro onboarding completed

Issue #1031 is completed through PR #1041. Exact PR head `19afc763aa9c46c0a8c9b49a5e1527eac0df9cdd` passed the required exact-head verification and merged to `main` as `ddf5427483e450f2eaa37e36f9fe290c1f913331`. The accepted product exposes `Danfoss AK-CC25 Pro` through the repository commissioning catalog and API using exact profile `danfoss-ak-cc25-pro-sw1.3x-fc03-v1`, preserves read-only discovery/preflight capability, and fail-closes production activation in backend and UI. Existing #1024 Unit 35 evidence remains authoritative for read-only hardware discovery; temperature semantics remain hardware-unverified because no temperature sensors are connected. Runtime promotion of this support was completed separately by #1044.

### Issue #1024 — Danfoss AK-CC25 Pro Unit 35 read-only discovery completed

PR #1025 exact verified head `84a47eb15517af18d5ec5139ea8fa00d8e834542` completed the read-only AK-CC25 Pro discovery profile and merged to `main` as `e92502ba5a372e60b9f38304372224c1ed6aa4b7`; GitHub closed #1024 completed. Real Unit 35 evidence verifies `9600 8E1`, `o03=35`, `oa1=1` (Auto), `oa2=1` (Even), and the Danfoss one-based ADU to zero-based FC03 PDU rule `ADU - 1` on the dedicated FT232R adapter. Existing `rs485-main` and `rs485-embraco` remained healthy. Temperature semantics remain hardware-unverified because no temperature sensors or refrigeration equipment are connected. Production polling/activation remains outside #1024. No Modbus/controller write or hardware write occurred.

### Issue #1020 — frontend artifact repair completed

Issue #1020 is completed through PR #1021. Final exact PR head `8cfe9ec6f282aa2ba112db32701052f39c1f0de8` passed Core CI / NEXOLAB Merge Gate `34930268286`, Offline Bundle `34930268213`, and Frontend Release Artifact `34930280105`; PR #1021 then merged to `main` as `cbd9197f6c63cafd46a48752076c43a790eb61e3` and closed #1020. No production deployment or runtime/hardware mutation belonged to #1020. The previously blocked #1019 frontend-only production activation prerequisite is therefore cleared at repository level, but that separate cutover remains unexecuted and requires its own production boundary.

### Issue #1022 — frontend release CI routing repair completed

Issue #1022 is software-complete at exact implementation head `4c0cdf7c55f5c92b5e153b21e29d3b41a23f890d` in PR #1023. The classifier now treats only `scripts/build-frontend-release-artifact.sh` and `scripts/tests/test_raspberry_pi_frontend_release.py` as known `deployment_runtime` tooling instead of unknown fail-closed paths. Focused classifier/routing tests passed 52/52, State Model validation and `git diff --check` passed, and the exact-head GitHub matrix is GREEN across Core CI/NEXOLAB Merge Gate, Authenticated Dashboard Acceptance, Refrigeration Browser Acceptance, Offline Bundle and Telegram Gateway. Genuine unknown paths still fail closed. PR #1023 is merged to `main` as `5c8ade60cda6f4a5b8cac9610741e212bff0c3a3`; #1020 has resumed on top of that baseline. No production deployment, service restart, database change, Modbus/controller write or hardware write occurred.

### Issue #1001 — Overview operator-first dashboard completed

The Product Owner-approved presentation Work Package for the initial `Огляд` page is repository/software complete at verified product/test head `b245b48e7ab64a42680fb9d516646926b45d1b41` in PR #1002. The accepted candidate compacts system health and KPI presentation, replaces the oversized `PRODUCTION TELEMETRY` area with bounded `Поточні значення` tiles and explicit `+ N датчиків · Показати всі` expansion, keeps faulted channels ahead of the compact limit, makes the temperature history chart the dominant workspace, places `Потребує уваги` beside it, moves infrastructure below, compacts healthy/empty states, preserves a visible non-color `LIVE` KPI marker, and localizes Overview chart controls without changing telemetry semantics.

Verification is GREEN: clean-worktree 21/21 focused tests; 146/146 test files and 731/731 full frontend tests; ESLint, TypeScript, Prettier and `git diff --check`; Next.js 16.3.4/Turbopack production build with all 22 static routes; authenticated system-Chromium acceptance 2/2 across 360/1440/1920 widths with no horizontal overflow, active history/WebSocket behavior, zero acquisition mutations and zero mandatory public runtime requests; plus exact-head GitHub CI, Authenticated Dashboard Acceptance and Alerts Browser Acceptance on `b245b48e7ab64a42680fb9d516646926b45d1b41`. The two blocking review findings were remediated and all review threads are resolved. Production runtime is unchanged. No deployment, Modbus/controller write, hardware write, product-data deletion or named-volume deletion occurred.

`PRODUCTION-READINESS-1` remains active. RFX-01 through RFX-08B are completed. RFX-08B / Issue #960 exact verified product head `c1c7f8bc4988c35bc13436c59750f038ddc59811` passed the clean detached local candidate verifier and all 20 exact-head GitHub workflows. Telemetry Service `34192639978` is GREEN after the deterministic test-only chronology repair; Offline Bundle `34192639971` is GREEN with disconnected runtime and persistent-data update/rollback proof; Authenticated Dashboard `34192639953` is GREEN on the same SHA after one known unrelated WebSocket-count flake; Core CI / NEXOLAB Merge Gate `34192639904` is GREEN after the same-SHA failed-job rerun. Final Team Lead review `5137952445` found no blocking P1/P2 and review threads are zero. PR #962 squash-merged with observed `main` SHA `044e2feeda21e6f84d2b0a589ef3678a1004a923`, and GitHub closed #960 completed. Production runtime remains intentionally unchanged at deployed source `9a3556b25b257396d15db80af591d1cc3684b8f7`.

Issue #968 SSD migration is operationally accepted. The active Raspberry Pi root is `/dev/sda2` and `/boot/firmware` is `/dev/sda1` on the approved Micron `MTFDDAK256TBN`, serial `17521B5686D5`. Normal boot uses UAS at 5000M; root capacity is about 234 GiB with about 170 GiB free at acceptance. The repository-owned fail-closed `verify` completed PASS at `2026-09-08T19:47:14+03:00`, validating SSD root/boot identity, UAS transport, Docker volumes/services, local auth surfaces, stable RS-485 identities and advancing Device Agent acquisition. All 12 NEXOLAB containers were healthy, PostgreSQL ready, Dashboard `/` and `/login` returned HTTP 200, unauthenticated auth returned 401, queue depth stayed `0`, both bus workers were healthy, and `fstrim.timer` was enabled/active.

The first SSD boot had exposed a deterministic migration-helper defect: pseudo/runtime trees were excluded from rsync but required empty root mountpoints were not recreated. Rollback to the untouched microSD was physically proven, the SSD was repaired in place without reformatting, and Issue #970 / PR #971 permanently hardened the helper. Exact verified PR head `50de09b63093fdaca27e82d51b0767bb6b472c30` passed the complete routed matrix and merged to `main` as `88d484dc8007469d1654fb17434e22ef1cfbc1eb`; Issue #970 is closed completed.

EEPROM remains `BOOT_ORDER=0xf146` (USB/NVMe before SD fallback). The previously deferred simultaneous-media check is now hardware-verified: the 2026-09-09 boot started at `10:00:41+03:00`, detected the installed `SD64G` microSD as `/dev/mmcblk0` at kernel ~`0.67 s`, and still selected SSD `/dev/sda2` for `/` plus `/dev/sda1` for `/boot/firmware`. All 12 NEXOLAB containers were healthy after that boot; Device Agent reported `status=ok`, MQTT connected, queue depth `0` and advancing telemetry, while Dashboard `/` and `/login` returned HTTP 200. No additional reboot is required merely to prove SSD+microSD coexistence. The microSD boot partition was auto-mounted at `/media/nexolab/bootfs` and kernel logged a FAT warning that it had not been properly unmounted and may need `fsck`; no filesystem repair has been executed or claimed, so that warning remains a rollback-media maintenance risk rather than a failed coexistence result.

No `prepare` or `cutover` rerun is required or authorized. No Modbus/controller write, hardware output write, product-data deletion or Docker named-volume deletion occurred during the migration. The core runtime remains LOCAL_LAN/offline-first and the storage migration does not advance the separately tracked deployed product-source authority.

Issue #933 is completed. Final exact head `30eb8b9fa1823dd2531093e8e51f8ad37580d43b` preserves truthful latest-value-before-publication ordering, bounded SQLite busy/locked recovery, idempotent sequence allocation/enqueue and explicit health degradation for unresolved queue contention. Focused health regressions were 3/3 PASS; full Device Agent source and fresh packaged-image suites were 255/255 PASS offline with `/app` runtime provenance. Exact-head Container Supply Chain and Offline Bundle were GREEN. Authenticated Dashboard attempt 1 had one unrelated energy-history read-count acceptance flake (19/20), and the same-SHA attempt 2 passed all 20 tests; Core CI attempt 2 then passed the NEXOLAB Merge Gate. Final Team Lead review found no blocking issue and unresolved review threads were zero. PR #976 squash-merged to `main` as `8596a2f3f4fa7f6ae93e0b850a301cea12a24708` at `2026-09-09T10:32:29+03:00`, and GitHub closed Issue #933. No production deployment, service restart, Modbus/controller write or hardware write belonged to #933. #930, #966, #988 and #965 are completed. At #933 completion, #994 was the next independent security Work Package for the mandatory 2026-09-12 container-exception review; #994 has since completed. Production product source remains unchanged; K96–K100 remain hardware-unverified and are not automatically production-polled. #189/#585 remain blocked, #201 remains `needs_validation`, and #202 remains `hardware_validation`.

Issue #930 is completed. PR #982 exact head `17d2277e27d5bcb5660362469391eef7849b6ebf` passed all 11 routed workflows, including Offline Bundle, browser/auth acceptance lanes, Core CI and `NEXOLAB Merge Gate`; all review threads were resolved before merge. The accepted implementation removes only the stale root `sharp=0.35.3` override, resolves Sharp `0.35.4` with libvips `1.3.3`, passed the Raspberry Pi ARM64 native PNG transform smoke, production-only audit with zero vulnerabilities, and the clean exact-candidate verifier with 143/143 test files and 697/697 tests plus format, lint, typecheck and production build. PR #982 squash-merged to `main` as `e53c1e1ce849cb14e4074412d3070d155c86aa80` and GitHub closed Issue #930 completed. No production deployment, service restart, Modbus/controller write, hardware write, product-data deletion or named-volume deletion belonged to #930.

Issue #966 is completed through PR #985. Exact verified head `cb7a533119e42d0ab5481634da37ecf47aa235bd` passed all 16 routed workflows, including Core CI/NEXOLAB Merge Gate, Telemetry Service, Refrigeration Browser Acceptance, Offline Bundle, Authenticated Dashboard, Device Agent Fleet and security/DR/fleet lanes; review threads are resolved. The accepted catalog/migration preserves K101–K114 telemetry/business identities, maps KK2 to K96–K114 with physical inventory 441–554, keeps K96–K100 catalog/discovery-only, and executes no production migration or deployment. The dependent #965 sensor-placement Work Package subsequently completed through PR #992.

## Issue #988 — Raspberry Pi remote-administration reliability completed

Issue #988 is completed through PR #989. Exact PR head `87423df3d9bd6e11f0fe0e0786480625e1efedd7` passed Core Quality/build, Telemetry Service, Refrigeration Browser Acceptance, Offline Bundle and Telegram Gateway; an isolated Authenticated Dashboard socket-count failure (19/20) was cleared by the justified same-SHA rerun, after which the NEXOLAB Merge Gate passed. Final review has zero unresolved threads. PR #989 squash-merged to `main` as `38e1e735d94fa9c4af4655153206ad2fa0f66945`, closing #988.

The accepted host evidence remains: Remote Desktop Commander is isolated from Raspberry Pi Connect/tmux in its own linger-backed systemd user service; controlled Connect restart, Desktop Commander self-healing and Product Owner-authorized Raspberry Pi reboot all passed; bounded persistent journald retains previous-boot evidence; all 12 NEXOLAB containers and acquisition recovered. Desktop Commander `0.2.48` rotated-refresh-token restart failure is mitigated with exact upstream PR #685 source commit `7edee255c17101bfe50f684bd61e7f818e552205`, immutable verified releases and transient self-update handoff. ARM64 upstream persistence tests are 17/17 PASS and NEXOLAB reliability tests are 11/11 PASS. No product deployment/source cutover, Modbus/controller write, hardware write, data deletion or named-volume deletion occurred.

## Issue #965 — sensor placement simplification completed

Issue #965 is completed through PR #992. Product implementation commit `c3f68d9fd65b421c3ff6e2b281077506223eb982` is the accepted product baseline; final PR head `c61c3d0637cb0d8903c4148a5df91db11b1a94bf` passed Core CI with formatting/lint/typecheck/full tests/production build, Refrigeration Browser Acceptance, Security Browser Acceptance, Disaster Recovery Browser and `NEXOLAB Merge Gate`, with all inline review threads resolved. PR #992 squash-merged to `main` as `f2f96ceefc956a50fdf8645055fd27625487fc29`, and GitHub closed #965 completed on 2026-09-12. The accepted UX provides the bounded `+ Датчик → channel → canvas` first-placement path and `channel → canvas` sequential path, preserves staged atomic save semantics, refreshes live picker telemetry without structural-cache staleness, preserves automatic physical-inventory marker identity across reload/enrichment, and fails safe for stale, non-good or future-skewed telemetry. Production product source remains `9a3556b25b257396d15db80af591d1cc3684b8f7`; repository merge did not deploy it. No production cutover, Modbus/controller write, hardware write, product-data deletion or named-volume deletion occurred, and K96–K100 remain hardware-unverified/excluded from automatic production polling.

## Issue #200 — dual-bus topology reconciliation completed

A fresh passive production snapshot on 2026-09-05 confirms the topology introduced and accepted through #760: `rs485-main` uses stable CP2104 `0133F090` at `9600 8N1`, while `rs485-embraco` uses stable CP2104 `0133F246` at `9600 8N2` and owns Embraco Unit `2` only. Both paths are present, Device Agent is `ok`, MQTT is connected, queue depth is `0`, both bus workers are healthy, and scheduler ownership contains no Unit ID assigned to more than one bus. Unit `115` has no scheduled target, which proves only current runtime/registry absence.

The passive envelope is now explicit: `rs485-main` reports `93 req/min`, p95 `313.020 ms`, about `13.885%` bus load and the already-explained XJP status-register retry pattern; `rs485-embraco` reports `13 req/min`, p95 `23.817 ms`, about `0.632%` bus load and zero retries, timeouts, protocol errors, I/O errors or exception responses in the accumulated snapshot. No extra Modbus traffic was generated to obtain these facts.

Draft PR #659 predates Bus 2 production activation, so its helper was hardened on the same Issue/branch/PR instead of being treated as current unchanged guidance. Active scan now requires Device Agent health `ok` and a complete, unique `serial_device` declaration for every reported RS-485 bus before it will select any candidate. Missing/empty/malformed/partial ownership, duplicate production paths, a missing protected adapter, a requested production-owned path, ambiguous candidate selection, or an already-owned candidate all fail closed before scanner execution. Real negative smokes against both current production adapters returned before scanner execution and left `service_operations` unchanged. Inventory-only behavior remains non-invasive.

The software/runtime scope of #200 is completed. On 2026-09-05 the Product Owner explicitly decided that photos and the residual physical inspection of Unit `115`, cable route/stubs, termination, biasing, shield/ground/common-reference and electrical duplicate-ID exclusion are not required for the current NEXOLAB scope. This is a scope decision, not a claim that those physical properties were hardware-verified. No rewiring, termination/bias action, adapter reset, power cycle, service restart, production configuration change, Modbus/controller write, data deletion or volume deletion occurred. Detailed chronological evidence remains in `docs/rs485/issue-200-current-physical-topology.md`.

## Issue #866 — XJP60D recovered read-retry diagnosis completed

#866 is completed. Exact candidate `8ff18c4097ff0c51f81b0c7f98fbaea683938719` passed Core CI / NEXOLAB Merge Gate `33962777794` and Telemetry Service `33962777924`, and PR #917 closed the Issue. No runtime, deployment, Modbus/hardware, polling/cadence, data or volume mutation occurred.

Historical deployment evidence from `runtime/deployments/20260903T191159Z/final-state.txt` already shows the XJP retry signature before the questioned 2026-09-04 restart: 37 XJP physical requests contained 12 retries/timeouts and 25 successes while LE-01MP and Embraco had zero retries, with queue depth 0 and both bus workers healthy. A fresh 45.007-second production observation on 2026-09-05 reproduced the behavior without mutation: eight due XJP targets each added exactly three physical requests, one timeout/retry and two successes; LE-01MP due on the same `rs485-main` bus and Embraco due on the second bus remained retry-free.

The later read-only cross-section at `2026-09-05T10:32:30Z` showed XJP `3025` physical requests / `1009` retries / `1009` timeouts / `2016` successes versus LE-01MP `4185/0/0/4185` and Embraco `1001/0/0/1001`. Persistent XJP logical diagnostics remain healthy across all 13 targets: `1,010,394` attempts, `1,010,196` successes, only `198` terminal communication failures (`0.019596%`), all targets valid/steady with zero consecutive failures. Source inspection confirms recovered physical retries complete inside one logical XJP channel poll and cannot publish duplicate logical telemetry; terminal failure is represented as `communication_error` rather than silently refreshing a stale value. Device Agent source is unchanged between the pre- and post-Mini-App deployment sources checked for this observation.

The evidence therefore classifies the condition as **pre-existing XJP60D-specific device/protocol/timing behavior**, not a restart-specific or Mini App regression. Existing metrics do not expose the exact register address, so the lower-level value/status/first-after-idle mechanism remains unverified. That residual hardware/protocol question is isolated in Issue #916. No Modbus/controller write, direct diagnostic Modbus request, service restart, polling/retry/timeout change, topology change, data deletion or volume mutation occurred in #866. Detailed evidence is in `docs/operations/issue-866-xjp60d-read-retry-investigation.md`.

## Issue #916 — XJP60D status-register timeout validation completed

Bounded read-only production capture resolved the mechanism left open by #866 without issuing any diagnostic Modbus request. `XJP60DReader` reads value then status, and physical-attempt metrics update after every FC03 outcome while incrementing the retry counter only for attempt ordinal greater than one. High-frequency local `/health` observation therefore exposed the physical ordering without touching the serial bus.

Four representative polls across Units `102`, `104` and `106` all produced the same sequence: value attempt 1 success (`35.269–37.122 ms`), status attempt 1 timeout (`312.436–318.138 ms`), then status attempt 2 success (`42.386–50.369 ms`). The corresponding addresses are channel 1 `256 → 257`, channel 2 `258 → 259`, and channel 3 `260 → 261`. Mean observed latencies were `36.501 ms`, `314.448 ms`, and `44.678 ms` respectively.

Unit `104` channel `3` proves the first-after-idle theory false: its first value read after the 60-second target cadence succeeded immediately, while the following status read timed out. An adjacent same-bus LE-01MP Unit `203` window produced 7/7 successful FC03 requests with zero retries/timeouts. `rs485-main` remained at about `13.98%` load, queue depth `0`, protocol errors `0`, I/O errors `0`, exception responses `0`, and Device Agent remained healthy with 2/2 workers. Post-capture XJP logical evidence is `1,011,420` attempts / `1,011,222` successes / `198` terminal communication failures (`0.019576%`), with all 13 targets valid/steady and zero consecutive failures.

Classification is **systematic XJP60D status-register attempt-1 response/turnaround timing**, recovered by attempt 2. Generic bus-wide physical noise, CRC corruption, host serial I/O failure, first-after-idle behavior, restart regression and Mini App regression are not supported. The narrower optimization question — status-register-specific behavior versus an inter-register pause requirement — is intentionally not tested in production because current operation is stable and such a pacing experiment would be a separate focused Work Package. Exact candidate `d431d75b24140761edaae3fca1ccb38cc89857f4` passed Core CI / NEXOLAB Merge Gate `33965131628` and Telemetry Service `33965131627`; PR #920 closed #916 completed. Detailed evidence: `docs/operations/issue-916-xjp60d-status-read-timeout-validation.md`.

## Issue #978 — new libexpat1 HIGH supply-chain interrupt

PR #976 / Issue #933 exact head `6764370ce89ac0b81aa839a6cc0941bc90509ac4` passed its Device Agent software verification and every routed non-security workflow, but fresh no-cache Container Supply Chain run `34307375095` failed closed after successful image builds, SBOM generation and Trivy scans. The only new blockers are four exact HIGH tuples: `device-agent` and `telegram-gateway`, each with `libexpat1 2.8.3-1~deb13u1` / `CVE-2026-76956` and `CVE-2026-76957`. Telemetry Service and MQTT dynamic-security remained policy-GREEN.

Current Debian Security Tracker evidence on 2026-09-09 marks Trixie/security `2.8.3-1~deb13u1` vulnerable/no-DSA for both findings while Expat `2.8.4` is fixed in forky/sid; the exact no-cache Debian 13/distroless builds therefore have no consumable stable fix yet. Upstream Expat 2.8.4 contains the fixes. `CVE-2026-76956` requires crafted XML to reach the Expat hash-flood path; `CVE-2026-76957` requires parser re-entry through application-provided custom encoding callbacks. Static source review found no XML/pyexpat parser import in either runtime. Device Agent external parsing is JSON/MQTT plus read-only Modbus RTU and its declared dependencies are `paho-mqtt` and `pyserial`; Telegram Gateway uses JSON/Pydantic, URL-encoded Telegram initData, JSON service responses and SQLite/JSON persistence. Both final images are distroless Debian 13 `nonroot`; production Compose binds their service ports to loopback and Telegram secrets are read-only.

Issue #978 records four exact, short-lived HIGH exceptions only through the scheduled consolidated review on `2026-09-12`, owned by `platform-security`, with immediate removal required if a fixed Trixie base is consumed, the tuples disappear, XML/custom-encoding reachability appears, or severity becomes Critical. PR #979 final state head `b3c7cd94f7861ddc7491e18b85ce8342af0a33fe` passed fresh Container Supply Chain `34312069721`, Core CI plus NEXOLAB Merge Gate `34312069737`, and Telemetry Service `34312069846` with zero review threads; it then squash-merged to `main` as `7252295de3d76dab1f3554b1f257918f1e9a5891` and Issue #978 closed. No deployment, service restart, Modbus/hardware write, product-data deletion or named-volume deletion belonged to #978. Detailed review: `docs/operations/issue-978-libexpat-high-review.md`.

## Issue #909 — consolidated HIGH container exception revalidation

The review started from 93 exact HIGH exception tuples across Telemetry Service, Device Agent and Telegram Gateway. First exact-head no-cache scan run `33957510014` on discovery head `a7d0e02893cd1f114a98fd24e3d38763dcfc56e7` failed closed because `device-agent / libexpat1 / CVE-2026-66046` and `telegram-gateway / libexpat1 / CVE-2026-66046` had disappeared from the fresh scanner output. Those two stale tuples were removed rather than renewed; no new exception tuple was added.

The corrected registry contains 91 exact HIGH exceptions: Telemetry Service 51, Device Agent 20 and Telegram Gateway 20, spanning 18 CVEs / 24 package names, all owned by `platform-security` and bounded to `2026-09-12`. Corrected exact-head run `33958808993` rebuilt all controlled images without cache and passed vulnerability policy with Telemetry `51/51`, Device Agent `20/20`, Telegram Gateway `20/20` and MQTT dynamic-security `0/0`; there are no stale, unmatched or CRITICAL findings. Core run `33958808977` also passed Quality and build plus the stable NEXOLAB Merge Gate on the same head.

`CVE-2026-78409` was reviewed separately rather than treated as a routine renewal. Red Hat CNA guidance referencing upstream util-linux advisory `GHSA-8f2p-47x3-43mv` states the affected `X-mount.subdir` detached-tree path first shipped in util-linux 2.42 and lists v2.41 as not affected, while Debian Security Tracker still marks Trixie `2.41.5-0+deb13u1` vulnerable/no-DSA and Trivy continues to report the exact Debian tuples. The registry therefore records the source-data disagreement and retains only short-lived exact exceptions until Debian/scanner data converges. Runtime reachability remains bounded: Device Agent and Telegram Gateway are distroless nonroot with no mount/umount, nsenter/unshare or `/etc/fstab`; Telemetry runs as uid 10001, its `/etc/fstab` is only the unconfigured base-system comment, no host fstab is bound, and application source does not invoke mount/umount.

Local checks on the corrected candidate passed `validate-container-supply-chain.py --today 2026-09-05`, State Model v2 validation, Python compilation for the validator/evaluator/focused policy test, exact tuple reconciliation and `git diff --check`. Focused pytest was not installed into the production Pi system Python; the GitHub validation job installed its own test dependency and passed the policy/manifest regression suite. Final state-reconciled candidate `8c314af3e372ab2720d7570662929f51c932ab60` passed Container Supply Chain `33959133577` and Core CI / NEXOLAB Merge Gate `33959133555`, then PR #910 squash-merged to `main` as `6bb92e3d952d77e7f25bd75cf470f5b2884f7606`; GitHub closed #909 completed. No runtime restart, deployment, secret operation, Modbus/hardware write, persistent-data deletion or named-volume deletion occurred. The next mandatory consolidated exception review is scheduled for `2026-09-12`.

## Issue #994 — 2026-09-12 consolidated HIGH exception review completed

Issue #994 is completed through PR #996. Fresh no-cache discovery run `34699985764` retired four stale Telemetry Service exceptions; after #997 / PR #998 restored the unrelated MinIO CI fixture, exact-head no-cache run `34702355254` identified one new HIGH tuple, Telemetry `libcjson1/CVE-2026-87933`. Package/symbol inspection proved the vulnerable `cJSONUtils_MergePatch*` symbols live in `libcjson_utils.so`, while `mosquitto_ctrl` links only `libcjson.so.1`, has no cJSON Utils symbol reference and is reached only through the bounded authenticated dynsec adapter. Canonical verified implementation head `be925a074780cb5fc7ac09b551f26e3152e1fcfb` therefore leaves 92 exact HIGH exceptions: Telemetry Service 48, Device Agent 22 and Telegram Gateway 22, all bounded through `2026-09-15`. Final PR head `0a5dcbdf653414634c6750b89a6a37ea130c0601` passed Container Supply Chain `34708285488`, Telemetry Service `34708285495`, Core CI / `NEXOLAB Merge Gate` `34708285493`, and finished with zero unresolved review threads. PR #996 squash-merged to `main` as `78d03670bbc9032216865dc10a6f630f9be3fc2b`; GitHub closed #994 completed. The 2026-09-15 consolidated review subsequently completed early as Issue #1012; the next fail-closed exception boundary is 2026-09-21. Production deployment, runtime/service restart, Modbus/controller/hardware write, secret operation, product-data deletion and named-volume deletion did not occur in #994. At #994 completion there was no independent Ready software Work Package; that historical queue state has since been superseded by #1037 completed and #1031 next Ready.

TG-04 remains accepted: the Product Owner-approved recurring activation evidence is `runtime/evidence/tg04-recurring-activation-20260905T085419Z`, schedule `Europe/Kyiv` Monday-Friday 07:50, and the real `04.09.2026 · 07:50` report was visibly accepted in the Telegram forum topic `Ранковий звіт`. The first natural future weekday delivery is operational evidence, not a blocker for TG-04 completion.

## Issue #854 — Telegram Mini App persisted-report schema contract repair completed

Real iOS Telegram acceptance opened exact snapshot `76957482-57c4-4daf-ac30-d8592847cfbd` inside the NEXOLAB Mini App. Gateway runtime logs recorded HTTP 200 for the real signed Mini App request; the UI then rendered `Некоректний формат звіту`. Production TG-01 evidence confirms the immutable `CoolJet` snapshot uses canonical schema `nexolab.daily-refrigeration-report.v1` and payload SHA-256 `3c4cb6e4e5100054914a70001ba8a9d430794c01fbbc5f11c25f543291f59f34`.

Issues #856 / #858 cleared the classifier and Telegram Gateway trigger-contract dependencies through PR #857 and PR #859. PR #855 final exact head `cb4db273ab15e42654ee53ef6629e8021d182f7c` accepted canonical `nexolab.daily-refrigeration-report.v1`, preserved fail-closed stale/unknown schema behavior, and passed the full required exact-head matrix including disconnected Offline Bundle update/rollback preservation. GitHub closed #854 as completed after PR #855 merged. No production runtime mutation, Telegram send, scheduler enablement, Modbus/hardware write, data deletion or volume deletion occurred in #854.

## Issue #851 — Stage-2 deployment reconciliation completed

Stage-2 was authorized explicitly for exact source `13ab26392fcb1c1385dca3c1f619da4512fe568c` using verified ARM64 artifact `9905912342`, with Telegram delivery and the weekday 07:50 scheduler required to remain OFF. The successful run started from prior deployed source `893573a8...`, created the PostgreSQL pre-upgrade backup, captured a consistent edge SQLite snapshot (`sha256:a520569b5d2810e305d8f6d8a48512b0290b09916d150d57691600306e7d41b1`, queue `0`, source/snapshot quick-check OK), preserved the exact deployed Device Agent recovery image, verified an isolated frontend candidate, then activated central/edge/frontend runtime and passed readiness, central smoke and API-contract gates. `final-state.txt` records deployed commit `13ab2639...`, build ID `9DMwe5ReCgEwXr5xJyiy0` and deployment time `2026-09-03T22:21:21+03:00`.

Post-cutover checks confirm Alembic `20260902_0031 (head)`, Telegram Gateway `delivery_enabled=false`, `miniapp_enabled=true`, `running=false`, `last_send_at=null`, scheduler env `DAILY_REPORTS_SCHEDULER_ENABLED=false`, and tailnet-only `:8444 -> http://172.18.48.66:3000`. Before/after persistent-volume identity snapshots are identical. The first attempt `20260903T190544Z` failed before runtime mutation during evidence archival; the later successful `20260903T191159Z` is authoritative. Later `20260903T191835Z` and `20260903T192908Z` attempts failed before mutation and do not supersede it.

#851 is state-only: only canonical `.project` files changed. The canonical privileged adopter succeeded with `status=recorded`, source `13ab2639...`, schema `20260902_0031`, evidence `runtime/deployments/20260903T191159Z`, health `ready`, `linux/arm64`, runtime mode `lan`, and `known_packaged_release=false`. The first state head passed CI run `33798476536`; this completion candidate returns #825 to active for signed Mini App persisted-report acceptance. No Telegram send, schedule enablement, Modbus/hardware write, product-data deletion or volume deletion belongs to #851.

## Issue #849 — TG-04 exact-main Stage-2 pre-cutover reconciliation completed

Issue #849 / PR #850 completed the repository-only pre-cutover reconciliation. Exact-main artifact `9905912342` / run `33786462681`, source-selection, capacity and runtime-contract evidence were recorded; final state passed State Integrity and NEXOLAB Merge Gate and PR #850 squash-merged to `main` at `8f2d349ed4f2680e9aa4872324a9c64f890be305`. The separate Product Owner production-cutover gate was subsequently granted and consumed by the successful Stage-2 deployment now tracked under #851.

## Issue #843 — Telemetry CI determinism repair repository-complete

TG-04 / #825 remains the product work in progress on draft PR #842, where exact head `06b0ec59ab4ba3e380c5fca14d39eede81c058d3` exposed a reproducible pre-existing PostgreSQL planner assertion. The same Telemetry/product code had passed immediately before on the same PostgreSQL 16.15/runner baseline, while the failing full query remained bounded at roughly 0.4–0.5 ms, confirming optimizer-choice nondeterminism rather than a TG-04 product regression.

Issue #843 is repository-complete on exact verified implementation head `fcd9d2429ef19c9410fdfe9292d6f5d04cdc7c1b` / PR #844. The focused repair changes only the PostgreSQL acceptance test: canonical `ix_telemetry_latest_lookup` existence and ordered keys `node_id, equipment_id, channel_id, metric, captured_at, event_id` are verified independently; a constant latest-value probe must remain index-backed without dictating which valid index PostgreSQL chooses; and the production-equivalent full-query timing/result/taxonomy assertions remain intact. Local isolated PostgreSQL 16 evidence is GREEN for three repeated focused runs plus the relevant inventory API/PostgreSQL pair, with a transactional negative proof that the canonical-index catalog contract fails when the index is temporarily removed. Exact-head GitHub verification is GREEN for all 11 registered workflows, including Telemetry Service run `33770161208`, Core CI/NEXOLAB Merge Gate run `33770159789`, Offline Bundle `33770159680`, Container Supply Chain `33770159938`, Offline Auth, Device Agent Fleet, MQTT TLS Fleet, Broker Control, Capacity Release, DR TLS Fleet and DR Browser. Product query, schema, production runtime, TG-04 runtime, Modbus and hardware behavior are unchanged. PR merge status remains a volatile GitHub observation; after merge, resume `ops/825-telegram-real-acceptance` from current `main` without force-push.

## Issue #845 — TG-04 scheduler fail-closed prerequisite

TG-04 Stage 1 Mini App runtime acceptance passed on the controlled Raspberry Pi at source `861b9f83670a53a7acc4cdecebaae61f5fe57980`: the loopback Telegram Gateway is healthy with `delivery_enabled=false`, `miniapp_enabled=true`, worker `running=false`, and unchanged core-container/Tailscale topology. No report was sent and the weekday schedule was not enabled. Production PostgreSQL remains on schema `20260902_0030`, so persisted TG-01 snapshots are not yet available in the deployed backend.

Stage-2 preflight stopped before mutation after discovering unsafe scheduler defaults. Issue #845 / PR #846 fixed application, service-constructor and central Compose defaults to fail-closed OFF while preserving later explicit enablement; exact head `cae3e45ad6a11b74797dd843c187c44602f9aa81` passed the full classified matrix and squash-merged to `main` at `242dd46c01109e2f75b7ac60e5bf8f7f28ac49b6`. Production source authority remains `893573a86faf6629e5e3cefc0e41c47230a7f8c7`; no migration/cutover occurred.

## Issue #847 — scheduler-gate state reconciliation repository-complete

Issue #847 is repository-complete at exact verified state head `715d0da1d634713c7dcccf216252b0e54f12ab30` / PR #848 first state gate: State integrity and NEXOLAB Merge Gate were GREEN in Core run `33781466896`. Durable state records #845 completed, restores TG-04 / #825 to active, and preserves production source `893573a86faf6629e5e3cefc0e41c47230a7f8c7` / schema `20260902_0030`. This state reconciliation performed no runtime, database, Telegram-send, scheduling, Modbus/hardware, data-deletion or volume mutation.

## TG-03 / Issue #824 — completed and merged

TG-03 is repository-complete. PR #839 contains the focused read-only `/telegram-miniapp` surface, same-origin bounded proxy, server-side Telegram `initData` HMAC/age/start-parameter validation, strict Telegram-user-to-NEXOLAB identity links, exact organization/RBAC re-authorization in Telemetry Service, persisted TG-01 snapshot rendering, explicit unavailable states, M-packet Tmin/Tmax/coverage, compressor coverage, interval energy evidence, defrost duration only, alerts/quality, and optional loopback-only gateway wiring. It does not trust `initDataUnsafe`, browser actor/user/organization IDs or client `startapp` as authority. The Telegram direct-link template is constrained to exact `startapp=report_{snapshot_id}` and the host proxy is constrained to the fixed private gateway endpoint.

Local verification was GREEN: gateway `38/38`; focused Telemetry report/security `8/8`; frontend Vitest `142` files / `693` tests; Telegram Mini App mobile Playwright `1/1` at `390×844`; full ESLint; `tsc --noEmit`; Python compile with isolated pycache; Compose overlay contract; Prettier; State Model v2; `git diff --check`; secret-pattern scan `0`; and Next.js 16.2.12 production build. Exact product head `31cd4fd5e43672b81af34c8ac1f53e185cf4752e` passed Core CI / NEXOLAB Merge Gate (`33721582258`), Telegram Gateway (`33721582220`), Container Supply Chain (`33721582184`), Offline Bundle (`33721582434`), Authenticated Dashboard (`33721582470`), Telemetry Service (`33721582242`) and Security Browser (`33721582198`). A navigation regression found by Authenticated Dashboard was fixed before acceptance: ordinary route transitions retain the shared telemetry shell while `/telegram-miniapp` remains isolated. The final state head `e95b8107919d5f12ce32fc90800ff6cd7f71870f` was reverified across the full registered PR matrix, including Offline Bundle and NEXOLAB Merge Gate, before squash merge.

No real Telegram token/group contact, BotFather configuration, secret provisioning, production deployment/restart, Modbus/hardware write, product-data deletion or volume deletion occurred in TG-03. Real Telegram WebView/Tailscale/group acceptance belongs to TG-04.

## TG-04 / Issue #825 — completed

TG-04 acceptance is complete. The dedicated NEXOLAB bot, protected group/topic destination, protected runtime secrets, least-privilege backend identity, Telegram identity link, tailnet-only HTTPS Mini App, real signed iOS WebView, persisted TG-01 report rendering, controlled TestLAB sends, forum-topic routing, restart/idempotency behavior and guarded recurring activation are all evidence-backed. Production recurring delivery is enabled for Monday-Friday 07:50 `Europe/Kyiv`; the guarded activation generated and delivered exactly one due `2026-09-04` snapshot and left zero pending, failed or duplicate-risk rows. Product Owner visual evidence confirms the real report in `Ранковий звіт`.

The core NEXOLAB runtime remains LOCAL_LAN/offline-first; Telegram is optional/outbound and does not become an authority for telemetry, persistence or controller operation. No Modbus/controller write, hardware write, destructive data operation or named-volume deletion belongs to TG-04. Issue #907 reconciles this completed runtime acceptance into canonical state; the first natural subsequent 07:50 delivery is operational follow-up only.

## Telegram morning reports — TG-01 / Issue #822 completed

TG-01 / Issue #822 is **completed**. PR #828 exact verified head `dede5e5d4680d89a5404baa0f327242e7f7816ce` passed all 20 registered exact-head PR workflows, including Core CI / NEXOLAB Merge Gate, Telemetry Service, Refrigeration Browser, Authenticated Dashboard and Offline Bundle, then merged to `main`. The accepted local/offline-first report domain persists immutable/idempotent 07:50 `Europe/Kyiv` snapshots, keeps M-packet Tmin/Tmax semantics bounded to current valid configured M-packet channels, exposes defrost duration only, fails closed on ambiguous energy/coverage boundaries and leaves deferred thermodynamic values typed unavailable. No Telegram/Bot API call, public listener, Device Agent change, Modbus write, hardware write or production deployment belonged to TG-01.

TG-02 / Issue #823 is **completed and merged** through PR #830 at exact verified head `25f3857f291bcada05bec09b2d8d7323c52a3b22`. Final post-#834 verification is GREEN for Core CI / NEXOLAB Merge Gate (`33691029025`), Telegram Gateway (`33691029042`), Container Supply Chain (`33691029067`), Offline Bundle (`33691029039`), Authenticated Dashboard (`33691029064`), Refrigeration Browser (`33691029079`) and Telemetry Service (`33691029038`), with zero unresolved review threads. The optional gateway reads persisted TG-01 snapshots only through an authenticated private/local NEXOLAB API boundary, renders bounded Ukrainian group messages, persists retry/idempotency in a nonroot permission-hardened SQLite outbox and sends only through outbound Bot API HTTPS. Runtime uses `gcr.io/distroless/python3-debian13:nonroot`; TG-02 retains 17 exact HIGH-only gateway exceptions through the consolidated 2026-09-05 review. No real Telegram token/group contact, production deployment, Device Agent/Modbus change or hardware write occurred. TG-03 / Issue #824 is completed and merged through PR #839.

## Supported-device onboarding — #805 production acceptance completed

Supported-device onboarding acceptance is **completed** through Issue #805. After #809 restored non-destructive source authority and #826/#827 corrected unsupported-wizard navigation, the Product Owner-authorized historical-main deployment activated exact source `893573a86faf6629e5e3cefc0e41c47230a7f8c7` with `DEPLOYMENT PASSED` evidence at `runtime/deployments/20260902T113916Z`. Live schema remains `20260902_0030`; persistent volume identities were preserved; Dashboard, Telemetry, MQTT and Device Agent are healthy with queue 0, workers 2/2 and advancing samples.

Authenticated production Chromium acceptance used the same persisted unsupported commissioning draft across browser reload, Connections-list reopen and the real Dashboard/Telemetry restart performed by controlled deployment. On the corrected runtime, `Далі`, Steps 2–5 and SAFE PREFLIGHT remain disabled for `Unsupported / Profile required`, activation is absent, and the acceptance draft was finally cancelled through the normal audit-preserving UI path. Real Embraco Unit 2 preflight on the corrected source passed in 93 ms using the exact stable adapter, Unit ID 2 and repository-owned profile; evidence is `hardware_verified`, FC03 only, with Modbus writes = none and hardware writes = none. No onboarding activation was required or executed.

Controlled source adoption is recorded for `893573a86faf6629e5e3cefc0e41c47230a7f8c7`, `linux/arm64`, LOCAL_LAN, schema `20260902_0030`, health `ready`, `known_packaged_release=false`, evidence `runtime/deployments/20260902T113916Z`. Browser resources/runtime contract remain local-LAN/same-origin with no mandatory public/CDN dependency.

## Issue #792 — selected-interval relay traceability, compressor starts and CSV export

Issue #792 is **completed**. PR #793 passed exact-head Core Quality/build, Refrigeration Browser Acceptance, Authenticated Dashboard Acceptance, Disaster Recovery Browser and NEXOLAB Merge Gate, then squash-merged to `main` at observed GitHub merge SHA `5e535fed3066d257ea0f0a5342dcbf2eb96a0632`; GitHub closed Issue #792 as completed. The accepted operator behavior is direct left-button drag on the compressor plot to select one analysis interval for compressor duty/coverage, confirmed compressor starts, control state, generic Relay 1..4 lanes, relay-transition provenance, alarm filtering and local UTF-8 CSV export. The selection remains highlighted after release and `Скинути вибір` restores the full loaded range.

Reviewed product/test head `cb6bd4357f32e5655d8ebba523afc0bd25c9e842` had 43/43 exact changed tests PASS and all required remote lanes GREEN. Final state-only PR head `de525bde48d29202e684e36a7ba5787c1a3aff0e` was also reverified GREEN across Core/Merge Gate, Refrigeration Browser, Authenticated Dashboard and Disaster Recovery Browser. The DR repair verifies restored canonical equipment identity from the API against the operator H1 rather than a stale hard-coded title. No backend schema, telemetry acquisition, polling cadence, controller configuration, Modbus behavior, hardware write or production deployment changed in #792.

## Issue #794 — post-#792 state reconciliation

This state-only Work Package reconciles the durable State Model v2 with GitHub after #792 merged: #792 is completed, the stale active selection is cleared, existing recovery/hardware blockers and the RFX Product Owner hold remain unchanged, and no runtime/product/hardware mutation is performed. Repository-side reconciliation is self-completing in this state candidate; GitHub remains authoritative for the PR/Issue merge result when online.

## Issue #790 — controlled deployment final Device Agent health race

Issue #790 is **repository-complete** on PR #796 at exact verified implementation head `cd01e27054f30af85f10be0a49e13524e285abe0`. Core Quality/build and NEXOLAB Merge Gate are GREEN in run `33512424465`, and all deployment-health review threads are resolved. The final gate preserves its helper across historical `--source-ref` checkout, holds the same container identity through one bounded convergence deadline, retries Docker plus operational readiness without accepting terminal states, requires complete scheduler evidence with matching non-negative integer worker counts, and passes the actual remaining deadline into every blocking `docker ps`, `docker inspect` and `/health` call. Docker subprocess timeout is translated into fail-closed `HealthGateError`, so a stalled Docker daemon cannot leave post-mutation deployment authority indeterminate.

Local final verification is GREEN: 18/18 deterministic health-gate tests, 47/47 deployment regressions, 33/33 change-impact regressions, standalone offline runtime contract, Python compile, shell syntax, State Model v2 and `git diff --check`; read-only smoke against the already-running Device Agent remained healthy without mutation. No production deployment/restart, source-authority advancement, Modbus/hardware write, acquisition/polling/configuration change or data/volume deletion occurred. Failed #789 evidence remains failed as historical evidence; the later successful #805 controlled deployment superseded that deployed/source authority with `893573a8...`.

## Issue #789 — production runtime acceptance for #785

The Product Owner explicitly authorized the controlled LOCAL_LAN rollout and on **2026-09-01** confirmed in the real NEXOLAB interface that the compressor range selector and selected-interval KPI recalculation work as intended. Verified ARM64 frontend workflow `33477804826` built exact runtime target `70932c27f373841358971dd9aa568551fc21629a`; source-lineage preflight from authoritative deployed source `20bb9ca473395a0c64267b9b08523c31404f41e6` passed. Deployment attempt evidence is `runtime/deployments/20260901T064156Z`; its pre-cutover edge SQLite snapshot SHA-256 is `5ba126fd4e24932901a9b80a4657e6dd400a915d6a988a20437e5bb01f445930`.

The attempt activated the new Dashboard and central/edge runtime, and post-attempt observation is healthy: Dashboard HTTP 200; Device Agent Docker `healthy` in read-only `modbus` mode; MQTT connected; queue depth 0; expected/active bus workers `2/2`; Embraco Unit 2 continues successful FC03 reads on `rs485-embraco`. However, the deployment script exited before writing `DEPLOYMENT PASSED` because the final evidence check observed Device Agent Docker health before it converged from startup to `healthy`. Therefore **formal controlled-source authority is not advanced by this attempt** and remains anchored to `20bb9ca...` / the prior authoritative deployment. Issue #790 tracks the deterministic health-gate race. #789 is product-complete by explicit real operator acceptance, without misrepresenting the failed final deployment-evidence gate. No Modbus write, hardware write, polling change, controller configuration change, persistent-data deletion or volume deletion occurred.

## Issue #785 — operator-selected compressor analysis interval

The Product Owner explicitly selected Issue #785 as a presentation-readiness product Work Package on **2026-09-01**. The accepted compressor runtime formula remains unchanged: time-weighted `compressor.speed`, `RPM > 0` as running, `RPM = 0` as stopped, with invalid evidence and continuity gaps excluded. No defrost/control-state filtering is introduced; the operator is responsible for the content of the selected interval.

Implementation on `feat/785-compressor-analysis-range` lifts the compressor chart viewport into a shared analysis range, adds an opt-in ECharts range slider only to the compressor chart, recalculates the existing KPI from the selected viewport without refetching telemetry, resets stale selections when the loaded history period changes, and clips arbitrary selection boundaries to evidence-backed adjacent RPM intervals. Local focused verification is GREEN: 31/31 selected refrigeration/chart tests, touched-file Prettier, touched-file ESLint and `tsc --noEmit`. Exact verified product head `5a1df9a08dbe39c4be0f93c6a5e6dc622136d1c3` is GREEN for Core Quality/build, Refrigeration Browser Acceptance, Authenticated Dashboard Acceptance, Disaster Recovery Browser and NEXOLAB Merge Gate. PR #786 squash-merged to `main` on 2026-09-01 and closed Issue #785. No production deployment, Modbus write, hardware write, polling change or telemetry-schema change belongs to #785.

### RFX programme — RFX-01 through RFX-08B completed

RFX-01 / Issue #717 and RFX-02 / Issue #935 remain completed through GREEN PRs #934 and #936. Their accepted registry and `analog-scaling/v1` contracts remain unchanged, and refrigeration circuit/process-role Binding remains reserved for RFX-06.

RFX-03 / Issue #937 is completed. Exact verified PR head `03a9d8eca63b9715d25727e76f26b0a080df793b` passed all 19 registered exact-head workflows. Telemetry Service `34006304654` is GREEN including PostgreSQL migration/full suite, the source-rebind concurrency regression, outage recovery, offline migration SQL and container build; Authenticated Dashboard `34006304684`, Offline Bundle `34006304707`, Capacity Release Gate `34006304699`, and Core CI / NEXOLAB Merge Gate `34006304672` are GREEN. PR #938 squash-merged to `main` as `76b7c76e25233abfe6ee9c40bbdcc98197f6d08b`, and GitHub closed #937 completed.

The accepted RFX-03 contract adds `acquisition-source/v1` Signal binding history with explicit `node_id + equipment_id + channel_id + metric + unit`, organization-safe half-open as-of resolution, explicit profile→source provenance and source/profile consistency under the owning Signal row lock before the existing RFX-02 Decimal scaler runs. Humidity remains `humidity_transmitter / relative_humidity / %RH`, software-only and `hardware_unverified`; software evaluation never persists synthetic telemetry. All historical Codex P1/P2 findings on earlier #938 heads were remediated and their threads resolved. When the final fresh Codex review became unavailable due service quota, the Product Owner explicitly directed continued work without Codex; for #938 the final review gate was therefore manual Team Lead review plus exact-head CI. Manual Team Lead review found no remaining blocking defect. This decision did not authorize deployment or any hardware action.

RFX-04 / Issue #939 is completed. Exact verified PR head `797c0ab1b780644a04bd8a55a5e0c2a137d5adb1` passed all 12 change-impact-routed workflows. Telemetry Service `34016149527` is GREEN including PostgreSQL migrations/full suite with the pressure concurrent source-rebind regression, outage recovery, offline migration SQL and container build; Offline Bundle `34016149529`, Authenticated Dashboard `34016149642`, Capacity Release Gate `34016149508`, and Core CI / NEXOLAB Merge Gate `34016149695` are GREEN. Manual Team Lead exact-head review found no blocking P1/P2 and zero unresolved review threads; final pre-merge evidence is PR comment `5557462943`. PR #942 squash-merged to `main` as `f214b83e03365533ceb7023f0b7f728d01fbc927`, and GitHub closed #939 completed. The accepted RFX-04 contract evaluates only explicit `pressure_transmitter / pressure` identity, preserves `pressure_reference=absolute|gauge`, composes the existing RFX-02 Decimal scaler and RFX-03 locked source/profile resolution, returns source/profile evidence provenance, and never performs gauge→absolute compensation or persists synthetic telemetry. Pressure hardware remains `hardware_unverified`; live polling was not enabled.

RFX-05 / Issue #943 is completed. Exact verified PR head `5f7ac8de85c601f9d57ce4d219f520c62c246685` passed all 12 change-impact-routed workflows. Telemetry Service `34019638916` is GREEN including PostgreSQL migrations/full suite, outage recovery, offline migration SQL and container build; Offline Bundle `34019638885` is GREEN including disconnected startup and update/rollback persistent-data proof; Authenticated Dashboard `34019638863`, Capacity Release Gate `34019638941`, and Core CI / NEXOLAB Merge Gate `34019638884` are GREEN. Manual Team Lead exact-head review found no blocking P1/P2 and zero unresolved review threads; final pre-merge evidence is PR comment `5557847789`. PR #946 squash-merged to `main` as `912f5fdbc65c74e0a5f5d6ea8f8b42193b8732d2`, and GitHub closed #943 completed. The accepted RFX-05 contract adds only the canonical `barometric_pressure_sensor / pressure / pressure_reference=absolute` atmospheric software observation specialization over existing source/scaling contracts, preserves explicit unit/source/profile/evidence provenance, writes no canonical telemetry, uses no standard-atmosphere/weather/internet fallback, and leaves atmospheric acquisition hardware `hardware_unverified`.

RFX-06 / Issue #947 is completed. Exact verified product head `1f0e6db9bb582f20a8c25457d0c9331215f72193` passed all 20 pull-request-triggered exact-head workflows: Core CI / NEXOLAB Merge Gate `34027869498`, Telemetry Service `34027869472`, Offline Bundle `34027869464`, Authenticated Dashboard `34027869461`, Refrigeration Browser `34027869536` and Capacity Release Gate `34027869587` are GREEN. Manual Team Lead exact-head review was clean after fixing organization-unique display-name, binding end-provenance and direct binding-read acceptance gaps; unresolved review threads are zero. PR #950 squash-merged as `6438d1d370d8dabccdfff2229d50642a6da8dfd7`, and GitHub closed #947 completed. The accepted domain adds organization-scoped Refrigeration Circuit identity, append-oriented lifecycle and `refrigeration-circuit-configuration/v1` histories, historical canonical Signal→process-role Binding, direct historical binding reads, PostgreSQL parent-row serialization/non-overlap/immutability guards and typed role quantity/unit/reference compatibility. Existing cabinet placement and controller bindings remain separate. The earlier RFX-06 stopping point was subsequently superseded by explicit focused authorization for RFX-07 / #953, RFX-08A / #957 and RFX-08B / #960; ADR 0010 remains architecture/safety authority. Live polling, production deployment, Modbus/hardware writes and hardware acceptance remain outside the current RFX-08B scope.

RFX-07 / Issue #953 is completed. Exact verified PR head `9be98a10489079caf91d4bc686508328c04faa8c` passed all 15 registered exact-head workflows, including Telemetry Service, Offline Bundle and NEXOLAB Merge Gate; manual Team Lead exact-head review found no blocking P1/P2 and zero unresolved review threads. PR #954 squash-merged to `main` as `e96e812f6bcd863d13805b65581b994dbfd18a70`. The accepted mandatory-local provider remains `coolprop-heos/8.0.0` with exact `CoolProp==8.0.0` / `numpy==2.5.2`, bounded ARM64/offline/resource evidence, explicit dew/bubble semantics and fail-closed unsupported/domain handling. No production deployment, Modbus/hardware write or hardware acceptance occurred.

RFX-08A / Issue #957 is completed. Exact verified head `ea9d0d020a299403da3d9378e9593ff2a388d9ad` passed the clean detached local-candidate verifier and all 15 exact-head GitHub workflows. Telemetry Service `34118367244`, Offline Bundle `34118367211`, Refrigeration Browser `34118367207`, Capacity Release Gate `34118367225` and Core CI / NEXOLAB Merge Gate `34118367212` are GREEN. Authenticated Dashboard `34118367183` initially hit an unrelated existing WebSocket-count E2E flake (19/20 tests passed) and then passed on a same-SHA failed-job rerun; no product code changed. Final Team Lead exact-head review found no blocking P1/P2 and review threads are zero. PR #958 squash-merged as `dc64dcdcfcd7c507fb90a52f938a3d10e1ac79a4`, and GitHub closed #957 completed. The accepted RFX-08A contract remains pure/kernel-only: no database query, migration, runtime activation, deployment or hardware action.

RFX-08B / Issue #960 is completed. Exact verified product head `c1c7f8bc4988c35bc13436c59750f038ddc59811` passed the clean detached verifier and all 20 exact-head workflows. Telemetry Service `34192639978`, Offline Bundle `34192639971`, Authenticated Dashboard `34192639953` and Core CI / NEXOLAB Merge Gate `34192639904` are GREEN; the Dashboard lane required one same-SHA rerun for the known unrelated WebSocket-count flake. Final Team Lead review `5137952445` found no blocking P1/P2 and review threads are zero. PR #962 squash-merged with observed `main` SHA `044e2feeda21e6f84d2b0a589ef3678a1004a923`, and GitHub closed #960 completed. The accepted contract adds immutable organization-scoped calculation-policy authority, independent acquisition-profile acceptance history, ADR-0010 deterministic historical selection from raw `telemetry_samples`, historical Instrument-version replay, independent acceptance/calibration gates and a bounded read-only derived API for the four RFX-08A metrics. No production threshold is seeded or inferred; missing authority fails closed. Production deployment, live polling, Modbus/hardware writes and hardware acceptance did not occur.

Security/CI interrupts discovered during the attempted RFX-01 verification were completed independently because they affect the presentation baseline: #723 / PR #724 merged at `8e9333fe76bce4a5babccaf7a3bedf35c5fe49bb`, and #719 / PR #721 merged at `1f2654dec0f02263aec6c2314187cfa62e5723e9` with exact-head Container Supply Chain, Telemetry service, Core CI and NEXOLAB Merge Gate GREEN. Issue #722 triage is completed. The exact Device Agent `libexpat1/CVE-2026-66046` maintenance decision remains separately reviewable through **2026-09-02**.

Bounded production deployment #755 successfully activated historical-main target `ff86b10b71c8e5252c15baaf4183adbf42f30f18` on 2026-08-29 with `DEPLOYMENT PASSED` evidence at `runtime/deployments/20260829T154823Z`. This target contains #709 and #711 while intentionally excluding later #729 product/runtime scope. Real runtime acceptance for #709 and #711 is PASS and controlled-source version-management adoption is recorded; #755 runtime work is complete. Existing hardware/recovery blockers remain separately documented.

## Issue #733 — canonical project-state formatter boundary

Repository maintenance now excludes canonical `.project/*.json` State Model v2 files from Prettier formatting while leaving all ordinary formatter behavior unchanged. `scripts/validate-project-state.py` remains the sole formatting authority for `ACTIVE_SPRINT.json` and `LAST_CHECKPOINT.json`. The lint-staged v17 regression harness now stages canonical state JSON, runs the production lint-staged configuration and verifies byte-for-byte staged-state preservation. Formatter-only paths `.prettierignore` and `scripts/tests/lint-staged-v17.mjs` are also classified as known dependency/toolchain changes: they retain full Core quality/build but no longer fail closed into unrelated dashboard/offline/refrigeration external workflow requirements. The change-impact regression matrix passes 29/29. This fixes the deterministic Husky/CI routing conflicts reproduced during Issue #729 checkpointing without changing application or runtime behavior.

## Issue #729 Embraco refrigeration digital twin

Issue #729 is **completed** and PR #736 is merged. The accepted exact PR head is `c30a0d3b6cdb310652f9fc11f817ca2d986f77c4`. Exact-head GitHub verification is GREEN for Core Quality/build, Telemetry service, Refrigeration Browser Acceptance, Authenticated Dashboard Acceptance after one controlled rerun of a transient unchanged-product-code failure, Offline Bundle, Disaster Recovery Browser, Security Browser Acceptance, Device Agent Fleet Acceptance, Container Supply Chain and the NEXOLAB Merge Gate. The GitHub merge result was observed on `main` at `9b9f8cb74e98d3cd0f3162c8a883f02245344333`; that volatile merge/main fact is an observation and does not replace the exact verified product head.

The completed vertical slice adds a strict FC03-only Embraco Sync profile, reusable controller-to-refrigeration-equipment binding, persisted latest/history integration, operator tabs `Огляд / Схема / Графіки / Контролер`, periods `1 год / 12 год / 24 год / Кастом`, state/relay/alarm timelines, and a time-weighted compressor runtime duty calculation with explicit coverage and continuity-gap handling. Temperature/control engineering scaling remains fail-closed until real hardware correlation confirms it; raw values are not presented as verified °C.

No `EMBRACO_UNIT_IDS=2` production activation, production migration, runtime deployment, Modbus write, controller parameter change or hardware write occurred. The earlier local heavy-browser reboot risk is closed as a repository merge blocker because the full exact-head GitHub acceptance is GREEN; it does not authorize production activation.

## Active presentation-readiness chain after #729

Issue #730 is **completed** and PR #731 is merged. Exact verified head `ca030f78e6a2412ec7a993a82ff8542ccd76181d` is GREEN for Core Quality/build, Telemetry service and NEXOLAB Merge Gate; all review threads are resolved, and GitHub closed Issue #730 as completed after squash merge `01443205bfeba28cfcc2192e5d290a9add9b24fe`. Fresh approved-workstation Opera/Tailscale acceptance passed on **2026-08-29**: `/inspection-login` automatically redirects into the normal authenticated shell without Product Owner credential input; Settings identifies `ChatGPT Opera Inspection` with role `Спостерігач`; REST snapshot synchronization and WebSocket are active. The helper runs as isolated non-login OS principal `nexolab-inspection`; its private directory is `0700`, config/credential files are `0600`, and ordinary `nexolab` cannot read the credential. Credential exchange remains behind the root-owned `0600` Unix socket plus exact Tailscale identity/source checks; plain HTTP is loopback-only, non-loopback login targets require HTTPS, DNS HTTPS targets must exactly match `expected_host`, and invalid runtime config fails closed with HTTP 503. Serve remains tailnet-only, direct frontend `/inspection-login` is HTTP 404, a non-approved Pi identity is HTTP 403, and production Dashboard `:3000` remains HTTP 200. No credential/token values were collected and no product/runtime deployment, Modbus write or hardware write occurred.

Issue #725 (`CI-OPT-01`) is completed and PR #743 is merged. Exact verified head `7070ba520f482208beb47f36435a33324ff0c2e0` is GREEN for Core Quality/build, Telemetry service, Authenticated Dashboard Acceptance, Offline Bundle, Refrigeration Browser Acceptance and NEXOLAB Merge Gate. The repository now provides a detached clean-worktree local candidate gate with dependency-free state-only verification, full Core non-state planning, exact Node/NVM fallback, automatic Compose validation for deployment/runtime changes and fail-closed unknown-path handling. A real state-only candidate was verified GREEN. Full non-state local verification is intentionally directed away from the production 4 GB Raspberry Pi when it would risk competing with runtime services.

The post-#730 presentation-readiness chain has now completed #802, #803, #804 and real production acceptance #805, including the independent #826 correction discovered during browser acceptance. TG-01 / #822 is also merged GREEN. #201/#202/#585 remain hardware/evidence-gated; RFX-01 / #717, RFX-02 / #935 and RFX-03 / #937 are completed. At that historical point Issue #940 was reconciling the post-merge durable state and RFX-04 / #939 was the next Ready RFX product Work Package; both have since completed. The former RFX presentation hold was lifted by the Product Owner on 2026-09-05. #200 is closed after the Product Owner de-scoped its residual physical-inspection criteria without claiming hardware verification. Issue #732 is closed not-planned because #733 established the accepted canonical State Model formatter boundary, and #720 is closed completed because the merged refrigeration/DR acceptance selects the authoritative `Схема` route and exact-head DR verification is GREEN.

## Issue #753 — bounded historical-main deployment authority

The Product Owner explicitly authorized controlled Raspberry Pi deployment/runtime verification for Issues #709 and #711 on **2026-08-29**. The bounded runtime target is `ff86b10b71c8e5252c15baaf4183adbf42f30f18`: current deployed `ff796b1f...` → #709 `3f73e81f...` → #711 `ff86b10b...`. Current `main` contains later product work, including #729 Embraco, that is outside this deployment authorization.

Issue #753 is **completed and merged** in PR #754 at merge SHA `76fa83a80e2eef82ae6f6e7c616a0dbe9352a5c8`. Canonical verified implementation head `b8fb31de3c14ee6c0c000ccbd548adf2f202f4c4` has 51/51 focused safety checks, exact-head Core/Telemetry/NEXOLAB Merge Gate GREEN, fresh Codex review with no major issues, and all deployment-safety threads resolved. The final state correction head `8c144ea0d6a0d7c0ca0ec6ea46d78618f73931d9` is also exact-head GREEN and clean-reviewed. No product runtime mutation occurred in #753.

## Issue #760 — Embraco Unit 2 production activation

Issue #760 production/runtime acceptance is complete for **physical controller #2 only**, mapped to Embraco Unit ID 2 on `rs485-embraco`; controller #1 is test-only and Unit 96 remains excluded. Repository-owned controlled deployment `runtime/deployments/20260830T202942Z` passed on exact source `20bb9ca473395a0c64267b9b08523c31404f41e6` using verified ARM64 frontend artifact run `33330031287` / artifact `9737449091`. Pre-cutover SQLite snapshot SHA-256 `a0d2fdd29d9d51c356476215b8d25aa9a8c8a79915716cdfd684ba5c5c9e56ab` captured revision 18 with quick-check OK. Post-cutover schema head is `20260828_0027`; persisted registry revision 20 has `embraco-2` active on `rs485-embraco` while LE-01MP Unit 201 remains disabled on `rs485-main`.

Real Unit 2 FC03-only telemetry is live and durable. Device Agent is healthy in `modbus` mode, MQTT connected, queue depth zero. PostgreSQL latest/history contains verified compressor speed, control state, relay bits and alarm bits. Temperature, setpoint and hysteresis remain NULL/`unknown`, so unverified engineering scaling is not presented as production data. `Cool jet` is bound to `EMBRACO-2` through the domain repository with security audit event `abe4e8a9-bd8b-4e35-b182-06fd6c8330a3`. Long-run evidence observed 9,191 Embraco rows; the one-hour compressor-speed window had 60 valid samples, max gap ~60.0 s, ~98.3% observed coverage and ~59.3% duty.

Source/version authority is now recorded successfully as `controlled_source_deployment` for exact source `20bb9ca...`, linux/arm64, LOCAL_LAN, schema `20260828_0027`, health `ready`, evidence `runtime/deployments/20260830T202942Z`. For browser acceptance, exact-source tailnet inspection artifact run `33386182467` / artifact `9755897067` was verified (linux/arm64; HTTPS API; WSS telemetry; local auth; 17,125 runtime-file hashes) and served on `127.0.0.1:3102`. Opera `/inspection-login` automatically authenticated `ChatGPT Opera Inspection / viewer`; REST snapshot synchronized and WebSocket was active. The real `Cool jet` production page showed `Embraco Online`, `Cooling`, compressor 2142 rpm / Running, relay states, no controller alarms, and cabinet/evaporator/condenser as `— / Scale unverified`. The Connector cannot press client-state tab buttons, so interactive tab/history behavior is covered separately by the exact-head Refrigeration Browser Acceptance workflow, which is GREEN.

Acceptance PR #779 changed only canonical `.project/**` state. Final state head `46cefa4949390e4747d6c9162a17d8831d6fd31c` passed exact-head State integrity and NEXOLAB Merge Gate, then PR #779 squash-merged to `main` at `72d67360b198e78322b0e2c2dfec5447e02856a2`, closing Issue #760 as completed. No Modbus write, controller/hardware write, destructive database restore or product-data deletion occurred.

## Issue #772 — persisted Embraco physical-bus identity

Issue #772 is completed and PR #773 merged GREEN. Exact candidate head `6bdb215de6a54de6aa0fc52f4089347e8bdfa556` passed focused and full Device Agent verification plus production-copy reproduction. The fix parses explicit bus topology before registry load and atomically persists topology-aware Embraco enrollment, proving `embraco-2.bus_id=rs485-embraco` after first load and restart while preserving Bus 1 lifecycle/cadence, Unit 201 disabled state and legacy single-bus compatibility.

## Issue #755 — bounded #709 + #711 runtime activation and acceptance

Issue #755 runtime work is **complete**. The Product Owner-authorized bounded deployment passed at `runtime/deployments/20260829T154823Z` on exact historical-main source `ff86b10b71c8e5252c15baaf4183adbf42f30f18`, intentionally excluding #729 and later product scope. Post-cutover Telemetry, PostgreSQL, MQTT, Device Agent and Dashboard health are GREEN. The verified ARM64 frontend release is `ff86b10b...-20260829T154823Z`; candidate verification used isolated port `3101` because the persistent Opera inspection frontend legitimately owns `3100`.

Issue #709 production acceptance is PASS on the existing Saved Dashboard `Issue 369 Pi Acceptance`: 359 real export rows over 2h, including 120 numeric valid `108-01 / temperature.probe` rows keyed as `K108` with 24.2–24.6 °C values; inventory/latest independently resolves `K108` at 24.4 °C valid. Issue #709 is closed completed. Issue #711 production acceptance is PASS on 8,573 raw 24h active-power rows: exact cadence-aware target logic reduces to 717 render rows with 7 durable breaks, 0 inferred breaks, preserving genuine long silent/runtime gaps while eliminating the former normal-jitter false segmentation.

Controlled-source version authority is also recorded successfully from canonical `main`: `deployment_authority=controlled_source_deployment`, `source_commit=ff86b10b...`, `schema_head=20260820_0026`, `platform=linux/arm64`, `runtime_mode=lan`, `health=ready`, `known_packaged_release=false`. This metadata adoption did not restart runtime or mutate PostgreSQL, MQTT, Device Agent or industrial equipment. No Modbus write, hardware write, cadence mutation, product-data deletion or named-volume deletion occurred in #755.

## Issue #757 — PostgreSQL compressed-backup capacity prerequisite

Issue #757 is completed and merged in PR #758. The capacity guard measures the read-only compressed `pg_dump -Fc` stream with the existing safety margin, rejects inherited cache authority, preserves conservative `pg_database_size()` fallback, and keeps all prior reserve/build thresholds. Implementation verification remained 14/14 capacity tests, 55/55 focused deployment safety, exact-head Core/Telemetry/NEXOLAB Merge Gate GREEN and clean manual review. The merged correction enabled the successful #755 bounded deployment without deleting protected evidence, recovery assets, Docker named volumes or product data.

## Recently completed production-readiness boundaries

Issue #245 is completed with real Raspberry Pi standalone hardware evidence. Issue #444 LOCAL_LAN user administration, #646 protected `main`, #667 CVE lifecycle reconciliation and #673 state reconciliation are also completed.

## Durable baselines

Latest accepted commissioning feature baseline remains `96e4e65b0356656ddbaa4519d5302c19f4b749a5`; the currently deployed LOCAL_LAN source is `039e37ac4b91903e5f8ee33de2603e40c308de90` after the Product Owner-authorized #1050 cutover. The latest accepted Overview/UI product baseline remains Issue #1001 head `b245b48e7ab64a42680fb9d516646926b45d1b41`.

Controlled deployment evidence for the current source is `runtime/deployments/20260917T131852Z`, with source `442e0c55a87cd83fba71be769ac39d170cc0d61f` retained as rollback authority. Runtime health, 53-target acquisition, GID 46 FTDI access and the bounded real Unit 35 FC03-only preflight are accepted. AK-CC25 scheduled targets remain `0` and production activation remains intentionally disabled. Temperature/control engineering scaling remains explicitly unverified where existing production semantics are unknown. The only open #1050 acceptance boundary is the normal authenticated operator UI/API walkthrough.

## Issue #675 source-to-packaged authority

Software implementation adds one bounded `establish-package-authority` host command. It accepts only trusted `controlled_source_deployment` lineage and an exact host-validated staged bundle with matching source commit, platform, schema, runtime mode and local-auth boundary. It holds the worker and update-plane locks, requires capacity and a verified non-empty PostgreSQL backup, records persistent-volume identities, preserves hardware/bridge/standalone overlays, performs a rollback-aware source-to-packaged Dashboard handoff, requires exactly one Alembic head, proves the real Modbus path on the same stable RS-485 topology, and commits catalog-backed packaged authority only after volume identities remain unchanged. The packaged record carries forward hardware authority so later update/rollback operations must retain the hardware overlay and re-prove the same hardware contract.

Legacy controlled-source records may derive missing Dashboard/auth identity only from their exact immutable deployment evidence with matching source commit and runtime mode. The full version-management matrix passes 63/63; Python compile, shell syntax and `git diff --check` also pass. Exact-source runtime packaging is now decoupled from recovery tooling through digest-bound `source_commit`/`tooling_commit` provenance, and verified offline image references are activated before any Compose-based backup or post-install verification. Exact-head CI, Telemetry service, Offline Bundle and NEXOLAB Merge Gate were GREEN for the completed #675 implementation. Actual packaged installation has not been executed on the Raspberry Pi.

## Issues #677 / #679 ARM64 package acceptance

#677 is merged and completed at PR #678. Its first real post-merge ARM64/local-auth run `32812878575` correctly failed closed on the QEMU-specific Device Agent Docker health timing gap, which was fixed by #679 without changing the pinned runtime source or native production health semantics. #679 merged at PR #680 and replacement run `32832798392` is GREEN for tooling `431f2a28a8ebf7b86536e5059b381b75d2c5b1a3`, exact deployed runtime source `cc27b609eea2917b97da96003a08e5c84a7edbb1`, `linux/arm64`, immutable LOCAL_LAN endpoints and local auth. Accepted artifact `9558305055` has GitHub/local SHA256 `25057b85a6b096275d3cadef8f03f3dfa8e608e1a3160932aec73d3a368fe74f`; the inner recovery bundle SHA256 is `587b88b53634084be89f1d1fd96c96eb77549655a6f8dbe76d57c16e8c818517`. Manifest/provenance record ARM64, runtime source `cc27b609...`, tooling `431f2a28...`, local auth, no packaged secrets, no mandatory runtime network/paid service and no volume deletion. Hosted update/rollback preserved named-volume identities and local-auth refresh/session/RBAC continuity, including rollback logout revocation.

## Issue #832 — current-source ARM64/local-auth recovery refresh

Issue #832 is repository-complete for the hosted/isolated software-package boundary. Offline Bundle run `33653777090` used tooling `151fbc17f6ba41efb0e5deda474bbadd32fb435e` and exact deployed runtime source `893573a86faf6629e5e3cefc0e41c47230a7f8c7` on `linux/arm64` with local auth. The disconnected stack started with container egress blocked and pull disabled; local-auth continuity passed; update and rollback each preserved all required named volumes, markers and authentication continuity. Accepted artifact `9856886787` is 566,760,176 bytes with artifact SHA-256 `4646304898dba1809bb649fc6c3950c918b6ce291240e525507e7a600105e11b`; recovery bundle SHA-256 is `234b93648d25245730c0c845c6a3cd267625d07c1f4dfbaf263fb552b1257ea1`; captured manifest SHA-256 is `1589c151715a4309a8ad75887251d14b025e6e860531f13b3fe477ace92e589d`. No Raspberry Pi restart, production restore/cutover, Modbus/hardware write, persistent-data deletion or named-volume deletion occurred.

## Issue #189 recovery boundary

The stale hosted recovery-package lineage is cleared by Issue #832: the currently authoritative deployed source `893573a86faf6629e5e3cefc0e41c47230a7f8c7` now has GREEN hosted ARM64/local-auth disconnected-runtime and update/rollback preservation evidence. Issue #189 remains blocked on the **actual-host** acceptance boundary: current-source central/edge reboot and recovery evidence plus controlled power-loss behavior where explicitly approved and safe. Hosted/QEMU evidence must not be represented as actual Raspberry Pi power-loss acceptance.

## Current soft blockers and operational observations

- #723 CI routing maintenance and #719 security reconciliation are completed and merged; #722 triage is closed. Their exact-head verification is durable evidence for the current presentation baseline.
- #696 replaced the refrigeration structural-snapshot history scan with the bounded `telemetry_latest` projection. Real Raspberry Pi SQL evidence improved the affected 84-channel KK2 lookup from `85874.034 ms` to `1.853 ms`; the previous #698 hosted-runner allocation blocker is cleared.
- Authorized telemetry-retention maintenance on 2026-08-26 created and checksum-verified a PostgreSQL backup before deletion. Confirmed completed cleanup is 3,784,832 old `telemetry_session_contexts` rows plus 250,000 old `telemetry_samples`, followed by `VACUUM FULL ANALYZE telemetry_session_contexts`. Full deletion of all sensor samples before 2026-08-20 was not completed and must not be reported as completed retention.

## Hardware validation backlog

- #200 — completed for current product scope: dual-bus runtime ownership and safe read-only commissioning boundaries are documented; the Product Owner de-scoped residual photos/physical inspection on 2026-09-05. Unit 115 physical reality, full cable topology, termination/bias/shielding/grounding and electrical duplicate-ID exclusion remain explicitly **not hardware-verified** and are not release blockers.
- #201 — normal-operation LE-01MP semantics are accepted; controlled restart/power-cycle discontinuity evidence remains pending.
- #202 — representative XJP60D firmware/semantic portability still needs real hardware evidence.
- #585 — W2 / Unit 201 handback remains blocked until external RS-485 ownership is released and physical handback is approved.

## Security maintenance

Issue #829 is completed through merged PR #831 at exact verified head `7435610de95858ed1a454b396752177293dca9c1`; its seven pre-existing HIGH exceptions remain bounded to the consolidated **2026-09-05** review. Issue #834 is also completed through merged PR #836 at exact verified head `7d4b0c8b55da862b57c16358126cfd7c856445da`; Container Supply Chain run `33689268672`, Telemetry Service run `33689268665`, Core Quality/build and NEXOLAB Merge Gate run `33689268663` are GREEN with zero unresolved review threads. #834 adds only two exact HIGH-only Telemetry exceptions for `libsystemd0/libudev1 + CVE-2026-16742` through 2026-09-05 after proving the `systemd-homed` path absent and unsafe package purge rejected. TG-02 retains 17 exact Telegram Gateway HIGH-only exceptions under the same consolidated review boundary. None of these repository decisions authorizes production deployment, Modbus write or hardware write.

## Issue #707 Saved Dashboard export and chart workspace

Repository-side software verification is complete for exact product/test head `1ca06521628e5936c9c00fb94ef895d6abfa1c21`. The persisted CSV endpoint accepts the legacy browser identifier `Europe/Kiev` through explicit canonicalization to `Europe/Kyiv` while invalid identifiers remain fail-closed. Saved Dashboard line/area series now consolidate across equipment and split only when the canonical five-axis readability budget is exceeded, preserving persisted series order; value/gauge-only dashboards do not create empty chart panels. Core CI, Telemetry service, Authenticated Dashboard Acceptance, Offline Bundle, Container Supply Chain and NEXOLAB Merge Gate are GREEN, and the fresh Codex review is clean. Generic Live Data equipment-centric grouping remains unchanged.

#707 was subsequently deployed through the controlled LAN path at `/home/nexolab/nexolab-platform/runtime/deployments/20260827T101743Z` and passed deployment readiness/smoke gates. Operator acceptance confirmed the consolidated graphs and CSV download action. CSV content validation exposed #709: temperature-controller telemetry rows were omitted because Live Dashboard resolved catalog identities such as `DIXELL-108` while persisted telemetry uses `K108`. No Modbus or hardware write occurred.

## Issue #709 Saved Dashboard sensor export identity regression

Repository implementation remains verified/merged through PR #710. Production runtime acceptance is now complete on deployed source `ff86b10b...` using the pre-existing active Saved Dashboard `Issue 369 Pi Acceptance`, not seeded/mock telemetry. The deployed exporter returned 359 real rows over 2h, including 120 `108-01 / temperature.probe` rows keyed as `K108`, all numeric and valid with range 24.2–24.6 °C. The Live Dashboard inventory/latest query also resolved `108-01` as `K108` with latest 24.4 °C valid. The former header-only temperature-controller CSV defect is therefore closed on the Raspberry Pi. GitHub Issue #709 was closed completed on 2026-08-29.

## Issue #711 Energy history continuity regression

Repository implementation remains verified on product head `da3569969ad39be4e409fe91bc0821e2587368a0` and is included in deployed historical-main target `ff86b10b...`. Real post-deployment verification used 8,573 raw 24h active-power records from the three live meters and acquisition-registry revision 18. Exact continuity/downsampling logic produced 717 render records with 7 durable breaks and 0 inferred breaks, compared with the pre-fix 448 false breaks observed for the same 717-record shape. Remaining breaks correspond to genuine long silent/runtime interruption boundaries, while normal ~30 s cadence jitter is no longer segmented. No interpolation, acquisition-cadence mutation, Modbus write, hardware write or persistence mutation was introduced.

## Issue #1012 — HIGH container exception revalidation

Issue #1012 repository security scope is completed on verified implementation head `24d99f6f30b90ca4bb3d4fca00515ddec11981cf` in PR #1013. Fresh no-cache Container Supply Chain evidence corrected the registry from 92 to 80 exact HIGH tuples by retiring 12 stale Device Agent / Telegram Gateway Python and SQLite exceptions. The corrected registry matches fresh HIGH findings 80/80 with zero CRITICAL findings. Current source reachability was rechecked; retained exceptions are bounded only through **2026-09-21** and the policy fails closed as expired on 2026-09-22.

Exact implementation-head Container Supply Chain run `34828653792`, Telemetry Service run `34828653794`, Core CI / NEXOLAB Merge Gate run `34828653811`, 34/34 focused policy tests, State Model validation and review-thread check are GREEN. PR #1013 passed its final exact-head gates and squash-merged to `main` as `2c30e7cb11eed892093f8ceb8bf94cb88fee7f75` on 2026-09-14; Issue #1012 is closed completed. This maintenance changes no accepted/deployed product baseline and performs no production deployment, runtime restart, persistent-data mutation, Modbus write or hardware write.

## Issue #1014 — post-merge state reconciliation

Issue #1014 is completed in repository state scope. Verified state-only head `68270a8bb55fa3625b26d003a8e703829671562c` records PR #1013 merged into `main` as `2c30e7cb11eed892093f8ceb8bf94cb88fee7f75`, preserves the #1012 security evidence and 2026-09-21 fail-closed exception boundary, and keeps accepted/deployed product baselines unchanged. Exact-head State integrity and NEXOLAB Merge Gate were GREEN with zero unresolved review threads; PR #1015 then squash-merged to `main` as `9b501927f671e97f46494bb0ec75b284ce50d476` on 2026-09-14. No product/runtime acceptance is implied by the state update.

## Issue #1016 — final post-merge checkpoint reconciliation

Issue #1016 is completed in state-only repository scope. Verified state head `ec233301a779098d69296f2713e9d95a10c1fdd8` passed exact-head State integrity and NEXOLAB Merge Gate run `34837116495` with zero unresolved review threads. The canonical checkpoint no longer instructs merging already-merged PR #1015; at #1016 completion no independent Ready software Work Package was selected. That historical queue state has since been superseded by #1037 completed, #1031 temporarily blocked in review, and active CI repair #1042. The next fail-closed HIGH container exception review remains due no later than **2026-09-21**. Accepted/deployed product baselines remain unchanged and no production/runtime or hardware action occurred.

## Runtime and safety boundary

Core NEXOLAB remains `LOCAL_LAN` / offline-first with no mandatory public internet, paid runtime service, CDN, remote font or external runtime API.

#679 hosted-QEMU acceptance is completed; its GREEN evidence does not authorize Raspberry Pi runtime mutation. Package authority/staging/activation, `establish-package-authority`, source→packaged transition and actual-host update/rollback remain production cutover boundaries requiring separate approval. No destructive restore, persistent-data deletion, named-volume deletion, Modbus/controller write or hardware write is authorized.

## Issue #925 — Next.js 16.3.4 security maintenance

Issue #925 is completed through focused Dependabot PR #774. Exact head `c04449cd0f8121384061165d516a760c888a8286` changed only `package.json` and `package-lock.json`, upgrading Next.js `16.2.12` to `16.3.4`. The local candidate verifier was GREEN for dependency policy, formatting, lint, typecheck, 143 Vitest files / 697 tests and production build; exact-head CI, Authenticated Dashboard Acceptance, Offline Bundle, Refrigeration Browser Acceptance and NEXOLAB Merge Gate were GREEN. PR #774 squash-merged to repository `main` as `573bbe06d073fd275943b508f7edc23b96ffefd4`. Repository synchronization does **not** imply production deployment; deployed runtime authority remains unchanged.

A production-only audit comparison showed the candidate improves the finding count relative to the previous main while retaining two pre-existing transitive findings (`postcss` / `nanoid`). Those findings are explicitly separated into Issue #926 rather than being mixed into #925. No production/site cutover, Modbus write, hardware write, data deletion or named-volume deletion occurred.

## Issue #926 — pre-existing PostCSS / nanoid production audit findings completed

Issue #926 is completed. The focused remediation removed only the stale root PostCSS override and resolved the production lock closure to `postcss 8.5.23` / `nanoid 3.3.18`; Next.js remains `16.3.4` and the separately justified Sharp override remains `0.35.3`. Production-only npm audit is zero findings and dependency policy remains GREEN.

PR #929 exact head `391c7f3ed5c325fae93a404eddb4de18792b6766` passed Core CI / NEXOLAB Merge Gate run `33988079240`, Authenticated Dashboard Acceptance `33988079213`, Offline Bundle `33988079212`, Refrigeration Browser Acceptance `33988079209`, and all other registered exact-head workflows. It squash-merged to repository `main` as `2341f9030c079eb61c4e9ce05fb060e80b2f91fd`. No production deployment, runtime mutation, Modbus/hardware write, data deletion or named-volume deletion occurred.

### RFX-04 / Issue #939 — completed and merged

RFX-04 exact verified head `797c0ab1b780644a04bd8a55a5e0c2a137d5adb1` is complete through PR #942. The software-only pressure observation contract composes the accepted RFX-01 Instrument `pressure_reference=absolute|gauge`, RFX-02 `analog-scaling/v1` Decimal scaler and RFX-03 `acquisition-source/v1` source/profile lock boundary. It preserves gauge versus absolute provenance, returns source/profile evidence provenance, never performs atmospheric compensation and never persists evaluated values as canonical telemetry.

Local verification passed `52` instrumentation tests with `13` PostgreSQL-only skips; those skipped paths were subsequently covered by exact-head Telemetry Service `34016149527`, which is GREEN including PostgreSQL migrations/full suite and the pressure concurrent source-rebind regression. Husky lint-staged/Prettier and commitlint passed before the exact-head commit. All 12 routed exact-head workflows are GREEN, including Offline Bundle `34016149529`, Authenticated Dashboard `34016149642`, Capacity Release Gate `34016149508` and Core CI / NEXOLAB Merge Gate `34016149695`. Manual Team Lead exact-head review was clean with zero unresolved review threads. PR #942 squash-merged as `f214b83e03365533ceb7023f0b7f728d01fbc927`. Production runtime remains at deployed source `9a3556b25b257396d15db80af591d1cc3684b8f7`; no deployment, restart, Modbus/hardware write or hardware acceptance occurred.

## Issue #1601 — Embraco Sync Unit 2 on A10Q2SIF → KK1 (read-only diagnostic, 2026-11-19)

The existing live refrigeration target is **CoolesSlim VCC L1250**, code `11111`, KK1, PostgreSQL identity `ece48888-d73e-44d6-a11d-2804a10d4cb9`. The new physical Embraco Sync on FTDI stable adapter `A10Q2SIF`, commissioning bus `commissioning-c4b6e68057fa4c7f`, Unit 2, profile `embraco-sync-fc03-v1.00.04`, passed real read-only Device Agent preflight (`hardware_verified`, 7 checks, 4 observations, 133ms; **zero Modbus/hardware writes**). This verifies physical FC03 communication only, not polling activation or target association.

Existing legacy `EMBRACO-2` is still **actively bound to CoolJet / KK2** (`7d98aa06-2942-4b2a-b124-1278d8339eb3`); the latest legacy PostgreSQL `telemetry_latest` capture is `2026-11-05T14:17:06Z`. Three new commissioning attempts returned `recovery_required` following Device Agent HTTP `422`, and no new session was activated or bound to KK1. Current registry/telemetry/controller binding logic keys Embraco only by node+Unit ID, preventing two independently monitored physical buses with the same Unit ID. Old association and historical telemetry MUST remain untouched.

Implementation Work Package: https://github.com/eNgine9r/nexolab-platform/issues/1601. Branch prepared from `origin/main` in separate worktree: `feature/1601-embraco-bus-scoped-kk1`. Actual Codex implementation attempt returned provider usage limit; NEXUS provider tools were unavailable. No implementation changes, source tests, PR, merge, production deployment, DB writes or network changes for Issue #1601. Existing Sprint selection (Issue #1585) is preserved. Next: implement and verify additive bus-scoped Embraco identity and binding via Codex when quota is available; verify no historical KK2 effects; require separate protected runtime approval and real persisted live evidence before GREEN.

## Issue #1601 — KK1 physical Embraco transfer completed on actual site (2026-11-19)

**Owner correction:** `Embraco Sync` / Unit 2 is the **same physical controller** previously at CoolJet/KK2, not a second independent instrument. Owner explicitly requested its immediate reassignment to **CoolesSlim VCC L1250 / KK1**, code `11111`. The earlier proposal for new bus-scoped Embraco identities is superseded by the confirmed hardware reality; no source-level identity change is required. Historical telemetry identity `EMBRACO-2` remains unchanged.

A tested and SHA-validated Edge registry candidate moved the existing, initially disabled `embraco-2` device from retired `rs485-embraco` to already present FTDI `A10Q2SIF` / `commissioning-c4b6e68057fa4c7f` (9600 8N2), retaining all 13 original channel IDs. A verified private SQLite backup was created before one audited registry update; Agent restart loaded the new bus and stayed healthy. A physical FC03 preflight of Unit 2 succeeded (7 checks, 4 observations), with one prior intermittent timeout and a kernel USB disconnect that requires continued monitoring.

PostgreSQL controller association was transferred in **one audited transaction**: CoolJet/KK2 legacy binding soft-unbound, target KK1 now active binding `e9a84aeb-abe5-4096-bdc1-0cb9d90d8f55`, legacy history untouched. Device Agent read-only activation `e6d03479-ceac-41fa-850a-fa978fc5c72b` returned `active`, registry revision **54**, **13/13 targets** active, no Modbus or hardware writes. PostgreSQL contains 13 new latest readings with two successful cycles **26/26, 0 communication failures**; four metrics valid (control state, compressor speed, relay state bits and alarm bits) and nine sensor/other fields `unknown` (not verified for temperature), timestamp at least `2026-11-19T13:29:46Z`. LAN Dashboard :3000 and Telemetry API :8082 HTTP 200; Device Agent and Telemetry healthy.

Site transfer is complete but UI browser acceptance and offline reboot after activation were not run. Previously failed/cancelled quick onboarding sessions remain as historical failed attempts; do not replay their activation. Next independent tasks: inspect missing/unknown Embraco probe metrics, monitor USB disconnects, reconcile stale quick-onboarding status without duplicate identity, and separately address #1399/#1409 LAN-overlapping Docker CIDRs.

## Issue #1603 — Embraco KK1 probe charts and export (source candidate; 2026-11-19T13:55:59Z)

The owner-required temperature in the volume (Embraco cabinet FC03 register 2) and defrost/evaporator probe (FC03 register 3) already have persistent raw samples under controller identity `EMBRACO-2`, newly bound to CoolesSlim VCC L1250/KK1. Because the Embraco raw-to-°C coefficient has **no accepted HMI evidence**, existing backend correctly records `value=null`, `quality=unknown`, `raw_value=uint16`. No site temperature scaling was activated.

Issue #1603 source branch `feature/1603-embraco-probes-chart-export` adds two separate **signed raw register** probe traces with clear Ukrainian labels and an explicit `not °C` notice, while the existing °C temperature graph continues to display _only_ verified engineering values. Both raw and validated traces use established historical period selection (1/12/24h/custom), series visibility, cursor and zoom. The existing CSV export now includes both probe channels with UTC+local time, original and signed 16-bit register values, quality, channel/event identity and calibrated °C only when backed by `quality=valid`. CSV formula-neutralization and existing compressor/relay analysis are preserved.

For the _same controller physically relocated from KK2_, KK1 controller history is now bounded by `refrigeration_controller_bindings.bound_at`; earlier KK2 history remains in PostgreSQL but cannot be presented as KK1 measurements. No backend schema, Device Agent, current site configuration, hardware/Modbus writes, or runtime cutover is included.

Actually run: 27/27 targeted tests (4 suites), 271/271 refrigeration module tests (37 suites), touched-file Prettier and ESLint PASS, TypeScript `tsc --noEmit --incremental false` PASS, `git diff --check` PASS. Production build not run on active Raspberry Pi; hosted exact-head CI and release/offline evidence pending. Real Celsius acceptance remains blocked by physical controller/HMI scale correlation.
