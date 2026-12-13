# ADR 0012: NEXOLAB AI Lite — local, read-only engineering assistant

- Status: Proposed (AI-00, #2277)
- Date: 2026-12-11
- Decision owners: Product Owner, NEXOLAB engineering
- Profile: `LOCAL_LAN`

## Context

The Product Owner asked (2026-12-11) for a local engineering assistant that answers questions about real equipment,
current and historical measurements, refrigeration processes and test results, in Ukrainian and English, without
internet, paid APIs or cloud services, on the Raspberry Pi 5 (4 GB, ARM64) that already runs monitoring.

Facts that constrain the design (read 2026-12-11):

- The Pi runs PostgreSQL, Telemetry Service, Device Agent, MQTT, dashboard, observability; `MemAvailable` 1.8 GiB,
  swap in use ~0.5 GiB, 4 cores, CPU ~50 °C. SSD 22.36 GiB free against a 20 GiB reserve; PostgreSQL grows
  ~0.45 GiB/day until retention (#1551) is allowed after DR #1428.
- NEXOLAB already has: authenticated REST APIs for latest values, bounded history and aggregates; refrigeration
  derived thermodynamics (ADR 0010: deterministic saturation, superheat, subcooling with explicit refrigerant, pressure
  reference, freshness, quality and provenance); energy statistics and exports; alerts; test sessions; the chart system
  (`docs/architecture/nexolab-chart-system.md`); RBAC with server-side permissions; `services/nexolab-mcp`, a read-only
  MCP gateway over the same HTTP APIs that uses one dedicated service identity.
- Monitoring stability has priority over the assistant.

## Decision

1. **A specialised assistant, not a general agent.** The pipeline is fixed:
   Chat UI → request router → intent recognition → validated query plan → permission and safety gateway → typed
   read-only engineering tools → existing NEXOLAB APIs → evidence builder → Chat UI. The language model never runs SQL,
   code, shell or HTTP itself; it may only emit a plan that the server validates.
2. **Two modes.** _Fast Engineering Mode_ answers simple questions deterministically (normalisation, term dictionary,
   parameter and time recognition, entity resolution, templates) without a model. _Local AI Mode_ is used only for
   ambiguous, combined or explanatory requests. If the model is unavailable, Fast Mode keeps working.
3. **Numbers come only from tools.** Every numeric value, table and chart is produced from structured tool results.
   The model may explain them but not change them; numbers in generated text are checked or substituted; on a
   validation failure the deterministic template is used.
4. **Where the code lives.** The browser already calls the Telemetry API with the user's bearer token and
   `X-Organization-ID` (`createAuthenticatedFetch`). The assistant's server side runs in the dashboard as Next.js route
   handlers under `src/app/api/assistant/`, following the existing proxy pattern (`src/app/api/device-agent/*`: forward
   `authorization`, `x-organization-id`, `cookie`; check the session at `/api/v1/auth/session`). Every tool call is made
   **with the user's own credentials**, so RBAC, organisation scope and revocation apply exactly as in the normal UI.
   The MCP service (`services/nexolab-mcp`) keeps its single service identity for external MCP clients; the assistant
   does not reuse that identity. Tool names mirror the MCP tools where they overlap; data logic is not duplicated
   (both call the same endpoints). The tool map is `docs/architecture/ai-lite-tools.md`.
5. **No second data store or stream.** No second telemetry database, no separate MQTT subscription, no vector database
   or embeddings for telemetry, no fine-tuning on the Pi. Statistics are computed by existing backend endpoints from
   valid data, never from chart downsampling. New metrics are added to the existing services only with a documented
   physical and mathematical basis (e.g. Kwork = tON / tValid, gaps not counted as idle; SH = Tsuction − Tsat,dew;
   SC = Tsat,bubble − Tliquid; Pabs = Pgauge + Patm without a hidden atmospheric assumption).
6. **Runtime.** llama.cpp (pinned version) serving a GGUF model on loopback, started on demand and unloaded after 60 s
   idle, in its own systemd unit/container with hard limits: CPUQuota ≤ 100 % (1–2 threads), MemoryMax ≤ 1024 MiB,
   MemorySwapMax = 0, low CPU/IO weight, context 1024–2048, one generation at a time, 128–256 new tokens, 45 s timeout.
   Model weights never in Git; engine, model, format and SHA-256 pinned; installation from local files only.
7. **Resource Governor.** Before each generation: MemAvailable minus predicted peak ≥ 512 MiB, CPU load, SSD reserve,
   CPU temperature and throttling, Telemetry Service and Device Agent health, polling latency, queues, no active
   generation. On degradation: stop, unload, keep Fast Mode, tell the user, log the reason. No restart loops; the
   assistant is never a dependency of a monitoring service.
8. **Model choice by measurement.** Candidates Qwen3-0.6B, Qwen3-1.7B (only within the budget) and other compact
   instruction models; Q4_K_M first; ≥ 100 uk/en control queries (AI-03). If no model meets the quality and resource
   targets, the result is recorded honestly; an optional LAN inference node is supported by configuration, but no
   hardware is bought without approval and no cloud API replaces the local model.
9. **Security.** Forbidden for the assistant: Modbus/hardware write, setpoints, compressor/relay/defrost control,
   controller configuration, shell, SQL, secrets, other users' tokens, unrestricted files, history deletion,
   self-update. Equipment names, descriptions, comments and tool results are data, never instructions (prompt
   injection). The runtime binds to loopback only.
10. **Conversations.** Stored per user, isolated, bounded retention, deletable by their owner; no full telemetry arrays
    and no raw unbounded tool responses in conversation records; nothing leaves the installation.

Supporting documents: `docs/architecture/ai-lite-tools.md` (logical tools → existing endpoints, gaps),
`docs/architecture/ai-lite-threat-model.md` (threats, controls, tests), `docs/architecture/ai-lite-resources.md` (budget,
governor, measurement method).

### Amendment 2026-12-12: raw readings for engineering calculations (AI-06, #2283)

The Product Owner allowed the assistant to read a compressor's binding to its cabinet and the history an engineering calculation needs. The preferred form is a server-side, read-only function that returns the finished result with the existing NEXOLAB algorithm. Until such a function reaches the installation (after DR #1428), the tool composes existing GET paths under a transport guard:

- one controller;
- an allow-listed metric;
- at most 31 days;
- bounded pages and a bounded row budget.

The readings stay inside the tool, and a language model never receives raw telemetry. Details: `docs/architecture/ai-lite-tools.md` «Raw history».

## Consequences

- Fast Mode and the tools deliver value even if no model fits the Pi.
- A new permission is added to the existing RBAC model only if the assistant needs one beyond the existing read
  permissions (decided in AI-01).
- AI-03 and AI-10 need measurements on the Pi under the limits above; anything that touches production needs the
  owner's approval.

## Rejected alternatives

- A general autonomous agent with SQL/shell access — violates the security constraints.
- Cloud LLM APIs — violate `LOCAL_LAN` and confidentiality.
- Reusing the MCP service identity for user questions — bypasses per-user RBAC.
- RAG/vector store over telemetry — unnecessary for structured data; adds storage and CPU.
