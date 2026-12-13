# NEXOLAB Operator Broker (#1758)

A root-owned local service that gives the isolated development account (uid 1001, `nexolab-dev`) a fixed set of audited operations, so routine diagnostics and permitted recovery no longer need a manual owner command. It extends the control plane in [`raspberry-pi-development-control-plane.md`](../raspberry-pi-development-control-plane.md) (#1706) without loosening its sandbox.

**Source merge is not installation.** The owner installs it once with the checksum-pinned procedure below.

## Trust model

| Property            | Implementation                                                                                                                                                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Caller identity     | Unix socket `/run/nexolab-operator/broker.sock` (root:nexolab-dev 0660) plus kernel peer credentials (`SO_PEERCRED`) against `NEXOLAB_OPERATOR_ALLOWED_UIDS=1001`. Root is never a client                                                               |
| Operations          | Fixed IDs with typed schemas (enum, bounded integer, anchored name). Unknown fields, extra or mistyped arguments are rejected. Container names must also exist in `docker ps -a`                                                                        |
| Execution           | Fixed argv lists, no shell, clean environment, per-op timeout with process-group kill, 256 KiB output cap, at most 4 concurrent requests, one heavy diagnostic at a time                                                                                |
| Output              | Every string is redacted (private keys, JWTs, Tailscale/GitHub/GitLab tokens, URL credentials, bearer values, `password/psk/secret/token/...=value`). Wi-Fi profiles are read without secrets. Docker metadata uses fixed templates, never `Env`        |
| Replay              | Lowercase UUID4 `request_id`, single use (persisted through the audit log across restarts) and a ±120 s timestamp window                                                                                                                                |
| Audit               | Every request, accepted or rejected, is appended to `/var/log/nexolab-operator/audit.jsonl` as a SHA-256 hash chain (peer uid/pid, op, validated args, status, duration, output digest). The response carries the receipt `{seq, hash}`                 |
| Immutable code      | The broker refuses to start, and refuses every state-changing op, unless its own file, `/usr/local/lib/nexolab-operator/**` and the approvals directory are root-owned, not group/world-writable and not symlinked                                      |
| State changes       | `recover` ops: one at a time (in-process lock plus `flock`), only on a unit that is already down, never enable/disable. `approved` ops: a single-use, root-only, mode-0600 owner approval for the exact op and arguments with an expiry, consumed first |
| Sandbox             | `NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome=read-only`, the GitLab token directory inaccessible, `DevicePolicy=closed` (VideoCore mailbox only), capabilities `CAP_DAC_READ_SEARCH CAP_CHOWN CAP_FOWNER`, 256 MiB, 64 tasks, 50 % CPU       |
| Not possible at all | Generic exec, scripts or paths from the caller, Docker API proxy or `docker exec`, `prune`, volume operations, reboot, credential or network changes, Modbus, secret output, self-approval                                                              |

The development account cannot write the code, the units, the approvals or the audit log. It cannot run `approve`, which exits 77 unless it runs as root.

## Operations (v1.1.0)

| Op                                                      | Kind    | What it returns                                                                                                                                                            |
| ------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `broker.list`                                           | read    | Ops, kinds and argument schemas                                                                                                                                            |
| `system.summary`, `system.power`, `system.boots`        | read    | Uptime, memory, disk, temperature, throttling and undervoltage flags, failed units, time, boot list                                                                        |
| `logs.unit`, `logs.kernel`, `logs.system`               | read    | Journal of an allow-listed unit, or kernel/system lines of a fixed category (power, wifi, crash…)                                                                          |
| `service.status`, `service.list`                        | read    | State of allow-listed units and NEXOLAB timers                                                                                                                             |
| `docker.containers`, `docker.container`, `docker.logs`  | read    | NEXOLAB containers only (`nexolab-*`, Compose project `nexolab*` or none): identity, health, networks, ports, mounts; redacted logs                                        |
| `docker.networks`, `docker.images`, `docker.disk`       | read    | Networks and attachments, images with digests and in-use mapping, `docker system df`                                                                                       |
| `network.summary`, `wifi.diagnose`                      | read    | Addresses, routes, DNS, NM devices, listeners, DHCP; Wi-Fi profiles without secrets, scan, reasons                                                                         |
| `storage.summary`, `storage.inventory`                  | read    | Filesystems and journal usage; the pinned #1710 inventory as a sanitized excerpt (allow-listed sections, foreign workspaces masked). The raw report stays root-only (0600) |
| `service.recover unit=nexolab-lan-gateway.service`      | recover | Restart only if enabled and `failed`/`inactive`                                                                                                                            |
| `service.recover unit=nexolab-network-endpoint-repair…` | recover | Run the same idempotent #1748 repair its timer runs                                                                                                                        |

v1.1 adds:

| Op                             | Kind     | What it does                                                                                                                                                                                                      |
| ------------------------------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `system.reset-reason`          | read     | SoC reset status (`vcgencmd get_rsts`), PMIC and supply data from the firmware device tree, watchdog settings, boot list                                                                                          |
| `logs.boot-end`                | read     | Last lines of a previous boot. A clean shutdown sequence means a reboot was requested; an abrupt stop means power loss or a hang ended by the watchdog                                                            |
| `docker.service-model`         | read     | WP2c Phase 0: the effective NEXOLAB container and network model (images, ports, networks and aliases, mounts, restart policy, labels). Environment keys are listed, values only for non-secret configuration keys |
| `storage.cleanup-regenerable`  | approved | Build cache older than 7 days, untagged images used by no container (checked per image, never `-f`), journal vacuumed to 200 MB. Fails if the set of volumes changes                                              |
| `service.retire-legacy-https`  | approved | Stops, disables and masks the prepared-only legacy HTTPS pair that restart-loops. Verifies the live `:3105` UI identity is unchanged                                                                              |
| `service.restore-legacy-https` | approved | Exact undo of the above                                                                                                                                                                                           |

Log operations now keep the newest output when it exceeds the cap. Redaction never crosses a line.

### v1.2 (#1775)

| Op                            | Kind     | What it does                                                                                                                                                                                                                                                                                                                  |
| ----------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deploy.lan-frontend`         | approved | WP2c Stage 2 (#1734). `phase=prepare` (stage, offline build, preview on `127.0.0.1:3125`, check: production unchanged), `phase=execute` (switch with automatic verified rollback) or `phase=rollback`. Runs the **pinned** Stage 2 tool as the owner account `nexolab` (docker group, never root) in a bounded transient unit |
| `backup.health`               | read     | DR backup units and timer, presence (never contents) of `/etc/nexolab/dr-backup.json`, bundle names, sizes and modes, free space against the 20 GiB reserve                                                                                                                                                                   |
| `backup.start`                | approved | Starts the owner-installed `nexolab-dr-backup.service` once, like its timer. Refuses when the unit or its config is not installed, a run is active, or less than 28 GiB is free. Installing the unit and its keys stays an owner step (#1630)                                                                                 |
| `storage.cleanup-regenerable` | approved | New argument `build_cache=older-than-7d` (default) or `all-unused`. The approval binds it, so removing all unused build cache needs that exact approval                                                                                                                                                                       |

`service.retire-legacy-https` no longer tries `mask` on a unit whose file is a real file in `/etc/systemd/system` (the v1.1 site run returned exit 1 there). It reports what still pulls the unit in instead. On the site that is only the disabled legacy nginx unit.

**How `deploy.lan-frontend` binds what is deployed.**

- The approval fixes the phase, the artifact SHA-256 and the expected identity (`expect_current_source`, `expect_current_build`) of the dashboard being replaced.
- The agent places the artifact in `~nexolab-dev/operator-inbox/<sha256>.zip`. The broker opens it without following links and hashes it while copying into `/var/lib/nexolab-operator-deploy` (root:nexolab 0750; file 0640). Only that verified copy reaches the tool.
- Different bytes give `approval_mismatch`, and the tool is not run.
- A workspace already staged from another artifact is refused for `prepare` and `execute`. `execute` needs a prepared workspace.

### v1.3 (#1778)

| Op                      | Kind     | What it does                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage.remove-images` | approved | Removes the exact images listed in `~nexolab-dev/operator-inbox/<manifest_sha256>.json` (`{"images": [{"ref", "id"}]}`, ≤ 60). The manifest bytes must match the approved hash. Per image: NEXOLAB refs only, `protected`/`recovery`/`rollback`/`baseline`/`-base:` names refused, tag must still resolve to the listed id, no container (even stopped) may use it. `docker image rm` without `-f`; the volume set must stay identical |
| `wifi.connect-test`     | approved | One bounded `nmcli connection up` of a Wi-Fi profile (`mac=permanent` or `random`). The MAC setting is changed in memory only (`--temporary`) and restored. A random-MAC test is always brought down afterwards. Refuses unless Ethernet holds the default route and `wlan0` is not connected; reports whether Ethernet still holds it                                                                                                 |
| `wifi.profile-remove`   | approved | Removes exactly one inactive Wi-Fi profile by name. Ethernet profiles and the active connection are refused. Irreversible (the owner re-creates the profile if needed)                                                                                                                                                                                                                                                                 |

### v1.4 (#1782)

| Op                         | Kind | What it does                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage.image-references` | read | For each image of an inbox manifest, searches root-only NEXOLAB records for its full ID, 12-character ID, reference and tag. Covers release workspaces, the version-management catalog, `/var/backups/nexolab`, `/etc/nexolab-storage`, system and user units, runtime deployments and recovery. It reports the referencing files with redacted lines and flags rollback/previous/recovery/restore/keep context |

Scan rules: links are never followed; `node_modules`, `.git`, `.next`, archives and binary files are skipped; only text records up to 4 MiB are read; the scan is bounded in files and time and reports `complete`.

`storage.remove-images` now re-runs that scan on every removal. An image named in `/etc/nexolab-storage/protected-images`, or referenced in a rollback context, is skipped (`skipped_protected_or_rollback_record`), whatever the manifest says. An incomplete scan removes nothing.

The pinned Stage 2 tool builds `FROM` a local `node:` tag of the proven base, never `FROM sha256:<id>`: BuildKit resolves a bare ID as the Docker Hub repository `library/sha256` (site `prepare` on 2026-11-26). The tag is re-proven against the base ID before the build, and the image's base layers are proven after it. CI builds the pattern on a real BuildKit.

**v1.5 (#1789):** a reference located under `/var/lib/nexolab/version-management/`, `/var/backups/`, any `recovery*` directory or `/etc/nexolab-storage/` counts as recovery context, whatever the line says (`recovery_path` in the evidence). On site, the recovery catalog `recovery-cc27b609eea2` names the `minio`/`minio-mc` `RELEASE` images on lines without a rollback word; v1.4 would not have protected them.

**v1.6 (#1734):** approved `deploy.backend-loopback phase=prove` runs the pinned WP2c Stage 3 tool (`wp2c-stage3-backend.py prove --phase switch`) as the owner account in a bounded transient unit (900 s). It renders and proves every candidate and rollback Compose file against the live containers using only `docker inspect`, `docker network inspect` and `docker compose config`. It runs no `up`, no `exec` and no DNS probe, needs no backup receipt, and changes nothing in production. The proof files (0600, they hold runtime environment values) stay in the owner's workspace under `proofs/`. They are never the rollback source. The switch, drop-compat and rollback phases are not accepted by the schema; they come as a separate reviewed release bound to a #1428 receipt.

**v1.7 (#1796):**

- `deploy.backend-loopback` accepts `retain_env=CORS_ALLOWED_ORIGINS`, bound by the approval. That acknowledges the compatibility origin kept in the CORS allowlist during the dual-publish switch.
- Approved `network.tailscale-inspection-route` (#1784):
  - `apply` proceeds only from the known broken `:8443` shape (`/` on the retired 3102/3100) and only when the LAN gateway serves the Stage 2 build;
  - it saves `tailscale serve get-config --all` (root, 0600), sets `/` and `/api` to the LAN gateway and leaves `/inspection-login` untouched;
  - it verifies through Tailscale HTTPS: `/` 200, the identity is the Stage 2 build, and `/api/v1` answers;
  - any failure restores the saved configuration; `restore` puts back the newest saved configuration;
  - Funnel `:443`, `:8444` and `:8445` are never touched.

Further handlers (Stage 3 backend recreation) come as separate reviewed releases, applied by the owner with `upgrade`, with an approval per run.

## `docker.container` with bind mounts (v1.20.1, #2374)

`docker.container` failed for containers with a bind mount (for example the Telemetry Service): the template read `.Name`, which a bind mount does not have. The mounts line now uses `index . "Name"`, which is empty for a bind mount. Read-only; nothing else changes. Installed by the owner together with the next broker change.

## HTTPS release tool: the OAuth gate on a protected path (2026-12-13)

#2380 made the public root `/` the gateway's own sign-in entry page. It answers an anonymous request with 200 by design.

The pinned HTTPS tool still required a 302 on `/`. On 2026-12-13, `deploy.https-frontend execute` of the owner-approved `f896f8b2` therefore failed and rolled back to `42cb3a3a` by itself (receipt 1154, `ROLLED_BACK_VERIFIED`). The gate was intact: every dashboard path answered 302 to `/oauth2/start`.

The tool now proves the gate on `GATE_PROBE_PATH = "/api/runtime-identity"`, a path the dashboard itself answers. An anonymous public request there must get 302, 401 or 403. Its identity must never reach the request. Nothing else changes.

To install, the owner runs the installer's `upgrade` with the payload of this commit. This also brings broker 1.20.1 (#2374), which is not yet installed.

## Standing grants for frontend releases (v1.8, #1881)

The owner can let the agent release the **frontend** without a per-run approval. A grant does not add a privilege: every grantable op already exists and keeps all its run-time checks. It only replaces the single-use approval for a fixed set of ops.

| Property       | Rule                                                                                                                                                                                            |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who grants     | Root only: `sudo … nexolab-operator-broker.py grant --profile frontend-release`. The development account and the owner without sudo get exit 77. The file is root-owned, mode 0600              |
| Profiles       | Fixed in the broker code. `frontend-release` = `deploy.lan-frontend` (prepare, execute, rollback), `deploy.https-frontend` (prepare, execute, rollback, recover), `storage.cleanup-regenerable` |
| Never granted  | `deploy.backend*`, `backup.*`, `network.*`, `wifi.*`, `storage.remove*`, `service.*` — checked before any profile, so DR #1428 and the backend stay per-run owner approvals                     |
| Expiry         | 1–30 days (default 14). `revoke --profile` ends it at once; the file is kept as `*.revoked-<ts>`                                                                                                |
| Rate limit     | 1–12 production switches (`execute`) per rolling 24 h across both interfaces (default 2), rebuilt from the audit chain after a restart. Rollback and recover are never limited                  |
| Run-time gates | Unchanged: artifact SHA-256 hashed while copying into root staging, expected live identity, ≥ 20 GiB reserve plus working space, preview, automatic verified rollback on any failed check       |
| Audit          | Every grant-authorized run carries `grant {grant_id, profile, granted_by, expires_at, switch}` in the hash chain. `broker.grants` (read) shows active grants and switches used                  |
| Precedence     | An explicit `--approval` always wins over a grant                                                                                                                                               |

`deploy.https-frontend` runs the pinned v2 HTTPS release tool (#1837/#1863), installed by the installer at `/usr/local/lib/nexolab-operator/nexolab-https-frontend-release.py`, as root in a transient unit (`ProtectSystem=full`, `PrivateTmp`, `NoNewPrivileges`, bounded runtime). The arguments are exact per phase: `prepare` needs the artifact SHA-256 and its expected source/build; `execute` also needs the live identity; `rollback` needs only the live identity; `recover` takes none.

Owner, once:

```bash
bash install-operator-broker.sh upgrade <payload-dir>
sudo python3 -I /usr/local/lib/nexolab-operator/nexolab-operator-broker.py grant --profile frontend-release \
  --ttl-days 14 --max-switches-per-day 2 --reason "autonomous frontend releases"
```

## Archived workspace history in reference scans (v1.8.1, #1876)

`storage.image-references`, and the scan that `storage.remove-images` re-runs, classify references found in an archived Stage 2 workspace (`nexolab-wp2c-stage2-<sha8>-archived-<UTC>`) as `archived_history`, not rollback context, only after the replacement release is live and verified (the newest active report is a `STAGE2_FRONTEND_GREEN` execute newer than the archive, with a recorded rollback image). The live rollback image is never downgraded; Stage 3 (backend) records are not affected. Recovery paths stay recovery context. The per-image report adds `archived_history_references`. Policy: `docs/operations/release-retention-policy.md`.

## Release ZIPs in the operator inbox (v1.17, #1428)

- `storage.inbox-report` (read): for every `<sha256>.zip` in the inbox it reports:
  - the content hash against the file name;
  - the source and build recorded inside the ZIP, and whether it is LAN or HTTPS;
  - whether that release is live on LAN or is the LAN Stage 2 rollback target;
  - its position in the HTTPS release stack, and whether its `/opt` release directory exists;
  - references to its hash or file name from production, recovery, backup and workspace records on the Pi, and from the development checkout's `.project`/`docs`. Those protect like workspace records: a release-history line alone does not, a rollback, evidence, receipt or report line does;
  - the live `:3105` identity, always. Without a state file it is the stack (base configuration). A pending `transition.json` or a live identity that differs from the stack top makes the stack unknown. A LAN Stage 2 workspace without a completed execute makes the LAN rollback target unknown. Unknown means every ZIP is kept.
- A ZIP stays (`keep`) when:
  - its release is live, the LAN rollback target, or one of the top two HTTPS stack entries;
  - its release is in the HTTPS stack but its release directory is missing, so the ZIP would be the only copy;
  - a record names it;
  - anything about it is unknown or unreadable.

  Otherwise it is a `candidate`.

- `storage.remove-inbox-artifacts` (approved, never grantable) takes a hash-bound manifest `{"artifacts": [{"sha256", "source", "build", "ci_artifact": {"digest", "expires_at_unix"}}]}`. The broker is offline, so the owner-approved manifest carries the CI evidence the agent verified. A ZIP is removed only when the CI digest equals its hash and the artifact stays downloadable for at least 6 more hours (retention policy step 3). An unreachable LAN gateway, an unreadable HTTPS stack or a reference by file path keeps the ZIP. It recomputes the report and removes only candidates whose identity matches the manifest. Each ZIP is re-hashed immediately before `rm -f` of that one file, run as the inbox owner.

## Sub-paths of a workspace for DR space (v1.16, #1428)

- `storage.workspace-tree workspace=<name> path=<rel>` (read) lists the children of one sub-path of a Commander workspace. Protected workspaces are included, such as the owner's `nexolab-platform` checkout. For each child it reports the lstat size, the git state (`ignored`, `untracked`, `modified`, `tracked`; from `git status` and `git ls-tree` run as the owner with hooks and fsmonitor disabled), recovery-like names, regenerable names, nested repositories and the largest file suffixes. Sizes count each inode once; `freeable_bytes` excludes hard links shared with files outside the path, because deleting one copy of a deduplicated archive frees nothing. It also lists uncommitted tracked changes. No file contents are read.
- `storage.remove-workspace-paths manifest_sha256=<sha>` (approved, never grantable) removes the exact sub-paths of a hash-bound manifest `{"workspace": …, "paths": [{"path", "bytes"}]}`. A path is skipped if any of these holds:
  - it contains a tracked file;
  - git does not report it as ignored or untracked;
  - any of its components has a recovery, evidence, backup, rollback or key name, or is an evidence, receipt or key file (also when the file itself is selected);
  - anything below it is a nested repository (a `.git` directory or file, so worktrees and submodules count, or a bare repository root), a protected directory name or an evidence/receipt/rollback/backup/key file; generic regenerable directories ignored by git are exempt from the name rule only;
  - the safety scan of the subtree did not complete, or an ancestor between the workspace and the path is its own checkout (`.git`);
  - a record outside the path names it (generic regenerable names such as `node_modules` must instead be ignored by git);
  - it is larger than the approved size by more than 10 % (inode-deduplicated, the same measure as the inventory).

  Deletion runs as the owner with `rm -r --one-file-system`. Paths are plain relative paths with no `..`, `.git` or symlink component. Two paths with the same non-regenerable base name are refused in one manifest, because references are keyed by base name.

## `:8444` route verification and restore (v1.15, #1903)

`network.tailscale-lan-route` verifies authentication with `/api/v1/auth/session` = 401. Through the gateway, `/api/v1/telemetry/latest` answers 400 before authentication (organization header required). That is recorded but not required. On the Pi, `tailscale serve set-config --all` exited 0 without changing the live handler. A failed `apply`, and `action=restore`, therefore re-apply the previous `/` handler explicitly from a `lan-route-handler-8444-*` record saved next to the backup, use `set-config` only as a fallback, and report `restored: true` only after the live status matches. A backup from before v1.15 has no handler record; its restore is reported as unverified (`restored: null`).

## Automatic Stage 2 archive before a LAN release (v1.14, #1898)

`deploy.lan-frontend phase=prepare` with a new artifact no longer needs the owner's manual `mv`. If the active `commander-workspaces/nexolab-wp2c-stage2` is still staged with another artifact, the broker renames it to `nexolab-wp2c-stage2-<sha8>-archived-<UTC>Z`, running as the owner (`mv -n -T`, nothing deleted). It first verifies and stages the approved artifact (a missing or swapped ZIP leaves the workspace untouched), and renames only when the newest report in the workspace is a `STAGE2_FRONTEND_GREEN` execute of exactly `expect_current_source` / `expect_current_build`. An unfinished prepare, a rollback, a failed execute or any other identity is refused (`precondition_failed`), and nothing changes. If a later prepare step fails before the candidate is built (for example the disk-reserve gate in `stage`, or `build`), the broker moves the partial workspace aside to `nexolab-wp2c-stage2-failed-prepare-<UTC>Z` (not deleted) and renames the live workspace back, so `phase=rollback` keeps working. After a successful build, a failed `preview` or `check` keeps the prepared workspace so the next `prepare` with the same artifact resumes there (a rebuild would refuse the existing tag); production is unchanged and the live records stay in the archive. `execute` and `rollback` never archive. The archived records stay rollback context under the v1.8.1 history rule until the new release is live and verified.

## Workspace retention (v1.13, #1876)

- **`storage.workspace-report` (read, heavy):** for every Commander workspace: allocated bytes (one filesystem, links never followed, ≤ 500 000 files), newest mtime, class (`candidate`, `protected`, `referenced`, `other`) and up to five references. A workspace is `referenced` when its name appears in release, recovery, backup, systemd or project-state records, in the development checkout's `.project`/`docs`, or in another workspace on a rollback/evidence/receipt/report line. Non-NEXOLAB names are masked.
- **`storage.remove-workspaces` (approved, never grantable):** removes the exact workspaces of a hash-bound inbox manifest `{"purpose", "workspaces": [{"name", "bytes"}]}` (≤ 20). Refused unless every entry is a NEXOLAB name outside the protected patterns (recovery, backup, evidence, rollback, baseline, protected, keep, retain, custody, DR, key, the active Stage 2/3 and platform checkouts), a real directory owned by the owner on the workspace filesystem, has no protective reference, and is not larger than the approved size (+10 %); entries failing the reference or size check are skipped and reported, the rest are removed. Deletion runs **as the owner, never root**, in a bounded transient unit: `rm -r --one-file-system --preserve-root` (no `-f`); it stops at the first failure.

## Tailscale `:8444` through the LAN gateway (v1.12, #1874)

Approved `network.tailscale-lan-route action=apply` retargets only `:8444` `/` to the LAN gateway (`http://127.0.0.1:80`), which already serves the LAN and `:8443`. Since WP2c Stage 2 the dashboard is same-origin, and `:8444` proxied straight to the dashboard container, so `/api` answered a Next.js 404 and the WebSocket did not upgrade.

- **Precondition:** `:8444` has exactly one handler, `/` → `http://<loopback or Docker 172.16/12 address>:3000`, and the LAN gateway serves a Stage 2 build. Anything else is refused with nothing changed.
- **Change:** saves `tailscale serve get-config --all` (0600, `/var/lib/nexolab-operator/tailscale/lan-route-before-8444-<UTC>.json`), then sets one path. Funnel is never touched.
- **Verification through Tailscale HTTPS:** pages 200, identity = LAN build, `/api/v1/telemetry/latest` 401 without a token, WebSocket upgrade 101, and every other serve entry (`:443`, `:8443`, `:8445`, TCP) byte-identical. Any failure restores the saved configuration.
- **Undo:** `action=restore` (newest `:8444` backup). `network.*` is never grantable, so each run needs an owner approval.

## Telemetry storage report (v1.11, #1551)

`telemetry.storage-report` (read, heavy) measures the PostgreSQL volume `nexolab-central-postgres-data` on disk with `lstat()` only: cluster bytes, `pg_wal`, bytes per database under `base/`, and the 15 largest relation files (segments, FSM and VM grouped by relfilenode). It never reads file contents, runs no SQL and runs no command inside a container, so no measurement value is read. Each run appends a snapshot (0600, ≤ 400 lines) to `/var/lib/nexolab-operator/telemetry-growth.jsonl`; from a snapshot 20 h to 8 days old it reports bytes per day for the cluster and for each large relation file, and the days until the 20 GiB reserve.

Relation file numbers map to table names with one owner-run catalog query (read-only, no values):

```bash
docker exec nexolab-central-postgres-1 psql -X -At -U nexolab -d nexolab -c \
  "select relfilenode, relname, pg_total_relation_size(oid) from pg_class where relfilenode in (<numbers>)"
```

## Use (development account)

```bash
python3 docs/operations/operator-broker/nexolab-operator.py broker.list
python3 docs/operations/operator-broker/nexolab-operator.py system.power
python3 docs/operations/operator-broker/nexolab-operator.py logs.unit unit=nexolab-lan-gateway.service lines=50
python3 docs/operations/operator-broker/nexolab-operator.py logs.kernel filter=power boot=-1
python3 docs/operations/operator-broker/nexolab-operator.py docker.container name=<container>
```

Exit 0 means ok, 2 rejected and 3 unreachable (not installed or stopped). `--json` prints the raw response with the receipt.

## Owner installation (once)

The owner gets one command with the SHA-256 of `install-operator-broker.sh`. That script pins the broker, both units and the inventory handler. It copies them into a root-only staging directory, verifies them there, then installs:

- `/usr/local/lib/nexolab-operator/` (root, 0755);
- `/etc/systemd/system/nexolab-operator-broker.{socket,service}`;
- `/etc/nexolab-operator/approvals` and `/etc/nexolab-operator/grants` (root, 0700);
- `/var/log/nexolab-operator` (root:nexolab-dev, 2750: audit receipts readable by the dev group);
- `/var/lib/nexolab-operator/reports` (root, 0700: raw inventory reports never reach the dev account).

It enables only the socket and then proves:

- the owner account, which is not in the socket group, is refused by the kernel at the socket file (`EACCES`);
- root is refused by the broker (`unauthorized_peer`);
- the development account, called inside a transient unit with the dev-session sandbox (`NoNewPrivileges`, `ProtectSystem=strict`, `PrivateDevices`, no Docker socket), can list operations and read `system.summary`;
- the audit chain verifies, and the socket, file modes and service sandbox match the final state.

Any failure removes everything it installed and verifies the removal (`ROLLBACK_VERIFIED`, otherwise `HARD_BLOCKER_ROLLBACK_INCOMPLETE`). The staging directory is always deleted.

CI (`operator-broker-install-acceptance.yml`) performs the real installation on a disposable runner with systemd, with an owner account outside the socket group. It also covers a tampered payload, a failure during installation, a foreign container that must stay invisible, a NEXOLAB container logging a secret, and uninstall. Production services, containers, networks and credentials are not touched.

```bash
bash install-operator-broker.sh upgrade <payload-dir>   # verify new pins, snapshot, replace; failure restores the previous version
bash install-operator-broker.sh rollback                # back to the version retained by the last upgrade (run again to roll forward)
bash install-operator-broker.sh status
bash install-operator-broker.sh uninstall   # keeps audit log and reports as evidence
```

**Upgrade with automatic rollback (v1.2).**

1. `upgrade` verifies the new pins first. A bad payload changes nothing.
2. It copies the installed code and units into `/var/lib/nexolab-operator/previous.pending` (root, 0700) with a SHA-256 manifest.
3. It installs the new version and runs the full acceptance on the real socket.
4. If any step fails, including a payload changed after the check, it verifies the snapshot manifest, reinstalls the previous version, runs the same acceptance and prints `OPERATOR_BROKER_UPGRADE_ROLLED_BACK version=<previous>` (exit 3).
5. Only if the previous version also fails does it fall back to verified removal (`ROLLBACK_VERIFIED` or `HARD_BLOCKER_ROLLBACK_INCOMPLETE`).
6. After a successful upgrade, `previous/` holds the replaced version for `rollback`.

CI installs the merged v1.1 from history and injects a failure after the v1.2 install (the test-only `NEXOLAB_OPERATOR_TEST_FAULT=after-install`, which can only cause a rollback). It proves the byte-identical v1.1 is back and accepted, then upgrades, rolls back and rolls forward.

Owner approval of a gated operation, when such an operation exists:

```bash
sudo python3 -I /usr/local/lib/nexolab-operator/nexolab-operator-broker.py approve --op <op> --arg key=value --ttl-minutes 30 --reason "<why>"
```

The printed `approval_id` is given to the agent, which passes it with `--approval`. It is valid once, for exactly those arguments.

## Verification

`tests/test_ci_operator_broker.py` runs the broker on a real Unix socket with real peer credentials. In its test mode (refused as root) it checks:

- an unauthorized peer, unknown and shell-like ops, extra, missing and mistyped arguments, injection and traversal values;
- replay and stale timestamps, oversized requests and redaction;
- timeout, output cap and concurrent mutation;
- approvals: missing, mismatched, expired, mode 0644 and 0622, symlinked, and the single-use path;
- tampering with the audit chain;
- refusal to start with a writable broker, install directory or handler, or a symlinked handler;
- standing grants (#1881): no grant, active, out-of-profile arguments, never-grantable ops, expired, mode 0644, over-long expiry, the rate limit and its rebuild from the audit chain, rollback never limited, approval precedence, root-only `grant`/`revoke`;
- the root-only `approve`, the unit hardening, `systemd-analyze verify`, and that the installer pins match the files.

## Grant switch ceiling 12 (v1.18, #2027)

The Product Owner raised the ceiling of a standing grant to 12 production switches (`execute` of `deploy.lan-frontend` or `deploy.https-frontend`) per rolling 24 h; the TTL ceiling stays 30 days. Nothing else changes: the fixed profiles and their arguments, `NEVER_GRANTABLE`, single-use approvals and their precedence, rollback/recover outside the limit, the audit hash chain, the mutation lock and the release tools' disk reserve (20 GiB plus working space). The count of used switches is rebuilt from the audit chain when the broker starts, so an upgrade keeps the switches already used. An existing grant keeps its own limit until the owner replaces it:

```bash
sudo python3 -I /usr/local/lib/nexolab-operator/nexolab-operator-broker.py grant --profile frontend-release \
  --ttl-days 30 --max-switches-per-day 12 --reason "pilot frontend releases (#2027)"
```

## LAN prepare space check and failed-prepare leftovers (v1.19, #2033)

Installed on `nexolab-edge-01` on 2026-12-03 over 1.18.0 (owner package, audit chain verified, the 12-switch grant unchanged); 1.18.0 is retained for `install-operator-broker.sh rollback`.

`deploy.lan-frontend phase=prepare` first checks that the build can be reached: free space must cover the Stage 2 build threshold (20 GiB reserve + 3 GiB working space) plus what is still to be copied (the verified root copy of the ZIP) and extracted (the uncompressed size of the ZIP members written to the workspace `artifact/`) plus a 256 MiB margin. Otherwise it refuses with `insufficient_space` before anything is archived, copied or extracted. Only a prepare that resumes a workspace staged with the same artifact and already built has no build ahead and is not checked (the live workspace's `build.json` of the previous release never counts); `execute` and `rollback` are never blocked by it.

A failed prepare is still moved aside as `nexolab-wp2c-stage2-failed-prepare-<UTC>Z` with its reports, `stage.json` and logs, but its regenerable `artifact/` and `.artifact.staging/` (the verified copy of the CI ZIP contents, re-created by the next prepare) are removed as the owner. Failed attempts therefore no longer accumulate. The free-space check uses the tighter of the root copy's and the workspace's filesystems.

After a GREEN `execute` (LAN or HTTPS) the verified root copies of release ZIPs in `/var/lib/nexolab-operator-deploy` are pruned to the executed one plus the 3 newest others (`deploy_copies_removed` in the result). Rollback never reads these copies (LAN rolls back to the Stage 2 image, HTTPS to its `/opt` release), and `execute` re-copies an artifact from the inbox when needed. The archive and restore of the live workspace, resume after a built candidate, rollback, approvals, grants and audit are unchanged.

## DR backup on an external SSD (v1.20, #1428)

Not installed yet. `backup.start` checks where the DR bundle goes:

- **`/var/backups/nexolab/dr` is a mount on another file system than `/`** (a dedicated capture SSD). The broker requires all three:
  - ≥ 28 GiB free on that medium (8 GiB bundle cap + 20 GiB reserve);
  - ≥ 20 GiB free on the root SSD;
  - `nexolab-dr-backup.service` requiring the mount (`RequiresMountsFor`, drop-in `docs/operations/dr-external-capture/20-external-capture.conf`), so a missing medium fails the unit instead of writing into the root SSD.
- **Otherwise** the rule of 1.19 is unchanged: ≥ 28 GiB free on the root SSD.

`backup.health` adds `backup_dir_external_mount` and `backup_dir_free_gib`; `free_gib` stays the root SSD. Nothing on the medium is opened by the broker. `backup.start` stays approval-only and never grantable. Procedure: [`../dr-1428-external-capture.md`](../dr-1428-external-capture.md).

**Same-origin artifact on the HTTPS path (v1.20, #2330, ADR 0013).** `deploy.https-frontend` (pinned tool `nexolab-https-frontend-release.py`) accepts two artifacts:

- a protected-HTTPS build, as before;
- a same-origin build: `api_base_url=same-origin`, `websocket_url=same-origin`, `external_https_stage=false`, local auth.

Its browser requests go to the origin that served the page, which behind Funnel are the same `https` URLs. Its server-side calls use the unit's private `NEXOLAB_SERVER_API_BASE_URL`, which the `:3105` unit already sets. A build with an absolute LAN origin, any auth other than local, or only one endpoint same-origin stays refused. The approval, grant and rollback rules of the operation are unchanged.
