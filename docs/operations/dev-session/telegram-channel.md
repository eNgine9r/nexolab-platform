# DEV-09 — owner-only Telegram conversation with the main Claude session

> **Status 2026-12-03: blocked external dependency.** The organization is a claude.ai Team organization; Channels need the Owner setting `channelsEnabled`, and the Product Owner has no organization admin access. Nothing here is activated, and the restriction is not bypassed. Two-way work from the phone uses the official **Remote Control** (below). Telegram carries the automatic notifications and the private Control Center Mini App (`control-center/dcc-service.md`).

Issue #2045 (programme #2065). Development only. It uses the official Claude Code Channels research preview with the official `telegram@claude-plugins-official` plugin. There is no terminal key injection, no second agent and no API bridge.

## Model

- **One main session.** The conversation ID in `~/.config/nexolab-dev/main-session` is the main session. The dev-session start script resumes it with `--resume <id>` after a reboot; without that file it falls back to `--continue`.
- **Channel only there.** The bot token lives in a dedicated state directory, `~/.claude/channels/telegram-main/.env` (0600). The start script and `start-main-session.sh` set `TELEGRAM_STATE_DIR` only for the main session, together with `MCP_PROTOCOL_NEGOTIATION=legacy`, which current Claude Code needs for a stdio server to register as a channel. Any other Claude session that loads the plugin finds no token in the default state directory, and its server exits, so it never polls the bot. Telegram allows one `getUpdates` consumer per token. The plugin also replaces a stale poller of the same state directory after a crash.
- **Owner only.** `access.json` in the same directory uses `dmPolicy: allowlist` with the owner's numeric Telegram ID. There are no groups, and unknown senders are dropped silently. The plugin refuses pairing or allowlist changes requested from a Telegram message.
- **Tasks and answers.** Messages from the owner arrive in the main session as channel events. Claude answers with the plugin's `reply` tool. Permission prompts for tool use are relayed to the owner's chat as well (`yes <id>` / `no <id>`). The terminal prompt stays open, the first answer wins, and nothing is approved automatically.
- **Notifications stay.** Dev Supervisor notifications keep using `sendMessage` through the outbox (#2067). They do not poll, so they do not compete with the channel, and they arrive in the same chat with the «📊 Відкрити Control Center» button.
- **Safety unchanged.** Channel messages are owner requests, not new authority. Every rule in `AGENTS.md`, the Operator Broker, DR #1428, the 20 GiB reserve, the ban on Modbus writes and the ban on production changes still applies. Telegram has no message history; the plugin sees only new messages.

## Activation (owner)

1. Claude organization Owner: **Organization settings → Claude Code → Channels** → enable (`channelsEnabled`). For claude.ai Team and Enterprise, channel messages are blocked until this is enabled; the MCP tools still load.
2. Run the owner package. It installs Bun 1.4.4 (pinned SHA-256) for `nexolab-dev`, installs the plugin and creates the channel state from the existing development bot without printing the token. It writes `access.json` (allowlist with the existing private chat ID), the `main-session` and `telegram-channel` flags and the updated start script.
3. In the tmux pane of the main session: `/exit`, then `~/nexolab-platform/docs/operations/dev-session/start-main-session.sh`. The script refuses while another Claude process holds the same conversation or the channel.
4. Send the bot a short message from the owner's Telegram account. A reply in the same chat is the acceptance evidence.

## Official alternative without Channels: Remote Control

Remote Control connects the Claude iOS app (Code tab) or claude.ai/code to this same local session. The conversation and context stay on the Raspberry Pi. You can send tasks and receive answers. Permission prompts are forwarded and stay open until answered; Bypass mode cannot be chosen from the app. With `remoteControlAtStartup` set, a session started or resumed after a reboot (`claude --continue` by the dev-session start script) reconnects. `agentPushNotifEnabled` sends pushes when Claude finishes or needs a decision. For Team organizations, Remote Control is an Owner toggle that is off by default. It is in use for this session, so the organization allows it. If it is ever disabled by policy, Telegram notifications and the Mini App keep working; there is no workaround.

## Rollback

- Remove `~/.config/nexolab-dev/telegram-channel` (the next start runs without the channel), or `/exit` and run `claude --resume <id>` without `--channels`.
- Revoke the token in BotFather if it is ever exposed. The notification bot keeps working with its own configuration.

## Not verified until it happens

- Organization enablement.
- First inbound message and reply.
- Permission relay.
- Behaviour across a real reboot.
- Bun's footprint under the session memory limit (watch `systemctl show nexolab-dev-session.service -p MemoryCurrent`).
