"""Static contract: the Telegram channel runs only in the main development session (#2045)."""
from pathlib import Path
import re
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
START = ROOT / "docs/operations/dev-session/nexolab-dev-session-start.sh"
MAIN = ROOT / "docs/operations/dev-session/start-main-session.sh"


class ChannelSessionTests(unittest.TestCase):
    def test_scripts_parse(self):
        for script in (START, MAIN):
            subprocess.run(["bash", "-n", str(script)], check=True)

    def test_start_script_resumes_one_main_session_with_the_channel(self):
        text = START.read_text()
        self.assertIn('RESUME_ARGS=(--resume "$main_session")', text)
        self.assertIn('claude "${RESUME_ARGS[@]}" --permission-mode auto "${CHANNEL_ARGS[@]}" "$RECOVERY_PROMPT"', text)
        guard = re.search(r'if \[ -f "\$CHANNEL_FLAG" \] && \[ -f "\$\{CHANNEL_STATE_DIR\}/\.env" \] && command -v bun', text)
        self.assertIsNotNone(guard)
        self.assertIn('CHANNEL_STATE_DIR="${HOME}/.claude/channels/telegram-main"', text)
        # The default plugin state directory never receives the token: other sessions do not poll.
        self.assertNotIn("channels/telegram/.env", text)
        before_shell = text.index("exec bash -l")
        self.assertLess(text.index("unset TELEGRAM_STATE_DIR MCP_PROTOCOL_NEGOTIATION"), before_shell)
        # #2074 review: the manual path must not suggest a channel launch without its environment.
        self.assertIn('Resume the main session with the Telegram channel:  ${REPO}/docs/operations/dev-session/start-main-session.sh', text)
        self.assertNotIn("--permission-mode auto ${CHANNEL_ARGS[*]}", text)
        launches = [line for line in text.splitlines() if re.match(r"\s*(exec\s+)?claude\s", line)]
        self.assertEqual(len(launches), 1, launches)  # one agent per session start

    def test_main_session_helper_refuses_duplicates(self):
        text = MAIN.read_text()
        self.assertIn("/exit them first", text)
        self.assertIn("another session already runs the Telegram channel", text)
        self.assertIn('exec claude --resume "$id" --permission-mode auto --channels "$PLUGIN"', text)
        for forbidden in ("dangerously", "bypassPermissions", "TELEGRAM_BOT_TOKEN"):
            self.assertNotIn(forbidden, text)


if __name__ == "__main__":
    unittest.main()
