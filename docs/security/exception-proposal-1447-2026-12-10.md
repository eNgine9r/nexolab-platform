# Proposal: 14-day temporary vulnerability exception (#1447), 2026-12-10

**Status: PROPOSED. Not approved. The agent does not merge this change without an explicit Product Owner decision in
#1447.** The exception that was approved on 2026-12-01 ended on 2026-12-08, as decided; this is a new decision on a
fresh scan, not a renewal.

## Why

Since 2026-12-09 the Container supply-chain policy fails every pull request that builds the controlled images: the
validator rejects any expired entry (`exceptions[0] expired on 2026-12-08`). One pull request waits on it today, a
second will follow:

| PR / issue | Change                                                                           |
| ---------- | -------------------------------------------------------------------------------- |
| #2241      | backend of the time-limited «Поза роботою» mode of a cabinet (#2239)             |
| #2236      | Device Agent: change the number of attached inputs of an enrolled XJP60D (К.120) |

Frontend-only pull requests are not affected.

## Is there an update that removes the cause? No.

Fresh scan: Container Supply Chain run `48648124418` (PR #2241, source `649e5033fc8d9e965079c13c5f615253f8c2335e`),
Trivy 0.70.0, Debian 13.8, 2026-12-10 21:11 UTC. telemetry-service image
`sha256:75c889d63fcb6c22726d6a1a86cc2a3eb9ae6ec34ad966cffe13c2f3d385e6a3`, report SHA-256
`c1c71255e3be80fdba2b1d82297976d7d00654e0a9e28ae1c9c9221361b4d253`.

- **17 HIGH, 0 CRITICAL** in the telemetry-service image; **every one has no fixed version in Debian** (status
  «affected»). The image already runs `apt-get upgrade` at build time, so no package update is being missed.
- The 17 findings are exactly the 17 expired tuples: same packages, same installed versions, same CVEs. Nothing new
  appeared and nothing was fixed since 2026-12-01.
- device-agent, telegram-gateway, object-storage and mqtt-dynamic-security: 0 HIGH, 0 CRITICAL in the same run.

| Package                               | Installed version  | CVE                                                                            | Fix  |
| ------------------------------------- | ------------------ | ------------------------------------------------------------------------------ | ---- |
| libacl1                               | 2.3.2-2+b1         | CVE-2026-54369                                                                 | none |
| libcjson1                             | 1.7.18-3.1+deb13u1 | CVE-2026-16554, CVE-2026-29036, CVE-2026-67215, CVE-2026-67216, CVE-2026-87933 | none |
| libncursesw6, libtinfo6, ncurses-base | 6.5+20250216-2     | CVE-2025-69720                                                                 | none |
| libsqlite3-0                          | 3.46.1-7+deb13u2   | CVE-2026-119373, CVE-2026-119374, CVE-2026-119379                              | none |
| libsystemd0                           | 257.13-1~deb13u1   | CVE-2026-16742                                                                 | none |
| libuuid1                              | 2.41.5-0+deb13u1   | CVE-2026-76642, CVE-2026-78408, CVE-2026-78409, CVE-2026-78410                 | none |

**What a rebuild of the image could remove (a separate Work Package, not a quick update).** The Device Agent image is
built on a minimal base and carries ten system packages instead of 76. The same construction for the backend would
drop nine of the seventeen tuples (ncurses ×3, libacl1, libsystemd0, libuuid1 ×4). Eight would remain for now:

- `libsqlite3-0` ×3 — the service uses SQLite for the export staging file and the durable spool, so the library
  stays;
- `libcjson1` ×5 — it comes with `mosquitto_ctrl`, which the broker administration script uses; it goes only when
  that script is replaced by the service's own MQTT client.

So an exception is needed in any case until Debian publishes fixes, with nine tuples fewer after the rebuild.

## Residual risk

Read from the scanner's own descriptions and from what the image runs; not a penetration test.

- **No CRITICAL, no finding with a fix that is being skipped.** The validator keeps refusing a CRITICAL, a finding
  that gains a fixed version and a changed installed version.
- **13 of 17 tuples need local access inside the container** (attack vector «local»). The service exposes HTTP and
  MQTT clients, no shell.
- **ncurses, acl, systemd, util-linux (9 tuples):** the vulnerable programs are not in the image — `login`, `mount`
  and `util-linux` are purged at build time, `systemd-homed` is not installed. The library packages are what the
  scanner flags.
- **SQLite (3 tuples):** full-text search (FTS5) and session changesets. The service code uses neither, and opens
  only database files it creates itself.
- **cJSON (5 tuples), four of them with a network vector:** the library is used only by `mosquitto_ctrl`, which
  parses the replies of the installation's own broker during administration. Whether `mosquitto_ctrl` calls the
  affected JSON Patch and JSON Pointer functions was not verified. An attacker would first need to control that
  broker's administrative replies.
- **Not reduced by this decision:** the libraries stay as they are in any backend image built before a Debian fix.
  The image that runs on the Raspberry Pi today is older and is not changed by this decision either.

## Scope of the proposal

- **Only** the 17 telemetry-service tuples above, exact image, package, CVE and installed version.
- `expires_on` **2026-12-24** (14 days). The policy allows at most 45 days; 14 days cover the two waiting changes
  and a re-scan, and are short enough to force a new look at Debian's fixes.
- **Only** source CI and merge. It does **not** authorize a production deployment; DR #1428 still gates every backend
  or Device Agent rollout.
- No wildcard, no new package, no automatic renewal. On 2026-12-24 the agent re-scans and reports; it does not renew.

## Decision needed

In #1447: **approve 14 days**, **approve another term** (up to 45 days) or **reject**.

- On approval the draft pull request that carries this file is updated with the decision, marked ready and merged
  after exact-head GREEN CI; then #2241 is rebased.
- On rejection the backend of «Поза роботою» and the Device Agent change stay unmerged until Debian ships fixes or the
  image is rebuilt; frontend releases continue.
