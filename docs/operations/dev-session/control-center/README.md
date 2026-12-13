# NEXOLAB Development Control Center — DCC-01

Issue #2047. Development-only read-only MVP, independent of the laboratory monitoring runtime and Telegram Channels. The approved Overview / Tasks / Events layout is implemented with native HTML/CSS and Python standard library, no external assets or cloud dependencies.

## Data contract and scope

| Field                  | Actual source                                   | Interpretation                                                                                                           |
| ---------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| CPU                    | Delta of aggregate /proc/stat counters          | Host utilization over the sample interval; unknown if no valid delta                                                     |
| RAM                    | MemTotal and MemAvailable                       | Host memory use, not Claude's cgroup limit                                                                               |
| SSD                    | Root filesystem usage and available GiB         | Explicit 20 GiB reserve check                                                                                            |
| CPU temperature        | Recognized CPU thermal zone                     | Unknown if unavailable or not a CPU sensor                                                                               |
| Claude                 | Bounded same-UID process-name observation       | Presence only, not busy/idle/task completion                                                                             |
| tmux                   | Existing development socket                     | Presence only, not proof of session responsiveness                                                                       |
| Checkpoint/tasks       | Bounded local canonical JSON files              | Checkpoint issue, event and next action (≤ 300 characters, public repository state), age; sprint task numbers and status |
| Blockers               | `.project/BLOCKERS.md`                          | Level-2 entries dated within 7 days without a resolved/done/fixed/superseded marker; at most 8 shown                     |
| Telegram notifications | Dev Supervisor outbox counts (#2067)            | Delivered/pending/failed only; no token or configuration is read                                                         |
| Private HTTPS          | `--serve-host` and the owner login file (#2072) | Proxied requests only for the owner's Tailscale login; see `dcc-service.md`                                              |
| Events                 | Changes in the sampled state signature          | Up to 30 in-memory records, not a durable audit log                                                                      |

The source reads fixed local paths; no command execution, network polling, production database access, credentials, raw transcripts, arbitrary file serving or mutation endpoints. The page refreshes every 15 seconds and the collector caches observations for 15 seconds. No persistent log, new daemon, new package or privileged operation is required for local preview.

## Local verification

From an isolated development checkout:

```bash
python3 -I -B docs/operations/dev-session/control-center/control_center.py --self-test
python3 -m py_compile docs/operations/dev-session/control-center/control_center.py
```

Run the preview only under the authorized development identity and within the existing #1706/#1710 sandbox/resource limits. Check actual disk reserve (at least 20 GiB), host memory, existing service cgroup and production readiness first. From the repository root, after source acceptance:

```bash
python3 -I -B docs/operations/dev-session/control-center/control_center.py --repo "$PWD" --port 8765
```

The listener is fixed to 127.0.0.1, an unprivileged port; open http://127.0.0.1:8765 locally or through a separately authorized loopback tunnel. Stop the preview by interrupting only its own foreground process; do not stop Claude or tmux. A root/production service installation is not part of this work package.

The listener has no application authentication. Do not expose it directly to the LAN, public Funnel or a broad tailnet. The owner-only private HTTPS entry point (DCC-04B, `dcc-service.md`) keeps the loopback binding and accepts proxied requests only for the owner's Tailscale login.

## Evidence / limits

Local candidate blob `efeec236092649892676474848d1ad07213a74c2`: four unit/self-tests passed, Python compilation passed. An isolated ephemeral loopback server was exercised over HTTP: Overview, Tasks, Events and status JSON returned 200; no-store, nosniff and restrictive CSP were present; POST returned 405, path traversal and unexpected query returned 404, foreign Host returned 403. No internet or Raspberry Pi access was needed. These checks do not establish actual Pi metrics or iPhone acceptance. GitHub exact-head CI is a separate gate.

## Next work packages

- DCC-02: evidence-bound live GitHub PR/CI/task status and freshness with bounded polling, existing authorized access only; no token in browser.
- DCC-03: Dev Supervisor heartbeat, durable bounded event and notification outbox; hook audit #1888/#1893; isolate notification credentials and preserve existing Telegram notifications.
- DCC-04: owner-only private HTTPS access, authenticated browser and iPhone acceptance, resource impact/recovery checks; no public exposure.
- DCC-05: persistent development-only lifecycle and safe rollback; reuse #1710 instead of a competing launcher.

Bidirectional Telegram #2045 is deferred pending corporate policy and authorized dev access. It is not a dependency of the Control Center. Do not claim that policy is actually denied without evidence.

## Checkpoint

The DCC checkpoint is recorded in `.project/CURRENT_STATE.md` and in `development_control_center` of `.project/LAST_CHECKPOINT.json` (#2065); the pilot event, next action and baselines stay authoritative there. Runtime deployment and exact-head CI remain separate gates.
