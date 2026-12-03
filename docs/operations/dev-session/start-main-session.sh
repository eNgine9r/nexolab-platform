#!/usr/bin/env bash
# Start the main NEXOLAB development session with the owner-only Telegram channel (#2045).
# Run as nexolab-dev in the tmux pane where the main session should live, after `/exit` of the
# Claude process that ran there. It resumes the recorded main conversation, so its context is kept.
# Refuses when another live Claude process holds the same conversation or the channel (no
# duplicate agents, no second Telegram poller).
set -Eeuo pipefail
CONFIG_DIR="$HOME/.config/nexolab-dev"
STATE_DIR="$HOME/.claude/channels/telegram-main"
PLUGIN="plugin:telegram@claude-plugins-official"
REPO="${NEXOLAB_DEV_REPO:-$HOME/nexolab-platform}"
fail() { echo "MAIN_SESSION_BLOCKED: $*" >&2; exit 1; }

[ "$(id -un)" = nexolab-dev ] || fail "run as nexolab-dev"
id="$(head -c 64 "$CONFIG_DIR/main-session" 2>/dev/null | tr -d '[:space:]')"
[[ "$id" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || fail "no valid $CONFIG_DIR/main-session"
[ -f "$CONFIG_DIR/telegram-channel" ] || fail "channel not enabled ($CONFIG_DIR/telegram-channel)"
[ -f "$STATE_DIR/.env" ] || fail "channel state missing"
command -v bun >/dev/null 2>&1 || fail "bun missing"
command -v claude >/dev/null 2>&1 || fail "claude missing"

# Live Claude processes registered for the same conversation (~/.claude/sessions/<pid>.json).
holders=$(python3 -I - "$id" <<'PY'
import json, os, sys
from pathlib import Path
for path in (Path.home() / ".claude/sessions").glob("*.json"):
    try:
        data = json.loads(path.read_text())
        pid = int(data.get("pid", 0))
    except (OSError, ValueError):
        continue
    if data.get("sessionId") == sys.argv[1] and pid > 1 and pid != os.getpid():
        try:
            cmd = Path(f"/proc/{pid}/cmdline").read_bytes().split(b"\0")[0]
        except OSError:
            continue
        if cmd.endswith(b"claude"):
            print(pid)
PY
)
[ -z "$holders" ] || fail "conversation $id is open in Claude process(es) $(echo $holders); /exit them first"
pollers=$(pgrep -u "$(id -u)" -f -- "--channels $PLUGIN" || true)
[ -z "$pollers" ] || fail "another session already runs the Telegram channel (pid $(echo $pollers))"

cd "$REPO"
export TELEGRAM_STATE_DIR="$STATE_DIR" MCP_PROTOCOL_NEGOTIATION=legacy
exec claude --resume "$id" --permission-mode auto --channels "$PLUGIN" \
  "The owner-only Telegram channel is now enabled for this session (#2045). Confirm the channel is connected, keep the existing safety rules (no Modbus writes, no production change, Operator Broker only), and continue the current work."
