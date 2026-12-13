# Smart Layout and AI Lite update package (E7/E8)

Status on 2026-12-12: **planned, not built, not deployed.** Every production step below needs the Product Owner's
separate approval for `prepare` and for `execute`. Nothing in this document authorises a cutover.

## Why a separate package

The prepared release `0f810ee5` (Offline Bundle run `48808672202`, plan
`docs/operations/backend-agent-activation-after-dr-1428.md`) was built before Smart Layout and AI Lite were merged.
None of the commits below are ancestors of `0f810ee5`:

| WP          | Merge                            | Layer                                                  | User-visible                                         |
| ----------- | -------------------------------- | ------------------------------------------------------ | ---------------------------------------------------- |
| SL-01 #2273 | `94723f62` (#2289)               | frontend                                               | compact two-line markers with an explicit state      |
| SL-02 #2274 | `c0bea96a` (#2294)               | frontend + Telemetry Service migration `20261211_0046` | marker size 50–150 % per scheme; a viewer's own size |
| SL-03 #2275 | `1c36159a` (#2297)               | frontend (stored with SL-02 settings)                  | an individual marker size                            |
| SL-04 #2276 | `f2f227b4` (#2300), part 2 #2303 | frontend                                               | marker details on hover, focus and selection         |
| AI-00 #2277 | `33356b01` (#2290)               | documentation                                          | none                                                 |
| AI-01 #2278 | `e0b51121` (#2292)               | frontend code (read-only tools)                        | through the assistant page only                      |
| AI-02 #2279 | `34ac6fb9` (#2296)               | frontend code (Fast Mode)                              | through the assistant page only                      |
| AI-03 #2280 | #2293, #2298, #2299, #2301       | development benchmark only                             | none; no model is accepted                           |
| AI-05 #2282 | `83ebc514` (#2308)               | frontend code (orchestration)                          | through the assistant page only                      |
| AI-07 #2284 | `8f44b891` (#2310)               | frontend page `/assistant`                             | **off unless the build turns it on (#2288)**         |
| AI-08 #2285 | `2e3efe98` (#2314), part 1       | frontend (evidence tables, exports)                    | through the assistant page only                      |
| AI-09 #2286 | `28a842f1` (#2312)               | tests and documentation                                | none                                                 |

## Package split

### S1 — Smart Layout (frontend LAN and `:443`, Telemetry Service with migration `0046`)

- **Source:** one SHA `X` on `main` after #2303 and #2296 are merged, with exact-head GREEN.
- **Frontend:** one Frontend Release Artifact run at `X` with `api_base_url=same-origin`,
  `websocket_url=same-origin` and the existing `external_origin`. It produces the LAN artifact and the `:443` artifact
  at the same SHA.
- **Backend:** an Offline Bundle run at `X`. It carries migration `20261211_0046` (additive, nullable
  `display_settings` on layout drafts and revisions).
- **Order:** S1 goes **after** the `0f810ee5` backend activation has passed its post-checks. Its backend part is the
  same procedure as `0f810ee5`, with the bundle from `X`. The frontend follows its backend, as in every release.
- **Frontend before backend.** The frontend at `X` works against a backend without `0046`:
  - a draft without `display` hides the scheme size and the individual size (`schemeMarkerSizeSupported`);
  - a viewer's own size stays in the browser;
  - SL-01 and SL-04 work fully.

  The rest of the frontend at `X` also includes the Dixell identity changes of `0f810ee5`. Those are not verified
  against the deployed backend `ffdefc45`, so **frontend-first is not recommended** without a bench run against that
  backend.

### S2 — AI Lite

