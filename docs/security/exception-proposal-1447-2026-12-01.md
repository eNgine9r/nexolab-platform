# Proposal: 7-day temporary vulnerability exception (#1447), 2026-12-01

**Status: APPROVED by the Product Owner on 2026-12-01 (#1447): only these 18 telemetry-service tuples, through 2026-12-08 inclusive, only for CI and merge. No extension, no automatic renewal; production backend and Device Agent activation stay gated by DR #1428.**

## Why

The telemetry-service exceptions expired on 2026-11-30. Since then the Container supply-chain policy fails
**every** pull request, including the ones that only touch the Device Agent (the validator rejects any expired entry).
Six pull requests wait on this gate:

| PR    | Change                                                                  |
| ----- | ----------------------------------------------------------------------- |
| #1969 | sensors from any location on the node (KK1/KK2 optional)                |
| #1972 | stop tracking Python bytecode                                           |
| #1979 | image hardening: remove `apt` and `libudev1` (20 → 19 HIGH)             |
| #1992 | Device Agent declares `stale_after_seconds` from the real poll interval |
| #1993 | cabinet channel freshness uses the declared deadline                    |
| #1995 | energy meter link to a cabinet                                          |

## Scope of the proposal

- **Only** the 18 telemetry-service tuples below, `expires_on` **2026-12-08** (7 days).
- **Only** source CI and merge. It does **not** authorize production deployment; DR #1428 still gates every
  backend or agent rollout.
- The six `libssl3t64` tuples (device-agent, telegram-gateway, telemetry-service) are unchanged; they are valid
  until 2026-12-15.
- No wildcard, no new package, no CRITICAL. The validator keeps rejecting any finding that gains a fixed version, a
  changed installed version, or a CRITICAL severity.

## Evidence (fresh no-cache scan)

- Container Supply Chain run `46652884510` (PR #1993, source `7779cd622a79e8c4b19e88ce49afc8a97353b6e8`).
- Trivy 0.70.0, Debian 13.8.
- telemetry-service image `sha256:9b6812342518b1123f828a04b452440645c4865696769c307e603c6c63803ed6`, report SHA-256
  `41a523daecaad1ec603407d2ad12d71757a6043a260f00b666e2bc7b4f235293`.
- Result: 20 HIGH, 0 CRITICAL; every HIGH has **no FixedVersion**; the exception file matches the scan exactly
  (24/24 tuples across images, none unexcepted, none stale).

| Package                               | Installed version  | CVE                                                                            | Fix  |
| ------------------------------------- | ------------------ | ------------------------------------------------------------------------------ | ---- |
| libacl1                               | 2.3.2-2+b1         | CVE-2026-54369                                                                 | none |
| libcjson1                             | 1.7.18-3.1+deb13u1 | CVE-2026-16554, CVE-2026-29036, CVE-2026-67215, CVE-2026-67216, CVE-2026-87933 | none |
| libncursesw6, libtinfo6, ncurses-base | 6.5+20250216-2     | CVE-2025-69720                                                                 | none |
| libsqlite3-0                          | 3.46.1-7+deb13u2   | CVE-2026-119373, CVE-2026-119374, CVE-2026-119379                              | none |
| libsystemd0                           | 257.13-1~deb13u1   | CVE-2026-16742                                                                 | none |
| libudev1                              | 257.13-1~deb13u1   | CVE-2026-16742                                                                 | none |
| libuuid1                              | 2.41.5-0+deb13u1   | CVE-2026-76642, CVE-2026-78408, CVE-2026-78409, CVE-2026-78410                 | none |

## What reduces the set

- #1979 removes `apt` and `libudev1`; once it merges its own diff deletes the `libudev1` tuple (the validator
  requires stale exceptions to be removed). `libsystemd0` stays: `coreutils` and PAM depend on it.
- On expiry (2026-12-08) the agent re-scans and proposes removal or a fresh decision; it never renews by itself.

## Decision needed

Approve or reject in #1447. On approval, the draft PR carrying this change is marked ready and merged after
exact-head GREEN CI; then the six blocked PRs are rebased and merged one by one.
