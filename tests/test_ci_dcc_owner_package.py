"""End-to-end test of the DCC owner package (#2082) with stubbed system commands on a temporary root.

Covers the five review findings: fail-closed Serve reads, rollback of the own route only, a failed Telegram menu
button stops the package, backups of owner files, and snapshots + change under one lock.
"""
import importlib.util
import json
import os
from pathlib import Path
import stat
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
PKG_DIR = ROOT / "docs/operations/dev-session/control-center/owner-package"
spec = importlib.util.spec_from_file_location("dcc_pkg_build", PKG_DIR / "build.py")
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)

FAKES = {
    "sudo": """#!/usr/bin/env bash
while [ $# -gt 0 ]; do case "$1" in -v) exit 0 ;; -u) shift 2 ;; -H) shift ;; *) break ;; esac; done
exec "$@"
""",
    "id": """#!/usr/bin/env bash
[ "${1:-}" = -un ] && { echo nexolab; exit 0; }
exec /usr/bin/id "$@"
""",
    "flock": """#!/usr/bin/env bash
while [ $# -gt 0 ]; do case "$1" in -n) shift ;; -E) code=$2; shift 2 ;; *) break ;; esac; done
lock=$1; shift
if [[ "$lock" =~ ^[0-9]+$ ]]; then   # package lock on a file descriptor
  [ -e "$FAKE_DIR/pkg-lock-busy" ] && exit 1
  exit 0
fi
[ -e "$FAKE_DIR/lock-busy" ] && exit "${code:-1}"
export FAKE_IN_LOCK=1
exec "$@"
""",
    "systemctl": """#!/usr/bin/env bash
echo "$*" >>"$FAKE_DIR/systemctl.log"
[ "$1" = disable ] && [ -e "$FAKE_DIR/disable-fail" ] && exit 1
[ "$1" = try-restart ] && [ -e "$FAKE_DIR/restart-fail" ] && exit 1
case "$1" in
  show) echo 0 ;;
  is-active) [ "${2:-}" = --quiet ] || echo active ;;
  is-enabled) [ -e "$FAKE_DIR/units-enabled" ] && echo enabled ;;
esac
exit 0
""",
    "ss": """#!/usr/bin/env bash
[ -f "$FAKE_DIR/ss-pid" ] && echo "LISTEN 0 5 127.0.0.1:8765 0.0.0.0:* users:((\\"python3\\",pid=$(cat "$FAKE_DIR/ss-pid"),fd=3))"
exit 0
""",
    "ps": """#!/usr/bin/env bash
case "$*" in *user=*) echo nexolab-dev ;; *) echo "python3 -I -B control_center.py --port 8765" ;; esac
""",
    "curl": """#!/usr/bin/env bash
case "$*" in *http_code*) printf 200 ;; *) echo '{"source_commit":"c3420ffc00","build_id":"b","status":"ready","queue_size":0,"last_persisted_at":"t"}' ;; esac
""",
    "kill": """#!/usr/bin/env bash
echo "$*" >>"$FAKE_DIR/kill.log"
""",
    "cp": """#!/usr/bin/env bash
for last; do :; done
[ -e "$FAKE_DIR/cp-fail" ] && [[ "$last" == *serve-9443.json* ]] && exit 1
exec /bin/cp "$@"
""",
    "install": """#!/usr/bin/env bash
n=$(( $(cat "$FAKE_DIR/install.count" 2>/dev/null || echo 0) + 1 )); echo "$n" >"$FAKE_DIR/install.count"
[ -e "$FAKE_DIR/install-fail-2" ] && [ "$n" = 2 ] && exit 1
while [ $# -gt 2 ]; do shift; done
cp "$1" "$2"
""",
    "date": """#!/usr/bin/env bash
if [ -f "$FAKE_DIR/fixed-date" ] && [ "$*" = "-u +%Y%m%dT%H%M%SZ" ]; then cat "$FAKE_DIR/fixed-date"; exit 0; fi
exec /bin/date "$@"
""",
    "df": """#!/usr/bin/env bash
printf ' Avail\\n  100G\\n'
""",
    "tailscale": """#!/usr/bin/env python3
import json, os, sys
d = os.environ["FAKE_DIR"]
args = sys.argv[1:]
with open(os.path.join(d, "ts.log"), "a") as log:
    log.write(json.dumps({"args": args, "locked": os.environ.get("FAKE_IN_LOCK") == "1"}) + "\\n")
if args[:1] == ["status"]:
    login_file = os.path.join(d, "ts-login")
    login = open(login_file).read().strip() if os.path.exists(login_file) else "owner@example.com"
    print(json.dumps({"Self": {"UserID": 1}, "User": {"1": {"LoginName": login}}}))
    sys.exit(0)
state = os.path.join(d, "ts.json")
if args[:3] == ["serve", "status", "--json"]:
    if os.path.exists(os.path.join(d, "ts-fail")):
        sys.exit(1)
    if (os.path.exists(os.path.join(d, "ts-fail-after-add")) and os.environ.get("FAKE_IN_LOCK") == "1"
            and "9443" in json.load(open(state)).get("TCP", {})):
        sys.exit(1)
    if os.path.exists(os.path.join(d, "race-foreign")) and os.environ.get("FAKE_IN_LOCK") == "1":
        snap = json.load(open(state))
        if "9443" not in snap.get("TCP", {}):   # someone else adds 9443 between preflight and the lock
            snap["TCP"]["9443"] = {"HTTPS": True}
            snap["Web"]["edge.ts.net:9443"] = {"Handlers": {"/": {"Proxy": "http://127.0.0.1:9999"}}}
            json.dump(snap, open(state, "w"))
    print("not json" if os.path.exists(os.path.join(d, "ts-garbage")) else open(state).read())
    sys.exit(0)
snap = json.load(open(state))
port = next(a.split("=", 1)[1] for a in args if a.startswith("--https="))
if "--bg" in args:
    snap.setdefault("TCP", {})[port] = {"HTTPS": True}
    snap.setdefault("Web", {})["edge.ts.net:" + port] = {"Handlers": {"/": {"Proxy": args[-1]}}}
    if os.path.exists(os.path.join(d, "ts-extra")):
        snap["TCP"]["8445"] = {"HTTPS": False}
elif args[-1] == "off":
    if os.path.exists(os.path.join(d, "ts-off-fail")):
        sys.exit(1)
    snap.get("TCP", {}).pop(port, None)
    snap["Web"] = {k: v for k, v in snap.get("Web", {}).items() if not k.endswith(":" + port)}
json.dump(snap, open(state, "w"))
""",
}
SUPERVISOR = """#!/usr/bin/env python3
import json, os, sys
d = os.environ["FAKE_DIR"]
open(os.path.join(d, "menu.log"), "a").write(" ".join(sys.argv[1:]) + "\\n")
state = os.path.join(d, "menu-state.json")
args = sys.argv[1:]
if args == ["menu", "--get"]:
    print(open(state).read() if os.path.exists(state) else json.dumps({"type": "default"}))
    sys.exit(0)
if args[:2] == ["menu", "--restore-json"]:
    open(state, "w").write(args[2])
    sys.exit(0)
if args == ["menu"]:
    if os.path.exists(os.path.join(d, "menu-fail")):
        sys.exit(1)
    open(state, "w").write(json.dumps({"type": "web_app", "text": "DCC", "web_app": {"url": "https://x.ts.net:9443/"}}))
sys.exit(0)
"""
INITIAL_SERVE = {"TCP": {"443": {"HTTPS": True}, "8443": {"HTTPS": True}},
                 "Web": {"edge.ts.net:443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:3105"}}},
                         "edge.ts.net:8443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:80"}}}},
                 "AllowFunnel": {"edge.ts.net:443": True}}


class OwnerPackageTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        self.fake, self.root, self.home = base / "fake", base / "root", base / "owner"
        for path in (self.fake / "bin", self.home, self.root / "etc/systemd/system", self.root / "run/nexolab-operator",
                     self.root / "var/lib/nexolab-https-frontend-release",
                     self.root / "home/nexolab-dev/.local/lib/nexolab-dev-dcc/current"):
            path.mkdir(parents=True)
        (self.root / "var/lib/nexolab-https-frontend-release/lock").write_text("")
        current = self.root / "home/nexolab-dev/.local/lib/nexolab-dev-dcc/current"
        (current / "control_center.py").write_text("")
        (current / "dev_supervisor.py").write_text(SUPERVISOR)
        for name, body in FAKES.items():
            path = self.fake / "bin" / name
            path.write_text(body)
            path.chmod(0o755)
        self.set_serve(INITIAL_SERVE)
        files = {name: (ROOT / path).read_bytes() for name, path in build.EMBED.items()}
        self.package = base / "package.sh"
        self.package.write_text(build.render((ROOT / build.TEMPLATE).read_text(), files, "0" * 40))
        self.cfg = self.root / "home/nexolab-dev/.config/nexolab-dev"

    def set_serve(self, snap):
        (self.fake / "ts.json").write_text(json.dumps(snap))

    def serve(self):
        return json.loads((self.fake / "ts.json").read_text())

    def run_pkg(self, *args, answer="y\n"):
        env = {"PATH": f"{self.fake / 'bin'}:/usr/bin:/bin", "HOME": str(self.home), "FAKE_DIR": str(self.fake),
               "DCC_PKG_TEST_ROOT": str(self.root), "LANG": "C.UTF-8"}
        result = subprocess.run(["bash", str(self.package), *args], env=env, input=answer, text=True,
                                capture_output=True, timeout=120)
        return result.returncode, result.stdout + result.stderr

    def ts_calls(self):
        path = self.fake / "ts.log"
        return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []

    def touch(self, name):
        (self.fake / name).write_text("")

    def test_report_only_changes_nothing(self):
        code, out = self.run_pkg()
        self.assertEqual(code, 0, out)
        self.assertIn("REPORT_ONLY", out)
        self.assertEqual(self.serve(), INITIAL_SERVE)
        self.assertEqual(list((self.root / "etc/systemd/system").iterdir()), [])
        self.assertFalse(self.cfg.exists())

    def test_serve_read_failure_stops(self):  # finding 1
        for marker in ("ts-fail", "ts-garbage"):
            with self.subTest(marker=marker):
                self.touch(marker)
                code, out = self.run_pkg("--apply")
                self.assertNotEqual(code, 0)
                self.assertIn("OWNER_PACKAGE_BLOCKED", out)
                self.assertNotIn("OWNER_PACKAGE_DONE", out)
                self.assertEqual(self.serve(), INITIAL_SERVE)
                (self.fake / marker).unlink()

    def test_apply_adds_only_its_route_under_one_lock_and_rollback_removes_it(self):  # findings 2 and 5
        (self.fake / "ss-pid").write_text("999999")
        code, out = self.run_pkg("--apply")
        self.assertEqual(code, 0, out)
        self.assertIn("OWNER_PACKAGE_DONE", out)
        snap = self.serve()
        self.assertIn("9443", snap["TCP"])
        self.assertEqual({k: v for k, v in snap["TCP"].items() if k != "9443"}, INITIAL_SERVE["TCP"])
        self.assertEqual(snap["AllowFunnel"], INITIAL_SERVE["AllowFunnel"])
        for unit in ("nexolab-dev-dcc.service", "nexolab-dev-notify-drain.service", "nexolab-dev-notify-drain.timer"):
            self.assertTrue((self.root / "etc/systemd/system" / unit).is_file())
        self.assertIn("-TERM 999999", (self.fake / "kill.log").read_text())
        self.assertEqual((self.cfg / "dcc-url").read_text(), "https://nexolab-edge-01.tail7f9b04.ts.net:9443/\n")
        self.assertEqual(stat.S_IMODE((self.cfg / "dcc-owner-login").stat().st_mode), 0o600)
        self.assertIn("menu", (self.fake / "menu.log").read_text())
        calls = self.ts_calls()
        changes = [c for c in calls if c["args"][0] == "serve" and c["args"][1] != "status"]
        self.assertTrue(changes and all(c["locked"] for c in changes), changes)
        locked_reads = [c for c in calls if c["args"][:2] == ["serve", "status"] and c["locked"]]
        self.assertEqual(len(locked_reads), 2)  # before and after, inside the same lock as the change
        code, out = self.run_pkg("--rollback")
        self.assertEqual(code, 0, out)
        self.assertIn("OWNER_ROLLBACK_DONE", out)
        self.assertEqual(self.serve(), INITIAL_SERVE)
        self.assertFalse((self.root / "etc/systemd/system/nexolab-dev-dcc.service").exists())
        self.assertFalse((self.cfg / "dcc-url").exists())

    def test_rollback_leaves_a_foreign_or_changed_9443(self):  # finding 2
        foreign = json.loads(json.dumps(INITIAL_SERVE))
        foreign["TCP"]["9443"] = {"HTTPS": True}
        foreign["Web"]["edge.ts.net:9443"] = {"Handlers": {"/": {"Proxy": "http://127.0.0.1:8765"}}}
        self.set_serve(foreign)   # compatible route created by someone else: used, never removed
        code, out = self.run_pkg("--apply")
        self.assertEqual(code, 0, out)
        self.assertIn("already proxies to the Control Center; left unchanged", out)
        code, out = self.run_pkg("--rollback")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.serve(), foreign)
        # created by the package, then changed by someone else -> left unchanged with a warning
        self.set_serve(INITIAL_SERVE)
        self.assertEqual(self.run_pkg("--apply")[0], 0)
        changed = self.serve()
        changed["Web"]["edge.ts.net:9443"] = {"Handlers": {"/": {"Proxy": "http://127.0.0.1:1234"}}}
        self.set_serve(changed)
        code, out = self.run_pkg("--rollback")
        self.assertIn("WARN: serve 9443 differs", out)
        self.assertEqual(self.serve(), changed)

    def test_menu_failure_stops_before_done(self):  # finding 3
        self.touch("menu-fail")
        code, out = self.run_pkg("--apply")
        self.assertNotEqual(code, 0)
        self.assertIn("Telegram menu button not set", out)
        self.assertNotIn("OWNER_PACKAGE_DONE", out)

    def test_owner_files_are_backed_up_and_restored(self):  # finding 4
        self.cfg.mkdir(parents=True)
        (self.cfg / "dcc-url").write_text("https://old.example.ts.net/\n")
        code, out = self.run_pkg("--apply")
        self.assertEqual(code, 0, out)
        backups = sorted(self.cfg.glob("dcc-url.before-*"))
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].read_text(), "https://old.example.ts.net/\n")
        self.assertEqual(self.run_pkg("--apply")[0], 0)  # idempotent: no second backup, record kept
        self.assertEqual(len(sorted(self.cfg.glob("dcc-url.before-*"))), 1)
        code, out = self.run_pkg("--rollback")
        self.assertEqual(code, 0, out)
        self.assertEqual((self.cfg / "dcc-url").read_text(), "https://old.example.ts.net/\n")
        self.assertFalse((self.cfg / "dcc-owner-login").exists())

    def test_busy_lock_and_unexpected_diff(self):  # finding 5
        self.touch("lock-busy")
        code, out = self.run_pkg("--apply")
        self.assertNotEqual(code, 0)
        self.assertIn("broker operation is running", out)
        self.assertEqual(self.serve(), INITIAL_SERVE)
        (self.fake / "lock-busy").unlink()
        self.touch("ts-extra")
        code, out = self.run_pkg("--apply")
        self.assertNotEqual(code, 0)
        self.assertIn("removed again", out)
        self.assertNotIn("9443", self.serve()["TCP"])

    def test_post_add_read_failure_reverts(self):  # #2083 review
        self.touch("ts-fail-after-add")
        code, out = self.run_pkg("--apply")
        self.assertNotEqual(code, 0)
        self.assertIn("could not be read after adding", out)
        self.assertEqual(self.serve(), INITIAL_SERVE)
        self.assertFalse((self.home / ".local/state/nexolab-dev-dcc-package/serve-9443.pending").exists())

    def test_unverified_add_is_recorded_and_rolled_back(self):  # #2083 review
        self.touch("ts-fail-after-add")
        self.touch("ts-off-fail")
        code, out = self.run_pkg("--apply")
        self.assertNotEqual(code, 0)
        self.assertIn("recorded as pending", out)
        self.assertIn("9443", self.serve()["TCP"])
        self.assertTrue((self.home / ".local/state/nexolab-dev-dcc-package/serve-9443.pending").exists())
        (self.fake / "ts-fail-after-add").unlink()
        (self.fake / "ts-off-fail").unlink()
        code, out = self.run_pkg()  # the report names the pending route
        self.assertIn("unfinished --apply (pending)", out)
        code, out = self.run_pkg("--rollback")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.serve(), INITIAL_SERVE)

    def test_pending_rollback_leaves_a_replaced_route(self):  # #2083 review
        self.touch("ts-fail-after-add")
        self.touch("ts-off-fail")
        self.assertNotEqual(self.run_pkg("--apply")[0], 0)
        (self.fake / "ts-fail-after-add").unlink()
        (self.fake / "ts-off-fail").unlink()
        replaced = self.serve()
        replaced["Web"]["edge.ts.net:9443"] = {"Handlers": {"/": {"Proxy": "http://127.0.0.1:9999"}}}
        self.set_serve(replaced)
        code, out = self.run_pkg("--rollback")
        self.assertIn("no longer the route the unfinished --apply intended", out)
        self.assertEqual(self.serve(), replaced)

    def test_marker_save_failure_keeps_pending(self):  # #2083 review (P1)
        self.touch("cp-fail")
        code, out = self.run_pkg("--apply")
        self.assertNotEqual(code, 0)
        self.assertIn("ownership record could not be saved", out)
        state = self.home / ".local/state/nexolab-dev-dcc-package"
        self.assertTrue((state / "serve-9443.pending").exists())
        (self.fake / "cp-fail").unlink()
        code, out = self.run_pkg("--rollback")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.serve(), INITIAL_SERVE)

    def test_first_backup_survives_a_later_apply(self):  # #2083 review
        self.cfg.mkdir(parents=True)
        (self.cfg / "dcc-owner-login").write_text("original@example.com\n")
        self.assertEqual(self.run_pkg("--apply")[0], 0)
        (self.fake / "ts-login").write_text("newowner@example.com")
        self.assertEqual(self.run_pkg("--apply")[0], 0)
        self.assertEqual((self.cfg / "dcc-owner-login").read_text(), "newowner@example.com\n")
        code, out = self.run_pkg("--rollback")
        self.assertEqual(code, 0, out)
        self.assertEqual((self.cfg / "dcc-owner-login").read_text(), "original@example.com\n")

    def test_root_step_hands_files_to_the_owner(self):  # #2083 review (P1): root-created snapshots stay readable
        text = self.package.read_text()
        self.assertIn('handoff() { chown --reference="$work" -- "$work"/serve-*.json', text)
        self.assertIn("trap handoff EXIT", text)

    def test_partial_unit_install_is_rolled_back(self):  # #2083 review
        self.touch("install-fail-2")
        code, out = self.run_pkg("--apply")
        self.assertNotEqual(code, 0)
        self.assertTrue((self.root / "etc/systemd/system/nexolab-dev-dcc.service").is_file())
        (self.fake / "install-fail-2").unlink()
        code, out = self.run_pkg("--rollback")
        self.assertEqual(code, 0, out)
        self.assertFalse((self.root / "etc/systemd/system/nexolab-dev-dcc.service").exists())

    def test_backups_in_the_same_second_do_not_overwrite(self):  # #2083 review
        (self.fake / "fixed-date").write_text("20261203T120000Z")
        self.cfg.mkdir(parents=True)
        (self.cfg / "dcc-owner-login").write_text("original@example.com\n")
        self.assertEqual(self.run_pkg("--apply")[0], 0)
        (self.fake / "ts-login").write_text("newowner@example.com")
        self.assertEqual(self.run_pkg("--apply")[0], 0)
        backups = sorted(p.name for p in self.cfg.glob("dcc-owner-login.before-*"))
        self.assertEqual(backups, ["dcc-owner-login.before-20261203T120000Z", "dcc-owner-login.before-20261203T120000Z.1"])
        code, out = self.run_pkg("--rollback")
        self.assertEqual(code, 0, out)
        self.assertEqual((self.cfg / "dcc-owner-login").read_text(), "original@example.com\n")

    def test_partial_owner_file_write_is_rolled_back(self):  # #2083 review
        self.cfg.mkdir(parents=True)
        (self.cfg / "dcc-url").write_text("https://old.example.ts.net/\n")
        (self.cfg / "dcc-owner-login.new").mkdir()   # makes the second replacement fail
        code, out = self.run_pkg("--apply")
        self.assertNotEqual(code, 0)
        self.assertIn("the journal allows --rollback", out)
        self.assertEqual((self.cfg / "dcc-url").read_text(), "https://nexolab-edge-01.tail7f9b04.ts.net:9443/\n")
        code, out = self.run_pkg("--rollback")
        self.assertEqual(code, 0, out)
        self.assertEqual((self.cfg / "dcc-url").read_text(), "https://old.example.ts.net/\n")

    def test_failed_disable_keeps_the_record(self):  # #2083 review
        self.assertEqual(self.run_pkg("--apply")[0], 0)
        self.touch("disable-fail")
        code, out = self.run_pkg("--rollback")
        self.assertNotEqual(code, 0)
        self.assertIn("could not disable", out)
        self.assertNotIn("OWNER_ROLLBACK_DONE", out)
        self.assertTrue((self.home / ".local/state/nexolab-dev-dcc-package/units.json").exists())
        self.assertTrue((self.root / "etc/systemd/system/nexolab-dev-dcc.service").is_file())
        (self.fake / "disable-fail").unlink()
        code, out = self.run_pkg("--rollback")
        self.assertEqual(code, 0, out)
        self.assertFalse((self.root / "etc/systemd/system/nexolab-dev-dcc.service").exists())

    def test_retained_service_reloads_restored_owner_files(self):  # #2083 review
        files = {name: (ROOT / path).read_bytes() for name, path in build.EMBED.items()}
        for unit in ("nexolab-dev-dcc.service", "nexolab-dev-notify-drain.service", "nexolab-dev-notify-drain.timer"):
            (self.root / "etc/systemd/system" / unit).write_bytes(files[unit])
        self.touch("units-enabled")
        self.cfg.mkdir(parents=True)
        (self.cfg / "dcc-owner-login").write_text("original@example.com\n")
        self.assertEqual(self.run_pkg("--apply")[0], 0)
        (self.fake / "systemctl.log").write_text("")
        code, out = self.run_pkg("--rollback")
        self.assertEqual(code, 0, out)
        self.assertEqual((self.cfg / "dcc-owner-login").read_text(), "original@example.com\n")
        log = (self.fake / "systemctl.log").read_text()
        self.assertIn("try-restart nexolab-dev-dcc.service", log)
        self.assertNotIn("disable", log)

    def test_matching_but_public_owner_file_is_made_private(self):  # #2083 review
        self.cfg.mkdir(parents=True)
        login = self.cfg / "dcc-owner-login"
        login.write_text("owner@example.com\n")
        login.chmod(0o644)
        stale = self.cfg / "dcc-owner-login.new"
        stale.write_text("x")
        stale.chmod(0o644)
        code, out = self.run_pkg("--apply")
        self.assertEqual(code, 0, out)
        self.assertEqual(stat.S_IMODE(login.stat().st_mode), 0o600)
        self.assertEqual(login.read_text(), "owner@example.com\n")

    def test_menu_rollback_only_after_own_change(self):  # #2083 review
        custom = {"type": "web_app", "text": "Other", "web_app": {"url": "https://example.org/app"}}
        (self.fake / "menu-state.json").write_text(json.dumps(custom))
        code, out = self.run_pkg("--rollback")   # never applied: the button is not touched
        self.assertEqual(code, 0, out)
        self.assertIn("menu button was not changed by this package", out)
        self.assertEqual(json.loads((self.fake / "menu-state.json").read_text()), custom)
        self.assertEqual(self.run_pkg("--apply")[0], 0)
        self.assertEqual(json.loads((self.fake / "menu-state.json").read_text())["text"], "DCC")
        self.assertEqual(self.run_pkg("--apply")[0], 0)   # a re-run keeps the first saved button
        code, out = self.run_pkg("--rollback")
        self.assertEqual(code, 0, out)
        self.assertEqual(json.loads((self.fake / "menu-state.json").read_text()), custom)

    def test_failed_reload_is_retried(self):  # #2083 review
        files = {name: (ROOT / path).read_bytes() for name, path in build.EMBED.items()}
        for unit in ("nexolab-dev-dcc.service", "nexolab-dev-notify-drain.service", "nexolab-dev-notify-drain.timer"):
            (self.root / "etc/systemd/system" / unit).write_bytes(files[unit])
        self.touch("units-enabled")
        self.cfg.mkdir(parents=True)
        (self.cfg / "dcc-owner-login").write_text("original@example.com\n")
        self.assertEqual(self.run_pkg("--apply")[0], 0)
        self.touch("restart-fail")
        code, out = self.run_pkg("--rollback")
        self.assertNotEqual(code, 0)
        self.assertIn("did not restart", out)
        (self.fake / "restart-fail").unlink()
        (self.fake / "systemctl.log").write_text("")
        code, out = self.run_pkg("--rollback")
        self.assertEqual(code, 0, out)
        self.assertIn("try-restart nexolab-dev-dcc.service", (self.fake / "systemctl.log").read_text())

    def test_incompatible_9443_stops_before_any_change(self):  # #2083 review
        foreign = json.loads(json.dumps(INITIAL_SERVE))
        foreign["TCP"]["9443"] = {"HTTPS": True}
        foreign["Web"]["edge.ts.net:9443"] = {"Handlers": {"/": {"Proxy": "http://127.0.0.1:9999"}}}
        self.set_serve(foreign)
        code, out = self.run_pkg()
        self.assertEqual(code, 0, out)
        self.assertIn("BLOCKER: 9443 already serves something other", out)
        code, out = self.run_pkg("--apply")
        self.assertNotEqual(code, 0)
        self.assertIn("nothing changed — free it first", out)
        self.assertNotIn("OWNER_PACKAGE_DONE", out)
        self.assertEqual(self.serve(), foreign)
        self.assertEqual(list((self.root / "etc/systemd/system").iterdir()), [])
        self.assertFalse(self.cfg.exists())

    def test_incompatible_9443_appearing_under_the_lock(self):  # #2083 review (backstop)
        self.touch("race-foreign")
        code, out = self.run_pkg("--apply")
        self.assertNotEqual(code, 0)
        self.assertIn("now serves something other than the Control Center", out)
        self.assertEqual(self.serve()["Web"]["edge.ts.net:9443"]["Handlers"]["/"]["Proxy"], "http://127.0.0.1:9999")
        state = self.home / ".local/state/nexolab-dev-dcc-package"
        self.assertFalse((state / "serve-9443.pending").exists())
        self.assertFalse((state / "serve-9443.json").exists())

    def test_rollback_without_apply_leaves_existing_units(self):  # #2083 review
        files = {name: (ROOT / path).read_bytes() for name, path in build.EMBED.items()}
        for unit in ("nexolab-dev-dcc.service", "nexolab-dev-notify-drain.service", "nexolab-dev-notify-drain.timer"):
            (self.root / "etc/systemd/system" / unit).write_bytes(files[unit])
        code, out = self.run_pkg("--rollback")
        self.assertEqual(code, 0, out)
        self.assertIn("units were not installed by this package; left unchanged", out)
        for unit in ("nexolab-dev-dcc.service", "nexolab-dev-notify-drain.service", "nexolab-dev-notify-drain.timer"):
            self.assertTrue((self.root / "etc/systemd/system" / unit).is_file())
        log = (self.fake / "systemctl.log").read_text() if (self.fake / "systemctl.log").exists() else ""
        self.assertNotIn("disable", log)
        # apply over identical existing units records them as not created; rollback keeps the files
        self.assertEqual(self.run_pkg("--apply")[0], 0)
        code, out = self.run_pkg("--rollback")
        self.assertEqual(code, 0, out)
        self.assertTrue((self.root / "etc/systemd/system/nexolab-dev-dcc.service").is_file())

    def test_concurrent_run_is_refused(self):
        self.touch("pkg-lock-busy")
        for mode in ("--apply", "--rollback"):
            code, out = self.run_pkg(mode)
            self.assertNotEqual(code, 0)
            self.assertIn("another run of this package is in progress", out)
        self.assertEqual(self.serve(), INITIAL_SERVE)

    def test_intended_requires_the_root_handler(self):  # #2083 review
        tool = PKG_DIR / "serve_tool.py"
        snap = self.fake / "snap.json"
        target = "http://127.0.0.1:8765"
        cases = {
            "root": ({"/": {"Proxy": target}}, 0),
            "root-and-api": ({"/": {"Proxy": target}, "/api": {"Proxy": target}}, 0),
            "other-only": ({"/other/": {"Proxy": target}}, 1),
            "root-elsewhere": ({"/": {"Proxy": "http://127.0.0.1:9999"}}, 1),
            "extra-elsewhere": ({"/": {"Proxy": target}, "/x": {"Proxy": "http://127.0.0.1:1"}}, 1),
        }
        for name, (handlers, expected) in cases.items():
            with self.subTest(name=name):
                snap.write_text(json.dumps({"TCP": {"9443": {"HTTPS": True}}, "Web": {"e.ts.net:9443": {"Handlers": handlers}}}))
                code = subprocess.run(["python3", "-I", str(tool), "intended", str(snap), "9443", target]).returncode
                self.assertEqual(code, expected)

    def test_package_text(self):
        text = self.package.read_text()
        self.assertNotIn("|| echo '{}'", text)
        for forbidden in ("funnel on", "--funnel", "serve reset", "rm -rf", "channels", "bun "):
            self.assertNotIn(forbidden, text)


if __name__ == "__main__":
    unittest.main()
