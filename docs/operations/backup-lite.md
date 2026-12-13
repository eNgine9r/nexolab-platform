# Backup Lite (#2360): nightly verified backup on the Pi

Status: **prepared, owner-run. Nothing is installed.** DO NOT install until the owner approves. The agent never installs, enables or starts these units.

Backup Lite automates the daily part of DR #1428 (ADR 0014, WP-BL1). It does not replace key custody, the off-device copy (#1631) or the isolated restore on another host (#1632).

## What one run does

1. **Capture** with the existing #1630 tool and `/etc/nexolab/dr-backup.json`. Only the lock file moves into `/run/nexolab-backup-lite`, because the sandbox keeps `/run` read-only. No container is stopped or restarted.
2. **Authenticate** the whole encrypted stream with the key (`nexolab-dr-stream.py verify`).
3. **Same-host restore check**: `nexolab-dr-isolated-restore.py` in `mode=local` restores the bundle into new, empty `nx-dr-lite-<run>` containers and volumes on this host. It needs no password (see [Restore-check sign-in](#restore-check-sign-in-no-password)).
4. **Mark the set verified**: `<bundle-stem>.verified.json` with hashes and timestamps. The key is never written.
5. **Off-device copy** with the #1631 tool, only when the config names an enrolled destination. Off by default.
6. **Retention** of this runner's own sets (rules below).
7. **Metrics**: `backup-lite.prom` in the Prometheus textfile directory.

Any failed step keeps every existing set and ends the run with a non-zero exit code. Retention runs only after every earlier step passed. The runner itself never opens the key; each step gets the key file path.

## What is and is not DR evidence

| Result                                | Shows                                                                                                                                                                                                                                                                                  | Does not show                                                                                             |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `CAPTURED_RESTORE_UNVERIFIED` (#1630) | a complete encrypted bundle was written                                                                                                                                                                                                                                                | that it decrypts or restores                                                                              |
| `LOCAL_RESTORE_VERIFIED` (this run)   | the bundle authenticates with the key; PostgreSQL restores into a fresh server with the same row count per table; objects, MQTT and SQLite stores match; the application gets ready; the restored API accepts a token signed with the restored key for an account of the restored data | recovery after the loss of this host, key custody, an off-device copy, an offline restore on another host |
| `PASS` (#1632 site mode)              | an isolated restore of the off-device copy on another host                                                                                                                                                                                                                             | —                                                                                                         |

A `LOCAL_RESTORE_VERIFIED` receipt is a **same-host check; not off-device DR evidence (#1632)**. It never sets `isolated_restore_verified`, and the #1428 gate stays as it is.

## Safety on the production host

The restore runs on the production host, so `mode=local` keeps every #1632 isolation rule except two:

- **Not applicable: same host.** "Production unreachable" and "internet disconnected" cannot be proven on the production host. They are recorded as not applicable. They are never waived and never count as passed.
- **Production containers and volumes** are expected and never touched.

Unchanged from #1632:

- production endpoint variables in the environment refuse the run;
- `--internal` network, no published ports, `--pull never`, digest-pinned or approved images;
- only new `nx-dr-lite-<run>` resources with a run label;
- a fresh work directory;
- the plaintext staging directory is removed on success and on failure;
- teardown removes only the run's own labelled resources.

Added for the same host:

| Guard                       | Rule                                                                                                                                                                                                                         |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Per-container limits        | `--memory`, `--memory-swap` equal to `--memory` (no swap), `--cpus`, `--pids-limit` on every container. Defaults: PostgreSQL 256 MiB, telemetry 320 MiB, object storage 96 MiB, MQTT 48 MiB, helper 192 MiB, 1 CPU, 256 PIDs |
| Limits applied              | each service container is inspected; a missing limit fails the run                                                                                                                                                           |
| Start guard (memory)        | `MemAvailable` ≥ sum of the limits (912 MiB) + 512 MiB reserve = 1424 MiB                                                                                                                                                    |
| Start guard (load)          | 1-minute load ≤ 0.75 × CPUs                                                                                                                                                                                                  |
| Start guard (disk)          | free space ≥ 20 GiB + estimated restore size, on the staging and the Docker file systems                                                                                                                                     |
| Watch during the restore    | `MemAvailable` below 512 MiB: the run's own containers are removed at once, the restore stops and cleans up                                                                                                                  |
| Unit (the runner and steps) | `Nice=19`, idle CPU and I/O class, `CPUWeight=10`, `IOWeight=10`, `CPUQuota=60%`, `MemoryMax=768M`, and the same sandbox as `nexolab-dr-backup.service`                                                                      |

A guard refusal ends the run with exit 78 (`BLOCKED_RESTORE`). The bundle is kept as an unverified set.

## MQTT store check (#2388)

The store `mqtt-dynamic-security` is the central broker's data volume (`nexolab-central-mqtt-data`). What the restore check verifies depends on how that broker keeps its state. The installer reads the mode from the running broker's config, so it is never inferred from a backup. That config is the bind-mounted `mosquitto.conf`, or, for the NEXOLAB dynamic-security image, which bakes its config in, the image's fixed entrypoint and command.

| `restore.mqtt.broker` | Site                                                                                                                                                        | Required check                  | What passes                                                                                                                                                                                                                                                                                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `persistence`         | `nexolab-edge-01`: `eclipse-mosquitto:2.0.22` with `mosquitto.central.conf`, which is anonymous, has `persistence true` in `/mosquitto/data/` and no plugin | `mqtt.persistence_restored`     | The restored tree equals the archive. `mosquitto.db` (or the configured `persistence_file`) is present with the Mosquitto persistence header. The archive holds **no** `dynamic-security.json`. The broker starts on the restored data with persistence on (generated read-only config, no listener) and reports `running`. Mosquitto refuses a file it cannot load |
| `dynamic-security`    | The reference architecture (`compose.central-mqtt-security.yaml`)                                                                                           | `mqtt.dynamic_security_present` | `dynamic-security.json` with at least one client and one role; the broker starts. A missing file is a failed check with a reason                                                                                                                                                                                                                                    |

Nothing is created to make a check pass, and no MQTT check is waived. A `dynamic-security.json` in a persistence-mode archive means the site's broker changed: the run fails, and the owner re-runs the installer so the mode is derived again. The installer refuses topologies the check does not cover: `include_dir`, static credential, ACL or TLS files, another plugin, or persistence off.

The first real run (2026-12-13, run `20261213T055151Z-1ef742`) ended `FAILED_RESTORE` because the tool assumed `dynamic-security` on this persistence-only broker. The CI workflow `backup-lite-mqtt-restore` reproduces the Pi's broker with real Docker. It publishes a retained message, archives the volume like the capture, then restores it with the tool's own helper and config. The restored broker must serve that message, and a corrupt persistence file must never pass.

## Equipment photos through the restored API (#2391)

The check `object_storage.images_served_by_api` fetches a sample of up to 16 photos through `GET /api/v1/equipment/{id}/images/{image}/content`. The installer derives the starting limit from the running service. The owner run after #2389 failed this check because some historical images exceed even the live limit, which equals the 1.5 MiB default. The deployed API rejects reads above that threshold with HTTP 503.

The journal includes a compact summary for each failed check. For local image responses it reports aggregate counts only. The CI workflow `backup-lite-restore` repeats the whole photo path with real Docker, using the telemetry service and VersityGW built from the backend deployed on the Pi:

1. upload through the API;
2. DR-A's `capture_directory()`;
3. the restore tool's helper;
4. a read-only VersityGW with new credentials;
5. `restored_telemetry_env()`.

## Restore-check sign-in (no password)

In `mode=local` the restore check needs no account, no password and no password file (#2376). After the restored Telemetry Service is ready, it:

1. reads one account and its organization from the **restored** database: an active local account with an active membership in an active organization that may read telemetry and dashboards (the administrator role, or explicit `telemetry.read` and `dashboard.read` grants). The least-privileged account comes first, then the oldest organization, then the username. That organization is also the restored service's default organization;
2. adds a session row for that account to the **restored** database, valid for 10 minutes, with a random refresh-token hash whose token is never known;
3. signs an access token with the **restored** local-auth private key, kept in memory since the restore decrypted it. The token carries exactly the claims the Telemetry Service issues for a local login and checks: `iss`, `aud`, `sub`, `iat`, `nbf`, `exp` (5 minutes), `jti`, `sid` (the new session) and `typ` = `access`;
4. calls the restored API with it. `/api/v1/auth/session` must name the account and its organization, and an organization-scoped telemetry read must succeed. The same claims signed with a throwaway key must be refused (401);
5. revokes the session row.

The check `local_auth.restored_key_token_accepted` passes only if all of that holds. Together with `local_auth.keypair_matches`, it shows that the restored key pair, the account data and the API authorization work together.

The token reaches the restored API on stdin only. The token and the key are never written to a file, a log, the receipt or stdout. The receipt records that the check passed, the claim names, HTTP status codes and yes/no results. It records no account, organization or claim value.

Production accounts, keys and the production API are never used: everything above happens in the `nx-dr-lite-<run>` copy, which teardown removes.

The configuration accepts no `restore.local_auth.username`, `password_file` or `organization_id` any more. A config that still has them is refused with a message; re-run the installer. Only `restore.local_auth.issuer` and `audience` may be set; the defaults are `urn:nexolab:local` and `nexolab-api`, the same values for the token and the restored service. The #1632 `site` and `rehearsal` modes keep their password login unchanged.

## Existing equipment images (#2390)

The telemetry API applies its upload limit on reads too. In local mode the restore check selects up to 16 images in database order for the restored account's organization. It compares every referenced object's size and SHA-256 against the restored tree, including objects outside that sample.

When a sampled image exceeds the configured limit (default 1.5 MiB), only the disposable telemetry container gets an increased `EQUIPMENT_IMAGE_MAX_BYTES`. The value is the largest sampled size, up to 2 MiB. The archive tree, object references and preceding object checks must pass first. Invalid sizes and samples above that ceiling stop verification. The private receipt records any change in `local_image_read_limit`. The probe performs reads only. Site and rehearsal modes keep their existing configuration.

Every requested image must return HTTP 200 exactly once with its original SHA-256. The failure summary reports counts by status without identifiers or file contents. Local success with the adjusted limit leaves rendering in the live application unverified. Production limits, uploads and stored files are unchanged.

## Retention

Retention only looks at top-level files in `/var/backups/nexolab/dr` that are named like a #1630 bundle set (`nexolab-dr-<UTC>-<hex>.*`) **and** have this runner's run record (`<stem>.backup-lite.json`).

- It never enters a directory. `protected/` holds release backups and is never rotated.
- A set without a run record (for example from the Operator Broker's `backup.start`) is never deleted.
- It keeps at least `keep_verified` newest verified sets. The default is 2 and less than 2 is refused. Their bundles are re-hashed before anything is deleted.
- It never deletes an unverified set that is newer than the newest verified set.
- It deletes an older set only when at least `keep_verified` newer verified sets exist.
- It deletes file by file, never recursively, and logs every decision to the journal.

When free space would fall below the 20 GiB reserve, the run reports `BLOCKED_CAPACITY` and stops. It never deletes verified sets to make room.

## Before installing (owner)

- DR-A is installed (`dr-site-activation-1428.md`): `/etc/nexolab/dr-backup.json`, the key, `/usr/local/lib/nexolab-dr/`.
- The production stack is running: `nexolab-central` telemetry-service, postgres, minio (object storage) and mqtt.
- No restore-check account or password is needed.

## Package (agent; no host change)

The agent stages the files listed in [`backup-lite/package-files.txt`](backup-lite/package-files.txt) from one merged `main` commit into a new directory under `~nexolab-dev/owner-outbox/`, and writes `SHA256SUMS`:

```bash
C=<merged-main-commit>; D=~/owner-outbox/backup-lite-${C:0:12}
mkdir "$D" && grep -v '^#' docs/operations/backup-lite/package-files.txt | while read -r f; do git show "$C:$f" > "$D/$(basename "$f")"; done
echo "$C" > "$D/SOURCE_COMMIT" && (cd "$D" && sha256sum -- * > SHA256SUMS && chmod 0444 -- * && sha256sum SHA256SUMS)
```

The owner gets the install command below with the package directory `P` and the hash `H` of `SHA256SUMS` filled in.

## Install (owner; one command; no data or service change)

```bash
P=/home/nexolab-dev/owner-outbox/backup-lite-<commit12>; H=<sha256-of-SHA256SUMS>; T=$(mktemp -d)
sudo cp -a "$P"/. "$T"/ && cd "$T" && echo "$H  SHA256SUMS" | sha256sum -c - && sha256sum -c SHA256SUMS && sudo python3 -I -B install-backup-lite.py --sums-sha256 "$H"
```

The copy into a private temporary directory keeps the files from changing after the check. `install-backup-lite.py` (standard library only) then:

1. checks `SHA256SUMS` against `H` again, and every package file against `SHA256SUMS`. A file that is not listed, or a symlink, refuses. The bytes it verifies are the bytes it installs;
2. checks that the DR-A tools in `/usr/local/lib/nexolab-dr/` (`nexolab-dr-scheduled-backup.py`, `nexolab-dr-stream.py`, `nexolab-volume-archive.py`) are byte-identical to the package copies;
3. checks that Backup Lite is not running;
4. derives `/etc/nexolab/backup-lite.json` from the running host, with no `CONFIRM-` value left:
   - `images` and `approved_image_ids`: the immutable image ID of the one running `nexolab-central` container of each of telemetry-service, postgres, minio and mqtt. The restore check names each image by that ID, never by its tag. Loading a release bundle may re-point a tag such as `postgres:16-alpine` to another image, which blocked the first install on 2026-12-13; a moved tag now changes nothing;
   - `production_hosts`: this host's name and its global addresses (`ip -j address`), without Docker bridges, loopback, link-local or temporary addresses;
   - `dr_config`: the `--config` of the installed `nexolab-dr-backup.service` (default `/etc/nexolab/dr-backup.json`). Its `output_dir` must be `/var/backups/nexolab/dr` and its key file must exist; the key is never opened. The PostgreSQL user and database come from its `pg_dump` command;
   - the object storage bucket: only the `OBJECT_STORAGE_BUCKET` entry is read from the telemetry container;
   - `restore.telemetry_settings` (#2391): the production settings that change what the restored API answers. Only the `EQUIPMENT_IMAGE_MAX_BYTES` entry is read from the telemetry container. When it is unset, the application default applies on both sides;
   - `restore.mqtt` (#2388): the MQTT broker mode, read from the `mosquitto.conf` bind-mounted into the running `mqtt` container. See [MQTT store check](#mqtt-store-check-2388);
   - the template defaults for everything else.

   Docker is used with `ps` and `inspect` only, through format templates that return the named fields and no secret. Steps 1 to 4 only read; a refusal there changes nothing;

5. installs the scripts into `/usr/local/lib/nexolab-dr/` (root, `0755`; the SQL and JSON `0644`) and the service and timer into `/etc/systemd/system/` (root, `0644`). It writes the config (root, `0600`), then runs `systemctl daemon-reload` when a unit changed. It does not install the optional off-device drop-in;
6. runs `systemd-analyze verify` on both units and the runner `--plan`;
7. prints one verdict line and the next commands.

It never enables or starts the timer or the service.

Expected last lines:

```text
BACKUP_LITE_INSTALLED_OK source_commit=<commit> config=/etc/nexolab/backup-lite.json files_changed=9 service=not-started timer=not-enabled
NEXT first manual run (owner, once; minutes): sudo systemctl start nexolab-backup-lite.service
THEN confirm it ended with "status": "VERIFIED": sudo journalctl -u nexolab-backup-lite.service -o cat --no-pager | tail -n 40
LATER a separate owner decision, only after a VERIFIED first run: sudo systemctl enable --now nexolab-backup-lite.timer
```

Otherwise the verdict is `BACKUP_LITE_INSTALL_REFUSED <reason> <detail>`, followed by what was changed, if anything. Nothing is enabled or started either way.

| Reason                                                          | Meaning and next step                                                                                             |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `SUMS_MISMATCH`, `CHECKSUM_MISMATCH`, `PACKAGE_*`               | the package is not the one delivered; ask the agent for a new package                                             |
| `DR_A_NOT_INSTALLED`, `DR_A_TOOL_DIFFERS`                       | DR-A is missing or from another commit; install DR-A, or use the package built from the DR-A commit               |
| `DR_CONFIG_*`, `DR_OUTPUT_DIR_MISMATCH`, `DR_KEY_MISSING`       | the DR-A config is missing or differs from the documented one                                                     |
| `CONTAINER_MISSING`, `CONTAINER_AMBIGUOUS`                      | not exactly one running container of a production service; re-run when the stack is healthy                       |
| `IMAGE_REFERENCE_MOVED`                                         | an image tag now names another image than the running container; finish or roll back the release, then re-run     |
| `HOST_ADDRESS_MISSING`, `BUCKET_AMBIGUOUS`                      | a value cannot be derived safely; share the line                                                                  |
| `BACKUP_LITE_RUNNING`                                           | a run is in progress; re-run after it has ended                                                                   |
| `SYSTEMD_VERIFY_FAILED`, `PLAN_BLOCKED`, `DAEMON_RELOAD_FAILED` | the files are installed but the check failed (for example `BLOCKED_CAPACITY`); nothing is enabled; share the line |

Re-running is safe. Identical files are left as they are; the timer and the service are not touched. A config that differs is first kept as `/etc/nexolab/backup-lite.json.<UTC>.bak`, then replaced. An `offdevice_copy` the owner set is carried over. **Re-run the same command with a new package after a release that changes an image**; until then the restore check refuses the new image.

## Check (owner; reads only; the installer already ran both)

```bash
sudo systemd-analyze verify /etc/systemd/system/nexolab-backup-lite.service /etc/systemd/system/nexolab-backup-lite.timer
sudo python3 -I -B /usr/local/lib/nexolab-dr/nexolab-backup-lite.py --config /etc/nexolab/backup-lite.json --plan
```

Expected: no output from `systemd-analyze verify`, then one JSON line with `"status": "PLAN_OK"` and a retention preview. `--plan` captures, restores and deletes nothing. Exit 78 names the configuration or capacity problem.

## First run (owner; once, by hand)

```bash
sudo systemctl start nexolab-backup-lite.service             # returns when the run ends (minutes)
systemctl status nexolab-backup-lite.service --no-pager
sudo journalctl -u nexolab-backup-lite.service -o cat --no-pager | tail -n 40
sudo ls -l /var/backups/nexolab/dr/
cat /home/nexolab/nexolab-platform/runtime/observability/backup-lite.prom
docker ps -a --filter label=nexolab.dr.restore.prefix --format '{{.Names}}'
```

Expected:

- the journal ends with `"event": "run_end"` and `"status": "VERIFIED"`;
- the backup directory has the new bundle, its receipt, `.backup-lite.json`, `.local-restore.json` and `.verified.json`;
- `nexolab_backup_lite_last_run_ok 1`;
- the last command prints nothing (no restore container left).

Any other result: keep everything as it is and share the journal lines.

## Release rehearsal (#2405; owner, by hand)

Before a backend release, one run of `nexolab-backup-lite-rehearsal.service` rehearses the release on a fresh restored copy of the site's own data. It is a normal Backup Lite run with the same sandbox and lock. After the restore check passed, the same disposable copy goes through:

1. the candidate Telemetry Service image's `alembic upgrade head`, timed;
2. the candidate API: ready, then the restore check's own token, organization-scoped read and image probes;
3. the candidate's `alembic downgrade <rollback_to>`, timed. Every table of the archive must have its row count again, and the newest reading per channel must be unchanged;
4. the previous (production) image: ready and the same probes on the downgraded copy.

The stage never changes the backup's own verification. It never touches a production container, volume or service. Its checks, timings and status are kept in the set's `.local-restore.json` under `release_rehearsal`.

`/etc/nexolab/release-rehearsal.json` (root, 0600) names the candidate. The candidate image must already be loaded from the release's Offline Bundle; its id must match exactly, or the restore is refused before anything starts:

```json
{
  "candidate_image": "<the bundle's telemetry image reference>",
  "candidate_image_id": "sha256:<64 hex>",
  "rollback_to": "20261116_0039"
}
```

```bash
sudo systemctl start nexolab-backup-lite-rehearsal.service    # returns when the run ends
sudo journalctl -u nexolab-backup-lite-rehearsal.service -o cat --no-pager | grep -E '"release_rehearsal"|"run_end"'
```

Expected: a `"event": "release_rehearsal"` line with `"status": "PASS"` and the upgrade and downgrade times, then `run_end` with `"status": "VERIFIED"`, exit 0. Exit 3 means the set is verified but the rehearsal did not pass. The failed check names are in the same line. The unit has no timer and is never enabled. A rehearsal run skips the off-device copy (the nightly unit makes it), and a memory-watch trip during the rehearsal fails only the rehearsal.

CI runs the same round trip with real Docker on every migration change (`release-rehearsal.yml`). There, the database of the deployed backend is upgraded by the candidate, served, downgraded and served by the deployed backend.

## Timer (separate approval, after a good first run)

```bash
sudo systemctl enable --now nexolab-backup-lite.timer
systemctl list-timers nexolab-backup-lite.timer --no-pager
```

The timer runs nightly at 03:15 (plus up to 20 min). `Persistent=true` catches up a missed run after boot.

## Off-device copy C in two commands

[`backup-lite/nexolab-dr-copy-c.py`](backup-lite/nexolab-dr-copy-c.py) wraps the #1631 tool for a USB disk or stick plugged into the Pi. Run it as root. The key never leaves the Pi; only the encrypted bundle is copied.

```bash
# once per new medium; formats that partition only. First read its disk serial:
lsblk -dno NAME,MODEL,SERIAL
sudo python3 -I -B nexolab-dr-copy-c.py prepare --partition /dev/sdX1 --confirm-serial <SERIAL>

# each copy: the newest set that reached LOCAL_RESTORE_VERIFIED; then store the medium apart from the Pi
sudo python3 -I -B nexolab-dr-copy-c.py copy
```

`prepare` refuses:

- the disk that holds `/`, the backups or the key;
- a mounted partition;
- a serial that differs from the one you read.

`copy` works as follows:

1. It mounts the medium by its label `nexolab-dr-c` (`nodev,nosuid,noexec`).
2. It runs the #1631 `copy`, which authenticates the bundle with the key before copying, reads it back and writes the custody receipt into `/var/backups/nexolab/dr-custody`.
3. It runs `verify-destination` and reports the retention. Nothing is deleted.
4. It unmounts, in every case.

It prints `C_COPY_OK` with the bundle name and the custody receipt. Read-only status: `… nexolab-dr-copy-c.py status`.

A PC as the destination works through the same #1631 tool with `--kind independent_host` on a share mounted on the Pi. That path is not simplified here.

## Off-device copy (optional, automatic with every run)

1. Enrol the medium as in `dr-offdevice-copy-1631.md`.
2. Add `"offdevice_copy": {"destination": "<directory>"}` to `/etc/nexolab/backup-lite.json`. The installer keeps it when it is re-run.
3. Install [`backup-lite/20-offdevice-copy.conf`](backup-lite/20-offdevice-copy.conf) into `/etc/systemd/system/nexolab-backup-lite.service.d/`, with the same directory, then `sudo systemctl daemon-reload`. The drop-in also sets `PrivateDevices=no` with `DevicePolicy=closed`: the copy tool binds the destination to its enrolled volume through `/dev/disk/by-uuid`, while opening any device node stays refused.

The copy runs after the set is verified. A failed copy fails the run and keeps every set.

## Metrics

| Metric                                                | Meaning                                                    |
| ----------------------------------------------------- | ---------------------------------------------------------- |
| `nexolab_backup_lite_last_run_ok`                     | 1 after a verified run, 0 otherwise                        |
| `nexolab_backup_lite_last_run_status{status=…}`       | `VERIFIED`, `FAILED_<STEP>`, `BLOCKED_<REASON>`            |
| `nexolab_backup_lite_last_run_timestamp_seconds`      | start of the last run                                      |
| `nexolab_backup_lite_last_verified_timestamp_seconds` | `verified_at` of the newest verified set (staleness)       |
| `nexolab_backup_lite_verified_sets`                   | verified sets in the backup directory                      |
| `nexolab_backup_lite_last_bundle_bytes`               | size of this run's bundle                                  |
| `nexolab_backup_lite_retention_deleted_sets`          | sets deleted by this run                                   |
| `nexolab_backup_lite_restore_staging_left`            | 1 if a restore staging directory could not be removed      |
| `nexolab_backup_lite_offdevice_copy_ok`               | 1 after a copy in this run (`…_configured` says if one is) |

The capture also keeps writing `dr-backup.prom`, so the existing `nexolab_dr_backup_*` alert rules see every nightly capture. No alert rule reads the `nexolab_backup_lite_*` metrics yet.

## Rollback (owner, sudo)

```bash
sudo systemctl disable --now nexolab-backup-lite.timer
sudo rm -f /etc/systemd/system/nexolab-backup-lite.timer /etc/systemd/system/nexolab-backup-lite.service
sudo rm -f /etc/systemd/system/nexolab-backup-lite.service.d/20-offdevice-copy.conf
sudo systemctl daemon-reload
```

The rollback deletes no bundle, marker, receipt, key, config, config backup or production data. `nexolab-dr-backup.service` and the Operator Broker's `backup.start` are not affected. The installed scripts are inert without the units.
