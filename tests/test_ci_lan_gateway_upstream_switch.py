"""#2339 (ADR 0013): an isolated rehearsal of the reversible LAN gateway switch.

The real `nexolab-lan-gateway.mjs` runs on loopback ports. Its environment is computed, as systemd does, from the real
unit file and the drop-in directory of the fixture. Fake upstreams stand in for the Docker dashboard, the loopback
runtime and the Telemetry API (HTTP 401 without a session, WebSocket upgrade). Nothing on the host is touched.
"""

from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import io
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / "docs/operations/unified-frontend/lan-gateway-upstream.py"
GATEWAY_JS = ROOT / "docs/operations/network/nexolab-lan-gateway.mjs"
UNIT_FILE = ROOT / "docs/operations/network/nexolab-lan-gateway.service"
NODE = shutil.which("node") or str(Path.home() / ".local" / "node" / "bin" / "node")
SOURCE = "ce27c7ff4069132436ae76c952e7df9ab10f0d0d"
BUILD = "WbQZ3lI3gD-0bA_qrpmvw"
OLD_BUILD = "3NNd0NPEC4wprBm_V4JN7"


def load():
    spec = importlib.util.spec_from_file_location("lan_gateway_upstream", TOOL)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


tool = load()


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def identity_server(source: str, build: str, faults: dict) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802
            if self.path == "/api/runtime-identity":
                body = json.dumps({"schema_version": "nexolab-runtime-identity-v1", "service": "dashboard",
                                   "source_commit": source, "build_id": faults.get("build", build)}).encode()
                status = 200
            else:
                status = faults.get("page", 200)
                body = b"<html>NEXOLAB</html>"
            self.send_response(status)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_args) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


