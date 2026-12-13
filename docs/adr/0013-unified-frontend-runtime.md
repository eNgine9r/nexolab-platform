# ADR 0013: One frontend runtime behind the HTTPS and LAN gateways

- Status: Proposed
- Date: 2026-12-12
- Decision owners: Product Owner, NEXOLAB engineering
- Profile: `LOCAL_LAN`
- Work Package: Issue #2330

## Context

On 2026-12-12 the Product Owner named `https://nexolab-edge-01.tail7f9b04.ts.net/` the main way to reach NEXOLAB and said the separate LAN build is not used. The goal is one stable web interface with less RAM, CPU and SSD use. An offline local fallback must stay, without internet or Google OAuth.

A read-only audit on 2026-12-12 found three Next.js servers (`next-server v16.3.6`) on `nexolab-edge-01`:

| Entry                                                                              | Runtime                                                                | Source                 | RSS    |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------- | ------ |
| HTTPS: Funnel → gateway `127.0.0.1:18790` → oauth2-proxy `127.0.0.1:4180`          | user unit `nexolab-external-ui-1569`, `next start` on `127.0.0.1:3105` | `ce27c7ff`             | ~48 MB |
| LAN gateway `:80` on LAN addresses and loopback (also tailnet `:8443` and `:8444`) | Docker container `nexolab-central-dashboard-1` on `172.18.48.66:3000`  | `ce27c7ff`             | ~70 MB |
| `lab.nexolab` (tailnet HTTP) → `127.0.0.1:3104`                                    | system unit `nexolab-external-ui-1560`                                 | `08f1c8a4`, 2026-11-10 | ~67 MB |

The host has 4 GiB RAM with about 2.4 GiB used, and about 0.75 GiB of swap in use. The root SSD is close to its 20 GiB reserve (#1877, #1428).

The two release paths are not alike:

- **LAN:** a release builds a 1.27 GB Docker image on the Pi. Several generations are kept as rollback.
- **HTTPS:** a release unpacks a `next start` tree of about 0.58 GiB.

**Two builds exist only because of the deploy contract:**

- A same-origin build already resolves the API and the WebSocket to the origin that served the page (`src/lib/runtime/public-endpoints.ts`).
- The build-time external flag changes only the authenticated image hook (`use-external-authenticated-image.ts`), which same-origin builds also enable.
- The server-only API origin is a runtime variable (`NEXOLAB_SERVER_API_BASE_URL`, `src/lib/security/server-telemetry-api-origin.ts`).
- `deploy.https-frontend` accepts only an artifact whose contract names the Funnel origin, and `deploy.lan-frontend` only a same-origin artifact.

## Decision

1. **One artifact.** Every release is one same-origin build (`--api-base-url same-origin --websocket-url same-origin`, local auth). Its SHA is verified once in CI and deployed once.
2. **One runtime, on loopback only.** The artifact runs as one `next start` service on `127.0.0.1`, the model of today's HTTPS release. The server-only API origin points to the private Telemetry API (`NEXOLAB_SERVER_API_BASE_URL`; on `nexolab-edge-01` the `:3105` unit already sets the private address, because the API does not listen on loopback). The runtime is never bound to a LAN address, `tailscale0` or the Funnel.
3. **Two gateways, unchanged in role:**
   - **Public HTTPS:** Funnel → gateway → oauth2-proxy (Google, one allowed account) → runtime. Inside, the same local JWT and RBAC apply.
   - **Local fallback:** the LAN gateway on LAN addresses and loopback (never `tailscale0`) → runtime, with local auth only. It works with the WAN down. Tailnet `:8443` and `:8444` keep going through it.
   - Both gateways send `/api/v1/*` and the WebSocket `/api/v1/telemetry/live` to the Telemetry API, so the same-origin build issues the same request paths behind either of them.
4. **No route bypasses authentication.** Every page and API call still needs the local session, and RBAC is checked by the Telemetry API on every call. The public path adds Google sign-in in front. No new listener is opened. The runtime's loopback bind and the LAN gateway's refusal of `tailscale0` are tested.
5. **Release retention:** the live release plus one verified rollback release. The Docker dashboard image chain is retired after the transition. Protected recovery images and DR material are not touched.
6. **Retired:**
   - the stale `:3104` runtime with its `lab.nexolab` bridge and DNS units;
   - the dead units `nexolab-external-frontend` and `nexolab-external-nginx`;
   - after the observation period, the Docker dashboard container and its images.

   Each retirement is an owner-approved production change.

## Transition (controlled, reversible until the last step)

| Step | Change                                                                                                                                                                                                             | Rollback                                                        | Approval                      |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- | ----------------------------- |
| 0    | Baseline: CPU, RAM, swap, SSD, API and page latency, WebSocket, telemetry freshness (`frontend-runtime-probe.py`)                                                                                                  | —                                                               | none (read-only)              |
| 1    | Release tooling: `deploy.https-frontend` accepts the same-origin contract; CI publishes one artifact                                                                                                               | previous broker version (`install-operator-broker.sh rollback`) | owner installs the broker     |
| 2    | Deploy the next release once, to the loopback runtime                                                                                                                                                              | the retained previous release                                   | owner (release approval)      |
| 3    | LAN gateway upstream: point `NEXOLAB_LAN_GATEWAY_DASHBOARD` at `http://127.0.0.1:3105/` (loopback is already allowed) once a same-origin release runs there, with an automatic return to `:3000` on a failed probe | switch back to `:3000` (the Docker dashboard keeps running)     | owner (production change)     |
| 4    | Observe, then repeat the baseline probes. Prove offline LAN access with the WAN disconnected (A6)                                                                                                                  | as step 3                                                       | owner (WAN disconnection)     |
| 5    | Stop the Docker dashboard and keep its last image as rollback for the agreed period; stop `:3104` and the `lab.nexolab` units                                                                                      | start them again                                                | owner (stopping services)     |
| 6    | Remove the retired images and release trees through owner-approved manifests                                                                                                                                       | none (irreversible)                                             | owner (irreversible deletion) |

## Consequences

- **Less to run:** one Node.js runtime instead of three. Roughly 130 MB less resident memory, plus the container's overhead.
- **Less to store:** no 1.27 GB image build per release, and one release tree to keep instead of image generations.
- **One build:** a SHA is built, verified, deployed and rolled back once. The LAN path is no longer a separate release.
- **Shared switches:** build switches such as `NEXT_PUBLIC_NEXOLAB_ASSISTANT` apply to both entry points at once.
- **Telegram Mini App:** keeps the public HTTPS origin.
- **MCP:** reads the API URL from its own configuration and is not affected.
- **Untouched:** PostgreSQL, historical measurements, MQTT, RS-485 and the Device Agent.
- **Single point:** the runtime becomes the only frontend process. Its systemd unit restarts it, and the rollback release stays unpacked.

## Rejected alternatives

- **Keep the Docker dashboard as the single runtime and point the Funnel path at it.** Every release would still build a 1.27 GB image on the Pi, which the SSD cannot afford, and the container would stay bound to a LAN address.
- **Keep two builds and only stop `:3104`.** This removes one stale process but keeps two release paths, two verifications and the image growth.
- **Serve the LAN fallback through the Funnel origin.** That depends on internet and Google, which LOCAL_LAN forbids for the core runtime.
