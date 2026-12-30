# Read-only SSD capacity monitor (#1877)

Continuous measurement and early warning for the Pi's SSD, so the 20 GiB protected reserve is never approached
during a release. This part measures only; reclamation stays regenerable-only and broker-mediated
(`storage.cleanup-regenerable`) and image/artifact removal follows the retention policy (#1876).

## Components

| File                                                                           | Role                                                                 |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| `infrastructure/observability/nexolab-disk-monitor.py`                         | `monitor`: textfile metrics; `preflight`: `free − need − reserve`    |
| `infrastructure/systemd/nexolab-disk-monitor.service` / `.timer`               | Unprivileged, sandboxed oneshot every 10 minutes (template)          |
| `infrastructure/observability/prometheus/optional-rules/disk-space-alerts.yml` | Opt-in alerts: warn < 25 GiB, critical < 21 GiB, reserve in < 7 days |

## Metrics (`disk-space.prom`)

- `nexolab_disk_free_bytes`, `nexolab_disk_total_bytes`, `nexolab_disk_reserve_bytes`,
  `nexolab_disk_headroom_bytes` (free − reserve);
- `nexolab_disk_journal_bytes` (with `nexolab_disk_journal_ok`);
- `nexolab_disk_docker_images`, `…_images_bytes`, `…_images_reclaimable_bytes`, `…_build_cache_bytes`,
  `…_build_cache_reclaimable_bytes` (with `nexolab_disk_docker_ok`; read-only `docker system df`);
- `nexolab_disk_forecast_days_to_reserve` (with `nexolab_disk_forecast_ok`): least-squares trend of free space over
  the last 24 h, needs at least 6 h of history, capped at 3650 days;
- `nexolab_disk_monitor_last_run_timestamp_seconds`.

The file is written atomically into the textfile directory that `scripts/serve-prometheus-textfile.py` already
serves in directory mode. The reserve can be raised with `--reserve-bytes` but never lowered below 20 GiB.

## Safety

- No deletion, no network (`PrivateNetwork=yes`, `RestrictAddressFamilies=AF_UNIX`), no database access, no
  hardware access.
- Runs as `nexolab` with no capabilities; writable paths are only the textfile directory and its own state
  directory.
- Docker metrics need the `docker` group, which is root-equivalent. The template does **not** grant it; the owner
  adds it explicitly if wanted. Without it the monitor reports `nexolab_disk_docker_ok 0`.

## Release preflight

```bash
python3 -I infrastructure/observability/nexolab-disk-monitor.py preflight --need-bytes <build + unpack bytes>
```

It prints `free_bytes`, `margin_bytes` and `short_bytes` as JSON and exits 1 when the release would cut into the
reserve, so a release can be planned before any approval is requested.

## Owner installation (once)

1. Copy the unit and timer to `/etc/systemd/system`, enable the timer and confirm that
   `runtime/observability/disk-space.prom` is written.
2. The textfile exporter defaults to single-file mode (`NEXOLAB_TEXTFILE_PATH=…/disaster-recovery.prom`), which
   does **not** serve `disk-space.prom`. Switching it to directory mode (`NEXOLAB_TEXTFILE_PATH=/var/lib/nexolab-observability`)
   is a separate owner-approved observability change (#1468); verify that Prometheus scrapes
   `nexolab_disk_free_bytes` before the next step.
3. Only then copy `disk-space-alerts.yml` into the loaded `rules/` directory; otherwise
   `NexolabDiskMonitorMissing` fires immediately (by design).

The DB growth forecast for telemetry (#1551)
and automatic regenerable reclamation on a timer are follow-ups.

## Check an existing installation before changing the exporter (#2529)

A successful timer and a healthy HTTP exporter can coexist with zero disk alerts. The default exporter reads a single recovery file. Check the actual container setting, active Prometheus targets, series and loaded rules separately. Do not change the shared default.

From a reviewed checkout, run the following offline against the local textfile directory. This reads the same bytes as the exporter and reports counts, age and capacity only.

```bash
python3 -I -B docs/operations/storage/check-disk-scrape.py /home/nexolab/nexolab-platform/runtime/observability
```

The check is specific to the pilot's scalar gauges and the Backup Lite status label. It requires a real directory of regular textfiles, the four original DR series, a recent disk reading, consistent free space and reserve, and a value for any available forecast. Duplicate series, unfamiliar label formats, a file changing during comparison, or an unsafe path require review. Check the exporter hash against the installed copy. Also check the exposition with the installed promtool. A capacity warning is a reason to preserve visibility even when available space is already low.

1. Before an approved switch, record the exporter's Compose service hash, image ID, networks, read-only mounts, current single-file value and legacy DR sample set. Compare the rendered service against the running container. Validate the four optional rules with promtool. Record the IDs and restart counters of the agent, brokers, storage, telemetry and database. Check ingestion and queue depth.
2. With separate approval, use the same project, source files and local image. Set only the textfile path to the mounted directory for the exporter service. Recreate only that service, with dependencies, build and pulls disabled. Preserve the explicit setting for subsequent recreation. Do not edit secret files or replace the whole stack.
3. Confirm the exporter is healthy. Require the original DR series with unchanged values, disk free and reserve gauges matching the local file, a recent monitor timestamp and a successful scrape. Only after this comparison install the reviewed rules in the mounted rule directory, validate the whole configuration and reload Prometheus. Confirm the reload succeeded, the four rules are healthy and the target stays up. Check pending and firing states against their configured durations. Alertmanager delivery to the local sink is distinct from a notification reaching an operator.
4. On failure, withdraw only the newly added rule file, revalidate and reload the previous rules. Restore the previous exporter setting and verified image, then verify the original service hash, DR series, target health and peer continuity. Confirm advancing persistence and no accumulating backlog. Never restart the database or acquisition to remedy an exporter error.

The 24-hour forecast reflects all filesystem activity, including one-time downloads. Cross-check it against the longer history. A drop below 28 GiB can already block the Backup Lite plan before the 25 GiB warning. Do not infer that a release archive is expendable from similar filenames or an equal apparent size. Compare the retained content and skip an entire proposed removal manifest on any unresolved mismatch.

## Keeping the pilot configuration after the switch (#2534)

The pilot has a separate owner-only file, `runtime/observability/disk-exporter.env`. Its single line is `NEXOLAB_TEXTFILE_PATH=/var/lib/nexolab-observability`. Compose records the two environment files in order. A container restart preserves the setting. A recreation that omits the second file can silently revert to recovery-only collection. Keep the existing central environment file private and unchanged.

For a read-only comparison from the checkout root, use the same project and the two Compose files as the installed service. Compare the hash of the rendered service to the running label. Confirm the directory setting and verify a new monitor sample after the comparison. Never print the full environment or the rendered stack.

```bash
(
  cd infrastructure/compose || exit 1
  docker compose -p nexolab-central \
    --env-file .env.central --env-file "$(realpath ../../runtime/observability/disk-exporter.env)" \
    -f compose.central.yaml -f compose.observability.yaml config --hash observability-textfile
  docker inspect --format '{{index .Config.Labels "com.docker.compose.config-hash"}}' nexolab-central-observability-textfile-1
)
```

On a future approved recreation use the same options and target only `observability-textfile` with `up -d --no-deps --no-build --pull never --force-recreate observability-textfile`. The mounted `rules/disk-space-alerts.yml` must match the reviewed optional file. After a new disk timer run, compare all available gauges with the local textfiles and require the `disaster-recovery-status` scrape to stay healthy. A real state transition must reach Alertmanager and the local audit sink. Do not lower thresholds or create dummy readings to test the receiver.

For rollback, withdraw only the matching disk rules file, check the full configuration with the installed promtool and reload only Prometheus. Verify the reload timestamp and the previous rules. Recreate only the exporter with its original image and just the first environment file. Verify the previous hash, all four recovery samples, target health and continuous ingestion. Keep the second file available for review. Rollback switches off disk visibility and must be recorded.