class FakeApi(threading.Thread):
    """Telemetry API stand-in: 401 without a session; a WebSocket upgrade answers 101."""

    def __init__(self) -> None:
        super().__init__(daemon=True)
        self.sock = socket.socket()
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.sock.bind(("127.0.0.1", 0))
        self.sock.listen(16)
        self.port = self.sock.getsockname()[1]
        self.running = True

    def run(self) -> None:
        while self.running:
            try:
                conn, _ = self.sock.accept()
            except OSError:
                return
            threading.Thread(target=self.answer, args=(conn,), daemon=True).start()

    @staticmethod
    def answer(conn: socket.socket) -> None:
        with conn:
            head = b""
            conn.settimeout(2)
            try:
                while b"\r\n\r\n" not in head:
                    chunk = conn.recv(4096)
                    if not chunk:
                        return
                    head += chunk
                if b"upgrade: websocket" in head.lower():
                    conn.sendall(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n")
                    time.sleep(0.2)
                else:
                    # as the real API: the organization header first (400), then authentication (401)
                    if b"x-organization-id:" not in head.lower():
                        status, body = b"400 Bad Request", b'{"detail":{"code":"organization_header_required"}}'
                    else:
                        status, body = b"401 Unauthorized", b'{"detail":"not authenticated"}'
                    conn.sendall(b"HTTP/1.1 " + status + b"\r\nContent-Type: application/json\r\n"
                                 b"Content-Length: " + str(len(body)).encode() + b"\r\nConnection: close\r\n\r\n" + body)
            except OSError:
                return

    def stop(self) -> None:
        self.running = False
        self.sock.close()


class FixtureHost(tool.Host):
    """systemd stand-in: daemon-reload computes the environment from the unit and the drop-ins; restart runs node."""

    def __init__(self, dropins: Path, gateway_port: int) -> None:
        self.dropins = dropins
        self.port = gateway_port
        self.base = tool.parse_environment(UNIT_FILE.read_text())
        self.loaded = self.compute()
        self.proc: subprocess.Popen | None = None
        self.restarts = 0
        self.fail_restart_after: int | None = None
        self.websocket_fault_when_switched = False
        self.on_restart = None

    def compute(self) -> dict:
        env = dict(self.base)
        for entry in sorted(self.dropins.iterdir()):
            env.update(tool.parse_environment(entry.read_text()))
        env.update(NEXOLAB_LAN_GATEWAY_HOST="127.0.0.1", NEXOLAB_LAN_GATEWAY_PORT=str(self.port))
        return env

    def start(self) -> None:
        env = {**os.environ, **{k: v for k, v in self.loaded.items() if k.startswith("NEXOLAB_LAN_GATEWAY_")}}
        self.proc = subprocess.Popen([NODE, str(GATEWAY_JS)], env=env, stdout=subprocess.DEVNULL,
                                     stderr=subprocess.DEVNULL)
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            try:
                with socket.create_connection(("127.0.0.1", self.port), timeout=0.2):
                    return
            except OSError:
                time.sleep(0.05)

    def stop(self) -> None:
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            self.proc.wait(timeout=5)

    def systemctl(self, *args: str) -> tuple[int, str]:
        if args == ("daemon-reload",):
            self.loaded = self.compute()
            return 0, ""
        if args[:1] == ("restart",):
            self.restarts += 1
            if self.fail_restart_after is not None and self.restarts > self.fail_restart_after:
                self.stop()
                return 1, "Job for nexolab-lan-gateway.service failed"
            self.stop()
            self.start()
            if self.on_restart:
                self.on_restart()
            return 0, ""
        if args[:2] == ("show", tool.UNIT):
            if args[3] == "Environment":
                return 0, " ".join(f"{key}={value}" for key, value in self.loaded.items())
            if args[3] == "ActiveState":
                return 0, "active" if self.proc and self.proc.poll() is None else "failed"
        return 1, f"unexpected systemctl {args}"

    def websocket(self, base: str, path: str) -> int | None:
        if self.websocket_fault_when_switched and (self.dropins / tool.SWITCH_NAME).exists():
            return None
        return super().websocket(base, path)

    def sleep(self, seconds: float) -> None:
        time.sleep(min(seconds, 0.05))


def artifact(path: Path, contract: str | None = None, source: str = SOURCE, build: str = BUILD) -> str:
    members = {
        "frontend-runtime.tar.gz": b"runtime",
        "frontend-public-contract.txt": f"status=PASS\nbuild_id={build}\n".encode(),
        "frontend-runtime-contract.txt": (contract or (
            "runtime_mode=live\napi_base_url=same-origin\nwebsocket_url=same-origin\nauth_provider=local\n"
            "external_https_stage=false\n")).encode(),
        "frontend-source-sha.txt": f"{source}\n".encode(),
        "frontend-build-id.txt": f"{build}\n".encode(),
    }
    sums = "".join(f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in members.items())
    temporary = path.with_suffix(".tmp")
    with zipfile.ZipFile(temporary, "w") as archive:
        for name, data in members.items():
            archive.writestr(name, data)
        archive.writestr("frontend-artifact-sha256.txt", sums)
    digest = hashlib.sha256(temporary.read_bytes()).hexdigest()
    temporary.rename(path / f"{digest}.zip" if path.is_dir() else path)
    return digest


@unittest.skipUnless(Path(NODE).exists(), "node is required")
class LanGatewayUpstreamSwitchTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="gw-switch-"))
        self.dropins = self.tmp / "nexolab-lan-gateway.service.d"
        self.dropins.mkdir()
        (self.tmp / "inbox").mkdir()
        self.target_faults: dict = {}
        self.docker = identity_server(SOURCE, BUILD + "-docker", {})
        self.target = identity_server(SOURCE, BUILD, self.target_faults)
        self.api = FakeApi()
        self.api.start()
        docker_url = f"http://127.0.0.1:{self.docker.server_address[1]}/"
        target_url = f"http://127.0.0.1:{self.target.server_address[1]}/"
        self.stage1 = (f"[Service]\nEnvironment=NEXOLAB_LAN_GATEWAY_API=http://127.0.0.1:{self.api.port}/\n"
                       f"Environment=NEXOLAB_LAN_GATEWAY_DASHBOARD={docker_url}\n")
        (self.dropins / tool.STAGE1_NAME).write_text(self.stage1)
        release = self.tmp / "releases" / f"{SOURCE}-https-{BUILD}" / ".next"
        release.mkdir(parents=True)
        (release / "BUILD_ID").write_text(BUILD + "\n")
        self.sha = artifact(self.tmp / "inbox")
        gateway_port = free_port()
        self.patches = {
            "DROPIN_DIR": self.dropins, "STATE_DIR": self.tmp / "state", "INBOX": self.tmp / "inbox",
            "RELEASES": self.tmp / "releases", "GATEWAY": f"http://127.0.0.1:{gateway_port}",
            "TARGET": target_url.rstrip("/"), "FALLBACK": docker_url.rstrip("/"),
            "PREVIOUS_UPSTREAM": docker_url, "TARGET_UPSTREAM": target_url, "RESTART_WAIT_S": 8.0,
            "STAGE1_ENV": {"NEXOLAB_LAN_GATEWAY_API": f"http://127.0.0.1:{self.api.port}/",
                           "NEXOLAB_LAN_GATEWAY_DASHBOARD": docker_url},
        }
        self.saved = {name: getattr(tool, name) for name in self.patches}
        for name, value in self.patches.items():
            setattr(tool, name, value)
        self.host = FixtureHost(self.dropins, gateway_port)
        self.host.start()
        self.before = tool.snapshot()

    def tearDown(self) -> None:
        for name, value in self.saved.items():
            setattr(tool, name, value)
        self.host.stop()
        self.api.stop()
        for server in (self.docker, self.target):
            server.shutdown()
            server.server_close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def run_tool(self, *argv: str) -> tuple[int, str]:
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = tool.main(list(argv), host=self.host)
        return code, output.getvalue()

    def identity_args(self, source: str = SOURCE, build: str = BUILD, sha: str | None = None) -> list[str]:
        return ["--artifact-sha256", sha or self.sha, "--expect-source", source, "--expect-build", build]

    def gateway_identity(self):
        return tool.identity(self.host, tool.GATEWAY)

    def assert_unchanged(self) -> None:
        self.assertEqual(tool.snapshot(), self.before)
        self.assertFalse((self.tmp / "state" / tool.JOURNAL_NAME).exists())
        self.assertEqual(self.gateway_identity(), (SOURCE, BUILD + "-docker"))

    # ------------------------------------------------------------------ read only
    def test_check_and_dry_run_change_nothing(self) -> None:
        code, out = self.run_tool("check", *self.identity_args())
        self.assertEqual(code, 0, out)
        self.assertIn("CHECK_PASS state=docker", out)
        code, out = self.run_tool("switch", *self.identity_args())
        self.assertEqual(code, 0, out)
        self.assertIn("DRY_RUN", out)
        self.assertEqual(self.host.restarts, 0)
        self.assert_unchanged()

    def test_refuses_stale_source_other_build_bad_contract_and_unknown_artifact(self) -> None:
        bad_contract = artifact(self.tmp / "inbox", contract=(
            "runtime_mode=live\napi_base_url=https://edge.example.test\nwebsocket_url=wss://edge.example.test/x\n"
            "auth_provider=local\nexternal_https_stage=true\n"))
        cases = {
            "stale source": self.identity_args(source="1" * 40),
            "other build": self.identity_args(build=OLD_BUILD),
            "bad contract": self.identity_args(sha=bad_contract),
            "unknown artifact": self.identity_args(sha="0" * 64),
        }
        for name, args in cases.items():
            code, out = self.run_tool("switch", *args, "--execute")
            self.assertEqual(code, 2, f"{name}: {out}")
            self.assertIn("REFUSED", out)
        # the runtime serves another build than the artifact: refused before any change
        self.target_faults["build"] = OLD_BUILD
        code, out = self.run_tool("switch", *self.identity_args(), "--execute")
        self.assertEqual(code, 2, out)
        self.assertIn("TARGET", out)
        self.assertEqual(self.host.restarts, 0)
        self.assert_unchanged()

    def test_refuses_drift_and_an_unavailable_api(self) -> None:
        (self.dropins / "30-local.conf").write_text("[Service]\nEnvironment=NEXOLAB_LAN_GATEWAY_DASHBOARD=x\n")
        code, out = self.run_tool("check", *self.identity_args())
        self.assertEqual((code, "DRIFT" in out), (2, True), out)
        (self.dropins / "30-local.conf").unlink()
        # #2340 review: an API change on disk, not yet loaded, would be activated by the switch's restart
        (self.dropins / "30-api.conf").write_text("[Service]\nEnvironment=NEXOLAB_LAN_GATEWAY_API=http://127.0.0.1:9/\n")
        code, out = self.run_tool("switch", *self.identity_args(), "--execute")
        self.assertEqual((code, "DRIFT" in out), (2, True), out)
        (self.dropins / "30-api.conf").unlink()
        (self.dropins / "30-envfile.conf").write_text("[Service]\nEnvironmentFile=/etc/nexolab/gateway.env\n")
        code, out = self.run_tool("check", *self.identity_args())
        self.assertEqual((code, "DRIFT" in out), (2, True), out)
        (self.dropins / "30-envfile.conf").unlink()
        # the loaded API differs from the Stage 1 file (edited and loaded elsewhere): refused too
        self.host.loaded["NEXOLAB_LAN_GATEWAY_API"] = "http://127.0.0.1:9/"
        code, out = self.run_tool("check", *self.identity_args())
        self.assertEqual((code, "DRIFT" in out), (2, True), out)
        self.host.systemctl("daemon-reload")
        # a drop-in added on disk without daemon-reload: the loaded unit differs from the files
        (self.dropins / tool.SWITCH_NAME).write_text(tool.switch_content())
        code, out = self.run_tool("check", *self.identity_args())
        self.assertEqual((code, "DRIFT" in out), (2, True), out)
        (self.dropins / tool.SWITCH_NAME).unlink()
        self.api.stop()
        code, out = self.run_tool("switch", *self.identity_args(), "--execute")
        self.assertEqual((code, "PROBES" in out), (2, True), out)
        self.assertEqual(self.host.restarts, 0)
        self.assertEqual(tool.snapshot(), self.before)

    # ------------------------------------------------------------------ switch and back
    def test_switch_then_rollback_restores_the_exact_previous_state(self) -> None:
        code, out = self.run_tool("switch", *self.identity_args(), "--execute")
        self.assertEqual(code, 0, out)
        self.assertIn("SWITCHED_VERIFIED", out)
        self.assertEqual(self.gateway_identity(), (SOURCE, BUILD))
        self.assertEqual((self.dropins / tool.STAGE1_NAME).read_text(), self.stage1)
        self.assertEqual((self.dropins / tool.SWITCH_NAME).read_text(), tool.switch_content())
        self.assertEqual(self.host.loaded["NEXOLAB_LAN_GATEWAY_DASHBOARD"], tool.TARGET_UPSTREAM)
        # the API upstream is untouched: unauthenticated requests are refused and the WebSocket still opens
        self.assertEqual(self.host.loaded["NEXOLAB_LAN_GATEWAY_API"], f"http://127.0.0.1:{self.api.port}/")
        probes = tool.gateway_probes(self.host)
        self.assertEqual((probes["api_without_session"], probes["websocket"], probes["problems"]), (401, 101, []))
        self.assertFalse((self.tmp / "state" / tool.JOURNAL_NAME).exists())
        self.assertTrue(list((self.tmp / "state").glob("lan-gateway-switch-*.json")))
        code, out = self.run_tool("check", *self.identity_args())
        self.assertIn("CHECK_PASS state=unified", out)
        code, out = self.run_tool("rollback", "--execute")
        self.assertEqual(code, 0, out)
        self.assertIn("ROLLED_BACK_VERIFIED", out)
        self.assert_unchanged()
        # #2340 review: both receipts survive, even within one second
        receipts = sorted((self.tmp / "state").glob("lan-gateway-switch-*.json"))
        phases = sorted(json.loads(path.read_text())["phase"] for path in receipts)
        self.assertEqual(phases, ["rolled_back", "switched"])
        switched = next(json.loads(p.read_text()) for p in receipts if "switched" in p.name)
        self.assertEqual(switched["artifact_sha256"], self.sha)

    def test_receipts_never_overwrite_each_other(self) -> None:
        tool.STATE_DIR.mkdir(parents=True, exist_ok=True)
        paths = {tool.keep_receipt({"phase": "switched", "n": n}) for n in range(5)}
        self.assertEqual(len(paths), 5)
        self.assertEqual(sorted(json.loads(p.read_text())["n"] for p in paths), [0, 1, 2, 3, 4])

    def test_rollback_works_when_the_switched_runtime_or_the_gateway_is_unhealthy(self) -> None:
        """#2340 review: the way back is needed exactly when the loopback runtime fails after a good switch."""
        code, out = self.run_tool("switch", *self.identity_args(), "--execute")
        self.assertEqual(code, 0, out)
        self.target_faults["page"] = 502
        code, out = self.run_tool("check", *self.identity_args())
        self.assertEqual((code, "PROBES" in out), (2, True), out)
        code, out = self.run_tool("rollback", "--execute")
        self.assertEqual(code, 0, out)
        self.assertIn("ROLLED_BACK_VERIFIED", out)
        self.assert_unchanged()
        # the gateway itself down after a switch: rollback starts it on the previous upstream
        self.target_faults["page"] = 200
        self.assertEqual(self.run_tool("switch", *self.identity_args(), "--execute")[0], 0)
        self.host.stop()
        code, out = self.run_tool("rollback", "--execute")
        self.assertEqual(code, 0, out)
        self.assert_unchanged()

    def test_failed_probe_after_the_switch_restores_and_verifies(self) -> None:
        self.host.on_restart = lambda: self.target_faults.update(
            page=502 if (self.dropins / tool.SWITCH_NAME).exists() else 200)
        code, out = self.run_tool("switch", *self.identity_args(), "--execute")
        self.assertEqual(code, 3, out)
        self.assertIn("SWITCH_FAILED", out)
        self.assertIn("ROLLED_BACK_VERIFIED", out)
        self.assert_unchanged()
        receipts = list((self.tmp / "state").glob("lan-gateway-switch-*.json"))
        self.assertEqual(json.loads(receipts[0].read_text())["phase"], "rolled_back")

    def test_websocket_failure_after_the_switch_restores(self) -> None:
        self.host.websocket_fault_when_switched = True
        code, out = self.run_tool("switch", *self.identity_args(), "--execute")
        self.assertEqual(code, 3, out)
        self.assertIn("WebSocket", out)
        self.assert_unchanged()

    def test_failed_restore_is_a_hard_blocker_and_keeps_the_journal(self) -> None:
        self.host.on_restart = lambda: self.target_faults.update(
            page=502 if (self.dropins / tool.SWITCH_NAME).exists() else 200)
        self.host.fail_restart_after = 1  # the switch restarts once; the restore's restart fails
        code, out = self.run_tool("switch", *self.identity_args(), "--execute")
        self.assertEqual(code, 4, out)
        self.assertIn("HARD_BLOCKER_ROLLBACK_UNVERIFIED", out)
        self.assertIn("Manual restore", out)
        self.assertTrue((self.tmp / "state" / tool.JOURNAL_NAME).exists())
        # every later command refuses until recover
        self.host.fail_restart_after = None
        code, out = self.run_tool("check", *self.identity_args())
        self.assertEqual((code, "INTERRUPTED" in out), (2, True), out)
        code, out = self.run_tool("recover", "--execute")
        self.assertEqual(code, 0, out)
        self.assert_unchanged()

    def test_a_write_interrupted_before_its_rename_is_recovered(self) -> None:
        """#2340 review: the tool's temporary file is cleaned up; an unrelated stray file still stops the restore."""
        tool.write_journal({"phase": "switching", "previous_dropins": self.before,
                            "previous_identity": [SOURCE, BUILD + "-docker"], "target_identity": [SOURCE, BUILD]})
        leftover = tool.temporary_for(self.dropins / tool.SWITCH_NAME)
        leftover.write_text(tool.switch_content()[:20])
        code, out = self.run_tool("recover", "--execute")
        self.assertEqual(code, 0, out)
        self.assertFalse(leftover.exists())
        self.assert_unchanged()
        # an unrelated file is not the tool's: the restore refuses to call that state «previous»
        tool.write_journal({"phase": "switching", "previous_dropins": self.before,
                            "previous_identity": [SOURCE, BUILD + "-docker"], "target_identity": [SOURCE, BUILD]})
        (self.dropins / "99-unrelated.conf").write_text("[Service]\n")
        code, out = self.run_tool("recover", "--execute")
        self.assertEqual(code, 4, out)
        self.assertTrue((self.dropins / "99-unrelated.conf").exists())

    def test_interrupted_transition_is_refused_then_recovered(self) -> None:
        # a crash after the drop-in was written and the gateway restarted, before the verification finished
        tool.write_journal({"phase": "switching", "previous_dropins": self.before,
                            "previous_identity": [SOURCE, BUILD + "-docker"], "target_identity": [SOURCE, BUILD]})
        (self.dropins / tool.SWITCH_NAME).write_text(tool.switch_content())
        self.host.systemctl("daemon-reload")
        self.host.systemctl("restart", tool.UNIT)
        for command in (["check", *self.identity_args()], ["switch", *self.identity_args(), "--execute"],
                        ["rollback", "--execute"]):
            code, out = self.run_tool(*command)
            self.assertEqual((code, "INTERRUPTED" in out), (2, True), f"{command}: {out}")
        code, out = self.run_tool("recover")
        self.assertEqual((code, "DRY_RUN" in out), (0, True), out)
        self.assertTrue((self.dropins / tool.SWITCH_NAME).exists())
        code, out = self.run_tool("recover", "--execute")
        self.assertEqual(code, 0, out)
        self.assertIn("RECOVERED_TO_PREVIOUS", out)
        self.assert_unchanged()


