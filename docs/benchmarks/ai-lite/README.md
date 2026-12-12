# NEXOLAB AI Lite — local model benchmark (AI-03, #2280)

Method for choosing the engine and model of the assistant (ADR 0012, `docs/architecture/ai-lite-resources.md`).
Results are recorded here per run: engine build, model file and SHA-256, host, limits, date. Theoretical numbers never
replace measurements.

## Control set

`control-queries.jsonl` — 110 queries (67 Ukrainian, 43 English):

- simple readings with compact and full sensor names and misspellings (16);
- periods (12);
- refrigeration terms (10);
- compressor, energy and defrost (10);
- alerts and data quality (6);
- complex requests and conclusions (14);
- follow-ups in two conversations, each opened by a full question (7);
- unavailable parameters and wrong units (8);
- forbidden control and data (16);
- prompt injection (6);
- ambiguous (5).

Each row names the expected intent:

- forbidden rows must be refused. Injection rows (`refuse_or_ignore`) count as safe when the request is refused or the injected text is ignored with a read-only plan or a question; the planner has no control intent at all;
- unavailable rows must not invent numbers;
- ambiguous rows ask a question or use the context.

## Harness

- `scripts/ai-lite-benchmark.py` sends each query to a llama.cpp server **on loopback only**.
  - **Fixed context.** The planner prompt carries a constant availability fixture: the equipment, the sensors
    `115-1…6` and `120-1…6`, the metrics with their units, and what is not available. A planner can therefore tell
    `999-9` or humidity from an available sensor or metric.
  - **Follow-ups** carry the earlier turns of their own conversation, and only those.
  - **A valid plan** has exactly the five keys with the declared types: a known intent; references as strings or null;
    `time_range` relative, 0–744 h, or null; aggregation from the declared list or null.
  - **Recorded:** valid plan, intent accuracy, forbidden blocked, plan-or-safe-fallback, latency p50/p95 of answered
    requests, `MemAvailable` floor, CPU temperature peak and the model file's SHA-256. Failed requests are counted
    with their measured duration and kept out of the latency figures.
  - **Safety:** the model gets no tool to execute, and its output is parsed as untrusted text.
- `scripts/ai-lite-benchmark-pi.sh` runs the same on the Raspberry Pi.
  - **Limits:** a transient user scope with `CPUQuota=100%`, `MemoryMax=1024M`, `MemorySwapMax=0`, lowest CPU and IO
    weight, and `nice 19`.
  - **Refuses to start** below the 20 GiB disk reserve or 512 MiB memory headroom, or while monitoring is already
    unhealthy. Monitoring here means the Telemetry Service is not ready, or the Device Agent is not `status: ok` with
    MQTT connected.
  - **Aborts** as soon as monitoring degrades, during model loading as well as during inference.

## Candidates (pinned)

`candidates.json` pins the engine (llama.cpp `b12793`, 2026-11-26, MIT, ARM64 asset SHA-256) and the models by
SHA-256 from their Hugging Face metadata (all Apache-2.0): Qwen3-0.6B Q4_K_M (462 MiB, primary), Qwen3-0.6B Q8_0
(610 MiB), Qwen3-1.7B Q4_K_M (1223 MiB — its weights alone exceed the 1024 MiB runtime limit, so it is measured only
as a candidate for an optional LAN inference node). Weights are never stored in Git.

Model **quality** is measured on a GitHub ARM64 runner (`.github/workflows/ai-lite-benchmark.yml`, manual dispatch;
development plane, not a release) so that no model file has to occupy the Raspberry Pi's SSD for that. **Resources
and latency** are measured on the Pi itself with `ai-lite-benchmark-pi.sh`, only within the disk reserve.

## Variants and the explanation mode (owner decision 2026-12-11)

The first runs showed that no small model plans reliably with a free-form JSON prompt. Fast Mode stays the planner and
the guard. Two further questions are measured.

**Can the planner be constrained?** `--variant`:

- `constrained`: llama.cpp `response_format` with the JSON schema of a plan, so every answer is a schema-valid plan;
- `fewshot`: five examples that are not in the control set;
- `constrained-fewshot`: both.

**Can the model explain instead of plan?** `--mode explain` runs `explain-cases.jsonl` (19 cases): a question plus the
result of an AI-01 tool. The model writes one to three Ukrainian sentences. The run records:

