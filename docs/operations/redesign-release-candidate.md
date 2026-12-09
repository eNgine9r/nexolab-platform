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
| Acceptance      | Open. Bench evidence per scenario is in `docs/audits/nexolab-ui-redesign-acceptance-2026-12-05.md`; A6 without WAN and the Raspberry Pi and technician scenarios can only pass after this step                                                                                                                                       |
| Artifacts       | **Built and verified on 2026-12-09** (see «Release candidate» below); GitHub keeps them until 2026-12-16                                                                                                                                                                                                                             |
| SSD, LAN        | **Blocked.** 21.18 GiB free at 23:35 UTC on 2026-12-09; 23.67 GiB needed with the LAN ZIP staged (23.88 GiB before it is downloaded): 2.70 GiB short. Sources and the second owner step: #1877, comment «2026-12-09 (4)»                                                                                                             |
| SSD, `:443`     | Needs about 20.79 GiB with its ZIP in the inbox: the 20 GiB reserve, the unpacked release (≈ 0.58 GiB) and the broker's own verified copy of the ZIP (≈ 0.21 GiB). About 21.00 GiB before the ZIP is downloaded                                                                                                                      |
| Owner approvals | The two deploy operations are covered by the standing grant. Removal of anything (`storage.remove-*`) always needs its own approval                                                                                                                                                                                                  |
| DR #1428        | Not affected: frontend only, no backend or Device Agent activation                                                                                                                                                                                                                                                                   |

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

## Not covered

- Space for the LAN step; it depends on the owner decision in #1877.
- The growth of the measurement store (#1551, gated by DR #1428).
- Backend and Device Agent activation (DR #1428).