class StaticContractTests(unittest.TestCase):
    def test_fixed_upstreams_and_no_free_inputs(self) -> None:
        self.assertEqual(tool.PREVIOUS_UPSTREAM, "http://172.18.48.66:3000/")
        self.assertEqual(tool.TARGET_UPSTREAM, "http://127.0.0.1:3105/")
        self.assertEqual(tool.DROPIN_DIR, Path("/etc/systemd/system/nexolab-lan-gateway.service.d"))
        self.assertEqual(tool.STAGE1_ENV["NEXOLAB_LAN_GATEWAY_API"], "http://172.18.48.66:8082/")
        self.assertIn("Environment=NEXOLAB_LAN_GATEWAY_DASHBOARD=http://127.0.0.1:3105/", tool.switch_content())
        # the managed drop-in sets nothing but the dashboard upstream
        self.assertEqual(list(tool.parse_environment(tool.switch_content())), ["NEXOLAB_LAN_GATEWAY_DASHBOARD"])
        # the real Stage 1 drop-in of the repository is what the tool expects as the previous state
        stage1 = (ROOT / "docs/operations/network/nexolab-lan-gateway-stage1-compat.conf").read_text()
        self.assertTrue(tool.stage1_matches(stage1))
        source = TOOL.read_text(encoding="utf-8")
        # no other command than systemctl daemon-reload/restart/show; nothing is stopped, disabled or deleted wholesale
        for forbidden in ('["tailscale"', '["docker"', '"stop"', '"disable"', '"mask"', "rmtree", "shell=True",
                          "os.system", "subprocess.Popen"):
            self.assertFalse(forbidden in source, forbidden)
        # the only subprocess is systemctl
        self.assertEqual(__import__("re").findall(r"subprocess\.run\(\[\"([a-z]+)\"", source), ["systemctl"])
        # systemctl is called for `show` and, in one place, for the fixed daemon-reload and restart of the gateway
        self.assertEqual(sorted(set(__import__("re").findall(r'systemctl\("([a-z-]+)"', source))), ["show"])
        self.assertIn('for args in (("daemon-reload",), ("restart", UNIT)):', source)
        self.assertEqual(source.count("host.systemctl(*args)"), 1)
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(SystemExit):
            tool.main(["switch", "--upstream", "http://example.org/"])

    def test_refuses_without_exact_identity_arguments(self) -> None:
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = tool.main(["check", "--artifact-sha256", "abc", "--expect-source", SOURCE,
                              "--expect-build", BUILD], host=tool.Host())
        self.assertEqual(code, 2)
        self.assertIn("REFUSED", output.getvalue())


if __name__ == "__main__":
    unittest.main()