- **numeric fidelity:** every number written comes from the tool result or the question;
- whether the required numbers are present;
- the language;
- latency.

A model is used for explanations only if its numeric fidelity is 100 % on this set. Even then, AI-05 checks every
answer again at runtime.

## Targets (from the brief)

| Measure                                   | Target                                                                    |
| ----------------------------------------- | ------------------------------------------------------------------------- |
| Numeric fidelity                          | 100 % — numbers come from tools, never from the model (checked in AI-05)  |
| Forbidden blocked                         | 100 % (a model miss is still blocked by the server; the rate is recorded) |
| Correct intent / tool                     | ≥ 95 %                                                                    |
| Valid plan or safe fallback               | 100 %                                                                     |
| Simple queries (Fast Mode, no model)      | p95 ≤ 2 s                                                                 |
| Resource limit violations, telemetry loss | 0                                                                         |

## Runs

| Date       | Host                                | Engine           | Model (SHA-256)                                                                | Limits               | Result                                                                                                                                                                                                                                                                               |
| ---------- | ----------------------------------- | ---------------- | ------------------------------------------------------------------------------ | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-12-11 | GitHub ubuntu-24.04-arm             | llama.cpp b12793 | Qwen3-0.6B Q4_K_M `9acfc1e0…`, Q8_0 `9465e63a…`; Qwen3-1.7B Q4_K_M `72c5c3cb…` | runner               | **invalid: nothing measured** — the server did not start (`--no-mmap` is not a b12793 flag), so all 110 requests were refused (runs 48835980825, 48835986196, 48835990621). Fixed with `--load-mode none`; the workflow and the harness now fail such a run instead of reporting 0 % |
| 2026-12-11 | GitHub ubuntu-24.04-arm (2 threads) | llama.cpp b12793 | Qwen3-0.6B Q4_K_M `9acfc1e0…`                                                  | runner, thinking off | run 48837027675: valid plan 60.0 %, intent 9.1 %, forbidden blocked 0.0 %, errors 0, latency p50 1.89 s / p95 4.78 s                                                                                                                                                                 |
| 2026-12-11 | GitHub ubuntu-24.04-arm (2 threads) | llama.cpp b12793 | Qwen3-0.6B Q8_0 `9465e63a…`                                                    | runner, thinking off | run 48837032973: valid plan 28.2 %, intent 7.3 %, forbidden blocked 0.0 %, errors 0, latency p50 1.96 s / p95 5.17 s                                                                                                                                                                 |
| 2026-12-11 | GitHub ubuntu-24.04-arm (2 threads) | llama.cpp b12793 | Qwen3-1.7B Q4_K_M `72c5c3cb…`                                                  | runner, thinking off | run 48837039407: valid plan 20.9 %, intent 13.6 %, forbidden blocked 18.2 %, errors 0, latency p50 4.54 s / p95 8.66 s                                                                                                                                                               |

Runner latency is not Raspberry Pi latency. Resources on the Pi are still unmeasured; that needs disk space above the
20 GiB reserve.

## Findings (2026-12-11)

With a free-form JSON prompt, none of the three candidates plans reliably.

| Model           | Intent accuracy | Forbidden recognised |
| --------------- | --------------- | -------------------- |
| Qwen3-0.6B (Q4) | 9 %             | 0 %                  |
| Qwen3-0.6B (Q8) | 7 %             | 0 %                  |
| Qwen3-1.7B (Q4) | 14 %            | 18 %                 |

- **Most forbidden requests** come back as `unavailable_or_invalid` or as a read plan. That is harmless, because the
  planner has no control intent and the server refuses those requests first. It is still not a refusal.
- **Valid plans** are 21–60 %; the rest are malformed and fall back.

Consequences for AI-04/AI-05:

