## 2026-12-31 — XJP60D status timing (#2525)

The unchanged reader still needs a matched trial. Preserve the #1513 retired-bus configuration, resolve #2533 and verify independent recovery before seeking approval for any installation. Require rollback proof and sustained hardware acceptance.

## 2026-12-31 — Pilot SSD alerts and capacity (#2534)

Free space rose from about 20.12 to 20.48 GiB after the npm cache cleanup. The reserve is 20 GiB and the Backup Lite plan needs 28 GiB. APT and P1 have owner approval but still await administrative execution. Protect the trusted-browser rollback path before the broker operation. Keep P2, P3 and the expired inbox manifest untouched. No backup, data, image or retention change. Verify the outstanding APT and P1 actions by receipt and disk delta, then run only the Backup Lite capacity plan. A separate decision is needed for any further storage action.

## 2026-12-17 — SSD space: owner decisions and steady growth (#1877)

Free space is 25.50 GiB on 2026-12-19 against a 20 GiB reserve. Backup Lite planning needs 28 GiB. [The audit record](https://github.com/eNgine9r/nexolab-platform/issues/1877) lists every item.

- **Owner approvals.** Four manifests in the operator inbox each need a one-time approval: `0d319de3` for `storage.remove-inbox-artifacts` (0.87 GiB), then `d89826df` (2.13 GiB), `b4fde7da` (2.52 GiB) and `5db89a08` (1.79 GiB) for `storage.remove-workspace-paths`. Approve `5db89a08` only if another full copy of the 1381 bundle exists. The inbox manifest must run before 2026-12-19 15:19 UTC, six hours before its first CI artifact expires.
- **Owner account.** `apt-get clean` (0.65 GiB) and the owner's npm cache (0.34 GiB). Then the Backup Lite `--plan` check, which must report `PLAN_OK`. Do not start a backup.
- **Growth.** Measurement history adds about 0.41 GiB a day (three intervals, 16 to 19 December). Without any release, the margin above the reserve lasts until about 1 January. Retention settings were not changed and are an owner decision.
- **No tool yet.** HTTPS release directories outside the 15-entry stack and the `unified-update-c296c58f3cb2` workspace (5.5 GiB) have no Operator Broker operation. The disk monitor of #1877 is not installed.
- **Rollback protection.** The `nexolab-trusted-browser-2511` workspace is protected only by a mention in the repository. Add it to the installed protected-path list before any workspace removal.
- **Power.** Three unplanned restarts in three days: 62 minutes without readings on 2026-12-17, about two and a half minutes on 2026-12-18 and about 24 minutes on 2026-12-19. Each started with the clock behind, which fits a loss of power (#1734, item 2e). The cause and the capture times of the first samples are unverified. The site has no recorded power backup.

## 2026-12-16 — Acceptance after activation (#2515, #2505)

First activation completed on 2026-12-16 at 19:24:47 UTC. POLICY_ENABLED_30D, exit 0. Opt-in only. The one-use approval was consumed. Do not repeat stages B, C or D. This supersedes the older pending release notes below.

- **Signed-in acceptance.** Keep #2505 open for signed-in acceptance. Verify actual Google cookie relay and renewal, same-chart return after overnight idle, a physical phone, device revocation and LAN without WAN. Preserve the enabled policy in future backend releases.
- **Recovery risk.** The owner approved 30 days with no new backup. Independent storage is unverified. B4 references the new image and unit verification passed. The backup plan lacked room for its 8 GiB limit plus 20 GiB reserve. No backup ran and no data was removed.
- **Gateway.** The two private HTTPS entries were `FIT`. Public sign-in returned 200 and protected requests redirected (302). The canonical public address was `GATE_FIRST` and adding the default port returned `UNEXPECTED`. Verify cookie relay, sign-in, idle return, revocation and a physical phone separately. Google retains its two-hour idle window.
- **Image policy.** Run `49868837790` passed for all five images. Revisit the #2508 exception for Telemetry Service `dpkg 1.22.22` by 24 December 2026 or earlier on a fix or risk change.

## 2026-12-29 — SSD exporter preflight and recovery protection (#2529)

Site approval and actual scrape evidence are separate. Leave the expired inbox manifest and unverified workspace copies intact. The release 1376 images archive differed from its proposed retained copy. Hold P2 and P3. No retention change.

## 2026-12-16 — Remembered browser policy execution (#2511)

- Stage D tooling is prepared. The site still needs the #2505 rehearsal to 0047 and back to 0039, the independent read-back, installed backend and frontend, and an approved 30-day term. No activation result yet.
- Require at least one verified same-origin HTTPS entry. A Google redirect alone does not establish that the device cookie is relayed. Keep the gateway session unchanged. Signed-in Google acceptance and an actual return after idle time remain open.
- Stop on a failed rollback. Never retry activation over existing device records without a separate revocation review.

## 2026-12-16 — Telemetry Service image decision (#2508) and pending site checks (#2505)

- The exact exception covers only `dpkg 1.22.22` and `CVE-2026-91094` in `telemetry-service` through 2026-12-24 inclusive. All 17 earlier entries are unchanged. Remove on a compatible fix, a missing finding or a change in risk. Review the fresh CI result independently of the successful replay of the five archived reports.
- Only the candidate image has been loaded. Require a new restore and migration rehearsal to `20261215_0047` and back to `20261116_0039`. Verify a backup no older than 26 hours and its independent copy before the release. Check space again before each step.
- The separate activation tool and entry checks remain open. No change to the Google gateway window or the running services.

## 2026-12-16 — Update package for remembered browsers (#2505)

Nothing is installed. Each item blocks a stage of [the update package](../docs/operations/trusted-browser-update-package.md).

- **Vulnerability policy, #2508.** The scan of the Telemetry Service image reports `CVE-2026-91094` in `dpkg 1.22.22` (HIGH, no fixed version) since 2026-12-15 about 22:00 UTC. «Container Supply Chain» is red on `main`. The finding is new in the scanner's data and does not come from #2505. Accepting it or waiting for a fix is the Product Owner's decision. No exception was added.
- **Migration rehearsal.** Not done for this candidate. The rehearsal of 2026-12-13 covered `0039` to `0046`; this one ends at `20261215_0047`. Stage A, owner.
- **Space.** 25.6 GiB free on `/` of the Pi with both candidates staged. Stage A adds about 3.8 GiB and one backup set, and the reserve is 20 GiB. Freeing space is a separate owner decision.
- **Turning the feature on.** The backend window tool keeps every setting of the running container and cannot add `AUTH_LOCAL_TRUSTED_DEVICE_SECONDS`. That step needs its own reviewed tool and approval.
- **Review finding on #2507.** The repository's Google gateway does not forward `x-door-action`, so a door or light command through that gateway stops at 415. It fails closed and that gateway is not installed. Recorded on #2496.

## 2026-12-15 — Remembered browsers (#2505)

Prepared and switched off. Nothing below blocks the merge; each item blocks turning the policy on at the site.

- **Owner decision: trust period.** The proposal is 30 days from the explicit sign-in ([ADR 0015](../docs/adr/0015-remembered-browsers-for-local-sign-in.md), open decision 1).
- **Owner decision: gate window for remembered browsers.** With `cookie_expire = "2h"` a remembered browser needs one Google action after 2 idle hours, then returns to the same graph. The local password is no longer asked. Removing that action is prepared and not active: it needs the owner's approval of a window, the two-hour idle rule in the entry gateway of the site, and site evidence that Google renews the session after a long idle time and that the installed proxy checks the allowlist on every request (ADR 0015, «The Google entry»).
- **Plain-HTTP LAN entry.** It cannot hold a `Secure` cookie, so it keeps the ordinary session. Remembering there needs TLS on that entry, which is a separate Work Package.
- **Site evidence.** The cause of the reported sign-ins is unconfirmed. Step 3 of [the acceptance on the site](../docs/operations/trusted-browser-release-plan.md#acceptance-on-the-site) settles it.
- **Existing external gateway on the Raspberry Pi.** It is not in the repository. It keeps the requested address through its Google sign-in (one anonymous request, 2026-12-15). Whether it passes `Cookie` and `Set-Cookie` on `/api/v1/auth/` cannot be read without a Google session. The first sign-in with the choice on that entry answers it: the form reports when the cookie did not come back.
- **Unverified:** real Google sign-in and renewal, a physical phone and the installed Safari, Chrome and Edge (CI runs the Chromium and WebKit engines with phone profiles), a browser set to block cookies, LAN with the WAN disconnected (A6).
- **Release dependencies.** The site backend is at schema `20261116_0039`, so the backend release runs `0040`–`0047` and follows the backend release gates: off-device copy, rehearsal on a restored copy, a verified backup and the owner-run window. The frontend must be built from a tree that also contains the installed `29de6cb2`.

## 2026-12-15 — Shared frontend and direct door controls (#2499, #2503)

The #2499 deployment decision is resolved. The owner approved the shared LAN and HTTPS update. Operator Broker prepared 29de6cb2 without changing the active UI (receipt 1216) and switched both entries from 0fb0aa04 (receipt 1217, GREEN). Both local listeners reported 29de6cb2 / UJ7xc4SSKuMKz86icnf8U by 12:09:15 UTC on 15 December 2026. Recovery to 0fb0aa04 is available.

Retain /doors/link, the direct stand workspace and both review fixes from 29de6cb2 in any successor. The draft #2496 and the pre-integration main tree each lack part of the installed release. Signed-in operator acceptance, WAN isolation (A6) and physical commissioning (#2464 and #2467) remain open. No hardware or Modbus command was issued.

The #2497 and #2487 notes below are historical. Use the #2499 record for the active build and recovery conditions.

## 2026-12-15 — Assistant button (#2497)

The layout fix has no hardware dependency. Do not activate a frontend from the pre-#2496 tree. It would omit `/doors/link` present in `0fb0aa04`. Verify the integrated candidate against the actual installed UI, keep its rollback package and obtain separate approval. The #2487 release and rollback statements below apply to that earlier deployment.

## 2026-12-15 — Combined frontend installed (#2487)

**The installation blocker is resolved.** The owner approved, and `4d811f8e` / `YncOPt5JIelT-87T4OxOA` is live on LAN and `:443` (receipts 1207 and 1208).

- **Rollback target.** Keep f28456d8 / SG9lEGodrgerwVgLkp0rl (ZIP 841ebb25…). Never roll back to 052e4b49 or ddcabca8.
- **Still open.**
  - Signed-in operator checks of the assistant and the door menu (the package's eight questions).
  - Phone use and WAN isolation (A6).
  - Physical commissioning (#2464, #2467).
  - The LAN inference node decision for #2442.
- **Inbox.** Removing the superseded ZIP d58b9b78… from the inbox needs a separate approval.

## 2026-12-15 — Architecture review (#2492)

No site action for #2492. The review leaves 45 risk scenarios for targeted follow-up. Local checks cover selected calculations and replay behavior only. Map coverage cannot establish hardware acceptance, recovery readiness or current deployment. Existing release decisions below remain unchanged.

## 2026-12-15 — Combined frontend (#2487)

**No installation authorised.** Keep f28456d8 on the monitoring Pi. The assistant-only ZIP d58b9b78… (#2475) would remove the door workspace. Retire its approval request. The [new candidate](../docs/operations/contextual-assistant-release-package.md) is separate. Recheck exact-head results, live identity and rollback to f28456d8 before a separate owner decision for the combined ZIP. The recheck at 08:00 UTC found no change (CURRENT_STATE). PR #2475 is closed without merge. Signed-in site checks, WAN isolation and physical commissioning remain open. #2442 requires a separate decision on the optional LAN inference node.

## 2026-12-15 — Archify developer review (#2485)

Local Chrome was unavailable. The dedicated workflow verified both maps on a hosted runner (49482719093). No site changes are required. Raw source reports stay private. The separate doors commissioning and backup decisions below remain in force. The older #2475 package is a regression control only.

## 2026-12-15 — Archify lifecycle (#2489)

No site action for the development workflow. A missing route, door signal or cited file requires investigation. Changed references need review. No branch protection or site approval changed.

## 2026-12-15 — Monitoring Pi door release (#2471, #2481, #2483)

**Monitoring installation resolved.** The owner chose a door update without a new backup. The UI and API now run on 0039. The previously proposed 0046 release remains subject to its recovery gates. The assistant-only build would remove the door workspace. Commission the separate stand in #2464 and #2467 only when available and approved. 052e4b49 and 75ceb465 belong to the earlier door installation recovery plan only. Reconcile the recovery image pin before future Backup Lite use. Rebuild any subsequent shared frontend with the door features included.

## 2026-12-15 — Doors on schema 0039 (#2481, #2471)

The migration release to 0046 remains blocked under ADR 0014. The owner selected a code-only release without a new backup for the doors update. The replacement API preserves 0039. Exact-head CI and monitored activation remain. Do not install the assistant-only frontend over a live door workspace. Reconcile the recovery image pin before a future Backup Lite run. #2464 and #2467 remain open for the separate stand.

## 2026-12-14 — Monitoring Pi staging (#2471)

#2472 is resolved by #2473. #2471 remains blocked. The two verified software packages are staged. No independent backup medium or mounted share was available. The earlier rehearsal covered a different image. Before switching, obtain the protected Backup Lite plan, rehearse the exact candidate on a fresh restored copy and verify independent custody of that encrypted set under ADR 0014. Then recheck the backend window and old UI identity, activate only the server and verify ingestion before the shared UI preview and switch. Keep #2464 and #2467 separate.

## 2026-12-14 — Shared door release (#2471, #2472)

Owner approved the monitoring installation. Backend 75ceb465 to d2f8a457 spans seven reversible migrations and classifies as critical infrastructure. Before activation require the exact candidate rehearsal and backup, verified off-device custody, rollback window and protected UI preview. Keep #2464 and #2467 separate. Do not replace the collector or change WLAN.

## 2026-12-14 — Door opening workspace (#2469)

No software dependency on live equipment. #2467 is still blocked on the second Pi and separately approved site work. Verify each approved access point independently from the stand, including DHCP, local HTTPS trust, clock and Kyiv time zone, sign-in without WAN, reconnect, controller revision, paired release and tested rollback. The browser check covers only that browser. The new review format needs compatible telemetry service, dashboard and kiosk overlay. Do not downgrade with unresolved extended plans. The laboratory journal remains unverified in #2464. No hardware writes, timer activation, radio changes or production cutover in #2469.

## 2026-12-14 — Wi-Fi programme handoff (#2466, #2467)

The second Pi is offline. The wired monitor's radio is off and saved Wi-Fi profiles are clients. Local HTTP reachability from the monitor does not verify a working trusted HTTPS endpoint or login from the stand with WAN down. Require real WLAN and kiosk evidence, two-part release verification, backup, rollback and explicit owner authorization before site installation. A received programme is a snapshot for review only. A later edit requires a new transfer. Do not infer actuator state, timing compliance or hardware acceptance. The independent telemetry TLS listener is still unverified for #2464.

## 2026-12-14 — Separate door stand (#2463, #2464)

The physical Pi is offline. Software comparison is testable now. Before site enablement verify the kiosk revision and clock, reject mixed simulator/debug history, confirm one-organization isolation or server-side row scoping, validate dedicated registry/TLS/ACL and a separate persistent queue, reconcile delayed archive clock warnings, prove offline restore and rollback, and obtain owner site approval. No relay or Modbus action. Keep file-only mode if these conditions are unmet.

## 2026-12-14 — Compact navigation released (#2460)

The #2457 release gate is resolved. The replacement release passed the full offline check and preview. Keep c97d16c9 build AIMkWFI58z2hZ09x2omDA for rollback. No open deployment blocker for the sidebar.

## 2026-12-14 — Shared sidebar release gate (#2457)

The owner approved the shared UI update after checks. Require green integrated PR #2459, the verified ARM64 archive, the retained c97d16c9 build and archive, and a successful preview against the unchanged site. No backend or collector switch.

## 2026-12-14 — Profile release completed (#2452)

The #2450 release gate is resolved. The previous shared UI `ad41bb32` build `h3EZdJmhdfh0MZyxPTphp` remains available for rollback. No outstanding profile blocker.

## 2026-12-14 — Profile release gate (#2450)

No open software defect in the reviewed profile. The owner authorized the shared UI update subject to successful checks. Before switching, confirm the merged PR checks, verified ARM64 package and retained `ad41bb32` rollback identity. Keep the collector, Google gateway and database unchanged.

## 2026-12-14 — Entry artifact and site checks resolved (#2444)

The packaging blocker in #2445 is resolved. Release `ad41bb32` passed preparation, activation and the two gateway checks. Retain the previous frontend for rollback. Actual Google identity enrollment and independent recovery remain outside this release.

## 2026-12-14 — Entry release build (#2445)

The first ARM64 build of #2443 failed before upload. The restricted build now succeeds locally. The initial integration path lacked triggers for the three required workflows. The test now lives next to the gateway template so all three can run. Verify the replacement artifact and rollback before release #2444. The site still has the previous frontend.

## 2026-12-14 — Entry presentation (#2437)

No new software dependency. The local browser checks used synthetic auth responses. Site acceptance requires a reviewed ARM64 frontend build, a verified rollback path and separate owner approval. The existing Google session rollout remains independent.

## 2026-12-13 — Site activation remains pending (#1428, #2387)

#2393 resolved the manual local restore failure. The owner chose manual runs only. Do not count the manual run as nightly evidence or an independent recovery. The encrypted key copy is owner-confirmed. An off-device archive and independent restore remain unverified. See #2394 for live image reads.

Google session activation still needs the private supervised callback and profile checks, a compatible dashboard, a protected API route, matching read-only trust views, and release and rollback evidence. The isolated tests do not establish a live association. Keep the existing entrance and local fallback.

## 2026-12-12 (23:40 EET) — owner decisions open after the autonomous-mode directive

- **Unified frontend:** done on 2026-12-12 (HTTPS deploy and LAN switch). The retirement of `:3104` and of the Docker dashboard waits for seven days of observation, until 2026-12-19, and the owner's approval per step (#2366).
- **DR #1428.** The owner's steps remain: step 7 `verify` with the key, then B, C and D. Under ADR 0014, B (key custody) stays an owner step even after Backup Lite.
- **AI Lite.** No model fits the Pi. A LAN inference node for Qwen3-1.7B Q3_K_M is the owner's hardware decision.
- **#2357.** Remote access (Desktop Commander) on demand, and the desktop session: owner decisions.

## 2026-12-13 — team sign-in needs private site evidence (#2385)

The controlled checks used synthetic identities. No real association was installed. Supervised proof of identity and same-session renewal, active admission evidence, protected keys and matching service views remain outstanding. A compatible dashboard, telemetry release, recovery acceptance under #1428 and approval for a site switch are required. Do not retry the historic admission migration.

## 2026-12-13 — independent team identities (#1523)

The current launcher supports named users. Its installed hash does not establish the contents of the active list or identify a local account. Keep the existing list, LAN access and per-user roles. The verified Google association, site acceptance and recovery gates remain separate.

## 2026-12-13 — first association still offline (#2382)

The real enrollment requires a trusted private adapter, owner confirmation in person, a compatible dashboard and telemetry route, protected material and a separate site decision. The deployed presentation update in #2380 passed HTTPS checks. The historical post-login 403 remains unverified.

The owner completed the stream check in #1428. Separate key custody is unconfirmed. No independent copy or isolated restore was established by the stream check.

## 2026-12-13 — separate the entry screen from the account exchange (#2380)

The approved user gateway update requires an isolated rehearsal, reviewed source, a pinned rollback and HTTPS verification. It keeps the old account flow. The full #2365 switch still needs #1428, the matching dashboard and telemetry, protected operator binding and real Google acceptance. A successful button redirect cannot establish that the intermittent 403 is fixed.

## 2026-12-13 — entry motion validation (#2378)

No new release dependency. The existing external activation checks in #2365 still apply. The rendering rate depends on the client browser, display and system load. Confirm smoothness on the intended display during that acceptance.

## 2026-12-12 — external Google activation pending (#2365)

The new entrance remains opt-in. Confirm loopback routing, real OAuth ID-token delivery and renewal, the individually approved Google subject mapping, protected signing material, offline access, restore readiness and site approval before activation. See [the acceptance procedure](../docs/operations/google-single-sign-on.md). The earlier intermittent 403 is not attributed to a specific cause.

## 2026-12-12 — new session wizard needs commissioned instruments (#2350)

The deployed wizard has no eligible choices at the binding step. Its fixed server list allowed only two obsolete probes from the old catalog, both without readings. The current section probes continue to report and remain visible in monitoring. Reusing an old identity for a new instrument would misattribute results. The service merged in #2354. The matching wizard #2352 passed the local combined Chromium and API check. The site still needs a compatible release. The settings filter merged in #2351. All three changes remain undeployed. Keep the recovery gate in #1428 and separate site approval.

## 2026-12-12 — closed inventory subset, separate UI rollout (#1963, #2349)

The obsolete test channels and removed controller no longer require troubleshooting. The inventory reconciliation did not alter the Operator Broker contract. Its general inspection workflow remains a separate decision. The deployed settings screen may still show retired entries until the frontend release includes #2349. No site cutover is authorized here.

## 2026-12-12 — historical inventory in the chart editor (#2355)

The existing installation can still offer last-known values from a removed controller in the chart editor. The UI guard is pending release. The historical series and existing panels must stay accessible. Do not remove samples to work around a picker issue.

## 2026-12-12 (21:50 EET) — DR #1428 after A2

- **Resolved:** Broker 1.20.0 (owner install) and A2 (bundle `…490b5f`, `CAPTURED_RESTORE_UNVERIFIED`).
- **Owner, physical:**
  - step 7, `verify` with the key;
  - B, key custody;
  - C, an off-device copy to a dedicated medium or an independent LAN host;
  - D, isolated restore on a separate offline host.

  The backend/agent activation and the consolidated release stay gated on D.

- **#2330 next site step (owner approval):** deploy the same-origin ZIP `164b3cf0…` to `:3105`. The approval is to be asked in words; the standing `frontend-release` grant alone is not used for it.

## 2026-12-12 — remote administration compatibility (#2346)

Resolved the missing one-time command review capability in the optional access service. Existing approval requirements remain in force. The access update does not authorize a product cutover or resolve #1428.

## 2026-12-12 (late evening) — SSD blocker resolved; what remains for DR #1428 and the release

- **SSD: resolved 2026-12-12.** 55.05 GiB free after the owner's one-time telemetry removal (#2342). Re-verified by the agent. The space-related entries below are historical.
- **DR #1428 (owner):**
  - A2: approve `backup.start`. The agent then runs it through the broker and records the metrics.
  - B: key custody.
  - C: an off-device copy to a second medium or an independent LAN host.
  - D: isolated restore.

  The backend/agent activation and the consolidated release stay gated on D.

- **Broker 1.20.0 (owner install):** needed for the same-origin HTTPS deploy (#2330) and for DR on an external SSD. The package is `owner-outbox/broker-1.20.0-a5213307` (#1428).

## 2026-12-12 (night) — owner steps after #2339

- **#2330 site path (owner, each approved separately):**
  1. Install Broker 1.20.0.
  2. Deploy ZIP `164b3cf0…` to `:3105`.
  3. `lan-gateway-upstream.py check`, then `switch --execute`.
  4. Authenticated acceptance.
- **#1710 / #1876:** run `nexolab-compat-cache-check.py` as root; its verdict decides whether a removal is proposed. `6d782e2d…` is withdrawn. `642cb75f…` waits for the owner's decision, which is not requested by the agent.

## 2026-12-12 (evening) — #2339 site switch prerequisites; a correction on manifest 6d782e2d

- **#2339 / #2330 site switch (owner, in order, each approved separately):**
  1. Install Broker 1.20.0.
  2. Deploy ZIP `164b3cf0…` to `:3105` with `deploy.https-frontend`.
  3. `lan-gateway-upstream.py check`, then `switch --execute`.
  4. Authenticated acceptance; A6 only with its own approval.

  Until step 2 the tool refuses: `:3105` serves the protected-HTTPS build.

- **Correction:** the afternoon entry called `6d782e2d…` re-verified clean. The #2337 audit found #1327 helper and deployment-summary references and an earlier refusal (receipt 235). The manifest is on hold until that is reconciled (#1876, #1710); no approval is requested for it.

## 2026-12-12 — retention and transition findings (#2337)

- **#2330** Retain the Docker dashboard until the approved same-origin transition, login and WebSocket verification, offline test and rollback rehearsal. Network recovery checks HTTP on port 3000 (`nexolab-network-compat-recovery.py`). Stage 3 requires the dashboard container (`wp2c-stage3-backend.py`). Reconcile the Compose startup path and the broker's Stage 2 rollback lookup before removing either component. The lab gateway and DNS services are also pulled in by the Tailscale lifecycle drop-in.
- **#1876 / #1710** Hold manifest `6d782e2d…`. Two #1327 helpers name both artifacts and two deployment summaries name the LAN artifact. Compare with receipt 235 before asking for approval. The old `8a162f49` dashboard image is a separate candidate. Require a fresh broker reference scan and the owner's exact manifest approval. Keep recovery material and backups under #1428.

## 2026-12-12 (afternoon) — owner decisions on SSD/DR, AI-06 and #1963; corrected SSD forecast

Correction: the previous entry was dated 2026-12-13 and forecast the 20 GiB reserve «in about three days». Both were wrong; the date was 2026-12-12 and the 0.48 GiB/day rate compared readings taken hours apart.

- **SSD (P0 watch, owner):**
  - 22.10 GiB free after removing 28 merged, clean development worktrees (766 MiB, regenerable, item a of the cleanup approval).
  - The broker measures PostgreSQL growth at about 0.15 GiB a day (75 h span) and forecasts about 9–10 days to the reserve.
  - The two clean manifests `642cb75f…` and `6d782e2d…` were re-verified today (no rollback or recovery reference, no container, not protected). They still need the owner's approval IDs.
- **DR #1428 on an external SSD (owner decision 2026-12-12):**
  - prepared in PR #2328: runbook, unit drop-in and Operator Broker 1.20.0;
  - owner steps: the capture SSD and the custody SSD (each ≥ 128 GB), the mount, the drop-in, the broker install, the `backup.start` approval, then B, C and D.
- **AI-06 #2283: decision made 2026-12-12.** Controlled extension allowed. Kwork is under a bounded raw-history guard (PR #2329); no longer blocked.
- **#1963: decision made 2026-12-12.** A limited read-only broker operation for the channel inventory is allowed. It is developed after #2328; its installation is a separate owner step.
- **Unified frontend #2330 (owner request 2026-12-12):** ADR 0013 and the probe (PR #2331). Every production step (gateway switch, stopping services, deleting images) needs separate approval.

## 2026-12-11 (evening) — release prepared; owner gates; new programme E7/E8

- **#1447: resolved 2026-12-11.** The owner approved 17 exact tuples through 2026-12-24, CI and merge only. #2241, #2245, #2264 and #2266 are merged. A rebuild of the controlled images after 2026-12-24 needs a new decision or a Debian fix.
- **SSD (P0 watch):** 22.36 GiB free. PostgreSQL grows about 0.45 GiB a day, which reaches the 20 GiB reserve around 2026-12-16. Retention (#1551) is blocked by DR #1428. Owner levers:
  - the clean image `dashboard:wp2c-stage2-8a162f49` (1.27 GB);
  - six images with rollback references of superseded releases;
  - workspaces under review.
- **DR #1428 (owner):** A2 `backup.start` needs ≥ 28 GiB free. B, C and D (key custody, off-device copy, isolated restore) are physical owner steps.
- **Backend/agent/Dixell release:** prepared on `0f810ee5` (`docs/operations/backend-agent-activation-after-dr-1428.md`). It waits for space, DR #1428, the rehearsal and the owner's approval.
- **New programme (E7 Smart Layout, E8 AI Lite, #2272):**
  - Source work only.
  - Any model file on the Pi must respect the 20 GiB reserve. Measurements on the Pi run in a limited transient cgroup and stop if monitoring degrades.

## 2026-12-11 — Candidate `ce27c7ff` (replaces `5785f55d` and `284ff067`): three owner steps; backend changes wait for the exception decision

- **Space for the release (owner): resolved 2026-12-11** — package 6 applied, LAN prepared (receipt 976), 23.15 GiB free. Was: 21.58 GiB free, the LAN `prepare` needs 23.88 GiB. Owner package 6 in `~nexolab-dev/owner-outbox/owner-package-release-space-6-20261211.sh` (SHA-256 `1245805c857be6c0a97101d7a0e1ec4f285d306f0a5954696c604cc4692ec855`): a report by default, `--apply` removes ten superseded build-input directories and issues the two Broker approvals. Not run yet.
- **Approval of the candidate (owner): resolved 2026-12-11** — approved and released (receipts 980, 983/984). Was: every production activation needs the owner's approval for that candidate. Not asked for execution until the space is there.
- **Vulnerability exception #1447 (Product Owner):** blocks the merge of #2241 («Поза роботою» backend) and #2245 (#2236). Decision request in #1447, proposal in draft PR #2244: 17 exact telemetry-service findings without a Debian fix, until 2026-12-24, CI and merging only. Not renewed by the agent.
- **«Поза роботою» on the installation:** needs the backend of #2241 activated, which needs the decision above, DR #1428 and the owner's approval. Until then the released frontend names the mode as unavailable.
- **Dixell cabinet work (owner):** unchanged — see the entry of 2026-12-10 below and `docs/operations/dixell-programming-checklist.md`.
- Continue with: bench acceptance of the #2236 path; whatever the review of #2241 and #2245 finds.

## 2026-12-10 — «Поза роботою» (#2239): the backend is blocked by the expired exception; the installation needs the backend

- **Merge of the backend (PR #2241):** the Container Supply Chain policy fails with «exceptions[0] expired on 2026-12-08» (#1447) on every pull request that touches the backend image. Renewing or replacing the exception is a Product Owner decision; the agent does not renew it. Every other check of that PR is reported in the PR.
- **Activation on the Raspberry Pi:** the mode stores its deadline in the Telemetry Service (migration `20261210_0045`). The production backend is at schema head `0039` and stays there until DR #1428 passes and the owner approves the activation (`docs/operations/backend-agent-activation-after-dr-1428.md`).
- **Frontend-only release stays safe:** the frontend treats a server without the field as «unsupported», shows every flag as before and names the control as unavailable. So the scenario «Поза роботою» after sign-in cannot be confirmed on the Raspberry Pi with a frontend release alone.
- Continue with: the frontend release candidate (the Overview power card fix #2235 and this frontend), the Dixell work package #2230.

## 2026-12-10 ? Overview diagnosis separates display, threshold and RS-485

- #2235 is a frontend power-tile fix; the SDM120 active-power target is read by Device Agent. Site confirmation follows a separately approved frontend release.
- #2227: Dixell address 1 continues to return protocol errors while other inputs report. The owner confirmed nine unprogrammed controllers share the RS-485 line. A collision is a hypothesis until tested with the new controllers isolated by the owner.
- The owner confirmed the CoolesSlim cabinet is not cooling. Its temperature-limit flags come from the controller. Establish the intended standby alert behavior before changing any threshold or alarm rule.

## 2026-12-10 — Dixell К.116–К.125 (#2230): waits for the owner; two limits found

- **Waiting for the owner:** programming of the nine new controllers; the table «marking → bus → first address → connected inputs»; the decision on the RS-485 line (the existing one or a separate line with its own adapter) and the polling interval for the new inputs; the confirmation that addresses 1–6 are К.115 and 7–12 are К.120.
- **Bus capacity (soft blocker, a decision):** the Device Agent refuses an activation above 75 % of the bus budget. The Dixell bus is rated at 58.7 % with 8 inputs at 10 s; one more controller at 10 s gives about 103 %. The agent does not change polling intervals.
- **К.120 from 2 to 6 inputs (soft blocker, a tool gap):** no in-place change of the attached-input count in the current Device Agent. Needs a Device Agent change and its activation on the Pi, which DR #1428 gates. Does not block the nine new controllers.
- **Recovery after activation (soft blocker, a prerequisite):** the interface has no action that takes an activated controller out of polling. Before the first activation the owner agrees the recovery path: the documented registry lifecycle change to `disabled` by a user with `equipment.manage`, or a physical disconnection. No activation starts without it.
- **Related, open:** #2227 — input 1 of К.115 has no valid reading; needs a check on the installation.
- Continue with: other Ready Work Packages; nothing here is done on the Pi without the owner.

## 2026-12-10 — SSD blocker of the redesign release cleared; site checks remain

- **Cleared:** the owner's cleanup of 2026-12-10 (+2.88 GiB), five approved clones (receipt 900) and the approved regenerable cleanup (receipt 903) brought the free space to 23.90 GiB; the release of `8a162f49` ran on the LAN and `:443` (receipts 904, 910, 912, 913).
- **Remaining, not a software blocker:** the checks that need people on the installation — a signed-in look at live readings, A6 with the WAN disconnected (a separately agreed action), a technician walk-through, two operators on one scheme, a real phone, real meters, a real instrument.
- **Watch:** 21.74 GiB free; PostgreSQL adds about 0.45 GiB a day and the reserve is 20 GiB. The next frontend release will need space again (#1877).

## 2026-12-09 (2) — SSD still 3.57 GiB below the LAN release gate after the first owner step

- **Done:** the owner ran the step of 2026-12-09. The agent used both approvals through the Operator Broker and nothing beyond them: three never-activated images (receipt 888, 0.90 GiB) and the undeployed LAN ZIP of `3ac0322f` (receipt 889, 0.21 GiB). Free: 20.31 GiB.
- **Owner step 2, prepared:** `bash ~nexolab-dev/owner-outbox/owner-package-release-space-2-20261209.sh` (SHA-256 `6aed37eb180a7106890c19a2b9488350963486e222f655789cd9d5552f8304f8`). It deletes and changes nothing: a read-only report on the two legacy HTTPS workspaces (state of the legacy chain, processes and mounts, every record that names them, sizes and SHA-256) and 24 h approvals for two manifests of clean development checkouts (W1 `2925c30a…`, W2 `3765d0c3…`, 36 checkouts, 0.70 GiB), each checkout checked first for work that exists only there.
- **Decisions that stay with the owner:** workspace 1518 (1.99 GiB) can go through the Broker only after its one drop-in of the inactive legacy unit is taken out — a change of system configuration. Workspace 1520 (2.12 GiB) is the working directory of that unit and a historical rollback target; four exact paths in it (1.38 GiB) would be enough. Verification and arithmetic: #1877, comment «2026-12-09 (4)».
- **Arithmetic:** 20.31 + 0.70 + 1.99 + 1.38 = 24.38 GiB against 23.88 GiB needed. Without anything from 1520 the gate is 0.88 GiB away.
- **Observed and not explained:** before the step the free space fell from 20.13 to 19.20 GiB within minutes while a PostgreSQL autovacuum ran; the reserve of 20 GiB was below its line for about fifteen minutes. The development session wrote nothing.

## 2026-12-09 — SSD below the LAN release gate; one owner step (replaces the approval request of 2026-12-04)

- Run as `nexolab`: `bash ~nexolab-dev/owner-outbox/owner-package-release-space-20261209.sh` (`c4ec819671af126e6b26deba5e0e20ee8d2623de4f915d0179809367c77c6e88`).
- Part A, read-only report into the agent inbox: free space; exact unique sizes of the three images; every directory in `/opt/nexolab-external/releases` with its size and why it is kept; the legacy HTTPS unit and the release directories its drop-ins name.
- Part B, two approvals (24 h, single use); the script deletes nothing:
  - `storage.remove-images`, manifest `bd1d7115…` (the same three never-activated images as on 2026-12-04; reference check of 2026-12-09: rollback 0, not protected, no container);
  - `storage.remove-inbox-artifacts`, manifest `4ac872ed…` (the LAN ZIP of `3ac0322f` that was never deployed to the LAN; its CI copy is downloadable until 2026-12-11 13:29 UTC).
- Why: 20.21 GiB free on 2026-12-09 (19.38 GiB before the agent removed its own merged worktrees); the LAN prepare needs 23.67 GiB; PostgreSQL grows 0.45 GiB a day. Everything the broker can remove today gives ≈ 22.17 GiB.
- The remaining ≈ 1.5 GiB needs an owner decision after the report: the legacy HTTPS pair (workspaces 1518 and 1520, 4.10 GiB) or old release copies in `/opt`. Calculation: #1877, comment of 2026-12-09.
- `owner-approve-images-20261204-b.sh` is superseded; do not run both.
- Until then the LAN stays on `c3420ffc` and `:443` on `3ac0322f`. The 20 GiB reserve is unchanged. Product work continues.

## 2026-12-04 — (resolved by #2111) libssl3t64 exceptions

- Debian fixed CVE-2026-107494 and CVE-2026-124709 in `3.5.10-1~deb13u1` (DSA-6682-1).
- The distroless images overlay that build and the six 3.5.9 exceptions are removed; no new exception was needed.
- Backend #2096 merged afterwards.

## 2026-12-04 — Owner package: space for the LAN release 3ac0322f (audit 2026-12-04)

- Run as `nexolab`: `bash ~nexolab-dev/owner-outbox/owner-package-release-space-20261204.sh` (`2589915c70c1f22235e38473586af773fe43475f4d07359f7a1d34c38b171ee0`).
- Steps:
  1. HTTPS copy `206c841f`: report, then apply. It is removed only if it is not live, not in the rollback stack and not referenced.
  2. Archived Stage 2 workspace `e3aaa362`: evidence preserved, then approval of `storage.remove-workspaces` with manifest `22c87f33…`.
  3. Superseded image `e3aaa362`: approval of `storage.remove-images` with manifest `69e25193…` (rollback 0, not protected, no container).
- The agent then removes the approved items through the broker and runs `deploy.lan-frontend` (prepare, execute).
- `:443` already runs `3ac0322f`. The LAN runs `c3420ffc` until then; nothing is degraded.

## 2026-12-04 — Vulnerability exceptions: libssl3t64 3.5.10 in the telemetry-service image (Product Owner decision, #1692)

- Debian now ships `libssl3t64 3.5.10-1~deb13u1`, but CVE-2026-107494 and CVE-2026-124709 still list no fixed version.
- The exceptions pin `3.5.9-1~deb13u1`, so the Container Supply Chain policy blocks the telemetry-service image: "2 unapproved HIGH vulnerabilities", run 47284364747.
- Re-pinning the exact installed version is a new risk acceptance and is not self-approvable. No exception was changed and no check was bypassed.
- Effect: backend-touching PRs (#2096, the rename-in-place fix) cannot pass the Merge Gate. Frontend PRs are unaffected.
- Owner options:
  - approve the exact `3.5.10-1~deb13u1` tuples (exposure unchanged: no QUIC, no UDP; `docs/security/cve-2026-124709-assessment.md`);
  - or wait for a Debian fix.

## 2026-12-03 — Claude Code Channels blocked by organization policy (external dependency, #2045)

- The claude.ai Team organization needs the Owner setting `channelsEnabled`; the Product Owner has no organization admin access. It is not bypassed, and other work continues. Two-way work from the phone uses the official Remote Control (in use for this session); Telegram keeps the notifications and the Control Center Mini App.

## 2026-12-03 — (resolved 2026-12-03 21:27 local: OWNER_PACKAGE_DONE, runtime accepted) Owner package v3: Control Center service and Telegram Mini App (#2071, #2072, #2079, #2082)

- As `nexolab`: `sha256sum ~nexolab-dev/owner-outbox/owner-package-dcc-miniapp-v3.sh` (`b0906ec69ab83c226ee544799a075b3e6660ab04f459e31813e84465f927e5f9`, built from main `c12322f6` by `owner-package/build.py`), copy it to `~`, run without arguments (report only), then `--apply`; `--rollback` undoes only what it created. No Claude organization settings are needed.
- v3 fixes the ChatGPT review (fail-closed Serve reads, own-route rollback, menu failure stops, owner-file backups, one lock for snapshot, change and snapshot) and the PR #2083 review: pending intent; root files handed to the owner; durable journals for units, owner files and the menu button; unique backups; package lock; service reload after rollback; incompatible 9443 stops before any change. 27 end-to-end tests with stubbed system commands, each fix mutation-checked. v1/v2 are renamed `.superseded`.
- Until then: the Control Center runs as the tmux preview (no reboot persistence); notifications work through the Dev Supervisor hooks; private access uses the SSH tunnel; two-way work uses Remote Control.

## 2026-12-02 — (resolved 2026-12-03) Broker 1.19.0 (#2033) installed and verified

- PR #2034 removes the cause of the Stage 2 leftovers (space check before staging, no regenerable copy kept after a failed prepare, verified deploy copies pruned). Until the owner installs 1.19.0, the agent runs LAN prepare only with ≥ 23.5 GiB free and never retries a prepare stopped by the reserve.

## 2026-12-02 — (resolved) Consolidated release ae4e57c4: deployed 13:5x UTC after Broker 1.18.0 (12 switches/24 h)

- Grant `frontend-release` used 4 of 4 switches in 24 h; the agent deploys `:443` and LAN at the next window (about 2026-12-03 07:30 UTC) and does not bypass the limit.
- LAN build space: as `nexolab`, `sha256sum ~nexolab-dev/owner-outbox/owner-approve-images-20261202-v2.sh` (`35b27e4f6f46f3cf68c611d26868da7c8ba7de316b63174ff76be69c68dd3c9e`), copy to `~`, run. Approval only (24 h, single use) for `storage.remove-images` manifest `032625df271e5733c6fcafb315ea8da7fc903fb3ac7f53f6b714af4aad4494d3`; the broker re-checks the image and refuses a protected or referenced one. Live and rollback images, recovery images, volumes and data are untouched.

## 2026-12-02 — (resolved) LAN release 5165cb71 space: images removed, deployed 09:33 UTC

- As `nexolab`: `sha256sum ~nexolab-dev/owner-outbox/owner-approve-images-20261202.sh` (`f47bc57dbb3cd61b65761400fa50a5ec1ec944dc0a707cdfa0323cbb5add0330`), copy to `~`, run. Approval only; the broker re-checks every image and refuses protected or rollback-referenced ones. The agent then removes the images and deploys LAN.

## 2026-12-02 — (not a fault) Embraco Sync unit 2 intentionally disconnected

- The Product Owner confirmed that Embraco Sync unit 2 (bus `commissioning-c4b6e68057fa4c7f`) was physically disconnected on purpose; the timeouts since 2026-12-02 07:10:58 UTC are expected. Communication diagnostics are paused until the controller is reconnected. Its commissioning configuration, the controller binding of CoolesSlim VCC L1250 and all measurement history are kept unchanged.

## 2026-12-02 — (resolved) LAN release 2d423452 space (#2012): deployed 07:49 UTC

- LAN prepare passes `stage` at ≥ 22 GiB but `build` stops below 20 GiB reserve + 3 GiB (reserve unchanged). Owner package v2 part A (HTTPS prune) done; its single-use approval was consumed by a refused removal (this file then named the workspace, which the broker treats as a protective reference). A new owner approval for broker `storage.remove-workspaces` with the hash-bound inbox manifest listed in #2012 is needed; the manifest contains only workspaces the broker classifies `candidate` with no protective reference, and no recovery, rollback or measurement data.

## 2026-12-01 — Exception #1447 expires 2026-12-08

- After 2026-12-08 the supply-chain gate fails again unless the findings get fixes or the Product Owner decides anew. The agent re-scans and reports; it does not renew.

## 2026-12-01 — (resolved) Exception decision #1447: approved 7 days; PRs merged, not activated

- #1969 (sensors from any location), #1972 (bytecode), #1979 (image hardening), #1992 (agent freshness), #1993 (refrigeration freshness), #1995 (energy meter link) fail only the container supply-chain policy because the exception expired 2026-11-30. Renewal or acceptance is a Product Owner decision; deployment additionally needs DR #1428.

## 2026-12-01 — (done) Registry report ran 12:53 UTC (#1963)

- As `nexolab`: `sha256sum /home/nexolab-dev/owner-outbox/nexolab-instrument-report-20261201.sh` (`2d7b30c193c6723d964fcc22b0d1e113aa5b59858616feef91ff0de5e635e138`), then `bash` it and copy the output directory with the printed `sudo cp` command into `/home/nexolab-dev/operator-inbox/`. SELECT only in a READ ONLY transaction; no secrets.
- Afterwards the agent proposes the retirement list; retirement uses reversible controls and keeps history.

## 2026-12-01 — Energy meter link to a cabinet needs a backend change

- The backend has no cabinet association for energy meters, and the sensor-binding scope excludes meter channels. Adding it is a backend change: merge-only until DR #1428, and backend PRs currently fail the container gate until the exception decision (#1447).

## 2026-12-01 — Product Owner decision: telemetry-service vulnerability exception expired 2026-11-30

- `security/vulnerability-exceptions.json`: the exact-finding exceptions for the telemetry-service image (48 HIGH, no fixed version, #1447) were valid through 2026-11-30. The Container supply-chain gate now fails every PR that touches the backend image: #1969 (#1968) and #1972 (#1971).
- The agent does not renew a security exception. Renewal (with a fresh scan revalidation) or a fix is a Product Owner decision.

## 2026-12-01 — #1963 inventory reconciliation needs an authorized production read

- Classifying actual vs obsolete instruments requires the production registry and latest telemetry, which the agent may not read. Options: an owner-run read-only export, or a read-only broker operation. Until then, pickers hide silent legacy channels by default (#1964) and nothing is retired.

## 2026-12-01 — (resolved 2026-12-02/03: `:443` deployed in later windows, now `c3420ffc`) `:443` waits for the next switch window and ≈ 0.6 GiB of SSD headroom

- LAN, `:8443`, `:8444`: pilot release `cd6b5925` live (build `Jw_9Sqy3WVvPwjYMcF0WU`); 6cf07cf3 was live 07:17–08:03 UTC. `:443` still `ade0cdab` (`RIdAJppQzsL70Fu-K7MIm`).
- The `frontend-release` grant allows 2 switches per 24 h; both were used (6cf07cf3 LAN, then the pilot LAN). Next switch ≈ 2026-12-02 07:17 UTC.
- The HTTPS artifact `8dd0c60e…` (build `hZVgi3RTiex5oU9vTXvmD`) is staged in `operator-inbox`. Its prepare needs ≥ 20 GiB free after the ≈ 0.58 GiB release; free is 20.26 GiB. The grant's `storage.cleanup-regenerable` already ran today (2.1 GiB). The 1.7 GiB of older release ZIPs in `operator-inbox` are left for the broker v1.17 inbox retention (#1911, owner package not yet run); they are not removed by hand.
- Not a hard blocker: the agent retries the HTTPS prepare/execute in the next window after a regenerable cleanup; if still short, the owner can run the existing #1911 package.

## 2026-11-30 — DR space package 2/2 (M1 approval, optional HTTPS release prune)

- As `nexolab`: `sha256sum /home/nexolab-dev/owner-outbox/owner-package-dr-space-20261130.sh` (`d9cfd8aa…ed00`), then `cp` it to `~` and run `bash ~/owner-package-dr-space-20261130.sh`. It reports HTTPS release dirs (keep: live, stack, unit-file references) and approves M1. Re-run with `--prune-https` to remove only the reported unreferenced release copies.
- The agent then runs M1 through the broker and, once ≥ 28 GiB are free, the first DR backup.

## 2026-11-30 — DR #1428: one owner package, then an inventory-based cleanup manifest

- Run as `nexolab`: `sha256sum /home/nexolab-dev/owner-outbox/owner-package-dr-20261130.sh` (`70a6d211…12bc3`), then `cp` it to `~` and `bash ~/owner-package-dr-20261130.sh 2>&1 | tee ~/owner-package-dr-20261130.log`. The key is created locally and never shared; record its key id and keep custody per `dr-offdevice-copy-1631.md`.
- Afterwards the agent inventories the checkout and prepares the exact sub-path manifest. That manifest needs one more owner approval, because a removal approval is bound to the manifest hash, which is unknown before the inventory.
- Space: 27.0 GiB free; DR `backup.start` needs ≥ 28 GiB, and the target is ≥ 32 GiB.

## 2026-11-30 — DR #1428 not installed; ≈ 0.9 GiB short of the 28 GiB gate

- `backup.health`: the DR units and config are absent and there are no bundles. Installing them (backup target, encryption key) is an owner decision with a secret, and the agent never handles the key.
- Space: 27.07 GiB free, while `backup.start` needs ≥ 28 GiB. The remaining large items are the owner's protected `commander-workspaces/nexolab-platform` (35.3 GB) and PostgreSQL telemetry (29.8 GB; retention #1551 only after DR).
- Optional: broker v1.15.0 upgrade (`broker-upgrade-v1.15.0.sh`, `0ef7059a…70c1`), which makes `:8444` restores verifiable (#1903).

## 2026-11-30 — (done) Owner package 2026-11-30: SSD headroom (G2, W2) and `:8444` route (#1874)

- **SSD:** after the release and a grant-covered regenerable cleanup (build cache 2.56 GB, journal; receipt 211), 24.35 GB (22.68 GiB) are free, about 2.7 GiB above the reserve, which is roughly 5 days at ≈ 0.53 GB/day of telemetry growth. DR #1428 `backup.start` needs ≥ 28 GiB.
- **Broker reference checks (read):**
  - `storage.image-references`: of four old dashboard images only `wp2c-stage2-47e9dd943484` is unreferenced except archived history. `issue-1603/1609/1625` are rollback references in older release workspaces and stay.
  - `storage.workspace-report`: 89 candidates, 5.56 GB.
- **One script:** `/home/nexolab-dev/owner-outbox/owner-package-20261130.sh`, SHA-256 `d1dfbb269a930721b69a7d9c42a08814614b3e301fa0ba5a3373fc7944d02369` (replaces `approve-8444.sh`).
  - Phase A verifies and changes nothing.
  - Phase B writes approvals to `owner-approvals-20261130.jsonl`:
    - G2 `1f296935…` (1 image);
    - W2 `6052a2ef…` (20 zero-reference workspaces, ≈ 3.18 GB; the 84cf45e7 Stage 2 archive is kept as the rollback target);
    - `network.tailscale-lan-route action=apply`.
  - It also deletes 3 superseded ZIPs: `40fa8fce…` (wrong LAN inputs, never deployed) and `ba539baa…` / `5665ccf9…` (0b07c693).
- **Owner, as `nexolab`:** `sha256sum`, `cp` to `~`, `bash ~/owner-package-20261130.sh 2>&1 | tee ~/owner-package-20261130.log`.
- **Still short for DR after this package:** ≈ 26 GB free expected, while DR needs 30.1 GB (28 GiB). The remaining large items are the owner's protected `commander-workspaces/nexolab-platform` checkout (35.3 GB) and the PostgreSQL telemetry (29.8 GB, retention #1551 after DR). Both need an owner decision.

## 2026-11-30 — (resolved) LAN release ade0cdab waited for broker v1.14.0: upgraded by the owner, ade0cdab live

- **Why:** broker 1.13.0 refuses LAN `prepare` while the Stage 2 workspace holds the live release; #1898 (v1.14.0) archives it automatically. A broker upgrade needs the installer's sudo and is not available through the broker.
- **Owner, as `nexolab`** (Phase A only verifies; the installer restores 1.13.0 on failure; grant and approvals unchanged):
  ```bash
  sha256sum /home/nexolab-dev/owner-outbox/broker-upgrade-v1.14.0.sh   # efc01133…07c3
  cp /home/nexolab-dev/owner-outbox/broker-upgrade-v1.14.0.sh ~/ && bash ~/broker-upgrade-v1.14.0.sh 2>&1 | tee ~/broker-upgrade-v1.14.0.log
  ```
  Payload: `/home/nexolab-dev/owner-outbox/broker-v1.14.0-df45be8b/` (8 files, pinned, from main `df45be8b`). Alternative without an upgrade: `archive-stage2.sh` (rename only).
- **Agent after the upgrade:** `broker.list` = 1.14.0, then LAN prepare/execute for `40fa8fce…` under the grant, verification of LAN/`:8443`/`:8444`.

## 2026-11-30 — Owner package invisible to `nexolab`: sandbox namespace (root cause, fixed)

- **Independent check (owner, 08:21):** broker 1.7.0; free 21 325 148 160 B (19.86 GiB, **below the 20 GiB reserve**); `/var/tmp/nexolab-owner-package-20261129/pkg.sh`, `/home/nexolab/pkg.sh` and the run log absent.
- **Root cause:** the development session runs in `nexolab-dev-session.service` with `PrivateTmp=yes`, `ProtectSystem=strict`, `ReadWritePaths=/home/nexolab-dev`. Same host (`nexolab-edge-01`), but its `/var/tmp` is a private bind mount (`/var/tmp/systemd-private-…-nexolab-dev-session.service-…/tmp`, root 0700). The 2026-11-29 "fix" copy existed only inside that private mount, so the owner never saw it. The only host-shared writable path is `/home/nexolab-dev` (0700).
- **Fix (verified from the ACLs, no privilege change):** `/home/nexolab-dev` has a named ACL `user:nexolab:--x` (traverse only, no listing; group/other stay `---`) and `/home/nexolab-dev/owner-outbox` has `user:nexolab:r-x`. The package is `/home/nexolab-dev/owner-outbox/pkg.sh`, mode 0444, SHA-256 `d95a2e4bfa1cbcca38fc3c1721fdbdfdedd4d808d12bd7b1530dd0a20230d7d0` (payload unchanged on `main` since `e4b1e1c7`). The broker already reads the inbox in this directory from the host, so the path is shared.
- **Owner, as `nexolab`:**
  ```bash
  sha256sum /home/nexolab-dev/owner-outbox/pkg.sh   # must be d95a2e4b…d7d0
  cp /home/nexolab-dev/owner-outbox/pkg.sh ~/pkg.sh
  bash ~/pkg.sh 2>&1 | tee ~/owner-package-run.log
  ```
  Phase A only verifies; Phase B needs sudo (broker upgrade, grant, approvals, deleting the 3 superseded ZIPs `f916352c…`, `9df9592e…`, `b26a73c7…`, ≈ 0.65 GB). The agent could not delete those ZIPs itself (blocked by its own permission policy), so they stay in the package.
- **Agent check after the run:** `broker.list` version 1.13.0, `broker.grants`, `~/operator-inbox/owner-approvals-20261129-v1.13.0.jsonl`; nothing is trusted from a message alone.

## 2026-11-29 (later) — Owner package not reachable by the owner account (superseded: the /var/tmp fix was wrong, see 2026-11-30)

- **Cause:** the package and payload were staged under the development account's home, which is mode 0700. The owner account `nexolab` could not read or copy them without sudo, and the documented `sudo install` copy step was not run; `/home/nexolab/pkg.sh` and the run log were never created. The broker on the Pi is still 1.7.0.
- **Fix (did not work — `/var/tmp` is private to the dev sandbox):** an identical copy (SHA-256 `d95a2e4bfa1cbcca38fc3c1721fdbdfdedd4d808d12bd7b1530dd0a20230d7d0`) is at `/var/tmp/nexolab-owner-package-20261129/pkg.sh` (readable by `nexolab`). Owner, as `nexolab`: `cp /var/tmp/nexolab-owner-package-20261129/pkg.sh ~/pkg.sh && sha256sum ~/pkg.sh && bash ~/pkg.sh 2>&1 | tee ~/owner-package-run.log`. Phase A reads the payload through sudo.
- **Blocks:** broker upgrade, `frontend-release` grant, manifests G/W, release 0b07c693. Independent work continues.

## 2026-11-29 — (superseded: Operator Broker 1.19.0 installed 2026-12-03) Consolidated owner package (broker v1.13.0); SSD is the critical path

**One owner action unblocks the autonomous work:** `/home/nexolab-dev/operator-inbox/owner-package-20261129/nexolab-owner-package-20261129-v1.13.0.sh` (SHA-256 `d95a2e4bfa1cbcca38fc3c1721fdbdfdedd4d808d12bd7b1530dd0a20230d7d0`), payload from main `e4b1e1c7`. Phase A verifies everything without change; Phase B: broker upgrade 1.7 → 1.13.0, `frontend-release` grant (14 days, ≤ 2 switches/24 h), single-use approvals for image manifest G (`35d1e79b…`, 3 dashboard images) and workspace manifest W (`63941f56…`, 6 superseded workspaces ≤ 4.27 GiB), deletion of 3 superseded ZIPs. `--with-8444` also approves the guarded `:8444` route (#1874, network decision).

- **SSD (P0):** free 21.78 GB, headroom ≈ 0.3 GB above the 20 GiB reserve, falling ≈ 0.53 GB/day. Cause measured: Docker volumes 35.92 → 36.45 GB in one day = PostgreSQL telemetry growth (#1551; deletion off until DR #1428). The reserve is reached around 2026-11-30; the disk itself would fill in ≈ 41 days.
- **Circular gate:** DR A2 `backup.start` needs ≥ 28 GiB free; telemetry retention needs DR. Breaking it needs the owner package (workspaces/images/ZIPs ≈ 5–6 GB) and, if still short, further owner-reviewed workspace manifests from `storage.workspace-report`.
- **Release 0b07c693:** blocked until the broker is upgraded and ≈ 2.8 GB are freed (LAN `prepare` needs 24.70 GB free).
- **Kept by decision:** ZIPs of 84cf45e7 (live) and 47e9dd94 (rollback) and of the candidate 0b07c693.

## 2026-11-27 — Reconciliation: current blockers (this section supersedes older entries where they differ)

Older entries below are kept as history. Where they disagree with this section, this section is current.

### Open now

- **SSD headroom blocks the next LAN release.** Free 21.29 GiB (22 857 244 672 bytes) after staging the `0b07c693` candidate; Stage 2 `prepare` needs 23 GiB. Build cache is empty. Safe regenerable sources (two test venvs, superseded inbox ZIPs still downloadable from GitHub) give about 1.2 GiB. The rest needs the release-retention policy (#1876). Disk automation is #1877.
- **#1874 — Tailscale `:8444` bypasses the LAN gateway.** Pages answer 200, but `/api` is a Next.js 404 and the WebSocket does not upgrade, so a browser on `:8444` gets no data. `:8444` proxies straight to the dashboard on the compat address; `:8443` and the LAN use the gateway `:80`. The documented retarget to `127.0.0.1:80` is a Stage 3 consumer step. Owner decision: retarget now or keep `:8444` pages-only until Stage 3. Network configuration is not changed by the agent.
- **#1428 DR (hard gate for any backend, migration or protected cutover).** Real encrypted backup, off-device copy, independent isolated restore and key custody are unproven. Owner checklist `docs/operations/dr-1428-owner-checklist.md`.
- **Stage 3 backend (`docs/operations/infrastructure-sprint-closeout.md`).** `prove` GREEN; `check`/`execute` wait for the #1428 A2 receipt.
- **CVE exception expiry.** The approved CVE-2026-107494 and CVE-2026-124709 exceptions (#1743/#1744) expire on 2026-12-15 with no automatic extension; any image build after that needs fixed packages or a new decision. The "pending decision" entry of 2026-11-25 below is superseded.
- **Backend image hold.** `nexolab/telemetry-service:issue-1615-1e5537cb-arm64` (stale ×0.1 temperature) must never be activated.
- **Owner browser acceptance** of `84cf45e7` on LAN, `:8443` and `:443`. Viewer login at `:8443/inspection-login` from an approved workstation.
- **Hardware and site evidence.** Embraco scale ×0.01 is provisional (not calibrated); operator-PC 60 FPS; offline boot and reboot cause (#1399, #1409).
- **Access control (#1526, #1528, #1530).** Page-level grants are not independently enforced.
- **Broker gap.** The broker cannot read or recover `nexolab-google-oauth-stage.service`.

### Superseded or resolved (kept below as history)

- **Frontend identity and activation entries** for #1532–#1537, #1544–#1550, #1558, #1560 (both), #1562, #1564, #1569, #1573, #1575 (frontend part), #1577, #1579, #1581, #1583, #1585 (both), #1588 (both), #1590, #1592 (both), #1607, #1609, #1611, #1613, #1625 and the frontend parts of #1621/#1622. Their source is merged into `main` and shipped in later frontend releases. Production now: LAN, `:8443`, `:8444` = `84cf45e7` / `hZgwiFnOtHT1zzeKaTCMl`; `:443` = `84cf45e7` / `hUzaQBG5v2tGcLVYrU3qL`. Their backend, hardware and browser gates are carried in _Open now_.
- **#1594** workflow registration — resolved (merged).
- **CVE-2026-124709 drift** — resolved on 2026-11-23.
- **2026-11-27 `:443` OAuth outage** — resolved by the owner; the "still open" frontend line there (`7db6e1a8` → `210b478b`) is superseded by the identities above.
- **2026-11-26 owner package:** item 2 (`:8443` routing) and item 5 (manifest C, 20 images removed) are done. Items 1, 3, 4 and 6 are carried in _Open now_.
- **2026-11-10 capacity hard blocker (7.2 GiB free) and #1553** — superseded by later cleanups; the current headroom is the SSD item in _Open now_. The overlapping LAN route was replaced by the WP2c LAN gateway.

## 2026-11-27 — `:443` OAuth down after reboot (resolved by the owner); `:443` frontend step pending

- **Root cause:** the oauth2-proxy unit `nexolab-google-oauth-stage.service` is static (no `[Install]`). After the 00:11 reboot it was not started, and the gateway `:18790` answered `503 Authentication unavailable`.
- **Resolution:** the owner started it and added it to `multi-user.target`. `:443` answers 302 again.
- **Note:** the Operator Broker cannot read or start this unit. The next owner package for the broker could add `service.status` or recover access for it.
- **Still open:**
  - the main HTTPS `:443` frontend still serves `7db6e1a8`. The release step for `210b478b` is the owner-run tool (`docs/operations/chart-p0-release-candidate.md`).
  - the owner's browser acceptance on all interfaces.

## 2026-11-26 — Owner action package (sprint closeout; full detail in docs/operations/infrastructure-sprint-closeout.md)

1. **Stage 2 browser acceptance:** at the LAN address and Tailscale `:8444`, check login, Live Data, a chart and a photo, then log out. Problem → `sudo python3 -I /usr/local/lib/nexolab-operator/nexolab-operator-broker.py approve --op deploy.lan-frontend --arg phase=rollback …`.
2. **Tailscale `:8443`:** fixed on 2026-11-26. Remaining: a viewer login from an approved workstation at `https://<node>:8443/inspection-login`.
3. **#1428 DR (critical path):** `docs/operations/dr-1428-owner-checklist.md` with the package `~/recovery-p0/dr-a-20261126T102935Z` (`SHA256SUMS` `aec18fc941538eb9165a2acd8ad5d806f33b1d5e96bf0ad7304ff88c12147e84`). The first backup needs `backup.start` (approval).
4. **Stage 3:** `prove` is GREEN on the Pi (2026-11-26). Next, after #1428 A2: `check --retain-env CORS_ALLOWED_ORIGINS --backup-receipt <A2 receipt>`, then `execute` with exact approval, from `~/recovery-p0/stage3-20261126T114923Z` (`b3176baf…`). Then retarget the consumers and run `drop-compat` (approval).
5. **Optional:** SSD manifect C (`3c928c51…`, specific authorization); Wi-Fi router check and profile decisions.
6. **Monitoring:** reboot cause (#1399), with the heartbeat running.

## 2026-11-25 — Image builds blocked by CVE-2026-107494 (Product Owner decision pending, #1743)

New device-agent, telemetry-service and telegram-gateway images fail the vulnerability policy on CVE-2026-107494 (`libssl3t64 3.5.9-1~deb13u1`, OpenSSL QUIC, no fixed version).

- Evidence run 45589190384 (native amd64 and arm64): no QUIC client or server API outside libssl, and no UDP.
- CVE-2026-124851 (`libzstd1`) is fixed in PR #1744 by an exact Debian package overlay.
- The exact exception request (expiry 2026-12-15) is in `docs/security/cve-2026-107494-assessment.md` §4 and is not applied.

This blocks #1744, #1741 (WP2e) and the receipt chain #1445/#1451 from merging.

## 2026-11-23 — resolved: CVE-2026-124709 exception drift

The Product Owner approved the exact re-pin of the device-agent and telegram-gateway CVE-2026-124709 exceptions to `libssl3t64 3.5.9-1~deb13u1` (expiry 2026-12-15 unchanged) after the native amd64/arm64 revalidation (run 45151013470). Recorded in PR #1723; the Container Supply Chain policy passes again. Still open and separate: the 18 telemetry-service exceptions expire 2026-11-30; retire all three libssl entries when Debian ships OpenSSL 3.5.10 (#1692).

## 2026-11-23 — CVE-2026-124709 exception no longer matches the Device Agent image (blocks #1699 and any Device Agent rebuild)

The Container Supply Chain run on PR #1714 (head `96939f50`) blocked **HIGH CVE-2026-124709** in `libssl3t64 3.5.9-1~deb13u1` of the Device Agent image (Debian 13.8, still no fixed version). The Product Owner decision of 2026-11-22 approved exact tuples; the Device Agent and Telegram Gateway entries in `security/vulnerability-exceptions.json` pin `3.5.7-1~deb13u3`, while the Telemetry Service entry already pins `3.5.9-1~deb13u1`. Exposure is unchanged (same CVE, no QUIC server use, no UDP port; docs/security/cve-2026-124709-assessment.md), but re-pinning the installed version is a new exact risk acceptance and is **not self-approvable**. Options for the owner: approve the exact `3.5.9-1~deb13u1` tuples for device-agent (and telegram-gateway when it rebuilds) through 2026-12-15, or wait for the Debian fix (OpenSSL 3.5.10 scheduled 2026-12-01, #1692). No exception was changed and no check was bypassed. Frontend-only and CI-governance PRs are unaffected.

## 2026-11-22 — update: #1428 source complete, evidence owner-only

All three DR leaves and the health-gate integration are merged and rehearsed on synthetic data (latest REHEARSAL_PASS_WITH_WAIVERS on main). Still unproven and still a HARD gate for any backend/migration release: a real encrypted backup, an off-device copy with the internet disconnected, an independent isolated restore from that copy, key custody. Requires the owner's media, custodians and an isolated host. Also open: #1606, #1409/#1399. CVE-2026-124709 exceptions (to 2026-12-15) and 18 telemetry exceptions (to 2026-11-30) are Product Owner decisions already recorded.

## 2026-11-22 — update: CVE-2026-124709 decision package ready

Evidence and the exact proposed exception scope are in docs/security/cve-2026-124709-assessment.md (merged, PR #1686). Upstream fix release 2026-12-01; Debian trixie unfixed; no QUIC server use; unused openssl CLI removal in draft PR #1687. Still blocked pending the Product Owner's decision; 18 existing telemetry exceptions expire 2026-11-23.

## 2026-11-22 — new unfixed HIGH CVE blocks every backend-classified PR (WP-L backend #1667)

Container Supply Chain job on PR #1667 (run on head `4905e504`) blocked **HIGH CVE-2026-124709** in `libssl3t64 3.5.7-1~deb13u3` of the Device Agent image (Debian 13.7, **no fixed version** published; layer `sha256:2cef49ad…`; no Device Agent source was changed by the PR). `security/vulnerability-exceptions.json` entries are explicit Product Owner / platform-security risk acceptances, so this is **not** self-approvable by an implementation agent and the gate must not be bypassed. Effect: any PR that classifies as backend/migration (WP-L backend, and later WP-O/WP-R backend work) cannot pass the NEXOLAB Merge Gate until either Debian ships a fix and the images are rebuilt, the Device Agent image no longer ships the affected OpenSSL, or the risk owner records an exact, time-limited exception with exposure analysis. Frontend-only PRs are unaffected. Independent frontend work packages continue; the WP-L frontend refuses to report a view save the server did not persist, so it is safe to merge before the API. No exception was added and no check was bypassed.

## 2026-11-20 — #1625 frontend temperature display live, hardware and backend DR gates still open

Embraco ×0.01 frontend **LAN+HTTPS is actually installed** as a rollback-bound, source-pinned frontend-only release; previous entries saying #1621 is not installed describe historical states. Physical HMI cabin sensor identity is owner confirmed, but scale ×0.01 is still provisional and **not independently hardware-calibrated**; require a second precisely time-correlated HMI comparison or manufacturer documentation. Actual Google-authenticated user graph/CSV review not completed; anonymous OAuth 302 is not proof of signed-in acceptance. Independent offline reboot/site power-cycle not tested.

Server-side Saved Dashboard CSV remains source-only on running old Telemetry Service; corrected backend source #1622 has merged but **must not** be deployed without complete encrypted off-device backup, independent restore and no-loss service cutover authorization (#1428). Previously staged backend image with stale ×0.1 MUST NEVER be deployed. Site disk free after release >20 GiB protected reserve; backend/Device Agent and all other service identities are unchanged. No Modbus/hardware write.

## 2026-11-20 — #1622 provisional CSV source has NO site authority

Frontend #1621 PR #1623 merged after exact-head GREEN but not installed on Pi pending physical mapping and explicit frontend release gate. New backend CSV #1622 candidate aligns its source-derived value/provenance to unverified ×0.01; **do not activate the superseded ×0.1 API image**. DR #1428 remains hard blocker to any protected Telemetry API restart: actual full-store encrypted backup, independent restore, no-loss ingestion evidence, and >20 GiB site free space are absent. Current ~19 GiB root SSD free; avoid local production builds. Owner's HMI +0.1°C does NOT independently prove cabinet/defrost probe identities or manufacture-correct raw coefficient. Modbus write prohibited. Preserve original live acquisition.

## 2026-11-20 — #1621 new physical HMI contradiction blocks old Embraco Celsius scale and #1615 backend CSV site cutover

New owner physical Embraco HMI **+0.1 °C** conflicts with deployed `signed raw ×0.1 °C` frontend; real signed cabinet raw −22 would display -2.2 °C, evaporator +24 would display +2.4 °C. Simultaneous condenser +3202 counts makes old 320.2 °C implausible; ×0.01 is a candidate, not an accepted calibration. Need identify HMI displayed physical probe and independently correlate both installed cabinet/evaporator probe raw words at two distinct concurrent points before hardware acceptance; do not fabricate proof or hardcode an offset. Source-only corrected frontend #1621 retains `quality=unknown`, old live release unchanged until CI/operator confirmation and guarded site activation. All hardware Modbus writes forbidden.

**Hard release block:** Previous staged Telemetry API image `nexolab/telemetry-service:issue-1615-1e5537cb-arm64` has now known stale temperature candidate ×0.1; MUST NOT activate even if earlier source CI GREEN. New backend-only issue #1622 is required to correct Saved Dashboard CSV first. Global offline disaster recovery #1428 remains BLOCKED (incomplete independently verified encrypted backup and isolated restore), and SSD site has about 19 GiB free vs protected 20 GiB minimum. Do not perform full backend cutover or massive site builds. Source and targeted tests do not remove these gates.

## 2026-11-19 — #1617 high-severity upstream VersityGW Go vulnerability blocks #1616 merge

Container Supply Chain job 135862419900 (run 44608818848, PR #1616 source `9cfd8979...`) blocked **HIGH CVE-2026-97054** in VersityGW binary Go stdlib `1.27.3` (fixed in Go 1.27.4). Required NEXOLAB Merge Gate correctly failed. Do not whitelist, downgrade or merge #1616 while red. Focused Issue #1617 pins Go 1.27.4 and official architecture checksums, requires successful fresh image scan and exact-head CI. No storage/site cutover. Independently, #1616 had outdated CSV header expectation in E2E; corrected in its new branch head `567d431fd3e484895fd440250303b967c8b547c2`; new CI still subject to the same security gate until #1617 merges. Running Telemetry API stays unchanged.

## 2026-11-19 — #1613 site UI COMPLETE; #1615 backend CSV export still requires independent rollout

Original #1613 v2→v3 dashboard selection and frontend-only releases are now GREEN with localized authenticated browser evidence and full audit/rollback snapshots; old notes below are historical. **Remaining CSV blocker #1615:** production API still exports original unknown/null Celsius `value`; new source code exists only in `feature/1615-saved-embraco-csv`. Review backend-only Telemetry Service compatible image, precise deployment authority and rollback, live MQTT persistence/ack/ingest behavior and available backups before approved backend restart. CI source-only pass does not grant site authorization. Operator-confirmed scale ×0.1 is NOT independently hardware-verified. Public OAuth gate still requires actual signed-in Google HTTPS browser acceptance, and offline power-cycle/reboot #1606 and off-device backup/DR #1428 remain unverified.

## 2026-11-19 — #1611 remaining gates after verified #1609 frontend releases

Both LAN and OAuth-protected HTTPS frontend-only cutovers to source `27b273865a96a60e5a6c1766fc55dc29cecf72ef` succeeded, without backend restarts or gateway modification. Existing signed raw telemetry is unchanged; UI/CSV temperature in °C uses owner-provided ×0.1, **not independently verified calibration**. Public anonymous OAuth 302 and live source/build readiness are verified, but signed-in human browser chart/CSV acceptance remains pending. Offline reboot, recovery and durable version-manager adoption #1606, complete off-device DR #1428, and protected network acceptance remain unverified. Do not mistake these for a full-stack or hardware-verified release.

## 2026-11-19 — #1609 Embraco operator scale 0.1 is not hardware calibration

Product Owner accepts a provisional/operational `×0.1 °C` signed-FC03-register conversion for Embraco Sync Unit 2 KK1, without supplying a photographed HMI comparison. A frontend-only source candidate renders this as operator-estimated °C and exports separate source-preserving derived CSV columns. **Hardware verification remains NOT DONE**; do not mark raw telemetry `valid`, rewrite PostgreSQL or say the controller is temperature-calibrated. Outlier plausibility and historical older KK2 values were not physically correlated to the new scale. The frontend conversion must not become a required runtime API/cloud service.

Pending #1609 gates: exact-head PR CI GREEN, ARM64 LAN+HTTPS builds, guarded site activation with old frontend rollback, real authenticated user browser graph/CSV review and offline restart. Global full-site DR #1428 and protected network #1409 blockers remain open.

## 2026-11-19 — #1607 HTTPS Embraco UI activated; user/browser and offline gates remain

The HTTPS-only frontend release to the existing OAuth-protected Funnel URL is **site-activated and rollback-bound**: source `edd04b4aabdd28c7c46ada056cc746434796bdde`, build `qe-NDhbsh-6WHXhvG0luq`, direct 3105 identity/HTTP 200 and anonymous HTTPS OAuth denial 302 verified, original gateway and five backend containers unchanged. First stale `NEXOLAB_RUNTIME_IDENTITY_FILE` candidate rolled back; corrected second activation GREEN. No further unguarded site switch is authorized.

**Remaining acceptance gates:** (1) authenticated physical operator browser must verify both KK1 probe graph traces, period selection, CSV export and no UI regressions; anonymous 302 is not authenticated acceptance, (2) Embraco temperature scale and cabinet/defrost probe assignment require actual contemporaneous HMI/device evidence before any numeric °C, (3) site restart/offline recovery and protected Version Manager catalog adoption require independently reviewed narrow scope in #1606, (4) global full-site DR proof #1428 and network/CIDR blocker #1409 remain open. Do not claim full-stack release, °C hardware verification or offline-reboot acceptance.

## 2026-11-19 — #1460 staged preflight source review does not resolve #1428

PR #1461 read-only diagnostic source was reconciled with latest main, including its workflow filters and dedicated negative tests. The current-local source suite passed 15/15; however, protected backup capacity alone is insufficient and **no backup or restore was executed**. The existing policy is missing Edge SQLite/outbox and still uses legacy unverified object-storage authority, while encrypted off-device custody and an independently restored full-store test remain unverified. Exact-head CI/required workflows and final source review are the next software gate, not a production release authorization. #1428, #1409/#1399 and #1587 stay blocked for physical/site acceptance.

## 2026-11-19 — #1598 Sequenced P0 blockers and PR review backlog

Current policy and traceable issue/PR inventory are under `docs/operations/nexolab-execution-roadmap.md` and the T0–T7 matrix. Source-accepted and site-accepted must not be merged into one status.

- **G1 / #1428 — HARD for protected cutover:** no verified complete encrypted off-device backup and independent isolated full-store restore. Existing PG incident dump and synthetic DR tests do not satisfy this. Owner-provided independent storage/access and explicit approval may be required for a real backup or restore. Safe read-only review of draft **#1460/PR #1461** remains independent. PR #1461 is open Draft, GitHub reports mergeable=false on 2026-11-19; inspect conflicts/base/CI before publication.
- **G2 / #1409 and #1399 — blocked protected network operations:** after G1 restore proof, verify physical LAN vs Docker subnet, stable actual routes and rollback. No network/cutover/reboot authorized by documentation updates. #1400 requires actual object-storage runtime validation, not source-only guard pass.
- **G3 / #1397 — unaccepted durable delivery:** #1445/#1449/#1451 staged receipt components require exact same protocol, CI, broker/SQLite/postgreSQL outage evidence. Broker-only QoS1 is not proof of committed replay.
- **G4 / #1587 — protected unified operator release blocked:** require backup/rollback, exact ARM64/source manifest and compatible custom Device Agent, API/schema, authorized actual auth/browser/hardware acceptance on LAN + Funnel.
- **G5 / #1528 and #1530 — unmerged permission candidates:** PR #1529/PR #1531 are open Draft and GitHub currently reports mergeable=false. No grant enforcement or site acceptance is implied; #1526 is a coordination parent, not executable Ready.
- **Queue / #1522 — Ready for software-only investigation:** freshness thresholds must be proven against actual polling cadence; no Modbus writes and no premature deployment. Source tests do not establish real site acquisition acceptance.
- **Older review/dependency PRs:** 46 open PRs at this audit, including 10 dependency automation. Freeze non-urgent merges pending diff/overlap/required exact-head CI; do not close on age alone.

The previous ACTIVE_SPRINT dependency `#1428 -> #1399` was inappropriate at the source-preflight level. The real protected network change depends downstream on DR (#1428), not vice versa. Only an actual lack of independent storage/owner authority stops the protected site action; it does not prevent unrelated safe source work. No Modbus/hardware/site mutation performed in #1598.

## 2026-11-19 — #1596 Board reconciliation: merged source is not a release

Seven closed GitHub Issues (#1594, #1592, #1590, #1583, #1479, #1431, #1525) are completed _bounded source/documentation_ tasks with merged PRs. Their closure **does not** resolve these still-open acceptance blockers:

- **#1428**: actual, complete encrypted off-device backup, an independent isolated restore and safe local recovery/storage capacity remain unproven.
- **#1587**: one compatible, pinned and authorized frontend/API/Device Agent release across all operator entrypoints is not installed/accepted. #1592 contributed a read-only source parity gate; it did not perform cutover.
- **#1409 / #1399**: protected Docker bridge/LAN network remediation and reliable full offline boot recovery require separate verified site execution.
- **#1577 / #1567 / #1564 / #1569**: independently verify installed source behavior and real user/browser/runtime acceptance before closing the operational defects.
- **#1526 / #1528 / #1530 / #1522**: independently enforced page grants and actual-cadence live freshness remain unfinished; older #1525 navigation filtering is not granular authorization.
- **Hardware**: preserve the installed 6+2 commissioned Dixell evidence; other reserve/future channels and untested controllers are not hardware-verified.

No hard-blocker approval was implied by administrative Issue closure. The state-only #1596 PR requires its own GREEN integrity gate. Historical blocker entries below retain their original time-specific meaning.

## 2026-11-18 — #1592 released source checks are not installed site authority

#1594 CI-governance repair merged with five GREEN exact-head workflows, unblocking read-only parity tool classification. #1592 still requires its own exact-head PR checks and review and a separately approved #1587 protected ARM64 site update with installed Device Agent preservation, independent backup/restore (#1428), network safety (#1409), schema/auth compatibility and rollback. Distinct LAN/HTTPS build IDs may be allowed only by independently approved manifest and verified same merged-main source; never substitute local offline with mandatory public HTTPS. No site cutover performed.

## 2026-11-18 — #1592 one-version release and protected equipment enrollment

Three live operator entrypoints currently report different source/build identities. Issue #1592 / PR #1593 adds read-only identity verification, not a release. Real parity is FAIL as expected. Protected site Device Agent image nexolab/quick-agent:1490 and its commissioned 6+2 Dixell channels must not be replaced by generic main. An exact merged-main release package, consistent API/schema, source provenance, independent off-device DR/rollback evidence (#1428), LAN bridge overlap mitigation (#1409), and owner-approved guarded site activation (#1587) are required before a single installed version may be claimed. CI and browser/hardware acceptance are not inferred from source tests. No live site edits or Modbus writes were performed.

## 2026-11-18 — #1594 Required workflow registration mismatch blocks #1593

On #1593, exact-head NEXOLAB Merge Gate failed after Telemetry Service passed because unclassified new parity tooling demanded three specialized workflows that did not trigger. #1594 narrows classification for only the two non-mutating verification files, retaining full Core and all required checks for the classifier change itself. #1593 must rebase after #1594 GREEN merge, rerun exact-head checks and preserve existing Agent. This is not authority for production deployment (#1587 remains blocked).

## 2026-11-18 — #1590 Overview alert UX source acceptance pending

Frontend-only source correction has local test/typecheck/lint/format evidence. Exact-head CI, browser acceptance, source review and compatibility with pending PR #1589 are required before source merge. Live #1587 protected ARM64 site deployment remains independently blocked. No source-only pass authorizes a site cutover or database migration.

## 2026-11-18 — #1588 initial browser CI failed; selector correction pending new head

First #1589 CI source-quality checks passed, but Authenticated Dashboard Acceptance timed out on five old English-placeholder locators. The supported UI is now Ukrainian. The focused Playwright fix and accessible label component test are ready locally; a new exact-head run and merge gate remain required. Do not merge until GREEN and do not roll out from a feature branch.

## 2026-11-18 — #1588 source CI and #1587 site release boundaries

#1588 passed local targeted verification; exact-head PR CI, review and installed browser acceptance are pending. No production build was run on the 4 GiB site Pi.

#1585 / PR #1586 merged to source main 8ab3be4a with 20/20 exact-head CI; older notes below demanding its CI rerun are historical. The site release #1587 is blocked on protected deployment-authority reconciliation, an exact ARM64 package, backup/rollback and separate target-specific site approval. No generic implementation instruction authorizes database migration, container replacement or cutover.

## 2026-11-18 — #1585 CI exact-head rerun required

Prior head 50af9a4b cannot merge: Telemetry Service failed a version-pinned legacy test and NEXOLAB Merge Gate correctly blocked. Assertion fixed to compare against Alembic's actual single head. A new PR exact-head GitHub full CI is mandatory before merge. Hardware/site deployment remains separately gated.

## 2026-11-18 — #1585 Exact-head verification and installed acceptance

The new source has not been activated at site. Required: exact-head PR/CI/browser verification and protected ARM64 + matching Telemetry Service bundle, offline/rollback evidence, production migration evidence and separate approved site activation. Keep missing Device Agent registry state unavailable rather than incorrectly inactive. No Modbus/device write or persistent data deletion.

## 2026-11-16 — #1583 Refrigeration schemes and commissioned Dixell inputs

Site acceptance requires the matching Dashboard and Telemetry Service release and access to the local Device Agent registry from the existing commissioning origin. Verify the two installed Dixell groups in the browser after a separately approved rollout. Seven additional controls have not been physically verified.

## 2026-11-16 — #1581 Saved Live Dashboard browser acceptance

The #1579 required source and browser verification passed. #1581 needs its own exact-head GitHub gate. These read-only chart changes are source work packages. A Raspberry site activation requires a separately approved release.

## 2026-11-16 — #1579 controller chart acceptance

The source candidate requires exact-head checks and the existing Refrigeration Browser Acceptance workflow. Local Chromium cannot create the OS socket required to start. Production hardware and deployment remain separately unverified.

## 2026-11-16 — #1577 collection restored; Overview integration candidate

Owner console confirms canonical registry revision 46: replacement Dixell Unit 1 has six eligible inputs and Unit 7 has two; its other four inputs remain reserve. Old targets stay inactive. Following explicit owner approval, a frontend-only API-origin override and restart completed with `FRONTEND_API_FIXED` and unchanged build. The actual private API listens on `172.18.48.66:8082`; journal `/home/nexolab/nexolab-1577-ui-e86e61no`. Do not repeat either owner mutation.

After manual Google reauthentication, Chrome showed all eight valid Dixell timestamps advancing by 10 seconds (16:11:59–16:12:03 to 16:12:09–16:12:13 Europe/Kyiv). Saved Dashboard 1h history visually rendered six Unit 1 series since about 16:01. Unit 7 persisted history and full Overview acceptance still need explicit proof. The earlier history fetch error cleared after login. No history was deleted or synthetic hardware evidence used.

Remaining installed UI defects: Overview relies on legacy numeric enrollment and excludes section IDs; cadence rejects the agent's supported `waveshare_8ai` family. Source candidate reads active, read-eligible temperatures from the canonical registry for Overview, supports Waveshare cadence, and guards legacy PUT/POST against section enrollment replacement. It preserves auth, display preferences, offline runtime, section identity and the installed custom agent. 44 additional targeted tests passed across seven files. Initial source PR head d3570e94 passed all four triggered workflows; verify new exact-head CI before merge. Only the earlier environment repair was approved/deployed; this new source is not installed.

Commander execution remains unavailable. Preserve the installed section-profile agent: main does not contain that implementation. Next: finish source CI/review, prepare a matching frontend-only artifact with rollback and obtain separate approval for its activation. Further seven modules remain hardware-unverified until connected and commissioned.

## 2026-11-16 — #1575 Raspberry Live Dashboard activation pending

PR #1576 preserves the deployed Telemetry commissioning/catalog paths and reconciles the database revision on the Pi. The earlier staged `eb6302b` Telemetry image lacks this compatibility. Paired rollout needs required exact-head CI, matching ARM64 artifacts, a local recovery point and the owner-only activation path. This scoped update uses the existing central network. The broader Edge subnet issue remains separate.

## 2026-11-16 — container security #1447

Container remediation PR #1448 merged in 87e3d484f0e8f0ec002cd06c56c6c0dca2f967df after all 22 exact-head GitHub workflows passed. The 18 version-bound Telemetry HIGH exceptions expire after 2026-11-23. Live data PR #1574 is based on this merge and awaits its own exact-head gate. Raspberry Pi activation is a separate step.

## 2026-11-16 — #1573 connected sensors source acceptance pending

The local execution environment denies Chromium and PostgreSQL Unix sockets. Isolated backend and frontend tests run locally; PostgreSQL migration and authenticated browser evidence will come from exact-head GitHub CI. A production release needs the matching frontend and Telemetry Service, a recovery plan for migration 0038 and separate site approval.

## 2026-11-16 — #1564 source verified; protected HTTPS activation pending

The validator correction and byte-exact rollback passed isolated verification. The required GitHub checks apply to the published source. Verify the root-owned Nginx baseline and the active and staged frontend identities on the Pi before offering an operator command. Keep #1428 and #1409 as separate full-site blockers.

## 2026-11-16 — #1569 protected frontend acceptance pending

PR #1570 passed nine exact-head workflows and merged. The ARM64 build is staged and passed isolated Chromium on the Pi. Its source and build differ from the original #1560 handoff pins. Reconcile the active gateway and rollback frontend, then prepare a verified handoff tied to #1569. After separate site approval, live verification requires an administrator sign-in and an owner-approved account creation.

## 2026-11-16 — #1567 live private lab lifecycle acceptance pending

The lifecycle change needs the Raspberry Pi root console. Run the approved procedure in `docs/operations/private-lab-tunnel-recovery.md`, then verify the affected tailnet client across a separately approved interruption or reboot. The legacy private HTTPS `8443` frontend policy and its stable upstream require separate verification. #1399 and #1409 remain independent LAN/Docker recovery work.

## 2026-11-10 — #1562 Overview visual source isolated from protected site blocker

Overview redesign source work is independent and browser-visible in explicit demo mode; protected site installation still requires safe Nginx/frontend transition. Owner's latest #1560 \`promote\` returned \`Command runuser failed: exit=1\` and automatic Nginx validator also failed; subsequent read-only host checks show old original Nginx config/hash, both frontend services active, telemetry and device-agent HTTP200. A frontend visual task must not bypass root-command policy or add risky unrelated Nginx operations. Follow-up site handoff remains blocked pending a separate bounded root-cause fix; #1428 complete encrypted isolated restore and #1409 physical LAN/Docker overlap remain unresolved. Do not call the new Overview installed until real authenticated operator browser confirms it.

## 2026-11-10 — #1560 frontend deployment failed-closed, corrected, awaiting guarded promotion

First protected user-run `execute` failed before gateway cutover; `EXTERNAL_NGINX_ROLLBACK_VERIFIED`. New `3104` service was healthy but runtime identity source rejected unsupported `identity_source`. Non-secret manifest corrected; GET `3104/api/runtime-identity` now returns exact requested source and build. Old external frontend `3100` and Nginx remain active with original configuration. Root-protected handoff journal and new unit remain; rerunning `execute` is unsafe and intentionally rejected. Dedicated resume `promote` source-only candidate requires full exact-head GitHub CI and a separate authorized root operator action, with old service kept as fallback. Complete independent off-device DR (#1428) remains unproven and Docker/LAN overlap (#1409) remains unresolved; absolutely no full site/Docker migration approved.

## 2026-11-10 — #1560 main UI build READY but protected HTTPS activation unperformed

Both exact-source ARM64 frontend artifacts are on nexolab-edge-01, verified and isolated smoke-tested. A new guarded frontend-only blue/green procedure and old-port automatic fallback exists as source candidate; it is NOT installed. The connected remote executor specifically disallows privileged sudo/systemd/nginx mutations; do not bypass that access boundary. Human protected console required for a scoped action, and actual full off-device encrypted multi-store backup and isolated restore are NOT proven (#1428). Existing Docker/LAN CIDR overlap #1409 must not be touched as part of UI-only release. Operator must review site risk and original nginx SHA, run bounded action separately, verify live auth/roles and rollback. Old frontend, APIs, acquisition and protected gateway remain active. No green operator update signal.

## 2026-11-10 — #1558 Reports operator UI source acceptance pending

Targeted 9/9 component tests pass in isolated source. Required exact-head GitHub quality/build and authenticated reports browser acceptance at 375/768/1440/1920 remain pending; production installation is not part of this Work Package. Protected Raspberry site gate remains #1428 complete isolated restore/rollback and #1409 physical LAN/Docker CIDR overlap, with source-bound offline package and explicit operator approval required.

## 2026-11-10 — #1550 Sessions operator UI source review

Scoped source candidate passed 7/7 focused tests, ESLint and TypeScript. GitHub exact-head CI/build and authenticated 375/768/1440/1920 browser acceptance remain required before source merge. This is not a production site deployment. Existing hard blockers #1428 protected offline restore/rollback and #1409 physical LAN/Docker CIDR overlap remain. Source update must not be interpreted as a green operator update signal.

## 2026-11-10 — #1553 developer cache cleanup completed; protected storage cleanup still blocked

Safe NEXOLAB ignored build/dependency removal reclaimed +8424194048 bytes of actual filesystem capacity (available 42.55 GiB, 81% used); no running site release, backup, Docker volume or history was pruned. Active host frontend path `.../quick-1490` and active standalone 1520 release were excluded. Two historical, permission-protected `nexolab-compat-1019` artifacts remain. Current storage figures supersede the historical 97%-full preflight below.

Hard blocker remains #1428 independent full offline restore and rollback validation. Therefore do NOT prune the 11.93 GB nominally reclaimable Docker images, 2.58 GB nominally reclaimable Docker volumes, /var/backups, 13 GB version-management catalog, live frontend or audit records. #1551 retention remains source-only until recovery and controlled WAL/reclaim acceptance. Other protected site blockers (LAN CIDR overlap, offline package) unchanged.

## 2026-11-10 — HARD BLOCKER: protected Raspberry deployment capacity and overlapping LAN route

Actual read-only edge preflight: /dev/sda2 234G, 215G used, only 7.2G available (97%). Existing Docker images 21.44 GB (11.91 GB nominal reclaimable), build cache 16.99 GB (10.28 GB nominal reclaimable), 103 local volumes 27.79 GB (only 2.584 GB nominal reclaimable), workspaces 59 GB. **No cleanup/prune has been performed**: previous releases, rollback materials and persistent volumes must be inventoried before any deletion. Docker Edge 172.18.0.0/16 overlaps site LAN 172.18.48.0/21; default gateway 172.18.48.1 via eth0. Last systemd service state shows active containers but protected source still ffdefc4550d7. /opt/nexolab/current is absent. Required gates: establish a safe free-space budget and inventory retained backups/images, prove isolated recoverable backup/restore, resolve/guard CIDR conflict without moving active network, build and verify source-bound offline package/rollback, obtain explicit protected-site authorization. **No production update or green user update signal allowed.**

## 2026-11-10 — #1548 Refrigeration catalog source acceptance pending

Issue #1548 adds presentation-only refrigerated catalog card compression and clarifies persisted Embraco summaries. Verified 13/13 focused tests, Prettier, ESLint and TS noEmit on SHA-verified source/test/browser files; full GitHub exact-head CI/build and authenticated four-viewport browser acceptance not yet completed. No backend/Modbus/device/runtime change. Open access #1531 and onboarding #1519 may later require regression integration and .project state reconciliation.

## 2026-11-09 — #1546 Energy parameters UI source acceptance pending

Issue #1546 / feature branch feat/1546-energy-parameter-picker is display-only. Ten targeted Energy Vitest cases and Prettier/ESLint/TypeScript noEmit passed on exact three matched source/test/E2E blobs. Required GitHub exact-head CI, production build, authenticated Energy browser at 375/390/768/1440/1920 px, offline and permissions review, and source-merge are not yet verified. No meter integration, runtime modification or hardware proof. Draft integration #1519 and permission grants #1531 remain open; reconcile when merged. Do not deploy protected Pi without offline matching release, verified backup/rollback and explicit site boundary.

## 2026-11-09 — #1544 Equipment source accepted, runtime update separate

Equipment Connections PR #1545 passed exact-head CI #42600416268 and authenticated Equipment acceptance #42600416103 GREEN (6/6) before source merge 9caffc8f0a106f2b151ce12a15ee0e26a974bc53. No production installation, Modbus write or hardware acceptance followed.

## 2026-11-09 — #1536 source-only merge complete, site release separate

Live Data PR #1539 passed exact-head CI #42285423569 and Authenticated Dashboard Acceptance #42285423714 (42/42) and merged into main as b854590323e3213ad2ef32a8828de502324a4b98. Raspberry deployed release not updated; guarded package and rollback required.

## 2026-11-06 — #1537 source-merged; ongoing production release gates

#1537 / PR #1538 passed exact-head CI #42283567771 and selected authenticated browser acceptance #42283567775 (13/13) before source merge 767fa6f3b82790dba52219cc389103c6c5806797. Previously observed 41/42 intermittent test failure led to waiting for connected UI before publishing both live/retry MQTT samples; the test retains actual delivery assertions and exactly-one retry. No Raspberry protected runtime update, hardware acceptance or source-bound installer follows automatically.

## 2026-11-06 — #1534 Overview source CI accepted, deployment separate

#1534 / PR #1535 completed candidate 693d983cd280fbb453b588303d4048b67bc879fb CI #42238642725 and Authenticated Dashboard Acceptance #42238642310 GREEN (42/42). Newly adapted device-first E2E checks seven responsive widths and retains no acquisition writes. Await exact-head CI after final documentation-only state commits before merge. Permission PR #1531 has an overlapping E2E file at separate scenario lines and shared .project state; review integration on merge order. The protected Raspberry runtime has NOT been deployed. Exact matching offline package, backups/rollback, and explicit production release authorization remain required. No Modbus/hardware writes or protected data mutation.

## 2026-11-06 — #1532 Overview release remains gated (source checks GREEN)

PR #1533 source candidate dd660a49... passed exact-head CI #42233327149 and 42/42 authenticated browser cases #42233327115 (Overview responsive at 360/1440/1920; shared header at 320/375/768/1280; no acquisition writes). Captured browser evidence artifact 13510498719. No independent manual visual pixel review was recorded, but required automated browser/API and build checks have succeeded. The open stacked permission PRs #1529/#1531 share four .project state files but not the three modified dashboard UI components; reconcile state changes if their merge order changes. Runtime/offline installation and backup/rollback, exact accepted package, protected Pi release, and explicit production/site authorization remain separate blockers. No hardware or Modbus write.

## 2026-11-06 — per-page access is not yet independently enforced (#1526)

Existing dashboard.read and telemetry.read cover multiple pages, while cameras and planned lockers have no independently grantable page permission. #1525 filters navigation by current grants but does not create page-level authorization or secure the camera direct URL. Do not claim independent per-page or direct-URL enforcement until #1526 is implemented and verified. No production deployment of #1525 yet.

## 2026-11-05 — obsolete adapters and onboarding acceptance

Owner does not need the two absent CP2104 adapters. Their 12 active instrument records and 53 active targets still require a device-by-device disposition; do not silently disable, rebind or delete them. Protect the two live XJP60D section devices on FTDI A10Q34QC and retain history. #1513 tracks reversible preparation; site cutover is separately gated. #1508 browser acceptance failed on an outdated onboarding step; #1514 / PR #1515 is under exact-head browser verification. New SDM/Waveshare source remains draft and not hardware-accepted. PR #1512 fixed the unrelated backup fixture and merged; no runtime mutation.

## 2026-11-03 — #1474 optional assets cannot be mistaken for active site monitoring

The current NEXOLAB Pi runtime still uses accepted ffdefc... source. The existing offline release builder omitted new LAN monitoring files despite earlier source-only merges. The #1474 opt-in hashed source asset payload corrects packaging but does not create /opt/nexolab/current, install a safe source path, enable an alert timer, or verify actual alert delivery. Protected offline package source mapping and rollback must be independently reviewed with owner consent before live activation; original local Dashboard/API remain accessible. Site Docker Edge 172.18.0.0/16 overlaps LAN 172.18.48.0/21 (#1409), so post-reboot automatic repair #1399 is prohibited pending site CIDR allocation/physical acceptance. Unverified hardware/RS485 cannot be presented as healthy.

## 2026-11-03 — #1472 monitor source not in accepted installed package

Actual NEXOLAB Pi exporter host directory /home/nexolab/nexolab-platform/runtime/observability is private 0700 owner nexolab; its original DR metric file exists (0600). Docker exporter bind is read-only, and current container uses single disaster-recovery.prom, not directory mode. The prior #1468 timer output path incorrectly targeted /var/lib/... on the host. Corrected source-only #1472 unit and added fail-closed installed-source/host-mount/permissions gate; site accepted source ffdefc... differs from requested source 4f0923..., so no site install is authorized. Existing timer and optional alert rules not loaded. A future protected offline package, installation/rollback evidence and separate owner approval are required before enabling scheduled local alerting. #1409 Edge Docker / physical LAN overlap still blocks #1399 protected automatic network recovery. Hardware unverified.

## 2026-11-03 — #1468 automatic local alerts not yet active; avoid false confidence

New LAN availability gauges, safe read-only textfile directory-mode source and opt-in Prometheus alerts are software-verified only. No systemd unit, timer, site metrics directory, exporter directory setting or optional alert rule activation has been installed in the protected Pi release. A source-only GREEN build or a test-metric file outside production does not mean a recurring monitor exists. Live activation requires exact protected package source/mount/owner/permissions, verified missing/failed/recovered alert deliveries, and separate operator approval. Physical Edge Docker 172.18.0.0/16 still overlaps eth0 LAN 172.18.48.0/21; #1409/ #1399 actual IPAM cutover and boot auto-recovery blocked, CP2104 hardware evidence #1429 incomplete.

## 2026-11-03 — #1469 protected Edge subnet migration still lacks human site allocation and rollback

Real Pi read-only root-level inspection validates existing protected bundle identities, running Edge MQTT+Device Agent image/labels/network identity and named persistent SQLite/MQTT volume mounts. Host Edge Docker 172.18.0.0/16 overlaps actual physical LAN 172.18.48.0/21. Provisional 172.26.0.0/24 is locally disjoint but **not reserved** against upstream/LAN/VPN networks. Full data recoverability, independent rollback, physical USB identities/read-only acquisition and actual reboot acceptance are not proven. Therefore live IPAM migration is a hard blocker; no cutover/daemon restart/network removal. Until #1409 resolved and approved, source-only #1399 auto-healing must remain disabled. This follows owner priority of keeping the existing LAN monitoring running rather than undertaking unrelated backup work.

## 2026-11-03 — #1466 access smoke must not be mistaken for full hardware/site acceptance

The source-only local login probe detects a closed Dashboard port, unusable login HTML, unready API dependencies, unexpected session authorization result or incorrect CORS. A positive run proves only **unauthenticated** path reachability from the probing Raspberry; it is not an owner login, independent LAN client, fresh telemetry/hardware acceptance or automatic recovery. No timer, alert rule, or site package installation was executed. Original site still has Edge Docker CIDR overlap #1409, real hardware faults #1429, no reboot acceptance #1399; #1464 source-only Compose overlay was merged GREEN but the live Docker Edge network was not migrated.

## 2026-11-03 — #1462 source-only merge does not remove site boot blocker

PR #1463 source recovery code is merged GREEN; it is not installed as a Raspberry systemd auto-repair agent. The real site still has physical LAN versus Edge Docker bridge overlap and cannot execute the fail-closed network recovery. Parent #1399 and #1409 physical site acceptance remain blocked.

## 2026-11-03 — #1464 source-only edge subnet override not production IPAM approval

The new source-only Edge IPAM overlay requires an explicit subnet, not a guessed/default 10.x or 172.x range. An operator-nominated 172.26.0.0/24 is only locally disjoint in existing Pi route inventory and remains candidate_unapproved; no site reservation evidence exists. #1409 live network cutover must protect bound Device Agent, MQTT queue, Edge SQLite and real RS485 buses with actual rollback and separate owner approval. Inherited eth0/Edge Docker CIDR collision still blocks #1462 guarded automatic network recovery. Live Docker daemon changes, APT holds, service reloads and hardware writes not authorized by this source-only WP.

## 2026-11-03 — #1462 cannot auto-recover while LAN and Docker routes overlap

Manual November 3 reconnect restored original LAN monitoring after Docker attachment loss; it did not fix Docker sandbox behavior across reboot. The follow-on source-only #1462 reconnect tool is blocked on read-only live site by physical LAN 172.18.48.0/21 versus edge Docker 172.18.0.0/16 (#1409). Device Agent remains unhealthy and must never be auto-fixed via hardware write or silently marked healthy. Root service activation, network/IPAM migration, independent data rollback and real reboot acceptance are not performed/verified. Do not install or run --execute on the conflicted production site. Parent #1399 remains open.

## 2026-11-02 — main governance corrected, deployment still blocked

The stale main selection of merged Issue #1453 is cleared in state-only #1458. This governance repair does not prove completed telemetry persistence, publisher identity, backup, restore, online dashboard or physical device acceptance. Source-only Edge #1451, Central #1445 and broker security #1449 remain distinct Draft scopes; container security #1447 requires platform-security owner review, and site #1428/#1399 requires safe protected acceptance. Do not deploy merely because URL CI is GREEN.

## 2026-11-01 — #1453 isolated hostname fix still requires remote CI

Invalid IDNA A-labels were accepted by the main-derived offline bundle source; source-only #1453 adds `domainToUnicode` fail-closed and 383/383 local CI contract checks (one skipped). Initial PR #1454 exact-head CI reproduced runner-specific Unicode/ICU behavior and failed three negative A-label cases; additional decoded-category/unchanged-label fail-closed guard is staged. Re-run exact-head GitHub workflows and Offline Bundle before merge. The unrelated #1447 inherited 2026-10-20 expired vulnerability exceptions still fail Container Supply Chain pending risk-owner decision/independent PR. Never bypass acceptance or use a healthy host-URL test as site DR/hardware approval.

## 2026-10-30 — #1410 durable ACK contract cannot guarantee telemetry retention

#1410/PR #1411 implements source-only schema and fail-closed validator; installed central MQTT broker publisher authorization, per-node ACL, sender authenticity, trusted persistent replay ledger, central PostgreSQL commit receipt publication, Edge atomic SQLite retention/prune, and actual offline loss/restart tests are NOT IMPLEMENTED or verified. Existing Edge may still delete queue rows after broker PUBACK. Full #1397 resilience and any no-loss claim remain blocked on separate central/edge WPs and real acceptance. Do not change broker credentials, subscriptions, persistence, Docker, site IPAM or Modbus writes during contract-only work.

## 2026-10-30 — #1443 host PackageKit guard remains source-only

Original #1421 code in main checked APT holds but did not validate dpkg installed-state abbreviation; a held removed/unconfigured package could produce misleading guarded status. #1443 fixes source and mocked tests only. Live Raspberry exact packages/holds, immutable approved versions, owner-authorized change window, backup and rollback are unverified. Do not apply package holds, disable PackageKit, modify Docker/containerd, restart containers or migrate IPAM without separate owner approval and actual protected DR evidence.

## 2026-10-30 — #1441 read-only backup health reveals operational DR gaps

#1439 source-only handoff contract merged GREEN; it has not delivered an actual independent backup. #1441 read-only monitor is a source-only observer, not scheduling or data protection. Last site evidence has only a partial real PostgreSQL archive, no independently verified 8-store encrypted off-device copy, no actual isolated restore and no application backup timer. Raspberry local main is behind remote by 23 commits (read-only Commander evidence), do not update/cut over until safe separate approval. Legacy MinIO and active VersityGW volumes must remain untouched, no Modbus/hardware writes.

## 2026-10-30 — #1439 operational capture approval remains structurally and physically unverified

#1437 fixture-only DR merged. #1439 is a source-only structural plan gate, NOT a production backup tool. Actual root/backup device separation, independent encrypted backup medium and key custody, real per-store consistency, MQTT/SQLite high-water continuity, and full isolated restore have not been evidenced on Raspberry. A structurally valid operator receipt cannot certify its own authenticity. No protected #1399 site Docker/IPAM recovery or Modbus/hardware writes permitted. Preserve active VersityGW and old MinIO volumes.

## 2026-10-30 — #1437 fixture-only DR cannot authorize production recovery

#1435 source-only read-only preflight merged GREEN. #1437 exercises only synthetic data in isolated temporary directories. Actual Raspberry asset identity, full PostgreSQL/VersityGW/MQTT/edge SQLite/auth consistent capture, independent encrypted off-device copy and successful isolated site restore remain UNVERIFIED. No verified separate protected backup destination/key custody has been provided. Retain old MinIO and new VersityGW volumes; do not touch Docker/IPAM or hardware to resolve #1399. Synthetic receipt must never be classified as real hardware or production acceptance.

## 2026-10-30 — #1435 read-only site mapping awaits protected destination and live evidence

#1433 v2 structural contract merged. #1435 source-only script cannot prove physical independence of a backup destination, S3/MQTT/edge SQLite consistency, local-auth secret custody or actual restores. Live Docker service and protected volume observations are still unverified. No approved independent root-owned backup medium was identified; last reported SSD headroom 28G. Do not run unchecked scripts on protected site or consider preflight output site cutover approval. #1399 stays blocked, no Modbus/hardware writes.

## 2026-10-30 — #1433 site DR v2 validation is not operational backup

#1431 source-only inventory merged; #1433 is a feature-branch validator and deterministic fixtures only. No independent actual VersityGW, MQTT, SQLite/outbox, auth-key encrypted off-device backup or isolated restoration exists in site evidence. SSD last reported 28G available, not proof of separate media. V2 attestation can never itself authorize #1399 site cutover. NEXUS direct remote command execution still unverified; Raspberry remains unchanged.

## 2026-10-30 — #1431 offline DR inventory blockers after #1430 merge

PR #1430 source-only helper merged (`eb3b42135f188e9a916313c9d335b32f49f020d9`), but #1428 full DR remains open. Actual installed VersityGW `nexolab-central-object-storage-versitygw-data` vs five-asset DR v1 legacy object-storage volume, missing edge SQLite/outbox, unclassified edge MQTT and central ingestion persistence require verified source inventory, consistency gate and independent encrypted off-device restore. Root SSD had 28G free after partial PostgreSQL archive. No dedicated backup medium or verified key custody available in evidence. This blocks #1399 protected Dashboard/Telemetry API Docker network repair and any site activation; docs-only #1431 proceeds without runtime mutation.

## 2026-10-30 — #1399 urgent Dashboard login and #1428 incomplete backup

Critical user outcome is LAN Dashboard login at `172.18.48.66:3000` with real Telemetry API/retained PostgreSQL. Dashboard, API and VersityGW have no Docker network endpoints or published host ports; current PostgreSQL remains available and 19 GB. Root SSD now has 28G available (88% used). Owner terminal reports a new partial PostgreSQL incident archive from the reviewed SHA256-matched #1428 helper: 1,181,154,608 bytes at `/var/backups/nexolab/pg-incident-20261030T090951Z.dump`, SHA256 `3726b69b6a10b3cebe56b1982459126c68e25daa86958cd410fdd3d894722f06`, TOC PASS. This is NOT a verified complete S3/MQTT/edge SQLite/local-auth encrypted backup, off-device custody or isolated restore. Helper PR #1430 stays Draft.

NEXUS direct execution fails `EXECUTION_HANDLER_FAILED` (nonretryable) and provider task reports `quota_fallback_exhausted`; RDC monthly limit remains exhausted. Therefore the assistant cannot run privileged commands on Raspberry or assert recovery. Physical RS-485 interfaces are intentionally disconnected and are not a blocker to login. Site Docker recreation, network/IPAM change and service activation are prohibited without fresh consistent backup, independent restore/rollback and exact scoped owner review. Do not run blind `docker network connect`, restart/Compose down, disk pruning, or fallback demo frontend.

## 2026-10-29 — #1409 verified overlap and unresolved site recovery gates

Actual Pi routing: physical LAN `172.18.48.0/21` overlaps Docker edge `172.18.0.0/16`. Other bridges consume `172.17.0.0/16` and `172.19.0.0/16` through `172.25.0.0/16`. Tailscale has observed per-peer host routes. Candidate `172.26.0.0/24` is locally disjoint but not reserved across upstream LAN, VLAN or VPN.

A protected migration remains blocked on the exact installed Compose/IPAM authority, current PostgreSQL, edge SQLite, MQTT and object-storage backup with independently verified restore, rollback to the previous topology, site network reservations, physical recovery access and a separately reviewed Product Owner approval for the exact change. NEXUS Commander supports bounded file reads but command execution is failing; Remote Desktop Commander monthly quota is exhausted. CI for source-only PR #1425 must pass before merge. No host or Docker runtime mutation has occurred.

## 2026-10-29 — #1409 source-only IPAM inventory; production cutover explicitly blocked

Actual physical `172.18.48.0/21` overlaps edge Docker bridge `172.18.0.0/16`; Dashboard/Telemetry/VersityGW Docker networking absent, MQTT central attachment absent after reboot. All six accepted OCI runtime digests MATCH the immutable ffdefc bundle; no image reinstall needed. Real all-table routing inventory (including site VPN and upstream reservation policy) not yet obtained; `10.x` subnet is not automatically safe. Native /var/backups/nexolab listing showed only Oct13–14 large dumps in the displayed subset, not a fresh verified successful isolated restore. Root-only protected backup, current volume ID proof, exact installation Compose/IPAM hash and rollback to original networks require verification. Remote Desktop Commander quota prevents direct terminal calls and NEXUS execution handler failed; do not bypass access restrictions. Source-only script for #1409 can audit routes and explicitly selected candidates but **never authorizes** a live Docker network change. A separately approved exact owner-local protected procedure is mandatory before any host/Docker mutation, reboot, site cutover or Modbus/hardware action. No risk to site data was taken in this WP.

## 2026-10-29 — #1423 digest-contract correction; live runtime recovery remains hard-blocked

The protected ffdefc manifest marker/source/package root match but a scratch `image_id`-only comparison cannot prove six image mismatches; test proper `identity.runtime_digests` membership from the immutable archive. Existing #1399 observer's image identity check is source-only and needs #1423 corrective tests/CI before depending on it in any recovery procedure. Docker Dashboard, Telemetry API and VersityGW remain detached after reboot; physical LAN `172.18.48.0/21` overlaps edge Docker `172.18.0.0/16`. Host backup listing displayed Oct13–14 dump metadata but no current fresh restore drill or owner-approved rollback; presence of named volumes does not prove preserved data. **Do not execute** arbitrary Docker restarts, network connect, Compose down, image repull, package downgrade or site cutover without exact restored backups and separately approved protected plan. #1421 source guard merged but host policy not enabled.

## 2026-10-29 — P0 reboot and Docker network restoration blocked; PackageKit host policy activation separate

Physical Raspberry Pi evidence: Dashboard LAN HTTP000, Dashboard/Telemetry/VersityGW Docker networks detached, MQTT/API network split, edge Agent unhealthy and Docker/physical LAN CIDR collision. Old sandbox faults at 16:39 preceded PackageKit-triggered Docker/containerd upgrade at 16:43; shim incompatibility was additionally observed during upgrade. Source-only #1421/PR #1422 audits APT holds without changing the host; full prevention requires separate reviewed owner-approved site policy. **No currently validated, accepted immutable-package network recovery procedure / backup and rollback gate has been verified for this latest boot.** Live recovery and CIDR migration (#1399/#1409), object-storage (#1400) require protected scope, exact identity/volume continuity and distinct Product Owner approval. Detached containers may be internally healthy; do not report live telemetry based on process health alone. No downgrade, Docker restart, arbitrary network reattach, broad Compose down, old systemd frontend enablement or Modbus write authorized.

## 2026-10-16 — #1399 protected automatic boot repair not yet authorized

Source candidate observer is read-only; no systemd supervisor is installed
or enabled. The current site still fails preflight because physical LAN
`172.18.48.0/21` intersects `nexolab-edge_default:172.18.0.0/16`.
Actual network/IPAM migration, privileged owner-approved self-recovery,
immutable Compose hash proof, rate-limited retries, preserved volumes and
rollback evidence must be independently verified before installing any
boot-time actuator. Historical Docker stale-sandbox failure root cause is
not conclusively established. Detached VersityGW network (#1400) and
persistent application-level ACK/replay (#1397) remain open.
No further site cutover or controller write authorized.

## 2026-10-16 — #1400 object-storage private network recovery still blocked

Actual packaged VersityGW `minio` is running with preserved named volume,
but **no Docker private network/host published port** after reboot. Native
read-only check detects missing `nexolab-central`; Telemetry API fails DNS
resolution for `minio:9000` while core API and PostgreSQL are healthy.
Source-only offline health gate is software-tested, production unchanged.
Object-storage container recovery, existing-asset authorization and volume
retention verification require a **separate owner-approved protected
activation**, exact immutable version/rollback proof and live asset evidence.
Do not treat current owner approval for only mqtt/API/dashboard as permission
to recreate object-storage. #1399 reboot recurrence and #1397 replay remain open.

## 2026-10-16 — #1406: conflicting Docker bridge and physical LAN

Real eth0 physical LAN `172.18.48.0/21` lies inside
`nexolab-edge_default=172.18.0.0/16`. Docker Device Agent container
has connected route for the overlapping prefix. Source-only read-only
release-acceptance guard now detects it in a feature branch; production
still contains this conflict. Network range migration is a separate
owner-approved protected maintenance/cutover decision. Do not change
Docker IPAM/volumes, reattach networks or restart the edge on a guess.
#1399 post-boot auto-recovery, #1397 durable data acknowledgements and
#1400 object-storage recovery also remain open. Unit 102/104/106/108
temperature communications recovered after the operator powered devices
and cooldown expired; #1405 hardware evidence recorded.

## 2026-10-15 — Recovery resolved; live Energy export acceptance still pending (#1381 / #1384 / #1390)

**Supersedes the older P0 recovery blocker below:** owner-run forward reconciliation to installed ffdefc finished `succeeded`; privileged read-only `FINAL_AUTHORITY_CHECK=PASS` 8/8 confirms `health=ready`, `runtime_state_known=true`, retained original failed operation, previous 29cff package and PostgreSQL dump. Independent container, schema, LAN/HTTPS, real three-bus RS-485 read-only telemetry and Chromium authentication-gate checks PASS. Owner confirms the authenticated Energy Monitoring page opens. **Do not describe runtime authority as unknown.**

Remaining acceptance (not recovery failure): live CSV **and** XLSX exports on deployed ffdefc and any source-row verification. No owner confirmation for these two new-version downloads yet. Keep #1381/#1384 OPEN pending required acceptance; their historical recovery failure is resolved. Unrelated #1313/#1323 require independent reconciliation rather than automatic closure. No production deployment/update/rollback authorization inferred from this read-only state PR. No Modbus/hardware writes.

## 2026-10-15 P0 protected recovery block — #1381 / #1384 / #1388

The installed package authority is **unknown**, not the prior documented ready 29cff state. Six observed runtime images match ffdefc, but the original protected Version Manager authority remains `verification_failed / runtime_state_known=false`. The owner read-only recovery preflight reached image validation then failed because VersityGW has no Docker HEALTHCHECK while the helper required one. #1388 implements a fail-closed local GET `/health` (HTTP 200) and running check for only that compatibility service; five other Docker healthchecks remain mandatory. Local 13/13 tests PASS, exact-head CI/PR review pending. No production mutation.

Remaining hard gate: after reviewed GREEN merge, operator must rerun an exact-SHA256 pinned **read-only** root preflight; inspect backup, real three-bus RS-485 and HTTPS/volume evidence. Any subsequent production reconciliation with `--execute`, Update or Rollback needs **separate** explicit Product Owner approval. No automatic release or `🟢 Оновлюйся`.

## 2026-10-14 verified release outcome and next guarded work — #1376 / #1377

The prior Energy release blocker below describes the **pre-cutover** position. It is superseded **for the specific C296→29cff protected Energy release** by owner-driven Version Manager operation `af45b2f1-043e-47e6-8375-7a7982b06879`, status `succeeded/verified_ready`, PostgreSQL backup receipt, accepted hardware/read-only Modbus evidence, retained C296 rollback package and Product Owner acceptance of live CSV/XLSX downloads. The deployed source is `29cff166e5abfe4d5ef8f871a2a49a3114be40fa`. No product data or Docker volumes were deleted.

A **new outstanding release gate** remains for the code fix merged under #1377/PR #1378 (`85931190702b747a458bf293d72e68d7fb067ecf`): the LAN Dashboard identity file is malformed in the still-deployed 29cff image; the fixed image is NOT deployed. Build a new immutable matching ARM64 bundle, preserve the accepted site object-storage image, verify LAN+Google HTTPS and offline behavior, validate exact protected current authority and backup/rollback, and request explicit owner permission for any further site cutover. There is no automatic update signal. Issues #1313 and #1323 remain open, their independent unresolved scope must be assessed before any subsequent protected update.

## Protected update remains blocked after Energy software acceptance (2026-10-14)

Energy #1362, #1363 and #1364 are **completed for software/isolated acceptance**
with merged PRs #1367/#1368/#1371 and exact-head 5/5 CI GREEN. This removes
their software dependency only. **It does not** clear the blocked #1313/#1323
matching ARM64 package authority, operator/root approval, protected backup
and rollback evidence, native LAN+HTTPS production cutover or real hardware
acceptance. C296 remains the protected deployed runtime. No main checkout
sync, device writes or service restarts on the site were performed.

## Energy1364 — last merge gate

Fixed source data seeding for accurate telemetry_latest IDs; 880/879
projection and451/451 bounded fresh ARM64 smoke PASS. Prior 5 exact-head
CI workflows including hosted Energy 390/768/1440/1920 browser paths PASS;
new exact-head CI must still be GREEN before merge. Independent formal
review not present as of last check. This is isolated software evidence only:
matching ARM64 release, protected backup/rollback, and site deployment remain
blocked by #1313/#1323 and separate owner gate.

## Energy1364 — CI classifier registration prepared, external checks still pending

Previous exact-head Core failed due absent three externally required workflows
after an unrecognized isolated benchmark path. Narrow classifier registration
and regression tests pass locally, preserving unknown-file fail-closed and
requiring the external triplet when classifier is modified. Publish PR1371,
verify exact-head workflows/review, and keep production activation blocked.

## Energy1364 — HTTP/resource/software PASS; merge and release gates OPEN

Native Pi5 isolated PostgreSQL/HTTP export, 7-day large original history,
independent RAW CSV/XLSX and aggregate reconciliation, fixed p95/lag limits,
collector read-only continuity and isolated offline network are documented.
PR1371 still requires external exact-head workflow matrix and fresh review;
final browser/mobile behavior acceptance remains open. This does not create
a matching ARM64 immutable update bundle or satisfy #1313/#1323 guarded
installation/backup/rollback. No production cutover authorized.

## Energy1364 — native synthetic resource slice PASS; acceptance incomplete

Native Pi5/ARM64 7d/147840-record export under bounded CPU/memory and
concurrent synthetic ingestion PASSED; source and independent RAW CSV/XLSX data
reconciliation captured in docs/audits/energy-history-export-acceptance-1364.md.
Still required: predeclared measured native persistence/API p95 and maximum lag,
before/during/after collector counter proof, independent aggregate/counter
reconciliation and full exact candidate browser/offline acceptance. A source
merge or synthetic result does not authorize C296→new release activation.
Release packaging, backup/rollback and guarded update remain gated under
#1313/#1323. No production writes or Modbus/hardware writes.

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

## Energy1363 — remaining verification gates

Required PostgreSQL/backend and persisted PostgreSQL/MQTT browser acceptance
will run through exact-head CI. Local broad pytest saw3 schema assertions fail
against unprepared in-memory SQLite;792 other checks passed. Targeted export22
and real local API/browser synthetic flow passed. Actual Pi resources are still
unverified under1364. Matching package/update gates1313/1323 remain independent.

## Energy continuation — graph dependency resolved; export verification pending

1362 source/CI/review is accepted and merged through1367. Primary isolated
1363 source and supported Node24/npm11/backend verification dependencies are
available. The historical NEXUS runner limitation does not block this path.
Local Docker/PostgreSQL are absent: genuine persisted database/browser evidence
will require the routed PostgreSQL/acceptance workflow or an isolated test host.
Actual Raspberry Pi export resources remain unverified under1364. C296 stays
deployed; package1313/1323 and guarded update gates are retained.

## Energy1362 — implementation path recovered; CI acceptance pending

Primary current Git, writable isolated source, Node24/npm11 and local dependencies
are available. The original NEXUS runner limitation is retained below as historical
and runner-specific evidence; it no longer blocks this primary graph candidate.
Commander's read-only probe changed no user files or runtime.

1362 is in review with local checks and isolated fixture UI proof. Required exact-
head Core/Authenticated Dashboard CI and source review remain pending. Docker is
absent locally; mocked API/WebSocket UI checks do not substitute for the routed
persisted PostgreSQL/MQTT acceptance.1363/1364 remain dependency queued.

No production/hardware acceptance or package readiness follows from these checks.
Current C296, automatic activationOFF and package1313/1323 gates are retained.

## Energy1362 — mandatory implementation environment unavailable

Read-only NEXUS preflight pi~5b661e02-03e3-4e2a-807a-8a18f20ed486
completed2026-10-13T18:04:09.828Z before implementation:
clean detached bfa0c635 checkout; required connector-observed source absent;
worktree and Git metadata not writable; github.com DNS probe failed;
Node20.19.2/npm9.2.0 unsupported; node_modules missing.
Backend requirements already include openpyxl3.1.5, but the runner Python
interpreter does not provide it. Do not add another XLSX dependency to compensate
for missing environment provisioning.

1362 is blocked;1363/1364 are queued behind explicit feature dependencies.
Restore authorized current-main availability in a writable isolated worktree,
supported Node22.22.1+/24 and npm10+, and actual local verification dependencies;
then recheck current state and explicitly unblock1362. No implementation tests
or production/hardware acceptance ran. Orchestration completed is not PASS.
GitHub Issues and state-only planning remain available through the connector.

This new engineering blocker does not replace package1313/1323 readiness gates.
Current C296 and automatic activationOFF remain unchanged; consumed owner/native
commands must not be replayed. Green update instruction remains withheld.

## Operator update signal — current readiness blocker

The reporting rule1360 is recorded. Current latest-main activation remains
blocked by the missing matching validated local package. Do not append the green
update instruction until package, CI/review, data protection, rollback and guarded
installation gates are ready. Completing a source/state task alone does not make
an update ready. Automatic activation remains OFF; current C296 is retained.

## #1353 — native acceptance publication blocker removed

The product owner authorized the GitHub report on2026-10-13. Actual native LAN
C296→DF update and protected HTTPS DF→C296 rollback are accepted. Independent
12:31:33Z evidence records6 retained volume identities,3 matching C296 application
images, ready API/DB/MQTT and3/3 healthy advancing real Modbus workers. Ordinary
Commander did not read Root-owned backup bytes; durable worker/UI backup references
are the recorded backup evidence. Publication changes only canonical state.

The shared-lock/manual-check blocker1354 is resolved, with16/16 real UID tests
and actual Chromium manual-check success. Current C296 and automatic activation
OFF are retained. Original failed reports and consumed commands remain preserved;
no native operation, installation or Root action is repeated.

Broader latest-main activation1313/1323 still needs a matching validated local
package; it is not accepted by this native pair.1356 remains Backlog. No independent
Ready Work Package exists. No credentials, sessions, dump bytes or raw logs are
included in the public operational report.

## #1354 — lock and manual-check blocker resolved

The guarded owner-local repair and all16 real UID10001 tests passed without skips;
the shared inode and canonical runtime/history/policy evidence were preserved.
Actual Chromium administrator manual check completed without HTTP500. It found a
GREEN remote revision; missing matching validated local package correctly blocks
activation. Automatic activation remains OFF and current C296 remains retained.
The repair owner action is consumed and must not be replayed.

The product owner authorized native report1353 publication; the acceptance
record above contains operational metadata without secrets or session data. Backlog1356
is not Ready. No independent Ready Work Package exists. Historical blockers below
remain evidence, not instructions to repeat already completed operations.

## #1351 — actual native migration lineage gate blocked

#1349 host correction is installed and its real filesystem namespace proof passed
on2026-10-13. Native LAN request48ecfe60-1b73-43da-a368-052e9029ee64 selected
the correct repaired DF package, passed capacity, then failed at retained migration
Git lineage before backup/runtime installation. Normal-user ancestry passes and
retained migration proof digest is unchanged; Root service ownership context is
the focused diagnosis. Local Git reproduction and scoped-directory regressions
pass, including canonical child Git policy for a symlinked host configuration. Real matching Root-context ownership/current/target proof and reviewed
manager/worker-unit installation are still required before another native UI request.
Do not change the proof, declare a true non-ancestor without Git diagnostics,
set wildcard/global Git trust, weaken the sandbox or replay owner handoff.

Cloud Chromium access returns502; the user's LAN Chromium reaches the page and
already submitted the failed native attempt. Continue with that operator surface
when the host correction is proven. Successful native update/rollback is unverified.

Historical package/handoff records below are superseded for current packaged
authority by the successful2026-10-12 canonical transition; preserve their evidence.

<!-- OFFLINE_PACKAGE_STORAGE_1343_BEGIN -->

## #1343 — package repair approved; native acceptance pending

Current and target packages contain newly rebuilt storage images, incompatible
with unchanged migration authority. Docker config and OCI index/manifest IDs were
conflated, and installer eval suppressed verifier failures. Approved correction
reuses app bytes and exact retained image in two new artifacts. Original two build
dispatches remain consumed. Final 20cd3f1d software checks, all six exact-head
CI workflows and code review passed; both final artifact graphs verify. Full native
current/target preflights passed at 22:05:33Z/22:16:23Z. One report-bound guarded
owner v1/v2 audit defects are corrected. The consumed v3 action installed host
tooling and staged both repaired packages but actual installer activation returned
exit 7. C296 source runtime was restored ready/known and independent live hardware
checks pass; last_operation_id records source-to-packaged-20261012T113709Z-47df379f6e8d.
Do not replay v3 or reuse pre-handoff guards. The smoke script's loopback Dashboard
default conflicts with the installer's manifest-derived LAN bind when the env key
is absent. Root-only error destination/recovery evidence must be captured by the
staged read-only read-handoff-exit7-1343.py before a repair/continuation is offered.
Actual package authority and native UI update/rollback remain unverified; worker
filesystem sandbox is a separate open boundary. All reports/backups are retained.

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

# NEXOLAB Blockers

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

Updated: 2026-10-09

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

## Issue #1313 — local privilege and complete ARM64 package acceptance

Source PRs #1312 and #1314 are merged after required GREEN CI. The owner authorized continuation. Host activation still requires local sudo because `sudo -n -v` reports a password is required; do not bypass this restriction or request the password in chat. LAN/HTTPS identities remain mixed and the historical version record has no validated package authority.

Actual ARM64 artifact run `37892179879` failed on missing `/app/public`. Focused #1315 fixes that runtime directory and adds optional protected artifact preparation to the standard offline package workflow. Merge only after exact-head CI/review, then prepare paired frontend artifacts and sequential current/target protected bundles, verify/stage them and provide a concrete reviewed privileged activation command. Source CI is not actual-host update/rollback or Google-account/session-expiry acceptance. Existing site environment, credentials, volumes and data must be preserved.

## Issues #1306 / #1309 — CI optimization complete; no remaining merge/cache blocker

PR #1280 merged GREEN to `main` at `ee9738ab39ca369b8d49aec9971fdf25a2ed0b79` (Issue #1306 closed); all four P2/P1 review threads are resolved. Exact-head Core, Offline Bundle, Telemetry and Telegram workflows, including Merge Gate and offline/rollback proof, passed. Trusted main cache seed run `37765454910` saved v3 cache (730,097,276 bytes); cross-branch restore run `37769230362` proved `Cache hit` and offline/rollback success. No CI cache blocker remains. This is **not** proof of universal cache speedups or live Raspberry hardware acceptance. Main CI-only source `ee9738ab39ca369b8d49aec9971fdf25a2ed0b79` is not the installed site baseline; the Raspberry remains at `d00a83bfc83fb120777c721b5e46fa50ae455c7d`. Historical notes below are not current blockers.

## Issue #1307 — deployment blocker cleared; residual scope boundaries

RDC privilege execution was performed by Product Owner in the Raspberry terminal; reviewed deployment completed with `DEPLOYMENT PASSED` on `d00a83bfc83fb120777c721b5e46fa50ae455c7d` and post-activation HTTP readiness 200. Existing PostgreSQL and SQLite rollback snapshots preserved at `runtime/deployments/20261008T092219Z`. A temporary degraded acquisition endpoint recovered automatically; three RS-485 bus workers are healthy and sampling. **No current #1307 source/site deployment blocker.** Real-device protocol-level acceptance, sustained disconnected runtime and UX audit #1300 remain separate unverified gates. Logs include `du` permission warnings for a few historical Telegram evidence folders even though capacity preflight passed; review separately without deleting protected evidence. Compose reports legacy Telegram container as orphan; do not remove without separate ownership review.

**Current installed source:** `d00a83bfc83fb120777c721b5e46fa50ae455c7d` from #1307. All older blockers below are dated historical records and do not override current production authority, even where their original present-tense wording is retained. Do not act on superseded instructions for previous deployments.

## Issue #1304 — actual-host acceptance remains separate

PR #1305 covers isolated seeded browser fixtures. This is not a source-merge blocker once final exact-head CI/review are GREEN. Real-host operator evidence using the previously consumed #1300 credential is prohibited; fresh authorization would be required for any later production-authenticated test. The site had `75d9c75f8d1901d6b639ec711bf3784e22ed0642` during #1304 source-only acceptance; #1307 later deployed `d00a83bfc83fb120777c721b5e46fa50ae455c7d`. No deployment or hardware write is part of #1304.

## Issue #1302 — source localization verification GREEN; site activation separate

The focused Sessions/Reports localization PR #1303 has passed Core Quality/build, Reports Browser, Test Sessions Browser, Rendered Reports Browser, Disaster Recovery Browser and NEXOLAB Merge Gate on implementation head `e3d2fb28b1166a3a95ec51e87fe864b1a3c88db9`. Code review feedback about confusing configuration snapshots with measurement data was addressed, and the translated E2E assertions were corrected. There is no outstanding **source acceptance** blocker.

At that time source-only checks did not imply deployed acceptance. #1307 subsequently installed the changes; authenticated Wave 2 actual-host verification is still gated. The real-host UX audit #1300 remains draft/in review for keyboard, role and completed-session context evidence; its one-time service-credential authorization was consumed. Further real-host authentication requires a new approval. No Modbus/hardware write or production data mutation occurred.

## Issue #1295 — software acceptance cleared; production activation separate

The signed-out Alerts auth gate fix is verified in isolated CI browser environments: Core, Authenticated Dashboard, Alerts Browser and Merge Gate are GREEN on implementation head `208d0ac219e637710b30b1322321448bda173400`. The original production UX defect was observed before this fix; no production deployment had occurred at that time; #1307 later installed the source while detailed Alerts actual-host acceptance remained separate. This is **not a merge blocker** for the source-only Work Package. Any installation of the new frontend needs its own controlled runtime update authorization and subsequent browser verification.

No Modbus/controller write, hardware write, live alert acknowledgement/closure or production-data mutation was performed.

## Issue #1286 — cleared: production Chromium acceptance passed

**Cleared and completed 2026-10-07.** Historical source `75d9c75f8d1901d6b639ec711bf3784e22ed0642` was live on 2026-10-07 with deployment evidence `runtime/deployments/20261007T061059Z`. The focused real production Chromium flow passed 2/2: same-origin second-tab adoption/reload/logout propagation and refresh rotation with rejection of both current and pre-refresh access tokens after logout. Post-checks returned dashboard 200, unauthenticated auth session 401 as expected, and Device Agent health 200.

The authorized root-only service credential was neither printed nor persisted; raw browser artifacts were removed. No Modbus/controller write, hardware write, product-data deletion or named-volume deletion occurred. #1286 is closed completed and no longer blocks the sprint. A zero-length mode-600 FIFO node from the one-time handoff may remain on the host because Commander mounts `/home` read-only; FIFO nodes do not persist the transferred credential bytes and this is non-blocking hygiene only.

## Container HIGH exception review — cleared by #1277 verified candidate

The scheduled 2026-10-02 exception boundary correctly failed closed during #1275. #1277 / PR #1278 revalidated the same exact 100 HIGH tuples from fresh no-cache evidence: 0 CRITICAL, 0 stale, 0 unmatched and 0 non-empty Trivy `FixedVersion` findings. Container Supply Chain `37356060489`, Telemetry Service `37356060431`, and Core CI / NEXOLAB Merge Gate `37356060375` are GREEN on implementation head `dba07ab0abbac7c689c060b4388fbf3c23ea0d33`. The bounded review window now ends **2026-10-12**; policy remains fail-closed and must be freshly revalidated again by then. #1275 must update to the merged security baseline before merge.

## Issue #1249 / #1247 — cleared by successful actual-host deployment

**Cleared 2026-10-03.** The authorized canonical deployment completed on `d816c3e9fa1580b1710a6c6b023a7c20d1c7ce54` with evidence `runtime/deployments/20261003T084758Z` and `DEPLOYMENT PASSED`. Telemetry, Device Agent, dashboard, Prometheus, Alertmanager, Grafana and VersityGW readiness passed; Device Agent is publishing with MQTT connected and queue depth 0. SDM120 read-only FC04 telemetry and Embraco read-only FC03 telemetry were observed after activation. VersityGW migration authority remains verified/cutover-verified. No Modbus write, hardware write, persistent-data deletion or volume deletion occurred. The previous Commander sudo/read-only execution-surface blocker is no longer active because the Product Owner performed the reviewed local privileged deployment.

## Issue #1249 — storage cutover complete; application deployment ready for actual-host retry

MinIO → VersityGW migration is actual-host verified: `cutover_verified=true`, one bucket, six objects and 3,733,362 bytes passed integrity/privacy checks and Telemetry resumed. #1263 / PR #1264 is merged GREEN, so the layered SDM120 Device Agent authority blocker is cleared. #1249 now requires only the already authorized ordinary Raspberry controlled application deployment. Before invoking the script, fast-forward local `main` to `origin/main` and verify `HEAD == origin/main`; then run `deploy-current-head-raspberry-pi.sh` with expected deployed source `df368cfa27efa945d59de33de8268898b564a19f`. Do not rerun the storage migration wrapper, relabel volumes, use the legacy resume script, or automatically restore MinIO.

## Issue #1247 — approved Raspberry update blocked by actual-host execution surface

The Product Owner authorized the update on 2026-10-02 after source acceptance. #1245 / PR #1246 merged after both workflows GREEN, 1141 tests and 39 browser cases. Current host health is ready; the update is not complete. Commander operator.shell has NoNewPrivs=1 (sudo denied) and the installed control checkout is mounted read-only (git fetch cannot write FETCH_HEAD). Neither restriction was bypassed. Required next action is an approved writable actual-host execution surface with the canonical deployment privileges, or user-local execution of the reviewed deployment. No runtime/production/hardware write occurred.

## Prior UX source acceptance — #1245 verification pending

#1243 / PR #1244 completed after both workflows GREEN, 1130 frontend tests, six browser cases and the organization-wide uniqueness review resolved. #1245 requires hierarchy/search/group selection, focus/mobile and scoped read-only browser evidence before merge. Local execution is available again. Installed #1191, approved laboratory templates and real-phone photo QA remain separate evidence needs.

## UX-22/24 — approved laboratory template evidence unavailable

Read-only source qualification finds illustrative hard-coded initial wizard values and no approved session-template catalog or versioned laboratory approval contract in the repository. Existing form/draft validation does not establish laboratory approval. The simplified approved-template creation journey and approved-method acceptance cannot be truthfully closed from these defaults. Approved laboratory templates and their ownership/version/approval criteria remain an evidence dependency. Independent software UX packages continue; no standards-compliance conclusion or laboratory parameters are invented.

## Audit #1191 — authenticated deployed evidence partially cleared by #1294

Wave 1 authenticated production Chromium evidence is now available for shared shell, Overview and Live at 360/390/430/1440 px. The previous blanket blocker “no authenticated operator browser session” is no longer true. #1294 confirms one active navigation item, visible logout affordance, Overview sensor dialog Escape/focus behavior, direct Live entry, channel selection and mobile no-overflow behavior on the deployed build. It also reproduced two focused follow-ups: #1295 signed-out Alerts auth-state truthfulness (P1) and #1296 mobile Topbar 40×40 touch targets (P2).

Parent #1191 remains partially evidence-gated: the service account exposes one membership only, and remaining routes/role-specific affordances, sessions/reports/schemes/settings, error/stale/offline/recovery and full all-page coverage still require later waves. No production service restart, product-data mutation, Modbus/controller write or hardware write occurred.

## React 19.3 maintenance — cleared

Issue #1184 / PR #1186 is cleared for repository/software scope. Final head `ab9e84817d9f782e48777238764de16cb50547a2` passed **11/11 routed workflows GREEN** after one same-head Authenticated Dashboard rerun confirmed an isolated Playwright checkbox timing timeout as flaky; both P2 review threads are resolved, production dependency audit reported zero vulnerabilities, and Offline Bundle proved disconnected update/rollback persistence. PR #1186 squash-merged and #1184 is closed completed; the exact merge SHA remains only in the timestamped GitHub observation. No production runtime, persistent-data, named-volume, hardware or Modbus mutation occurred.

## Ready queue after #1184

Fresh audit immediately before opening state-only #1187 found **11 open Issues, 0 independent Ready, 0 independent In-Progress and 0 open Pull Requests**. Remaining work stays evidence-gated: #1125/#1126/#585/#202 require hardware or ownership evidence; #201 requires approved restart/power-cycle validation; #189/#108 require actual-host acceptance; #17 depends on hardware semantics; #256/#257 remain toolchain compatibility-gated; #1064 still lacks a successful one-shot shadow acceptance. No blocked item is promoted without new evidence. The next mandatory planned security action remains the fail-closed container exception review on **2026-10-02**.

## Maintenance chain #1178 / #1180 / #1177

**Cleared for repository/software scope.** Next.js `16.3.6` security maintenance (#1178 / PR #1100), the bounded development-quality refresh (#1180 / PR #1102), and root `@types/node 22.20.4` refresh (#1177 / PR #1101) are all merged after their required exact-head matrices passed GREEN. The final #1177 matrix included deterministic install, format, lint, typecheck, full tests, production build, Authenticated Dashboard, Offline Auth, Offline Bundle disconnected startup/update/rollback persistence proof and NEXOLAB Merge Gate. No production deployment/cutover, persistent-data or volume mutation, hardware action or Modbus write occurred.

No independent Ready software blocker remains after this maintenance cycle. Open work remains intentionally gated by real evidence or compatibility: #1126 requires the exact physical CP2104 `0133F090`; #1125 humidity electrical acceptance requires real non-zero/readable signal evidence; #585 requires external-controller release and approved physical handback; #189/#201/#202 require controlled actual-host or hardware acceptance; #256/#257 remain toolchain compatibility-gated. The next mandatory planned security action is fresh fail-closed exception revalidation on **2026-10-02**.

## Chart audit #1162 follow-up cycle

**Cleared for repository/software scope.** Issues #1163–#1167 are merged with required exact-head CI GREEN. Final PR #1172 merged as `2e8cd7c1a8bd73ae5700aa66a4de767d43fc4a4c`; the canonical chart point budget is 240 points per logical series with no current surface exception and explicit truth-preserving evidence overflow only. No production/runtime, acquisition, Modbus/controller or hardware mutation occurred.

## Issue #1167 — canonical chart point-budget policy

**Cleared and merged.** PR #1172 exact head `18bc3f87810fe2484a6ca5770956d20aa191ba21` passed Core CI/Merge Gate, Authenticated Dashboard, Refrigeration Browser and Disaster Recovery Browser and merged as `2e8cd7c1a8bd73ae5700aa66a4de767d43fc4a4c`. No production/runtime, acquisition, Modbus/controller or hardware mutation occurred.

## Issue #1166 — shared chart hover-path coalescing

**Cleared and merged.** PR #1171 exact head `4c0059a878f3838bcaeb3468cf63e16e78e6f23e` passed Core CI/Merge Gate and Authenticated Dashboard Acceptance and merged as `3f5efcfc2ab2fdd09820278187df2d604e5c94af`. No production/runtime, acquisition, Modbus/controller or hardware mutation occurred.

## Issue #1165 — Refrigeration shared Exact Inspector cursor

**Cleared and merged.** PR #1170 exact head `fc3d34d8e23387dbe93ac3dda4f77b42d176dd32` passed Core CI/Merge Gate, Refrigeration Browser Acceptance and Disaster Recovery Browser and merged as `46c54adbcd2118da57b31ac1bb055616cc4afb6d`. No production/runtime, acquisition, Modbus/controller or hardware mutation occurred.

## Issue #1164 — Live Follow reset semantics

**Cleared and merged.** PR #1169 exact head `ea12fc99b4fa4bfa2ad7104fe9cdf51f1cf268cc` passed both routed workflows GREEN and merged as `275dafc485372bf34a22842dc3657bcbb3703e25`. No production/runtime, acquisition, Modbus/controller or hardware mutation occurred.

## Issue #1163 — Live Data animated redraw / hover flicker

**Cleared and merged.** PR #1168 exact head `24e2e001a8e4f2527d84710c77cc6b4bcfa8a2e7` passed Core CI/Merge Gate and Authenticated Dashboard Acceptance and merged to `main` as `697da8146f32dee72468572436c96297be14138c`. Live Data now uses the canonical non-animated rolling refresh path. No production/runtime, persistent-data, acquisition, Modbus/controller or hardware mutation occurred.

## Issue #1156 — 92 HIGH exception revalidation

**Cleared and merged for the current security review window.** PR #1157 exact head `e9c519ba41d4662e7ff5d3c92e1948c16a8b2631` passed Core CI/Merge Gate, Container Supply Chain and Telemetry Service and merged as `adbd3391840de8fe1a5b83d59a8d0a26a25d2247`. Fresh run `36123964257` matches all 92 exact HIGH exceptions 1:1 with 0 CRITICAL, 0 stale/unmatched tuples and 0 scanner fixed versions. Current Debian/upstream status and runtime reachability support temporary retention only through **2026-10-02**. This is the next mandatory fail-closed review boundary; no exception may survive it without fresh evidence. No production/runtime, persistent-data, Modbus or hardware mutation occurred.

## Issue #1106 — container expiry discovery gate

**Cleared and merged.** PR #1107 exact head `a231169f0269a441fac4fc1f05da39097e4adfa3` passed Core CI/Merge Gate, Container Supply Chain and Telemetry Service and merged as `3dae37d6a18eba08fa99960fa07ba8d0f3949f2f`. Fresh build/SBOM/Trivy evidence can now be generated before exception acceptance, while expired/stale exceptions, unmatched HIGH findings and all CRITICAL findings remain fail-closed and publishing remains downstream of policy. No exception decision, production/runtime, Modbus or hardware mutation occurred in #1106.

## Issue #1140 — discovery-only controller onboarding

**Cleared and merged.** PR #1141 exact head `58d5ccf21f8c5300b16197bf464b3d031d353b4d` passed all five routed workflows and merged to `main` as `2342cf19995c9860328327f44e95baafb81d009d`. Discovery-only Danfoss inventory/showcase visibility is repository-complete while monitoring/production activation remains disabled. No Modbus/controller write, hardware write, production restart or cutover occurred.

## Issue #1146 — VersityGW replacement implementation

**Cleared and merged for repository/software scope.** PR #1149 exact head `53d8ca842ce043a85cccacd5e435ed996d8c0e0d` passed 21/21 required workflows and merged to `main` as `a696a83efe096c82c3f66a4368c0d5a4da12dccd`. VersityGW `v1.8.0` is now the accepted local S3 implementation with a separate VersityGW data volume and fail-closed legacy MinIO protection. Production MinIO → VersityGW object-data migration/cutover was **not executed** and remains a separate explicit approval gate; no production data, named volume, runtime service, Modbus or hardware state was mutated by #1146.

## Issue #1143 — secure LOCAL_LAN object-storage backend architecture decision

**Cleared.** GitHub #1143 is closed completed after explicit Product Owner approval of VersityGW `v1.8.0`. The approved decision preserves LOCAL_LAN/offline operation, local POSIX storage and the existing application-facing S3 semantics without CRITICAL vulnerability exceptions.

## Issue #1142 — MinIO registry withdrawal / legacy reconstruction

**Closed superseded.** GitHub #1142 is closed `not_planned` with `status:superseded`. The exact MinIO reconstruction remains security-rejected and is not a release path. Replacement implementation continues under #1146; no production data or runtime was changed by #1142.

## Issue #1130 — new Expat CVE-2026-93990 HIGH finding

**Cleared for repository/security scope.** The fail-closed finding is reconciled by the exact two-tuple #1130 disposition. Substantive head `20bc2337fd60cee715768bb1c19cd6f47b27bcee` passed focused policy tests 36/36, Container Supply Chain `35867967794`, Telemetry Service `35867967819`, and Core CI / NEXOLAB Merge Gate `35867967858`; manual Team Lead review found no blocking P1/P2 and review threads are zero. Exceptions are limited to Device Agent and Telegram Gateway `libexpat1 / CVE-2026-93990`, owner `platform-security`, expiry 2026-09-29, with immediate removal/re-review conditions. No CRITICAL or wildcard exception exists. PR #1131 is now merged as `f242c6614393486b00029b3ca3dc5fbe20acffad`; #1130 is closed and no longer blocks #1127. PR #1129 subsequently passed its own exact-head gates and merged as `bb34cffa296bf7e6bf8a1f61b7b4fd7e85a9cb83`; #1127 is closed completed.

## Issue #1126 — rs485-main CP2104 `0133F090` is physically absent

**Blocked on physical adapter/cable presence.** The live Device Agent still binds `rs485-main` to stable path `/host/dev/serial/by-id/usb-Silicon_Labs_CP2104_USB_to_UART_Bridge_Controller_0133F090-if00-port0`, but that device is absent from the host. Scheduled XJP60D and LE-01MP reads fail with `ENOENT`, and Device Agent health is `unhealthy`/HTTP 503. The system must not silently remap another present adapter. Physical reconnection/presence evidence is required before recovery can be accepted. No Modbus or hardware write has been performed.

## Issue #1125 — Waveshare 8AI humidity hardware signal not yet readable

**Protocol/driver path and dedicated runtime-preparation contract are merged; humidity electrical acceptance is still blocked on real signal evidence.** Generic read-only Device Agent support merged via PR #1129 as `bb34cffa296bf7e6bf8a1f61b7b4fd7e85a9cb83`. Merged #1136/#1137 pins FTDI `A10Q2QYX` to dedicated `rs485-waveshare`, Unit 1, 9600 8N1, with eight raw `analog.input` channels and disabled-by-default production opt-in; merge SHA `082662657671f9dcd05b493598798708847856a4`. Existing discovery still reports all eight channel modes as mode 0 (0–10 V) and repeated FC04 reads as zero, so the wired humidity transmitter cannot yet be identified from data. For the planned 4–20 mA path, the Product Owner will move the correct physical jumper; acceptance then requires read-only mode `3`, a plausible `4000..20000 uA` signal, exact channel identity, and the transmitter's actual engineering range before `%RH` scaling can be accepted. Production activation is separately gated. No Modbus or hardware write has been performed.

## Issue #1117 — Eastron SDM120M bounded production activation

**Cleared and accepted in live LOCAL_LAN runtime.** Product Owner-authorized cutover activated compatibility source `7db6c8c34c7c94874afe2a3301a2209585795744` for Device Agent and Dashboard. The live SDM120 path is `rs485-sdm120 / A10Q34QC / Unit 1 / 9600 8N1`, with eight active targets and FC04-only reads. Scheduler is 3/3 workers healthy, capacity safe, and SDM120 has zero timeout / I/O / protocol / retry failures. Full 60-second cadence acceptance confirms all eight targets advance without communication or consecutive failures. PostgreSQL `telemetry_latest` has exactly eight current valid SDM120 rows. Authenticated production Chromium DOM acceptance is GREEN without screenshots: `W1 | W2 | W3 | W4 | SDM120M`, live SDM voltage/current/active-power/frequency, `Не підтримується` for internal temperature, and 5/5 meters selected. Telemetry/PostgreSQL/MQTT identities are unchanged and rollback is retained. Evidence: `runtime/evidence/issue-1117-sdm120-cutover-20260922T134803Z`. No Modbus or hardware write occurred.

## Issue #1104 — Eastron SDM120M software integration

**Cleared and merged.** PR #1105 final exact head `7f78ea1a7c51ccf9fefb9fb86509b6a43f861728` passed all 11 required workflows and squash-merged to `main` as `8fe975524fe9449b96fedefa4430cb57829a49da`; GitHub closed #1104 completed. Runtime opt-out is fail-closed and durable. Production activation is now tracked separately by #1117.

## Issue #1113 — PR #1105 CI routing blocker

**Cleared and merged.** PR #1114 final exact head `a08c1f23752a23255f740c2b1a3bf3fafa08b33f` passed Core/NEXOLAB Merge Gate, Authenticated Dashboard, Refrigeration Browser, Offline Bundle, Telegram Gateway and Edge image, then squash-merged to `main` as `08fe019af3c062a03d9f1876f059ac832b6b0d73`. Known RS-485/acquisition paths now require their specialized workflows while unknown neighboring paths remain fail-closed. No production activation, Modbus write or hardware write occurred.

## Issue #1094 — RFX-12 frontend-only Overview production release

**Cleared and accepted in live LOCAL_LAN runtime.** Frontend compatibility source `2296e3070cbebff687418cf1ac161984086bebdb` is active with build ID `fveOqzLHugE-KZ4RRBogM`, while formal deployed product/backend authority remains `df368cfa27efa945d59de33de8268898b564a19f`. Authenticated Chromium verified the full-width temperature workspace with “Потребує уваги” and infrastructure stacked below at 360/1440/1920 px. Non-frontend container identities and health remained unchanged; rollback release is retained. No Modbus/controller write, hardware write, backend cutover, product-data deletion or volume deletion occurred.

## Issue #1055 — fresh Container Supply Chain HIGH findings

**Cleared and merged.** PR #1057 final exact head `d76852457ea0c9c8fe75d3443e7c812623bb824a` passed Container Supply Chain `35210100902`, Telemetry Service `35210100889`, and Core CI / NEXOLAB Merge Gate `35210100901`, then squash-merged to `main` as `640fd5d48ea63dc81eaeec08ba03b31feb294cd8`. The ten exact short-lived HIGH exceptions remain bounded and expire `2026-09-21`; no CRITICAL exception exists. No production/runtime/hardware mutation occurred.

## Issue #1053 — FTDI commissioning permission boundary

**Cleared in repository and live runtime on 2026-09-17.** PR #1054 merged the bounded nonroot supplementary-group fix, and the Product Owner-authorized deployment `442e0c55a87cd83fba71be769ac39d170cc0d61f → 039e37ac4b91903e5f8ee33de2603e40c308de90` completed with evidence `runtime/deployments/20260917T131852Z`. The live Device Agent now carries GID 20 and GID 46, FTDI `A10Q2SI7` is `available_for_preflight=true`, and a real Unit 35 FC03-only profile passed. No Modbus/controller write or hardware write occurred.

## Issue #1067 — CI routing for version-manager runtime tooling

**Cleared and merged.** PR #1068 exact head `dd1d9eed5779572a754e20f360336cd16e46a58f` passed Core CI / NEXOLAB Merge Gate `35288280260`, Authenticated Dashboard `35288280211`, Refrigeration Browser `35288280306`, Offline Bundle `35288280190`, and Telegram Gateway `35288280270`, then merged to `main`; GitHub closed #1067 completed. Unknown-path fail-closed behavior remains intact. No production mutation occurred.

## Issue #1065 — LOCAL_LAN commissioning inventory wiring

**Cleared in repository and live runtime.** PR #1066 final exact head `0f8342efd4c828c238912e76eb47abf3f2379f71` passed CI / NEXOLAB Merge Gate `35302450461`, Offline Bundle `35302450463`, and Telemetry Service `35302450466`, then merged. The Product Owner-authorized #1050 transition subsequently deployed exact source `df368cfa27efa945d59de33de8268898b564a19f`; Telemetry now reaches Device Agent through the bounded private `nexolab-standalone-runtime` network and `edge-device-agent` alias.

## Issue #1050 — RS-485 commissioning selector production acceptance

**Cleared and completed.** The corrected runtime is deployed on `df368cfa27efa945d59de33de8268898b564a19f` with evidence `runtime/deployments/20260918T050734Z`. The final Equipment → Connect device flow then passed in the actual Chromium UI under the normal `NEXOLAB Administrator / administrator` session without reading or bypassing browser secrets. Session `7f2a5f15-6af6-4911-af32-67ad61bee25a` reached `verified`; persisted preflight `c290a1dd-1adb-4185-b6e5-5bb1e06386bb` passed `hardware_verified` in 329 ms, FC03 only, with ten valid observations, `modbus_writes=none` and `hardware_writes=none`. Activation attempts remain `0`, scheduled targets remain 53, workers remain 2/2 healthy, and AK-CC25 scheduled targets remain `0`. No #1050 blocker remains.

## Issue #1044 — Danfoss onboarding runtime promotion

**Cleared on 2026-09-16.** Compatibility source `e94808974da56461d974704e39bfbcd310a1e6f8` is active for Device Agent, Telemetry Service and Dashboard. Authenticated browser/API acceptance shows `Danfoss AK-CC25 Pro` in the supported profile list; runtime health, scheduler target identity, RS-485 identity and persistent mounts are preserved; AK-CC25 scheduled targets remain `0`; rollback images and the prior dashboard release remain retained. No Modbus/controller write or hardware write occurred.

## Issue #1042 — central MinIO registry repair

**Cleared and merged.** PR #1043 exact head `1f491ff2d1e01ba88cd0b2e324f5749756e93234` passed all registered workflows, including Offline Auth Acceptance and Capacity Release Gate that had previously failed on retired Docker Hub MinIO repositories. The pinned release versions are unchanged; central defaults now use the repository-approved Quay registry. PR #1043 squash-merged to `main` as `5cced9e2cc855bcb2899ebe76fd85d04c98f0dd5`, and GitHub Issue #1042 is closed completed. No production deployment or data mutation occurred.

## Issue #1037 — Raspberry Pi host stability

**Cleared and merged.** The repeated disconnect pattern was tied to avoidable host-wide resource starvation during heavyweight local verification, not to OOM, overheating, SSD failure or Ethernet hardware errors. Optional browser/inspection services are disabled and on-demand; the legacy duplicate `remote-desktop` tmux/npx Remote Desktop Commander path is removed and guarded; the managed RDC receives higher relative CPU/I/O weight. A 90-second bounded memory/CPU load kept RDC, Tailscale, Device Agent, Telemetry and Dashboard responsive, preserved the boot ID, and left all 12 NEXOLAB containers healthy. PR #1038 exact head `6e864c7650a0fe01a24e13e6d5ee1eadade331bd` passed Core CI, Telemetry Service and NEXOLAB Merge Gate and squash-merged to `main` as `25979534c27ba5f131cdae0caf9e29a719fa0711`. GitHub Issue #1037 is closed completed. No reboot was required.

## Issue #1031 — AK-CC25 Pro onboarding

**Cleared and merged.** PR #1041 exact head `19afc763aa9c46c0a8c9b49a5e1527eac0df9cdd` passed required exact-head verification and merged to `main` as `ddf5427483e450f2eaa37e36f9fe290c1f913331`. Danfoss onboarding is repository-complete and production activation remains fail-closed. Runtime visibility was subsequently accepted under #1044.

## Issue #1024 — AK-CC25 Pro read-only hardware discovery

**Cleared and merged.** PR #1025 exact verified head `84a47eb15517af18d5ec5139ea8fa00d8e834542` merged to `main` as `e92502ba5a372e60b9f38304372224c1ed6aa4b7`, closing #1024 completed. Real Unit 35 hardware evidence remains valid for the FC03-only discovery subset. Temperature semantics remain intentionally hardware-unverified because no sensors are connected; production polling/activation requires a separate Work Package.

## Issue #1022 — frontend release CI routing repair

**Cleared for software scope and merged.** PR #1023 exact implementation head `4c0cdf7c55f5c92b5e153b21e29d3b41a23f890d` passed the full routed matrix and zero review threads, then merged to `main` as `5c8ade60cda6f4a5b8cac9610741e212bff0c3a3`. The false browser-workflow requirement for frontend release tooling is removed while unknown paths remain fail-closed. #1020 has resumed and is in review on current integration head `83ee68db553e70ceaa2a00a078ea0559e8924293`; its Core CI / NEXOLAB Merge Gate and Offline Bundle are GREEN, with only the final exact-head Frontend Release Artifact gate plus merge remaining. #1019 remains blocked only until #1020 merges. Production runtime is unchanged.

## Issue #1001 — Overview operator-first dashboard

**Cleared for repository/software scope.** PR #1002 product/test head `b245b48e7ab64a42680fb9d516646926b45d1b41` is GREEN in clean-worktree verification, production build, authenticated Chromium acceptance and all routed exact-head GitHub checks. The P1 hidden-fault and P2 color-only LIVE review findings are fixed, the stale Overview navigation acceptance label is aligned, and review threads are zero. Production runtime has not been changed; this presentation-only Work Package requires no hardware acceptance.

## Issue #968 — SSD migration completed; simultaneous-media boot verified

**Cleared for accepted storage scope; coexistence now hardware-verified.** Normal SSD boot and the repository-owned fail-closed `verify` had already passed with `/=/dev/sda2`, `/boot/firmware=/dev/sda1`, UAS 5000M, healthy runtime and advancing acquisition. On the 2026-09-09 `10:00:41+03:00` boot, the installed microSD was detected as `/dev/mmcblk0` at kernel ~`0.67 s`, while the Pi still selected SSD `/dev/sda2` + `/dev/sda1` under `BOOT_ORDER=0xf146`. Post-boot evidence again showed 12 healthy containers, Device Agent `ok`, MQTT connected, queue `0`, advancing samples, and Dashboard `/` + `/login` HTTP 200. Therefore simultaneous SSD+microSD boot is no longer a blocker or unverified claim. Residual maintenance risk: the auto-mounted microSD FAT boot partition emitted a `Volume was not properly unmounted` warning; no `fsck`/repair was executed. `prepare` and `cutover` must not be rerun.

## Issue #843 — Telemetry planner-choice CI nondeterminism

**Repository-side blocker cleared 2026-09-03.** PR #844 exact verified implementation head `fcd9d2429ef19c9410fdfe9292d6f5d04cdc7c1b` passed all 11 registered workflows, including Telemetry Service `33770161208`, Core CI/NEXOLAB Merge Gate `33770159789` and Offline Bundle `33770159680`. The repair preserves the production query and schema while replacing an optimizer-specific exact-index-name assertion with independent canonical-index catalog validation plus an index-backed latest-value probe. Local repeated PostgreSQL 16 and transactional negative evidence are GREEN. No production deployment, runtime mutation, Modbus/hardware write or data/volume mutation occurred. GitHub merge status is queried online; after PR #844 merges, integrate current `main` into TG-04 PR #842 and rerun its exact-head verification.

## Issue #845 — TG-04 scheduler activation must fail closed

**Cleared 2026-09-03.** PR #846 exact head `cae3e45ad6a11b74797dd843c187c44602f9aa81` passed the full classified workflow matrix and squash-merged to `main` at `242dd46c01109e2f75b7ac60e5bf8f7f28ac49b6`. Application, service-constructor and central Compose defaults now keep daily-report scheduling fail-closed OFF; explicit later enablement remains supported. No production migration/cutover, Telegram send, Modbus/hardware write or destructive action occurred.

## Issue #851 — Stage-2 source-authority metadata reconciliation

**Cleared 2026-09-03.** Product Owner-approved Stage-2 deployment passed on exact source `13ab26392fcb1c1385dca3c1f619da4512fe568c` with authoritative evidence `runtime/deployments/20260903T191159Z`; live Alembic is `20260902_0031`. Runtime is healthy, persistent volumes are preserved, Telegram delivery/worker remain OFF, Mini App remains ON, `last_send_at=null`, and `DAILY_REPORTS_SCHEDULER_ENABLED=false`. The canonical privileged source adopter then returned `status=recorded` for `controlled_source_deployment`, exact source `13ab2639...`, schema `0031`, health `ready`, `linux/arm64`, runtime mode `lan`, `known_packaged_release=false`, and the same authoritative evidence. #851 no longer blocks TG-04.

## Issue #854 — Telegram Mini App persisted-report schema contract drift

**Cleared 2026-09-04.** PR #855 exact verified head `cb4db273ab15e42654ee53ef6629e8021d182f7c` passed Core Quality/build + NEXOLAB Merge Gate (`33820118255`), Offline Bundle (`33820118249`), Telegram Gateway (`33820118259`) and Container Supply Chain (`33820118311`), then merged and closed #854. The Mini App now accepts canonical TG-01 schema `nexolab.daily-refrigeration-report.v1` while stale/unknown values remain fail-closed. No runtime mutation or Telegram send occurred.

## Issue #884 — local candidate Compose overlay validation

**Cleared 2026-09-04.** PR #885 exact head `e63e3c91bf41b312613d07474462a84df5cf8bd5` passed exact local candidate verification (143/143 frontend files, 697/697 tests, format/lint/typecheck/build GREEN), Core Quality and NEXOLAB Merge Gate in run `33855597946`, then squash-merged to `main` as `71ffd1a367d510a58d5147efec07d96cbe0ac8cb`. The local verifier now validates canonical Compose bundles, validates a changed Telegram overlay with its central base, and fails closed on unregistered changed Compose files. No runtime mutation, Telegram send, scheduler activation, Modbus write or hardware write occurred. #884 no longer blocks #883.

## Issue #883 — TestLAB morning-report forum-topic routing

**Cleared 2026-09-04.** PR #886 exact head `0d4c4880bc62743ac88bccb80b3331559760ccca` passed local exact-candidate verification, Telegram Gateway `33857478217`, disconnected Offline Bundle `33857478142`, Telemetry Service `33857478227`, Container Supply Chain `33857478251`, Core Quality/build and NEXOLAB Merge Gate `33857478294`, then squash-merged to `main` as `6ea1996ef7bf3da6bed35220b813d0706d64a17f`. Topic-aware destination identity is repository-complete; no runtime topic capture/configuration or real topic send occurred in #883.

## Issue #893 — guarded topic-aware persistent Gateway refresh

**Active focused prerequisite; no repository blocker.** The persistent Telegram Gateway is still the pre-topic Stage-1 image and lacks the topic env contract, while one-shot topic delivery has already passed. #893 adds a repository-owned Gateway-only refresh guard that pins exact source and exact current image, requires protected delivery OFF + topic present + scheduler OFF, preserves the delivery volume and core-container identities, force-recreates only `telegram-gateway`, and verifies rollback to the exact previous image if post-recreate validation fails. Production execution remains a separate Product Owner cutover gate. No Telegram send, scheduler activation, Modbus write or hardware write belongs to repository implementation.

## Issue #898 — guarded recurring 07:50 activation

**Cleared 2026-09-04.** PR #900 exact head `e0f36abc2d028f640ea81795e0ee3ddea287e7d5` passed canonical local verification, Core CI, Telemetry Service, Telegram Gateway, disconnected Offline Bundle, Container Supply Chain and NEXOLAB Merge Gate. Fresh exact-head Codex review found no major issues and all inline threads are resolved. The final guard behaviorally rejects any pinned Gateway image that cannot enforce the activation cutoff/bootstrap allow-set before mutation. No production runtime mutation or Telegram send occurred in #898.

## Issue #901 — boundary-aware persistent Gateway refresh

**Cleared 2026-09-05.** PR #904 exact head `f3975ff2727035b2c1c8ffb0d5aec4b70863a5e3` passed fresh Core Quality/build, Telemetry Service and NEXOLAB Merge Gate; fresh Codex review found no major issues and all inline threads were resolved. It squash-merged to `main` as `c19158b22a1632945a961726b4b6b0794d1ae330`. After a fresh exact-main immutable-image/read-only preflight, the Product Owner explicitly approved the exact Gateway-only tuple and the repository guard completed with exit 0. Persistent Gateway image is now `sha256:f3f846a21b946ccef6ae61879777cab08bf9334f0207ccf070aed0a2b64a7ffd`; delivery/worker and weekday scheduler remain OFF, Mini App remains ON, `last_send_at=null`, outbox remains the exact accepted two historical sent rows with canonical full-row hash `0cdbb20560d2e1cf5137d257044e64cfcb1d26ce7246a0ffc3637bbc42e1c15a`, core container IDs and Tailscale Serve are unchanged, and the exact previous image is retained for rollback. Evidence: `runtime/evidence/tg04-telegram-refresh-20260905T034958Z`. No Telegram send, Modbus/hardware write, volume deletion or unrelated service restart occurred.

## Issue #825 — TG-04 real Telegram acceptance

**Cleared 2026-09-05.** The Product Owner-approved guarded recurring activation passed on exact source `9310ab30d735eb6253316230c7c479df0e3339a4` with evidence `runtime/evidence/tg04-recurring-activation-20260905T085419Z`. The `Europe/Kyiv` Monday-Friday 07:50 scheduler is enabled, Telegram topic delivery is enabled, the Gateway worker is healthy/running, and exactly one approved immediate due report for `2026-09-04` was generated and delivered to `Ранковий звіт`. Post-activation outbox state is three sent rows, non-sent `0`, duplicate-risk `0`; a fresh planner predicts generation `0` and immediate delivery `0`. Product Owner visual evidence confirms the report and `Відкрити NEXOLAB` action in the target topic. Core container identities and Tailscale Serve are unchanged, and no Modbus/hardware/controller write or destructive data/volume operation occurred. The first natural next weekday 07:50 delivery is post-acceptance operational evidence, not a blocker. State reconciliation is tracked by #907.

## Issue #824 — TG-03 completed and merged

**Cleared 2026-09-03.** PR #839 final head `e95b8107919d5f12ce32fc90800ff6cd7f71870f` passed the full exact-head matrix and NEXOLAB Merge Gate and squash-merged to `main` at `01ede1a23e15d9edeafd39b73521261276853160`. Immutable accepted product evidence remains `31cd4fd5e43672b81af34c8ac1f53e185cf4752e`. Issue #824 is closed completed. TG-03 introduced no real Telegram contact, secret provisioning, production cutover, Modbus/hardware write, data deletion or volume deletion.

## Issue #805 — controlled onboarding deployment and browser acceptance

**Cleared 2026-09-02.** Controlled deployment `runtime/deployments/20260902T113916Z` passed on corrected onboarding source `893573a86faf6629e5e3cefc0e41c47230a7f8c7` after #826/#827. Post-cutover Dashboard, Telemetry, MQTT and Device Agent are healthy; persistent volumes are preserved. Authenticated Chromium proved commissioning draft persistence across reload/reopen and the controlled service restart, and `Unsupported / Profile required` is now fail-closed for `Далі`, Steps 2–5, SAFE PREFLIGHT and activation. Real Embraco Unit 2 preflight passed FC03-only with `hardware_verified` evidence and no writes. Controlled source adoption is recorded for `893573a86faf6629e5e3cefc0e41c47230a7f8c7`, schema `20260902_0030`, linux/arm64, LAN, health ready. #805 no longer blocks independent work.

## Issue #792 — selected-interval relay traceability and export

**Cleared and merged 2026-09-01.** PR #793 passed all required exact-head browser/Core/DR/Merge Gate verification and squash-merged; GitHub closed #792 completed. Direct compressor-chart drag selection, synchronized KPI/relay/start/export behavior and the canonical-name DR assertion are repository-complete. No production deployment, Modbus write or hardware write occurred in #792.

## Issue #790 — controlled deployment final Device Agent health race

**Software defect cleared 2026-09-01.** Exact verified head `cd01e27054f30af85f10be0a49e13524e285abe0` passed Core Quality/build and NEXOLAB Merge Gate in run `33512424465`; all P1/P2 review threads are resolved. The bounded gate now preserves its helper across historical checkout, enforces container identity, Docker/operational convergence, required scheduler evidence and matching worker counts, and bounds every Docker/HTTP blocking I/O call by the remaining convergence deadline. At #790 completion this did **not** validate failed #789 evidence or advance the then-formal source authority from `20bb9ca...`; that historical boundary was later superseded by the successful #805 deployment on `893573a8...`. No deployment/runtime mutation or Modbus/hardware write occurred in #790.

## Issue #785 — operator-selected compressor analysis interval

**Cleared 2026-09-01.** Exact verified product head `5a1df9a08dbe39c4be0f93c6a5e6dc622136d1c3` passed Core Quality/build, Refrigeration Browser Acceptance, Authenticated Dashboard Acceptance, Disaster Recovery Browser and NEXOLAB Merge Gate; PR #786 merged and Issue #785 closed completed. No new hardware acceptance was required because the feature derives locally from already persisted read-only `compressor.speed` history. Production deployment remains a separate explicit boundary.

## Issue #772 — persisted Embraco physical-bus identity

**Cleared 2026-08-30.** PR #773 merged GREEN. Production-copy acceptance proved `EMBRACO-2` persists on `rs485-embraco`, reloads without mismatch, preserves Unit 201 as disabled on `rs485-main`, and retains legacy single-bus behavior. This safety prerequisite no longer blocks #760.

## Issue #760 — Embraco Unit 2 production activation

**Cleared 2026-08-31.** Controlled deployment `runtime/deployments/20260830T202942Z` passed on exact source `20bb9ca473395a0c64267b9b08523c31404f41e6` for physical controller #2 / Embraco Unit 2 only; controller #1 is test-only and Unit 96 is excluded. Registry revision 20 persists `embraco-2@rs485-embraco`, Unit 201 remains disabled on Bus 1, schema head is `20260828_0027`, and Device Agent is healthy in `modbus` mode with MQTT connected and queue depth 0. Real FC03-only state/RPM/relay/alarm telemetry is durable; unverified temperature/control scale remains NULL/`unknown`. `Cool jet → EMBRACO-2` is audit-backed.

Final external gates are cleared: source/version authority is recorded as `controlled_source_deployment` for source `20bb9ca...`, linux/arm64, LAN, schema `20260828_0027`, health `ready`; production Opera acceptance entered as `ChatGPT Opera Inspection / viewer`, proved REST snapshot + active WebSocket, and displayed real `Cool jet` controller state (`Embraco Online`, `Cooling`, 2142 rpm / Running, relay states, no controller alarms, `Scale unverified`). Exact-head manual Telemetry, Refrigeration Browser, Authenticated Dashboard and Offline Bundle workflows on acceptance head `ebccb8ad...` are GREEN. Final state head `46cefa49...` also passed State integrity and NEXOLAB Merge Gate; PR #779 squash-merged at `72d67360...` and GitHub closed #760 completed.

## Issue #709 — post-merge Saved Dashboard runtime CSV verification

**Cleared 2026-08-29.** Bounded deployment `runtime/deployments/20260829T154823Z` activated `ff86b10b...`. Existing Saved Dashboard runtime export produced 120 real `108-01 / temperature.probe` rows using `K108`, with numeric valid values; inventory/latest correlation also resolves `K108`. Issue #709 is closed completed.

## Issue #711 — post-merge Energy runtime verification

**Cleared 2026-08-29.** The same bounded deployment activated the cadence-aware Energy fix. Real 24h exact-target verification reduced 8,573 raw rows to 717 render rows with 7 durable and 0 inferred continuity breaks, eliminating the previous 448 normal-jitter false breaks while preserving genuine silent gaps.

## Issue #189 — actual-host recovery acceptance

The stale hosted recovery-package blocker is **cleared by Issue #832**. Offline Bundle run `33653777090` accepted exact deployed source `893573a86faf6629e5e3cefc0e41c47230a7f8c7` on `linux/arm64` with local auth, disconnected runtime, and update/rollback preservation of required named volumes, markers and authentication continuity; artifact `9856886787`, bundle SHA-256 `234b93648d25245730c0c845c6a3cd267625d07c1f4dfbaf263fb552b1257ea1`. #189 remains blocked only on the separately gated **actual-host** current-source reboot/recovery and controlled power-loss acceptance. Those actions require explicit approval and real host evidence; hosted/QEMU acceptance does not substitute for them.

## Issue #200 — physical RS-485 topology — cleared for current scope

Software/runtime topology is reconciled: production has two stable healthy workers, `rs485-main` on `0133F090` at 9600 8N1 and `rs485-embraco` on `0133F246` at 9600 8N2 with Embraco Unit 2 only. Current scheduler ownership has no cross-bus duplicate Unit ID, both stable paths are present, and the commissioning helper protects every runtime-reported production adapter from active discovery while failing closed on incomplete/malformed ownership diagnostics. On 2026-09-05 the Product Owner explicitly de-scoped the remaining photo/physical-inspection items from #200 acceptance. Unit 115 physical reality/location, cable topology, termination, biasing, shielding/ground/common-reference and electrical duplicate-ID exclusion remain **not hardware-verified**, but they are no longer current-scope blockers. No physical action was performed in this reconciliation.

## Issue #201 — LE-01MP cumulative energy

Normal-operation semantics are accepted. Controlled restart/power-cycle discontinuity evidence remains pending; an unplanned hard reset cannot be reclassified as approved evidence.

## Issue #202 — XJP60D portability

Representative KK1/KK2 physical evidence, Unit 115 resolution and extended semantics still require real hardware evidence. Unconfirmed fields remain unmapped.

## Issue #866 — recurring XJP60D recovered FC03 retries

**Cleared and completed 2026-09-05.** Read-only historical and live evidence proves the retry pattern existed before the 2026-09-04 restart and remains XJP60D-specific: LE-01MP on the same `rs485-main` bus and Embraco on the second bus are retry-free in the bounded comparison, while queue depth stays 0 and bus workers remain healthy. Recovered retries do not duplicate logical telemetry; terminal failures are explicitly represented as `communication_error`. Exact candidate `8ff18c4097ff0c51f81b0c7f98fbaea683938719` passed Core CI / NEXOLAB Merge Gate `33962777794` and Telemetry Service `33962777924`; PR #917 closed #866. No production timing/topology/runtime change occurred.

## Issue #916 — exact XJP60D first-request timeout mechanism

**Cleared and completed 2026-09-05.** Product Owner-authorized passive attempt-level observation proved `value attempt 1 success → status attempt 1 timeout → status attempt 2 success` on Units 102, 104 and 106, refuted first-after-idle, and showed retry-free same-bus LE-01MP with zero protocol/CRC, I/O or Modbus exception-response errors. Exact candidate `d431d75b24140761edaae3fca1ccb38cc89857f4` passed Core CI / NEXOLAB Merge Gate `33965131628` and Telemetry Service `33965131627`; PR #920 closed #916. No production change is justified or authorized. A future inter-register-pacing experiment, restart/adapter reset, topology/termination/bias action, cable move or power cycle is a separate gated Work Package; Modbus/controller writes remain forbidden.

## Issue #585 — W2 / Unit 201 handback

Blocked until the Product Owner confirms the temporary external RS-485 owner has released W2 and approves any required physical handback/reconnection.

## RFX programme — RFX-12 merged; no RFX-13 Work Package defined

RFX-01 through RFX-12 are repository-complete. RFX-12 / #1088 / PR #1089 final head `621d70605856e07bdfc6003c851ca2ddbb593f4f` passed Core Quality/build + NEXOLAB Merge Gate `35368527778` and Authenticated Dashboard Acceptance `35368527798`. The accepted product baseline is `1a0644497e4cfd10ce7ba0366772955c72f4711a`; production remains deployed at `df368cfa27efa945d59de33de8268898b564a19f`.

RFX-12 makes the Overview temperature workspace full width and moves “Потребує уваги” below it. No backend, telemetry, alarm logic, dependency, deployment or hardware scope changed.

The earlier empty-Ready-queue snapshot is superseded by the 2026-09-27 #1183 backlog re-audit. Issue #1184 is now the single independent Ready software Work Package; the hardware, actual-host and compatibility boundaries listed here remain gated separately.

## Issue #909 — consolidated HIGH container exception review

**Cleared and merged 2026-09-05.** First exact-head no-cache scan `33957510014` correctly failed closed on two stale `libexpat1 / CVE-2026-66046` exceptions, one in Device Agent and one in Telegram Gateway; both were removed. Final candidate `8c314af3e372ab2720d7570662929f51c932ab60` passed Container Supply Chain `33959133577` and Core CI / NEXOLAB Merge Gate `33959133555`; PR #910 then squash-merged to `main` as `6bb92e3d952d77e7f25bd75cf470f5b2884f7606` and GitHub closed #909 completed. The scheduled 2026-09-12 review is now active as Issue #994. After the four #978 Expat tuples, the current registry contains 95 exact HIGH exceptions; none may be retained beyond today without #994 fresh no-cache scan and current evidence. CVE-2026-78409 and the #978 Expat findings require explicit revalidation. No production deployment, runtime mutation, Modbus/hardware write or data/volume change is authorized by the review.

## Issue #755 — approved bounded #709 / #711 controlled deployment

**Cleared 2026-08-29.** Deployment `runtime/deployments/20260829T154823Z`, #709/#711 real runtime acceptance and controlled-source version-management adoption all passed. Deployed source authority is `ff86b10b...` with schema `20260820_0026`, `linux/arm64`, `lan`, health `ready`, and `known_packaged_release=false`. #729 and later product runtime scope remain excluded and require a separate explicit production/hardware gate.

## Issue #757 — completion candidate capacity prerequisite for #755

**Cleared.** Issue #757 / PR #758 is merged and the corrected capacity guard was used successfully by #755. No runtime/data/hardware mutation belongs to #757.

## Issue #753 — cleared

PR #754 is merged at `76fa83a80e2eef82ae6f6e7c616a0dbe9352a5c8`; implementation safety and final state heads are GREEN and clean-reviewed. #753 no longer blocks runtime activation.

## Cleared boundaries

- #730 Opera/Tailscale inspection — completed on 2026-08-29. The dedicated `ChatGPT Opera Inspection` session enters the authenticated shell automatically as `Спостерігач`; REST/WebSocket are active; the isolated `nexolab-inspection` helper and root-owned `0600` login socket remain intact; direct frontend `/inspection-login` stays 404; production `:3000` stays HTTP 200; PR #731 is merged with exact-head Core/Telemetry/Merge-Gate GREEN.
- #729 Embraco refrigeration digital twin — completed and merged in PR #736; exact-head Core/Telemetry/Refrigeration/Auth/Offline/DR/Security/Device-Agent/Container/Merge-Gate verification is GREEN. Production Embraco Unit 2 polling and migration were subsequently accepted under #760; temperature/control engineering scale remains separately hardware-unverified and fail-closed.
- #444 LOCAL_LAN user administration — completed.
- #646 main branch protection — completed; `main` requires `NEXOLAB Merge Gate`.
- #667 CVE lifecycle date reconciliation — completed and merged.
- #245 standalone offline Raspberry Pi acceptance — completed on real hardware.
- #673 production-readiness state reconciliation — completed and merged.
- #675 source-to-packaged authority tooling — completed with exact-head review and required GREEN workflows.
- #679 ARM64 QEMU package acceptance — completed with GREEN post-merge ARM64/local-auth run `32832798392` and independently verified artifact/provenance.
- #683 local-auth relocation/full source recovery — merged at PR #685 with exact-head required workflows GREEN; its post-merge acceptance correctly failed before mutation on the separate #686 hosted fixture-permission defect.
- #686 ARM64/local-auth acceptance fixture permissions — completed at PR #687; replacement run `32939760743` GREEN and accepted artifact `9584581740` published without production runtime mutation.
- #684 task-oriented Settings workspace — implementation and exact-head CI/browser/offline/merge-gate verification completed; no hardware or production cutover evidence required for this presentation-only Work Package.
- #696 refrigeration structural latest-value latency — completed; bounded `telemetry_latest` query and real Raspberry Pi benchmark evidence accepted.
- #698 GitHub-hosted runner allocation recovery — completed; exact-head workflows execute normally again.
- #704 container security reconciliation — completed with exact-head security/CI evidence; only time-bounded maintenance remains.
- #719 / PR #721 fresh Device Agent security reconciliation — completed and merged at `1f2654dec0f02263aec6c2314187cfa62e5723e9`; #722 triage is completed.
- #723 / PR #724 CI routing maintenance — completed and merged at `8e9333fe76bce4a5babccaf7a3bedf35c5fe49bb`.
- #690 risk-aware/path-targeted PR verification — completed and merged in PR #714 at `4ee7f836442fbfc9ed257c2c8eaf8ad2e22fbe51`; post-merge Core CI and Acquisition Scale Acceptance are GREEN.
- #715 RFX-00 refrigeration architecture ADR — completed and merged in PR #716; ADR 0010 remains accepted architecture authority. The former #727 presentation hold was lifted; RFX-01 through RFX-08B are completed through GREEN focused PRs, including #953 / PR #954, #957 / PR #958 and #960 / PR #962. RFX state remains completed through #960; current independent maintenance is tracked separately by the active Work Package.
- #733 canonical project-state formatter boundary — completed locally; `.project/*.json` is excluded from Prettier and remains governed by State Model v2 validation.

## Sprint execution gate — #1045 completed candidate; #1050 auth gate remains

Issue #1045 is software-complete on product commit `9edf33764cda95da912a6140db8e51cf0cd9d623`. The frontend cadence contract now accepts the already production-supported `embraco` family, renders `Embraco Sync Controller`, and preserves strict rejection of `akcc25`/unknown families. Targeted tests are 11/11 PASS with ESLint, Prettier, TypeScript and `git diff --check` GREEN. No deployment or hardware action belongs to #1045. The only current hard blocker in the active chain remains #1050: a normal authenticated operator session with `equipment.manage` is required for the final Equipment → Connect device live UI/API walkthrough.

#189/#585 remain blocked, #201 remains `needs_validation`, #202 remains `hardware_validation`, and K96–K100 remain hardware-unverified/excluded from automatic production polling. Issue #1012 completed the previously scheduled 2026-09-15 security review early; the next fail-closed exception boundary is 2026-09-21.

The exact cause of the earlier unplanned 2026-09-10 reboot remains unknown because Raspberry Pi OS used volatile journald at the time. Current evidence does not support changing UAS, disabling the hardware watchdog, changing power hardware or modifying swap. Any such change requires new retained failure evidence.

## Issue #978 — new libexpat1 HIGH supply-chain gate

**Cleared and merged 2026-09-09.** Trigger run `34307375095` correctly failed closed on exactly four new HIGH tuples: Device Agent and Telegram Gateway each contained `libexpat1 2.8.3-1~deb13u1` with `CVE-2026-76956` and `CVE-2026-76957`. The bounded four-tuple exception disposition expires `2026-09-12`. PR #979 final head `b3c7cd94f7861ddc7491e18b85ce8342af0a33fe` passed Container Supply Chain `34312069721`, Core/NEXOLAB Merge Gate `34312069737` and Telemetry Service `34312069846`, with zero review threads, then merged to `main` as `7252295de3d76dab1f3554b1f257918f1e9a5891`; Issue #978 closed. No production deployment, runtime mutation, Modbus/hardware write, data deletion or volume deletion occurred.

## Issue #970 — SSD migration mountpoint defect completed

**Cleared and merged 2026-09-08.** Exact verified head `50de09b63093fdaca27e82d51b0767bb6b472c30` hardened required target-root mountpoints, deterministic FAT mount permissions and CI regression routing. All required exact-head workflows were GREEN with zero unresolved review threads; PR #971 squash-merged to `main` as `88d484dc8007469d1654fb17434e22ef1cfbc1eb` and GitHub closed #970 completed. Real repaired-target boot and the later official #968 verify prove the operational fix. No SSD reformat, product-data deletion, Docker-volume deletion, Modbus write or hardware write belonged to #970.

## Issue #1012 — HIGH container exception review — cleared for repository scope

**Cleared 2026-09-14.** Fresh no-cache evidence retired 12 stale tuples and leaves 80 exact HIGH / 0 CRITICAL findings with 1:1 registry reconciliation. Verified implementation head `24d99f6f30b90ca4bb3d4fca00515ddec11981cf` passed Container Supply Chain `34828653792`, Telemetry Service `34828653794`, Core CI / NEXOLAB Merge Gate `34828653811`, focused policy tests and zero-thread review. Retained exceptions expire **2026-09-21** and fail closed after that boundary. PR #1013 passed the final state-only exact-head gate and squash-merged to `main` as `2c30e7cb11eed892093f8ceb8bf94cb88fee7f75`; Issue #1012 is closed completed. No production/hardware action was authorized or performed.

## Safety boundaries

No blocker may be bypassed by Modbus/controller write, hardware write, production/site cutover without approval, persistent-data deletion, named-volume deletion, secret exposure or mandatory cloud dependency.

## Issue #1601 — HARD BLOCKER: Embraco Unit 2 legacy identity conflict and implementation capacity (2026-11-19)

Live read-only evidence confirms new Embraco `A10Q2SIF` / Unit `2` is physically responsive but cannot be safely activated and linked to **CoolesSlim VCC L1250 / KK1**. The same legacy `EMBRACO-2` identity is actively bound to **CoolJet / KK2**, and the existing binding uniqueness/telemetry ID excludes physical `bus_id`. Three activation attempts returned HTTP 422 / `recovery_required`. Never bypass the error by direct SQL or repurposing a legacy registry identity, hiding the KK2 binding, or weakening the unique index. Preserve historical telemetry.

A separate feature worktree for GitHub Issue #1601 was created, but the Codex implementation request failed with `You've hit your usage limit` (2026-11-19); NEXUS providers returned internal errors. No code was modified. Hard gates: working implementation capacity, reviewed bus-scoped persistence/migration and targeted verification; protected site deployment is not authorized. A fresh read-only FC03 preflight passed with zero hardware writes, but ongoing acquisition and KK1 association remain **not verified/not activated**.

The Project Owner may clarify whether the KK2 record is a distinct historical controller or physically relocated; until then preserve KK2 as a separate identity (the safe default). New site cutover requires the already established release gate and its explicit approval.

## Issue #1601 — cleared for confirmed same-controller relocation (2026-11-19)

Product Owner confirmed the Embraco at `A10Q2SIF` / Unit 2 was **physically moved from KK2 to KK1**, not a different device with a colliding Unit ID. The earlier distinct-device identity hard blocker and Codex implementation limit were not applicable to this specific relocation. The original `EMBRACO-2` history and old KK2 binding record are retained; the old binding is soft-unbound, KK1 is actively bound and read-only polling is verified (13 targets, 26/26 cycles, 0 communication failures). No source implementation or new bus-scoped controller ID was introduced.

**Residual (separate follow-up):** 9 Embraco metrics including temperature have quality `unknown` and must not be shown as valid live measurements; one FTDI USB disconnect and intermittent FC03 preflight timeout was observed; post-activation restart/offline persistence and authenticated browser acceptance remain unverified. Docker/physical-LAN CIDR overlap (#1399/#1409) is unchanged. No further site-cutover authorization is implied.

## Issue #1603 — temperature °C hardware-calibration/release gate (2026-11-19T13:55:59Z)

The Raspberry Pi currently receives read-only FC03 raw cabinet/evaporator registers from `EMBRACO-2` bound to KK1, but `EMBRACO_TEMPERATURE_SCALE` is unset. Sensor values in `telemetry_latest` are `unknown` / `NULL`; the scale (possible x0.01) has **NOT** been correlated against contemporaneous controller display or independent temperature evidence. Do not apply guessed coefficient, falsify quality or show raw register counts as °C. The source-only probe graphs intentionally mark raw counts as `not °C`; CSV retains raw and semantic quality. Confirm both probe HMI values and sensor assignment before authorizing protected offline/site release of calibrated Celsius.

Software feature branch `feature/1603-embraco-probes-chart-export` for Issue #1603 is _not deployed_; GitHub CI and source review remain outstanding. No existing runtime services were changed for this issue. Unrelated Docker/LAN overlapping CIDR risk (#1399/#1409) persists. Historical KK2 samples must remain preserved and excluded from KK1 post-bind graphs.
