# Remembered browsers: check and rollback plan before a release

[Issue #2505](https://github.com/eNgine9r/nexolab-platform/issues/2505) · [ADR 0015](../adr/0015-remembered-browsers-for-local-sign-in.md) · [Security record](../security/trusted-browser-sessions.md)

**Installation record, 16 December 2026.** The site now runs Telemetry Service `897c5a62` at `20261215_0047` and frontend `15aa943d`. Stages B and C are complete. The original release description below describes the starting state. Do not repeat either switch. Follow [issue #2505](https://github.com/eNgine9r/nexolab-platform/issues/2505) for the latest activation and acceptance results. The [update package](trusted-browser-update-package.md) records the candidates and recovery paths.

## Original release scope

| Component         | Change                                                                               | Effect while the policy is off                       |
| ----------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| Telemetry Service | New image. The site is at schema `20261116_0039`, so the release runs `0040`–`0047`  | None for sign-in. An open WebSocket re-checks access |
| Frontend          | New build: the remember choice, «Мої пристрої», «Немає зв’язку» with automatic retry | The choice is not shown. The rest is active          |
| `.env.central`    | `AUTH_LOCAL_TRUSTED_DEVICE_SECONDS`                                                  | `0` until the owner sets it                          |
| Gateways          | None. The LAN gateway already relays what is needed                                  | —                                                    |
| Google gate       | None. A longer session for remembered browsers is a separate decision (ADR 0015)     | Stays at 2 hours                                     |

The site runs the Telemetry Service image `doors-0039-c919ae0bcb47` at schema `20261116_0039`: the backend of `75ceb465` plus three door-programme session files, which are byte-identical in `main`. The backend release prepared in [the December package](backend-release-2026-12-package.md) was rehearsed there and not installed. A backend release with remembered browsers therefore contains that whole range plus migration `20261215_0047` (one table, two nullable columns), and it follows the same gates and the same owner-run window.

The frontend on the site is `29de6cb2` from the release branch `release/2499-assistant-button-direct-doors`. It is not an ancestor of `main`. A frontend candidate must be built from that branch with this change added, or the door workspace and `/doors/link` would be lost. The candidate `15aa943d` on `release/2505-trusted-browser` is built that way.

The backend and the frontend can be released in either order:

- **New frontend, old backend:** the policy request gets 404, so the choice is not shown. Sign-in, refresh and sign-out work as before. The browser acceptance stages this by answering 404 on the device routes. It does not run the installed image itself.
- **New backend, old frontend:** nobody can ask to be remembered. The new routes are unused.

Two behaviours change with the backend image alone, also with the policy off:

- an open live stream is closed within 15 seconds after its session is revoked, its account is disabled or its rights are removed. Before, it ran until the tab closed. The idle window alone still does not close a stream that stayed open;
- sign-out, password reset, «sign out everywhere» and disabling an account also revoke remembered browsers (there are none while the policy is off).

## Decisions needed first

1. The trust period. The proposal is 30 days (`2592000`).
2. Whether the Google entry keeps its 2-hour gate session. With it, a remembered browser needs one Google action after 2 idle hours and then returns to the same page without the local password. A longer session needs the two-hour rule in the entry gateway first. See «The Google entry» in ADR 0015.
3. Which entries are HTTPS and serve the page and `/api/v1/` from one origin. Only those can remember a browser. The plain-HTTP LAN entry cannot.

## Before the release

1. **Exact-head CI green** on the release commit: Telemetry service (PostgreSQL, including `test_trusted_devices_postgres.py`), unit and component tests, Offline Auth Acceptance (the browser spec), Security Browser Acceptance, Authenticated Dashboard Acceptance, External OAuth Offline Acceptance, Offline Bundle.
2. **Archify** comparison of the release commit with the installed source of each component, as in [the procedure](archify.md).
3. **Release rehearsal** of the migration on a restored copy of the site's data: upgrade `20261116_0039` → `20261215_0047`, then downgrade to `0039`. The Offline Bundle must be built with `upgrade_from_schema_heads` naming `20261116_0039`.
4. **Verified backup** by the gate that is in force for backend releases.
5. **Entry check, after the backend release.** For each HTTPS entry run the check below. It sends one restore attempt with a made-up cookie, needs no account and changes nothing. `FIT` means the cookie travels both ways and the service accepts the address. `ORIGIN_REJECTED` means a proxy rewrites `Host` or the entry is not HTTPS for the service: the feature then fails closed there. `GATE_FIRST` means the entry asks for its own sign-in before the service is reached, as the Google entry does. That entry is checked by acceptance step 1 instead: the form reports when the cookie did not come back.

   ```bash
   python3 -I docs/operations/trusted-browser/nexolab-trusted-browser-entry-check.py --entry https://<entry address>
   ```

6. **Downgrade guard.** The backend window refuses a schema downgrade while operator data from the new range exists. Remembered browsers are not in that list on purpose: a downgrade drops them, and each operator signs in once.

## Release order

1. Backend with the policy at `0`. Check `GET /health/ready`, the migration head `20261215_0047`, sign-in, refresh and sign-out on both entries, and that the live graph reconnects after a deliberate sign-out and sign-in.
2. Frontend. Check both entries, the sign-in form without the choice, «Мої пристрої» listing the current session, and that pulling the network shows «Немає зв’язку» and recovers without a sign-in.
3. Only then, and only if decided: set `AUTH_LOCAL_TRUSTED_DEVICE_SECONDS` and recreate the service. Telemetry acquisition is not involved, but the API restarts: do it inside an approved window.

## Stage D operator procedure (#2511)

[The policy tool](trusted-browser/nexolab-trusted-browser-window.py) is restricted to the ARM64 image `1baf41bcb7ec` of backend `897c5a62`, the schema `20261215_0047` and frontend `15aa943d` on both local entries. It supports first activation for 30 days from explicit sign-in. The switch changes only the Telemetry Service setting. The two-hour Google rule remains unchanged. A successful policy probe does not prove browser acceptance.

Use an operator-owned private directory on the Pi containing the reviewed tool and three helpers from the same approved source. Supply the directory as `D`. Check the tool hash against the reviewed source before running it. The tool independently verifies the other three files.

- `docs/operations/backend-window/nexolab-backend-window.py`
- `docs/operations/network/wp2c-stage3-backend.py`
- `docs/operations/trusted-browser/nexolab-trusted-browser-entry-check.py`

After the release order and entry checks above, run the plan as `nexolab`. Set `ENTRY` to the actual same-origin HTTPS address. Repeat `--entry` for each additional HTTPS entry, in the same order in both commands. Never include a password, a query string or any cookie. The plan uses temporary private Compose files and does not recreate a container.

```bash
python3 -I -B "$D/nexolab-trusted-browser-window.py" plan --tools "$D" --entry "$ENTRY"
```

Require `TRUST_PLAN_ONLY`, at least one `FIT` result and a stable entry check. `GATE_FIRST` needs separate evidence from a signed-in browser. If the only entry redirects to Google, stop and verify the gateway and individual association under #2387 and #2398. Never lengthen the proxy session to pass this check. Plain HTTP, a changed build, a nonempty device table, an unverified copy or a configuration difference outside the single setting blocks first activation.

Before executing, confirm the approved maintenance window, no active lab procedure requiring the API, recovery readiness, and explicit approval for the 30-day choice. Verify the destination again with the [independent-copy procedure](dr-offdevice-copy-1631.md). The operator needs private local copies of the Backup Lite verification marker (`MARKER`) and matching custody receipt (`CUSTODY`), both at most 26 hours old. Keep the key and backup contents outside the tool directory. The tool matches the two records and checks the read-back digest and size. The records alone cannot prove that the medium remains readable.

```bash
python3 -I -B "$D/nexolab-trusted-browser-window.py" execute --tools "$D" --entry "$ENTRY" \
  --backup-verified "$MARKER" --custody "$CUSTODY" --approve-30-days
```

Exit 0 with `POLICY_ENABLED_30D` confirms the policy response, advancing telemetry and the unchanged peers. Run the site checks below. The private rollback files in `~/commander-workspaces/nexolab-trusted-browser-2511` contain runtime settings. Keep them on the host and out of logs, issue uploads and version control. A later release must explicitly preserve the chosen policy.

For an acceptance failure use the checked rollback of this exact deployment. It needs neither internet nor a new backup.

```bash
python3 -I -B "$D/nexolab-trusted-browser-window.py" rollback --tools "$D"
```

Exit 0 with `TRUST_OFF_VERIFIED` confirms the requested rollback. Exit 2 means a precondition failed. Exit 3 means an automatic rollback succeeded after a failed activation. Exit 4 is a hard stop because recovery is unverified. Suspend further changes and follow the owner recovery procedure. Disabling does not erase device records. Before any later reactivation, review revocation and the restore cutoff separately.

### First activation during the 16 December installation (#2513)

The owner chose a 30-day opt-in and reuse of the 13 December local archive. The same host successfully rehearsed upgrade to 0047 and downgrade to 0039 on that archive. Loss of the host could still lose the archive. A restore could lose changes since its capture. The ordinary independent-copy procedure above remains the default.

This exception applies once, on 16 December 2026 UTC, up to one hour after successful stage B and at most 75 hours after the original local verification. It cannot authorize a new migration or a gateway change. Check the signed-off source and CI, site activity, available rollback, HTTPS and the plan before starting. Compare the current full container ID, original marker digest and latest successful backend report digest with the installation record on the host. Use only the original marker filename. Keep all evidence local.

1. Use a checksum-verified, owner-controlled copy of the reviewed tool. As the owner on the host, run the following command. It re-reads the encrypted archive, checks its size and digest and writes an exclusive, root-owned authorization in `/run`. It does not open a key or create a backup.

   ```bash
   python3 -I -B "$OWNER_TOOL" authorize-2513 --accept-local-only-30-days \
     --marker-name "$MARKER_NAME" --marker-sha256 "$MARKER_SHA256" \
     --report-sha256 "$REPORT_SHA256" --container-id "$CONTAINER_ID"
   ```

2. Require `LOCAL_READBACK_CONFIRMED_2513`. Within ten minutes run as the normal operator with the same entries used for the plan. Use the root-owned, read-only marker verified at B. Supply additional entries with repeated `--entry` flags.

   ```bash
   python3 -I -B "$D/nexolab-trusted-browser-window.py" execute --tools "$D" --entry "$ENTRY" \
     --backup-verified "$MARKER" --same-installation-2513 --approve-30-days
   ```

3. The tool checks the marker, latest successful upgrade report, current container and authorization twice. The single-use record is written immediately before the switch. Any mismatch, expiry or previous use stops this path. Never change the dates, replace the authorization or reset its use record. The same rollback and exit codes apply. Verify the normal policy response and telemetry, then perform signed-in acceptance. Report local recovery and independent recovery separately.

## Acceptance on the site

To be done by the owner or an operator. Record only outcomes, the entry class, the time and a safe status. Never record a cookie, a token, an address of a device or an account name.

| #   | Step                                                                  | Expected                                                                   |
| --- | --------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 1   | HTTPS entry, sign in with the choice ticked, on a personal PC         | The monitor opens. «Мої пристрої» shows one row with «Цей пристрій»        |
| 2   | Close every tab and the browser. Open the same graph link after 5 min | «Перевіряємо доступ», then the same graph and period. No form              |
| 3   | Repeat after 15 min, 2 h, 8 h, a night and a weekend                  | As step 2. On the Google entry, note whether Google asked for an action    |
| 4   | The same on a phone: lock it, return after an hour and after a night  | As step 2                                                                  |
| 5   | Private window, another browser, another profile                      | A sign-in is required                                                      |
| 6   | From the PC, «Завершити сеанс» for the phone                          | The phone shows a sign-in within 15 s. The PC continues                    |
| 7   | «Вийти на всіх інших пристроях», then «Вийти» on the PC               | Every other browser is signed out. After «Вийти», reopening needs sign-in  |
| 8   | Plain-HTTP LAN entry                                                  | The choice is disabled with its reason. Sign-in works as before            |
| 9   | Disconnect the WAN (A6, owner). Repeat steps 2 and 8 on the LAN       | Both work without the internet                                             |
| 10  | Stop the service for a minute while a remembered browser is open      | «Немає зв’язку», then the page returns by itself. No sign-in               |
| 11  | Shared PC: sign in without the choice, close the browser, open again  | A sign-in is required                                                      |
| 12  | Google entry, signed out: open a graph link with a period             | After Google the same graph and period open, not the start page            |
| 13  | Google entry: leave a graph open for more than 2 hours, then return   | The page reloads once and returns to the same graph, or shows «Продовжити» |
| 14  | Chrome and Safari on a phone, Chrome or Edge on a PC                  | Steps 1 and 2 pass in each                                                 |
| 15  | A browser set to block cookies                                        | «Вхід виконано» with the reason. The next start asks for a sign-in         |

A sign-in after a night counts as proven on the site only when step 3 passed there. Green CI does not prove it. Steps 4, 14 and 15 need real devices and real browser settings: CI runs Chromium and WebKit with phone profiles on a test stand, which is not a phone.

## Rollback

From the smallest to the largest. Each keeps PostgreSQL volumes; never `docker compose down -v`.

1. **Turn the policy off.** Set `AUTH_LOCAL_TRUSTED_DEVICE_SECONDS=0` and recreate the service. Every remembered browser is refused and its cookie is cleared on the next visit; operators sign in once. No data is deleted.
2. **Revoke without a restart.** `python -m app.security.local_cli revoke-trusted-devices --all` ends every remembered browser and the sessions opened from them.
3. **Frontend:** the standard frontend rollback through the Operator Broker to the recorded previous release. With an older frontend nobody can ask to be remembered; existing cookies are simply unused.
4. **Backend image:** the standard backend rollback. The previous image ignores the new table and columns. Sign-in, refresh and sign-out work as before.
5. **Schema:** only if required by the backend rollback procedure. `alembic downgrade 20261211_0046` drops `security_trusted_devices` and the two session columns. Accounts, sessions, memberships and audit records stay.

After any restore of PostgreSQL from a backup, set `AUTH_LOCAL_TRUSTED_DEVICE_NOT_BEFORE` to the restore time before starting the service.

## Stop conditions

Stop and roll back if any of these appears:

- sign-in, refresh or sign-out fails on either entry;
- a browser is restored for another operator, after «Вийти», or in a private window;
- the live graph does not reconnect after a sign-in;
- telemetry acquisition or the readiness check degrades.
