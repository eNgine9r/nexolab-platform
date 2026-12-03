# DCC-03A — Dev Supervisor outbox

Issue #2052. Development-only library, independent of the laboratory database and existing notification bot. This work package does not start a service, change Claude hooks or send Telegram messages.

## Contract

The caller supplies a dedicated, private development SQLite connection and a short database timeout. Never pass a production connection. Store only a UUIDv4 event ID, one fixed event type, timestamps and delivery bookkeeping. There is no text payload, recipient, token or transcript field. The supported types are permission, input_required, turn_end, api_failure, rate_limit, blocker and ci_failure. Turn end is not task completion or release readiness.

- Up to 256 records including completed and failed records; reject new events when full. A full queue must be visible to a future supervisor; never silently claim delivery.
- `forget_delivered(before)` (#2067) lets a producer that never reuses event IDs drop delivered records early, so successful deliveries do not exhaust capacity; deduplication then covers only retained records.
- Deduplicate the same ID and type for 24 hours; an ID reused with another type returns conflict. The producer must reuse the same ID for retries of the same event. Distinct IDs are not deduplicated.
- Expire records at 24 hours, including undelivered events. This is a disposable development queue, not the canonical checkpoint or a durable audit trail.
- Claim atomically with a 60-second lease; a crashed worker's expired lease can be reclaimed. Only the current lease can acknowledge completion.
- Up to five attempts; failed attempts retry after 5, 10, 20 and 40 seconds. The final failure is terminal until expiry.
- This is at-least-once attempt semantics within retry and expiry limits, not guaranteed delivery or exactly-once external messages. A crash after external send but before acknowledgement can cause a duplicate. Future sender must use a timeout below the lease duration and handle Telegram rate limits separately.
- Caller supplies UTC epoch seconds. Wall-clock jumps can delay expiry or retry; future supervisor must validate its clock. Keep SQLite access bounded and off the HTTP request path.

## Verification

```bash
python3 -I -B docs/operations/dev-session/control-center/event_outbox.py -v
python3 -m py_compile docs/operations/dev-session/control-center/event_outbox.py
```

Seven tests now pass (the seventh, #2067, covers `forget_delivered`). Originally six tests passed in an isolated local environment: five in-memory cases and one file-backed two-process contention/recovery case. Only one worker claimed the event, both workers exited without acknowledgement, a new connection reclaimed the expired lease, the old acknowledgement was rejected, delivery and deduplication survived reopening, and SQLite integrity_check returned ok. Python compilation passed. Tested blob `d69f3461519d6a530f6f36df7a4b3a20ef0a4860` matches the repository. No network, production or hardware access was involved. Abrupt power loss, actual Pi storage, sender behavior and external delivery remain unverified. Exact-head CI and review are separate merge gates.

## Next

DCC-03B adds a bounded producer and sender lifecycle, separate credential identity, fixed localized messages, actual hook acceptance and observable failures. Before any live change, confirm organization policy, resource reserve, file permissions and preservation of existing notifications. Never enable inbound Telegram commands as a workaround for the deferred Channels integration.

Checkpoint: `.project/CURRENT_STATE.md` and `development_control_center` in `.project/LAST_CHECKPOINT.json` (#2065), together with Issue #2052; the pilot state there stays authoritative.
