"""Bounded background snapshot cache and safe read-only GitHub panel."""
from datetime import datetime, timezone
from html import escape
import re
import threading

REPO = "eNgine9r/nexolab-platform"
INTERVAL = 120
MAX_AGE = 180
GATES = {"success": "PASS", "failure": "FAIL", "pending": "Перевірка", "unknown": "Невідомо"}


def project(snapshot, now, enabled=True):
    result = {"state": "unavailable" if enabled else "disabled", "age_seconds": None, "pull_requests": []}
    if not enabled or not isinstance(snapshot, dict) or snapshot.get("repository") != REPO or snapshot.get("state") != "observed":
        return result
    try:
        age = (now - datetime.fromisoformat(snapshot.get("observed_at", ""))).total_seconds()
    except (TypeError, ValueError, OverflowError):
        return result
    if age < 0:
        return result
    rows = snapshot.get("pull_requests")
    if not isinstance(rows, list) or len(rows) > 5:
        return result
    seen = set()
    clean = []
    for row in rows:
        if not isinstance(row, dict):
            return result
        num, head, draft, gate = (row.get(k) for k in ("number", "head", "draft", "gate"))
        if type(num) is not int or not 0 < num < 10**9 or num in seen or not isinstance(head, str) or not re.fullmatch(r"[0-9a-f]{40}", head) or type(draft) is not bool or not isinstance(gate, str) or gate not in GATES:
            return result
        seen.add(num)
        clean.append({"number": num, "head": head, "draft": draft, "gate": gate if age <= MAX_AGE else "unknown"})
    result.update(state="fresh" if age <= MAX_AGE else "stale", age_seconds=int(age), pull_requests=clean)
    return result


class GithubPoller:
    def __init__(self, fetch=None):
        self.fetch = fetch
        self.snapshot = None
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.worker = None

    def start(self):
        if self.fetch is not None and self.worker is None:
            self.worker = threading.Thread(target=self._run, daemon=True)
            self.worker.start()

    def _run(self):
        while not self.stop.is_set():
            try:
                snapshot = self.fetch()
            except Exception:
                snapshot = None
            with self.lock:
                self.snapshot = snapshot
            if self.stop.wait(INTERVAL):
                return

    def view(self, now=None):
        with self.lock:
            snapshot = self.snapshot
        return project(snapshot, now or datetime.now(timezone.utc), self.fetch is not None)

    def close(self):
        self.stop.set()
        if self.worker is not None:
            self.worker.join(timeout=1)


def panel(view):
    labels = {"disabled": "Вимкнено", "unavailable": "Недоступно", "fresh": "Актуальний знімок", "stale": "Застарілий знімок"}
    state = view["state"]
    body = '<section class="panel"><h2>GitHub · Pull Requests</h2><p>' + labels[state]
    if view["age_seconds"] is not None:
        body += f' · {view["age_seconds"]} с тому'
    body += '</p>'
    for row in view["pull_requests"]:
        num = row["number"]
        label = GATES[row["gate"]] if state == "fresh" else "Застаріло — не перевірено"
        body += f'<div class="line"><span><a href="https://github.com/{REPO}/pull/{num}">PR #{num}</a> · {escape(row["head"][:8])}</span><span>{label}' + (' · Чернетка' if row["draft"] else '') + '</span></div>'
    if state == "fresh" and not view["pull_requests"]:
        body += '<p>Відкритих PR у знімку немає.</p>'
    return body + '<p>До 5 PR. Це не підтвердження готовності до оновлення.</p></section>'
