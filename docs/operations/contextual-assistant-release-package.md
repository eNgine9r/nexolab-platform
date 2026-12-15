# Contextual AI Assistant release package (E11: #2440, #2441, #2442, AI-06)

Status on 2026-12-15: **prepared, awaiting the owner's approval.** Nothing is deployed. The agent runs the steps below through the Operator Broker only after the owner approves this exact artifact in words.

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
- **Kept unchanged.** The operator profile (#2451, live since #2452) and the compact navigation (#2459, live since #2460) are in this build as they are live now. The live source `052e4b49` is an ancestor of `main`, so nothing live is dropped.
- **Not in this release.** The ISO 23953 door journal and opening programme (#2465, #2468, #2470, #2473) are reverted in the release source:
  - they wait for their own site gate (#2464);
  - they need a backend newer than the deployed one.

## Candidate

| Item               | Value                                                                                                                                                                                                                                                                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source             | `ddcabca8f787a1ac43fb7da763dfa9cf7a06367b` on `release/2440-contextual-assistant`: `main` `3b26da3cbc205fd1e2374a15de32a929ea72b16f` (the #2447 merge) with the merges of #2473, #2470, #2468 and #2465 reverted, `.project` kept                                                                                                       |
| Source check       | Outside `.project` the tree equals pre-door `main` `769de714` plus exactly the 21 files #2447 changed, identical to the merge. No door file overlaps with #2447                                                                                                                                                                         |
| Evidence PR        | #2475 (draft, never merged). CI GREEN on the exact head, all 24 workflow runs: see «Release gate»                                                                                                                                                                                                                                       |
| Build              | Frontend Release Artifact run `49421895098` (`api_base_url=same-origin`, `websocket_url=same-origin`, `auth_provider=local`, `organization_id=00000000-0000-0000-0000-000000000001`, `assistant=on`, no `external_origin`)                                                                                                              |
| Artifact           | `nexolab-frontend-release-ddcabca8f787a1ac43fb7da763dfa9cf7a06367b-arm64` (artifact `16825053533`, 231,103,216 bytes, kept by GitHub until 2026-12-21), ZIP SHA-256 `d58b9b780dccc5da5db157b3367c85b9f057b34e4806441c1315ceeee830be7e`                                                                                                  |
| Build ID           | `2NNicSy7KUkftGUuPIiDc`                                                                                                                                                                                                                                                                                                                 |
| Verified on the Pi | ZIP SHA-256 equals GitHub's artifact digest; CRC OK; source matches; `linux/arm64`, Node 22.23.1; 12 of 12 internal checksums; public and runtime contracts same-origin, `external_https_stage=false`. The bundle has the «AI Асистент» strings and the assistant switch; the loopback runtime address appears only in two server files |

## Order with the staged doors release (#2471) — owner decision

Another release line is staged on the Pi but not switched.

- **What it is.** The approved door workspace (#2471): shared UI `f28456d8a1de909bc1d857d9a4df216c0b757858`, build `SG9lEGodrgerwVgLkp0rl`, ZIP `841ebb25…`. It comes with the backend window `75ceb465` → `d2f8a457`: seven migrations, critical-infra.
- **What it lacks.** It deliberately excludes the assistant work.
- **What this package lacks.** It deliberately excludes the door work.
- **Why the order matters.** Both replace the same live UI `052e4b49`. Whichever is activated second would remove the other's features until a combined UI is built.
- **Recommendation.**
  1. Activate this assistant UI now. It needs no backend change.
  2. When the doors backend window has been executed and verified, build one combined UI from `main`: assistant plus doors, on the new backend.
  3. Switch the frontend to that combined UI, instead of `f28456d8`.
- **Owner decision.** Confirm this order, or say that the doors release goes first. In that case this package is rebuilt on top of the doors line before activation.

## Compatibility with the deployed backend `75ceb465`

The backend is unchanged. `docker.containers` shows `telemetry-service:recovery-75ceb4654afb`, healthy.

- **Reads.** The assistant reads only through the existing Telemetry API, with the operator's own session. The API clients in `src/lib` are unchanged from the live build.
  - latest values and raw history (`/api/v1/telemetry/latest`, `/api/v1/telemetry/history`): at most 1000 rows per page and 125,000 rows per answer;
  - the statistics fallback of #2423: `75ceb465` answers `/api/v1/telemetry/history/aggregate` with 404, and the statistics then come from the raw history, with the same result. This path is already in the live build;
  - the circuit derived values (`/api/v1/refrigeration/circuits/{id}/derived`, `observation_at` and `metric`), at evenly spaced moments for a period;
  - the equipment structural snapshot and sensor bindings, and the session.
- **Counts.** The new count tool pages the same raw history. No new endpoint is used.
- **Model status and explanation.** These go through the frontend's own same-origin routes (`/api/assistant/runtime`, `/api/assistant/explain`), which reach the AI runtime only over loopback.
  - No runtime is installed, so the status reads «без мовної моделі».
  - The explanation reports that it is unavailable.
- **Not offered.** The door features that need new session endpoints are excluded.

## Offline

- No new package, lockfile change, CDN, font or external origin. The only address added to `src` is the loopback runtime `http://127.0.0.1:8095`.
- The runtime contract is same-origin with `external_https_stage=false`.
- The model status and explanation routes refuse a runtime address that is not loopback.
- CI on the exact head passed «Build, load and prove disconnected runtime» and «Gateway tests and offline runtime».
- Unverified until the operator checks it: work without WAN on the installation (A6).

## Release gate (ADR 0014)

`scripts/classify-release-gate.py --component frontend --from 052e4b49 --to ddcabca8 --backend-deployed 75ceb465`:

- **Category `frontend`.** 49 frontend paths, 18 no-runtime paths, 4 paths not shipped in the frontend, none unclassified.
- **CI GREEN on the exact head** (`ddcabca8`, PR #2475). The first attempt of «Committed-receipt end-to-end acceptance» failed only its runner throughput gate: every correctness assertion passed, and catch-up reached 40.65 rows/s against a 50 rows/s gate. Recent `main` runs measured 61–103 rows/s. The services under test are identical to `main` `4863e1de`, which passed; the only difference is `door_stand.py`, which nothing imports. The re-run passed at 54.97 rows/s, and the re-run NEXOLAB Merge Gate passed after it. Final state: all 24 workflow runs on the head succeeded (41 checks passed, 3 skipped, none failed), including Offline Bundle (run `49421884829`) and CI (run `49421884716`).
- **Verified artifact.** See «Candidate». The runtime identity is checked after the switch.
- **Rollback.** The previous artifact is present and its identity is recorded (see «Rollback»).
- **Compatibility.** The backend changed after `75ceb465` on `main`, but this frontend reads nothing the deployed backend lacks. The one missing endpoint (the aggregate) shows as unavailable and falls back, never as an error or empty data.

## Resource impact

- Fast Mode runs in the operator's browser. On the Pi it adds only the Telemetry API reads described above.
- The AI runtime and the Resource Governor are not installed or changed.
- Before the switch (2026-12-15, broker receipts 1199 and 1200): free space 35 GiB, memory available 1297 MiB, load 1.35 / 1.00 / 0.70, 50.2 °C, `throttled=0x0`, no failed units; telemetry service, device agent and MQTT healthy.
- `:443` space rule: free minus the unpacked release (≈ 0.58 GiB) and the broker's root copy of the ZIP (≈ 0.21 GiB) must stay at or above 20 GiB. At 35 GiB free that leaves about 14 GiB of margin.

## Steps (the agent runs them through the Operator Broker after the owner's approval in words)

1. The ZIP is staged as `~/operator-inbox/d58b9b780dccc5da5db157b3367c85b9f057b34e4806441c1315ceeee830be7e.zip`, mode 444, SHA-256 re-checked after staging.
2. `deploy.https-frontend phase=prepare artifact_sha256=d58b9b780dccc5da5db157b3367c85b9f057b34e4806441c1315ceeee830be7e expect_source=ddcabca8f787a1ac43fb7da763dfa9cf7a06367b expect_build=2NNicSy7KUkftGUuPIiDc`. It expects `HTTPS_FRONTEND_PREPARE_PASS`.
3. `deploy.https-frontend phase=execute` with the same arguments and `expect_current_source=052e4b498cb82937cd02be48e9070bd4e621ddbb expect_current_build=tPrfbFJF51dWu7K69_eRA`. It expects `HTTPS_FRONTEND_GREEN`; a failed check rolls back by itself. The LAN gateway serves the same `:3105` service, so this one switch covers LAN and `:443`, as for #2452 and #2460.
4. Agent checks:
   - the LAN gateway and `:3105` report `ddcabca8` / `2NNicSy7KUkftGUuPIiDc`;
   - pages 200 (`/`, `/login`, `/live`, `/assistant`, `/settings`, a chunk);
   - API without a session 401; WebSocket `/api/v1/telemetry/live` 101;
   - the public link redirects to sign-in;
   - space, memory, load, temperature and container health against the baseline.

## Rollback

- **Automatic.** `execute` rolls back by itself on a failed check.
- **Manual.** `deploy.https-frontend phase=rollback expect_current_source=ddcabca8f787a1ac43fb7da763dfa9cf7a06367b expect_current_build=2NNicSy7KUkftGUuPIiDc` returns LAN and `:443` to `052e4b49` / `tPrfbFJF51dWu7K69_eRA`. Its ZIP `2182893eade810cecd74c219d313d5f1791f6fdbd75dd6174c4bff1e02346d3b` is in the inbox, and its release is the one serving now.
- **Nothing else to undo.** No backend, database, agent or hardware state changes.

## Acceptance on the installation (operator, after the switch)

On a cabinet page with live readings, open «AI Асистент» from the top bar and check:

1. The panel names the page's cabinet and period as context, and says it works without a language model.
2. «Скільки замірів було за 24 години і з них температура була вище 5 °C?»: the total and the matching readings per sensor, the condition «t > 5 °C», the period and the coverage.
3. «А вчора?»: the same condition over yesterday (local calendar day).
4. «Скільки замірів з температурою між 2 і 4 °C за 6 годин?»: an inclusive range, 2 ≤ t ≤ 4 °C.
5. «Скільки замірів вище 5 °C, коли двері відчинені?»: refused (operating state), with no number.
6. «Перегрів за добу»: superheat over the last 24 hours with its source.
7. «Яка зараз температура?» on another page: the context follows the page.

The release parser was run on questions 2–7 before packaging. Questions 2, 3, 4 and 6 give the plans described, question 5 is refused with the operating-state reason, and question 7 is a current-readings plan. Whether the context follows the page (1 and 7) is checked only in the browser.

Pass: every number matches the cabinet's chart for the same period, and nothing is invented. Unverified until the operator runs these: real-browser and phone evidence, and work without WAN (A6).

### Known limitation

A count that names only the unit, without «температура», asks which value to count instead of counting. Examples: «Скільки замірів між 2 і 4 °C за 6 годин?» and «… за останні 6 годин?». No number is guessed. Backlog #2476, not a blocker.

## Local language model (#2442, AI-03c #2461) — separate owner decision

- **No configuration passes the Pi's limits, and no model is accepted.** The limits are unchanged: `CPUQuota=100%`, `MemoryHigh=900M`, `MemoryMax=1024M`, `MemorySwapMax=0`, 512 MiB reserve.
  - Qwen3-1.7B Q3_K_M keeps every number (100 % fidelity without limits), but needs about 1077 MiB. Under the limits it ran at about 1 token/s and timed out on 7–8 of 19 requests.
  - UD-IQ2_M is the only file that fits. It gives false «no data» answers, and only 73.7 % of the required numbers are present.
- **Fast Engineering Mode stays the assistant on the Pi.** Nothing was downloaded to the Pi.
- **Option for a separate decision:** an inference node on the laboratory LAN running Qwen3-1.7B Q3_K_M (`docs/operations/ai-runtime/lan-inference-option.md`). It needs the owner's hardware, network and model-provenance decisions, then acceptance on the node itself. It is not part of this package.
