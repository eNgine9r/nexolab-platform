#!/usr/bin/env python3
"""DCC-03B Dev Supervisor sender (#2067): Claude hook event -> bounded outbox -> existing dev Telegram bot.

Development only. Fixed generic messages; no transcript, prompt, path, command or token is ever
queued, printed or logged. A hook invocation never blocks the agent: it always exits 0.
"""
import argparse
import io
import json
import os
import re
import sqlite3
import stat
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
import uuid
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from event_outbox import CAPACITY, LEASE, Outbox  # noqa: E402

HOME = Path.home()
STATE_DB = HOME / ".local/state/nexolab-dev/dcc-outbox.sqlite3"
CONFIG = HOME / ".config/nexolab-notify/telegram.json"
DCC_URL = HOME / ".config/nexolab-dev/dcc-url"  # private tailnet URL of the Control Center (DCC-04B, #2072)
TAILNET_URL = re.compile(r"https://[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net(:[0-9]{1,5})?/")
BUTTON_TEXT = "📊 Відкрити Control Center"
HOOK_EVENTS = {"approval": "permission", "input": "input_required", "completed": "turn_end",
               "limit": "rate_limit", "error": "api_failure"}
MESSAGES = {
    "permission": "🟡 NEXOLAB — ПОТРІБНЕ ПОГОДЖЕННЯ. Відкрий Termius.",
    "input_required": "🔵 NEXOLAB — Claude очікує відповіді.",
    "turn_end": "🟢 NEXOLAB — Claude завершив поточну відповідь.",
    "rate_limit": "🟠 NEXOLAB — Досягнуто ліміту API.",
    "api_failure": "🔴 NEXOLAB — Помилка API Claude.",
    "blocker": "⛔ NEXOLAB — Роботу зупинено: потрібне рішення власника.",
    "ci_failure": "🔴 NEXOLAB — Перевірка CI не пройшла.",
    "test": "🟢 NEXOLAB — Система сповіщень працює.",
}
SEND_TIMEOUT = 8          # strictly below the outbox lease, so a slow send cannot outlive its claim
DRAIN_BUDGET = 20         # seconds one hook invocation may spend delivering
DRAIN_ITEMS = 10
CONFIG_LIMIT = 4096
DELIVERED_RETENTION = 600  # fresh UUIDs are never reused, so delivered rows only need to show recent activity
MIN_CLOCK = 1_700_000_000  # refuse to queue with an unset clock (Pi without RTC right after boot)


class ConfigError(Exception):
    """Fixed reason only; never carries file content."""


