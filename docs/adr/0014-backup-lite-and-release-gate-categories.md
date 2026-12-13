# ADR 0014: Backup Lite and release-gate categories

- **Status:** Accepted for the release-gate categories and the Backup Lite target (Product Owner directive, 2026-12-12).
  - The «verified backup» gate moves from DR #1428 to Backup Lite only when the transition criteria below are met on the Pi.
- **Date:** 2026-12-12
- **Decision owners:** Product Owner, NEXOLAB engineering
- **Profile:** `LOCAL_LAN`
- **Work Packages:** #2359 (this ADR and the classifier), #2360 (the Backup Lite runner)

## Context

DR #1428 protects every risky change on `nexolab-edge-01`. It has four steps:

| Step | What                                         | Who                                 |
| ---- | -------------------------------------------- | ----------------------------------- |
| A    | Encrypted capture of all eight stores        | Agent (A2 done 2026-12-12, 18.9 MB) |
| B    | Key custody                                  | Owner                               |
| C    | Off-device copy                              | Owner                               |
| D    | Isolated restore on a separate, offline host | Owner                               |

Until D, every backend, agent and schema release is blocked. In practice the gate also held back frontend releases, because the plan ran «frontend after backend».

The owner asked for a process that needs as little of their time as possible and still keeps real recoverability.

A read-only analysis of the schema on 2026-12-12 found:

- **Session evidence depends on telemetry.** `telemetry_session_contexts.telemetry_event_id` references `telemetry_samples.event_id`.
  - The reference is `ON DELETE CASCADE` up to revision 0042 and `RESTRICT` from 0043.
  - The Pi runs revision 0039. Deleting ordinary telemetry there therefore deletes the session attribution of those samples.
- **Alert evidence keeps its own copies.** `alert_evidence_samples` stores the event id, value, threshold and time, and has no foreign key to the samples.
- **Chart aggregates are computed on request** (`app/history_aggregate.py`). No aggregate table exists.
- **Reports keep their own snapshots.** Re-rendering a version needs the session's samples, so the samples inside a session's window are evidence.
- **The bundle is small.** After the owner's one-time telemetry removal (#2342), the database is about 49 MiB and the full encrypted bundle about 18.9 MB.

## Decision

### 1. What is backed up

**Always backed up (protected):**

- configuration;
- the equipment, sensor and controller registry;
- channel identifiers and bindings;
- cabinet layouts and photos;
- chart and dashboard settings;
- users, roles and the local-auth keys;
- alert rules;
- refrigeration circuits;
- calibration history;
- test sessions, their stages, bindings, notes and limits;
- reports and their renders;
- the MQTT dynamic-security store;
- the edge SQLite registry and outbox;
- every telemetry sample that is session evidence:
  - samples with a row in `telemetry_session_contexts`;
  - samples of a channel bound to a session, inside that session's window.

**Optional:** ordinary telemetry outside every session window (temperatures, pressures, power, compressor speed, auxiliary metrics).

**For now nothing is excluded.** The full capture stays while the bundle is small. Optional telemetry may be left out of a bundle only after both of these:

- a tested selection proves that every protected sample is kept;
- the Pi runs revision 0043 or later, so the database itself refuses to delete referenced samples.

