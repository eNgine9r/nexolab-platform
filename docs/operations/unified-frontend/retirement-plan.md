# Retirement of the duplicate frontends (#2366)

Status: **plan only.** Nothing here has run on the Raspberry Pi. Every step changes production and needs the owner's approval. The steps run in this order; each one starts only when the step before it has passed its observation.

Parent: #2330 (ADR 0013). The release category is `frontend` (ADR 0014): CI, the verified artifact, rollback and the owner's approval. No backup gate.

## What is retired

| Runtime                                                                        | Today                   | After                                |
| ------------------------------------------------------------------------------ | ----------------------- | ------------------------------------ |
| HTTPS → `127.0.0.1:3105` (user unit `nexolab-external-ui-1569`)                | `ce27c7ff`              | **kept**: the one frontend           |
| LAN gateway `:80` → Docker `nexolab-central-dashboard-1` (`172.18.48.66:3000`) | `ce27c7ff`              | gateway → `:3105`; container retired |
| `lab.nexolab` → `127.0.0.1:3104` (system unit `nexolab-external-ui-1560`)      | `08f1c8a4` (2026-11-10) | retired                              |

Measure before and after every step with `docs/operations/unified-frontend/frontend-runtime-probe.py`: identities, RSS, response times. The expected saving is two Next.js servers (about 110–130 MiB RSS) and no more 1.27 GB dashboard image per release (#2357).

## Step 0 — one frontend serves both entrances (preconditions)

1. **Deploy.** `:3105` runs a same-origin build. The deploy needs the owner's approval (`deploy.https-frontend`).
2. **Switch.** The LAN gateway is switched to `:3105` with `lan-gateway-upstream.py switch --execute` (owner). The Docker dashboard stays running as the instant rollback.
3. **Acceptance.**
   - authenticated, on LAN and HTTPS;
   - the offline check (A6, LAN without WAN; WAN off only with the owner's consent);
   - live data, charts, sessions, reports.
4. **Observation.** Seven days with no rollback and unchanged monitoring.

## Step 1 — retire `lab.nexolab` (`:3104`)

- **Consumer:** `nexolab-lab-tailscale-lifecycle.conf` (`Wants=nexolab-lab-dns.service nexolab-lab-http.service`). Tailscale starts the lab units.
- **Action (owner):**
  1. Remove that drop-in and run `systemctl daemon-reload`.
  2. Run `systemctl disable --now nexolab-external-ui-1560 nexolab-lab-http nexolab-lab-dns`.
  3. Keep the unit files and the release directory for 14 days.
- **Verify:**
  - HTTPS and LAN identities unchanged;
  - the network compatibility recovery probe records `lab_ui_identity` as unreachable. It is diagnostic and does not block.
- **Rollback:** restore the drop-in, then `systemctl enable --now` the three units.

## Step 2 — make the tools independent of the Docker dashboard (code, separate Work Packages)

| Dependency                                                                                                         | Change before retirement                                                                                         |
| ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `network/nexolab-network-compat-recovery.py` verify phase requires `http://172.18.48.66:3000/api/runtime-identity` | Verify the LAN gateway (`/__nexolab_lan_gateway/health`) and `:3105` identity instead; owner reinstalls the tool |
| `network/wp2c-stage3-backend.py` requires Stage 2 active on `nexolab-central-dashboard-1`                          | Accept the unified frontend as Stage 2's successor, or retire the tool once Stage 3 is done                      |
| Operator Broker `lan_rollback_identity` and the inbox retention of the `lan_live` / `lan_rollback_target` ZIPs     | Take the LAN rollback identity from the previous `:3105` artifact; a new broker version, installed by the owner  |
| Compose project `nexolab-central` recreates `dashboard` on `up` and after a reboot                                 | Put `dashboard` behind a Compose profile (`legacy-dashboard`) so `up` no longer starts it                        |

## Step 3 — retire the Docker dashboard

- **Preconditions:**
  - step 2 merged and installed;
  - the LAN gateway on `:3105` for the whole observation.
- **Action (owner):**
  1. Stop and remove the container `nexolab-central-dashboard-1`. It has no data volume. Never use `docker compose down -v`.
  2. Keep its image for 14 days.
- **Verify:**
  - LAN and HTTPS identities;
  - the gateway health;
  - API and WebSocket through the gateway;
  - monitoring unchanged;
  - the RSS saving measured.
- **Rollback:**
  1. `docker compose --profile legacy-dashboard up -d dashboard`;
  2. then `lan-gateway-upstream.py rollback --execute`, which needs the old upstream answering.

## Step 4 — old frontend builds and images

After 14 days without a rollback:

- superseded `nexolab/dashboard:*` images;
- the `lab.nexolab` release directory;
- old frontend release directories.

These go through the #1876 reference scan and the Operator Broker storage removal. That path needs one owner approval per manifest. Recovery, rollback and referenced items are always skipped. The current and the previous verified `:3105` artifacts are never candidates.

## Not changed by this plan

The HTTPS link `https://nexolab-edge-01.tail7f9b04.ts.net/`, Google sign-in, local sign-in and the offline LAN entrance stay as they are.
