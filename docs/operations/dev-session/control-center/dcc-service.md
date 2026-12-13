# DCC-05 / DCC-04B — persistent Control Center and private HTTPS

Issues #2071 and #2072 (programme #2065). Development only; production, telemetry and the Operator Broker are not touched.

## Runtime

| Unit                                      | Role                                                                        | Limits                                     |
| ----------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------ |
| `nexolab-dev-dcc.service`                 | Read-only dashboard on `127.0.0.1:8765`, `Restart=always` (5 starts/10 min) | CPU 20 %, memory 96/160 MiB, 48 tasks      |
| `nexolab-dev-notify-drain.timer/.service` | Delivers due events of the persistent outbox every 2 minutes                | CPU 10 %, memory 48/64 MiB, 60 s, 16 tasks |

- **Start after reboot:** both are `WantedBy=nexolab-dev-session.service`. The existing `nexolab-dev-session.timer` starts the development session 5 minutes after boot (production first), and these units start with it. They are never enabled for `multi-user.target`.
- **Crash recovery:** systemd restarts the dashboard after 10 seconds; after 5 failed starts in 10 minutes it stays stopped and is visible in `systemctl status`.
- **No duplicates:** one systemd unit; the fixed loopback port is a second mutex (a second listener cannot bind). The tmux preview used before DCC-05 is stopped when the units are installed.
- **Telegram queue:** the outbox (`~/.local/state/nexolab-dev/dcc-outbox.sqlite3`, 0600) is on disk, so pending events survive crashes and reboots; the drain timer delivers them without waiting for the next hook.
- **Sandbox:** user `nexolab-dev`, `user-1001.slice`, no capabilities, `ProtectSystem=strict`, `ProtectHome=read-only` (the dashboard writes nothing; the drain writes only the state directory), no access to production paths, Docker, the Telegram channel state, and for the dashboard not even the notification configuration.
- **SSD:** the dashboard writes no files; journal output is rate-limited; the outbox is capped at 256 records.

## Releases (no root)

```bash
docs/operations/dev-session/control-center/deploy-dcc-release.sh <40-hex commit on origin/main>
```

It builds `~/.local/lib/nexolab-dev-dcc/releases/<sha>` from the commit, runs the self-tests there, switches `current` atomically and restarts only the service process (systemd starts the new release). Rollback: run it with the previous commit, printed as `current: … -> …`. The hooks call `~/.local/lib/nexolab-dev-dcc/current/dev_supervisor.py`.

## Private HTTPS (DCC-04B)

Tailscale Serve `https://nexolab-edge-01.tail7f9b04.ts.net:9443/` → `http://127.0.0.1:8765`, tailnet only, never Funnel. The existing `443`, `8443`, `8444` and `8445` routes stay unchanged.

The dashboard accepts a proxied request (forwarding or Tailscale identity headers, or the Serve host) only when the Serve host matches and `Tailscale-User-Login` equals the owner login stored in `~/.config/nexolab-dev/dcc-owner-login` (0600, never committed). Other tailnet users, tagged or shared devices and requests without the identity header get 403. Loopback clients keep the fixed Host guard. They could forge headers, but they can already read this read-only page through loopback.

## Opening it from Telegram

The Mini App shows the same pages: Огляд (Raspberry Pi resources, Claude/tmux presence, notifications, CI/PR exact-head evidence), Задачі (progress: checkpoint, event, next action; recent open blockers; sprint tasks; CI/PR) and Події (#2079).

- With `~/.config/nexolab-dev/dcc-url` set to the private URL, every notification carries the «📊 Відкрити Control Center» button.
- `dev_supervisor.py menu` sets the bot menu button for the owner's chat to a Telegram Mini App (`web_app`) with the same URL; `menu --reset` restores the default.
- **Compatibility with private Tailscale access:** Telegram opens a Mini App or URL button on the phone itself (WKWebView on iOS), and the request travels from the phone over its Tailscale connection. Telegram servers never fetch the URL, so a private `*.ts.net` address works while Tailscale is on, and the Serve identity is the owner's. Without Tailscale the page does not load; nothing is exposed publicly. Telegram Desktop and Web embed Mini Apps in an iframe, which the dashboard's `frame-ancestors 'none'` blocks. Use the iPhone app or the URL button (in-app browser) there.
- The Mini App does not use Telegram `initData`, so the dashboard never needs the bot token; access is decided by Tailscale identity only.

## Two-way work from the phone

Telegram has no inbound commands (Channels are blocked by organization policy, #2045). Tasks and answers go through Remote Control in the Claude app, which uses the same session and context. See `../telegram-channel.md`.

## Activation (owner package v2)

`~nexolab-dev/owner-outbox/owner-package-dcc-miniapp-20261203.sh`: report-only by default, `--apply`, `--rollback`. It needs no Claude organization setting. It installs only the three units, writes the two owner files, adds Serve `:9443` under the broker and HTTPS tool locks with a snapshot comparison, and sets the menu button. It overwrites and deletes nothing, writes a log without secrets, and leaves Bun, Channels and the start script untouched.

## Verification after installation

- `systemctl status nexolab-dev-dcc.service nexolab-dev-notify-drain.timer`; listener only on `127.0.0.1:8765`; `/api/status` 200.
- Crash: `kill -9` of the dashboard process as `nexolab-dev`, back within about 15 seconds with a new PID.
- Production identity on all four interfaces, telemetry ready and ingesting, agent queue 0, free space ≥ 20 GiB before and after.
- Serve: snapshot before/after shows only the added 9443 route; owner access from iPhone Safari and from Telegram; any other client denied.
- Reboot: verified at the next natural or owner-approved reboot only; until then it is reported as unverified.
