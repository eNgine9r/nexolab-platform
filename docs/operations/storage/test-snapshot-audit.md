# Verify a disposable telemetry snapshot (#2342)

The Product Owner approved one historical test snapshot including its test-linked measurements and the listed obsolete telemetry profiles. Keep the original boundary even if verification runs later. Leave the rolling policy (#1551), physical inventory, unrelated reports, dashboard configuration and subsequent acquisition unchanged.

> **Completed scope.** The owner subsequently requested one-time removal without a backup. The site operation completed separately. This audit describes the pre-removal state. A repeat comparison against the consumed scope should now report differences. Do not replay the operation. The recovery guidance below still applies to future work.

## Read-only check

Use the site-private scope file and its independently recorded SHA-256. Do not copy the file or logs with device identifiers into Git. Review the original report hash and the host before running the audit. It reads the history table once and can cause substantial disk reads. Run it during a quiet period. Its single read-only transaction uses one database worker, a one-second lock timeout and a five-minute statement timeout.

```sh
python3 -I -B docs/operations/storage/test-snapshot-audit.py \
  "$SCOPE_FILE" --sha256 "$SCOPE_SHA256"
```

- Exit 0 means the checks found no difference. A running session can still have active bindings. The report always sets `execution_permitted` to false.
- Exit 1 indicates drift. Preserve the snapshot. Investigate any late delivery, resumed identity, changed session attribution, stale projection or mismatch across the two boundaries.
- Exit 2 indicates an unavailable check. Do not infer a match.

The audit compares per-profile history counts under the original ID ceiling and checks both acquisition and receipt times against the exclusive timestamp. Above the ceiling it checks every series by node, equipment, channel and metric. The winner is the largest pair of capture time and sample ID. The comparison includes event identity. A pre-boundary latest value may belong to a continuing but quiet channel. Do not treat that count as a retirement list.

Counts cannot prove that every historical event is identical. The session comparison uses binding-level counts. A future operator procedure must reconcile each event, its provenance and any report references against a verified isolated restore. It must resolve active test bindings through the session workflow and prevent replay from queued or retried deliveries. No deletion command or reset path is provided by this audit.

## Recovery without another SSD

1. For capture on the existing root disk, verify the configured maximum bundle plus the protected free-space reserve. With the current 8 GiB cap and 20 GiB reserve this requires 28 GiB free. A network destination for the independent copy does not lower this requirement. Do not count unverified Docker reclaimable bytes, fallback media or protected recovery packages as free space.
2. Follow the [owner checklist](../dr-1428-owner-checklist.md). For the independent copy, an authorized, locally reachable workstation share mounted on the Pi can use [independent_host](../dr-offdevice-copy-1631.md). Keep the key under independent custody. Two partitions of the same disk cannot substitute for two physical disks.
3. Verify recovery on an [isolated host or VM](../dr-isolated-restore-1632.md) with the bundle and working directory on separate filesystems. Verify the custody and restore receipts. Rehearse the exact scope on that isolated copy. Check late arrivals, duplicate delivery, interruptions, restart and rollback.
4. Keep the site operation blocked until #1428, acquisition health, the session workflow and the reviewed removal procedure are satisfied. Do not rely on a cascading foreign key to remove evidence. Physical space reclamation is a separate maintenance operation.
