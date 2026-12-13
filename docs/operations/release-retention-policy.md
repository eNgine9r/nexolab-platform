# Release and artifact retention policy (#1876)

Status: accepted for the Pi `LOCAL_LAN` profile. Applies to frontend (LAN `:3000`, HTTPS `:443`) and backend
releases and to every artifact a release leaves behind on the SSD.

The policy exists so that a release no longer needs an ad-hoc SSD hunt: everything outside the keep set below is
a _candidate_ for reclamation, and every reclamation still goes through the Operator Broker with an owner-approved,
hash-bound manifest.

## Hard rules (never relaxed by this policy)

- Nothing is deleted without owner approval of an exact manifest (`storage.remove-images`, or a future guarded
  prune op with the same shape). `storage.remove*` is never covered by a standing grant (#1881).
- Never removed: backups, Docker volumes, telemetry and historical measurements, protected recovery images
  (`/etc/nexolab-storage/protected-images`), recovery catalogs, and any evidence a ticket or ADR names.
- The 20 GiB free-space reserve is a gate, not a target to borrow from.
- DR #1428 gates are unchanged; backend images and backend release records stay out of scope until DR #1428.

## Keep set per channel

| Channel                          | Always kept                                                                                                                                        |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| LAN dashboard (Stage 2, `:3000`) | the live image; the immediate rollback target named by the **active** Stage 2 workspace; images used by any container                              |
| HTTPS dashboard (`:443`)         | the current release directory; the v2 stack entries (current and rollback); the rollback target recorded by the v2 tool                            |
| Backend (central stack)          | everything, until DR #1428 closes                                                                                                                  |
| Recovery                         | protected images, recovery packages, version-management catalog, backups                                                                           |
| Release inputs                   | the current and rollback artifact pairs (LAN ZIP + HTTPS ZIP) in the operator inbox; older ZIPs only while their CI artifact is still downloadable |

"Immediate rollback target" means exactly one release back. Images two or more releases back are candidates once
a newer release is live and verified.

## Archived workspaces are history, not rollback targets

When the Stage 2 (LAN dashboard) release tool stages a newer release it renames the previous workspace to
`nexolab-wp2c-stage2-<sha8>-archived-<UTC timestamp>`. That archived record still contains
`previous_image_id` / `baseline_image_id`, but those name the rollback target of the _older_ release. Before
v1.8.1 the broker's reference scan counted those lines as rollback context, so images two releases back were never
eligible for removal.

From broker v1.8.1 `storage.image-references` (and the scan that `storage.remove-images` re-runs before removal)
classifies references found in an archived Stage 2 workspace as `archived_history` instead of rollback context,
only when all of these hold:

- the path matches the exact archive naming pattern above (Stage 3 backend records and other workspaces are not
  affected; the backend stays untouched until DR #1428);
- the replacement release is **live and verified**: the newest report in the active `nexolab-wp2c-stage2/reports`
  is an `execute-*.json` newer than the archive timestamp, with outcome `STAGE2_FRONTEND_GREEN` and a recorded
  rollback image. Staging alone, a rolled-back execute or a later explicit rollback keeps every archived record
  protected; a symlinked active workspace or reports directory counts as missing;
- the image is not the live rollback image named by that execute report;
- the file is not inside a recovery path (`/recovery*/`, backups, version management, `/etc/nexolab-storage`),
  which stays recovery context whatever its location.

The per-image report gains `archived_history_references`, so the owner can see what was downgraded and why.

## Reclamation steps

1. **Images.** Build a manifest from the inventory: NEXOLAB images outside the keep set. Run
   `storage.image-references` against it; drop any image with rollback references or in the protected file; the
   owner approves `storage.remove-images` for the remaining exact manifest.
2. **HTTPS release directories.** Keep the current directory and the v2 stack entries; the others are candidates
   for a guarded, owner-approved prune (broker op still to be added under #1876).
3. **Inbox ZIPs.** Keep the current and rollback pairs. Older ZIPs are regenerable from CI while the workflow
   artifact exists; if the artifact has expired, keep the ZIP.
4. **Workspaces.** Superseded release-artifact directories in the Commander workspaces are regenerable build
   output once the release they built is neither live nor the rollback release. `storage.workspace-report` (broker
   v1.13) lists every workspace with its size and class; only `candidate` rows go into a removal manifest, and
   `storage.remove-workspaces` re-checks names, ownership, size and references before removing them as the owner.
   Workspaces named in project state or runbooks as evidence stay.
5. **Dry run first.** Every step is reported as a dry run (exact paths/images and bytes freed) before an approval
   is requested. Regenerable caches (Docker build cache, journal, APT) are handled automatically by
   `storage.cleanup-regenerable` and disk monitoring (#1877), not by this policy.
