# Reliable time for offline operation (#1734 WP2e)

## Evidence (2026-11-25, read-only)

- The host booted at 07:23:29Z, but the Device Agent recorded `started_at 05:47:18Z`. The wall clock started about 1 h 37 min behind and was corrected only after the new network gave internet NTP access. Samples taken before the correction carry wrong `captured_at` values.
- The Pi 5 RTC `rpi-rtc` exists and set the clock at boot (`/sys/class/rtc/rtc0/hctosys = 1`), but battery trickle charging is off (`charging_voltage = 0`). The observed clock failed to retain UTC. The charging setting alone cannot distinguish an absent battery, a discharged cell or a connection fault. Check the boot journal and confirm battery condition on site.
- `systemd-timesyncd` uses the default servers only (no local NTP configured). Offline, nothing ever corrects the clock.

## Required (owner, physical and root)

1. **RTC backup battery.** Fit the Raspberry Pi RTC battery (rechargeable lithium manganese ML-2020 with the 2-pin JST plug). Only for that rechargeable cell, enable trickle charging in `/boot/firmware/config.txt` with `dtparam=rtc_bbat_vchg=3000000`. **Never enable charging for a non-rechargeable coin cell.** This takes effect at the next approved reboot.
2. **Local time source (if the laboratory has one).** Create `/etc/systemd/timesyncd.conf.d/nexolab.conf` containing `[Time]` and `NTP=<laboratory NTP server>`, keeping the default `FallbackNTP`. Then `sudo systemctl restart systemd-timesyncd`. Use the address of a server, never a host name that needs internet DNS.
3. Without either of these, an offline boot after power loss keeps the wrong time. The Device Agent now reports this instead of hiding it (below).

## Software guard (this Work Package)

Device Agent `/health` includes `clock: {synchronized, kernel_state, source}`, read by a read-only `adjtimex` call (no privilege, never changes the clock). The minimal (distroless) agent image has no `libffi`, so `ctypes` is loaded lazily. There the agent reads `systemd-timesyncd`'s marker when the host directory is mounted read-only (`/run/systemd/timesync:/run/systemd/timesync:ro`, part of the WP2c Compose change). Without that mount it reports `unavailable`. `synchronized: false` means samples are being stamped by an undisciplined clock. `null` means the status is unavailable and must not be read as synchronized. This applies to new Device Agent builds; the commissioned site agent `nexolab/quick-agent:1490` is unchanged until a separately approved agent release.

## Verification

```bash
cat /sys/class/rtc/rtc0/hctosys /sys/class/rtc/rtc0/charging_voltage  # 1 and 3000000 after step 1
timedatectl show -p NTPSynchronized -p TimeUSec                          # NTPSynchronized=yes
timedatectl timesync-status                                              # server, offset, poll interval
journalctl -b -u systemd-timesyncd --no-pager | tail -5                  # first synchronization and any clock step
```

Test holdover on an isolated bench with a separate data store. After a clean shutdown, leave the test unit disconnected from power and the network for at least ten minutes. Start it offline, compare its first UTC reading and first sample to an independent reference, then reconnect and verify synchronization without a large correction. Keep the live lab powered and collecting throughout.

## Distinguish an outage from a clock correction (#2526)

On a build containing #2526, Device Agent `GET /health` reports elapsed process time from a monotonic clock in `uptime_seconds`. The original UTC `started_at` remains available for forensics. A UTC adjustment cannot extend or shorten this uptime. Use host boot records to distinguish a container restart from a board restart.

Compare `clock.synchronized` with `clock.step_count` and `clock.last_step`. A change of at least two seconds in UTC elapsed time relative to monotonic elapsed time increments the count. The latest observation includes `direction`, signed `offset_seconds` and `observed_at_uptime_seconds`. The baseline resets after each observation. The count and latest event survive synchronization until process exit. An unavailable synchronization probe stays unknown. A missing field on an older agent gives no assurance.

A detected change bounds a suspect interval between observations. It can include accumulated drift or suspend time. Corrections that cancel between observations may be invisible. The first comparison includes time since agent startup. A device already running on a wrong clock can still report zero changes. Do not infer a power failure or repair individual sample times from this signal. Review original records, independent time evidence and stream continuity separately. Preserve the outbox and original timestamps. Sampling stays available with no WAN.

### Acceptance at the site

1. While production keeps running, compare the previous boot's last journal event, the next boot's RTC initialization, first synchronization, agent start, first capture and first persisted timestamp. Keep evidence local. Measure gaps separately from rejected writes and duplicate deliveries.
2. Confirm power coverage for the Pi, storage and required measuring equipment. Verify RTC holdover and a reachable local time source at an isolated bench or during a separately approved maintenance window. Do not cut power to the running laboratory to test this change.
3. With independent reference time, record the first sample after an offline start. Confirm that health can distinguish unavailable, unsynchronized and synchronized time. Verify queue drain, advancing captures, all expected streams and no unexplained duplicate or missing records. A corrected clock cannot reconstruct data that was never acquired.
4. If the release fails, restore the retained agent image and configuration against the unchanged queue. Verify MQTT, the database and all active channels. No new runtime setting is needed for this change.