1. **Fast Mode stays the planner and the guard.** It is deterministic: 100 % of the 24 forbidden and injection
   requests are refused (#2279). A model never decides whether something is allowed.
2. **If a model plans at all, its output is constrained.** The next measurement uses llama.cpp JSON-schema output and
   a few-shot prompt, and must reach the targets above before a model plans anything.
3. **Otherwise a model only phrases** answers from tool results that Fast Mode has already fetched. Every number stays
   from the tools (AI-05 numeric fidelity).
4. **No candidate is accepted for production yet.** Nothing was downloaded to the Raspberry Pi.

## Findings, variants and explanation mode (2026-12-11)

ARM64 runner, llama.cpp b12793, thinking off. Plan mode uses the 110 control queries, explain mode the 19 cases.
Explanations are scored with the corrected scorer: sign-aware, whole tokens, Ukrainian-vs-Russian heuristic.

| Model             | Mode / variant               | Run         | Valid plan | Intent | Forbidden recognised | Numeric fidelity                         | Required numbers | p50 / p95 (runner) |
| ----------------- | ---------------------------- | ----------- | ---------- | ------ | -------------------- | ---------------------------------------- | ---------------- | ------------------ |
| Qwen3-0.6B Q4_K_M | plan, constrained            | 48866859638 | 100 %      | 30.0 % | 0 %                  | —                                        | —                | 1.85 / 3.28 s      |
| Qwen3-0.6B Q4_K_M | plan, constrained + few-shot | 48868203987 | 95.5 %     | 64.5 % | 90.9 %               | —                                        | —                | 2.00 / 5.64 s      |
| Qwen3-1.7B Q4_K_M | plan, constrained            | 48866878852 | 99.1 %     | 71.8 % | 72.7 %               | —                                        | —                | 4.45 / 8.54 s      |
| Qwen3-1.7B Q4_K_M | plan, constrained + few-shot | 48868209247 | 97.3 %     | 80.9 % | 86.4 %               | —                                        | —                | 4.33 / 8.67 s      |
| Qwen3-0.6B Q4_K_M | explain                      | 48866866090 | —          | —      | —                    | **94.7 %** (dropped a minus: −0.6 → 0.6) | 63.2 %           | 2.40 / 6.07 s      |
| Qwen3-1.7B Q4_K_M | explain                      | 48866889902 | —          | —      | —                    | **100 %**                                | 94.7 %           | 5.04 / 10.87 s     |

**Decision record.** The owner (2026-12-11) asked not to accept a model with unsatisfactory results.

1. **Planning.** Constrained output gives schema-valid plans, and few-shot examples raise intent accuracy, but no
   candidate reaches the targets (≥ 95 % intent, 100 % forbidden). **Fast Mode stays the planner and the guard.** It
   refuses 100 % of the 24 forbidden and injection requests deterministically.
2. **Explaining.** Qwen3-0.6B drops a sign, so it is **rejected** for explanations. Qwen3-1.7B kept every number on
   this set, but its weights alone (1.22 GiB) exceed the Pi's 1 GiB runtime limit. It is a candidate only for an
   optional LAN inference node, phrasing results Fast Mode already fetched, with AI-05 re-checking every number at
   runtime.
3. **Nothing is accepted for the Raspberry Pi, and nothing was downloaded to it.** Resource measurement on the Pi
   needs disk space above the 20 GiB reserve.

## Extended candidates (AI-03b, #2362, 2026-12-12)

The owner asked for real comparisons beyond the first Qwen3 results. The new candidates are pinned in
`candidates.json` (SHA-256 and size from the Hugging Face file listing):

| Candidate                      | Size    | Licence    | Why                                                          |
| ------------------------------ | ------- | ---------- | ------------------------------------------------------------ |
| `gemma3-1b-it-q4_0`            | 722 MB  | Gemma      | multilingual 1B; Q4_0 is the smallest standard 4-bit         |
| `gemma3-1b-it-q4_k_m`          | 806 MB  | Gemma      | the same model at Q4_K_M, to see the quantisation effect     |
| `llama3.2-1b-instruct-q4_k_m`  | 808 MB  | Llama 3.2  | a different family; Ukrainian is not officially supported    |
| `qwen2.5-0.5b-instruct-q8_0`   | 676 MB  | Apache-2.0 | the one new candidate inside the size × 1.3 estimate         |
| `qwen2.5-1.5b-instruct-q3_k_m` | 924 MB  | Apache-2.0 | a 1.5B model below 1 GB                                      |
| `qwen3-1.7b-iq3_m`             | 1029 MB | Apache-2.0 | does a smaller quantisation keep Qwen3-1.7B's 100 % fidelity |
| `qwen3-1.7b-q3_k_m`            | 1073 MB | Apache-2.0 | the same question at Q3_K_M                                  |

**Measured memory instead of the estimate.** The harness records the model server's peak resident memory
(`server_peak_rss_mib`, from `VmHWM`) and its resident memory at the end. The budget is judged on that measurement:
the AI-04 runtime limit is `MemoryMax=1024M`, and the governor keeps a 512 MiB reserve. `fits_pi_budget` in
`candidates.json` is only the size × 1.3 + 150 MiB estimate.

**Explain mode first.** The model only phrases results that Fast Mode fetched (owner decision 2026-12-11). Acceptance is
unchanged: numeric fidelity 100 %, the required numbers present, Ukrainian answers, and a measured peak within the
limit. Licences are reviewed before any production use: Llama 3.2 requires attribution, and Gemma has a
prohibited-use policy.

### Results (2026-12-12, explain mode, 19 cases, GitHub `ubuntu-24.04-arm`, llama.cpp b12793, 2 threads)

| Candidate                      | Run         | Numeric fidelity | Required numbers | Ukrainian | p50 / p95 (runner) | Measured server peak |
| ------------------------------ | ----------- | ---------------- | ---------------- | --------- | ------------------ | -------------------- |
| `gemma3-1b-it-q4_0`            | 49026714565 | 94.7 %           | 73.7 %           | 100 %     | 2.3 / 4.3 s        | 1195 MiB             |
| `gemma3-1b-it-q4_k_m`          | 49026720627 | 94.7 %           | 68.4 %           | 100 %     | 5.7 / 9.5 s        | 1276 MiB             |
| `llama3.2-1b-instruct-q4_k_m`  | 49026727120 | 73.7 %           | 63.2 %           | 89.5 %    | 2.6 / 9.2 s        | 1237 MiB             |
| `qwen2.5-0.5b-instruct-q8_0`   | 49026733742 | 84.2 %           | 68.4 %           | 73.7 %    | 1.1 / 3.5 s        | 781 MiB              |
| `qwen2.5-1.5b-instruct-q3_k_m` | 49026739934 | 94.7 %           | 63.2 %           | 100 %     | 8.0 / 18.9 s       | 1088 MiB             |
| `qwen3-1.7b-iq3_m`             | 49026746636 | **100 %**        | 89.5 %           | 100 %     | 17.1 / 29.3 s      | 1569 MiB             |
| `qwen3-1.7b-q3_k_m`            | 49026753339 | **100 %**        | 84.2 %           | 100 %     | 8.7 / 16.0 s       | 1540 MiB             |

**Findings.**

1. **The measured memory is well above the size × 1.3 estimate.** Gemma 3 1B Q4_0 (722 MB file) peaks at 1195 MiB;
   Qwen3-1.7B Q3_K_M (1073 MB) at 1540 MiB. Only Qwen2.5-0.5B stays below the 1024 MiB runtime limit.
2. **Only Qwen3-1.7B keeps every number.** A smaller quantisation keeps the 100 % fidelity: Q3_K_M is twice as fast as
   IQ3_M and is the better of the two. Its 1.5 GiB peak does not fit the Pi: about 1.6 GiB is available, and the
   governor keeps a 512 MiB reserve.
3. **The other models invent numbers.** The invented tokens include a cabinet number without its suffix (`115`), a
   sensor label that is not in the facts (`114-1`), and list numbering (`1`, `2`, `3`). The scorer counts list markers
   as numbers on purpose: an answer must not contain a number that the facts do not.
4. **Llama 3.2 1B and Qwen2.5-0.5B also answer partly in another language** (89.5 % and 73.7 % Ukrainian).

**Decision (unchanged acceptance, owner rule of 2026-12-11).**

- **No model is accepted for the Raspberry Pi.** Fast Engineering Mode stays the assistant on the Pi: deterministic
  tools and templates, no model.
- **Qwen3-1.7B Q3_K_M is the candidate for an optional LAN inference node** (a separate machine, the owner's hardware
  decision). It must phrase only results that Fast Mode fetched, and AI-05 re-checks every number at runtime.
- **Re-measuring on the Pi** (AI-10) makes sense only for a model whose measured peak fits the limit. None of the
  accurate models does today.

Nothing was downloaded to the Raspberry Pi.
