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
