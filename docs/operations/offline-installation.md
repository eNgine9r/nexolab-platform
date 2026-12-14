# NEXOLAB offline installation and update bundle

## Purpose

This runbook covers a disconnected `LOCAL_LAN` installation of the NEXOLAB core:

- dashboard;
- telemetry API and migrations;
- PostgreSQL;
- Mosquitto;
- VersityGW local S3 object storage; repository S3 administration uses the Telemetry image;
- Device Agent in simulator mode;
- optional fail-closed local operator authentication.

Hardware mode is unchanged and remains outside this Work Package.

## Fail-closed Docker/physical-LAN IPv4 network isolation (#1406)

The physical Raspberry Pi Ethernet LAN is `172.18.48.66/21`, but on
2026-10-16 the running Docker `nexolab-edge_default` bridge was
`172.18.0.0/16`. The Device Agent has a connected Docker route
`172.18.0.0/16`: traffic addressed to physical devices in
`172.18.48.0/21` may be sent into the Docker bridge instead of the
physical LAN. This is a **verified overlap / routing defect**; its precise
role in earlier Docker daemon sandbox restoration failures is **unproven**.

Before accepting the Raspberry Pi offline runtime, execute the read-only
network gate (no credentials, configuration writes or Docker changes):

```bash
python3 infrastructure/offline/verify-lan-docker-network-isolation.py
```

It queries the real host IPv4 interfaces and effective Docker bridge IPAM
subnets, reports specific conflicting names/CIDRs and exits nonzero on
overlap or missing/invalid inventory. The
`scripts/verify-standalone-offline-raspberry-pi.sh` acceptance runner
automatically requires this gate before the runtime/Modbus evidence stage.
Only an explicitly disconnected `--require-loopback-only` acceptance
may use `--allow-no-lan`; it independently checks the absence of a
default route and physical uplink IPv4. Do not use this exception on the
connected production Raspberry Pi.

**Safe remediation is a separate protected change**, NOT this script:
reserve a nonoverlapping Docker subnet based on the full physical LAN/VPN/
future interface plan; validate the desired immutable Compose network/IPAM,
existing container networks, named volumes, PostgreSQL/SQLite backups,
rollback authority, serial mapping and actual site reachability. Plan a
bounded maintenance window with the Product Owner for network recreation and
source update. No live `docker network rm`, `docker network connect`,
unreviewed host routing changes, `docker compose down`, volume deletion,
or Modbus writes. After owner-approved controlled activation, prove private
DNS, MQTT/API/DB readiness, actual Dashboard LAN port, all three real RS-485
bus workers, fresh PostgreSQL writes, existing S3 images and offline reboot
recovery **without filling historical telemetry gaps**. Continue #1399 for
owner-guarded boot self-healing, #1400 for private object-storage health, and
#1397 for application-level persisted ACK.

# NEXOLAB offline installation and update bundle

## Purpose

This runbook covers a disconnected `LOCAL_LAN` installation of the NEXOLAB core:

- dashboard;
- telemetry API and migrations;
- PostgreSQL;
- Mosquitto;
- VersityGW local S3 object storage; repository S3 administration uses the Telemetry image;
- Device Agent in simulator mode;
- optional fail-closed local operator authentication.

Hardware mode is unchanged and remains outside this Work Package.

## Object-storage private Docker reachability after restart

A `running` S3-compatible VersityGW service can still be **unreachable**:
Docker may lose the `minio` container's `central` network attachment and
published port while leaving its existing named `central-object-storage-data`
volume intact. NEXOLAB observed this failure on Raspberry Pi on 2026-10-16;
the Telemetry API could not resolve the `minio` hostname, although its own
MQTT/PostgreSQL readiness was healthy.

The offline-package smoke now executes the **read-only** included
`verify-packaged-object-storage-network.py` check. It verifies the installed
Compose owner/service labels, running state, _actual_ private central Docker
attachment and `minio` DNS alias, expected configured and published LAN port,
then sends an unauthenticated GET to `http://minio:9000/health` **from the
Telemetry API container**. No asset read/write, Docker network modification,
credentials, cloud call, or image download is performed by this check.
The gate exits nonzero when the broker/API remain healthy but private storage
is detached. A false-positive host-local HTTP response cannot bypass it.

