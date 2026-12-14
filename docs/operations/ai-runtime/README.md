# NEXOLAB AI Lite runtime and Resource Governor (AI-04, #2281)

Status: **source and tests only; not installed on the Raspberry Pi.** It is optional: no core service depends on it, and the assistant answers deterministically (Fast Mode) when it is absent, refuses or fails.

## What it is

`nexolab-ai-runtime.py` is a standard-library service bound to `127.0.0.1:8095`. It sits in front of an on-demand local model server (llama.cpp `llama-server` on `127.0.0.1:8096`). Two endpoints:

| Endpoint           | Purpose                                                                                                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /status`      | runtime version, engine, the model file with its SHA-256, size and whether it is the accepted one, model configured or not, model server running, disabled reason, start failures, busy, current governor refusals |
| `POST /v1/explain` | the assistant's `ExplainRequest` (`lang`, `instructions`, `question`, ≤ 40 facts of ≤ 300 characters) → `{text}`; the facts travel as a data block in the user message, never in the instructions                  |

## Resource Governor

Before each generation it refuses with every failing reason. Unknown readings also refuse.

| Check                    | Refuses when                                                                                                                                                                                             |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| one generation at a time | another one is running                                                                                                                                                                                   |
| memory                   | `MemAvailable` minus the predicted peak < 512 MiB                                                                                                                                                        |
| CPU                      | 1-minute load > 75 % of the cores                                                                                                                                                                        |
| SSD                      | free space < 20 GiB                                                                                                                                                                                      |
| temperature, throttling  | ≥ 75 °C, a current throttling or under-voltage bit, or unknown                                                                                                                                           |
| Telemetry Service        | not ready, ingestion lag > 30 s, queue > 100, or nothing persisted in the last 60 s (or unknown)                                                                                                         |
| Device Agent             | no answer, MQTT down, status other than ok/degraded, SQLite persistence contended, queue > 100 or last sample > 60 s old (a `degraded` caused only by an unreachable instrument is shown, not a refusal) |

The predicted peak is the model file size × 1.3 plus 150 MiB (the AI-03 measured ratio).

A prompt over the context budget (context 2048 tokens, 192 new tokens, about two characters per token) is refused with `prompt_too_long` before any start; the assistant then keeps its facts. Only a real generation touches the 60 s idle clock.

During a generation the Telemetry Service and Device Agent checks repeat every 2 s. If they degrade, or 45 s pass, or the completion times out or fails, the model server is stopped and unloaded, and the caller falls back to the facts.

The model server starts only after the checks pass and stops after 60 s idle. Three start failures in ten minutes disable it until the service itself restarts: there is no restart loop.

## Limits (unit `nexolab-ai-runtime.service`)

- **Resources:** `CPUQuota=100%`, `MemoryMax=1024M` (`MemoryHigh=900M`), `MemorySwapMax=0`, `Nice=10`, `CPUWeight=20`, `IOWeight=20`, `OOMScoreAdjust=800` (the assistant is killed first under memory pressure).
- **Network:** `IPAddressDeny=any` with loopback and the private Telemetry API address only.
- **Hardening:** a strict sandbox and `StartLimitBurst=3` in 600 s.
- **Model server:** runs as a child inside the same limits.

The unit is not enabled by default.

## Model

None is accepted for the Pi (AI-03, #2280):

- 0.6B lost a minus sign;
- 1.7B exceeds the Pi's 1 GiB budget and is a candidate only for an optional LAN inference node.

Without `NEXOLAB_AI_MODEL` and `NEXOLAB_AI_LLAMA_SERVER`, both local files set in the unit, every request answers `no_model`. Nothing is downloaded at runtime; model weights never go into Git.

**Digest pin (#2442).** The runtime measures the model file's SHA-256 once when it starts. Unless that digest equals `NEXOLAB_AI_MODEL_SHA256`, the accepted digest pinned after AI-03 and AI-10 acceptance, the model server is disabled and the status says why. A started service is never reported as a ready model.

Because no model fits the Pi, the optional LAN inference node is described for the owner's decision in `lan-inference-option.md`.

## Owner installation (later, separate approval)

1. Copy the script to `/usr/local/lib/nexolab-ai-runtime/` (root, 0755) and the unit to `/etc/systemd/system/`.
2. Run `systemd-analyze verify`, then `systemctl start nexolab-ai-runtime`, then `curl -s http://127.0.0.1:8095/status`. Expected: `model_configured: false`.
3. Configure a model only after one is accepted. Then measure on the Pi as AI-10 (#2287) requires: limits, monitoring impact and endurance.

## Not verified

- The limits on the target host.
- A model on the Pi.
- The frontend adapter end to end on the Pi. #2442 adds the same-origin routes `GET /api/assistant/runtime` (truthful state) and `POST /api/assistant/explain`. Both check the session and both assistant permissions with the Telemetry API on every request, accept only the fixed instructions, a bounded question and at most 40 bounded facts, and reach this runtime over loopback only. They are covered by contract tests with synthetic data only.
- Offline and endurance acceptance (AI-10).
