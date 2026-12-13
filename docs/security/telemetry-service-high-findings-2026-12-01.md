# telemetry-service image — HIGH findings, 2026-12-01 (#1978)

Source: Container supply-chain run 46612216913 (PR #1969), Trivy report of the telemetry-service image built from
`python:3.13-slim-trixie` (Debian 13). **20 HIGH, 0 CRITICAL. No finding has a `FixedVersion`**, so there is no
package update to apply.

| Package                               | Findings | Why it is in the runtime                                | Action                                         |
| ------------------------------------- | -------- | ------------------------------------------------------- | ---------------------------------------------- |
| libcjson1                             | 5        | `mosquitto_ctrl` (MQTT dynamic-security administration) | keep; wait for a Debian fix                    |
| libuuid1                              | 4        | Python `_uuid` module (base image)                      | keep                                           |
| libsqlite3-0                          | 3        | Python `sqlite3` (local ingestion spool)                | keep                                           |
| libssl3t64                            | 2        | Python `ssl` (TLS to PostgreSQL/MQTT/HTTP)              | keep; `openssl` CLI already removed (#1685)    |
| ncurses-base, libncursesw6, libtinfo6 | 3        | shell (`bash`)                                          | keep                                           |
| libacl1                               | 1        | coreutils                                               | keep                                           |
| libudev1                              | 1        | only `apt`/`libapt-pkg`                                 | **removed with apt (#1978)**                   |
| libsystemd0                           | 1        | `coreutils`, PAM (essential)                            | stays; dpkg refuses removal, no forced removal |

After #1978 the image is expected to carry **19 HIGH, 0 CRITICAL**, all without an upstream fix.

**Decision needed (Product Owner):** the exact-finding exceptions in `security/vulnerability-exceptions.json`
expired on 2026-11-30 (#1447). The agent does not renew them. Until a decision, the Container supply-chain gate
fails every PR that rebuilds the backend image (currently #1969, #1972, #1978). Options: renew for the remaining
exact tuples after this revalidation, or keep backend changes waiting for Debian fixes.