Manual diagnostics (read-only, on an installed version matching the host):

```bash
python3 scripts/verify-packaged-object-storage-network.py \
  --project nexolab-central \
  --central-network nexolab-central \
  --bind 127.0.0.1 --port 9000
```

Use the **actually approved bind/port** from the installed site's Compose
configuration, not blindly the example above. Do not repair running site
networking with `docker network connect`, Docker Compose `down`, or volume
recreation. Object-storage activation has a **separate protected owner approval
gate** from the earlier Dashboard/MQTT recovery; see Issue #1400.
Real existing images/attachments must be validated after any separately
approved correction.

## Packaged post-boot network drift observer (#1399, source-only)

The Raspberry Pi may report an _internally healthy_ container even when
the Docker network namespace, private DNS alias or host port has disappeared.
`docker.service` already waits on `network-online.target`; the October 16
incident proves that this alone does not provide Docker network recovery.

The isolated prototype `infrastructure/offline/inspect-packaged-boot-network.py`
offers a **read-only, fail-closed** boot observation. It first invokes the
physical-LAN-vs-Docker-CIDR gate (#1406). Only if that passes, it reads the
protected Version Manager `current.json`, checks exact accepted catalog
bundle/source/platform/manifest marker and complete immutable image digest
inventory, tries nonblocking shared update locks, and verifies the running
containers' exact Compose labels, image identities, named volumes, required
network membership and published ports. It validates every image against the immutable bundle's
`identity.runtime_digests` set (OCI config/manifest/index digests) rather
than requiring that the live `docker inspect .Image` equal only the manifest's
single `image_id`. A digest must be both syntactically valid and pinned in
that manifest; unexpected images still block. A 2026-10-29 ad-hoc comparison
against only `image_id` returned six `False` readings on the live Pi,
but that test is **not** evidence of image replacement until the complete
`runtime_digests` membership is checked. Confirm the native IDs read-only
before planning any protected network recovery; never adjust or re-tag an image
merely to silence this guard.

It never prints credentials or
service environment. It computes a **candidate** order (MQTT, Telemetry API,
Dashboard, VersityGW) without executing any recovery.

It is intentionally **not installed as an enabled systemd service or timer**,
does not expose `--execute`, and is not an auto-recovery implementation yet.
Only in an offline/source review environment, invoke:

```bash
python3 infrastructure/offline/inspect-packaged-boot-network.py --check
```

On the currently installed Raspberry Pi the expected result is
`status=blocked`, reason `physical_docker_cidr_not_safe`: the real LAN
overlaps the active Docker bridge. Never override this on a live site.
A read-only observer check that reports `ready` **does not verify actual
controller samples, private object-storage assets, backup restores, or
browser login**; full acceptance must independently prove them.

A later, **separately approved** guarded supervisor must add source-bound
Compose config hash verification, role-by-role recovery tests using the
same exact installed offline images, persistent bounded audit and retry
limits, updates-in-progress and rollback readiness, owner-controlled
systemd opt-in, and real after-reboot acceptance. Do not introduce a generic
Docker daemon restart, network connect/disconnect, Compose down, or
silent service recreate. Current #1399 cannot be considered complete or
enabled until the above gates are tested and accepted on real equipment.
The user must separately authorize the physical-network migration and
post-reboot production activation; existing permissions do not cover them.

## Supported bundle targets

A bundle is built for exactly one target platform:

- `linux/amd64` — controlled Linux workstation/server;
- `linux/arm64` — Raspberry Pi 5 or another supported ARM64 Linux host.

Do not load an `amd64` bundle on an `arm64` host or the reverse. The manifest and verifier reject a platform mismatch.

## Security and data boundary

The bundle contains images, Compose definitions, environment templates, SBOMs, provenance, checksums and operator scripts. It does **not** contain:

- `.env.central` or `.env.edge`;
- passwords, JWT private keys, access tokens or site certificates;
- PostgreSQL, object-storage, MQTT or SQLite data;
- production telemetry;
- Modbus device configuration.

The local-auth Compose overlay and runbook are included, but operator accounts and signing keys are not. Never add the volume-removal flag (`-v`) to `docker compose down`. Named volumes are the persistent data boundary and must survive install, update and rollback.

## 1. Build on a connected controlled host

Requirements:

- Git checkout at the exact release commit;
- Docker Engine with Buildx;
- Git, Python 3, `sha256sum` and `tar`;
- enough free space for all image layers, SBOMs, the uncompressed image archive and the compressed bundle.

Build a production-intended LOCAL_LAN dashboard with the local identity provider:

```bash
./scripts/build-offline-bundle.sh \
  --version 0.1.0-rc1 \
  --platform linux/amd64 \
  --dashboard-origin http://127.0.0.1:3000 \
  --api-base-url http://127.0.0.1:8082 \
  --websocket-url ws://127.0.0.1:8082/api/v1/telemetry/live \
  --auth-provider local
```

Use `--auth-provider disabled` only for an isolated acceptance profile. `acceptance` is reserved for controlled browser CI, and `supabase` remains optional external-provider behavior. The manifest records the selected provider.

For LAN clients, use the trusted central-host LAN address consistently in all three URL arguments. `NEXT_PUBLIC_*` values are compiled into the dashboard image, so changing the target origin or auth provider requires rebuilding the dashboard bundle.

Outputs:

```text
dist/offline/nexolab-offline-<version>-<arch>.tar.gz
dist/offline/nexolab-offline-<version>-<arch>.tar.gz.sha256
```

The connected build stage may access registries and the Trivy database. The resulting runtime bundle does not need them.

### GitHub-runner ARM64 recovery build

For a controlled Raspberry Pi recovery package, prefer the `Offline Bundle` workflow `workflow_dispatch` path instead of building all images natively on the Pi. The dispatch requires a bounded target platform, an explicit runtime source ref, the public Dashboard/API/WebSocket URLs and the offline auth provider. `linux/arm64` is the recovery target; `linux/amd64` remains available for isolated validation.

The workflow resolves the requested runtime ref to an exact commit and requires it to be an ancestor of the reviewed tooling checkout. Runtime images and schema are built from that exact runtime tree, while bundle/install tooling comes from the exact workflow checkout. The artifact name and uploaded non-secret evidence record both identities.

For `auth_provider=local`, the runner generates an ephemeral RSA key pair only to prove the disconnected local-auth Compose contract. The private key remains under the runner temporary directory and is never included in the bundle or uploaded evidence. The resulting package contains no operator keys; the controlled host must continue using its operator-owned `/etc/nexolab` key paths.

The ARM64 dispatch installs and runs the transferred bundle under QEMU on the hosted runner, blocks runtime egress, and repeats the update/rollback persistent-volume proof with the local-auth overlay retained. This is package evidence only; it does not stage, activate or cut over the production Raspberry Pi.

## 2. Transfer and verify archive checksum

Transfer both files using controlled removable media or an approved local channel.

```bash
sha256sum --check nexolab-offline-0.1.0-rc1-amd64.tar.gz.sha256
tar --extract --gzip --file nexolab-offline-0.1.0-rc1-amd64.tar.gz
cd nexolab-offline-0.1.0-rc1-amd64
python3 scripts/verify-offline-bundle.py .
```

Verification checks:

- archive and file SHA-256 values;
- complete seven-image inventory;
- content-addressed Docker image IDs;
- target platform;
- CycloneDX and SPDX SBOM hashes;
- persistent-data policy;
- absence of secret files and private-key/token patterns.

## 3. Create external environment and local-auth files

Copy templates outside the extracted bundle so an update cannot overwrite them:

```bash
sudo install -d -m 0750 /etc/nexolab
sudo cp deploy/compose/env.central.example /etc/nexolab/central.env
sudo cp deploy/compose/env.edge.example /etc/nexolab/edge.env
sudo chmod 0600 /etc/nexolab/central.env /etc/nexolab/edge.env
sudo editor /etc/nexolab/central.env
sudo editor /etc/nexolab/edge.env
```

Replace all placeholder passwords. Keep `DEVICE_MODE=simulator` for software acceptance.

For local operator authentication, create the external key pair and first administrator by following `docs/local-operator-authentication.md`. Set these operator-owned paths in `/etc/nexolab/central.env`:

```dotenv
AUTH_LOCAL_PRIVATE_KEY_HOST_FILE=/etc/nexolab/secrets/local-auth/private.pem
AUTH_LOCAL_PUBLIC_KEY_HOST_FILE=/etc/nexolab/secrets/local-auth/public.pem
AUTH_LOCAL_ISSUER=urn:nexolab:local
AUTH_LOCAL_AUDIENCE=nexolab-api
```

Do not configure a remote `AUTH_JWT_JWKS_URL` in the local profile. Ensure `CORS_ALLOWED_ORIGINS` contains the exact dashboard origin recorded in `manifest.json`.

For isolated validation without operator authentication, keep `AUTH_MODE=disabled` and omit `compose.local-auth.yaml`. Do not present that profile as production behavior.

## 4. Install without registry access

Disconnect or block external network access. The generic installer starts the isolated validation profile:

```bash
./scripts/install-offline-bundle.sh \
  --central-env /etc/nexolab/central.env \
  --edge-env /etc/nexolab/edge.env
```

For the local-auth profile, load/verify images with the installer first, then recreate the central stack with the auth overlay and no pull:

```bash
docker compose \
  --env-file /etc/nexolab/central.env \
  -f deploy/compose/compose.central.yaml \
  -f deploy/offline/compose.central.offline.yaml \
  -f deploy/compose/compose.local-auth.yaml \
  up -d --no-build --pull never --wait
```

The workflow:

1. verifies all bundle checksums and evidence;
2. loads `images/nexolab-images.tar`;
3. confirms loaded image IDs match the manifest;
4. validates Compose projects;
5. starts them with `--no-build --pull never`;
6. waits for health checks;
7. verifies dashboard, REST readiness, WebSocket application evidence, MQTT, PostgreSQL, object-storage and edge simulator health;
8. for local auth, verifies login, organization membership, RBAC, refresh rotation and logout revocation.

No npm, PyPI, Docker Hub, GHCR, Supabase, Render, Vercel or paid service is required at runtime.

## 5. Record installation evidence

Record only non-secret outputs:

```bash
python3 scripts/verify-offline-bundle.py .
docker compose \
  --env-file /etc/nexolab/central.env \
  -f deploy/compose/compose.central.yaml \
  -f deploy/offline/compose.central.offline.yaml \
  -f deploy/compose/compose.local-auth.yaml \
  ps -a
docker compose \
  --env-file /etc/nexolab/edge.env \
  -f deploy/compose/compose.edge.yaml \
  -f deploy/offline/compose.edge.offline.yaml \
  ps -a
```

Also record:

- bundle archive SHA-256;
- `manifest.json` source commit, auth provider and image IDs;
- host OS, architecture and Docker/Compose versions;
- free disk space before and after image load;
- named volume names and IDs;
- `/health/ready`, dashboard and edge health results;
- local login/RBAC/logout result without recording credentials or token values.

Do not include environment files, passwords, keys or tokens in evidence.

### Check the dashboard sidebar on the isolated LAN (#2457)

Use a local operator session on the disconnected test installation. Leave the production network unchanged.

1. Open the overview in a fresh browser profile at a desktop width of at least 1024 CSS pixels with the default font size. Record the visible destinations without account details.
2. Use the chevron beside the logo to collapse the sidebar. Confirm the width changes from 264 to 76 px, the content gains 188 px and the same destinations remain available. Move keyboard focus to an icon and press Escape to dismiss its label.
3. Open a permitted page and reload. With local storage enabled, the compact setting should persist. At phone width, open the menu and verify the labels are visible. Return to desktop and restore the original width.
4. Record pass or fail for navigation, persistence and layout. Verify that switching widths needs no internet request. Keep any session data out of the report.

## 6. Update

1. Build and verify a newer bundle on a connected controlled build host using the same auth provider.
2. Transfer it beside the current bundle.
3. Back up PostgreSQL and local signing keys.
4. Verify the new archive and manifest.
5. Run its installer with the same external environment files. When `--local-auth` is used, the installer migrates only the historical explicit `AUTH_LOCAL_REFRESH_TOKEN_SECONDS=43200` value to the current 8-hour `28800` idle window; absent or operator-customized values are preserved.
6. Reapply `compose.local-auth.yaml` with `--pull never`.
7. Verify an existing local account can log in and logout invalidates the prior token.

`docker compose up` recreates changed containers while preserving named volumes. The installer never removes volumes. Accounts, memberships and refresh sessions remain in PostgreSQL.

## 7. Rollback

Rollback is allowed only when the database, spool and authentication compatibility rules permit it. Do not roll back to a pre-durable-ingestion image while pending/terminal spool rows exist.

To roll back application images, load the previous bundle and recreate the same Compose profile, including `compose.local-auth.yaml` when rolling back between ADR-0009-capable releases. Preserve the same key files and PostgreSQL volumes.

A version before ADR 0009 cannot provide local login even though the local-auth tables remain in PostgreSQL. In that case, stop and restore the previously accepted explicit auth profile; do not delete local-auth tables or volumes. If a release introduces an irreversible migration, use the accepted backup/restore procedure instead of an application-only rollback.

## 8. Failure handling

- Checksum mismatch: quarantine the bundle; do not load it.
- Image ID mismatch after load: stop; the archive or local tag was altered.
- Compose attempts a pull: stop; the offline overlay or manifest is incomplete.
- Missing/mismatched local signing keys: stop; do not disable auth to continue.
- CORS origin mismatch: correct the external central environment file or rebuild for the intended LAN origin.
- Remote JWKS configured in the local profile: stop and remove the runtime dependency.
- Migration failure: do not delete volumes; collect logs and restore only through the accepted recovery procedure.
- Hardware unavailable: keep `DEVICE_MODE=simulator`; never silently switch to Modbus.

## Storage sizing

The manifest records each image's unpacked Docker size and the image archive size. Plan free disk space for:

1. the compressed bundle;
2. the extracted bundle and uncompressed `images.tar`;
3. loaded Docker layers;
4. at least one previous bundle for rollback;
5. PostgreSQL, object-storage, MQTT, telemetry spool and edge SQLite growth;
6. backup staging space.

Do not remove old data volumes to create space. Remove only verified obsolete image layers or old bundle archives after rollback retention requirements are satisfied.

### Trusted BuildKit cache seed for CI offline builds

Pull-request **Offline Bundle** jobs restore a trusted `main` BuildKit cache but never publish caches scoped to temporary PR refs. To seed the cache, manually dispatch the **Offline Bundle** workflow **on `main`**, with platform `linux/amd64`, runtime source `main`, `auth_provider=disabled`, dashboard origin `http://127.0.0.1:3000`, API base `http://127.0.0.1:8082`, and WebSocket `ws://127.0.0.1:8082/api/v1/telemetry/live`. A shared seed is stored only after disconnected-runtime and persistent-volume rollback tests pass. For `arm64`, run a separate trusted `main` dispatch. A cache miss is safe and triggers a normal cold rebuild. This CI path does not deploy to a Raspberry Pi or weaken the exact-head Merge Gate.

**Package freshness boundary:** the reusable v3 BuildKit seed stores **dashboard-only** layers, whose dependencies are selected by the pinned npm lockfile. Telemetry, Device Agent and object-storage images explicitly build with `--no-cache --pull`, even when a main cache is present, so their Debian/Python package-resolution commands run again instead of importing potentially stale layers. This deliberately trades some image-build time for fresh package resolution. Reusing older v2 shared cache keys is disabled. The build remains fail-closed when no seed is available, and neither this optimization nor CI acceptance authorizes site deployment.
