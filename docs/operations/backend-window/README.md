# Backend-only release window (#2413)

`nexolab-backend-window.py` switches **only** the Telemetry Service on `nexolab-edge-01` to a candidate image from the release's Offline Bundle. It migrates the schema, verifies the result, and rolls back the same way it came. It runs as the operator account (docker group, never root). It ships with `wp2c-stage3-backend.py`, whose `docker inspect` → Compose derivation it reuses.

**What changes:**

- the image, pinned by its exact id and its `org.opencontainers.image.revision`;
- environment entries inherited from the old image's defaults are left to the new image;
- the allow-listed pins (pre-release review M2): `RETENTION_MAX_BATCHES_PER_CYCLE=1`, `RETENTION_BACKLOG_INTERVAL_SECONDS=3600` and `RETENTION_TELEMETRY_DELETE_ENABLED=false`.

**What stays as it runs:**

- every other setting, including `TELEMETRY_RETENTION_DAYS` and the secrets;
- this is proven with `docker compose config` before anything changes.

The PostgreSQL, MQTT, object storage, dashboard and Device Agent containers are not recreated: `up --no-deps`. The tool never runs `down`, never removes volumes and never prunes.

## Commands

```bash
T=/path/to/package    # the checksum-pinned package with both tools
IMG=<bundle telemetry image>; ID=<sha256 image id from the bundle manifest>; REV=<40-hex source commit>

# 1. read-only: the delta, the schema revision, the rollback preflight, the redaction backlog
python3 "$T/nexolab-backend-window.py" plan --candidate-image "$IMG" --candidate-image-id "$ID" \
  --candidate-revision "$REV" --measure-backlog

# 2. the window (owner approval): a Backup Lite set verified ≤ 26 h ago, copied for the operator
python3 "$T/nexolab-backend-window.py" execute --candidate-image "$IMG" --candidate-image-id "$ID" \
  --candidate-revision "$REV" --backup-verified ~/backend-window/<stem>.verified.json

# 3. only if needed: the explicit, verified rollback to the old image
python3 "$T/nexolab-backend-window.py" rollback
```

## `execute`

1. **Checks:**
   - non-root, the right node and a ≥ 20 GiB reserve;
   - the deployment lock;
   - the backup set;
   - service health;
   - the schema revision equals `--expected-revision` (default `20261116_0039`);
   - no operator data in the new tables.
2. **Fidelity proof.** The rollback document reproduces the running container. The candidate equals it plus the intended changes. Both are kept as 0600 files in a 0700 run directory.
3. **Switch:**
   1. stop the service;
   2. run a one-shot migrate with the candidate (`alembic upgrade head` and the catalog seed, as the `telemetry-migrate` service does), timed;
   3. check the candidate heads;
   4. bring the candidate up;
   5. verify health, image, settings and readiness, and that `last_persisted_at` advances.
4. **Any failure:**
   - **Schema unchanged:** the old container comes back.
   - **Schema changed:** `alembic downgrade 20261116_0039` with the candidate (refused while operator data exists), then the old container.

   In both cases the result is verified. Exit codes: 3 means rolled back and verified; 4 means the rollback is unverified and is a hard blocker.

## `rollback`

- It runs for the latest `execute`.
- It is refused while operator data exists in the tables added since `0039`: channel names, saved views, receipt outbox, meter links and marker sizes. Export them first, as described in `backend-agent-activation-after-dr-1428.md` «Rollback».
- Otherwise: stop, downgrade with the candidate, bring the old container back, and verify.

The Device Agent is not part of this tool. The agent ↔ backend wire is compatible both ways (pre-release review), so the agent switch is a later, separate window.
