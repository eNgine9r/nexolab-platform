# Backup Lite (#2360): nightly verified backup on the Pi

Status: **prepared, owner-run. Nothing is installed.** DO NOT install until the owner approves. The agent never installs, enables or starts these units.

Backup Lite automates the daily part of DR #1428 (ADR 0014, WP-BL1). It does not replace key custody, the off-device copy (#1631) or the isolated restore on another host (#1632).

## What one run does

1. **Capture** with the existing #1630 tool and `/etc/nexolab/dr-backup.json`. Only the lock file moves into `/run/nexolab-backup-lite`, because the sandbox keeps `/run` read-only. No container is stopped or restarted.
2. **Authenticate** the whole encrypted stream with the key (`nexolab-dr-stream.py verify`).
3. **Same-host restore check**: `nexolab-dr-isolated-restore.py` in `mode=local` restores the bundle into new, empty `nx-dr-lite-<run>` containers and volumes on this host.
4. **Mark the set verified**: `<bundle-stem>.verified.json` with hashes and timestamps. The key is never written.
5. **Off-device copy** with the #1631 tool, only when the config names an enrolled destination. Off by default.
6. **Retention** of this runner's own sets (rules below).
7. **Metrics**: `backup-lite.prom` in the Prometheus textfile directory.

Any failed step keeps every existing set and ends the run with a non-zero exit code. Retention runs only after every earlier step passed. The runner itself never opens the key; each step gets the key file path.

## What is and is not DR evidence

| Result                                | Shows                                                                                                                                                                                                             | Does not show                                                                                             |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `CAPTURED_RESTORE_UNVERIFIED` (#1630) | a complete encrypted bundle was written                                                                                                                                                                           | that it decrypts or restores                                                                              |
| `LOCAL_RESTORE_VERIFIED` (this run)   | the bundle authenticates with the key; PostgreSQL restores into a fresh server with the same row count per table; objects, MQTT and SQLite stores match; the application gets ready; login with the restored keys | recovery after the loss of this host, key custody, an off-device copy, an offline restore on another host |
| `PASS` (#1632 site mode)              | an isolated restore of the off-device copy on another host                                                                                                                                                        | —                                                                                                         |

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
- A local account for the restore check, and its password in a root-only file. The restore logs in with it on the restored copy only.
- The image references and IDs of the running release:
  `docker image inspect --format '{{.Id}} {{.RepoTags}}' <image>`. After each release that changes an image, update `images` and `approved_image_ids`.

## Package (agent; no host change)

The agent stages the files listed in [`backup-lite/package-files.txt`](backup-lite/package-files.txt) from one merged `main` commit into a new directory under `~nexolab-dev/owner-outbox/`, and writes `SHA256SUMS`:

```bash
C=<merged-main-commit>; D=~/owner-outbox/backup-lite-${C:0:12}
mkdir "$D" && grep -v '^#' docs/operations/backup-lite/package-files.txt | while read -r f; do git show "$C:$f" > "$D/$(basename "$f")"; done
echo "$C" > "$D/SOURCE_COMMIT" && (cd "$D" && sha256sum -- * > SHA256SUMS && chmod 0444 -- * && sha256sum SHA256SUMS)
```

The owner gets the directory and the hash of `SHA256SUMS`.

## Install (owner, sudo; no data or service change)

```bash
P=<package-dir>; T=$(mktemp -d)
sudo cp -a "$P"/. "$T"/ && cd "$T"
echo "<sha256-of-SHA256SUMS>  SHA256SUMS" | sha256sum -c - && sha256sum -c SHA256SUMS
# DR-A tools must already be identical; each cmp prints nothing. If one differs, stop.
for f in nexolab-dr-scheduled-backup.py nexolab-dr-stream.py nexolab-volume-archive.py; do sudo cmp "$f" "/usr/local/lib/nexolab-dr/$f"; done
sudo install -o root -g root -m 0755 nexolab-backup-lite.py nexolab-dr-isolated-restore.py nexolab-dr-offdevice-copy.py object-storage-s3.py /usr/local/lib/nexolab-dr/
sudo install -o root -g root -m 0644 disaster-recovery-domain-counts.sql disaster-recovery-assets.json /usr/local/lib/nexolab-dr/
sudo install -o root -g root -m 0600 nexolab-backup-lite.example.json /etc/nexolab/backup-lite.json
sudoedit /etc/nexolab/backup-lite.json                        # replace every CONFIRM- value
sudo install -o root -g root -m 0600 /dev/null /etc/nexolab/backup-lite-restore-check.password
sudoedit /etc/nexolab/backup-lite-restore-check.password      # the restore-check account's password
sudo install -o root -g root -m 0644 nexolab-backup-lite.service nexolab-backup-lite.timer /etc/systemd/system/
sudo systemctl daemon-reload
```

## Check (owner; reads only)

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

## Timer (separate approval, after a good first run)

```bash
sudo systemctl enable --now nexolab-backup-lite.timer
systemctl list-timers nexolab-backup-lite.timer --no-pager
```

The timer runs nightly at 03:15 (plus up to 20 min). `Persistent=true` catches up a missed run after boot.

## Off-device copy (optional)

1. Enrol the medium as in `dr-offdevice-copy-1631.md`.
2. Add `"offdevice_copy": {"destination": "<directory>"}` to `/etc/nexolab/backup-lite.json`.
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

The rollback deletes no bundle, marker, receipt, key, config or production data. `nexolab-dr-backup.service` and the Operator Broker's `backup.start` are not affected. The installed scripts are inert without the units.
