# Owner-only Telegram conversation (DEV-09A, #2045)

Status: source candidate, live activation blocked on authorized development access and organization policy verification. The current Claude session and notification hooks are unchanged.

## Architecture

Use the official [Claude Code Channels Telegram plugin](https://code.claude.com/docs/en/channels) in the existing sandboxed Claude session (#1706/#1710). Telegram supplies owner messages as channel events and receives sanitized responses. Remote Control and Termius remain available. The separate Dev Supervisor notification path (#1888/#1893; future DEV-02/03) remains independent. Never reuse the production laboratory Telegram gateway or inject Telegram content as terminal keystrokes or shell commands.

The official plugin is a research preview requiring Bun and an explicit channel flag at Claude startup. Team/Enterprise organizations must enable Channels and allow the plugin. The user’s request authorizes source development, not evasion of organization controls. Full corporate prompts and code must not be sent through Telegram without an applicable data-policy decision. Prefer a dedicated private conversation bot separate from the notification bot; this avoids competing getUpdates consumers and preserves the working notifications.

## Read-only preflight

From the actual authorized sandboxed development context:

```bash
python3 -I -B docs/operations/dev-session/telegram-channel-preflight.py --self-test
python3 -I -B docs/operations/dev-session/telegram-channel-preflight.py
```

The script checks identity, architecture, executable availability, socket existence, disk reserve (20 GiB), and host available memory (900 MiB). It reads no credentials, launches no processes, contacts no network and makes no changes. A local pass is not proof of sandbox membership, readiness, actual plugin version, organization eligibility, pairing or delivery. Verify the existing service cgroup and telemetry readiness separately using the #1706 runbook. Do not install packages or start a second Claude instance from an unsandboxed operator shell.

## Controlled activation procedure (not executed)

1. Verify organization approval of the official plugin and Telegram data handling; verify Bun and official plugin version within the existing dev sandbox. Keep the existing resource ceilings and production health gates.
2. At a natural task checkpoint, install the official Telegram plugin in the authorized Claude session using `/plugin install telegram@claude-plugins-official` and follow its reload guidance. Preserve current hooks and configuration. Do not enable an unapproved plugin or relax permissions.
3. Provision the dedicated bot token using the official plugin's local configuration process. The authorized operator must handle the secret without exposing it in chat, Git, logs or screenshots. This plugin uses credentials accessible to its dev identity; do not claim OS-level token isolation for this channel. Reject the design if corporate policy requires stronger separation.
4. Record the exact current Claude session ID and workspace using the supported session UI; checkpoint work, ensure no in-flight tool, approval or background write, and exit Claude normally without killing tmux. Resume that session in the same workspace/sandbox using the supported CLI form `claude --resume SESSION_ID --channels plugin:telegram@claude-plugins-official` with the existing permission mode and settings preserved. Verify the session ID and channel startup notice. If unsupported or rejected, resume without Channels; do not start a different agent or bypass policy.
5. Pair only the owner using the official Telegram pairing flow (`/telegram:access pair CODE`), then set `/telegram:access policy allowlist`. Check only the owner's verified sender ID is allowed, no groups, and no competing poller. Never persist the pairing code in evidence. Disable the channel on mismatch.
6. Accept only benign development tasks under the existing project rules. Approval of production, destructive actions and secrets remains outside Telegram and subject to existing owner/broker controls. Keep replies generic; no raw transcripts, source files, credentials or production data. Official plugin capability is not an independent enforcement boundary for data redaction; if such enforcement is required, do not activate this plugin.

## Real acceptance checklist

- [ ] Organization approval and local preflight; effective sandbox and production readiness verified.
- [ ] Owner-only sender allowlist, no group access, unauthorized sender rejected.
- [ ] Send a harmless task asking for TEST_OK without tools or edits from Telegram; receive TEST_OK in the same chat and observe the existing session receiving it.
- [ ] Send a bounded continuation request for the existing Work Package; confirm checkpoint continuity and no duplicate agent or duplicate task execution.
- [ ] Original notification bot still delivers its test message; Remote Control and Termius still attach.
- [ ] Disconnect mobile client, verify the same session stays running; no production or hardware changes.
- [ ] Document rollback: checkpoint and resume the exact session without the channel flag. Keep existing notification hooks. Disable channel access if a phone or credential is compromised.
- [ ] Follow-up: incorporate opt-in Channels resume into existing #1710 bootstrap only after a separate tested PR, without introducing another launcher.

## Work-package checkpoint

Offline synthetic preflight tests cover local readiness, missing Bun/low resources and wrong identity; no live evidence. The private development workspace returned EACCES from the remote connector on 2026-12-03. Do not bypass. Issue #2045 and its PR record this independent source checkpoint while the active pilot sprint retains shared state ownership. The Dev Supervisor queue, status commands, dashboard and token isolation remain separate scoped work.
