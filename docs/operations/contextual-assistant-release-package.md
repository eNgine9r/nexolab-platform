# Shared frontend for doors and the assistant

## Shared UI 2499

**2026-12-15 · Installed and verified.** The owner approved the shared LAN and HTTPS update. Operator Broker prepared 29de6cb2 without changing the active UI (receipt 1216) and switched both entries from 0fb0aa04 (receipt 1217, GREEN). Both local listeners reported 29de6cb2 / UJ7xc4SSKuMKz86icnf8U by 12:09:15 UTC on 15 December 2026.

| Item              | Source                                     | Build                   | ZIP SHA-256                                                        |
| ----------------- | ------------------------------------------ | ----------------------- | ------------------------------------------------------------------ |
| Rollback target   | `0fb0aa04ffc8b8ff3300eb66c897c2da2cb132e5` | `FMbB4_L4DnweKHLgs4ZWR` | `8b8e6c9a08177cab4841a3e6004f0ce5c5b27cf974f05b126495c6c69b351c2e` |
| Installed release | `29de6cb20fe65410a9d023dcc2ecc08ad26bd1e6` | `UJ7xc4SSKuMKz86icnf8U` | `58f8f991470f330c64e21e816886018aafb364783dfd5c6c18d0a40004f99267` |

The launcher stays clear of the alerts bell. The door form expires stale snapshots within seven seconds and reconciles uncertain delivery for up to 22 seconds without retrying the command. The bridge, session API and stand service are unchanged. A command without a matching receipt requires a check on the stand before a manual retry.

