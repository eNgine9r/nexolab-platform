# Remembered browsers: update package (owner approval)

[Issue #2505](https://github.com/eNgine9r/nexolab-platform/issues/2505) · [ADR 0015](../adr/0015-remembered-browsers-for-local-sign-in.md) · [Check and rollback plan](trusted-browser-release-plan.md) · [Security record](../security/trusted-browser-sessions.md)

Status: **prepared, nothing installed** (2026-12-16). One package for the owner's approval: a backend candidate, a frontend candidate, their checks and the way back for each. Nothing here was run on the monitoring Pi. No Operator Broker `prepare` or `execute` was called. No Modbus action, no hardware change, no Device Agent change.

Every stage below needs its own approval in words. Stage A changes nothing in production. Stages B, C and D each change it.

## 1. What runs on the site now

Read without credentials on 2026-12-15 and 2026-12-16, through the Operator Broker and the local identity route.

| Component         | Now                                                                                                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Telemetry Service | Image `nexolab/telemetry-service:doors-0039-c919ae0bcb47-arm64`: the backend of `75ceb465` plus three door-programme session files, recipe `c919ae0b`. Schema `20261116_0039`             |
| Frontend          | `29de6cb20fe65410a9d023dcc2ecc08ad26bd1e6`, build `UJ7xc4SSKuMKz86icnf8U`, on the LAN and on HTTPS. It is not an ancestor of `main`                                                       |
| Free space on `/` | 25.6 GiB (89 % used) with both candidates staged; they are on the same disk and take 0.8 GiB. Docker images 30.5 GB, of which 17.4 GB is reclaimable (not touched). The reserve is 20 GiB |

## 2. Candidates

| Item                    | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend source          | `main` `897c5a62dd78e05354ffc0204c964da7600cb59b`, the merge of #2506                                                                                                                                                                                                                                                                                                                                                                                                                  |
| arm64 Offline Bundle    | «Offline Bundle» run `49659283380` on `main` (build, load, disconnected runtime, update and rollback GREEN; CI verified 6 images), GitHub artifact `16938726229`. `~/owner-outbox/bundle-897c5a62dd78/dist/offline/nexolab-offline-recovery-897c5a62dd78-tooling-897c5a62dd78-arm64.tar.gz`, SHA-256 `46b2d46d4d5d800a4b17f07e29dc093f51ea3aaf5b98695573722c41b6dd594e`. Manifest: schema head `20261215_0047`, upgrade from `20261116_0039`, no secrets, no network needed at runtime |
| Telemetry Service image | `nexolab/telemetry-service:recovery-897c5a62dd78-tooling-897c5a62dd78-arm64`. After `docker load` the image id is one of the manifest's two digests: `sha256:a8f8ccb4af4e9ac308ef59694433151881ef6e18f9fb1d1b1c83306749645ffd` or `sha256:1baf41bcb7ec9b72b969b2f0864ad80fd4723e276f364e09fd0b6d73cd71cabc` (Docker prints one, depending on its image store)                                                                                                                          |
| Backend window tool     | `~/owner-outbox/backend-window-897c5a62dd78`, `SHA256SUMS` hash `b03a70aeeaafc980f09e524282df81f310a0608d840d82f33890e3f2af330631`. The two tools and the README are byte-identical to the package of 2026-12-13                                                                                                                                                                                                                                                                       |
| Backup Lite package     | `~/owner-outbox/backup-lite-897c5a62dd78`, `SHA256SUMS` hash `927a09db6c82bbe5226f08aad714ee5aa8bca3169513072b0e66c511f849e7ad`. All 16 files the installer requires, none extra. Only the installer differs from the package of 2026-12-13                                                                                                                                                                                                                                            |
| Frontend source         | `15aa943d34c34a3543775df2d8b730dd3e4d0238`: the installed `29de6cb2` merged with `main` `897c5a62`. Evidence pull request #2507, not for merge                                                                                                                                                                                                                                                                                                                                         |
| Frontend artifact       | «Frontend Release Artifact» run `49659526483`, GitHub artifact `16936266150`, build `6O5yzfBK1d8nQPglhD8AA`, ZIP SHA-256 `38202a658800bd1da8315004e86dfc2dbf743af5074b94509cb7ac7aa8993c89`, staged read-only as `~/operator-inbox/<sha256>.zip`                                                                                                                                                                                                                                       |

What the candidates keep from the site:

- **Backend.** The three door-programme session files that the site runs (`app/sessions/api.py`, `repository.py`, `schemas.py` from `d2f8a457`) are byte-identical in `main`. The door programme API is not lost.
- **Frontend.** Every door file equals the installed `29de6cb2`, including `/doors/link`, the direct stand workspace and both review fixes. Against `main` the candidate differs in six files, all from the installed release. Against the installed release it differs in the 86 files of #2506 and one operations document.

The feature stays **off** after stages B and C: `AUTH_LOCAL_TRUSTED_DEVICE_SECONDS` defaults to `0`. Stage D turns it on.

## 3. Checks actually run

| Check                                             | Result                                                                                                                                                                                                                                             |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #2506 at its final head `45d3ab84`                | All 42 triggered checks passed, NEXOLAB Merge Gate included. Unit and component tests 3067. Telemetry Service with PostgreSQL 1331 and 2. Browser acceptance over HTTPS 16 of 16 in Chromium and WebKit with desktop and phone profiles            |
| Review of #2506                                   | Codex completed on the final head with no findings. Three earlier findings were fixed and resolved                                                                                                                                                 |
| Schema round trip in CI, real Docker              | Database of the deployed `75ceb465` at `20261116_0039`, upgrade to `20261215_0047`, serve, downgrade to `0039`, the deployed backend serves again: passed on `45d3ab84` and on `main` `897c5a62`                                                   |
| `main` `897c5a62` after the merge                 | 12 of 13 push workflows passed, among them CI, Telemetry service, Release rehearsal and Archify. «Capacity Release Gate» passed on a re-run after a runner fault. «Container Supply Chain» failed: section 8                                       |
| Frontend candidate `15aa943d`, pull request #2507 | CI passed, Merge Gate included: 362 test files, 3074 tests. Test Sessions 5 browser cases. Review: one finding, see section 8                                                                                                                      |
| Offline Bundle, checked on the development host   | The downloaded artifact equals the GitHub digest and the archive passes its `.sha256`. The CI evidence shows the named volumes unchanged across update and rollback, and local sign-in continuing after both. The archive was not unpacked here    |
| Frontend ZIP, checked on the development host     | SHA-256 equals the GitHub artifact digest. CRC passed. The source file names `15aa943d`. All 12 internal checksums match. The public and runtime contracts, platform, Node version, `package.json` and `package-lock.json` equal the installed ZIP |
| Rollback ZIP of the installed frontend            | `58f8f991470f330c64e21e816886018aafb364783dfd5c6c18d0a40004f99267` is in the operator inbox. Its SHA-256 was recomputed and matches                                                                                                                |
| Archify, installed frontend → candidate           | Run `49661184532`: 87 changed files, routes 36, added 0, removed 0, no missing door signal. `src` 500 files, 0 errors. `services` 314 files, 0 errors                                                                                              |
| Archify, `75ceb465` → backend candidate           | Run `49661194496`: 1239 changed files, routes 35, added 6, removed 0. `src` 499 files, 0 errors. `services` 314 files, 0 errors. The range is everything since the installed base, not only #2505                                                  |

Citations that the release comparison asked to review, all read against the candidates:

- The continuity and operations views cite four ranges of `services/telemetry-service/app/main.py`. #2505 changed that file further down. The four cited blocks are unchanged and on the same lines.
- On the frontend candidate the platform view cites lines 7–24 of the door workspace. There the candidate carries the installed direct-stand workspace, not the one in `main`. This is the installed release, kept on purpose.

The static analysis counts new warnings against each base (9 for #2506 against `main`). The report stays private in the CI run and cannot be opened from the development host. Read it on a developer machine before stage B.

## 4. Gates

| #   | Gate                                     | State                                                                                                                                                                                                                                                       |
| --- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | CI on the exact candidates               | Backend: see section 3, with the open item of section 8. Frontend: GREEN on `15aa943d`                                                                                                                                                                      |
| 2   | Review                                   | #2506 clean. #2507 has one finding in code the site already runs (section 8)                                                                                                                                                                                |
| 3   | Container vulnerability policy           | **Open**, #2508. A new HIGH finding without a fix blocks the Telemetry Service image (section 8). Owner decision                                                                                                                                            |
| 4   | Migration rehearsal on a restored copy   | **Stage A**, owner. Not done for this candidate. The rehearsal of 2026-12-13 covered `0039` → `0046`                                                                                                                                                        |
| 5   | Verified backup ≤ 26 h before the window | Stage A's own run produces one                                                                                                                                                                                                                              |
| 6   | Off-device copy (C)                      | **Owner**, required for a critical release                                                                                                                                                                                                                  |
| 7   | Space                                    | **Tight.** 25.6 GiB free. Stage A adds about 3.8 GiB plus one backup set, which leaves under 22 GiB before that set. The frontend switch needs about 20.8 GiB. Each tool refuses to run below its reserve. Freeing space first is a separate owner decision |
| 8   | Rollback                                 | Built into the window tool and into the Operator Broker switch (section 7). CI proves the schema round trip; Stage A proves it on the site's data                                                                                                           |
| 9   | Decisions before stage D                 | The trust period (30 days proposed) and whether the Google gate keeps its 2-hour session. See «Decisions needed first» in [the plan](trusted-browser-release-plan.md)                                                                                       |

## 5. Stage A — rehearsal (no production change)

The same procedure as [the December package](backend-release-2026-12-package.md), section 3, with the identities of this candidate. The rehearsal unit is already on the Pi.

A1. **Update Backup Lite** (optional before the rehearsal, needed again in B4):

```bash
P=/home/nexolab-dev/owner-outbox/backup-lite-897c5a62dd78; H=927a09db6c82bbe5226f08aad714ee5aa8bca3169513072b0e66c511f849e7ad; T=$(mktemp -d)
sudo cp -a "$P"/. "$T"/ && cd "$T" && echo "$H  SHA256SUMS" | sha256sum -c - && sha256sum -c SHA256SUMS && sudo python3 -I -B install-backup-lite.py --sums-sha256 "$H"
```

A2. **Load the candidate image.** This only adds images. No container is changed.

```bash
B=/home/nexolab-dev/owner-outbox/bundle-897c5a62dd78/dist/offline; F=nexolab-offline-recovery-897c5a62dd78-tooling-897c5a62dd78-arm64.tar.gz
X=$HOME/nexolab-bundle-897c5a62dd78; mkdir -p "$X" && sudo install -m 0644 -o "$(id -un)" "$B/$F" "$B/$F.sha256" "$X"/
cd "$X" && sha256sum -c "$F.sha256" && tar -xzf "$F"
cd "$X/nexolab-offline-recovery-897c5a62dd78-tooling-897c5a62dd78-arm64" && python3 scripts/verify-offline-bundle.py . && docker load -i images/nexolab-images.tar
IMG=nexolab/telemetry-service:recovery-897c5a62dd78-tooling-897c5a62dd78-arm64
ID=$(docker image inspect --format '{{.Id}}' "$IMG"); case "$ID" in sha256:a8f8ccb4af4e9ac308ef59694433151881ef6e18f9fb1d1b1c83306749645ffd|sha256:1baf41bcb7ec9b72b969b2f0864ad80fd4723e276f364e09fd0b6d73cd71cabc) echo "ID_OK $ID";; *) echo "STOP unexpected image id $ID";; esac
```

A3. **Name the candidate for the rehearsal** (uses `IMG` and `ID` from A2):

```bash
printf '{"candidate_image": "%s", "candidate_image_id": "%s", "rollback_to": "20261116_0039"}\n' "$IMG" "$ID" | sudo install -m 0600 /dev/stdin /etc/nexolab/release-rehearsal.json
```

A4. **Rehearse:**

```bash
sudo systemctl start nexolab-backup-lite-rehearsal.service
sudo journalctl -u nexolab-backup-lite-rehearsal.service -o cat --no-pager | grep -E '"release_rehearsal"|"run_end"'
```

Expected: `"event": "release_rehearsal"` with `"status": "PASS"` and `revision_after_upgrade: "20261215_0047"`, then `run_end` with `"status": "VERIFIED"`, exit 0. `docker ps -a --filter label=nexolab.dr.restore.prefix` prints nothing. The measured `upgrade_seconds` is the planned stop of the Telemetry Service in stage B. Afterwards `sudo rm /etc/nexolab/release-rehearsal.json`.

## 6. Stages that change production

Each is approved separately, in this order. The backend and the frontend also work in the other order; see «What a release would change» in [the plan](trusted-browser-release-plan.md).

### Stage B — the backend window

Operator account `nexolab`, not root. Follow section 5 of [the December package](backend-release-2026-12-package.md) with these values:

```bash
P=/home/nexolab-dev/owner-outbox/backend-window-897c5a62dd78; H=b03a70aeeaafc980f09e524282df81f310a0608d840d82f33890e3f2af330631
W=$HOME/backend-window-897c5a62dd78
REV=897c5a62dd78e05354ffc0204c964da7600cb59b
```

- `plan` is read-only. Expected: `BACKEND_WINDOW_PLAN` with `schema_revision: 20261116_0039` and `operator_data` all zero.
- `execute` needs the verified backup of stage A, at most 26 hours old. Expected: `BACKEND_WINDOW_GREEN migrate=<s> revision=20261215_0047`.
- Exit 3 means the old backend is back and verified. Exit 4 is a hard blocker: share the report and touch nothing.
- Only the Telemetry Service container is recreated. PostgreSQL, MQTT, object storage, the dashboard and the Device Agent are not.

After GREEN: `/health/ready` is ready, Live Data shows fresh readings, the door programme of an existing session opens, sign-in, refresh and sign-out work on both entries. Then run A1 again, so that the next backups restore with the new backend.

The window also brings everything else that `main` has gained since `75ceb465`, as listed in the December package: channel names, saved dashboard views, energy meters linked to a cabinet, the time-limited «Поза роботою» mode, Smart Layout marker sizes. Report PDFs then need approval by a second user.

### Stage C — the frontend

Through the Operator Broker, with the ZIP that is already in the inbox. One switch covers HTTPS and the LAN gateway.

```text
deploy.https-frontend phase=prepare artifact_sha256=38202a658800bd1da8315004e86dfc2dbf743af5074b94509cb7ac7aa8993c89 expect_source=15aa943d34c34a3543775df2d8b730dd3e4d0238 expect_build=6O5yzfBK1d8nQPglhD8AA
deploy.https-frontend phase=execute  (the same three arguments) expect_current_source=29de6cb20fe65410a9d023dcc2ecc08ad26bd1e6 expect_current_build=UJ7xc4SSKuMKz86icnf8U
```

- `prepare` expects `HTTPS_FRONTEND_PREPARE_PASS` and does not change the active interface.
- `execute` expects `HTTPS_FRONTEND_GREEN`. A failed check rolls back by itself.
- Stop if the active source or build is not the one named above.
- The switch needs about 20.8 GiB free with the ZIP in the inbox.

After GREEN: both entries report `15aa943d` / `6O5yzfBK1d8nQPglhD8AA`; the pages and the door workspace open; the sign-in form shows no remember choice while the policy is off; «Мої пристрої» lists the current session after stage B, and says that the list is not available on this server before it.

### Stage D — turning the feature on

Not tooled in this package and not requested. It sets `AUTH_LOCAL_TRUSTED_DEVICE_SECONDS` for the Telemetry Service and recreates that container inside an approved window. The backend window tool keeps every setting of the running container and cannot add this one, so stage D needs its own reviewed step first. Before it, run the entry check of [the plan](trusted-browser-release-plan.md) on each HTTPS entry. After it, the acceptance table of the plan applies.

The Google gate window for remembered browsers is a further, separate decision. Until then a remembered browser on the Google entry needs one Google action after 2 idle hours and then returns to the same graph without the local password.

## 7. Rollback

| What                  | How                                                                                                                                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The feature, after D  | Set `AUTH_LOCAL_TRUSTED_DEVICE_SECONDS=0` and recreate the service, or run `python -m app.security.local_cli revoke-trusted-devices --all` without a restart. Operators sign in once. No data is deleted                                          |
| Frontend, after C     | `deploy.https-frontend phase=rollback expect_current_source=15aa943d34c34a3543775df2d8b730dd3e4d0238 expect_current_build=6O5yzfBK1d8nQPglhD8AA`. It returns to `29de6cb2` / `UJ7xc4SSKuMKz86icnf8U`, whose ZIP `58f8f991…` is in the inbox       |
| Backend, inside B     | Automatic on any failure. Schema unchanged: the old container comes back. Schema changed: `alembic downgrade 20261116_0039` with the candidate, then the old container. The result is verified                                                    |
| Backend, later        | `python3 -B "$W/nexolab-backend-window.py" rollback`. It is refused while operator data exists in the new tables; export those first. Remembered browsers are not in that list on purpose: a downgrade drops them and each operator signs in once |
| Schema or data damage | Restore the backup taken before the window (DR #1632). Then set `AUTH_LOCAL_TRUSTED_DEVICE_NOT_BEFORE` to the restore time before the service starts                                                                                              |

The old backend image `doors-0039-c919ae0bcb47` stays on the Pi. Nothing in this package removes an image, a volume, a backup or a release directory. Never `docker compose down -v`.

## 8. Open items

- **Vulnerability policy.** Since 2026-12-15 about 22:00 UTC the scan of the Telemetry Service image reports `CVE-2026-91094` in `dpkg 1.22.22` (HIGH, no fixed version). «Container Supply Chain» is red on `main` `897c5a62` for this reason, also after a re-run. The same job passed on the pull request head twenty minutes earlier, so the finding is new in the scanner's data and does not come from #2505. An exception is the Product Owner's decision and was not added. Tracked in #2508.
- **Review finding on #2507.** The repository's Google gateway does not forward the `x-door-action` header, so a door or light command sent through that gateway stops at 415. It fails closed. The gateway is not installed on the site and the door files equal the installed release, so nothing changes there. Recorded on #2496, where the door route belongs.
- **Space.** 25.6 GiB free on `/` is close to what stage A and the reserve need together. Free space before stage A, or the rehearsal may stop at its own space check.
- **Stage D** has no reviewed tool yet.

## 9. Not verified

- A sign-in after a night on the site, on either entry. Green CI does not prove it; step 3 of the acceptance table in the plan does.
- Real Google sign-in, its renewal after a long idle time and the account chooser.
- Installed Safari, Chrome and Edge, and any physical phone. CI runs the Chromium and WebKit engines with phone profiles on a test stand.
- A browser set to block cookies. The acceptance withholds the cookie at the entry instead.
- The cookie relay of the gateway that runs on the site.
- LAN operation with the WAN disconnected (A6).
- The candidate frontend against the installed backend image itself. The acceptance stages an older service by answering 404 on the device routes.
- The migration on the site's own data: stage A.
- The door workflow on a physical stand with the candidate build.
