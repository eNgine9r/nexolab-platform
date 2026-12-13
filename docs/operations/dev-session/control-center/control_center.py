#!/usr/bin/env python3
"""NEXOLAB development-only, read-only loopback dashboard."""
import argparse
from collections import deque
from datetime import datetime, timezone
from html import escape
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import shutil
import sqlite3
import stat
import time
import unittest
import tempfile
import sys

# Isolated mode omits the script directory; import only from this trusted checkout.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from github_panel import GithubPoller, panel as github_panel, project as github_project
from dev_supervisor import STATE_DB as SUPERVISOR_DB, status as supervisor_status

LIMIT = 4 * 1024 * 1024
REFRESH = 15
GIB = 1024**3
LIFECYCLES = {"ready", "in_progress", "review", "blocked", "needs_validation", "hardware_validation", "queued", "completed"}
TASK_LIMIT = 30
TASK_PRIORITY = {"in_progress": 0, "review": 1, "ready": 2, "needs_validation": 3, "hardware_validation": 4,
                 "blocked": 5, "queued": 6}
LABELS = {"ready": "Готова до роботи", "in_progress": "У роботі", "review": "Перевірка", "blocked": "Заблоковано", "needs_validation": "Потребує перевірки", "hardware_validation": "Перевірка обладнання", "queued": "У черзі", "completed": "Завершено"}


def bounded_json(path):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as f:
            if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
                return {}
            raw = f.read(LIMIT + 1)
        value = json.loads(raw) if len(raw) <= LIMIT else None
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError, RecursionError):
        return {}


TEXT_LIMIT = 300
BLOCKER_LIMIT = 8
BLOCKERS_READ_LIMIT = 256 * 1024
CLOSED_BLOCKER = ("(resolved", "(done", "(not a fault", "(closed", "fixed)", "(superseded")
BLOCKER_DAYS = 7  # older entries are often closed without a marker; show only recent dated ones


def short(value, limit=TEXT_LIMIT):
    """Bounded single-line text from the repository's public project state (#2079)."""
    if not isinstance(value, str):
        return None
    text = " ".join(value.split())
    return (text[:limit - 1] + "…") if len(text) > limit else (text or None)


