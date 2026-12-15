# Doors on schema 0039 (#2481, #2471)

This one-time LOCAL_LAN release is for the monitoring Pi. On 2026-12-15 the Product Owner requested installation without a new backup. The previously proposed seven-migration window stays closed. Its backup, rehearsal and independent custody requirements are unchanged. No new backup, migration, seed, retention change, Pi network change or hardware command is part of this release. Image rollback can restore the previous software only. It cannot recover lost data.

## Release contract

- Base image and source are pinned in `build_doors.py`. Its only added filesystem layer is a copy of three files. The image revision identifies the release recipe commit `c919ae0bcb474848b5b05227c7d94524568bf6f1`. The rest of the image remains from `75ceb465`. Do not deploy the full server tree at the recipe commit.
- `build_overlay.py` verifies three source pairs from `75ceb465` and `d2f8a457`. Only the session API, validation and repository are combined. The existing metadata, events, row lock and revision columns suffice. The new reserved field is protected on ordinary metadata edits. A manager can edit draft and ready programmes. Transfer requires the read and operate permissions. No actuation path is introduced.
- The versioned recipe uses only the local base image and pinned source files. The verifier checks the old layer prefix, the entire added layer by digest and entry, and every container default. Run `build_doors.py --base-service OLD --door-service NEW --revision REV` with the two Telemetry Service source directories. Keep the original image and approved rollback ZIP.
- The installer imports just the two pinned release helpers from a directory containing `nexolab-backend-window.py` and `wp2c-stage3-backend.py`. It uses the site's deployment lock and Compose verification. It has no general migration mode. Keep any generated Compose documents and proofs private to the operator.

## Site procedure

Use the operator account on the approved site. The inputs below identify only this release. Verify the reviewed scripts before use. The protected broker runs under the existing development account authorization. A missing permission, changed UI, unexpected schema, active measurements or mismatched artifact stops the release.

```bash
set -euo pipefail
W="$HOME/commander-workspaces/nexolab-platform/doors-2471-d2f8a457"
V=c919ae0bcb474848b5b05227c7d94524568bf6f1
ID=sha256:b182b7a1802bb85d8c97c3472f490a7cbd0f7f0112420d39238274be7fba00a8
api=(--tools "$W/backend" --candidate-revision "$V" --candidate-image "nexolab/telemetry-service:doors-0039-${V:0:12}-arm64" --candidate-image-id "$ID")
ui=(--candidate-revision "$V" --candidate-image-id "$ID")
python3 -I -B release_doors.py plan "${api[@]}"
python3 -I -B activate_ui.py prepare
```

Both running and paused tests receive telemetry. A historical status alone is inconclusive. The installer blocks on missing or recent start/update times, events in the last 30 days, any attributed samples, matching raw samples in the last 24 hours, or an existing reserved programme. It repeats this check immediately before the switch. Never change an existing session to clear the check.

After exact-head CI, review, preview and approval, recheck the live UI and hold session edits during the switch. Only proceed from a verified healthy backend. A brief interruption of the Telemetry API is expected. The collector and other services stay up.

```bash
python3 -I -B release_doors.py execute "${api[@]}"
python3 -I -B activate_ui.py execute "${ui[@]}"
```

Check the image, schema, fresh persistence, other container identities, UI source and build on port 3105, and protected access. Keep #2464 and #2467 separate for physical commissioning.

## Recovery

A failed API check triggers the previous image with full checks. A failed broker switch has its own rollback. For a supervised reversal, first restore the UI with `python3 -I -B activate_ui.py rollback` if the new UI is active. Verify its identity. Then use `python3 -I -B release_doors.py rollback "${api[@]}"` if the new backend is still live. Stop on any unverified rollback. Never edit session metadata with the old server after programme saves, since it does not protect the new field. Preserve both images. Reconcile the restore image pin before a future Backup Lite run. Rebuild any subsequent frontend from the combined code to keep the door workspace.
