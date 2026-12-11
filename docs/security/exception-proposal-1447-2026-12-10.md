# Decision: 14-day temporary vulnerability exception (#1447), proposed 2026-12-10, approved 2026-12-11

**Status: APPROVED by the Product Owner on 2026-12-11 in #1447** — «Погоджую #1447 до 24.12.2026 включно для 17
точних винятків telemetry-service, лише для CI та злиття, без автоподовження.» The exception that was approved on
2026-12-01 ended on 2026-12-08, as decided; this is a new decision on a fresh scan, not a renewal. It does not authorize
a deployment: DR #1428 and a separate approval gate every backend or Device Agent release.

## Why

Since 2026-12-09 the Container supply-chain policy fails every pull request that builds the controlled images: the
validator rejects any expired entry (`exceptions[0] expired on 2026-12-08`). One pull request waits on it today, a
second will follow:

| PR / issue | Change                                                                              |
| ---------- | ----------------------------------------------------------------------------------- |
| #2241      | backend of the time-limited «Поза роботою» mode of a cabinet (#2239)                |
| #2245      | Device Agent: change the number of attached inputs of an enrolled XJP60D (#2236)    |
| #2264      | move К.120 from address 7 to 31 and keep its identity, history and bindings (#2261) |
| #2266      | register the nine Dixell controllers without probes as «Без датчиків» (#2265)       |

Frontend-only pull requests are not affected.

## Is there an update that removes the cause? No.

**Fresh scan of the proposal head (2026-12-11):**

