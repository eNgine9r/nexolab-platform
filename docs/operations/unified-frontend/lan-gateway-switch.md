# LAN gateway switch to the loopback runtime (#2339, ADR 0013)

Status: **rehearsed in an isolated fixture, not run on the Raspberry Pi.** A site switch needs the owner's approval. This document covers only the dashboard upstream of the LAN gateway. The release on `:3105`, authenticated acceptance, the offline check (A6), the observation period and the retirement of old services are separate steps.

## What changes and what does not

| Item                                                          | Before                               | After                                                                                                        |
| ------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Gateway dashboard upstream                                    | `http://172.18.48.66:3000/` (Docker) | `http://127.0.0.1:3105/` (loopback runtime)                                                                  |
| How                                                           | `10-stage1-compat.conf`              | the same file, untouched, plus the managed `20-unified-frontend.conf` (only `NEXOLAB_LAN_GATEWAY_DASHBOARD`) |
| API upstream, OAuth, local auth, RBAC, DNS, Funnel, Tailscale | unchanged                            | unchanged                                                                                                    |
| Docker dashboard                                              | running                              | still running: it is the return path                                                                         |

The tool is `lan-gateway-upstream.py` in this directory. Both upstreams are fixed in it, and it takes no path, URL or command arguments. Every command is a dry run unless `--execute` is given.

## Site evidence on 2026-12-12 (read only)

| Entry                   | Source     | Build                   |
| ----------------------- | ---------- | ----------------------- |
| `:3105` (HTTPS runtime) | `ce27c7ff` | `3NNd0NPEC4wprBm_V4JN7` |
| `:3000` (Docker, LAN)   | `ce27c7ff` | `WbQZ3lI3gD-0bA_qrpmvw` |
| Gateway `127.0.0.1:80`  | `ce27c7ff` | `WbQZ3lI3gD-0bA_qrpmvw` |
| `:3104` (`lab.nexolab`) | `08f1c8a4` | `MCPKmYsrQCxN9zwMwDDnV` |

- **Rollback (broker `storage.inbox-report`):**
  - LAN rolls back to `13496544` / `aFeKNqyDVztv8ZgI9-5aj` (ZIP `5cef6e1e…`, image `wp2c-stage2-13496544e11e` present).
  - HTTPS rolls back to `13496544` / `y_Sh4-BApPSXvEN04KCLW` (stack position 2, release directory present).
- **Candidate artifact:** ZIP `164b3cf0…` (run 48684570964, artifact 16473714426). It passed the main verifier of `deploy.https-frontend`:
  - digest, CRC and internal checksums;
  - `linux/arm64`;
  - `api_base_url` and `websocket_url` same-origin, local auth, `external_https_stage=false`;
  - source `ce27c7ff`, build `WbQZ3lI3gD-0bA_qrpmvw`.

  This is the build the LAN serves today, so the switch adds no new functionality.

- **`check` on the Pi:**
  - The drop-in set is Stage 1 only (state `docker`), the loaded unit uses `:3000`, the unit is active and the fallback answers.
  - Through the gateway: health 200, page 200, API without a session 401, WebSocket handshake 101.
  - Then **REFUSED TARGET**: `:3105` serves the protected-HTTPS build `3NNd0NPE…`, not the same-origin build. Switching now would send LAN browsers to the Funnel origin, which needs internet and Google. The refusal is the intended protection.
- **Baseline (frontend-runtime-probe, 17:37 UTC):**
  - memory used 2309 MiB, swap 785 MiB, load 1.1, root free 22.74 GiB;
  - three Next.js servers at 45, 64 and 60 MiB RSS;
  - identity latency 3–5 ms;
  - telemetry: last sample 1.6 s old, MQTT connected, queue 0 (agent status `degraded` before any change).

## Order of the site steps (each needs the owner's approval)

