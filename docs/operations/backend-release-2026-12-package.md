# Backend release package, December 2026 (owner approval)

Status: **prepared, nothing started** (2026-12-13). One package for the owner's final approval: the Telemetry Service release `75ceb465` → `main` `0c784d156c0a` (schema `20261116_0039` → `20261211_0046`), its rehearsal on a restored copy of the site's own data and its verified rollback. No Modbus action, no hardware change, no Device Agent change.

## 1. Candidate

| Item                                   | Value                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source                                 | `main` `0c784d156c0a9c98bd91bb5a8024db058826194c`, required checks GREEN                                                                                                                                                                                                                                                                                                                                              |
| arm64 Offline Bundle                   | run `49098978837` (build, load, disconnected runtime, update and rollback GREEN), `~/owner-outbox/bundle-0c784d156c0a/dist/offline/nexolab-offline-recovery-0c784d156c0a-tooling-0c784d156c0a-arm64.tar.gz`, SHA-256 `d886ef9b21be07401e358902b64cc955de0edf360e52a222cc946c7bacaa3de6`; manifest: schema head `20261211_0046`, upgrade from `20261116_0039`                                                          |
| Telemetry Service image                | `nexolab/telemetry-service:recovery-0c784d156c0a-tooling-0c784d156c0a-arm64`; label `org.opencontainers.image.revision` = the source SHA; image id after `docker load` is one of the manifest's two digests: `sha256:758e0316a22cdfaa5cb153d0cbd37cacc123272cdffb8b50f66a4a5493e5c0d3` or `sha256:5027cc4460ab45b015a5c79e23317f3db07538080ae184c387cd1f02fc9b71a1` (Docker prints one, depending on its image store) |
| Backup Lite update (rehearsal)         | `~/owner-outbox/backup-lite-0c784d156c0a`, `SHA256SUMS` hash `3f1bec1314bc7f5475e844c7d4a9efd4ff04ef7484fbaef5642fbd6055de462f`                                                                                                                                                                                                                                                                                       |
| Backend window tool                    | `~/owner-outbox/backend-window-0c784d156c0a`, `SHA256SUMS` hash `0ccb7770ca1ad3457623c90b18e67b6efa9c220c0e7a46a1cab20cb65dbb7078`                                                                                                                                                                                                                                                                                    |
| Release category (ADR 0014 classifier) | `critical-infra` for the source range (production compose changed); treated as critical, as the owner set                                                                                                                                                                                                                                                                                                             |

What the window changes on the Pi: **only** the Telemetry Service container. Its configuration is taken from the running container (`docker inspect`). Only the image changes, plus three pins and the environment defaults inherited from the old image (section 5). The compose changes in the range (bounded logs, retention defaults) are **not** applied by this window. PostgreSQL, MQTT, object storage, the dashboard and the Device Agent are not recreated.

User-visible after the window, without a frontend release (the same-origin frontend `42cb3a3a` already asks for them):

- channel names;
- saved dashboard views;
- energy meters linked to a cabinet;
- the time-limited «Поза роботою» mode;
- Smart Layout marker sizes;
- the fixes listed in section 4.