- Container Supply Chain run `48782519634` (PR #2244, source `11e9a3170d04907c1763f607d15e658e59155c1e`), Trivy 0.70.0, Debian 13.8.
- telemetry-service image `sha256:74ea2a12c3eec5ae2394e6402f43e17a48f31b1fa272de4c9ab3f4d36eb08b7b`, report SHA-256 `d630e71958668b459df404cc8488ed86435fb3879303d2f65e0f2f4157b54164`.
- **132 findings, 17 HIGH, 0 CRITICAL.** Every HIGH has no fixed version in Debian (status «affected»). The image already runs `apt-get upgrade` at build time, so no package update is being missed. The 17 are exactly the 17 expired tuples, and the result matches run `48648124418` of 2026-12-10.
- device-agent, telegram-gateway and mqtt-dynamic-security have 0 HIGH and 0 CRITICAL.
- **object-storage has one new HIGH with a fix:** CVE-2026-116591 in `github.com/klauspost/compress` v1.19.2 inside the VersityGW binary, fixed in 1.20.2. It is **remediated, not excepted** (#2269, same pull request): the build upgrades the module and checks the version in the built binary.

### Exact list proposed for acceptance (17 tuples, image `telemetry-service`)

|     # | Package                               | Installed version  | CVE                                                            | Why it is not reachable or not exploitable here                                                                                     |
| ----: | ------------------------------------- | ------------------ | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
|   1–3 | libncursesw6, libtinfo6, ncurses-base | 6.5+20250216-2     | CVE-2025-69720                                                 | terminal-description handling; `ncurses-bin`, `login`, `mount`, `util-linux` are purged; no terminal program, no terminal interface |
|     4 | libacl1                               | 2.3.2-2+b1         | CVE-2026-54369                                                 | ACL mutation; the service sets no ACLs, the tools are not in the image                                                              |
|     5 | libcjson1                             | 1.7.18-3.1+deb13u1 | CVE-2026-16554                                                 | `print_string_ptr()` overflow only with a 32-bit `size_t`; images are linux/amd64 and linux/arm64                                   |
|     6 | libcjson1                             | 1.7.18-3.1+deb13u1 | CVE-2026-29036                                                 | `decode_pointer_inplace()` via `cJSONUtils_ApplyPatches()` in `libcjson_utils`, which is not linked (below)                         |
|     7 | libcjson1                             | 1.7.18-3.1+deb13u1 | CVE-2026-67215                                                 | recursion via `cJSONUtils_ApplyPatches()` in `libcjson_utils`, which is not linked                                                  |
|     8 | libcjson1                             | 1.7.18-3.1+deb13u1 | CVE-2026-67216                                                 | `cJSON_Compare()` in the core library; the only consumer does not import it                                                         |
|     9 | libcjson1                             | 1.7.18-3.1+deb13u1 | CVE-2026-87933                                                 | use-after-free in `cJSONUtils_MergePatch()` in `libcjson_utils`, which is not linked                                                |
| 10–12 | libsqlite3-0                          | 3.46.1-7+deb13u2   | CVE-2026-119373, CVE-2026-119374, CVE-2026-119379              | FTS5/session code; the service uses neither and opens only files it creates                                                         |
|    13 | libsystemd0                           | 257.13-1~deb13u1   | CVE-2026-16742                                                 | systemd-homed; homed, D-Bus and polkit are not in the image; the library stays for coreutils and PAM                                |
| 14–17 | libuuid1                              | 2.41.5-0+deb13u1   | CVE-2026-76642, CVE-2026-78408, CVE-2026-78409, CVE-2026-78410 | util-linux library; the util-linux programs are purged                                                                              |

Each entry in `security/vulnerability-exceptions.json` carries its own text: the proposal, the tuple-specific basis of 2026-12-11 and **the whole earlier decision chain of that finding** («Previous decision and provenance»), unchanged.

### cJSON: what was verified on 2026-12-11

- **Source of `libcjson1` in the image.** The image packages the unchanged `/usr/bin/mosquitto_ctrl` from Debian trixie `mosquitto` 2.0.21-1. Packages checked: arm64 `08e7c248…f856`, amd64 `7687db9c…abe7`; `libcjson1` 1.7.18-3.1+deb13u1 arm64 `f8a6ce78…fe707`; `libmosquitto1` 2.0.21-1 arm64 `1f768c32…1b61`.
- **What `mosquitto_ctrl` links.** `DT_NEEDED`: `libmosquitto.so.1`, `libcrypto.so.3`, `libcjson.so.1`, `libc.so.6`. It does **not** link `libcjson_utils.so.1`, and `libmosquitto.so.1` does not link cJSON at all.
- **What it imports.** 21 core symbols: `cJSON_ParseWithLength`, `cJSON_Print`, `cJSON_PrintUnformatted`, `cJSON_Create*`, `cJSON_Add*`, `cJSON_Get*`, `cJSON_Is*`, `cJSON_Delete`. It imports no `cJSONUtils_*`, no `cJSON_Compare` and no `cJSON_PrintBuffered`. The result is the same on amd64.
- **Where the vulnerable code lives** (Debian Security Tracker descriptions): CVE-2026-29036, -67215 and -87933 sit in `cJSON_Utils.c` (`libcjson_utils.so.1.7.18`); CVE-2026-67216 in `cJSON_Compare()`; CVE-2026-16554 needs a 32-bit platform.
- **When the service runs it.** Only through `nexolab-dynsec-admin`, when the server applies a broker command for a node. It runs fixed `dynsec` commands against the installation's own broker, authenticated with the admin account (TLS when configured), and parses that broker's replies.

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
- **cJSON (5 tuples):**
  - **Not reachable:** CVE-2026-29036, CVE-2026-67215 and CVE-2026-87933. The vulnerable code is in `libcjson_utils`, which nothing in the image links.
  - **Not called:** CVE-2026-67216. `cJSON_Compare` is not imported by the only consumer.
  - **Not exploitable here:** CVE-2026-16554, which needs a 32-bit platform.
  - **Residual cJSON risk:**
    - The two shared libraries stay on disk. A future change that links `libcjson_utils` or calls `cJSON_Compare` would make the findings reachable. The source sweep and this linkage check must be repeated on every review; the exception text names these conditions as removal triggers.
    - The core parser (`cJSON_ParseWithLength`) does parse network input: the replies of the installation's own authenticated broker. None of the five CVEs is in that path. A not-yet-published parser flaw would need control of that broker's administrative replies.
    - It does not apply to the controlled images' platforms, and only a security update of Debian `cjson` removes the findings.
    - Rebuilding the image without `mosquitto_ctrl`, using the service's own MQTT client, would remove all five. That is a separate Work Package.
- **Not reduced by this decision:** the libraries stay as they are in any backend image built before a Debian fix.
  The image that runs on the Raspberry Pi today is older and is not changed by this decision either.

## Scope of the proposal

- **Only** the 17 telemetry-service tuples above, exact image, package, CVE and installed version.
- `expires_on` **2026-12-24** (14 days). The policy allows at most 45 days; 14 days cover the two waiting changes
  and a re-scan, and are short enough to force a new look at Debian's fixes.
- **Only** source CI and merge. It does **not** authorize a production deployment; DR #1428 still gates every backend
  or Device Agent rollout.
- No wildcard, no new package, no automatic renewal. On 2026-12-24 the agent re-scans and reports; it does not renew.

## Decision (2026-12-11)

Approved: the 17 exact tuples above, through 2026-12-24 inclusive, CI and merge only, no automatic renewal.

- This pull request carries the decision and is merged after exact-head GREEN CI; then #2241, #2245, #2264 and #2266
  are rebased and merged one by one after their own exact-head GREEN.
- On 2026-12-24 the agent re-scans and reports; a further term needs a new decision.