def open_blockers(path, now=None):
    """Recent open entries of .project/BLOCKERS.md: level-2 headings dated within BLOCKER_DAYS and
    not marked resolved/done/not a fault."""
    now = now or datetime.now(timezone.utc)
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as f:
            if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
                return {"items": [], "total": 0}
            text = f.read(BLOCKERS_READ_LIMIT).decode("utf-8", "replace")
    except OSError:
        return {"items": [], "total": 0}
    headings = [line[3:].strip() for line in text.splitlines() if line.startswith("## ")]
    def recent(heading):
        try:
            day = datetime.strptime(heading[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
        except ValueError:
            return False
        return 0 <= (now - day).days <= BLOCKER_DAYS
    current = [h for h in headings if recent(h) and not any(mark in h.lower() for mark in CLOSED_BLOCKER)]
    return {"items": [short(h, 200) for h in current[:BLOCKER_LIMIT]], "total": len(current)}


def issue(value):
    return value if type(value) is int and 0 < value < 10**9 else None


def checkpoint_state(checkpoint, sprint, now):
    stamp = None
    age = None
    try:
        candidate = datetime.fromisoformat(checkpoint.get("timestamp", "").replace("Z", "+00:00"))
        if candidate.tzinfo is not None and candidate <= now:
            stamp = candidate.astimezone(timezone.utc).isoformat(timespec="seconds")
            age = int((now - candidate).total_seconds())
    except (ValueError, TypeError, AttributeError, OverflowError):
        pass
    work = checkpoint.get("active_work")
    active = issue(work.get("issue")) if isinstance(work, dict) else None
    candidates = []
    entries = sprint.get("work_packages", [])
    if isinstance(entries, list):
        for position, entry in enumerate(entries):
            if not isinstance(entry, dict):
                continue
            num, lifecycle = issue(entry.get("issue")), entry.get("lifecycle")
            if num and isinstance(lifecycle, str) and lifecycle in LIFECYCLES and lifecycle != "completed":
                candidates.append((num, lifecycle, position))
    # #2048 review: the checkpoint's work package and work in progress come first, then the rest in sprint order,
    # so the 30-row limit never hides what is being worked on; the total tells how many were left out
    def rank(item):
        num, lifecycle, position = item
        return (0 if num == active else 1, TASK_PRIORITY.get(lifecycle, len(TASK_PRIORITY)), position)
    ordered = sorted(candidates, key=rank)
    tasks = [{"issue": num, "lifecycle": lifecycle} for num, lifecycle, _ in ordered[:TASK_LIMIT]]
    return {"issue": active, "timestamp": stamp, "age_seconds": age,
            "event": short(checkpoint.get("event")), "next_action": short(checkpoint.get("next_action")),
            "freshness": "historical" if age is not None else "unknown", "tasks": tasks,
            "tasks_total": len(candidates)}


def cpu_percent(previous, current):
    if previous is None or current is None:
        return None
    total = current[0] - previous[0]
    idle = current[1] - previous[1]
    return round(100 * (total - idle) / total, 1) if total > 0 and 0 <= idle <= total else None


def cpu_ticks():
    try:
        fields = Path("/proc/stat").read_text().splitlines()[0].split()
        values = list(map(int, fields[1:9]))
        return sum(values), values[3] + values[4]
    except (OSError, ValueError, IndexError):
        return None


def memory_percent():
    try:
        fields = {line.split(":", 1)[0]: line.split()[1] for line in Path("/proc/meminfo").read_text().splitlines() if len(line.split()) >= 2}
        total, available = int(fields["MemTotal"]), int(fields["MemAvailable"])
        return round(100 * (total - available) / total, 1) if total > 0 and 0 <= available <= total else None
    except (OSError, KeyError, ValueError):
        return None


def temperature():
    try:
        root = Path("/sys/class/thermal/thermal_zone0")
        if root.joinpath("type").read_text().strip() not in {"cpu-thermal", "cpu_thermal", "soc_thermal"}:
            return None
        value = int(root.joinpath("temp").read_text()) / 1000
        return round(value, 1) if -40 <= value <= 150 else None
    except (OSError, ValueError):
        return None


def claude_detected():
    # Do not inspect command arguments, environment, or another identity's data.
    try:
        with os.scandir("/proc") as entries:
            count = 0
            for entry in entries:
                if not entry.name.isdecimal():
                    continue
                count += 1
                if count > 4096:
                    break
                try:
                    if entry.stat().st_uid == os.geteuid() and Path(entry.path, "comm").read_text().strip() == "claude":
                        return "detected"
                except OSError:
                    continue
    except OSError:
        pass
    return "unknown"


def notification_state(path):
    """Dev Supervisor outbox counts only (#2067); never the Telegram configuration."""
    try:
        return supervisor_status(path)
    except (OSError, sqlite3.Error):
        return {"outbox": "unreadable"}


def notification_text(state):
    if not state or state.get("outbox") == "absent":
        return '<span class="muted">Черга Dev Supervisor не активована</span>'
    if state.get("outbox") != "present":
        return '<span class="warn">Стан черги недоступний</span>'
    if state.get("full"):
        return '<span class="warn">Черга заповнена: нові сповіщення відкидаються</span>'
    pending = state["queued"] + state["leased"]
    text = f'Доставлено {state["delivered"]} · у черзі {pending} · помилок {state["failed"]}'
    if state["last_delivery_age_seconds"] is not None:
        text += f' · остання {round(state["last_delivery_age_seconds"] / 60)} хв тому'
    late = (state["oldest_pending_age_seconds"] or 0) > 300
    return f'<span class="{"warn" if state["failed"] or late else "good"}">{escape(text)}</span>'


class Collector:
    def __init__(self, repo, github=None, outbox=None):
        self.repo = repo
        self.github = github
        self.outbox = SUPERVISOR_DB if outbox is None else outbox
        self.serve = False
        self.previous = cpu_ticks()
        self.cached = None
        self.last = 0
        self.events = deque(maxlen=30)
        self.signature = None

    def _view(self):
        if self.github is None:
            return self.cached
        return dict(self.cached, github=self.github.view())

    def collect(self):
        monotonic = time.monotonic()
        if self.cached is not None and monotonic - self.last < REFRESH:
            return self._view()
        now = datetime.now(timezone.utc)
        ticks = cpu_ticks()
        cpu = cpu_percent(self.previous, ticks)
        self.previous = ticks
        try:
            disk = shutil.disk_usage("/")
            disk_percent = round(100 * disk.used / disk.total, 1) if disk.total else None
            free = round(disk.free / GIB, 2)
            reserve = disk.free >= 20 * GIB
        except OSError:
            disk_percent, free, reserve = None, None, None
        project = checkpoint_state(bounded_json(self.repo / ".project/LAST_CHECKPOINT.json"), bounded_json(self.repo / ".project/ACTIVE_SPRINT.json"), now)
        project["blockers"] = open_blockers(self.repo / ".project/BLOCKERS.md", now)
        agent = claude_detected()
        try:
            socket = (Path.home() / "nexolab.sock").is_socket()
        except OSError:
            socket = False
        stamp = now.isoformat(timespec="seconds")
        signature = (agent, socket, reserve, project["issue"], project["timestamp"])
        if signature != self.signature:
            self.events.appendleft({"at": stamp, "kind": "first" if self.signature is None else "changed", "issue": project["issue"]})
            self.signature = signature
        self.cached = {"observed_at": stamp, "cpu": cpu, "ram": memory_percent(), "disk": disk_percent,
                       "free_gib": free, "reserve_ok": reserve, "temp": temperature(), "claude": agent,
                       "tmux_socket": socket, "project": project, "events": list(self.events),
                       "ci": "unknown", "telegram": "unknown", "tailscale": "unknown", "hooks": "unknown", "serve": self.serve,
                       "notifications": notification_state(self.outbox)}
        self.last = monotonic
        return self._view()


CSS = """*{box-sizing:border-box}body{margin:0;background:#0b1425;color:#e7eefb;font:16px system-ui,sans-serif}main{max-width:800px;margin:auto;padding:20px 16px}header{display:flex;align-items:center;justify-content:space-between;gap:12px}h1{font-size:23px;margin:0}h2{font-size:18px;margin:0 0 12px}small,p{color:#b5c5dc}nav{display:flex;gap:8px;margin:20px 0}nav a{flex:1;text-align:center;padding:12px 6px;border:1px solid #334a68;border-radius:10px}a{color:#8dd7ff;text-decoration:none}a[aria-current=page]{background:#1a3b62;color:white}.panel{background:#14243d;border:1px solid #2a4262;border-radius:14px;padding:16px;margin:12px 0}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.grid .panel{margin:0}.metric{font-size:27px;font-weight:700;display:block;margin:6px 0}.line{display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid #2a4262}.line:last-child{border:0}.line span:last-child{text-align:right}.good{color:#7ce0b0}.warn{color:#ffd18b}.muted{color:#b5c5dc}footer{margin:20px 0;color:#b5c5dc;font-size:13px;overflow-wrap:anywhere}@media(max-width:350px){.grid{grid-template-columns:1fr}main{padding:12px}}"""


def display(value, unit=""):
    return "Невідомо" if value is None else f"{value}{unit}"


def link(number):
    return f'<a href="https://github.com/eNgine9r/nexolab-platform/issues/{number}">#{number}</a>' if issue(number) else "Невідомо"


def render(route, data):
    e = lambda value: escape(str(value))
    def row(label, value):
        return f'<div class="line"><span>{e(label)}</span><span>{value}</span></div>'
    nav = "".join(f'<a href="{path}"' + (' aria-current="page"' if route == path else '') + f'>{name}</a>' for path, name in (("/", "Огляд"), ("/tasks", "Задачі"), ("/events", "Події")))
    p = data["project"]
    if route == "/":
        tiles = "".join(f'<section class="panel"><small>{label}</small><strong class="metric">{e(display(data[key], unit))}</strong></section>' for label, key, unit in (("CPU", "cpu", "%"), ("RAM", "ram", "%"), ("SSD /", "disk", "%"), ("Температура CPU", "temp", " °C")))
        reserve = "Резерв ≥ 20 GiB" if data["reserve_ok"] is True else "Нижче резерву" if data["reserve_ok"] is False else "Невідомо"
        body = '<section class="panel"><h2>Claude Code</h2>' + row("Процес", "Виявлено" if data["claude"] == "detected" else "Не підтверджено") + row("Останній checkpoint", link(p["issue"])) + '<p>Наявність процесу не підтверджує виконання завдання.</p></section><div class="grid">' + tiles + '</div><section class="panel"><h2>Ресурси та компоненти</h2>' + row("Вільно на /", e(display(data["free_gib"], " GiB"))) + row("Диск", e(reserve)) + row("tmux", "Сокет наявний" if data["tmux_socket"] else "Не підтверджено") + row("Приватний HTTPS", "Лише власник" if data.get("serve") else "Вимкнено") + row("Сповіщення Telegram", notification_text(data.get("notifications"))) + '</section>'
    elif route == "/tasks":
        blockers = p.get("blockers") or {"items": [], "total": 0}
        head = ('<section class="panel"><h2>Прогрес розробки</h2>' + row("Checkpoint", link(p["issue"]))
                + row("Вік запису, хв", e(display(round(p["age_seconds"] / 60) if p["age_seconds"] is not None else None)))
                + (f'<p>{e(p["event"])}</p>' if p.get("event") else "")
                + (f'<p><strong>Далі:</strong> {e(p["next_action"])}</p>' if p.get("next_action") else "")
                + '<p>Запис репозиторію, не поточний GitHub CI.</p></section>'
                + f'<section class="panel"><h2>Відкриті блокери за {BLOCKER_DAYS} днів: {e(str(blockers["total"]))}</h2>'
                + ("".join(f'<p class="warn">{e(item)}</p>' for item in blockers["items"]) or '<p class="good">Відкритих блокерів немає</p>')
                + '</section>')
        body = head + '<section class="panel"><h2>Незавершені задачі: показано ' + e(str(len(p["tasks"]))) + ' з ' + e(str(p.get("tasks_total", len(p["tasks"])))) + '</h2>' + ("".join(row(f'Issue #{task["issue"]}', e(LABELS[task["lifecycle"]])) for task in p["tasks"]) or "Немає доступних записів") + '</section>'
    else:
        body = '<section class="panel"><h2>Локальні спостереження</h2><p>До 30 змін з моменту запуску. Не журнал дій Claude.</p>' + "".join(row(event["at"], "Перший знімок" if event["kind"] == "first" else "Зміна стану") for event in data["events"]) + '</section>'
    if route in ("/", "/tasks"):
        view = data.get("github") or github_project(None, datetime.now(timezone.utc), enabled=False)
        body += github_panel(view)
    return f'<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="{REFRESH}"><title>NEXOLAB Development Control Center</title><style>{CSS}</style><main><header><div><h1>NEXOLAB</h1><small>Development Control Center</small></div><small>Локальний огляд</small></header><nav>{nav}</nav>{body}<footer>Знімок UTC: {e(data["observed_at"])} · LOCAL_LAN · Лише читання</footer></main></html>'


PROXY_HEADERS = ("X-Forwarded-For", "X-Forwarded-Host", "X-Forwarded-Proto", "Forwarded", "Tailscale-User-Login",
                 "Tailscale-User-Name", "Tailscale-User-Profile-Pic")
OWNER_LOGIN_LIMIT = 256


def load_owner_login(path):
    """Owner's Tailscale login from a private local file (never in Git); None disables remote access."""
    if path is None:
        return None
    try:
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o077:
            return None
        value = path.read_text(encoding="utf-8")[:OWNER_LOGIN_LIMIT + 1].strip()
    except (OSError, UnicodeError):
        return None
    if not value or len(value) > OWNER_LOGIN_LIMIT or any(c.isspace() or ord(c) < 32 for c in value):
        return None
    return value


def allowed(headers, port, serve_host, owner_login):
    """DCC-04B (#2072). Loopback clients keep the fixed Host guard. Anything that arrives through a
    proxy (forwarding/identity headers or the Serve host) needs the configured Serve host and the
    owner's Tailscale login, which Tailscale Serve sets from the connecting node's identity. A tagged
    or shared device has no login and is denied. Loopback clients on this host could forge headers,
    but they can already read this read-only page through the loopback Host."""
    host = headers.get("Host")
    proxied = host == serve_host or any(headers.get(name) is not None for name in PROXY_HEADERS)
    if not proxied:
        return host in {f"127.0.0.1:{port}", f"localhost:{port}"}
    if not serve_host or not owner_login:
        return False
    if host != serve_host and headers.get("X-Forwarded-Host") != serve_host:
        return False
    return headers.get("Tailscale-User-Login") == owner_login


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_GET(self):
        port = self.server.server_port
        if not allowed(self.headers, port, getattr(self.server, "serve_host", None), getattr(self.server, "owner_login", None)):
            self.send_error(403)
            return
        if self.path not in {"/", "/tasks", "/events", "/api/status"}:
            self.send_error(404)
            return
        data = self.server.collector.collect()
        kind = "application/json" if self.path == "/api/status" else "text/html; charset=utf-8"
        payload = (json.dumps(data, ensure_ascii=False) if self.path == "/api/status" else render(self.path, data)).encode()
        self.send_response(200)
        for key, value in {"Content-Type": kind, "Content-Length": str(len(payload)), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}.items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(payload)

    def do_POST(self):
        self.send_error(405)


class Server(HTTPServer):
    def get_request(self):
        sock, address = super().get_request()
        sock.settimeout(3)
        return sock, address


class Tests(unittest.TestCase):
    def test_cpu(self):
        self.assertEqual(cpu_percent((100, 50), (200, 75)), 75.0)
        self.assertIsNone(cpu_percent((100, 50), (90, 45)))
        self.assertIsNone(cpu_percent(None, (100, 50)))

    def test_checkpoint(self):
        now = datetime(2026, 12, 3, 10, tzinfo=timezone.utc)
        cp = {"timestamp": "2026-12-03T09:00:00Z", "active_work": {"issue": 2047}, "event": "PRIVATE"}
        state = checkpoint_state(cp, {"work_packages": [{"issue": 2047, "lifecycle": "ready", "title": "PRIVATE"}]}, now)
        self.assertEqual(state["age_seconds"], 3600)
        self.assertEqual(state["freshness"], "historical")
        # Sprint titles stay out; the checkpoint event/next action are public repository state (#2079).
        self.assertNotIn("PRIVATE", json.dumps(state["tasks"]))
        self.assertEqual(state["event"], "PRIVATE")
        self.assertEqual(short("a  b\n c"), "a b c")
        self.assertEqual(len(short("x" * 500)), TEXT_LIMIT)
        self.assertIsNone(checkpoint_state({"timestamp": "2030-01-01T00:00:00Z"}, {}, now)["age_seconds"])

    def test_open_blockers(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "BLOCKERS.md"
            self.assertEqual(open_blockers(path), {"items": [], "total": 0})
            path.write_text("## 2026-12-03 — Owner package <b>\n- x\n## 2026-12-02 — (resolved) old\n## 2026-12-01 — (done) y\n"
                            "## 2026-11-30 — (not a fault) z\n## 2026-11-28 — Exception expires\n## 2026-11-01 — stale\n## Undated\n")
            now = datetime(2026, 12, 3, 12, tzinfo=timezone.utc)
            self.assertEqual(open_blockers(path, now), {"items": ["2026-12-03 — Owner package <b>", "2026-11-28 — Exception expires"], "total": 2})
            data = Collector(Path(directory), outbox=Path(directory) / "none.sqlite3").collect()
            data["project"]["blockers"] = open_blockers(path, now)
            page = render("/tasks", data)
            self.assertIn("Відкриті блокери за 7 днів: 2", page)
            self.assertIn("Owner package &lt;b&gt;", page)
            self.assertNotIn("<b>", page)

    def test_bounded_json(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory, "state.json")
            self.assertEqual(bounded_json(path), {})
            path.write_text("broken")
            self.assertEqual(bounded_json(path), {})
            path.write_text(" " * (LIMIT + 1))
            self.assertEqual(bounded_json(path), {})
            path.write_text('{"ok": true}')
            self.assertEqual(bounded_json(path), {"ok": True})
            alias = Path(directory, "alias")
            alias.symlink_to(path)
            self.assertEqual(bounded_json(alias), {})

    def test_render_and_cache(self):
        with tempfile.TemporaryDirectory() as directory:
            collector = Collector(Path(directory), outbox=Path(directory) / "absent.sqlite3")
            data = collector.collect()
            self.assertIn("не активована", render("/", data))
            self.assertIs(data, collector.collect())
            self.assertEqual(data["ci"], "unknown")
            self.assertEqual(data["telegram"], "unknown")
            for route in ("/", "/tasks", "/events"):
                page = render(route, data)
                self.assertIn("Development Control Center", page)
                self.assertNotIn("<script", page)
                self.assertNotIn("DEMO", page)

    def test_remote_access_only_for_the_owner_through_serve(self):
        host, owner = "edge.example.ts.net:9443", "owner@example.com"
        local = {"Host": "127.0.0.1:8765"}
        self.assertTrue(allowed(local, 8765, host, owner))
        self.assertTrue(allowed({"Host": "localhost:8765"}, 8765, None, None))
        self.assertFalse(allowed({"Host": "evil:8765"}, 8765, host, owner))
        served = {"Host": host, "X-Forwarded-For": "100.64.0.2", "Tailscale-User-Login": owner}
        self.assertTrue(allowed(served, 8765, host, owner))
        # Serve may rewrite Host to the backend; X-Forwarded-Host then carries the Serve host.
        self.assertTrue(allowed({"Host": "127.0.0.1:8765", "X-Forwarded-Host": host, "Tailscale-User-Login": owner}, 8765, host, owner))
        for headers in ({"Host": host, "Tailscale-User-Login": "other@example.com"},
                        {"Host": host, "X-Forwarded-For": "100.64.0.3"},
                        {"Host": "127.0.0.1:8765", "X-Forwarded-For": "100.64.0.3"},
                        {"Host": "127.0.0.1:8765", "Tailscale-User-Login": owner},
                        {"Host": "other.ts.net:9443", "Tailscale-User-Login": owner}):
            self.assertFalse(allowed(headers, 8765, host, owner), headers)
        self.assertFalse(allowed(served, 8765, None, owner))
        self.assertFalse(allowed(served, 8765, host, None))

    def test_owner_login_file(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "login"
            self.assertIsNone(load_owner_login(path))
            path.write_text("owner@example.com\n")
            path.chmod(0o644)
            self.assertIsNone(load_owner_login(path))
            path.chmod(0o600)
            self.assertEqual(load_owner_login(path), "owner@example.com")
            path.write_text("two words")
            self.assertIsNone(load_owner_login(path))
            self.assertIsNone(load_owner_login(None))

    def test_notification_counts_from_the_outbox(self):
        from dev_supervisor import hook
        with tempfile.TemporaryDirectory() as directory:
            outbox = Path(directory) / "state" / "outbox.sqlite3"
            now = time.time()
            hook("completed", outbox, lambda kind: True, lambda: now)
            hook("approval", outbox, lambda kind: False, lambda: now)
            data = Collector(Path(directory), outbox=outbox).collect()
            self.assertEqual((data["notifications"]["delivered"], data["notifications"]["queued"]), (1, 1))
            page = render("/", data)
            self.assertIn("Доставлено 1 · у черзі 1 · помилок 0 · остання 0 хв тому", page)
            self.assertNotIn("token", json.dumps(data))
            self.assertIn("Черга заповнена", render("/", dict(data, notifications=dict(data["notifications"], full=True))))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path.cwd())
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--github", action="store_true", help="Enable existing authorized gh polling")
    parser.add_argument("--serve-host", help="Tailscale Serve host:port that may proxy to this listener (DCC-04B)")
    parser.add_argument("--owner-login-file", type=Path, help="Private file with the owner's Tailscale login")
    args = parser.parse_args()
    if args.self_test:
        result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(Tests))
        return 0 if result.wasSuccessful() else 1
    if not 1024 <= args.port <= 65535:
        parser.error("use an unprivileged port")
    fetch = None
    if args.github:
        from github_status import collect as fetch
    poller = GithubPoller(fetch)
    with Server(("127.0.0.1", args.port), Handler) as server:
        server.collector = Collector(args.repo.resolve(), poller)
        server.serve_host = args.serve_host
        server.owner_login = load_owner_login(args.owner_login_file)
        server.collector.serve = bool(server.serve_host and server.owner_login)
        poller.start()
        try:
            server.serve_forever()
        finally:
            poller.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
