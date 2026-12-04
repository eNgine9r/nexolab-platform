# libssl3t64 3.5.10 — decision record (2026-12-04, #1692, #1743)

## Question

Container Supply Chain blocked backend-classified PRs (first seen on #2096) on CVE-2026-107494 and CVE-2026-124709 in `libssl3t64`. Should the Product Owner re-pin the vulnerability exceptions to the new installed version?

## Facts (checked 2026-12-04)

- **Debian Security Tracker.** Both CVEs, source package `openssl`, are fixed for `trixie (security)` in `3.5.10-1~deb13u1` (DSA-6682-1). `trixie` 3.5.9-1~deb13u1 is still listed as vulnerable.
- **Upstream advisory** `openssl-library.org/news/secadv/20261117.txt`: CVE-2026-124709 is fixed in OpenSSL 3.5.10. The fixes for CVE-2026-107494 are referenced by the tracker (advisory 20261124, commit `734c6cd7` on `openssl-3.5`).
- **First scan, run 47284364747 (Trivy database before the DSA).** `telemetry-service` had already upgraded to `3.5.10-1~deb13u1`, because its Dockerfile runs `apt-get upgrade`. Trivy still reported "no fixed version", so the 3.5.9 exceptions did not match.
- **Later scan, run 47327506902 (current database).** `telemetry-service` 3.5.10 is no longer reported. The `device-agent` (and `telegram-gateway`) distroless base still ships `3.5.9-1~deb13u1`, now with a known fix `3.5.10-1~deb13u1`. The policy never lets an exception hide a scanner-known fix.

## Decision: remediate, no new exception

Re-pinning to 3.5.10 would accept a risk that no longer exists, and an exception may not hide a 3.5.9 finding that now has a fix. The fix is to ship the fixed library and retire the exceptions, exactly as the approved assessments require («when a fix becomes available, the library is updated and the entries are removed immediately»).

- **`device-agent` and `telegram-gateway`.**
  - A `libssl-fix` stage installs Debian's exact security build `libssl3t64=3.5.10-1~deb13u1` in distroless's package layout. It checks the package, version and architecture, and verifies `md5sum` for the library files and the `status.d` record.
  - This is the same overlay that has been used for `libzstd1` since #1743.
  - It is removed once `gcr.io/distroless/base-debian13` ships 3.5.10.
- **`telemetry-service`.** Unchanged: `apt-get upgrade` already installs 3.5.10.
- **`security/vulnerability-exceptions.json`.**
  - All six `libssl3t64` entries are removed: CVE-2026-124709 and CVE-2026-107494 × three images, at 3.5.9.
  - The evaluator rejects stale exceptions, and `tests/test_container_supply_chain_policy.py` now asserts that none remain.

This tightens the policy. No exception is added or extended. The evaluator, the thresholds and every merge gate are unchanged.

## Verification

- `tests/test_ci_base_image_overlays.py` checks the pinned version, the package and architecture checks, `md5sum`, and that the overlay lands in the runtime stage.
- `tests/test_container_supply_chain_policy.py` checks that the libssl exceptions are retired.
- The Container Supply Chain workflow builds the native amd64 and arm64 images and scans them with the current Trivy database. That run is the acceptance evidence: no libssl finding and no stale exception.
- Nothing is deployed by this change. The Device Agent and the production backend stay inactive until DR #1428 and their own release gates.

## If the scan still reports libssl

A remaining finding would mean that the overlay did not replace the package record. The remedy is to correct the overlay. An exception is not a remedy, because a fix exists.