1. Install Operator Broker 1.20.0 (`owner-outbox/broker-1.20.0-a5213307`, see #1428). `deploy.https-frontend` then accepts the same-origin artifact.
2. Deploy ZIP `164b3cf0…` to `:3105` with `deploy.https-frontend` (prepare, then execute, with its own verified rollback to `3NNd0NPE…`).
3. Run `check`; it must print `CHECK_PASS state=docker`:

   ```bash
   sudo python3 -I -B lan-gateway-upstream.py check --artifact-sha256 164b3cf071ba70130a89826ba43f287e98618fae554857afbb447fb503d0e54c \
     --expect-source ce27c7ff4069132436ae76c952e7df9ab10f0d0d --expect-build WbQZ3lI3gD-0bA_qrpmvw
   ```

4. `switch` with the same arguments, first without, then with `--execute`. Expected `SWITCHED_VERIFIED` and a receipt in `/var/lib/nexolab-unified-frontend/`.
5. Site acceptance, which the tool does not prove: sign-in with each role, live values, charts, equipment photos, the kiosk browser on the Pi, tailnet `:8443` and `:8444`, the public HTTPS link. A6 with the WAN disconnected only with its own approval.

## Failure handling

| Situation                                                                                                            | What the tool does                                                                                                                                                                         | Exit |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- |
| Stale source, other build, wrong contract, unknown artifact, drift, API or WebSocket probe failing before the change | refuses; nothing changed                                                                                                                                                                   | 2    |
| A probe fails after the switch (page, API, WebSocket, identity, environment)                                         | removes the managed drop-in, restarts, verifies the exact previous drop-in set, the Docker identity and the probes: `ROLLED_BACK_VERIFIED`                                                 | 3    |
| The restore itself cannot be verified                                                                                | `HARD_BLOCKER_ROLLBACK_UNVERIFIED` with the manual steps; the journal stays                                                                                                                | 4    |
| Interrupted switch (power loss, killed process)                                                                      | every command refuses with `INTERRUPTED`. `recover` shows the journal (dry run); `recover --execute` restores and verifies                                                                 | 0/4  |
| Way back after a good switch, also when the loopback runtime or the gateway has failed                               | `rollback --execute`: needs only the managed drop-in state and an answering Docker dashboard; removes only the managed drop-in, restarts, then verifies the Docker identity and the probes | 0    |

Manual restore, if ever needed:

1. `sudo rm -f /etc/systemd/system/nexolab-lan-gateway.service.d/20-unified-frontend.conf`.
2. `sudo systemctl daemon-reload && sudo systemctl restart nexolab-lan-gateway.service`.
3. Compare `curl -s http://127.0.0.1/api/runtime-identity` with `http://172.18.48.66:3000/api/runtime-identity`.
4. Then remove the journal.

## Isolated rehearsal

`tests/test_ci_lan_gateway_upstream_switch.py` runs the real `nexolab-lan-gateway.mjs` on loopback ports. Its environment is computed from the real unit file and the fixture's drop-in directory, as systemd does. Fake upstreams stand for the Docker dashboard, the loopback runtime and the API: 400 without an organization, 401 without a session, WebSocket 101. Covered:

- the dry run;
- switch and rollback to the byte-identical drop-in set;
- stale source, other build, wrong contract, unknown artifact;
- drift: an extra drop-in, or a file on disk not yet loaded;
- an unavailable API;
- a failed page probe and a failed WebSocket after the switch;
- a failed restore (hard blocker and recover);
- an interrupted transition.

## Retirement dependencies (leave installed until each consumer is migrated and tested)

1. **Network compatibility recovery:** `docs/operations/network/nexolab-network-compat-recovery.py` probes `http://172.18.48.66:3000/api/runtime-identity`. Its verification fails if the Docker dashboard is stopped.
2. **Stage 3 backend tool:** `docs/operations/network/wp2c-stage3-backend.py` switches the `nexolab-central-dashboard-1` container and requires Stage 2 active on it.
3. **Compose:** the `nexolab-central` project recreates the dashboard container. Stopping it by hand does not survive a Compose up or a reboot with that project.
4. **Broker:** `lan_rollback_identity` reads the newest Stage 2 execute report, and the inbox retention keeps the `lan_live` and `lan_rollback_target` ZIPs from the Docker dashboard.
5. **`lab.nexolab`:** `infrastructure/systemd/nexolab-lab-tailscale-lifecycle.conf` has `Wants=nexolab-lab-dns.service nexolab-lab-http.service`. Tailscale starts the lab units, so retiring `:3104` starts with that drop-in.

None of the three runtimes (`:3000`, `:3104`, `:3105`) is stopped by this work package.
