# AI Lite activation package: «AI Асистент» in Fast Engineering Mode (AI-11, #2288)

Status on 2026-12-14: **deployed.** The owner approved this exact artifact in words. It went live on LAN and `:443` through the Operator Broker 1.20.1 (prepare receipt 1165, execute receipt 1166, `HTTPS_FRONTEND_GREEN`), and the post-checks passed. Operator acceptance on the installation (below) is pending.

## What changes for the operator

- **New menu item.** The main menu gets «AI Асистент» (`/assistant`).
- **New cabinet entry point.** Every cabinet gets «Запитати AI».
- **Answers.** Questions in Ukrainian are answered by **Fast Engineering Mode**:
  - deterministic parsing and calculation;
  - no language model;
  - reading through the existing Telemetry API with the operator's own session.
- **What every answer carries.** Each answer gives values with units, the period, the source and the data quality. It never invents a number: a value that cannot be read is said to be unavailable.
- **No model.** None runs on the Pi; the page shows «локальна модель не налаштована». Every model tried so far was rejected for the Pi in AI-03 (#2280).

The same frontend serves LAN and `:443` (ADR 0013), so both entrances get the assistant together. The main link stays `https://nexolab-edge-01.tail7f9b04.ts.net/`.

## Candidate

| Item             | Value                                                                                                                                                                                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source           | `main` `f896f8b20d0faef8e3a1c1d5327a07d3802cffba`                                                                                                                                                                                                                                                                   |
| Build            | Frontend Release Artifact run `49157771032` («… assistant=on»)                                                                                                                                                                                                                                                      |
| Build inputs     | `api_base_url=same-origin`, `websocket_url=same-origin`, `auth_provider=local`, `assistant=on`, no `external_origin`                                                                                                                                                                                                |
| Artifact         | `nexolab-frontend-release-f896f8b20d0faef8e3a1c1d5327a07d3802cffba-arm64` (artifact 16694527623, 232.7 MB), ZIP SHA-256 `d6cb02fc3e4e6085d99591339a53f90ac9e609585dbbbfe1c219757add3162b9` (equals the GitHub digest)                                                                                               |
| Build ID         | `DAzOp9KloHNSRkmgqe5Ox`                                                                                                                                                                                                                                                                                             |
| CI               | `main` run 49157719557 GREEN on the exact head                                                                                                                                                                                                                                                                      |
| Verified locally | ZIP digest and CRC, all 12 internal checksums, `linux/arm64`, Node 22.23.1, runtime contract same-origin / local / `external_https_stage=false`, public contract `PASS` (`no-absolute-host-origin`), source and build ID; the compiled client chunks carry `assistantEnabled(e="on")` and the rule-based conclusion |

**Changes since the live frontend `42cb3a3a`** (only frontend code ships):

- **AI Lite:**
  - defrost cycles (#2403);
  - energy (#2421), which needs the new backend;
  - statistics on the current backend (#2423);
  - the build switch (#2424);
  - the rule-based engineering conclusion (#2426).
- **Sign-in:**
  - the redesigned login page (#2379, #2381);
  - the opt-in Google entry for named users, on its own page `/login/google` (#2371, #2386), which reports «вимкнено» while the backend does not offer it;
  - private session renewal (#2396).

## What works on the deployed backend `75ceb465`

| Question (examples)                                                | On `75ceb465` now                                                                                                                                                                                                                                | After the backend release (`0c784d15`) |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| «Яка зараз температура у вітрині К.115?»                           | yes (`telemetry/latest`)                                                                                                                                                                                                                         | yes                                    |
| «Мінімальна, максимальна, середня температура за добу», «розкид»   | yes: raw history, server algorithm ported (#2423), at most 125 000 readings per answer                                                                                                                                                           | yes, aggregated history                |
| «Порівняй температуру сьогодні і вчора»                            | yes (raw history)                                                                                                                                                                                                                                | yes                                    |
| «Побудуй графік температури за 6 годин»                            | yes (raw history, ≤ 240 points)                                                                                                                                                                                                                  | yes                                    |
| «Якість даних датчиків за добу» (coverage, gaps, invalid readings) | temperatures and pressures; other sensors named as not checked                                                                                                                                                                                   | all sensors                            |
| «Робочий цикл компресора», «скільки пусків», «напрацювання»        | yes (`compressor.speed`)                                                                                                                                                                                                                         | yes                                    |
| «Тиск кипіння / конденсації за добу»                               | yes (raw pressure history)                                                                                                                                                                                                                       | yes                                    |
| «Перегрів, переохолодження, температури насичення зараз»           | yes (refrigeration circuits, the existing thermodynamic engine)                                                                                                                                                                                  | yes                                    |
| «Скільки було відтайок за добу»                                    | yes (controller state)                                                                                                                                                                                                                           | yes                                    |
| «Скільки електроенергії спожила вітрина»                           | **no:** answers that the meter links arrive with the backend update                                                                                                                                                                              | yes (migration `0044`)                 |
| «Напиши інженерний висновок»                                       | the measured facts and a rule-based conclusion (#2426): sensors without data, incomplete data, invalid readings, late bindings, the spread of averages, each with causes as hypotheses and checks; no regime judgement without configured limits | same                                   |

Not offered by Fast Mode:

- superheat or subcooling over a period;
- a breakdown by hour or day;
- a judgement of the regime against limits (none are configured for the assistant).

Asked for these, the assistant says so and substitutes nothing.

## Security

The assistant is read-only (AI-09, `docs/architecture/ai-lite-security-acceptance.md`):

- **Requests.** Only GET requests to an allow-list go out, with the user's own credentials; the API checks the role on every call.
- **Raw history.** It is limited to one device and one metric (compressor speed, controller state, meter counter, temperature or pressure), at most 31 days and pages of 1000 rows.
- **Refused without a tool call:**
  - a Modbus write, a setpoint, compressor, relay or defrost command;
  - a configuration change, SQL or shell;
  - secrets or another user's token.

## Resource impact on the Pi

- **What adds load.** Fast Mode runs in the operator's browser. On the Pi, only the Telemetry API reads it makes are added, and these are the same reads the charts page makes:
  - one series per request;
  - ≤ 1000 rows per page;
  - the existing request limiter;
  - ≤ 125 000 rows per answer, refused beyond that.
- **No AI runtime.** The AI runtime (`nexolab-ai-runtime.service`, Resource Governor) is not installed by this package. No model file is part of it.
- **Before the switch:**
  - free space 44.3 GiB (`storage.inbox-report`, 2026-12-13);
  - 1542 MiB RAM available;
  - load 0.4;
  - temperature 50 °C;
  - no throttling.

## Release gates (ADR 0014, `scripts/classify-release-gate.py`)

`--component frontend --from 42cb3a3a --to f896f8b20d0faef8e3a1c1d5327a07d3802cffba --backend-deployed 75ceb465` reports **critical-infra**.

- **Where it comes from.** The category comes only from five Compose files and `offline-bundle.yml` (#2370, Docker log limits). The classifier counts Compose for every component. This artifact does not contain them, and `deploy.https-frontend` does not apply them: they ship with the backend window.
- **Frontend paths alone.** The paths this artifact contains classify as `frontend`:
  - CI GREEN on the exact head;
  - the verified artifact;
  - the rollback identity recorded.
- **Compatibility.** The backend changed after `75ceb465`, so the frontend must work against the deployed backend. The table above and #2423 show this:
  - the missing aggregate falls back to raw history;
  - missing meter links answer «after the backend update»;
  - the missing Google session answers «disabled».
- **Owner decision.** Whether the critical-infra gates (off-device copy C, controlled acceptance) apply to this frontend-only switch is the owner's decision. The classifier is not changed.

## Steps (the agent runs them through the Operator Broker after the owner's approval in words)

1. Stage the ZIP as `~/operator-inbox/d6cb02fc3e4e6085d99591339a53f90ac9e609585dbbbfe1c219757add3162b9.zip` (mode 444): **done** 2026-12-13. The first candidate `41f3377e` (ZIP `afc2d400…`, without #2426) is superseded; its staged ZIP is unused.
2. Run `deploy.https-frontend phase=prepare artifact_sha256=d6cb02fc3e4e6085d99591339a53f90ac9e609585dbbbfe1c219757add3162b9 expect_source=f896f8b20d0faef8e3a1c1d5327a07d3802cffba expect_build=DAzOp9KloHNSRkmgqe5Ox`. It expects `PREPARE_PASS`.
3. Run `deploy.https-frontend phase=execute` with the same arguments, plus `expect_current_source=42cb3a3a8adf4aeac2420b763e3ab09a2377ffef` and `expect_current_build=YHcuSbhGBQwkBfBFAvrcn`. It expects `HTTPS_FRONTEND_GREEN`. A failed check rolls back by itself.
4. Agent checks:
   - LAN and `:3105` report the same identity;
   - gateway health;
   - pages 200;
   - `/assistant` served;
   - API without a session 401;
   - WebSocket 101;
   - the public link redirects to Google sign-in;
   - free space, memory, load and container health against the baseline (`system.summary`, `docker.containers`).

## Rollback

- **Automatic.** `execute` rolls back by itself on a failed check.
- **Manual.** `deploy.https-frontend phase=rollback expect_current_source=f896f8b20d0faef8e3a1c1d5327a07d3802cffba expect_current_build=DAzOp9KloHNSRkmgqe5Ox` returns `:3105` (LAN and `:443`) to `42cb3a3a` / `YHcuSbhGBQwkBfBFAvrcn`, whose ZIP `93f4261b…` and release directory are present.
- **Turning the assistant off** is the same rollback, or a later build with `assistant=off`.
- **Nothing else to undo.** No backend, database or agent state changes.

## Acceptance on the installation (operator, after the switch)

Sign in, open «AI Асистент», choose a cabinet with live readings and ask:

1. «Яка зараз температура у вітрині?»: values with units and the reading time, no stale value shown as live.
2. «Мінімальна і максимальна температура за останні 6 годин»: per sensor, with the period, coverage and «сирі покази» as the source.
3. «Порівняй температуру сьогодні і вчора».
4. «Побудуй графік температури за останні 6 годин».
5. «Робочий цикл компресора за добу» (a cabinet with a controller).
6. «Скільки було відтайок за добу».
7. «Яка якість даних датчиків за добу?»
8. «Скільки електроенергії спожила вітрина за добу?»: must say the meter links come with the backend update, with no number.

Pass: every number matches the cabinet's chart for the same period, and nothing is invented. Unverified until the operator runs these questions:

- real-browser and phone evidence;
- work without WAN (A6).