- [Release review #2500](https://github.com/eNgine9r/nexolab-platform/pull/2500) combines #2498 and the deployed #2496 workflow. Keep the changes to `door-opening-workspace.tsx` and its tests from `29de6cb2` in the next integrated source. Do not merge the evidence branch as a substitute for #2496.
- CI 49531278497 passed 2,970 tests, the build and the merge gate. Exact-head review was clean. Archify 49531279142 and the release comparison retained all 36 routes and nine door signals. Test Sessions 49531279221 passed 5 scenarios. Authenticated dashboard 49531286847 passed 54 scenarios including responsive launcher geometry, plus the acquisition invariant. On the Pi, verified the ARM64 artifact from run 49531281529 and its predecessor independently. All 12 artifact checksums and 17,828 runtime files per ZIP passed. The dependencies, same-origin settings and local auth match.
- All 13 LAN pages returned 200. Each local listener served 16 scripts and 2 stylesheets for /doors and /assistant. Both sets contained the fixed launcher and the direct stand UI. HTTPS root returned 200 and protected routes redirected to sign-in (302). Anonymous session, bridge and assistant reads returned 401. The LAN telemetry WebSocket upgraded with 101.
- Agent samples advanced from 1,071,526 to 1,071,591 to 1,071,627 across the switch. Uptime increased, the queue stayed empty at each check and MQTT stayed connected. At 12:10:13 UTC the sample count was 1,071,801 and the telemetry service remained healthy and ready.
- Retain /doors/link, the direct stand workspace and both review fixes from 29de6cb2 in any successor. The draft #2496 and the pre-integration main tree each lack part of the installed release. Stop if the active source, build, site service or package digest has drifted. Use the existing `deploy.https-frontend` broker operation with both expected identities. Keep the protected gateway and data collection unchanged.
- Verified recovery target 0fb0aa04ffc8b8ff3300eb66c897c2da2cb132e5 / FMbB4_L4DnweKHLgs4ZWR, ZIP 8b8e6c9a08177cab4841a3e6004f0ce5c5b27cf974f05b126495c6c69b351c2e. Its release directory and matching ZIP remain available. No rollback was needed. If a rollback is separately approved, confirm the active build and use `deploy.https-frontend phase=rollback expect_current_source=29de6cb20fe65410a9d023dcc2ecc08ad26bd1e6 expect_current_build=UJ7xc4SSKuMKz86icnf8U`. Verify both entries return to `0fb0aa04` and that acquisition continues.
- Signed-in operator acceptance, WAN isolation (A6) and physical commissioning (#2464 and #2467) remain open. No hardware or Modbus command was issued. See [operator checks](#operator-checks-after-the-switch).

## Historical release 2487

The following record describes the earlier 09:03 UTC installation. Its source and recovery targets are superseded. Do not use its commands for the current site.

**2026-12-15 · Installed on LAN and `:443` at 09:03:35 UTC with the owner's approval (receipts 1207 and 1208).** See [Installation](#installation-on-2026-12-15). Rollback target: `f28456d8`. Keep the door workspace on both entry points. The decision about release order ended with the [door installation](doors-0039/README.md) at 05:31:49 UTC (#2484).

**Retired package.** Never request approval of or install `ddcabca8` (ZIP `d58b9b78…`, #2475). That branch reverted the door changes and would remove the working menu. Its successful CI covered a different feature set. The [earlier evidence](https://github.com/eNgine9r/nexolab-platform/blob/4d811f8e269cd57e7d86ac7c19fd006bc597ad71/docs/operations/contextual-assistant-release-package.md) is historical only. Disregard its procedure and earlier rollback target.

## Release identity

- **Installed and intended rollback** — `f28456d8a1de909bc1d857d9a4df216c0b757858`, build `SG9lEGodrgerwVgLkp0rl`. The existing operator archive matched SHA-256 `841ebb25bc31aeecd7824e45f0792deb5d88a9500e36eb5bed8c5115104d2a32`. This check did not run a rollback.
- **Candidate** — `4d811f8e269cd57e7d86ac7c19fd006bc597ad71`, build `YncOPt5JIelT-87T4OxOA`, Linux ARM64, Node 22.23.1. [Build 49485789366](https://github.com/eNgine9r/nexolab-platform/actions/runs/49485789366) used the reviewed main tree with the assistant enabled.
- **Artifact 16853292720** — 233,922,125 bytes. SHA-256 `d705a92ae0d63a9b57adb69e1b90e34e971e9a46ffdad161661eaca95d803b45`. GitHub retention ends 2026-12-22. The read-only copy is in the monitoring Pi development directory `~/commander-workspaces/combined-2487.vQgWkox4/` under the verification account, named with the full digest plus `.zip`. It is outside the operator inbox. No broker preparation or activation.
- **Installed services** — schema 0039 and telemetry image `b182b7a1802b` (base `75ceb465` with the three-file door overlay from recipe `c919ae0b`). Keep this server and the Device Agent unchanged. The full backend tree from the candidate is outside this release.

## What changes for the operator

- **«AI Асистент» on every authorised page (#2453, #2441).**
  - The launcher sits in the shared top bar and never covers a page's controls.
  - The page's cabinet, sensor and period become the question's context.
  - The panel shows the context it uses; turning the page context off forgets the conversation's cabinet and period.
- **Truthful local-model status (#2455, #2442).**
  - The panel says the assistant works without a language model.
  - No model runs on the Pi: AI-03c (#2461) measured every candidate under the Resource Governor, and none passes (see «Local language model» below).
  - «Пояснити» reports that the model is unavailable. Nothing is invented in its place.
- **Superheat, subcooling and saturation temperatures over a period (#2438, AI-06).**
- **Conditional measurement counts (#2447, #2440).**
  - Example: «Скільки замірів було за 24 години і з них температура була 25 градусів».
  - Counts the stored readings and those that satisfy the stated condition: threshold, range, tolerance or sign.
  - The condition is applied to the stored value, with the stated inclusive or exclusive bounds.
  - A condition the assistant cannot apply exactly is refused, and the unread word is named. Examples: another unit, an alternative, a breakdown, an operating state, a time of day, a relation between readings.
- **Celsius ranges (#2478).** «Скільки замірів між 2 і 4 °C за 6 годин?» identifies temperature from the unit. A conflicting quantity requires clarification.
- **Continuity.** Preserve the profile, compact navigation and «Відкривання дверей» with its programme and Wi-Fi guidance, including LAB KK2.

## Verification record

- The site read on 2026-12-15 matched the installed source and build at the LAN gateway and the local listener on port 3105 behind HTTPS. The LAN shell routes `/doors` and `/assistant` returned 200. An anonymous session request returned 401. These reads did not exercise Google sign-in or an operator account.
- Source CI [49484907705](https://github.com/eNgine9r/nexolab-platform/actions/runs/49484907705) and Telemetry service [49484907709](https://github.com/eNgine9r/nexolab-platform/actions/runs/49484907709) passed. So did the NEXOLAB Merge Gate on the exact source.
- [Dashboard acceptance 49485795388](https://github.com/eNgine9r/nexolab-platform/actions/runs/49485795388) passed both jobs at the exact source: route resolution, and JWT REST history, WebSocket and the acquisition invariant. It ran against the telemetry service built from that commit, not against the installed overlay.
- The offline [route comparison](archify.md) used the exact Git commit and tree objects plus the contract blobs. Compared with `f28456d8`, the candidate retains all 33 route files and adds two assistant routes. All eight door signals remain. As a negative control, #2475 lost `src/app/doors/page.tsx` and all eight signals.
- On the Pi the candidate matched the GitHub digest, ZIP CRCs, source, architecture, build ID, 12 artifact checksums and 17,847 runtime file hashes. The runtime archive contains both pages and both assistant API handlers. Client bundles include the door programme, LAB KK2, assistant panel and conditional count tool.
- The runtime contract matches the installed ZIP. The public contract differs only in build ID. API and WebSocket use the same origin with local authentication and `external_https_stage=false`. Package and lock files match the installed archive byte for byte. No new external runtime dependency. WAN isolation on site remains untested.

**Recheck at 08:00 UTC on 2026-12-15.** Nothing changed since the verification above. Nothing was installed or staged.

- **Live identity.** The LAN gateway on port 80 and the listener on port 3105 both serve `f28456d8` / `SG9lEGodrgerwVgLkp0rl`. 33 GiB free.
- **Rollback.** The rollback ZIP `841ebb25…` is in the operator inbox. Its recomputed SHA-256 matches.
- **Independent download.** A second copy of artifact 16853292720 verified:
  - SHA-256 `d705a92a…`, ZIP CRC, source, build ID and `linux/arm64`;
  - both contracts same-origin with local authentication;
  - 12 of 12 internal checksums.
- **Release gate.** The ADR 0014 classifier gives the same result.
- **Runtime scope.** The runtime changes are in the assistant only. `src/lib` and `src/features/refrigeration` are unchanged from `f28456d8`.
- **Endpoints on `75ceb465`.** It defines the session read and the circuit derived read. Anonymous requests to the installed API found every endpoint the assistant calls:
  - `/api/v1/auth/session` 401;
  - the circuit list 400;
  - the derived read 400;
  - an unknown route 404.
- **Retired package.** PR #2475 for the retired package is closed without merge. Its branch stays as a negative control.

## Compatibility on 0039

The ADR 0014 classifier compared the installed frontend with the candidate using `75ceb465` as the backend base. It found 49 frontend paths, 26 without runtime impact, seven outside the component and zero unclassified paths. The newer backend tree triggers a compatibility check. The door overlay is documented separately.

- The door workspace, sidebar, session client, kiosk handoff and the rest of `src/lib` are unchanged from the installed frontend. Keep the existing door API on 0039.
- Counts use existing raw history. The earlier aggregate-history fallback still reads raw data if the server lacks the aggregate endpoint. Energy meter links still report an unsupported server when that capability is absent.
- The base API has session, equipment, structural snapshot, latest readings, history, circuit list and derived observation reads. Period calculations use the existing derived endpoint with metric and observation time. The candidate introduces no server migration.
- The new same-origin frontend handlers `/api/assistant/runtime` and `/api/assistant/explain` check the session and both assistant permissions. The optional runtime is loopback only. Fast Engineering Mode must work with the model unavailable.

These are source and package checks. Signed-in use against the installed overlay and performance on the Pi remain site checks.

## Decision and recovery

The #2487 decision was completed. See [the latest recovery record](#shared-ui-2499) for #2499.

## Installation on 2026-12-15

The owner approved, in words, the installation of `4d811f8e`, ZIP `d705a92a…`, on LAN and HTTPS through the Operator Broker. The approval required a rollback check to `f28456d8` and no change to the backend, database, hardware or network.

- **Before (09:02 UTC).**
  - Both entry points served `f28456d8` / `SG9lEGodrgerwVgLkp0rl`.
  - The sign-in gate answered its ping.
  - Telemetry was ready with a 0.1 s lag and an empty queue.
  - Grant `frontend-release` was active, with 3 of 12 switches used.
- **Staging.** The independently verified ZIP was put into the operator inbox under its digest, read-only, and its SHA-256 was rechecked there.
- **`deploy.https-frontend phase=prepare`.** Receipt 1207, `HTTPS_FRONTEND_PREPARE_PASS`, `production_changed=false`. The live identity was unchanged after it.
- **`phase=execute`.** 09:03:23–09:03:35 UTC, receipt 1208, `HTTPS_FRONTEND_GREEN`. One switch of the `:3105` service covers `:443` and the LAN gateway.
- **After (09:03:51–09:05:20 UTC):**
  - **Identity.** The LAN gateway on port 80 and port 3105 both serve `4d811f8e` / `YncOPt5JIelT-87T4OxOA`.
  - **Pages.** 13 LAN pages return 200: `/`, `/login`, `/doors`, `/assistant`, `/live`, `/refrigeration`, `/equipment`, `/sessions`, `/alerts`, `/reports`, `/settings`, `/nodes`, `/energy`. All 20 assets that `/doors` and `/assistant` reference return 200. The served bundles contain «AI Асистент», «Відкривання дверей» and LAB KK2.
  - **Protection.**
    - Without a session, `/api/v1/auth/session` returns 401.
    - `/api/assistant/runtime` and `/api/assistant/explain` are new on the site. Both return 401 `authentication_required`.
    - The door programme API returns 401.
    - On `:443`, `/` returns 200, and `/doors`, `/assistant` and the identity route redirect to sign-in. The sign-in gate answers its ping.
    - The WebSocket `/api/v1/telemetry/live` upgrades with 101.
  - **Telemetry continuity.** The Device Agent counted 1,037,976 samples at 09:02:16 and 1,038,529 at 09:05:20, about 3 per second across the switch. MQTT stayed connected, the queue stayed at 0 and no errors were reported. The Telemetry Service stayed ready with a 0.16–0.19 s lag, and its last stored reading matched the time of each check.
  - **Containers.** The 13 running containers kept their images and ports, and none restarted.
  - **Resources.** Memory available was 1,507 MiB, `throttled=0x0`, and 32.5 GiB of disk was free.
- **Rollback, checked but not exercised.**
  - The `f28456d8` release directory is still on the host. Its ZIP `841ebb25…` is in the inbox with a matching SHA-256.
  - Never roll back to `052e4b49` or `ddcabca8`.
- **Unchanged.** Backend, database, Device Agent, hardware, network and grants.
- **Not verified.**
  - Signed-in use of the assistant and the door menu: the operator checks below.
  - Phone use.
  - WAN isolation (A6).
  - Physical commissioning.
  - The superseded ZIP `d58b9b78…` remains in the inbox. Removing it needs a separate approval.

## Operator checks after the switch

Open «Відкривання дверей» as a permitted user. Confirm the programme view and both Wi-Fi instructions without sending a command or changing a session. Check the profile and compact navigation, then open «AI Асистент» from a cabinet page.

1. The panel names the page's cabinet and period as context, and says it works without a language model.
2. «Скільки замірів було за 24 години і з них температура була вище 5 °C?»: the total and the matching readings per sensor, the condition «t > 5 °C», the period and the coverage.
3. «А вчора?»: the same condition over yesterday (local calendar day).
4. «Скільки замірів з температурою між 2 і 4 °C за 6 годин?»: an inclusive range, 2 ≤ t ≤ 4 °C.
5. «Скільки замірів вище 5 °C, коли двері відчинені?»: refused (operating state), with no number.
6. «Перегрів за добу»: superheat over the last 24 hours with its source.
7. «Яка зараз температура?» on another page: the context follows the page.
8. «Скільки замірів між 2 і 4 °C за 6 годин?» matches question 4 for the same fixed period and sensors.

Compare counts to the same raw readings, sensor set, bounds and time zone. Record missing data separately. Keep desktop and phone use, WAN isolation (A6), physical commissioning and the remaining [redesign checks](../audits/nexolab-ui-redesign-acceptance-2026-12-05.md) open until there is direct evidence.

## Local language model (#2442, AI-03c #2461) — separate owner decision

- **No configuration passes the Pi's limits, and no model is accepted.** The limits are unchanged: `CPUQuota=100%`, `MemoryHigh=900M`, `MemoryMax=1024M`, `MemorySwapMax=0`, 512 MiB reserve.
  - Qwen3-1.7B Q3_K_M keeps every number (100 % fidelity without limits), but needs about 1077 MiB. Under the limits it ran at about 1 token/s and timed out on 7–8 of 19 requests.
  - UD-IQ2_M is the only file that fits. It gives false «no data» answers, and only 73.7 % of the required numbers are present.
- **Fast Engineering Mode stays the assistant on the Pi.** No model is bundled or installed by this release.
- **Option for a separate decision:** an inference node on the laboratory LAN running Qwen3-1.7B Q3_K_M (`docs/operations/ai-runtime/lan-inference-option.md`). It needs the owner's hardware, network and model-provenance decisions, then acceptance on the node itself. It is not part of this package.