**Off in S1.** The assistant page, its menu item and the cabinet entry point «Запитати AI» are in the code at `X`. They
stay off unless the frontend build sets `NEXT_PUBLIC_NEXOLAB_ASSISTANT=on` (#2288). The release scripts
(`scripts/build-frontend-release-artifact.sh`, `scripts/build-offline-bundle.sh`) pass no such argument, so S1 ships no
assistant:

- no menu item;
- no cabinet link;
- `/assistant` only says the assistant is off and reads nothing.

**Turning it on** is a separate frontend build and a separate owner decision. It belongs to AI-11 (#2288), which also
needs AI-10, the Pi resource acceptance (#2287). Since 2026-12-13 the build has an explicit `assistant` input (#2424),
and the activation package is `ai-lite-activation-package.md`.

- AI Lite has no backend part, no migration, no model file and no new API. It reads through the existing Telemetry API
  with the user's own credentials (`docs/architecture/ai-lite-security-acceptance.md`).
- Its rollback is the previous frontend artifact, or a rebuild without the switch.

Under the owner's rule of 2026-12-11, Fast Mode is the planner. A model may only phrase results, behind the AI-05
numeric check, and none is accepted for the Pi. No model file is part of any package.

## Preconditions

1. **DR #1428 completed:** `backup.start` (≥ 28 GiB free), backup verification, an independent restore, then the
   `0f810ee5` activation and its post-checks.
2. **Space.** Free space was 21.90 GiB on 2026-12-11.
   - The LAN frontend `prepare` needs about 23.67 GiB with its ZIP in the inbox. Run
     `storage.cleanup-regenerable build_cache=all-unused` between `prepare` and `execute`.
   - `:443` needs about 20.79 GiB.
   - The backend bundle needs the space of the `0f810ee5` plan.
   - The two clean manifests `642cb75f…` and `6d782e2d…` give about 1.6 GiB; more needs an owner decision (#2004).
3. **Builds:** Offline Bundle at `X` succeeded (build, load, disconnected runtime). The Frontend Release Artifact
   contract shows `same-origin` for LAN and the external origin for `:443`. Record the digests.
4. **Security:** the #1447 exception covers the Telemetry Service tuples through 2026-12-24 only. A build or
   activation after that date needs the findings fixed, never an automatic renewal.

## Steps (each `prepare`/`execute` with owner approval)

1. Verify the bundle and frontend artifacts: SHA, digest, contract and expiry.
2. Backend: activate the bundle from `X` by the `0f810ee5` procedure (migration `0046` runs before readiness).
   Check:
   - `/health/ready`;
   - migration head `20261211_0046`;
   - a layout draft returns `display`.

   Before this step, rehearse the backend rollback (see Rollback) on the DR-restored copy.

3. Stage the ZIPs as `~/operator-inbox/<sha256>.zip` (mode 444).
4. LAN: `deploy.lan-frontend` with `phase=prepare`, then the build-cache cleanup, then `phase=execute`.
5. `:443`: check the OAuth gate (`127.0.0.1:4180/ping`), then `deploy.https-frontend` with `phase=prepare` and then
   `phase=execute`.

## Rollback

- **Frontend.** LAN `execute` rolls back by itself on a failed check. The manual rollback targets the live identities
  at that moment (on 2026-12-11: LAN `ce27c7ff` / `WbQZ3lI3gD-0bA_qrpmvw`, `:443` `ce27c7ff` / `3NNd0NPEC4wprBm_V4JN7`).
- **Backend: the image alone cannot go back.** The earlier image does not contain revision `20261211_0046`, and
  `telemetry-migrate` runs `alembic upgrade head` before the backend starts. With the database still at `0046` it
  stops with `Can't locate revision identified by '20261211_0046'`, and the backend never starts. The rollback
  therefore goes back through the schema, with the **new** image, and keeps the operators' marker settings:
  1. **Preflight, read-only:**
     `SELECT count(*) FROM refrigeration_layout_drafts WHERE display_settings IS NOT NULL` and the same for
     `refrigeration_layout_revisions`.
  2. **Export when not zero.** Write
     `COPY (SELECT id, display_settings FROM refrigeration_layout_drafts WHERE display_settings IS NOT NULL) TO STDOUT`
     and the same for revisions into the window's evidence folder, next to the backup receipt.
  3. **Downgrade.** Stop the new backend, then run `alembic downgrade 20261210_0045` with the new image. It drops only
     the two columns; placements, images, bindings, history and telemetry stay.
  4. **Start the earlier image.** Start the `0f810ee5` backend; its `upgrade head` is then a no-op at `0045`.
  5. **Re-apply after the next successful S1 activation.**
     - **Drafts** are mutable: one `UPDATE refrigeration_layout_drafts SET display_settings = … WHERE id = …` per
       exported id. Rows whose scheme was deleted meanwhile are skipped and listed.
     - **Published revisions are immutable.** Migration `20260724_0007` installs
       `trg_refrigeration_layout_revisions_immutable`, which rejects every `UPDATE` and `DELETE`, and the downgrade
       and upgrade leave it in place. The default path rewrites no history. The scheme's editor publishes the scheme
       again, but only where the draft equals the latest revision. Publishing raises the draft version by one, so an
       unchanged draft has `draft.version` equal to the revision's `source_draft_version + 1`. This creates a new
       revision with the restored size. Older revisions stay at the default 100 %; that is cosmetic, and no
       measurement, placement or binding changes.
     - **Exact restoration of old revisions** is a separate, owner-approved database change, never part of a
       rollback. It runs in one transaction:
       `ALTER TABLE … DISABLE TRIGGER trg_refrigeration_layout_revisions_immutable`, then one `UPDATE … WHERE id = …
AND display_settings IS NULL` per exported revision, then `ENABLE TRIGGER`, then `COMMIT`. Afterwards
       `pg_trigger.tgenabled = 'O'` for the trigger proves the protection is back.
- **Schema or data damage:** DR restore of the pre-window backup, then re-apply the export of step 2 if one exists.
- **Evidence:**
  - CI covers the schema round trip `0045 → 0046 → 0045 → 0046` with a draft kept
    (`services/telemetry-service/tests/test_layout_display_settings_migration_postgres.py`). It covers neither a
    published revision nor the restoration of exported settings.
  - **Rehearsal required before `execute`:** on the DR-restored copy, set a scheme size and an individual size on a
    draft **and on a published revision**, then run steps 1–5. Confirm:
    - the earlier image's `telemetry-migrate` completes;
    - the draft settings come back;
    - the republished revision carries the size;
    - the immutability trigger is still enabled.
  - Until that rehearsal has run, this rollback path is unverified.

## Post-release checks

- Versions on LAN and `:443`: source `X` and the build IDs.
- Live data: the scheme markers show compact names (for example «115-1») with live values. Stale readings are never
  shown as live.
- SL-02/SL-03: the editor saves a scheme size and an individual size, and both survive a reload.
- SL-04: the details card opens on hover, tap and keyboard; «Відкрити графік» leads to the chart.
- No change to Modbus, polling, bindings or alert rules.
- Unverified until done on the installation: real-browser and touch evidence (desktop, tablet, phone), work without
  WAN (A6), and the 60/120-marker density beyond the 48-sensor scheme limit (a canvas stress run only).
