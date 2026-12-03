# DCC-03B — Dev Supervisor sender

Issue #2067 (programme #2065). Development only. It connects the five configured Claude hooks to the bounded outbox (#2052) and to the existing development Telegram bot. It is never the production laboratory bot and has no inbound commands (#2045 stays deferred).

## Flow

`dev_supervisor.py hook <approval|input|completed|limit|error>` maps the hook to a fixed outbox type (`permission`, `input_required`, `turn_end`, `rate_limit`, `api_failure`), queues one UUIDv4 event and then delivers due events for at most 20 seconds. Each send has an overall 8-second deadline (connection and response together, enforced around the request, not only per socket operation), below the 60-second outbox lease. A send still running at the deadline counts as failed and is retried; it can therefore arrive twice (at-least-once). A failed send (network, timeout, Telegram 429, invalid configuration) stays queued and is retried by the next hook invocation after 5, 10, 20 and 40 seconds; the fifth failure is terminal. Events expire after 24 hours; the queue holds at most 256 records. Event IDs are fresh UUIDv4 values that are never reused, so delivered records older than 10 minutes are forgotten before each new event and successful deliveries cannot fill the queue. If pending or failed events still fill it, new events are rejected (`DCC_SUPERVISOR_FULL`), `status` reports `full: true` and the Control Center shows «Черга заповнена: нові сповіщення відкидаються».

The hook always exits 0, so a delivery problem never blocks the agent. It prints only a fixed `DCC_SUPERVISOR_<STATUS>` line on stderr when the event was not queued. The hook JSON from stdin is read and discarded.

Messages are fixed and generic, for example «🟢 NEXOLAB — Claude завершив поточну відповідь.» A turn end is not task completion or release readiness; nothing is approved automatically.

## Opening the Control Center from Telegram

If `~/.config/nexolab-dev/dcc-url` holds the private tailnet URL (only `https://…ts.net[:port]/` is accepted), every message carries a «📊 Відкрити Control Center» button. `dev_supervisor.py menu` sets the bot menu button for the owner's chat to a Mini App with that URL, `menu --reset` restores the default, and `menu --get` / `menu --restore-json` save and restore a previous button for the owner package (see `dcc-service.md`).

## Control Center

The Overview shows «Сповіщення Telegram» from the outbox counts only (delivered, pending, failed, age of the last delivery); a failure or an event pending for more than 5 minutes is highlighted. Without an outbox it shows that the Dev Supervisor queue is not activated. `/api/status` carries the same counts.

## Credentials and files

- Configuration: the existing `~/.config/nexolab-notify/telegram.json` of the development identity, read only at send time. It is refused if it is not a regular file owned by the same user with mode 0600, is a symlink or is malformed. The token is never printed, logged, queued or committed.
- Outbox: `~/.local/state/nexolab-dev/dcc-outbox.sqlite3` (directory 0700, file 0600). It stores only the event ID, the type and delivery bookkeeping.
- **Boundary:** the sender runs as the development identity, the same as the current `notify.py`. A separate sender identity with credentials unreadable by Claude needs a privileged installation and stays outside this work package.

## Commands

```bash
python3 -I -B docs/operations/dev-session/control-center/dev_supervisor.py self-test
python3 -I -B docs/operations/dev-session/control-center/dev_supervisor.py status   # counts only
python3 -I -B docs/operations/dev-session/control-center/dev_supervisor.py test     # one fixed test message
python3 -I -B docs/operations/dev-session/control-center/dev_supervisor.py drain    # retry due events now
```

## Activation and rollback

Run from a version-pinned copy of merged `main`, never from a moving checkout. Replace `notify.py <event>` with `dev_supervisor.py hook <event>` in the five hook commands of `~/.claude/settings.json` only after a delivered test message, and keep a copy of the previous settings. Rollback: restore the previous hook commands; `notify.py` and its configuration stay unchanged.

## Evidence

Local: 11 unit tests (mapping, overall send deadline, delivered records never fill the queue, full queue reported, single delivery with fixed text, retry by a later hook, time budget, unknown event and unset clock, request body, Telegram 429 and `ok: false`, insecure/missing/invalid/symlinked configuration, no token in output) and the 7 outbox tests passed. Actual delivery on the Pi is recorded separately in #2067/#2065.