Retention (#1551) follows the same rule: it never deletes a session-evidence sample.

### 2. Backup Lite

A root systemd service, run nightly by its timer, with low CPU, I/O and memory priority (#2360). One run:

1. **Capture** with the existing orchestrator (#1630): encrypted, read-only, never restarts a container.
2. **Authenticate** the whole stream with the key.
3. **Same-host isolated restore check.** Restore into new `nx-dr-` volumes on an internal Docker network:
   - no published ports, no image pulls;
   - memory and CPU limits on every container;
   - a resource guard before the start and a watch during the restore.

   It compares what was restored with the capture. Its status is `LOCAL_RESTORE_VERIFIED`, and its receipt says it is not off-device evidence.

4. **Mark the set verified** (hashes only, never the key).
5. **Retention:**
   - keep at least the two newest verified sets;
   - delete an older regular set only when two newer verified sets exist;
   - protected release backups live in their own directory and are never rotated automatically.
6. **Metrics** for the existing alert rules. An alert fires only on a failed run, a stale verified set or low space.
7. **Off-device copy**, automatically, but only to a target the owner has authorized (#1631). No device from another project is used without permission.

The key stays in `/etc/nexolab` (root, 0600), separate from the backup directory. It never goes into a bundle, a receipt, a log, GitHub or a chat. The one owner action Backup Lite cannot replace is the key custody (B): a second copy of the key away from the Pi. Without it, a lost Pi means lost backups.

### 3. Release-gate categories

`scripts/classify-release-gate.py` takes a release diff: the deployed source, the target source, and the component the release deploys. It does three things:

- it puts each changed path into one category;
- the release takes the strictest category it meets;
- it lists every gate those categories need.

Two safety rules:

- Unknown paths fail closed to `critical-infra`.
- A revision without a working `downgrade()`, one that destroys rows or columns on upgrade, one that overwrites stored values (`UPDATE … SET`, an upsert, `MERGE`; a backfill of a new column is flagged too and confirmed by the reviewer), or one removed from history is `irreversible-data`. The check is conservative: two historical revisions (0026, 0037) are flagged, because they prune or correct rows.

The revision analysis is a conservative static check, not a proof. It follows local helpers and local bindings, renders f-strings with known values, and flags any SQL it cannot read as `irreversible-data`. A `downgrade()` counts as working only with positive evidence: an operation on a straight-line path (a statement, `with`, `try`, a loop over a non-empty literal, a branch on a constant or on the PostgreSQL dialect) that runs before any possible return, since every completion must reverse the upgrade. A reviewer still reads every migration in the release. The classifier is built against accidental and moderately obscured patterns: control flow, aliases, helpers, callbacks, schema constructs and SQL forms, each covered by a test. Code written to evade a static check is the reviewer gate's job. Its `postgres-migration` gate requires that reading, and any doubt takes the `irreversible-data` approval. Further hardening goes to its own issue rather than holding this gate.

| Category             | Needs (in addition to the categories above it)                                                                                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no-runtime`         | CI GREEN on the exact head                                                                                                                                                                                      |
| `frontend`           | the verified artifact (checksum, runtime identity after the deploy) and a recorded rollback artifact; «frontend follows backend» when the backend changed after the deployed backend                            |
| `backend-compatible` | compatibility tests (Device Agent: started on a copy of the production `edge.db`); a fresh verified backup; rollback images and steps                                                                           |
| `postgres-migration` | a migration rehearsal on a restored copy: upgrade and downgrade, both timed; a reviewer reads every revision and confirms no row or value is lost or rewritten (any doubt takes the irreversible-data approval) |
| `critical-infra`     | the full recovery plan (off-device copy, key custody) and controlled acceptance                                                                                                                                 |
| `irreversible-data`  | a separate owner approval naming the data a downgrade cannot restore                                                                                                                                            |

A frontend release counts only the paths that ship in the frontend artifact, including its build recipes (the dashboard Dockerfile, the artifact build script and workflow); compose files count for every component. Host tools and units ship in owner packages, which carry their own approval. A frontend release therefore needs no backup gate.

Production activation of any category still needs the owner's approval, as before.

### 4. Transition from the #1428 gate

Until the transition criteria are met, «verified backup» keeps meaning the #1428 gate: A, B, C and D. This is the classifier's default `--backup-gate dr-1428`.

It switches to Backup Lite (`--backup-gate backup-lite`) when all of these hold:

1. the owner has installed Backup Lite from its checksum-pinned package;
2. two consecutive nightly runs on the Pi reached `LOCAL_RESTORE_VERIFIED`, and monitoring before and after each run stayed unchanged (API ready, ingestion lag, agent queue, no container restarted);
3. the key custody (B) is recorded.

`critical-infra` keeps requiring the off-device copy (C).

#1428 is closed only in one of two ways:

- with real restore evidence (D);
- with these transition criteria met, recorded, and accepted by the owner as the new policy.

Neither is claimed by this ADR.

#### Transition recorded on 2026-12-13

The owner recorded the transition on 2026-12-13 and accepted the alternative to nightly runs:

| Criterion                          | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Installed from a pinned package | Package #2393 (with #2389 and #2392).                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 2. Two consecutive verified runs   | Two **manual** runs instead of nightly ones, accepted by the owner as the alternative for local acceptance: `20261213T070408Z-e5406c` and `20261213T083655Z-27926f`. Both `VERIFIED`, exit 0, through capture, authenticate, restore, mark_verified and retention. Retention kept the two new verified sets, removed two older unverified ones and kept the initial A2 backup. Every production container kept its uptime and stayed healthy (Operator Broker `docker.containers`, 2026-12-13 08:39 UTC). |
| 3. Key custody (B)                 | The owner confirmed that the key and the passphrase are stored separately from the backups.                                                                                                                                                                                                                                                                                                                                                                                                               |

**What this changes:**

- `--backup-gate backup-lite` is now the classifier's default.
- A `backend-compatible` or `postgres-migration` release needs a Backup Lite set that reached `LOCAL_RESTORE_VERIFIED` no more than 26 hours before the window. The timer stays off by the owner's decision, so the set comes from a manual run.

**What it does not change:**

- `critical-infra` still requires the off-device copy (C), the recorded key custody and controlled acceptance.
- A same-host restore is not independent recovery. #1428 stays open until an independent restore (D).

## Consequences

- Frontend releases are no longer held by DR. They still need CI, the verified artifact, rollback, the owner's production approval, and compatibility with the deployed backend.
- Backend and agent releases need a verified backup no older than 26 hours. Backup Lite makes one every night with no owner action, once installed.
- Migrations get their rehearsal target from the same-host restore. No second machine is needed.
- A same-host restore does not prove recovery from the loss of the Pi. That is why `critical-infra` keeps C and why B stays an owner step.
- The nightly restore check briefly uses memory, CPU and I/O on the Pi, within the limits and guards above. It is measured before the transition.

## Verification

- `tests/test_ci_release_gate_classifier.py`: categories, revisions (including the repository history), components, «frontend follows backend», command line.
- **Real diffs on 2026-12-12:**
  - deployed frontend `ce27c7ff` → `main`, component `frontend`: category `frontend`, with the «frontend follows backend» gate (deployed backend `75ceb465`);
  - component `backend`: `postgres-migration`;
  - component `all`: `critical-infra`.
- #2360 tests the Backup Lite runner. Its Pi evidence is collected after the owner installs it.
