# UI redesign release candidate: preparation and rollback plan (#1950, #1877)

A frontend-only consolidated release (LAN `:3000`, Tailscale `:8443`/`:8444`, protected HTTPS `:443`) of the UI redesign merged since production `c3420ffc` / `3ac0322f`. The backend, the Device Agent, the database and the acquisition stay untouched and stay gated by DR #1428. No Modbus write is involved.

**Status (2026-12-09): plan prepared, release not built and not deployed.** The LAN step is blocked by SSD space (see _Release gates_). The final source SHA is chosen when the open acceptance work is merged.

## What is verified today, and how

| Fact                                | Value                                                                                                                                                 | Source                                                                                                                          |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| LAN live                            | `c3420ffc309a92be5902be347f5e3465b1d4c10d`, build `Dq1nFrHbUe0hDQB-ugeio`                                                                             | `GET http://172.18.48.66:3000/api/runtime-identity`, read 2026-12-09                                                            |
| `:443` live                         | `3ac0322f7cd963d2c7b353a994d9cd4b2efd8e58`, build `itY9N5vVN13BEyDityWd-`                                                                             | `GET http://127.0.0.1:3105/api/runtime-identity`, read 2026-12-09                                                               |
| LAN rollback target after this step | `c3420ffc` (image `nexolab/dashboard:wp2c-stage2-c3420ffc309a-arm64`, present and used by the running container)                                      | broker `docker.containers`, `docker.images`                                                                                     |
| `:443` rollback target after it     | `3ac0322f` (top of the release stack; `c3420ffc` is below it)                                                                                         | broker `storage.inbox-report` (stack positions 1 and 2)                                                                         |
| Broker                              | 1.19.0; `deploy.lan-frontend` (`prepare`, `execute`, `rollback`), `deploy.https-frontend` (`prepare`, `execute`, `rollback`, `recover`)               | `broker.list`                                                                                                                   |
| Standing grant                      | `frontend-release`, active until 2027-01-01, 12 switches per rolling 24 h, 0 used; covers both deploy operations and `storage.cleanup-regenerable`    | `broker.grants`                                                                                                                 |
| LAN space rule                      | 23 GiB (20 GiB reserve + 3 GiB build) + 0.25 GiB margin + the extracted artifact + the root copy of the ZIP ≈ **23.67 GiB** with the ZIP in the inbox | `LAN_BUILD_FREE_BYTES`, `lan_prepare_space_check` in `nexolab-operator-broker.py`; `common_checks` in `wp2c-stage2-frontend.py` |
| `:443` space rule                   | free − unpacked release (≈ 0.58 GiB) ≥ 20 GiB, checked after the broker has copied the ZIP into its root staging (≈ 0.21 GiB more)                    | `MIN_FREE_BYTES` in `nexolab-https-frontend-release.py`; `stage_artifact` in `nexolab-operator-broker.py`                       |
| Free space                          | 21 806 923 776 bytes = 20.31 GiB at 15:05 UTC, after the two approved removals of the first owner step (1.11 GiB)                                     | `df`; broker receipts 888, 889                                                                                                  |
| Growth                              | 0.45 GiB per day (PostgreSQL measurements; deletion is off until DR #1428)                                                                            | broker `telemetry.storage-report`, 3 snapshots over 190.5 h                                                                     |

The same procedure deployed `c3420ffc` and `3ac0322f` (Operator Broker receipts 745–748 and 755). Nothing in this plan was executed against production today; every source above is a read.

## Release gates

| Gate            | State on 2026-12-09                                                                                                                                                                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Source          | **Fixed on 2026-12-09:** `8a162f49ca1e553079e6f7bf50d64e9fe6d8e147` (`main` after #2215), required checks GREEN. It replaces the candidates `4ac8eca0` and `beb3665c`, built earlier the same day, after one more frontend change (#2215, the network search wording). A later frontend change means a new candidate and a new build |
| Acceptance      | Open. The release is on the Raspberry Pi since 2026-12-10 (see «Release executed»); A6 without WAN and the technician scenarios are the remaining site checks                                                                                                                                                                        |
| Artifacts       | **Built and verified on 2026-12-09** (see «Release candidate» below); GitHub keeps them until 2026-12-16                                                                                                                                                                                                                             |
| SSD, LAN        | **Passed on 2026-12-10:** 23.90 GiB before the LAN ZIP was downloaded, 23.69 GiB with it staged; the broker's check needed 25 421 607 836 B and found 25 435 947 008 B                                                                                                                                                               |
| SSD, `:443`     | **Passed on 2026-12-10:** 22.41 GiB with its ZIP in the inbox; about 20.79 GiB were needed                                                                                                                                                                                                                                           |
| Owner approvals | **Given on 2026-12-10** by the owner in the session: `storage.cleanup-regenerable` and the activation of `8a162f49`, the LAN first, then `:443`, with automatic rollback. Removal of anything (`storage.remove-*`) always needs its own approval                                                                                     |
| DR #1428        | Not affected: frontend only, no backend or Device Agent activation                                                                                                                                                                                                                                                                   |

## Release of `ce27c7ff` executed on 2026-12-11

Both interfaces run `ce27c7ff4069132436ae76c952e7df9ab10f0d0d`. The owner approved the activation on 2026-12-11; LAN first, `:443` after a successful LAN check. No rollback was needed.

| Time, UTC   | Step                                                                  | Receipt  | Result                                                                                                        |
| ----------- | --------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------- |
| 06:31       | owner package 6 applied by the owner                                  | —        | ten superseded build-input directories removed; two one-time approvals issued                                 |
| 06:37–06:38 | `storage.remove-images`, `storage.remove-workspaces` (owner-approved) | 973, 974 | image `wp2c-stage2-c3420ffc309a` (unreferenced) and `nexolab-1518-artifacts-3aaec39a` removed; 24.65 GiB free |
| 06:44–06:46 | `deploy.lan-frontend phase=prepare`                                   | 976      | `PREVIEW_GREEN`, rollback identity `13496544` verified, `STAGE2_CHECK_PASS NO_WRITES`; production unchanged   |
| 06:47       | `storage.cleanup-regenerable build_cache=all-unused`                  | —        | 21.01 → 23.15 GiB                                                                                             |
| 06:51       | `deploy.lan-frontend phase=execute`                                   | 980      | `STAGE2_FRONTEND_GREEN`; rollback identity `13496544` verified before the switch                              |
| 06:54–06:55 | `deploy.https-frontend phase=prepare`, then `phase=execute`           | 983, 984 | `HTTPS_FRONTEND_PREPARE_PASS`, `HTTPS_FRONTEND_GREEN`; 22.50 GiB free                                         |

Two calls were refused before they changed anything: the first LAN `prepare` (receipt 975) because the ZIP was not yet named by its digest in the inbox, and the first `:443` `prepare` (receipt 982) because `expect_current_*` belongs to `execute` only.

Read after the release, without credentials:

| Check                                                                 | Result                                                                                                 |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| LAN identity, `GET http://172.18.48.66:3000/api/runtime-identity`     | `ce27c7ff4069132436ae76c952e7df9ab10f0d0d`, build `WbQZ3lI3gD-0bA_qrpmvw`                              |
| `:443` identity, `GET http://127.0.0.1:3105/api/runtime-identity`     | `ce27c7ff4069132436ae76c952e7df9ab10f0d0d`, build `3NNd0NPEC4wprBm_V4JN7`                              |
| Containers before and after the LAN switch (`docker.containers`)      | only the dashboard changed its image and is `healthy`; every other container kept its image and uptime |
| LAN pages (11 routes) and `:443` upstream pages (root, sign-in, live) | HTTP 200                                                                                               |
| Public address                                                        | HTTP 302 to `/oauth2/start`; the gate answers `/ping` with 200 on `127.0.0.1:4180`                     |
| Telemetry service                                                     | `ready`, ingestion lag 0.12 s; the Device Agent keeps sampling                                         |
| Served bundles on both interfaces                                     | contain the new code: the «Поза роботою» passport note, the Overview strip, the explicit focus return  |

- **Rollback targets now:** LAN `13496544` / `aFeKNqyDVztv8ZgI9-5aj`, `:443` `13496544` / `y_Sh4-BApPSXvEN04KCLW`; `8a162f49` one step down. Calls as in «Rollback».
- **Not verified here:** everything that needs a signed-in person or the site — section 13 of `docs/operations/redesign-site-checks-2026-12.md` and the open sections of that sheet.
- **«Поза роботою»:** the passport names the mode as unavailable; the backend (PR #2241) is not merged or activated.

## Candidate record: `ce27c7ff` (prepared 2026-12-11, released the same day)

Released the same day (section above). Built from `ce27c7ff4069132436ae76c952e7df9ab10f0d0d` (`main` after #2256; CI on that commit is GREEN) by «Frontend Release Artifact», run 48684570964. GitHub keeps the artifacts until 2026-12-18. It replaces the candidates `284ff067` (run 48671984847) and `5785f55d` (run 48678724288), which were verified the same way and never released: two fixes of the keyboard focus on the Overview were merged before the space for a release was there.

| Artifact | GitHub artifact | Build id                | SHA-256 of the ZIP                                                 | Public contract             |
| -------- | --------------- | ----------------------- | ------------------------------------------------------------------ | --------------------------- |
| LAN      | 16473714426     | `WbQZ3lI3gD-0bA_qrpmvw` | `164b3cf071ba70130a89826ba43f287e98618fae554857afbb447fb503d0e54c` | `PASS`, same-origin         |
| `:443`   | 16472339761     | `3NNd0NPEC4wprBm_V4JN7` | `20d6d3c348e0c2e660152be76332b7f539673f8e835984900db929b6a27c5467` | `PASS`, the external origin |

- **Verified** on the development host, one ZIP at a time, without unpacking: file digest equals the GitHub digest, CRC, source commit, inner checksums, contracts. The copies were removed.
- **What it adds to the live `13496544`:** the Overview power card for commissioned meters (#2235, PR #2238); the frontend of «Поза роботою» (#2239, PR #2243); «Енергомоніторинг» no longer opens in «Помилка телеметрії» when the meter list arrives during startup (#2247, PR #2248); text typed into «Пошук» on «Графіки» right after the page opens is no longer lost (#2249, PR #2250); closing the sensor dialog of the Overview returns keyboard focus to its opener explicitly (#2252, PR #2253); a layout change between wide and one column keeps the keyboard focus inside a module (#2255, PR #2256).
- **What it does not do:** «Поза роботою» stays unavailable on the installation. The deadline is stored by the Telemetry Service (PR #2241, not merged; activation behind DR #1428). With this frontend the equipment passport names the mode as unavailable and no flag is paused.
- **What it replaces:** LAN `13496544` / `aFeKNqyDVztv8ZgI9-5aj`, `:443` `13496544` / `y_Sh4-BApPSXvEN04KCLW`. After the release these become the rollback targets; `8a162f49` moves one step down.
- **Calls:** as in «Execution», with `expect_current_source=13496544e11e99289a89f6b1247d3fbfef8537de`, `expect_current_build=aFeKNqyDVztv8ZgI9-5aj` for the LAN and `expect_current_build=y_Sh4-BApPSXvEN04KCLW` for `:443`; `storage.cleanup-regenerable build_cache=all-unused` between the LAN `prepare` and `execute`.
- **Space:** 21.58 GiB free on 2026-12-11; the LAN `prepare` needs 23.88 GiB before its ZIP. Owner package 6 (`owner-package-release-space-6-20261211.sh`) frees the difference; it has not been run.
- **Approval:** the production activation needs the owner's approval for this candidate. Not requested for execution before the space is there.
- **Checks after it:** section 10 of `docs/operations/redesign-site-checks-2026-12.md`, plus: the Overview power card shows the commissioned meter's live power; «Енергомоніторинг» opens with its meters on a cold load; a search typed on «Графіки» at once stays; after `Escape` in «Датчики на графіку Огляду» the focus is on the control that opened it; with a control of a module focused, narrowing and widening the window keeps the focus on it; the equipment passport names «Поза роботою» as unavailable.

## Release of `13496544` executed on 2026-12-10 (personal Overview, #2224)

Both interfaces run `13496544e11e99289a89f6b1247d3fbfef8537de`. The owner confirmed the activation: the LAN first, `:443` after a successful check, the standard automatic rollback on a failed check. No rollback was needed.

| Time, UTC   | Step                                                 | Receipt | Result                                                                                                            |
| ----------- | ---------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------- |
| 18:20–18:23 | `deploy.lan-frontend phase=prepare`                  | 947     | `PREVIEW_IDENTITY_VERIFIED`, `PREVIEW_GREEN`, `STAGE2_CHECK_PASS NO_WRITES`; production unchanged; 20.31 GiB free |
| 18:24       | `storage.cleanup-regenerable build_cache=all-unused` | 948     | the build cache returned before the switch; 22.51 GiB free                                                        |
| 19:28       | `deploy.lan-frontend phase=execute`                  | 953     | `STAGE2_FRONTEND_GREEN`; rollback identity `8a162f49` verified before the switch                                  |
| 19:36       | `:443` ZIP `4b970ec0…` verified again and staged     | —       | digest, source, 12 checksums, external-origin contract; 22.48 GiB free before staging                             |
| 19:37       | `deploy.https-frontend phase=prepare`                | 955     | `HTTPS_FRONTEND_PREPARE_PASS`; production unchanged; 21.63 GiB free                                               |
| 19:37       | `deploy.https-frontend phase=execute`                | 956     | `HTTPS_FRONTEND_GREEN`                                                                                            |

Read after the release, without credentials:

| Check                                                                                                                             | Result                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| LAN identity, `GET http://172.18.48.66:3000/api/runtime-identity`                                                                 | `13496544e11e99289a89f6b1247d3fbfef8537de`, build `aFeKNqyDVztv8ZgI9-5aj`                                            |
| `:443` identity, `GET http://127.0.0.1:3105/api/runtime-identity`                                                                 | `13496544e11e99289a89f6b1247d3fbfef8537de`, build `y_Sh4-BApPSXvEN04KCLW`                                            |
| Containers before and after the LAN switch (`docker.containers`)                                                                  | 13 running; only the dashboard changed its image; it is `healthy`; every other container kept its image and uptime   |
| LAN pages (the root, sign-in, live data, equipment, alerts, sessions, settings, refrigeration, energy, cameras, layouts, reports) | HTTP 200                                                                                                             |
| `:443` upstream pages (the root, sign-in, live data)                                                                              | HTTP 200                                                                                                             |
| Public address                                                                                                                    | HTTP 302 to the sign-in gate; the gate answers `/ping` with 200                                                      |
| Telemetry service                                                                                                                 | `ready`; a reading was stored within a second of each check; the Device Agent keeps sampling                         |
| Served bundles on both interfaces                                                                                                 | contain the Overview customisation code (the customise control, the module catalogue, the layout storage key)        |
| Rollback targets (`storage.inbox-report`)                                                                                         | LAN: `8a162f49` (`lan_rollback_target`, image and archived stage present); `:443`: `8a162f49` is second in the stack |
| Switches in the rolling 24 h                                                                                                      | 4 of 12                                                                                                              |
| Free space                                                                                                                        | 21.84 GiB                                                                                                            |

Rollback, if ever needed: `deploy.lan-frontend phase=rollback expect_current_source=13496544e11e99289a89f6b1247d3fbfef8537de expect_current_build=aFeKNqyDVztv8ZgI9-5aj` and `deploy.https-frontend phase=rollback` with the live `:443` identity (`13496544…` / `y_Sh4-BApPSXvEN04KCLW`).

Not checked by the agent: the personal Overview as a signed-in person sees it (section 10 of `docs/operations/redesign-site-checks-2026-12.md`), and the Tailscale gateway on `:8443`/`:8444`, which the development session cannot reach (the release tool checks the gateway itself).

## Candidate record: `13496544` (personal Overview, #2224)

Prepared on 2026-12-10 and released the same day (section above). It carries the module catalogue of the Overview (PR #2225) on top of the release that is live.

| Artifact | GitHub artifact | Build id                | SHA-256 of the ZIP                                                 | Public contract             |
| -------- | --------------- | ----------------------- | ------------------------------------------------------------------ | --------------------------- |
| LAN      | 16403206056     | `aFeKNqyDVztv8ZgI9-5aj` | `5cef6e1e01ea23840aa57d0c6921ab501d55b1b06ea49b5a5b4173dc43493304` | `PASS`, same-origin         |
| `:443`   | 16401332590     | `y_Sh4-BApPSXvEN04KCLW` | `4b970ec082444e7edc0cb460bc89e7f38e8ccc7aba98b82ff7112ed7a70fddab` | `PASS`, the external origin |

- **Source:** `13496544e11e99289a89f6b1247d3fbfef8537de` (`main` after #2225); CI on that commit is GREEN. Built by «Frontend Release Artifact», run 48537601723. GitHub keeps the artifacts until 2026-12-17.
- **Verified** on the development host, one ZIP at a time, in memory: file digest equals the GitHub digest, CRC, source commit, 12 internal checksums, contracts. The copies were removed.
- **What it replaces:** LAN `8a162f49` / `HDirBYhj0ty9jq10RZJGQ`, `:443` `8a162f49` / `P1HmAuSdfiMPg9ZUGUtH1`. After the release these become the rollback targets; `c3420ffc` and `3ac0322f` move one step down.
- **Calls:** the same as in «Execution», with `expect_current_source=8a162f49ca1e553079e6f7bf50d64e9fe6d8e147`, `expect_current_build=HDirBYhj0ty9jq10RZJGQ` for the LAN and `expect_current_build=P1HmAuSdfiMPg9ZUGUtH1` for `:443`. Learned on 2026-12-10: run `storage.cleanup-regenerable build_cache=all-unused` between the LAN `prepare` and `execute` — the build left 20.27 GiB free and the switch does not build.
- **LAN prepared, not switched (2026-12-10, 18:23 UTC).** On the owner's instruction, `deploy.lan-frontend phase=prepare` ran for the LAN ZIP with the live identity `8a162f49` / `HDirBYhj0ty9jq10RZJGQ` (receipt 947): `PREVIEW_IDENTITY_VERIFIED 13496544e11e aFeKNqyDVztv8ZgI9-5aj`, `PREVIEW_GREEN`, `ROLLBACK_IDENTITY_VERIFIED 8a162f49ca1e`, `STAGE2_CHECK_PASS NO_WRITES`, `production_changed: false`. The stage of `8a162f49` is archived as the rollback stage. `execute` waits for the owner's separate confirmation.
- **Space:** 23.93 GiB before the LAN ZIP after the owner's own cleanup (old `node_modules` and two leftovers of the 1520 workspace), 23.74 GiB with the ZIP staged, 20.31 GiB after the build, **22.51 GiB** after `storage.cleanup-regenerable build_cache=all-unused` (receipt 948). The `:443` step needs about 21.00 GiB before its ZIP. Earlier the same day the Stage 2 image of `206c841f` went through the Broker after the owner's step 4 (receipt 934). Owner step 5 (`owner-package-release-space-5-20261210.sh`) was prepared for the gap and is not needed for this release; it was not run.
- **Longer term:** the `:443` release directory keeps every earlier release in its rollback stack (twelve entries, about 0.65 GiB each) and has no pruning. A limit on the depth of that stack is a product decision of the owner and needs a change of the release tool.
- **Approval:** the production activation needs the owner's approval for this candidate, as on 2026-12-10.
- **Checks after it:** section 10 of `docs/operations/redesign-site-checks-2026-12.md`.

## Release executed on 2026-12-10

Both interfaces run `8a162f49ca1e553079e6f7bf50d64e9fe6d8e147`. No rollback was needed. Every step below is one Operator Broker call; the tables above this section describe the state before the release.

| Time, UTC   | Step                                                 | Receipt | Result                                                                                                                 |
| ----------- | ---------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------- |
| 07:51       | `storage.cleanup-regenerable build_cache=all-unused` | 903     | 57.9 MB of archived journal; free 23.90 GiB — the 23.88 GiB gate reached                                               |
| 07:54       | LAN ZIP `88415ad8…` verified again and staged        | —       | digest, CRC, source, 12 checksums, same-origin contract; 23.69 GiB free with the ZIP staged                            |
| 07:55–07:57 | `deploy.lan-frontend phase=prepare`                  | 904     | `STAGE_VERIFIED`, `PREVIEW_GREEN`, `STAGE2_CHECK_PASS NO_WRITES`; production unchanged; 20.27 GiB free after the build |
| 07:57       | `storage.cleanup-regenerable build_cache=all-unused` | 907     | the build cache of the step above returned before the switch (the switch does not build); 22.41 GiB free               |
| 07:58       | `deploy.lan-frontend phase=execute`                  | 910     | `STAGE2_FRONTEND_GREEN`; rollback identity `c3420ffc` verified before the switch                                       |
| 08:02       | `:443` ZIP `fb7c23c9…` verified again and staged     | —       | digest, CRC, source, 12 checksums, external-origin contract                                                            |
| 08:02–08:03 | `deploy.https-frontend phase=prepare`                | 912     | `HTTPS_FRONTEND_PREPARE_PASS`; production unchanged                                                                    |
| 08:03       | `deploy.https-frontend phase=execute`                | 913     | `HTTPS_FRONTEND_GREEN`                                                                                                 |

Read after the release, without credentials:

| Check                                                                     | Result                                                                                                                                                                                                   |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LAN identity, `GET http://172.18.48.66:3000/api/runtime-identity`         | `8a162f49ca1e553079e6f7bf50d64e9fe6d8e147`, build `HDirBYhj0ty9jq10RZJGQ`                                                                                                                                |
| `:443` identity, `GET http://127.0.0.1:3105/api/runtime-identity`         | `8a162f49ca1e553079e6f7bf50d64e9fe6d8e147`, build `P1HmAuSdfiMPg9ZUGUtH1`                                                                                                                                |
| Containers before and after the LAN switch (`docker.containers`, 41 rows) | only the dashboard changed its image; it is `healthy`; every other container kept its image                                                                                                              |
| Pages `/`, `/login`, `/live`, `/equipment`, `/energy` on both interfaces  | HTTP 200                                                                                                                                                                                                 |
| Public address                                                            | HTTP 302 to the sign-in gate; the gate answers `/ping` with 200                                                                                                                                          |
| Telemetry service                                                         | `ready`; the last reading was stored within a second of the check; the Device Agent keeps sampling (its `degraded` state — one endpoint in cooldown — is the same as before the release and the restart) |
| Rollback targets (`storage.inbox-report`)                                 | LAN: `c3420ffc` (`lan_rollback_target`, image present); `:443`: `3ac0322f` is second in the release stack                                                                                                |
| Switches in the rolling 24 h                                              | 2 of 12                                                                                                                                                                                                  |
| Free space                                                                | 21.74 GiB                                                                                                                                                                                                |

Not checked by the agent: live readings as an operator sees them in the browser (it needs a signed-in person), and every row of «Checks after the release» that needs a technician, two operators, a phone, real meters or a disconnected WAN.

## Release candidate

Built by «Frontend Release Artifact», run 48430020719, from `8a162f49ca1e553079e6f7bf50d64e9fe6d8e147`.

| Artifact | GitHub artifact | Build id                | SHA-256 of the ZIP                                                 | Public contract             |
| -------- | --------------- | ----------------------- | ------------------------------------------------------------------ | --------------------------- |
| LAN      | 16347028368     | `HDirBYhj0ty9jq10RZJGQ` | `88415ad8c5e5119aee306346b35bdced11b5b0005224622d71854fd837ab77f2` | `PASS`, same-origin         |
| `:443`   | 16344689188     | `P1HmAuSdfiMPg9ZUGUtH1` | `fb7c23c93d3f50228053e28822c93cb6b2887a7a37c2b3491bec0ac908416225` | `PASS`, the external origin |

Checked on the development host on 2026-12-09, one ZIP at a time, read in memory and not unpacked: the SHA-256 of the downloaded file equals the GitHub artifact digest; the archive passes its CRC test; `frontend-source-sha.txt` names the commit above; all 12 entries of `frontend-artifact-sha256.txt` match; `frontend-public-contract.txt` and `frontend-runtime-contract.txt` say what the table says. The copies were removed after the check; nothing was placed in `~/operator-inbox` and the Operator Broker was not called. The artifacts expire on 2026-12-16; after that, or after any frontend change in `main`, steps 1–3 below are repeated.

## Preparation

1. **Fix the source.** `FINAL_SHA` is a `main` commit whose required checks are GREEN.
2. **Build both artifacts in CI** (no site contact):

   ```bash
   gh workflow run "Frontend Release Artifact" \
     -f source_ref="$FINAL_SHA" \
     -f api_base_url="same-origin" \
     -f websocket_url="same-origin" \
     -f auth_provider="local" \
     -f organization_id="00000000-0000-0000-0000-000000000001" \
     -f external_origin="https://nexolab-edge-01.tail7f9b04.ts.net"
   ```

   The LAN artifact must be same-origin (the Stage 2 tool refuses any other contract). Artifacts are kept by GitHub for 7 days.

3. **Verify the artifacts before they touch the Pi:** the SHA-256 of each ZIP equals the GitHub artifact digest; `frontend-public-contract.txt` says same-origin for the LAN ZIP and the Funnel origin for the HTTPS ZIP; the manifest names `FINAL_SHA` and a build id.
4. **Check space, then stage.** Download the LAN ZIP to `~/operator-inbox` only when the free space covers the LAN rule plus the ZIP (23.88 GiB). The HTTPS ZIP is downloaded after the LAN step, so the two do not add up. From 23.88 GiB the LAN step takes at most its ZIP, the root copy of it, the extracted artifact and a full dashboard image (about 2.3 GiB together, less with shared layers), which leaves the 21.00 GiB of the `:443` step; the space is read again before that step all the same.
5. **Read the live identities again** and stop if they differ from the table above.

## Execution

Order: LAN first, then `:443`, so all interfaces move together. Each line is one Operator Broker call; the broker runs the pinned tools and refuses on any mismatch.

1. `deploy.lan-frontend phase=prepare artifact_sha256=<LAN ZIP> expect_current_source=c3420ffc309a92be5902be347f5e3465b1d4c10d expect_current_build=Dq1nFrHbUe0hDQB-ugeio` — archives the Stage 2 workspace, stages and builds the image. The live dashboard is not touched.
2. `deploy.lan-frontend phase=execute` with the same arguments — switches the dashboard container and verifies it. Any failure after the switch, including less than 20 GiB free, makes the tool restore `c3420ffc` and verify it (`STAGE2_ROLLED_BACK_VERIFIED`).
3. Check the LAN: `/api/runtime-identity` reports `FINAL_SHA` and the new build; `docker.containers` shows the dashboard healthy and every other container with its previous image and uptime.
4. `storage.cleanup-regenerable build_cache=all-unused` (standing grant) returns the build cache of step 1.
5. Read the free space again: the `:443` step needs about 21.00 GiB before its ZIP is downloaded (see _Release gates_). If the LAN build left less, stop here with the LAN on the new release and `:443` on `3ac0322f`, record it, and free space first — the interfaces then differ until the step is repeated. Otherwise download the HTTPS ZIP and run `deploy.https-frontend phase=prepare artifact_sha256=<HTTPS ZIP> expect_source=<FINAL_SHA> expect_build=<HTTPS build>` — the artifact and its expected identity only; the broker rejects the live identity in this phase (`unexpected_argument`).
6. `deploy.https-frontend phase=execute artifact_sha256=<HTTPS ZIP> expect_source=<FINAL_SHA> expect_build=<HTTPS build> expect_current_source=3ac0322f7cd963d2c7b353a994d9cd4b2efd8e58 expect_current_build=itY9N5vVN13BEyDityWd-` — the same artifact plus the live identity it replaces. The tool verifies the identity on `:3105` and the OAuth gate and restores `3ac0322f` by itself when the verification fails.
7. Check `:443`: `/api/runtime-identity` on `127.0.0.1:3105` reports `FINAL_SHA` and the HTTPS build.

## Rollback

| Interface             | Automatic                                                              | Manual                                                                                                                                                                                                                   | Returns to                           |
| --------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------ |
| LAN, `:8443`, `:8444` | any failure after the switch inside `execute`                          | `deploy.lan-frontend phase=rollback expect_current_source=c3420ffc… expect_current_build=Dq1nFrHbUe0hDQB-ugeio` (the identity to return to)                                                                              | `c3420ffc` / `Dq1nFrHbUe0hDQB-ugeio` |
| `:443`                | a failed verification inside `execute` (verified restore of the stack) | `deploy.https-frontend phase=rollback expect_current_source=<FINAL_SHA> expect_current_build=<HTTPS build>` (the identity that is live then, no artifact); `phase=recover` when the recorded stack and the disk disagree | `3ac0322f` / `itY9N5vVN13BEyDityWd-` |

- The rollback needs no database or schema step: the release changes only the dashboard image and the HTTPS release directory.
- Roll back when an identity does not match, a page of the first-window scenarios does not load, live readings stop arriving in the browser while the backend is healthy, or the free space falls under 20 GiB after the switch.
- The rollback image `c3420ffc` and the HTTPS release `3ac0322f` are never part of a space cleanup before this release is verified. The grant allows 12 production switches (`execute`) per 24 h; this release uses two, and rollback and recover are not counted.
- After a rollback the LAN and `:443` identities are read again and recorded with the broker receipts.
- `HARD_BLOCKER_ROLLBACK_UNVERIFIED` from the LAN tool, or a `:443` restore that does not verify, stops the release: nothing else is tried and the owner is called with the report path.

## Checks after the release

On the installation, recorded in the acceptance matrix with the date and who performed them:

| Check                                                                                                               | Needs                                                      |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Versions on the LAN and `:443` equal `FINAL_SHA`                                                                    | agent, read-only                                           |
| Live readings of real sensors on the Overview; a stopped channel becomes «Застаріло», never a current value or zero | agent with the browser of the dev session, or a technician |
| A6 without WAN: the LAN client keeps working, the state is named in operator words, readings recover                | the owner or a technician disconnects the WAN uplink       |
| A1, A2, A7: first window on the laboratory PC and a phone                                                           | a technician                                               |
| A10: a sensor placed and moved by touch on a real phone; two operators on one scheme (#2173)                        | two people on the installation                             |
| `/energy` with the real meters; alerts with a real deviation                                                        | a technician; no simulated data is presented as real       |

Disconnecting the WAN is a physical or network action and is agreed separately. Simulated or CI results are never recorded as a site check.

The step-by-step sheet for the people who perform these checks is `docs/operations/redesign-site-checks-2026-12.md` (Ukrainian).

## Not covered

- Space for the LAN step; it depends on the owner decision in #1877.
- The growth of the measurement store (#1551, gated by DR #1428).
- Backend and Device Agent activation (DR #1428).