The AI-06 defrost answers (#2403) are frontend code and arrive with the next frontend release.

## 2. Gates

| #   | Gate                                      | State                                                                                                                                                                                                                                                                                                   |
| --- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | CI on the exact head                      | GREEN at `0c784d156c0a`, including the release-rehearsal round trip with real Docker (deployed `75ceb465` database → candidate upgrade → serve → downgrade → deployed backend serves → upgrade again)                                                                                                   |
| 2   | Independent review of backend and compose | Done 2026-12-13, with no blockers. M1, M4 and M8 are fixed (#2410, #2408, #2412). M2 and M3 are covered by the window's pins and mirrored settings. M5 does not apply because only one container is recreated. M6 and M7 are operator checks (B0). M9 does not apply because the agent is not switched. |
| 3   | Key custody (B)                           | Done (owner, 2026-12-13)                                                                                                                                                                                                                                                                                |
| 4   | Off-device copy (C)                       | **Owner**: required for a critical release                                                                                                                                                                                                                                                              |
| 5   | Migration rehearsal on a restored copy    | **Stage A** (owner, one command)                                                                                                                                                                                                                                                                        |
| 6   | Verified backup ≤ 26 h before the window  | Stage A's own run produces one. If the window is later, use one manual run of `nexolab-backup-lite.service`.                                                                                                                                                                                            |
| 7   | Rollback                                  | Built into the window tool, automatic or explicit, and verified. CI proves the schema round trip; Stage A proves it on the site's data.                                                                                                                                                                 |

## Space (measured 2026-12-13, Operator Broker `storage.summary` and `docker.disk`, read-only)

- **Free on `/`: 51 GiB** (234 GiB SSD, 78 % used). Reserve 20 GiB.
- **Docker:**
  - images 26.1 GB, of which 13.3 GB is reclaimable (not touched);
  - volumes 7.6 GB.

| Stage A step                                    | Extra space                                                                  |
| ----------------------------------------------- | ---------------------------------------------------------------------------- |
| A2: archive copied into the operator's home     | 0.57 GiB                                                                     |
| A2: extracted bundle                            | 1.69 GiB                                                                     |
| A2: `docker load` (new layers)                  | ≤ 1.5 GiB (dashboard 883 MB, telemetry 466 MB, agent 73 MB, the rest shared) |
| A4: one Backup Lite set and its restore staging | checked by Backup Lite itself against the reserve before capture             |

**About 47 GiB stays free before the new backup set, far above the reserve.** Stage B adds nothing beyond the new container.

After the window, removing `~/nexolab-bundle-0c784d156c0a` (2.3 GiB) is a separate owner decision. The images stay until #1428 closes (release retention policy).

## 3. Stage A — rehearsal (no production change) — **DONE 2026-12-13, PASS**

> **Result reported by the owner:**
>
> - Run `20261213T165441Z-f29274`, candidate `0c784d156c0a`.
> - `release_rehearsal` `PASS`, no failed checks: upgrade `20261116_0039` → `20261211_0046` in **4.232 s**, downgrade back to `0039` in **3.341 s**.
> - `run_end` `VERIFIED`, exit 0.
> - The owner's checks afterwards: all 13 main containers running, restore containers removed, the production backend unchanged, 45 GiB free, 1807 MiB RAM available.
>
> During A1 the installer refused `IMAGE_REFERENCE_MOVED`: the A2 `docker load` had re-pointed `postgres:16-alpine` and `eclipse-mosquitto:2.0.22`. The owner bound those two images in `/etc/nexolab/backup-lite.json` to their immutable ids, without widening `approved_image_ids`. #2418 makes the installer do this itself.
>
> Read through the Operator Broker afterwards:
>
> - the candidate image is loaded as `sha256:5027cc4460ab…`, one of the manifest's two ids;
> - the Telemetry Service still runs `recovery-75ceb4654afb` and is healthy.

A1. **Install the Backup Lite update** (adds `nexolab-backup-lite-rehearsal.service`; the timer stays off):

```bash
P=/home/nexolab-dev/owner-outbox/backup-lite-0c784d156c0a; H=3f1bec1314bc7f5475e844c7d4a9efd4ff04ef7484fbaef5642fbd6055de462f; T=$(mktemp -d)
sudo cp -a "$P"/. "$T"/ && cd "$T" && echo "$H  SHA256SUMS" | sha256sum -c - && sha256sum -c SHA256SUMS && sudo python3 -I -B install-backup-lite.py --sums-sha256 "$H"
```

A2. **Load the candidate image** from the bundle, as the operator account (docker group). The archive is copied into the operator's home with `sudo` and checked there. This only adds images; no container is changed.

```bash
B=/home/nexolab-dev/owner-outbox/bundle-0c784d156c0a/dist/offline; F=nexolab-offline-recovery-0c784d156c0a-tooling-0c784d156c0a-arm64.tar.gz
X=$HOME/nexolab-bundle-0c784d156c0a; mkdir -p "$X" && sudo install -m 0644 -o "$(id -un)" "$B/$F" "$B/$F.sha256" "$X"/
cd "$X" && sha256sum -c "$F.sha256" && tar -xzf "$F"
cd "$X/nexolab-offline-recovery-0c784d156c0a-tooling-0c784d156c0a-arm64" && python3 scripts/verify-offline-bundle.py . && docker load -i images/nexolab-images.tar
IMG=nexolab/telemetry-service:recovery-0c784d156c0a-tooling-0c784d156c0a-arm64
ID=$(docker image inspect --format '{{.Id}}' "$IMG"); case "$ID" in sha256:758e0316a22cdfaa5cb153d0cbd37cacc123272cdffb8b50f66a4a5493e5c0d3|sha256:5027cc4460ab45b015a5c79e23317f3db07538080ae184c387cd1f02fc9b71a1) echo "ID_OK $ID";; *) echo "STOP unexpected image id $ID";; esac
```

A3. **Name the candidate for the rehearsal** (root, 0600; uses `IMG` and `ID` from A2):

```bash
printf '{"candidate_image": "%s", "candidate_image_id": "%s", "rollback_to": "20261116_0039"}\n' "$IMG" "$ID" | sudo install -m 0600 /dev/stdin /etc/nexolab/release-rehearsal.json
```

A4. **Rehearse** (minutes; a normal verified Backup Lite run, then the rehearsal on the same disposable restored copy):

```bash
sudo systemctl start nexolab-backup-lite-rehearsal.service
sudo journalctl -u nexolab-backup-lite-rehearsal.service -o cat --no-pager | grep -E '"release_rehearsal"|"run_end"'
```

Expected:

- `"event": "release_rehearsal"` with `"status": "PASS"`, `upgrade_seconds`, `revision_after_upgrade: "20261211_0046"` and `downgrade_seconds`;
- then `run_end` with `"status": "VERIFIED"`, exit 0;
- `docker ps -a --filter label=nexolab.dr.restore.prefix` prints nothing.

The measured `upgrade_seconds` is the planned stop of the Telemetry Service in Stage B. Exit 3 means the set is verified but the rehearsal failed: share the line, and nothing else is done. Afterwards `sudo rm /etc/nexolab/release-rehearsal.json` (the unit then never starts by mistake).

## 4. Fixes included since the review

- #2408: the channel-name list answered 404 in the full application.
- #2410: 0043 swaps the context→sample key without a full validation scan on about 13 M samples.
- #2406: the release rehearsal itself.
- #2414: the backend window tool.
- #2412 (agent; not deployed in this window): a device persisted on a configured bus is never moved on restart.

## 5. Stage B — the window (separate owner approval; operator account `nexolab`, not root)

B0. **Stage the tool for the operator, then the read-only preflight** (any time). The package is copied into the operator's own home and checked against its hash; the tool and its companion `wp2c-stage3-backend.py` run from there:

```bash
P=/home/nexolab-dev/owner-outbox/backend-window-0c784d156c0a; H=0ccb7770ca1ad3457623c90b18e67b6efa9c220c0e7a46a1cab20cb65dbb7078
W=$HOME/backend-window-0c784d156c0a; mkdir -p "$W" && for f in nexolab-backend-window.py wp2c-stage3-backend.py README.md SOURCE_COMMIT SHA256SUMS; do sudo install -m 0644 -o "$(id -un)" "$P/$f" "$W/$f" || break; done
cd "$W" && echo "$H  SHA256SUMS" | sha256sum -c - && sha256sum -c SHA256SUMS
REV=0c784d156c0a9c98bd91bb5a8024db058826194c
IMG=nexolab/telemetry-service:recovery-0c784d156c0a-tooling-0c784d156c0a-arm64; ID=$(docker image inspect --format '{{.Id}}' "$IMG")     # as checked in A2
python3 -B "$W/nexolab-backend-window.py" plan --candidate-image "$IMG" --candidate-image-id "$ID" --candidate-revision "$REV" --measure-backlog
timedatectl show -p NTPSynchronized -p TimeUSec      # M6: the server clock is the reference for session and report commands
```

Expected: `BACKEND_WINDOW_PLAN` with:

- `schema_revision: 20261116_0039`;
- `operator_data` all zero;
- `changes.env_pinned`: `RETENTION_MAX_BATCHES_PER_CYCLE` 1, `RETENTION_BACKLOG_INTERVAL_SECONDS` 3600, `RETENTION_TELEMETRY_DELETE_ENABLED` false;
- `redaction_backlog_rows`, the rows the hourly redaction will rewrite, one batch per hour as now.

M7: report PDFs now need approval by a second user; at least two approver accounts are needed for PDF reports.

B1. **Off-device copy (C)** of the newest verified set, by the owner. Either path gives the custody receipt the gate needs:

- the procedure of [`dr-offdevice-copy-1631.md`](dr-offdevice-copy-1631.md) «Offline-capable copy procedure», with the installed tool `/usr/local/lib/nexolab-dr/nexolab-dr-offdevice-copy.py`;
- or, once #2419 has merged and its checksum-pinned copy is in `~/owner-outbox`, the two-command wrapper `nexolab-dr-copy-c.py`:
  - once per new medium: `prepare --partition /dev/sdX1 --confirm-serial <SERIAL>`;
  - each time: `copy`, which prints `C_COPY_OK`.

B2. **Backup ≤ 26 h**: the newest `.verified.json` from Stage A or a manual run, copied for the operator account:

```bash
S=$(sudo sh -c 'ls -1t /var/backups/nexolab/dr/*.verified.json 2>/dev/null | head -1'); test -n "$S" || echo "STOP no verified set"
mkdir -p ~/backend-window && sudo install -m 0644 -o nexolab "$S" ~/backend-window/
```

B3. **Execute** (the measured upgrade time plus about two minutes of the Telemetry Service stopped):

```bash
python3 -B "$W/nexolab-backend-window.py" execute --candidate-image "$IMG" --candidate-image-id "$ID" --candidate-revision "$REV" \
  --backup-verified ~/backend-window/$(basename "$S")
```

Expected: `BACKEND_WINDOW_GREEN migrate=<s> revision=20261211_0046`. Exit 3 (`BACKEND_WINDOW_ROLLED_BACK_VERIFIED`) means the old backend is back and verified, so stop and share the report. Exit 4 is a hard blocker: share the report and touch nothing.

B4. **After GREEN**:

- `/health/ready` is ready, and Live Data shows fresh readings;
- the cabinets' «Електролічильники» card appears;
- run the Backup Lite installer command of A1 again. It re-derives `images.telemetry` from the running container, so the next backups restore with the new backend.

## 6. Rollback

- **Automatic:** inside `execute`, on any failure.
  - Schema unchanged: the old container comes back.
  - Schema changed: `alembic downgrade 20261116_0039` with the candidate, then the old container.
  - In both cases the result is verified. A migration still running blocks every step.
- **Explicit**, later:

  ```bash
  python3 -B "$W/nexolab-backend-window.py" rollback
  ```

  - It is refused while operator data exists in the new tables (channel names, saved views, receipt outbox, meter links, marker sizes). Export those first, as described in `backend-agent-activation-after-dr-1428.md` «Rollback».
  - The old image `recovery-75ceb4654afb` is kept (release retention policy: every backend image until #1428 closes).

- **Schema or data damage:** restore the pre-window backup (DR #1632), then re-apply any export.

## 7. Not part of this package

- The Device Agent switch: a separate window after the backend has run for a while. It includes the #2412 fix and needs its own edge.db snapshot and rollback.
- The frontend release with AI-06.
- Enabling the Backup Lite timer.
- Retention deletion (`RETENTION_TELEMETRY_DELETE_ENABLED` stays false).
