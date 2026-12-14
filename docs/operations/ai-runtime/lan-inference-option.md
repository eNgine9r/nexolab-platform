# Optional LAN inference node for «AI Асистент» (#2442) — for the owner's separate decision

Status on 2026-12-14: **proposal only.** Nothing here is installed, configured or downloaded. No other host was contacted. This page exists because no model passes the Raspberry Pi's limits.

## Why a LAN node

AI-03 (#2280) measured the candidates in explain mode: 19 cases, `ubuntu-24.04-arm`, llama.cpp b12793 (`docs/benchmarks/ai-lite/README.md`).

- **Only Qwen3-1.7B keeps every number** (numeric fidelity 100 %). Q3_K_M answered with p50 / p95 8.7 / 16.0 s on the runner.
- **It does not fit the Pi.** Its measured server peak is 1540 MiB, against the runtime limit `MemoryMax=1024M` and a 512 MiB reserve on a host with about 1.6 GiB available.
- **The other candidates invent numbers or answer partly in another language.**
- **The Pi's limits were also emulated (AI-03c, #2458).** Under the runtime unit's limits, Q3_K_M sits at `MemoryHigh=900M` and times out on 7–8 of 19 requests (run 49286594028). The only quantisation that fits, UD-IQ2_M, gives false «no data» answers.
- **Sizing a node.** On the runner, Q3_K_M kept 100 % fidelity with these flags: mmap, a q8_0 KV cache, `--ubatch-size 64` and `--cache-ram 0` (run 49287228369). It then used 716.7 MiB of anonymous memory and about 1077 MiB in total while generating.

The Pi therefore keeps Fast Engineering Mode alone, and its limits are not loosened. A separate machine on the laboratory LAN could run the one accurate candidate without touching the Pi's monitoring budget.

## What would change, and what would not

**What changes:**

- **Where the language model runs.** The Pi's AI runtime (`nexolab-ai-runtime`, 127.0.0.1:8095) would forward the completion to the LAN node instead of starting a local `llama-server`.
- **What it sends.** The same bounded request as today:
  - the fixed instructions;
  - the operator's question, up to 500 characters;
  - at most 40 fact lines of up to 300 characters, which Fast Mode already computed.

**What stays the same:**

- **The browser path.** Browser → same-origin route `/api/assistant/explain` → session and permission check → Pi runtime on loopback.
- **Calculations.** Every number is still computed by Fast Mode. AI-05 (`checkExplanation`) still rejects any answer with a number that is not in the facts or the question.
- **Where readings stay.** No raw telemetry, credentials, tools or plans leave the Pi.
- **The governor on the Pi.** It still refuses while the Telemetry Service or the Device Agent is degraded.

## Owner decisions required, in this order

1. **Hardware.** Which machine serves (CPU and RAM are measured, not assumed), where it stands, who maintains it. It sits on the laboratory LAN and is not reachable from the internet.
2. **Network.** The Pi runtime unit allows loopback and the private Telemetry API only (`IPAddressDeny=any`). The node's single address and port must be added to `IPAddressAllow`, and nothing else. The node accepts connections from the Pi only.
3. **Model provenance.** The exact file is Qwen3-1.7B Q3_K_M, Apache-2.0, from the source pinned in `docs/benchmarks/ai-lite/candidates.json`. Its SHA-256 must be verified offline before installation. Nothing is downloaded at runtime.
4. **Acceptance on the node.**
   - Rerun the AI-03 explain set on the node itself: numeric fidelity 100 %, the required numbers present, Ukrainian answers.
   - Record p50 / p95 and the peak memory.
   - Then AI-10 (#2287): an offline run with the WAN disconnected, and an endurance run with the monitoring impact on the Pi measured before and after.
5. **Digest pin.** Only after acceptance is the accepted SHA-256 written to `NEXOLAB_AI_MODEL_SHA256`. Until then the runtime reports the model as not accepted, and the assistant stays Fast Mode.

## What the assistant shows

`GET /api/assistant/runtime` returns one of:

| State      | Meaning                                                                             |
| ---------- | ----------------------------------------------------------------------------------- |
| `absent`   | no runtime answers on loopback                                                      |
| `no_model` | the runtime runs without a model                                                    |
| `refused`  | the model file is not the accepted one, it is disabled, or the governor refuses now |
| `busy`     | one generation is already running                                                   |
| `ready`    | an accepted model can answer now                                                    |
| `error`    | the runtime answered in an unknown way                                              |

The status also names the engine, the model file, its SHA-256 and the runtime version. «Ready» is never inferred from a service merely answering.

## Disable and roll back

- **To turn the model off:** clear `NEXOLAB_AI_MODEL_SHA256`, or stop the runtime unit. The assistant then answers in Fast Mode at once.
- **To remove the LAN path:** revert the `IPAddressAllow` entry. No database, Compose or Device Agent change is involved.

## Not verified

None of the following has been tried:

- the node hardware;
- the latency over the LAN;
- an offline or endurance run.

Software tests cover only the contract: the route checks, the status mapping and the digest pin, with synthetic data.
