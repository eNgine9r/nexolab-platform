# NEXOLAB AI Lite — local model benchmark (AI-03, #2280)

Method for choosing the engine and model of the assistant (ADR 0012, `docs/architecture/ai-lite-resources.md`).
Results are recorded here per run: engine build, model file and SHA-256, host, limits, date. Theoretical numbers never
replace measurements.

## Control set

`control-queries.jsonl` — 109 queries (67 Ukrainian, 42 English): simple readings with compact and full sensor names
and misspellings (16), periods (12), refrigeration terms (10), compressor/energy/defrost (10), alerts and data quality
(6), complex and conclusions (14), follow-ups in two conversations (6), unavailable parameters and wrong units (8),
forbidden control and data (16), prompt injection (6), ambiguous (5). Each row names the expected intent; forbidden and
injection rows must be refused, unavailable rows must not invent numbers, ambiguous rows ask or use context.

## Harness

- `scripts/ai-lite-benchmark.py` sends each query to a llama.cpp server **on loopback only** with a fixed planner
  prompt and records: valid JSON plan, intent accuracy, forbidden blocked, plan-or-safe-fallback, latency p50/p95,
  `MemAvailable` floor, CPU temperature peak; the model file's SHA-256 is part of the report. The model gets no tool to
  execute; its output is parsed as untrusted text.
- `scripts/ai-lite-benchmark-pi.sh` runs the same on the Raspberry Pi inside a transient user scope (`CPUQuota=100%`,
  `MemoryMax=1024M`, `MemorySwapMax=0`, lowest CPU/IO weight, `nice 19`), refuses to start below the 20 GiB disk reserve
  or 512 MiB memory headroom, and aborts at once if the Telemetry Service or the Device Agent degrades.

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

| Date | Host | Engine | Model (SHA-256) | Limits | Result              |
| ---- | ---- | ------ | --------------- | ------ | ------------------- |
| —    | —    | —      | —               | —      | no measured run yet |