def load_config(path=CONFIG):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    except OSError:
        raise ConfigError("config_missing") from None
    with os.fdopen(fd, "rb") as handle:
        info = os.fstat(handle.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o077:
            raise ConfigError("config_insecure")
        raw = handle.read(CONFIG_LIMIT + 1)
    if len(raw) > CONFIG_LIMIT:
        raise ConfigError("config_invalid")
    try:
        data = json.loads(raw)
    except ValueError:
        raise ConfigError("config_invalid") from None
    token, chat = (data.get("token"), data.get("chat_id")) if isinstance(data, dict) else (None, None)
    if not isinstance(token, str) or ":" not in token or not token.replace(":", "").replace("_", "").replace("-", "").isalnum():
        raise ConfigError("config_invalid")
    if not (isinstance(chat, int) and not isinstance(chat, bool)) and not (isinstance(chat, str) and chat.lstrip("-").isdigit()):
        raise ConfigError("config_invalid")
    return {"token": token, "chat_id": chat}


def load_dcc_url(path=DCC_URL):
    """Only a private tailnet HTTPS URL is accepted; a public URL is never put into a message."""
    try:
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o022:
            return None
        value = path.read_text(encoding="utf-8")[:257].strip()
    except (OSError, UnicodeError):
        return None
    return value if len(value) <= 256 and TAILNET_URL.fullmatch(value) else None


def bot_call(config, method, body, opener):
    request = urllib.request.Request("https://api.telegram.org/bot" + config["token"] + "/" + method,
                                     data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    with opener(request, timeout=SEND_TIMEOUT) as response:
        return json.loads(response.read(65536)).get("ok") is True


def telegram_sender(config_path=CONFIG, opener=urllib.request.urlopen, url_path=DCC_URL):
    def send(kind):
        try:
            config = load_config(config_path)
            body = {"chat_id": config["chat_id"], "text": MESSAGES[kind]}
            url = load_dcc_url(url_path)
            if url:
                body["reply_markup"] = {"inline_keyboard": [[{"text": BUTTON_TEXT, "url": url}]]}
            return bot_call(config, "sendMessage", body, opener)
        except Exception:  # 429, network, timeout, config: retried by the outbox; details never printed
            return False
    return send


def set_menu(reset=False, config_path=CONFIG, opener=urllib.request.urlopen, url_path=DCC_URL):
    """Bot menu button for the owner's chat: opens the private Control Center as a Telegram Mini App
    (web_app). The page loads from the phone over Tailscale; Telegram servers never fetch it."""
    try:
        config = load_config(config_path)
        url = load_dcc_url(url_path)
        if reset:
            button = {"type": "default"}
        elif url:
            button = {"type": "web_app", "text": "DCC", "web_app": {"url": url}}
        else:
            return False
        return bot_call(config, "setChatMenuButton", {"chat_id": config["chat_id"], "menu_button": button}, opener)
    except Exception:
        return False


MENU_TYPES = {"default", "commands", "web_app"}


def valid_button(button):
    if not isinstance(button, dict) or button.get("type") not in MENU_TYPES:
        return False
    if button["type"] != "web_app":
        return set(button) == {"type"}
    app = button.get("web_app")
    return (set(button) == {"type", "text", "web_app"} and isinstance(button.get("text"), str)
            and isinstance(app, dict) and set(app) == {"url"} and isinstance(app["url"], str)
            and app["url"].startswith("https://"))


def get_menu(config_path=CONFIG, opener=urllib.request.urlopen):
    """Current menu button of the owner's chat (for an owner-package rollback, #2082); None on failure."""
    try:
        config = load_config(config_path)
        request = urllib.request.Request("https://api.telegram.org/bot" + config["token"] + "/getChatMenuButton",
                                         data=json.dumps({"chat_id": config["chat_id"]}).encode(),
                                         headers={"Content-Type": "application/json"})
        with opener(request, timeout=SEND_TIMEOUT) as response:
            reply = json.loads(response.read(65536))
        button = reply.get("result") if reply.get("ok") is True else None
        return button if valid_button(button) else None
    except Exception:
        return None


def restore_menu(button, config_path=CONFIG, opener=urllib.request.urlopen):
    """Set a previously saved menu button again (owner-package rollback)."""
    if not valid_button(button):
        return False
    try:
        config = load_config(config_path)
        return bot_call(config, "setChatMenuButton", {"chat_id": config["chat_id"], "menu_button": button}, opener)
    except Exception:
        return False


def bounded(send, kind, timeout=SEND_TIMEOUT):
    """Overall deadline for one send. A socket timeout bounds single operations only; a slow
    connection or a trickling response could otherwise outlive the drain budget and the lease.
    A send still running at the deadline counts as failed and is retried later (at-least-once);
    the daemon thread ends with the hook process."""
    result = []
    worker = threading.Thread(target=lambda: result.append(send(kind) is True), daemon=True)
    worker.start()
    worker.join(timeout)
    return not worker.is_alive() and result == [True]


def open_outbox(path=STATE_DB):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    os.close(fd)
    return sqlite3.connect(path, timeout=3)


def drain(outbox, send, clock=time.time, budget=DRAIN_BUDGET, items=DRAIN_ITEMS):
    started, results = clock(), []
    for _ in range(items):
        if clock() - started + SEND_TIMEOUT > budget:
            break
        claim = outbox.claim(int(clock()))
        if claim is None:
            break
        results.append(outbox.finish(claim, bounded(send, claim.kind), int(clock())))
    return results


def hook(name, db_path=STATE_DB, send=None, clock=time.time):
    """Returns a fixed status string; the caller always exits 0."""
    kind = HOOK_EVENTS.get(name)
    if kind is None:
        return "unknown_event"
    if clock() < MIN_CLOCK:
        return "clock_unset"
    try:
        with closing(open_outbox(db_path)) as connection:
            outbox = Outbox(connection)
            outbox.forget_delivered(int(clock()) - DELIVERED_RETENTION)
            queued = outbox.enqueue(str(uuid.uuid4()), kind, int(clock()))
            drain(outbox, send or telegram_sender(), clock)
            return queued
    except (OSError, sqlite3.Error, ValueError):
        return "outbox_unavailable"


def status(db_path=STATE_DB, now=None):
    now = int(time.time()) if now is None else now
    result = {"queued": 0, "leased": 0, "delivered": 0, "failed": 0, "capacity": CAPACITY, "full": False,
              "oldest_pending_age_seconds": None, "last_delivery_age_seconds": None}
    if not db_path.is_file():
        result["outbox"] = "absent"
        return result
    with closing(sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=1)) as connection:
        for state, count in connection.execute("SELECT state, count(*) FROM dcc_events GROUP BY state"):
            if state in result:
                result[state] = count
        oldest = connection.execute("SELECT min(created) FROM dcc_events WHERE state IN ('queued','leased')").fetchone()[0]
        last = connection.execute("SELECT max(available) FROM dcc_events WHERE state='delivered'").fetchone()[0]
    result["oldest_pending_age_seconds"] = None if oldest is None else max(0, now - oldest)
    result["last_delivery_age_seconds"] = None if last is None else max(0, now - last)
    result["full"] = sum(result[state] for state in ("queued", "leased", "delivered", "failed")) >= CAPACITY
    result["outbox"] = "present"
    return result


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()


class Tests(unittest.TestCase):
    TOKEN = "123456:SECRET_token-value"

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.db = self.root / "state" / "outbox.sqlite3"
        self.config = self.root / "telegram.json"
        self.config.write_text(json.dumps({"token": self.TOKEN, "chat_id": 42}))
        self.config.chmod(0o600)
        self.now = [1_800_000_000.0]

    def clock(self):
        return self.now[0]

    def test_lease_outlives_send(self):
        self.assertLess(SEND_TIMEOUT, LEASE)
        self.assertEqual(set(HOOK_EVENTS.values()) | {"blocker", "ci_failure", "test"}, set(MESSAGES))

    def test_hook_delivers_once_with_fixed_text(self):
        sent = []
        self.assertEqual(hook("completed", self.db, lambda kind: sent.append(kind) or True, self.clock), "queued")
        self.assertEqual(sent, ["turn_end"])
        state = status(self.db, int(self.now[0]))
        self.assertEqual((state["delivered"], state["queued"], state["last_delivery_age_seconds"]), (1, 0, 0))
        self.assertEqual(stat.S_IMODE(self.db.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(self.db.parent.stat().st_mode), 0o700)

    def test_failure_is_retried_by_a_later_hook(self):
        self.assertEqual(hook("approval", self.db, lambda kind: False, self.clock), "queued")
        self.assertEqual(status(self.db, int(self.now[0]))["queued"], 1)
        self.now[0] += 5
        sent = []
        hook("completed", self.db, lambda kind: sent.append(kind) or True, self.clock)
        self.assertEqual(sent, ["permission", "turn_end"])
        self.assertEqual(status(self.db, int(self.now[0]))["delivered"], 2)

    def test_drain_respects_the_time_budget(self):
        connection = sqlite3.connect(":memory:")
        self.addCleanup(connection.close)
        outbox = Outbox(connection)
        for _ in range(5):
            outbox.enqueue(str(uuid.uuid4()), "turn_end", int(self.now[0]))

        def slow(kind):
            self.now[0] += SEND_TIMEOUT
            return True
        self.assertEqual(len(drain(outbox, slow, self.clock)), 2)  # 0+8<=20, 8+8<=20, 16+8>20

    def test_a_stalled_send_is_cut_at_the_overall_deadline(self):
        release = threading.Event()
        self.addCleanup(release.set)

        def stalled(kind):
            release.wait(5)
            return True
        started = time.monotonic()
        self.assertFalse(bounded(stalled, "turn_end", timeout=0.2))
        self.assertLess(time.monotonic() - started, 1.0)
        self.assertTrue(bounded(lambda kind: True, "turn_end", timeout=1))
        self.assertFalse(bounded(lambda kind: 1, "turn_end", timeout=1))

    def test_unknown_event_and_unset_clock(self):
        self.assertEqual(hook("transcript", self.db, lambda kind: True, self.clock), "unknown_event")
        self.assertEqual(hook("completed", self.db, lambda kind: True, lambda: 1000.0), "clock_unset")
        self.assertFalse(self.db.exists())

    def test_sender_request_429_and_secret_isolation(self):
        captured = []

        def ok(request, timeout):
            captured.append((json.loads(request.data), timeout))
            return FakeResponse(b'{"ok": true}')
        self.assertTrue(telegram_sender(self.config, ok, self.root / "none")("blocker"))
        self.assertEqual(captured, [({"chat_id": 42, "text": MESSAGES["blocker"]}, SEND_TIMEOUT)])

        def limited(request, timeout):
            raise urllib.error.HTTPError(request.full_url, 429, "Too Many Requests", {}, None)
        stderr = io.StringIO()
        sys.stderr, saved = stderr, sys.stderr
        try:
            self.assertFalse(telegram_sender(self.config, limited, self.root / "none")("turn_end"))
            self.assertFalse(telegram_sender(self.config, lambda *a, **k: FakeResponse(b'{"ok": false}'), self.root / "none")("turn_end"))
        finally:
            sys.stderr = saved
        self.assertNotIn("SECRET", stderr.getvalue())

    def test_insecure_missing_or_invalid_config_is_refused(self):
        self.config.chmod(0o644)
        with self.assertRaises(ConfigError) as caught:
            load_config(self.config)
        self.assertEqual(str(caught.exception), "config_insecure")
        self.config.chmod(0o600)
        for content in ("{", json.dumps({"token": "x y", "chat_id": 1}), json.dumps({"token": "1:a", "chat_id": True}), "[]"):
            self.config.write_text(content)
            with self.assertRaises(ConfigError):
                load_config(self.config)
        link = self.root / "link.json"
        link.symlink_to(self.config)
        with self.assertRaises(ConfigError):
            load_config(link)
        with self.assertRaises(ConfigError) as caught:
            load_config(self.root / "absent.json")
        self.assertNotIn("SECRET", str(caught.exception))

    def test_successful_deliveries_never_fill_the_queue(self):
        for _ in range(CAPACITY + 5):
            self.now[0] += DELIVERED_RETENTION + 1
            self.assertEqual(hook("completed", self.db, lambda kind: True, self.clock), "queued")
        state = status(self.db, int(self.now[0]))
        self.assertEqual((state["delivered"], state["full"]), (1, False))

    def test_a_full_queue_is_reported(self):
        for _ in range(CAPACITY):
            self.assertEqual(hook("approval", self.db, lambda kind: False, self.clock), "queued")
        self.assertEqual(hook("approval", self.db, lambda kind: False, self.clock), "full")
        self.assertTrue(status(self.db, int(self.now[0]))["full"])

    def test_tailnet_button_and_menu(self):
        url_file = self.root / "dcc-url"
        captured = []

        def ok(request, timeout):
            captured.append((request.full_url.rsplit("/", 1)[1], json.loads(request.data)))
            return FakeResponse(b'{"ok": true}')
        self.assertTrue(telegram_sender(self.config, ok, url_file)("turn_end"))
        self.assertNotIn("reply_markup", captured[-1][1])
        self.assertFalse(set_menu(False, self.config, ok, url_file))
        for bad in ("https://example.com/", "http://edge.tail1.ts.net/", "https://edge.tail1.ts.net/x?y", "javascript:alert(1)"):
            url_file.write_text(bad)
            url_file.chmod(0o600)
            self.assertIsNone(load_dcc_url(url_file), bad)
        url_file.write_text("https://nexolab-edge-01.tail1.ts.net:9443/\n")
        self.assertEqual(load_dcc_url(url_file), "https://nexolab-edge-01.tail1.ts.net:9443/")
        self.assertTrue(telegram_sender(self.config, ok, url_file)("permission"))
        button = captured[-1][1]["reply_markup"]["inline_keyboard"][0][0]
        self.assertEqual(button, {"text": BUTTON_TEXT, "url": "https://nexolab-edge-01.tail1.ts.net:9443/"})
        self.assertTrue(set_menu(False, self.config, ok, url_file))
        self.assertEqual(captured[-1], ("setChatMenuButton", {"chat_id": 42, "menu_button": {
            "type": "web_app", "text": "DCC", "web_app": {"url": "https://nexolab-edge-01.tail1.ts.net:9443/"}}}))
        self.assertTrue(set_menu(True, self.config, ok, url_file))
        self.assertEqual(captured[-1][1]["menu_button"], {"type": "default"})
        url_file.chmod(0o666)
        self.assertIsNone(load_dcc_url(url_file))

    def test_menu_get_and_restore(self):
        captured = []

        def reply(result):
            def opener(request, timeout):
                captured.append((request.full_url.rsplit("/", 1)[1], json.loads(request.data)))
                return FakeResponse(json.dumps({"ok": True, "result": result}).encode())
            return opener
        custom = {"type": "web_app", "text": "Other", "web_app": {"url": "https://example.org/app"}}
        self.assertEqual(get_menu(self.config, reply(custom)), custom)
        self.assertEqual(captured[-1], ("getChatMenuButton", {"chat_id": 42}))
        self.assertEqual(get_menu(self.config, reply({"type": "default"})), {"type": "default"})
        self.assertIsNone(get_menu(self.config, reply({"type": "web_app", "text": "x", "web_app": {"url": "javascript:1"}})))
        self.assertIsNone(get_menu(self.config, lambda *a, **k: FakeResponse(b'{"ok": false}')))
        self.assertTrue(restore_menu(custom, self.config, reply(True)))
        self.assertEqual(captured[-1], ("setChatMenuButton", {"chat_id": 42, "menu_button": custom}))
        self.assertFalse(restore_menu({"type": "evil"}, self.config, reply(True)))

    def test_status_without_outbox(self):
        self.assertEqual(status(self.root / "none.sqlite3")["outbox"], "absent")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("hook").add_argument("event", choices=sorted(HOOK_EVENTS))
    sub.add_parser("drain")
    sub.add_parser("status")
    sub.add_parser("test")
    menu = sub.add_parser("menu")
    menu_mode = menu.add_mutually_exclusive_group()
    menu_mode.add_argument("--reset", action="store_true", help="restore the default menu button")
    menu_mode.add_argument("--get", action="store_true", help="print the current menu button as JSON")
    menu_mode.add_argument("--restore-json", help="set a menu button previously printed by --get")
    sub.add_parser("self-test")
    args = parser.parse_args()
    if args.command == "self-test":
        program = unittest.main(argv=[sys.argv[0]], exit=False, module=__name__)
        return 0 if program.result.wasSuccessful() else 1
    if args.command == "hook":
        if not sys.stdin.isatty():
            sys.stdin.buffer.read(1 << 20)  # hook JSON is not used; never stored or printed
        result = hook(args.event)
        if result not in {"queued", "duplicate"}:
            print("DCC_SUPERVISOR_" + result.upper(), file=sys.stderr)
        return 0
    if args.command == "drain":
        with closing(open_outbox()) as connection:
            print(json.dumps(drain(Outbox(connection), telegram_sender())))
        return 0
    if args.command == "status":
        print(json.dumps(status(), indent=2))
        return 0
    if args.command == "menu" and args.get:
        button = get_menu()
        if button is None:
            print("MENU_FAILED", file=sys.stderr)
            return 1
        print(json.dumps(button, sort_keys=True))
        return 0
    if args.command == "menu" and args.restore_json is not None:
        try:
            button = json.loads(args.restore_json)
        except ValueError:
            button = None
        if restore_menu(button):
            print("MENU_RESTORED")
            return 0
        print("MENU_FAILED", file=sys.stderr)
        return 1
    if args.command == "menu":
        if set_menu(args.reset):
            print("MENU_SET_PASS")
            return 0
        print("MENU_FAILED", file=sys.stderr)
        return 1
    if telegram_sender()("test"):
        print("NOTIFICATION_TEST_PASS")
        return 0
    print("NOTIFICATION_FAILED", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
