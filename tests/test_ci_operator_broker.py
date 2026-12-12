"""Operator Broker contract (#1758): real Unix socket, kernel peer credentials, fixed ops.

The broker runs unprivileged here in its test mode (refused as root), with test-only
operations loaded from docs/operations/operator-broker/broker-test-ops.py.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BROKER_DIR = ROOT / "docs" / "operations" / "operator-broker"
BROKER = BROKER_DIR / "nexolab-operator-broker.py"
CLIENT = BROKER_DIR / "nexolab-operator.py"
TEST_OPS = BROKER_DIR / "broker-test-ops.py"
INSTALLER = BROKER_DIR / "install-operator-broker.sh"
SERVICE = BROKER_DIR / "nexolab-operator-broker.service"
SOCKET_UNIT = BROKER_DIR / "nexolab-operator-broker.socket"


def load(path: Path, name: str):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


sys.dont_write_bytecode = True
broker_module = load(BROKER, "nexolab_operator_broker")
client_module = load(CLIENT, "nexolab_operator_client")


class RunningBroker:
    def __init__(self, allowed_uid: int | None = None) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="nxbroker-"))
        os.chmod(self.tmp, 0o700)
        self.install = self.tmp / "install"
        self.install.mkdir(mode=0o755)
        shutil.copy2(BROKER, self.install / BROKER.name)
        os.chmod(self.install / BROKER.name, 0o755)
        self.state = self.tmp / "state"
        (self.state / "approvals").mkdir(parents=True, mode=0o700)
        self.socket = str(self.tmp / "broker.sock")
        self.uid = os.getuid() if allowed_uid is None else allowed_uid
        self.start()

    def start(self) -> None:
        uid = self.uid
        self.proc = subprocess.Popen(
            [sys.executable, "-I", "-B", str(self.install / BROKER.name), "serve", "--allowed-uids", str(uid),
             "--install-dir", str(self.install), "--state-root", str(self.state), "--test-socket", self.socket,
             "--test-ops", str(TEST_OPS)],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        deadline = time.time() + 15
        while not os.path.exists(self.socket):
            if self.proc.poll() is not None or time.time() > deadline:
                raise AssertionError(f"broker did not start: {self.proc.stdout.read()}")
            time.sleep(0.05)

    def raw(self, request: dict | bytes) -> dict:
        payload = request if isinstance(request, bytes) else json.dumps(request).encode() + b"\n"
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
            sock.settimeout(30)
            sock.connect(self.socket)
            sock.sendall(payload)
            sock.shutdown(socket.SHUT_WR)
            data = b""
            while chunk := sock.recv(65536):
                data += chunk
        return json.loads(data)

    def call(self, op: str, args: dict | None = None, **extra) -> dict:
        return client_module.call(op, args or {}, path=self.socket, timeout=30, **extra)

    def grant(self, profile: str, *, days: float = 1, switches: int = 2, mode: int = 0o600,
              issued: float | None = None) -> Path:
        """Stands in for the root-only `grant` CLI (#1881)."""
        grants = self.state / "grants"
        grants.mkdir(mode=0o700, exist_ok=True)
        now = time.time() if issued is None else issued
        path = grants / f"{profile}.json"
        path.write_text(json.dumps({"grant_id": uuid.uuid4().hex, "profile": profile, "issued_at": now,
                                    "expires_at": now + days * 86400, "max_switches_per_day": switches,
                                    "granted_by": "owner", "reason": "test"}))
        os.chmod(path, mode)
        return path

    def approve(self, op: str, args: dict, *, ttl: float = 600, mode: int = 0o600) -> str:
        approval_id = uuid.uuid4().hex
        path = self.state / "approvals" / f"{approval_id}.json"
        path.write_text(json.dumps({"approval_id": approval_id, "op": op, "args": args,
                                    "expires_at": time.time() + ttl, "approved_by": "owner"}))
        os.chmod(path, mode)
        return approval_id

    def restart(self) -> None:
        """Stops and starts the broker on the same state (as an upgrade does); the audit chain is kept."""
        self.proc.terminate()
        try:
            self.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        if self.proc.stdout is not None:
            self.proc.stdout.close()
        if os.path.exists(self.socket):
            os.unlink(self.socket)
        self.start()

    def close(self) -> None:
        self.proc.terminate()
        try:
            self.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        if self.proc.stdout is not None:
            self.proc.stdout.close()
        shutil.rmtree(self.tmp, ignore_errors=True)


def request(op: str, args: dict | None = None, **fields) -> dict:
    body = {"v": 1, "op": op, "args": args or {}, "request_id": str(uuid.uuid4()), "ts": time.time()}
    body.update(fields)
    return body


class BrokerSocketTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.broker = RunningBroker()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.broker.close()

    def test_authorized_peer_runs_fixed_operation_with_receipt(self) -> None:
        response = self.broker.call("test.echo", {"word": "hello"})
        self.assertTrue(response["ok"], response)
        self.assertEqual(response["result"]["steps"][0]["output"].strip(), "hello")
        self.assertRegex(response["receipt"]["hash"], r"^[0-9a-f]{64}$")

    def test_list_describes_every_operation(self) -> None:
        listed = {o["op"]: o for o in self.broker.call("broker.list")["result"]["operations"]}
        self.assertIn("wifi.diagnose", listed)
        self.assertEqual(listed["service.recover"]["kind"], "recover")
        self.assertTrue(all(o["kind"] in ("read", "recover", "approved") for o in listed.values()))

    def test_unknown_operation_and_shell_like_names_are_rejected(self) -> None:
        for op in ("system.exec", "shell.run", "docker.exec"):
            self.assertEqual(self.broker.call(op)["error"], "unknown_operation")
        for op in ("../etc", "test.echo;id", "TEST.ECHO", "a", "x.y.z.w"):
            self.assertEqual(self.broker.call(op)["error"], "invalid_request")

    def test_extra_missing_and_mistyped_arguments_are_rejected(self) -> None:
        self.assertEqual(self.broker.call("test.echo", {"word": "a", "flag": "x"})["error"], "unexpected_argument")
        self.assertEqual(self.broker.call("test.echo", {})["error"], "missing_argument")
        self.assertEqual(self.broker.call("test.sleep", {"seconds": True})["error"], "invalid_argument")
        self.assertEqual(self.broker.call("test.sleep", {"seconds": "1"})["error"], "invalid_argument")
        self.assertEqual(self.broker.call("test.sleep", {"seconds": 99})["error"], "invalid_argument")

    def test_injection_and_traversal_values_never_reach_a_command(self) -> None:
        for word in ("../../etc/passwd", "a;id", "$(id)", "-rf", "a b", "`id`", "a\nb", "/etc/shadow", ""):
            self.assertEqual(self.broker.call("test.echo", {"word": word})["error"], "invalid_argument", word)
        for name in ("../x", "-v", "a;id", "$(id)", "a/b", "x" * 80):
            self.assertEqual(self.broker.call("docker.logs", {"name": name})["error"], "invalid_argument", name)
        self.assertEqual(self.broker.call("logs.unit", {"unit": "nexolab-gitlab-sync.service"})["error"],
                         "invalid_argument")
        self.assertEqual(self.broker.call("logs.unit", {"unit": "../../x.service"})["error"], "invalid_argument")

    def test_replay_and_stale_requests_are_rejected(self) -> None:
        body = request("test.echo", {"word": "once"})
        self.assertTrue(self.broker.raw(body)["ok"])
        self.assertEqual(self.broker.raw(body)["error"], "replay")
        self.assertEqual(self.broker.raw(request("test.echo", {"word": "old"}, ts=time.time() - 600))["error"],
                         "stale_request")
        self.assertEqual(self.broker.raw(request("test.echo", {"word": "x"}, request_id="1"))["error"],
                         "invalid_request")

    def test_malformed_and_oversized_requests(self) -> None:
        self.assertEqual(self.broker.raw(b"not json\n")["error"], "invalid_request")
        self.assertEqual(self.broker.raw(b"[1,2]\n")["error"], "invalid_request")
        self.assertEqual(self.broker.raw(request("test.echo", {"word": "x"}, v=2))["error"], "unsupported_protocol")
        self.assertEqual(self.broker.raw(request("test.echo", {"word": "x"}, cmd="id"))["error"], "invalid_request")
        big = json.dumps(request("test.echo", {"word": "x" * 5000})).encode() + b"\n"
        self.assertEqual(self.broker.raw(big)["error"], "request_too_large")

    def test_sensitive_output_is_redacted(self) -> None:
        response = self.broker.call("test.secret")
        text = json.dumps(response)
        for leaked in ("hunter2", "supersecretpsk", "abcdefghijklmnop123", "pg-pass-123", "MIIBVgIBADANBgkqh",
                       "c2lnbmF0dXJlMTIzNDU", "kAbCdEf123"):
            self.assertNotIn(leaked, text)
        self.assertIn("harmless line sha256=4f2a", text)

    def test_timeout_and_output_cap(self) -> None:
        slow = self.broker.call("test.sleep", {"seconds": 5})
        self.assertTrue(slow["result"]["steps"][0]["timed_out"])
        big = self.broker.call("test.big")["result"]["steps"][0]
        self.assertTrue(big["truncated"])
        self.assertLessEqual(len(big["output"]), broker_module.MAX_OUTPUT_BYTES)

    def test_concurrent_mutation_is_rejected(self) -> None:
        results: list[dict] = []
        first = threading.Thread(target=lambda: results.append(self.broker.call("test.mutate", {"hold": 2})))
        first.start()
        time.sleep(0.5)
        second = self.broker.call("test.mutate", {"hold": 0})
        first.join()
        self.assertEqual(second["error"], "busy")
        self.assertTrue(results[0]["ok"])

    def test_approval_is_required_exact_and_single_use(self) -> None:
        self.assertEqual(self.broker.call("test.approved", {"target": "wifi"})["error"], "approval_required")
        wrong = self.broker.approve("test.approved", {"target": "other"})
        self.assertEqual(self.broker.call("test.approved", {"target": "wifi"}, approval_id=wrong)["error"],
                         "approval_mismatch")
        expired = self.broker.approve("test.approved", {"target": "wifi"}, ttl=-1)
        self.assertEqual(self.broker.call("test.approved", {"target": "wifi"}, approval_id=expired)["error"],
                         "approval_expired")
        loose = self.broker.approve("test.approved", {"target": "wifi"}, mode=0o644)
        self.assertEqual(self.broker.call("test.approved", {"target": "wifi"}, approval_id=loose)["error"],
                         "approval_invalid")
        writable = self.broker.approve("test.approved", {"target": "wifi"}, mode=0o622)
        self.assertEqual(self.broker.call("test.approved", {"target": "wifi"}, approval_id=writable)["error"],
                         "approval_invalid")
        good = self.broker.approve("test.approved", {"target": "wifi"})
        first = self.broker.call("test.approved", {"target": "wifi"}, approval_id=good)
        self.assertTrue(first["ok"], first)
        self.assertEqual(self.broker.call("test.approved", {"target": "wifi"}, approval_id=good)["error"],
                         "approval_invalid")

    def test_symlinked_approval_is_rejected(self) -> None:
        target = self.broker.approve("test.approved", {"target": "link"})
        link_id = uuid.uuid4().hex
        os.symlink(self.broker.state / "approvals" / f"{target}.json",
                   self.broker.state / "approvals" / f"{link_id}.json")
        self.assertEqual(self.broker.call("test.approved", {"target": "link"}, approval_id=link_id)["error"],
                         "approval_invalid")

    def test_audit_chain_records_accepted_and_rejected_requests(self) -> None:
        self.broker.call("test.echo", {"word": "audit"})
        self.broker.call("nope.nope")
        log = self.broker.state / "audit.jsonl"
        ok, count, _last = broker_module.verify_audit(log)
        self.assertTrue(ok)
        entries = [json.loads(line) for line in log.read_text().splitlines()]
        self.assertGreaterEqual(count, 2)
        self.assertEqual({e["status"] for e in entries} >= {"ok", "rejected"}, True)
        self.assertTrue(all(e["peer_uid"] == os.getuid() for e in entries))
        tampered = log.read_text().replace('"word":"audit"', '"word":"other"')
        forged = self.broker.state / "forged.jsonl"
        forged.write_text(tampered)
        self.assertFalse(broker_module.verify_audit(forged)[0])


class BrokerTrustTests(unittest.TestCase):
    def test_unauthorized_peer_uid_is_rejected_and_audited(self) -> None:
        broker = RunningBroker(allowed_uid=os.getuid() + 4242)
        try:
            response = broker.call("test.echo", {"word": "x"})
            self.assertEqual(response["error"], "unauthorized_peer")
            entry = json.loads((broker.state / "audit.jsonl").read_text().splitlines()[-1])
            self.assertEqual((entry["status"], entry["error"]), ("rejected", "unauthorized_peer"))
        finally:
            broker.close()

    def _refuses(self, mutate) -> str:
        tmp = Path(tempfile.mkdtemp(prefix="nxbroker-trust-"))
        try:
            os.chmod(tmp, 0o700)
            install = tmp / "install"
            install.mkdir(mode=0o755)
            target = install / BROKER.name
            shutil.copy2(BROKER, target)
            os.chmod(target, 0o755)
            mutate(install, target)
            out = subprocess.run(
                [sys.executable, "-I", "-B", str(target), "serve", "--allowed-uids", str(os.getuid()),
                 "--install-dir", str(install), "--state-root", str(tmp), "--test-socket", str(tmp / "s.sock"),
                 "--test-ops", str(TEST_OPS)], capture_output=True, text=True, timeout=20)
            self.assertEqual(out.returncode, 78, out.stderr)
            return out.stderr
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_refuses_mutable_broker_file(self) -> None:
        self.assertIn("untrusted_handler", self._refuses(lambda _i, t: os.chmod(t, 0o777)))

    def test_refuses_mutable_install_dir_and_handlers(self) -> None:
        self.assertIn("untrusted_handler", self._refuses(lambda i, _t: os.chmod(i, 0o777)))

        def writable_handler(install: Path, _t: Path) -> None:
            (install / "handlers").mkdir(mode=0o755)
            handler = install / "handlers" / "x.sh"
            handler.write_text("true\n")
            os.chmod(handler, 0o666)
        self.assertIn("untrusted_handler", self._refuses(writable_handler))

    def test_refuses_symlinked_handler(self) -> None:
        def symlinked(install: Path, _t: Path) -> None:
            os.symlink("/bin/true", install / "handler")
        self.assertIn("untrusted_handler", self._refuses(symlinked))

    def test_test_options_require_test_socket(self) -> None:
        out = subprocess.run([sys.executable, "-I", "-B", str(BROKER), "serve", "--allowed-uids", "1",
                              "--test-ops", str(TEST_OPS)], capture_output=True, text=True, timeout=20)
        self.assertNotEqual(out.returncode, 0)

    def test_serve_without_systemd_socket_refuses(self) -> None:
        tmp = Path(tempfile.mkdtemp(prefix="nxbroker-nosock-"))
        try:
            os.chmod(tmp, 0o700)
            target = tmp / BROKER.name
            shutil.copy2(BROKER, target)
            os.chmod(target, 0o755)
            env = {k: v for k, v in os.environ.items() if not k.startswith("LISTEN_")}
            env["NEXOLAB_OPERATOR_ALLOWED_UIDS"] = str(os.getuid())
            out = subprocess.run([sys.executable, "-I", "-B", str(target), "serve", "--install-dir", str(tmp)],
                                 capture_output=True, text=True, timeout=20, env=env)
            self.assertEqual(out.returncode, 78)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_approve_is_root_only(self) -> None:
        if os.geteuid() == 0:
            self.skipTest("runs as root")
        out = subprocess.run([sys.executable, "-I", "-B", str(BROKER), "approve", "--op", "service.recover"],
                             capture_output=True, text=True, timeout=20)
        self.assertEqual(out.returncode, 77)


class FakeDocker:
    """Fake runner: a host with NEXOLAB and foreign workloads (#1769)."""

    PS_SCOPE = "\n".join([
        "nexolab-central-dashboard-1\tnexolab-central\tnexolab/dashboard:issue-1643-7db6e1a8-arm64",
        "nexolab-edge-device-agent-1\tnexolab-edge\tnexolab/device-agent:quick-agent-1490",
        "nexolab-standalone-x\t\tnexolab/tool:1",
        "sellora-backend-1\tsellora\tsellora/backend:latest",
        "nexolab-impostor-1\tsellora\tsellora/backend:latest",
    ])

    def __init__(self) -> None:
        self.calls: list[list[str]] = []

    def __call__(self, argv, _timeout):
        self.calls.append(argv)
        joined = " ".join(argv)
        if argv[:2] == ["docker", "ps"] and "com.docker.compose.project" in joined:
            out = self.PS_SCOPE
        elif argv[:2] == ["docker", "ps"] and "{{.Networks}}" in joined:
            out = "nexolab-central-dashboard-1\tnexolab-central\nsellora-backend-1\tsellora_default"
        elif argv[:2] == ["docker", "ps"]:
            out = ("nexolab-central-dashboard-1\timg\trunning\tUp\t\tnexolab-central\n"
                   "sellora-backend-1\tsellora/backend\trunning\tUp\t\tsellora_default")
        elif argv[:3] == ["docker", "network", "ls"]:
            out = "nexolab-central\tbridge\tlocal\tid1\nsellora_default\tbridge\tlocal\tid2\nbridge\tbridge\tlocal\tid3"
        elif argv[:3] == ["docker", "image", "ls"]:
            out = ("nexolab/dashboard:issue-1643-7db6e1a8-arm64\tsha256:a\t<none>\t1 day\t1GB\n"
                   "sellora/backend:latest\tsha256:b\t<none>\t1 day\t1GB\n"
                   "postgres:16\tsha256:c\t<none>\t1 day\t1GB")
        else:
            out = "ok"
        return broker_module.RunResult(0, out, False, False)


class BrokerNexolabScopeTests(unittest.TestCase):
    def fake(self):
        runner = FakeDocker()
        return type("B", (), {"runner": staticmethod(runner)})(), runner

    def test_only_nexolab_containers_are_visible(self) -> None:
        broker, _ = self.fake()
        self.assertEqual(broker_module.container_names(broker),
                         {"nexolab-central-dashboard-1", "nexolab-edge-device-agent-1", "nexolab-standalone-x"})
        out = broker_module.op_docker_containers(broker, {})["steps"][0]["output"]
        self.assertIn("nexolab-central-dashboard-1", out)
        self.assertNotIn("sellora", out)

    def test_foreign_container_metadata_and_logs_are_refused_before_any_call(self) -> None:
        for op in (broker_module.op_docker_logs, broker_module.op_docker_container):
            for name in ("sellora-backend-1", "nexolab-impostor-1", "does-not-exist"):
                broker, runner = self.fake()
                with self.assertRaises(broker_module.Rejected) as ctx:
                    op(broker, {"name": name, "lines": 10, "since_minutes": 5})
                self.assertEqual(ctx.exception.code, "unknown_container")
                self.assertFalse([c for c in runner.calls if c[:2] in (["docker", "logs"], ["docker", "inspect"])])

    def test_nexolab_container_logs_are_allowed(self) -> None:
        broker, runner = self.fake()
        broker_module.op_docker_logs(broker, {"name": "nexolab-central-dashboard-1", "lines": 10, "since_minutes": 5})
        self.assertIn(["docker", "logs", "--timestamps", "--tail", "10", "--since", "5m", "--",
                       "nexolab-central-dashboard-1"], runner.calls)

    def test_networks_and_images_are_scoped(self) -> None:
        broker, _ = self.fake()
        nets = broker_module.op_docker_networks(broker, {})["steps"]
        self.assertEqual(nets[0]["output"], "nexolab-central\tbridge\tlocal\tid1")
        self.assertNotIn("sellora", nets[1]["output"])
        images = broker_module.op_docker_images(broker, {})["steps"]
        self.assertIn("nexolab/dashboard", images[0]["output"])
        self.assertNotIn("sellora", images[0]["output"])
        self.assertNotIn("postgres:16", images[0]["output"])
        self.assertNotIn("sellora", images[1]["output"])


class InventorySanitizingTests(unittest.TestCase):
    REPORT = "\n".join([
        "NEXOLAB storage inventory, read-only",
        "===== Filesystems =====", "/dev/sda2 234G 199G 23G 90% /",
        "===== Commander workspaces =====", "5.5G /home/nexolab/commander-workspaces/unified-update-c296",
        "2.3G /home/nexolab/commander-workspaces/sellora-design",
        "===== Git state of operator checkouts (in-use and unpushed work is PROTECTED) =====",
        "/home/nexolab/commander-workspaces/sellora-design branch=secret-feature",
        "===== Directories in use by running processes (PROTECTED) =====", "123 /x node --token=abc",
        "===== PostgreSQL database and largest relations (read-only queries) =====", "telemetry_samples 22 GB",
        "===== Cleanup candidates (estimates only; nothing deleted) =====",
        "M5 CLEAN 883MiB regenerable caches in /home/nexolab/commander-workspaces/sellora-design:",
        "M4 PROTECTED sha256:aa (used by a container)",
    ])

    def test_only_allow_listed_sections_leave_and_foreign_workspaces_are_masked(self) -> None:
        out = broker_module.sanitize_inventory(self.REPORT)
        self.assertIn("/dev/sda2", out)
        self.assertIn("commander-workspaces/unified-update-c296", out)
        self.assertIn("M4 PROTECTED", out)
        for hidden in ("sellora", "secret-feature", "--token", "telemetry_samples", "Git state"):
            self.assertNotIn(hidden, out)
        self.assertIn("<non-nexolab-workspace>", out)

    def test_raw_report_is_root_only(self) -> None:
        source = BROKER.read_text()
        self.assertIn("os.chmod(report, 0o600)", source)
        self.assertNotIn("report_group", source)


class InstallerContractTests(unittest.TestCase):
    def test_owner_root_and_dev_boundaries(self) -> None:
        text = INSTALLER.read_text()
        self.assertIn('[[ "$owner" == "DENIED_FS EACCES" ]]', text)
        self.assertIn('[[ "$root" == "False unauthorized_peer"* ]]', text)
        self.assertIn('[[ "$dev" == "True None"* ]]', text)
        dev_call = text[text.index("dev) #"):text.index("esac", text.index("dev) #"))]
        for prop in ("NoNewPrivileges=yes", "PrivateDevices=yes", "ProtectSystem=strict", "-/run/docker.sock"):
            self.assertIn(prop, dev_call)
        self.assertNotIn("SocketMode=0666", SOCKET_UNIT.read_text())

    def test_staging_and_rollback_are_global_and_verified(self) -> None:
        text = INSTALLER.read_text()
        self.assertNotIn("local src=\"${1:?payload directory required}\" stage", text)
        self.assertIn("trap cleanup_stage EXIT", text)
        self.assertIn("ROLLBACK_VERIFIED", text)
        self.assertIn("HARD_BLOCKER_ROLLBACK_INCOMPLETE", text)
        self.assertIn("socket not enabled", text)
        self.assertIn("-m 0700 /var/lib/nexolab-operator /var/lib/nexolab-operator/reports", text)

    def test_installer_client_reports_kernel_denial_at_the_socket_file(self) -> None:
        text = INSTALLER.read_text()
        client = text[text.index("CLIENT='") + len("CLIENT='"):text.index("'\nclient()")]
        broker = RunningBroker()
        try:
            os.chmod(broker.socket, 0o000)  # stands in for "not in the socket group"
            out = subprocess.run([sys.executable, "-I", "-c", client, "broker.list", broker.socket],
                                 capture_output=True, text=True, timeout=30)
            if os.geteuid() == 0:
                self.skipTest("root bypasses file permissions")
            self.assertEqual(out.stdout.strip(), "DENIED_FS EACCES", out.stderr)
            os.chmod(broker.socket, 0o600)
            out = subprocess.run([sys.executable, "-I", "-c", client, "broker.list", broker.socket],
                                 capture_output=True, text=True, timeout=30)
            self.assertTrue(out.stdout.startswith("True None"), out.stdout + out.stderr)
        finally:
            broker.close()


class BrokerV11Tests(unittest.TestCase):
    """#1758 v1.1: redaction boundaries, log tails, Phase 0 model, approved handlers."""

    def test_redaction_never_crosses_lines_and_keeps_flags(self) -> None:
        text = ("802-11-wireless-security.key-mgmt:      wpa-psk\n"
                "802-11-wireless-security.pmf:           0 (default)\n"
                "802-11-wireless-security.psk-flags:     0 (none)\n"
                "802-11-wireless-security.psk:           supersecret\n"
                "password=hunter2 next")
        out, _ = broker_module.redact(text)
        self.assertIn("802-11-wireless-security.pmf:           0 (default)", out)
        self.assertIn("psk-flags:     0 (none)", out)
        self.assertNotIn("supersecret", out)
        self.assertNotIn("hunter2", out)

    def test_run_can_keep_the_tail(self) -> None:
        script = "import sys\nfor i in range(20000): print(f'line {i}')"
        result = broker_module.run([sys.executable, "-c", script], 30, max_bytes=2000, keep="tail")
        self.assertTrue(result.truncated)
        self.assertIn("line 19999", result.output)
        self.assertNotIn("line 0\n", result.output)
        self.assertLessEqual(len(result.output), 2000)

    def test_env_values_only_for_safe_configuration_keys(self) -> None:
        env = broker_module.sanitize_env([
            "CENTRAL_MQTT_HOST=172.18.48.66", "CENTRAL_MQTT_PORT=1884", "MQTT_PASSWORD=x", "DATABASE_URL=postgresql://u:p@db/x",
            "NEXOLAB_SERVER_API_BASE_URL=http://telemetry-service:8082", "JWT_SECRET=abc", "PATH=/usr/bin",
            "SESSION_TOKEN_URL=http://secret", "NODE_ENV=production"])
        self.assertIn("CENTRAL_MQTT_HOST=172.18.48.66", env)
        self.assertIn("NEXOLAB_SERVER_API_BASE_URL=http://telemetry-service:8082", env)
        for hidden in ("MQTT_PASSWORD=<set>", "JWT_SECRET=<set>", "PATH=<set>", "SESSION_TOKEN_URL=<set>"):
            self.assertIn(hidden, env)
        self.assertIn("DATABASE_URL=postgresql://u:p@db/x", env)  # raw here; redact() strips the userinfo
        self.assertNotIn("p@db", broker_module.redact("\n".join(env))[0])

    def test_runtime_model_covers_only_nexolab_and_hides_secrets(self) -> None:
        import json as _json
        inspect = "\t".join(_json.dumps(v) for v in (
            "/nexolab-central-dashboard-1", "nexolab/dashboard:x", "sha256:aa", "unless-stopped", "nexolab-central",
            {"3000/tcp": [{"HostIp": "172.18.48.66", "HostPort": "3000"}]},
            {"nexolab-central": {"Aliases": ["dashboard"], "IPAddress": "172.20.0.5"}},
            [{"Type": "volume", "Name": "v1", "Destination": "/data", "RW": True}],
            ["NEXOLAB_SERVER_API_BASE_URL=http://telemetry-service:8082", "AUTH_SECRET=zzz"],
            {"com.docker.compose.project": "nexolab-central", "secret.label": "x"}, {"Test": ["CMD", "true"]}))

        class Fake(FakeDocker):
            def __call__(self, argv, _timeout, **_kw):
                if argv[:2] == ["docker", "inspect"]:
                    return broker_module.RunResult(0, inspect, False, False)
                if argv[:3] == ["docker", "network", "inspect"]:
                    return broker_module.RunResult(0, '"bridge"\t[{"Subnet":"172.20.0.0/16"}]\t{}', False, False)
                if argv[:3] == ["docker", "network", "ls"]:
                    return broker_module.RunResult(0, "nexolab-central\nsellora_default", False, False)
                return super().__call__(argv, _timeout)

        runner = Fake()
        broker = type("B", (), {"runner": staticmethod(runner)})()
        model = broker_module.op_docker_runtime_model(broker, {})
        names = [c["name"] for c in model["containers"]]
        self.assertNotIn("sellora-backend-1", " ".join(str(c) for c in runner.calls))
        self.assertTrue(all(n.startswith("nexolab-") for n in names))
        text = _json.dumps(model)
        self.assertNotIn("zzz", text)
        self.assertNotIn("secret.label", text)
        self.assertIn("AUTH_SECRET=<set>", text)
        self.assertEqual([n["name"] for n in model["networks"]], ["nexolab-central"])

    def test_cleanup_removes_only_untagged_unused_images_without_force(self) -> None:
        calls: list[list[str]] = []
        tagged, used, free = "sha256:" + "1" * 64, "sha256:" + "2" * 64, "sha256:" + "3" * 64

        def runner(argv, _timeout, **_kw):
            calls.append(argv)
            out = ""
            if argv[:3] == ["docker", "volume", "ls"]:
                out = "pgdata\nmqtt"
            elif argv[:2] == ["docker", "ps"]:
                out = "c1"
            elif argv[:2] == ["docker", "inspect"]:
                out = used
            elif argv[:2] == ["docker", "images"]:
                out = "\n".join((tagged, used, free))
            elif argv[:3] == ["docker", "image", "inspect"]:
                out = '["nexolab/dashboard:recovery-protected-arm64"]' if argv[-1] == tagged else "[]"
            return broker_module.RunResult(0, out, False, False)

        broker = type("B", (), {"runner": staticmethod(runner)})()
        result = broker_module.op_storage_cleanup_regenerable(broker, {})
        removals = [c for c in calls if c[:3] == ["docker", "image", "rm"]]
        self.assertEqual(removals, [["docker", "image", "rm", "--", free]])
        self.assertTrue(all("-f" not in c and "--force" not in c for c in removals))
        self.assertIn(["docker", "builder", "prune", "--force", "--filter", "until=168h"], calls)
        self.assertFalse([c for c in calls if "volume" in c and ("rm" in c or "prune" in c)])
        self.assertEqual(sorted(result["steps"][1]["skipped_protected"]), sorted([tagged, used]))

    def test_cleanup_stops_if_volume_set_changes(self) -> None:
        state = {"n": 0}

        def runner(argv, _timeout, **_kw):
            out = ""
            if argv[:3] == ["docker", "volume", "ls"]:
                state["n"] += 1
                out = "pgdata" if state["n"] == 1 else ""
            return broker_module.RunResult(0, out, False, False)

        broker = type("B", (), {"runner": staticmethod(runner)})()
        with self.assertRaises(broker_module.Rejected):
            broker_module.op_storage_cleanup_regenerable(broker, {})

    def test_retire_legacy_https_requires_the_prepared_only_unit(self) -> None:
        from unittest import mock
        with tempfile.TemporaryDirectory() as temp:
            unit = Path(temp) / "nexolab-external-frontend.service"
            unit.write_text("[Unit]\nDescription=real production unit\n")
            calls: list[list[str]] = []

            def runner(argv, _timeout, **_kw):
                calls.append(argv)
                out = f"FragmentPath={unit}\nActiveState=activating\nSubState=auto-restart" if argv[:2] == [
                    "systemctl", "show"] else ""
                return broker_module.RunResult(0, out, False, False)

            broker = type("B", (), {"runner": staticmethod(runner)})()
            with mock.patch.object(broker_module, "live_https_identity", return_value={"build_id": "b"}):
                with self.assertRaises(broker_module.Rejected):
                    broker_module.op_service_retire_legacy_https(broker, {})
                self.assertFalse([c for c in calls if c[:2] != ["systemctl", "show"]])
                unit.write_text("# PREPARED ONLY: not installed/enabled\n[Unit]\n")
                with mock.patch.object(broker_module.time, "sleep"):
                    result = broker_module.op_service_retire_legacy_https(broker, {})
            self.assertIn(["systemctl", "mask", "nexolab-external-frontend.service"], calls)
            self.assertIn(["systemctl", "disable", "--now", "nexolab-external-nginx.service"], calls)
            self.assertTrue(result["live_https_identity_unchanged"])


class BrokerV12Tests(unittest.TestCase):
    """#1775 v1.2: upgrade rollback, bound deployment, DR backup handlers, mask on /etc units."""

    def setUp(self) -> None:
        from unittest import mock
        self.mock = mock
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.inbox = self.root / "inbox"
        self.deploy = self.root / "deploy"
        self.home = self.root / "home"
        self.install = self.root / "lib"
        for path in (self.inbox, self.deploy, self.home, self.install / "handlers"):
            path.mkdir(parents=True)
        (self.install / "handlers" / "wp2c-stage2-frontend.py").write_text("# pinned tool\n")
        self.calls: list[list[str]] = []
        self.free = 64 * 2**30  # #2033: the prepare space check reads this
        patches = [mock.patch.object(broker_module, "DEPLOY_DIR", self.deploy),
                   mock.patch.object(broker_module, "inbox_dir", lambda _b: self.inbox),
                   mock.patch.object(broker_module, "deploy_account", lambda _b: ("nexolab", self.home, os.getgid())),
                   mock.patch.object(broker_module, "free_bytes", lambda _path="/": self.free)]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)
        self.addCleanup(self.temp.cleanup)

    def broker(self, exit_code: int = 0, output: str = "STAGE2_PREPARED\n") -> object:
        def runner(argv, _timeout, **_kw):
            self.calls.append(argv)
            return broker_module.RunResult(exit_code, output, False, False)
        return type("B", (), {"runner": staticmethod(runner), "install_dir": self.install,
                              "trusted_uid": os.getuid(), "allowed_uids": {1001}})()

    def artifact(self, data: bytes = b"zip-bytes") -> str:
        digest = hashlib.sha256(data).hexdigest()
        (self.inbox / f"{digest}.zip").write_bytes(data)
        return digest

    def args(self, phase: str, sha: str) -> dict:
        return {"phase": phase, "artifact_sha256": sha, "expect_current_source": "7db6e1a8" + "0" * 32,
                "expect_current_build": "CWBsCWWebOZGHa5YyWp18"}

    def test_prepare_stages_a_verified_copy_and_runs_the_pinned_tool_as_the_owner(self) -> None:
        sha = self.artifact()
        result = broker_module.op_deploy_lan_frontend(self.broker(), self.args("prepare", sha))
        self.assertTrue(result["ok"])
        self.assertEqual([s["step"] for s in result["steps"]], ["stage", "build", "preview", "check"])
        staged = self.deploy / f"{sha}.zip"
        self.assertEqual(staged.read_bytes(), b"zip-bytes")
        self.assertEqual(oct(staged.stat().st_mode & 0o777), "0o640")
        for call in self.calls:
            self.assertEqual(call[:6], ["systemd-run", "--quiet", "--wait", "--pipe", "--collect", "--uid=nexolab"])
            self.assertIn("NoNewPrivileges=yes", call)
            self.assertIn(str(self.install / "handlers" / "wp2c-stage2-frontend.py"), call)
        stage_call = self.calls[0]
        self.assertEqual(stage_call[stage_call.index("--artifact-zip") + 1], str(staged))
        self.assertIn(sha, stage_call)
        self.assertIn("CWBsCWWebOZGHa5YyWp18", self.calls[1])
        self.assertFalse(result["production_changed"])

    def test_artifact_bytes_must_match_the_approved_hash(self) -> None:
        sha = hashlib.sha256(b"approved").hexdigest()
        (self.inbox / f"{sha}.zip").write_bytes(b"swapped by the dev account")
        with self.assertRaises(broker_module.Rejected) as ctx:
            broker_module.op_deploy_lan_frontend(self.broker(), self.args("prepare", sha))
        self.assertEqual(ctx.exception.code, "approval_mismatch")
        self.assertEqual(self.calls, [])
        self.assertEqual(list(self.deploy.iterdir()), [])

    def test_symlinked_artifact_is_refused(self) -> None:
        real = self.root / "elsewhere.zip"
        real.write_bytes(b"x")
        sha = hashlib.sha256(b"x").hexdigest()
        (self.inbox / f"{sha}.zip").symlink_to(real)
        with self.assertRaises(broker_module.Rejected):
            broker_module.op_deploy_lan_frontend(self.broker(), self.args("prepare", sha))
        self.assertEqual(self.calls, [])

    def test_workspace_staged_with_another_artifact_is_refused(self) -> None:
        sha = self.artifact()
        workspace = self.home / broker_module.STAGE2_WORKSPACE
        workspace.mkdir(parents=True)
        (workspace / "stage.json").write_text(json.dumps({"zip_sha256": "f" * 64}))
        # #1898: prepare archives only a verified live workspace; without a GREEN execute report it refuses.
        for phase, code in (("prepare", "precondition_failed"), ("execute", "approval_mismatch")):
            with self.assertRaises(broker_module.Rejected) as ctx:
                broker_module.op_deploy_lan_frontend(self.broker(), self.args(phase, sha))
            self.assertEqual(ctx.exception.code, code)
        self.assertEqual(self.calls, [])
        self.assertTrue((workspace / "stage.json").exists())

    # ------------------------------------------------------------------ #1898 automatic Stage 2 archive
    LIVE_SOURCE = "7db6e1a8" + "0" * 32
    LIVE_BUILD = "CWBsCWWebOZGHa5YyWp18"

    def live_workspace(self, reports: dict[str, dict]) -> Path:
        workspace = self.home / broker_module.STAGE2_WORKSPACE
        (workspace / "reports").mkdir(parents=True)
        (workspace / "stage.json").write_text(json.dumps({"zip_sha256": "f" * 64}))
        for name, body in reports.items():
            (workspace / "reports" / name).write_text(json.dumps(body))
        return workspace

    def green(self, source: str | None = None, build: str | None = None) -> dict:
        return {"outcome": "STAGE2_FRONTEND_GREEN",
                "candidate": {"source": source or self.LIVE_SOURCE, "build_id": build or self.LIVE_BUILD},
                "rollback": {"image_id": "sha256:" + "a" * 64}}

    def moving_broker(self, fail_step: str | None = None) -> object:
        def runner(argv, _timeout, **_kw):
            self.calls.append(argv)
            if "/usr/bin/mv" in argv:
                src, dst = argv[-2], argv[-1]
                self.assertEqual(argv[argv.index("/usr/bin/mv"):-2], ["/usr/bin/mv", "-n", "-T", "--"])
                os.rename(src, dst)
                return broker_module.RunResult(0, "", False, False)
            if "/usr/bin/rm" in argv:
                self.assertEqual(argv[argv.index("/usr/bin/rm"):-1], ["/usr/bin/rm", "-r", "--one-file-system", "--"])
                shutil.rmtree(argv[-1])
                return broker_module.RunResult(0, "", False, False)
            if fail_step == "stage" and "stage" in argv:
                # the handler created a partial workspace, then its disk-reserve gate failed
                (self.home / broker_module.STAGE2_WORKSPACE).mkdir(parents=True)
                (self.home / broker_module.STAGE2_WORKSPACE / "partial").write_text("x")
                return broker_module.RunResult(2, "STOP DISK_RESERVE\n", False, False)
            if fail_step and fail_step in argv:
                return broker_module.RunResult(2, "STOP FAILED\n", False, False)
            if "stage" in argv:
                (self.home / broker_module.STAGE2_WORKSPACE).mkdir(parents=True, exist_ok=True)
                (self.home / broker_module.STAGE2_WORKSPACE / "stage.json").write_text(
                    json.dumps({"zip_sha256": argv[argv.index("--expect-zip-sha256") + 1]}))
                # the verified copy of the ZIP contents (regenerable) and the tool's reports (evidence)
                (self.home / broker_module.STAGE2_WORKSPACE / "artifact").mkdir(exist_ok=True)
                (self.home / broker_module.STAGE2_WORKSPACE / "artifact" / "frontend-runtime.tar.gz").write_text("x")
                (self.home / broker_module.STAGE2_WORKSPACE / "reports").mkdir(exist_ok=True)
                (self.home / broker_module.STAGE2_WORKSPACE / "reports" / "stage-1.json").write_text("{}")
            if "build" in argv:
                (self.home / broker_module.STAGE2_WORKSPACE / "build.json").write_text("{}")
            return broker_module.RunResult(0, "STAGE2_PREPARED\n", False, False)
        return type("B", (), {"runner": staticmethod(runner), "install_dir": self.install,
                              "trusted_uid": os.getuid(), "allowed_uids": {1001}})()

    def test_prepare_archives_the_verified_live_workspace_and_stages_the_new_release(self) -> None:
        sha = self.artifact()
        workspace = self.live_workspace({"execute-20261127T150000000000Z.json": self.green()})
        result = broker_module.op_deploy_lan_frontend(self.moving_broker(), self.args("prepare", sha))
        self.assertTrue(result["ok"])
        archived = result["archived_workspace"]["archived_to"]
        self.assertRegex(archived, r"^nexolab-wp2c-stage2-7db6e1a8-archived-\d{8}T\d{6}Z$")
        target = workspace.parent / archived
        self.assertTrue((target / "stage.json").exists())
        self.assertTrue((target / "reports" / "execute-20261127T150000000000Z.json").exists())
        self.assertEqual(json.loads((workspace / "stage.json").read_text())["zip_sha256"], sha)  # new release only
        self.assertNotIn("restore", result["archived_workspace"])
        self.assertTrue(broker_module.ARCHIVED_STAGE_WORKSPACE.match(str(target / "reports" / "x.json")))
        mv_calls = [c for c in self.calls if "/usr/bin/mv" in c]
        self.assertEqual(len(mv_calls), 1)
        self.assertEqual(mv_calls[0][:6], ["systemd-run", "--quiet", "--wait", "--pipe", "--collect", "--uid=nexolab"])
        self.assertFalse([c for c in self.calls if "/usr/bin/rm" in c])
        steps = [s["step"] for s in result["steps"]]
        self.assertEqual(steps, ["stage", "build", "preview", "check"])
        self.assertFalse(result["production_changed"])

    def test_prepare_refuses_to_archive_an_unverified_rolled_back_or_other_identity_workspace(self) -> None:
        sha = self.artifact()
        cases = {
            "unfinished prepare": {},
            "rolled back": {"execute-20261127T150000000000Z.json": self.green(),
                            "rollback-20261127T160000000000Z.json": {"outcome": "STAGE2_ROLLED_BACK_VERIFIED"}},
            "failed execute": {"execute-20261127T150000000000Z.json": {**self.green(), "outcome": "STOP"}},
            "other identity": {"execute-20261127T150000000000Z.json": self.green(source="c5bb48a1" + "0" * 32)},
            "other build": {"execute-20261127T150000000000Z.json": self.green(build="OtherBuild12345")},
        }
        for label, reports in cases.items():
            with self.subTest(label):
                workspace = self.live_workspace(reports)
                with self.assertRaises(broker_module.Rejected) as ctx:
                    broker_module.op_deploy_lan_frontend(self.moving_broker(), self.args("prepare", sha))
                self.assertEqual(ctx.exception.code, "precondition_failed")
                self.assertTrue((workspace / "stage.json").exists())
                self.assertEqual(self.calls, [])
                shutil.rmtree(workspace)

    def test_execute_and_rollback_never_archive(self) -> None:
        sha = self.artifact()
        workspace = self.live_workspace({"execute-20261127T150000000000Z.json": self.green()})
        with self.assertRaises(broker_module.Rejected) as ctx:
            broker_module.op_deploy_lan_frontend(self.moving_broker(), self.args("execute", sha))
        self.assertEqual(ctx.exception.code, "approval_mismatch")
        broker_module.op_deploy_lan_frontend(self.moving_broker(), self.args("rollback", "none"))
        self.assertTrue(workspace.exists())
        self.assertFalse([c for c in self.calls if "/usr/bin/mv" in c])

    def test_a_missing_or_swapped_artifact_never_archives_the_live_workspace(self) -> None:
        workspace = self.live_workspace({"execute-20261127T150000000000Z.json": self.green()})
        missing = "e" * 64
        swapped = hashlib.sha256(b"approved").hexdigest()
        (self.inbox / f"{swapped}.zip").write_bytes(b"swapped by the dev account")
        for sha in (missing, swapped):
            with self.subTest(sha[:4]):
                with self.assertRaises(broker_module.Rejected):
                    broker_module.op_deploy_lan_frontend(self.moving_broker(), self.args("prepare", sha))
                self.assertTrue((workspace / "stage.json").exists())
        self.assertEqual(self.calls, [])
        self.assertEqual(list(self.deploy.iterdir()), [])

    def test_a_failed_prepare_restores_the_live_workspace_and_keeps_the_partial_one(self) -> None:
        for step in ("stage", "build"):
            with self.subTest(step):
                sha = self.artifact(step.encode())
                workspace = self.live_workspace({"execute-20261127T150000000000Z.json": self.green()})
                result = broker_module.op_deploy_lan_frontend(self.moving_broker(fail_step=step),
                                                              self.args("prepare", sha))
                self.assertFalse(result["ok"])
                restore = result["archived_workspace"]["restore"]
                self.assertTrue(restore["restored"], restore)
                self.assertTrue((workspace / "reports" / "execute-20261127T150000000000Z.json").exists())
                self.assertEqual(json.loads((workspace / "stage.json").read_text())["zip_sha256"], "f" * 64)
                self.assertRegex(restore["failed_prepare_moved_to"],
                                 r"^nexolab-wp2c-stage2-failed-prepare-\d{8}T\d{6}Z$")
                aside = workspace.parent / restore["failed_prepare_moved_to"]
                self.assertTrue(aside.is_dir())
                self.assertFalse([p for p in workspace.parent.iterdir() if "-archived-" in p.name])
                # #2033: the regenerable artifact copy goes, the evidence stays; nothing outside the aside workspace
                rm_calls = [c for c in self.calls if "/usr/bin/rm" in c]
                if step == "build":
                    self.assertEqual(restore["regenerable_removed"], ["artifact"])
                    self.assertFalse((aside / "artifact").exists())
                    self.assertTrue((aside / "reports" / "stage-1.json").exists())
                    self.assertTrue((aside / "stage.json").exists())
                    self.assertEqual([c[-1] for c in rm_calls], [str(aside / "artifact")])
                else:
                    self.assertEqual(restore["regenerable_removed"], [])
                    self.assertEqual(rm_calls, [])
                shutil.rmtree(workspace.parent)
                self.calls.clear()

    def test_prepare_without_space_for_the_build_changes_nothing(self) -> None:
        """#2033: refused before archiving, copying or extracting; the live workspace and its records stay."""
        sha = self.artifact(b"z" * 4096)
        workspace = self.live_workspace({"execute-20261127T150000000000Z.json": self.green()})
        self.free = broker_module.LAN_BUILD_FREE_BYTES + broker_module.LAN_PREPARE_MARGIN_BYTES + 4096  # < + 2 copies
        with self.assertRaises(broker_module.Rejected) as ctx:
            broker_module.op_deploy_lan_frontend(self.moving_broker(), self.args("prepare", sha))
        self.assertEqual(ctx.exception.code, "insufficient_space")
        self.assertIn("nothing archived, copied or extracted", ctx.exception.detail)
        self.assertEqual(self.calls, [])
        self.assertEqual(list(self.deploy.iterdir()), [])
        self.assertEqual(json.loads((workspace / "stage.json").read_text())["zip_sha256"], "f" * 64)
        self.assertEqual([p.name for p in workspace.parent.iterdir()], [workspace.name])

    def test_prepare_space_need_counts_only_what_is_still_to_copy_or_extract(self) -> None:
        sha = self.artifact(b"z" * 4096)
        base = broker_module.LAN_BUILD_FREE_BYTES + broker_module.LAN_PREPARE_MARGIN_BYTES
        self.free = base + 2 * 4096
        result = broker_module.op_deploy_lan_frontend(self.moving_broker(), self.args("prepare", sha))
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["space_check"]["needed_bytes"], base + 2 * 4096)
        # resume after a built candidate: no build ahead, no space check
        self.free = 0
        retry = broker_module.op_deploy_lan_frontend(self.moving_broker(), self.args("prepare", sha))
        self.assertTrue(retry["ok"], retry)
        self.assertIsNone(retry["space_check"])

    def test_the_live_workspace_build_of_the_previous_release_does_not_skip_the_space_check(self) -> None:
        """#2034 review: build.json of the live release never counts as the new artifact's build."""
        sha = self.artifact(b"z" * 4096)
        workspace = self.live_workspace({"execute-20261127T150000000000Z.json": self.green()})
        (workspace / "build.json").write_text(json.dumps({"tag": "previous", "source": self.LIVE_SOURCE}))
        self.free = broker_module.LAN_BUILD_FREE_BYTES  # below the need
        with self.assertRaises(broker_module.Rejected) as ctx:
            broker_module.op_deploy_lan_frontend(self.moving_broker(), self.args("prepare", sha))
        self.assertEqual(ctx.exception.code, "insufficient_space")
        self.assertEqual(self.calls, [])
        self.assertEqual(json.loads((workspace / "stage.json").read_text())["zip_sha256"], "f" * 64)
        self.assertTrue((workspace / "build.json").exists())

    def test_extraction_is_counted_with_the_uncompressed_size(self) -> None:
        """#2034 review: a compressible artifact extracts to far more than its ZIP size."""
        import io
        import zipfile
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("frontend-runtime.tar.gz", b"\0" * (2 * 2**20))
            archive.writestr("frontend-build-id.txt", b"build")
        data = buffer.getvalue()
        self.assertLess(len(data), 64 * 1024)
        sha = self.artifact(data)
        base = broker_module.LAN_BUILD_FREE_BYTES + broker_module.LAN_PREPARE_MARGIN_BYTES
        extracted = 2 * 2**20 + len(b"build")
        self.assertEqual(broker_module.artifact_extracted_bytes(self.inbox / f"{sha}.zip", len(data)), extracted)
        self.free = base + 2 * len(data)  # enough under the old (compressed) estimate
        with self.assertRaises(broker_module.Rejected) as ctx:
            broker_module.op_deploy_lan_frontend(self.moving_broker(), self.args("prepare", sha))
        self.assertEqual(ctx.exception.code, "insufficient_space")
        self.assertEqual(self.calls, [])
        self.free = base + len(data) + extracted
        result = broker_module.op_deploy_lan_frontend(self.moving_broker(), self.args("prepare", sha))
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["space_check"]["needed_bytes"], base + len(data) + extracted)

    def test_a_cached_verified_copy_without_the_inbox_zip_is_still_space_checked(self) -> None:
        """#2034 review: stage_artifact accepts the cached root copy, so the check must count it."""
        sha = self.artifact(b"z" * 4096)
        (self.deploy / f"{sha}.zip").write_bytes((self.inbox / f"{sha}.zip").read_bytes())
        (self.inbox / f"{sha}.zip").unlink()
        workspace = self.live_workspace({"execute-20261127T150000000000Z.json": self.green()})
        self.free = 0
        with self.assertRaises(broker_module.Rejected) as ctx:
            broker_module.op_deploy_lan_frontend(self.moving_broker(), self.args("prepare", sha))
        self.assertEqual(ctx.exception.code, "insufficient_space")
        self.assertEqual(self.calls, [])
        self.assertFalse([p for p in workspace.parent.iterdir() if "failed-prepare" in p.name])
        # with space: only the extraction is still needed (the copy exists), and prepare runs from the cached copy
        self.free = broker_module.LAN_BUILD_FREE_BYTES + broker_module.LAN_PREPARE_MARGIN_BYTES + 4096
        result = broker_module.op_deploy_lan_frontend(self.moving_broker(), self.args("prepare", sha))
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["space_check"]["needed_bytes"], self.free)

    def test_zip_metadata_reads_are_bounded(self) -> None:
        """#2034 review: an oversized directory or file never drives an allocation in the root broker."""
        import io
        import struct
        import zipfile
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("a.bin", b"\0" * 4096)
        data = bytearray(buffer.getvalue())
        at = data.rfind(b"PK\x05\x06")
        path = self.inbox / "huge-directory.zip"
        huge = bytes(data)
        huge = huge[:at + 12] + struct.pack("<L", 512 * 2**20) + huge[at + 16:]  # claims a 512 MiB directory
        path.write_bytes(huge)
        with self.assertRaises(broker_module.Rejected) as ctx:
            broker_module.artifact_extracted_bytes(path, len(huge))
        self.assertEqual(ctx.exception.code, "precondition_failed")
        many = bytes(data)
        many = many[:at + 10] + struct.pack("<H", 60000) + many[at + 12:]  # claims 60000 entries
        path.write_bytes(many)
        with self.assertRaises(broker_module.Rejected):
            broker_module.artifact_extracted_bytes(path, len(many))
        # #2034 review: an end record that counts fewer entries than the directory holds is refused
        for counts in (struct.pack("<2H", 0, 0), struct.pack("<2H", 0, 1)):
            short = bytes(data[:at + 8]) + counts + bytes(data[at + 12:])
            path.write_bytes(short)
            with self.assertRaises(broker_module.Rejected):
                broker_module.artifact_extracted_bytes(path, len(short))
        multi = bytes(data[:at + 4]) + struct.pack("<H", 1) + bytes(data[at + 6:])  # a multi-disk archive
        path.write_bytes(multi)
        with self.assertRaises(broker_module.Rejected):
            broker_module.artifact_extracted_bytes(path, len(multi))
        two = io.BytesIO()
        with zipfile.ZipFile(two, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("a.bin", b"\0" * 4096)
            archive.writestr("b.bin", b"\0" * 2 * 2**20)
        two_data = two.getvalue()
        two_at = two_data.rfind(b"PK\x05\x06")
        undercounted = two_data[:two_at + 8] + struct.pack("<2H", 1, 1) + two_data[two_at + 12:]
        path.write_bytes(undercounted)
        with self.assertRaises(broker_module.Rejected):
            broker_module.artifact_extracted_bytes(path, len(undercounted))
        # #2034 review: a ZIP64 member is refused, never undercounted
        cd = data.rfind(b"PK\x01\x02")
        zip64 = bytes(data[:cd + 24]) + struct.pack("<L", 0xFFFFFFFF) + bytes(data[cd + 28:])
        path.write_bytes(zip64)
        with self.assertRaises(broker_module.Rejected):
            broker_module.artifact_extracted_bytes(path, len(zip64))
        sparse = self.inbox / "sparse.zip"
        with open(sparse, "wb") as handle:
            handle.truncate(broker_module.MAX_ARTIFACT_BYTES + 1)  # sparse: no disk use
        self.assertEqual(broker_module.artifact_extracted_bytes(sparse, 7), 7)
        path.write_bytes(bytes(data))
        self.assertEqual(broker_module.artifact_extracted_bytes(path, len(data)), 4096)

    def test_unsupported_zip_metadata_stops_prepare_before_any_change(self) -> None:
        import io
        import struct
        import zipfile
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("frontend-runtime.tar.gz", b"\0" * 4096)
        data = buffer.getvalue()
        cd = data.rfind(b"PK\x01\x02")
        zip64 = data[:cd + 24] + struct.pack("<L", 0xFFFFFFFF) + data[cd + 28:]
        sha = self.artifact(zip64)
        workspace = self.live_workspace({"execute-20261127T150000000000Z.json": self.green()})
        with self.assertRaises(broker_module.Rejected) as ctx:
            broker_module.op_deploy_lan_frontend(self.moving_broker(), self.args("prepare", sha))
        self.assertIn("not supported for the space check", ctx.exception.detail)
        self.assertEqual(self.calls, [])
        self.assertEqual(list(self.deploy.iterdir()), [])
        self.assertEqual([p.name for p in workspace.parent.iterdir()], [workspace.name])

    def test_an_unreadable_zip_falls_back_to_its_size(self) -> None:
        path = self.inbox / "x.zip"
        path.write_bytes(b"not a zip")
        self.assertEqual(broker_module.artifact_extracted_bytes(path, 9), 9)
        link = self.inbox / "link.zip"
        link.symlink_to(path)
        self.assertEqual(broker_module.artifact_extracted_bytes(link, 9), 9)

    def test_a_green_execute_keeps_only_recent_verified_copies(self) -> None:
        """#2033: older root copies of release ZIPs are removed after a GREEN execute; rollback never reads them."""
        sha = self.artifact()
        workspace = self.home / broker_module.STAGE2_WORKSPACE
        workspace.mkdir(parents=True)
        (workspace / "stage.json").write_text(json.dumps({"zip_sha256": sha}))
        old = []
        for index in range(5):
            name = f"{index:064x}.zip"
            (self.deploy / name).write_bytes(b"old")
            os.utime(self.deploy / name, (1_000_000 + index, 1_000_000 + index))
            old.append(name)
        (self.deploy / "notes.txt").write_text("not a release copy")
        failed = broker_module.op_deploy_lan_frontend(self.broker(exit_code=2), self.args("execute", sha))
        self.assertEqual(failed["deploy_copies_removed"], [])
        self.assertEqual(len(list(self.deploy.glob("*.zip"))), 6)
        result = broker_module.op_deploy_lan_frontend(self.broker(output="STAGE2_FRONTEND_GREEN\n"),
                                                      self.args("execute", sha))
        self.assertTrue(result["ok"], result)
        self.assertEqual(sorted(result["deploy_copies_removed"]), sorted(old[:2]))
        self.assertEqual(sorted(p.name for p in self.deploy.glob("*.zip")), sorted([f"{sha}.zip", *old[2:]]))
        self.assertTrue((self.deploy / "notes.txt").exists())

    def test_execute_and_rollback_are_never_blocked_by_the_prepare_space_check(self) -> None:
        sha = self.artifact()
        workspace = self.home / broker_module.STAGE2_WORKSPACE
        workspace.mkdir(parents=True)
        (workspace / "stage.json").write_text(json.dumps({"zip_sha256": sha}))
        self.free = 0
        self.assertTrue(broker_module.op_deploy_lan_frontend(self.broker(), self.args("execute", sha))["ok"])
        self.assertTrue(broker_module.op_deploy_lan_frontend(self.broker(), self.args("rollback", "none"))["ok"])

    def test_a_failure_after_the_candidate_build_keeps_the_prepared_workspace_for_resume(self) -> None:
        sha = self.artifact()
        workspace = self.live_workspace({"execute-20261127T150000000000Z.json": self.green()})
        result = broker_module.op_deploy_lan_frontend(self.moving_broker(fail_step="check"), self.args("prepare", sha))
        self.assertFalse(result["ok"])
        self.assertEqual(result["archived_workspace"]["restore"], {"restored": False, "kept_for_resume": True})
        archived = workspace.parent / result["archived_workspace"]["archived_to"]
        self.assertTrue((archived / "reports" / "execute-20261127T150000000000Z.json").exists())
        self.calls.clear()
        retry = broker_module.op_deploy_lan_frontend(self.moving_broker(), self.args("prepare", sha))
        self.assertTrue(retry["ok"])
        self.assertIsNone(retry["archived_workspace"])
        self.assertEqual([s["step"] for s in retry["steps"]], ["preview", "check"])
        self.assertFalse([c for c in self.calls if "/usr/bin/mv" in c])

    def test_prepare_refuses_when_the_rename_is_not_confirmed(self) -> None:
        sha = self.artifact()
        workspace = self.live_workspace({"execute-20261127T150000000000Z.json": self.green()})
        with self.assertRaises(broker_module.Rejected) as ctx:
            broker_module.op_deploy_lan_frontend(self.broker(), self.args("prepare", sha))  # runner does not move
        self.assertEqual(ctx.exception.code, "precondition_failed")
        self.assertTrue(workspace.exists())
        self.assertEqual(len(self.calls), 1)

    def test_execute_needs_a_prepared_workspace_and_skips_restaging(self) -> None:
        sha = self.artifact()
        with self.assertRaises(broker_module.Rejected):
            broker_module.op_deploy_lan_frontend(self.broker(), self.args("execute", sha))
        workspace = self.home / broker_module.STAGE2_WORKSPACE
        workspace.mkdir(parents=True)
        (workspace / "stage.json").write_text(json.dumps({"zip_sha256": sha}))
        result = broker_module.op_deploy_lan_frontend(self.broker(output="STAGE2_FRONTEND_GREEN\n"),
                                                      self.args("execute", sha))
        self.assertEqual([s["step"] for s in result["steps"]], ["execute"])
        self.assertIn("STAGE2_FRONTEND_GREEN", result["steps"][0]["markers"])
        self.assertTrue(result["production_changed"])
        self.calls.clear()
        result = broker_module.op_deploy_lan_frontend(self.broker(), self.args("prepare", sha))
        self.assertEqual([s["step"] for s in result["steps"]], ["build", "preview", "check"])
        (workspace / "build.json").write_text("{}")
        result = broker_module.op_deploy_lan_frontend(self.broker(), self.args("prepare", sha))
        self.assertEqual([s["step"] for s in result["steps"]], ["preview", "check"])

    def test_a_failed_step_stops_the_sequence(self) -> None:
        sha = self.artifact()
        result = broker_module.op_deploy_lan_frontend(self.broker(exit_code=2, output="STOP WRONG_NODE x\n"),
                                                      self.args("prepare", sha))
        self.assertFalse(result["ok"])
        self.assertEqual(len(result["steps"]), 1)
        self.assertEqual(result["steps"][0]["markers"], ["STOP WRONG_NODE x"])

    def test_deploy_schema_binds_phase_hash_and_current_identity(self) -> None:
        schema = broker_module.production_ops()["deploy.lan-frontend"].schema
        self.assertEqual(set(schema), {"phase", "artifact_sha256", "expect_current_source", "expect_current_build"})
        with self.assertRaises(broker_module.Rejected):
            broker_module.validate_args(schema, {"phase": "execute", "artifact_sha256": "../../etc/passwd",
                                                 "expect_current_source": "a" * 40, "expect_current_build": "abcdefgh"})
        with self.assertRaises(broker_module.Rejected):
            broker_module.validate_args(schema, {"phase": "shell", "expect_current_source": "a" * 40,
                                                 "expect_current_build": "abcdefgh"})

    def test_stage3_prove_runs_only_the_prove_mode_as_the_owner(self) -> None:
        (self.install / "handlers" / "wp2c-stage3-backend.py").write_text("# pinned tool\n")
        broker = self.broker(output="COMPOSE_FIDELITY_PROVEN central-mqtt (x)\nSTAGE3_PROVE_GREEN phase=switch services=5\n")
        result = broker_module.op_deploy_backend_loopback(broker, {"phase": "prove"})
        self.assertTrue(result["ok"])
        self.assertFalse(result["production_changed"])
        self.assertEqual(len(self.calls), 1)
        call = self.calls[0]
        self.assertEqual(call[:6], ["systemd-run", "--quiet", "--wait", "--pipe", "--collect", "--uid=nexolab"])
        tool = call.index(str(self.install / "handlers" / "wp2c-stage3-backend.py"))
        self.assertEqual(call[tool + 1:tool + 4], ["prove", "--phase", "switch"])
        self.assertTrue(any(m.startswith("STAGE3_PROVE_GREEN") for m in result["markers"]))
        self.assertNotIn("--retain-env", call)
        self.calls.clear()
        broker_module.op_deploy_backend_loopback(broker, {"phase": "prove", "retain_env": "CORS_ALLOWED_ORIGINS"})
        self.assertEqual(self.calls[0][-2:], ["--retain-env", "CORS_ALLOWED_ORIGINS"])
        schema = broker_module.production_ops()["deploy.backend-loopback"].schema
        for phase in ("execute", "drop-compat", "rollback", "check"):
            with self.assertRaises(broker_module.Rejected):
                broker_module.validate_args(schema, {"phase": phase})

    def test_deploy_account_is_never_root_or_the_dev_account(self) -> None:
        self.mock.patch.stopall()
        import pwd
        me = pwd.getpwuid(os.getuid()).pw_name
        fake = type("B", (), {"allowed_uids": {os.getuid()}})()
        with self.mock.patch.dict(os.environ, {broker_module.DEPLOY_USER_ENV: me}):
            with self.assertRaises(broker_module.Rejected):
                broker_module.deploy_account(fake)
        with self.mock.patch.dict(os.environ, {broker_module.DEPLOY_USER_ENV: "root"}):
            with self.assertRaises(broker_module.Rejected):
                broker_module.deploy_account(type("B", (), {"allowed_uids": {1001}})())

    def test_cleanup_build_cache_scope_is_an_approved_argument(self) -> None:
        schema = broker_module.production_ops()["storage.cleanup-regenerable"].schema
        self.assertEqual(broker_module.validate_args(schema, {}), {"build_cache": "older-than-7d"})
        self.assertEqual(broker_module.BUILD_CACHE_PRUNE["all-unused"], ["docker", "builder", "prune", "--all", "--force"])
        calls: list[list[str]] = []

        def runner(argv, _timeout, **_kw):
            calls.append(argv)
            return broker_module.RunResult(0, "v1" if argv[:3] == ["docker", "volume", "ls"] else "", False, False)

        broker_module.op_storage_cleanup_regenerable(type("B", (), {"runner": staticmethod(runner)})(),
                                                     {"build_cache": "all-unused"})
        self.assertIn(["docker", "builder", "prune", "--all", "--force"], calls)
        self.assertFalse([c for c in calls if "volume" in c and ("rm" in c or "prune" in c)])

    def test_backup_start_requires_the_installed_unit_and_config(self) -> None:
        def runner_for(state: str):
            def runner(argv, _timeout, **_kw):
                self.calls.append(argv)
                return broker_module.RunResult(0, state, False, False)
            return type("B", (), {"runner": staticmethod(runner)})()

        with self.assertRaises(broker_module.Rejected):
            broker_module.op_backup_start(runner_for("LoadState=not-found\nActiveState=inactive"), {})
        config = self.root / "dr-backup.json"
        with self.mock.patch.object(broker_module, "DR_CONFIG", config):
            with self.assertRaises(broker_module.Rejected):  # config missing
                broker_module.op_backup_start(runner_for("LoadState=loaded\nActiveState=inactive"), {})
            config.write_text("{}")
            with self.assertRaises(broker_module.Rejected) as ctx:
                broker_module.op_backup_start(runner_for("LoadState=loaded\nActiveState=activating"), {})
            self.assertEqual(ctx.exception.code, "busy")
        self.assertFalse([c for c in self.calls if c[:2] == ["systemctl", "start"]])

    def test_backup_start_on_an_external_medium_keeps_both_reserves_and_requires_the_mount(self) -> None:
        """#1428: a bundle captured on a dedicated USB SSD needs 28 GiB there, 20 GiB on the root SSD, and a unit
        that requires the mount; the same-disk rule (28 GiB on the root SSD) is unchanged."""
        GiB = 1024**3
        config = self.root / "dr-backup.json"
        config.write_text("{}")
        dr_dir = self.root / "dr"
        dr_dir.mkdir()

        def broker_with(requires: str):
            def runner(argv, _timeout, **_kw):
                self.calls.append(argv)
                if argv[:2] == ["systemctl", "show"]:
                    return broker_module.RunResult(
                        0, f"LoadState=loaded\nActiveState=inactive\nResult=success\nRequiresMountsFor={requires}",
                        False, False)
                return broker_module.RunResult(0, "", False, False)
            return type("B", (), {"runner": staticmethod(runner)})()

        def start(*, external: bool, medium: int, root: int, requires: str = str(dr_dir)):
            free = {str(dr_dir): medium, "/": root}
            with self.mock.patch.object(broker_module, "DR_CONFIG", config), \
                 self.mock.patch.object(broker_module, "DR_DIR", dr_dir), \
                 self.mock.patch.object(broker_module.time, "sleep", lambda _s: None), \
                 self.mock.patch.object(broker_module.os.path, "ismount", lambda _p: external), \
                 self.mock.patch.object(broker_module, "path_device", lambda p: 2 if str(p) == str(dr_dir) else 1), \
                 self.mock.patch.object(broker_module, "free_bytes", lambda path="/": free[str(path)]):
                return broker_module.op_backup_start(broker_with(requires), {})

        def refused(**kwargs) -> str:
            with self.assertRaises(broker_module.Rejected) as ctx:
                start(**kwargs)
            self.assertEqual(ctx.exception.code, "precondition_failed")
            return ctx.exception.detail

        # the root SSD alone: 28 GiB there, as before; the external rule does not apply to a directory on "/"
        self.assertIn("less than 28 GiB free", refused(external=False, medium=21 * GiB, root=21 * GiB))
        # external medium: the unit must require the mount
        self.assertIn("does not require the mount", refused(external=True, medium=100 * GiB, root=21 * GiB,
                                                           requires="/var/lib"))
        # external medium too small
        self.assertIn("backup medium", refused(external=True, medium=27 * GiB, root=21 * GiB))
        # the root SSD keeps its reserve
        self.assertIn("root SSD", refused(external=True, medium=100 * GiB, root=19 * GiB))
        self.assertFalse([c for c in self.calls if c[:2] == ["systemctl", "start"]])
        # external medium with room, root at 21 GiB: started
        result = start(external=True, medium=100 * GiB, root=21 * GiB)
        self.assertEqual(result["exit"], 0)
        self.assertIn(["systemctl", "start", "--no-block", "nexolab-dr-backup.service"], self.calls)

    def test_backup_capture_target_is_external_only_on_another_file_system(self) -> None:
        dr_dir = self.root / "dr"
        with self.mock.patch.object(broker_module, "DR_DIR", dr_dir):
            self.assertEqual(broker_module.dr_capture_target(), {"present": False, "external_mount": False})
            dr_dir.mkdir()
            with self.mock.patch.object(broker_module.os.path, "ismount", lambda _p: True):
                # a mount point on the same device as the root (a bind mount) is not an external medium
                self.assertFalse(broker_module.dr_capture_target(root=str(self.root))["external_mount"])
                with self.mock.patch.object(broker_module, "path_device",
                                            lambda p: 2 if str(p) == str(dr_dir) else 1), \
                     self.mock.patch.object(broker_module, "free_bytes", lambda _p="/": 100):
                    self.assertEqual(broker_module.dr_capture_target(),
                                     {"present": True, "external_mount": True, "free_bytes": 100})
            # not a mount point: the root SSD, whatever the device numbers say
            with self.mock.patch.object(broker_module.os.path, "ismount", lambda _p: False):
                self.assertFalse(broker_module.dr_capture_target()["external_mount"])

    def test_inventory_channels_is_one_read_only_select(self) -> None:
        """#1963: one fixed SELECT in a read-only, time-bounded session; nothing that must not leave the database."""
        op = broker_module.production_ops()["inventory.channels"]
        self.assertEqual(op.kind, "read")
        self.assertEqual(op.schema, {})
        sql = broker_module.CHANNEL_INVENTORY_SQL
        self.assertTrue(sql.lstrip().upper().startswith("SELECT JSON_BUILD_OBJECT("))
        self.assertNotIn(";", sql)  # one statement
        upper = sql.upper()
        for word in ("INSERT", "UPDATE", "DELETE", "ALTER", "DROP", "CREATE", "GRANT", "TRUNCATE", "COPY",
                     "CALL ", " DO ", "PG_READ", "LO_IMPORT", "SET "):
            self.assertNotIn(word, upper)
        for column in ("serial_number", "business_key", "bound_by", "unbound_by", "measurement_buses", "security_",
                       "password", "token", "inventory_number", "raw_value", "credential"):
            self.assertNotIn(column, sql)
        options = broker_module.CHANNEL_INVENTORY_PGOPTIONS
        self.assertIn("default_transaction_read_only=on", options)
        self.assertIn("statement_timeout=15000", options)
        argv = broker_module.inventory_argv()
        self.assertEqual(argv[:5], ["docker", "exec", "-e", f"PGOPTIONS={options}", "nexolab-central-postgres-1"])
        self.assertEqual(argv[5:9], ["psql", "-X", "-q", "-A"])
        self.assertIn("ON_ERROR_STOP=1", argv)
        self.assertEqual(argv[-2:], ["-c", sql])

    def test_inventory_channels_returns_the_sections_or_refuses(self) -> None:
        payload = {"counts": {"series": 1}, "series": [{"channel_id": "c1"}], "equipment": [],
                   "sensor_bindings": [], "controller_bindings": [], "catalog_channels": []}

        def broker_with(output: str, exit_code: int = 0, truncated: bool = False):
            def runner(argv, _timeout, **kw):
                self.calls.append(argv)
                self.assertEqual(kw.get("max_bytes"), broker_module.CHANNEL_INVENTORY_MAX_BYTES)
                return broker_module.RunResult(exit_code, output, truncated, False)
            return type("B", (), {"runner": staticmethod(runner)})()

        result = broker_module.op_inventory_channels(broker_with("NOTICE: x\n" + json.dumps(payload) + "\n"), {})
        self.assertTrue(result["read_only"])
        self.assertEqual(result["series"], [{"channel_id": "c1"}])
        self.assertEqual(result["counts"], {"series": 1})
        self.assertEqual(result["limited_sections"], [])
        full = {**payload, "series": [{}] * broker_module.CHANNEL_INVENTORY_ROW_LIMIT}
        self.assertEqual(broker_module.op_inventory_channels(broker_with(json.dumps(full)), {})["limited_sections"],
                         ["series"])
        for output, code, truncated in (("not json", 0, False), (json.dumps(payload), 1, False),
                                        (json.dumps(payload), 0, True), (json.dumps({"series": []}), 0, False),
                                        (json.dumps(payload) + "\n{}", 0, False)):
            with self.assertRaises(broker_module.Rejected):
                broker_module.op_inventory_channels(broker_with(output, code, truncated), {})

    def test_backup_health_never_reads_the_config(self) -> None:
        source = BROKER.read_text()
        health = source[source.index("def op_backup_health"):source.index("def op_backup_start")]
        self.assertNotIn("read_text", health)
        self.assertNotIn("open(", health)

    def test_retire_skips_mask_for_a_real_unit_file_in_etc(self) -> None:
        unit = self.root / "nexolab-external-frontend.service"
        unit.write_text("# PREPARED ONLY: not installed/enabled\n[Unit]\n")

        def runner(argv, _timeout, **_kw):
            self.calls.append(argv)
            out = (f"FragmentPath={unit}\nActiveState=inactive\nRequiredBy=nexolab-external-nginx.service"
                   if argv[:2] == ["systemctl", "show"] else "")
            return broker_module.RunResult(0, out, False, False)

        broker = type("B", (), {"runner": staticmethod(runner)})()
        with self.mock.patch.object(broker_module, "ETC_UNIT_DIR", self.root), \
                self.mock.patch.object(broker_module, "live_https_identity", return_value={"build_id": "b"}), \
                self.mock.patch.object(broker_module.time, "sleep"):
            result = broker_module.op_service_retire_legacy_https(broker, {})
        self.assertFalse([c for c in self.calls if c[:2] == ["systemctl", "mask"]])
        skipped = [a for a in result["actions"] if a.get("skipped")]
        self.assertEqual(len(skipped), 1)
        self.assertIn("RequiredBy", skipped[0]["pulled_in_by"])

    def test_installer_restores_the_previous_version_on_a_failed_upgrade(self) -> None:
        text = INSTALLER.read_text()
        upgrade = text[text.index("\nupgrade() {"):text.index("\nrollback() {")]
        # snapshot before anything is removed, and the restore target is armed before removal
        self.assertLess(upgrade.index('snapshot_to "$PREV.pending"'), upgrade.index("remove_installed"))
        self.assertLess(upgrade.index('RESTORE_FROM="$PREV.pending"'), upgrade.index("remove_installed"))
        self.assertLess(upgrade.index("trap 'die"), upgrade.index("remove_installed"))
        die = text[text.index("\ndie() {"):text.index("\n}", text.index("\ndie() {"))]
        self.assertIn('restore_from "$RESTORE_FROM"', die)
        self.assertIn("OPERATOR_BROKER_UPGRADE_ROLLED_BACK", die)
        self.assertIn("verify_removed || exit 2", die)  # restore failure still ends verified
        restore = text[text.index("\nrestore_from() {"):text.index("\ndie() {")]
        self.assertIn("sha256sum -c --quiet MANIFEST.sha256", restore)
        self.assertNotIn("die ", restore)  # runs inside die
        self.assertIn("acceptance", restore)
        self.assertIn("rollback) rollback ;;", text)
        self.assertIn('-m 0700 "$dir"', text)  # snapshots are root-only
        fault = [line for line in text.splitlines() if "NEXOLAB_OPERATOR_TEST_FAULT" in line]
        self.assertEqual(len(fault), 1)
        self.assertIn("|| die", fault[0])  # the test hook can only cause a rollback

    def test_service_unit_names_the_deploy_account_and_staging(self) -> None:
        unit = SERVICE.read_text()
        self.assertIn("Environment=NEXOLAB_OPERATOR_DEPLOY_USER=nexolab", unit)
        self.assertIn("ReadWritePaths=-/var/lib/nexolab-operator-deploy", unit)
        installer = INSTALLER.read_text()
        self.assertIn('-m 0750 "$DEPLOY_DIR"', installer)
        self.assertIn('"$STAGE/wp2c-stage2-frontend.py" "$LIB/handlers/wp2c-stage2-frontend.py"', installer)


class BrokerV13Tests(unittest.TestCase):
    """#1778 v1.3: manifest-bound image removal, bounded Wi-Fi test, Wi-Fi profile removal."""

    def setUp(self) -> None:
        from unittest import mock
        self.mock = mock
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.inbox = Path(self.temp.name)
        patch = mock.patch.object(broker_module, "inbox_dir", lambda _b: self.inbox)
        patch.start()
        self.addCleanup(patch.stop)
        clean = mock.patch.object(broker_module, "image_references", lambda entries: {
            "complete": True, "images": [{"ref": r, "id": i, "rollback_references": 0,
                                          "in_protected_images_file": False} for r, i in entries]})
        clean.start()
        self.addCleanup(clean.stop)
        self.calls: list[list[str]] = []

    def manifest(self, images: list[dict]) -> str:
        data = json.dumps({"images": images}).encode()
        sha = hashlib.sha256(data).hexdigest()
        (self.inbox / f"{sha}.json").write_bytes(data)
        return sha

    def docker(self, tags: dict[str, str], used: str = "") -> object:
        def runner(argv, _timeout, **_kw):
            self.calls.append(argv)
            out, code = "", 0
            if argv[:3] == ["docker", "volume", "ls"]:
                out = "pgdata\nmqtt"
            elif argv[:2] == ["docker", "ps"]:
                out = "c1" if used else ""
            elif argv[:2] == ["docker", "inspect"]:
                out = used
            elif argv[:3] == ["docker", "image", "inspect"]:
                if argv[-1] in tags:
                    out = tags[argv[-1]]
                else:
                    code = 1
            elif argv[:3] == ["docker", "image", "rm"]:
                out = f"Untagged: {argv[-1]}\nDeleted: sha256:x"
            return broker_module.RunResult(code, out, False, False)
        return type("B", (), {"runner": staticmethod(runner)})()

    def test_only_listed_unused_images_whose_tag_still_matches_are_removed(self) -> None:
        a, b, c = ("sha256:" + ch * 64 for ch in "abc")
        sha = self.manifest([{"ref": "nexolab/dashboard:issue-1522-469485b0-arm64", "id": a},
                             {"ref": "nexolab/telemetry-service:staged-2552b7ef77f7-arm64", "id": b},
                             {"ref": "nexolab/dashboard:issue-1603-edd04b4a-arm64", "id": c},
                             {"ref": "nexolab/dashboard:issue-1609-gone-arm64", "id": a}])
        broker = self.docker({"nexolab/dashboard:issue-1522-469485b0-arm64": a,
                              "nexolab/telemetry-service:staged-2552b7ef77f7-arm64": "sha256:" + "f" * 64,
                              "nexolab/dashboard:issue-1603-edd04b4a-arm64": c}, used=c)
        result = broker_module.op_storage_remove_images(broker, {"manifest_sha256": sha})
        status = {r["ref"]: r["status"] for r in result["results"]}
        self.assertEqual(status, {"nexolab/dashboard:issue-1522-469485b0-arm64": "deleted",
                                  "nexolab/telemetry-service:staged-2552b7ef77f7-arm64": "skipped_tag_moved",
                                  "nexolab/dashboard:issue-1603-edd04b4a-arm64": "skipped_in_use",
                                  "nexolab/dashboard:issue-1609-gone-arm64": "absent"})
        removals = [c for c in self.calls if c[:3] == ["docker", "image", "rm"]]
        self.assertEqual(removals, [["docker", "image", "rm", "--", "nexolab/dashboard:issue-1522-469485b0-arm64"]])
        self.assertTrue(result["volumes_unchanged"])

    def test_manifest_must_match_the_approved_hash_and_refuses_protected_or_foreign_images(self) -> None:
        good = "sha256:" + "a" * 64
        sha = hashlib.sha256(b"approved").hexdigest()
        (self.inbox / f"{sha}.json").write_text(json.dumps({"images": [{"ref": "nexolab/x:issue-1", "id": good}]}))
        with self.assertRaises(broker_module.Rejected) as ctx:
            broker_module.op_storage_remove_images(self.docker({}), {"manifest_sha256": sha})
        self.assertEqual(ctx.exception.code, "approval_mismatch")
        for ref in ("nexolab/telemetry-service:recovery-75ceb4654afb-tooling-75ceb4654afb-protected-arm64",
                    "nexolab/1518-telemetry-rollback:pre-3aaec39a", "nexolab/quick-central-base:1490",
                    "postgres:16-alpine", "sellora/backend:latest", "nexolab/x:issue-1 --force"):
            sha = self.manifest([{"ref": ref, "id": good}])
            with self.assertRaises(broker_module.Rejected, msg=ref):
                broker_module.op_storage_remove_images(self.docker({ref: good}), {"manifest_sha256": sha})
        self.assertFalse([c for c in self.calls if c[:3] == ["docker", "image", "rm"]])

    def nm(self, connections: str, route: str = "default via 192.168.1.1 dev eth0 proto dhcp metric 100",
           device_state: str = "30 (disconnected)", up_exit: int = 0) -> object:
        def runner(argv, _timeout, **_kw):
            self.calls.append(argv)
            out, code = "", 0
            if argv[:5] == ["nmcli", "-t", "-f", "NAME,UUID,TYPE,ACTIVE,DEVICE", "connection"]:
                out = connections
            elif argv[:3] == ["ip", "-4", "route"]:
                out = route
            elif argv[:2] == ["systemctl", "show"]:
                out = "ActiveState=active"
            elif argv[:3] == ["nmcli", "-g", "GENERAL.STATE"]:
                out = device_state
            elif argv[:3] == ["nmcli", "-g", "802-11-wireless.cloned-mac-address"]:
                out = ""
            elif argv[:4] == ["nmcli", "--wait", "45", "connection"]:
                code = up_exit
            return broker_module.RunResult(code, out, False, False)
        return type("B", (), {"runner": staticmethod(runner)})()

    CONNECTIONS = ("Wired connection 1:u-eth:802-3-ethernet:yes:eth0\n"
                   "LAB KK1:u-lab:802-11-wireless:no:\n"
                   "me_mac:u-me:802-11-wireless:no:\n"
                   "odd\\:name:u-odd:802-11-wireless:no:\n")

    def test_random_mac_test_is_temporary_restored_and_never_left_up(self) -> None:
        with self.mock.patch.object(broker_module.time, "sleep"):
            result = broker_module.op_wifi_connect_test(self.nm(self.CONNECTIONS), {"profile": "LAB KK1",
                                                                                    "mac": "random"})
        modifies = [c for c in self.calls if c[:3] == ["nmcli", "connection", "modify"]]
        self.assertEqual(len(modifies), 2)
        self.assertTrue(all("--temporary" in c for c in modifies))
        self.assertEqual(modifies[0][-1], "random")
        self.assertEqual(modifies[1][-1], "")
        self.assertIn(["nmcli", "connection", "down", "uuid", "u-lab"], self.calls)
        self.assertTrue(result["connected"])
        self.assertFalse(result["kept_up"])
        self.assertTrue(result["ethernet_primary_after"])
        self.assertFalse([c for c in self.calls if "eth0" in c and c[0] == "nmcli"])

    def test_permanent_mac_test_changes_nothing_persistent(self) -> None:
        with self.mock.patch.object(broker_module.time, "sleep"):
            result = broker_module.op_wifi_connect_test(self.nm(self.CONNECTIONS, up_exit=4),
                                                        {"profile": "LAB KK1", "mac": "permanent"})
        self.assertFalse([c for c in self.calls if c[:3] == ["nmcli", "connection", "modify"]])
        self.assertFalse(result["connected"])

    def test_connect_test_preconditions(self) -> None:
        for kwargs in ({"route": "default via 10.0.0.1 dev wlan0 metric 600"}, {"device_state": "100 (connected)"},
                       {"connections": "LAB KK1:a:802-11-wireless:no:\nLAB KK1:b:802-11-wireless:no:\n"},
                       {"connections": "LAB KK1:a:802-3-ethernet:no:\n"}):
            params = {"connections": self.CONNECTIONS, **kwargs}
            with self.assertRaises(broker_module.Rejected, msg=str(kwargs)):
                broker_module.op_wifi_connect_test(self.nm(**params), {"profile": "LAB KK1", "mac": "random"})
        self.assertFalse([c for c in self.calls if c[:2] == ["nmcli", "--wait"]])

    def test_profile_remove_only_inactive_wifi(self) -> None:
        result = broker_module.op_wifi_profile_remove(self.nm(self.CONNECTIONS), {"profile": "odd:name"})
        self.assertIn(["nmcli", "connection", "delete", "uuid", "u-odd"], self.calls)
        self.assertEqual(result["deleted"], "odd:name")
        for name in ("Wired connection 1", "missing"):
            with self.assertRaises(broker_module.Rejected):
                broker_module.op_wifi_profile_remove(self.nm(self.CONNECTIONS), {"profile": name})
        active = self.CONNECTIONS.replace("me_mac:u-me:802-11-wireless:no:", "me_mac:u-me:802-11-wireless:yes:wlan0")
        with self.assertRaises(broker_module.Rejected):
            broker_module.op_wifi_profile_remove(self.nm(active), {"profile": "me_mac"})
        self.assertEqual([c for c in self.calls if c[:3] == ["nmcli", "connection", "delete"]],
                         [["nmcli", "connection", "delete", "uuid", "u-odd"]])


class BrokerV14Tests(unittest.TestCase):
    """#1782 v1.4: root-side image reference evidence and the removal guard."""

    def setUp(self) -> None:
        from unittest import mock
        self.mock = mock
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        patch = mock.patch.object(broker_module, "PROTECTED_IMAGES_FILE", self.root / "absent")
        patch.start()
        self.addCleanup(patch.stop)
        self.rollback_id = "sha256:" + "ec4d14d34a41" + "1" * 52
        self.stale_id = "sha256:" + "0a01e99f497a" + "2" * 52
        self.entries = [("nexolab/dashboard:issue-1522-469485b0-arm64", self.rollback_id),
                        ("nexolab/dashboard:issue-1609-27b27386-arm64", self.stale_id)]

    def write(self, rel: str, text: str | bytes) -> Path:
        path = self.root / "records" / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text if isinstance(text, bytes) else text.encode())
        return path

    def test_scan_finds_ids_refs_and_tags_and_flags_rollback_context(self) -> None:
        self.write("ws/site-activation-report.json",
                   '{"frontend_rollback_release": "docker:nexolab/dashboard:issue-1522-469485b0-arm64"}\n')
        self.write("catalog/compose.yaml", f"image: {self.stale_id[7:19]}\n")
        self.write("ws/node_modules/x.json", f"{self.stale_id} rollback\n")      # skipped directory
        self.write("ws/bundle.tar", f"{self.rollback_id}\n")                     # not a text record
        self.write("ws/binary.json", b"\0" + self.stale_id.encode())            # binary
        (self.root / "records" / "ws" / "link.json").symlink_to(self.root / "records" / "ws" / "site-activation-report.json")
        result = broker_module.image_references(self.entries, roots=(self.root / "records",))
        by_ref = {i["ref"]: i for i in result["images"]}
        rollback = by_ref["nexolab/dashboard:issue-1522-469485b0-arm64"]
        self.assertEqual(rollback["references"], 1)
        self.assertEqual(rollback["rollback_references"], 1)
        stale = by_ref["nexolab/dashboard:issue-1609-27b27386-arm64"]
        self.assertEqual((stale["references"], stale["rollback_references"]), (1, 0))
        self.assertTrue(result["complete"])
        self.assertTrue(all("node_modules" not in e["path"] for i in result["images"] for e in i["evidence"]))

    def test_recovery_catalog_and_backup_paths_are_recovery_context(self) -> None:
        # #1789: the site recovery catalog referenced minio images on lines without any rollback word
        self.write("catalog/recovery-cc27b609eea2/deploy/compose/compose.central.yaml",
                   "    image: nexolab/dashboard:issue-1609-27b27386-arm64\n")
        self.write("catalog/plain/compose.yaml", f"image: {self.rollback_id[7:19]}\n")
        result = broker_module.image_references(self.entries, roots=(self.root / "records",))
        by_ref = {i["ref"]: i for i in result["images"]}
        stale = by_ref["nexolab/dashboard:issue-1609-27b27386-arm64"]
        self.assertEqual(stale["rollback_references"], 1)
        self.assertTrue(stale["evidence"][0]["recovery_path"])
        plain = by_ref["nexolab/dashboard:issue-1522-469485b0-arm64"]
        self.assertEqual((plain["references"], plain["rollback_references"]), (1, 0))
        for path in ("/var/lib/nexolab/version-management/catalog/x/manifest.json", "/var/backups/nexolab/a/b.txt",
                     "/home/nexolab/nexolab-platform/runtime/recovery/r.json", "/etc/nexolab-storage/protected-images"):
            self.assertTrue(broker_module.RECOVERY_PATH.search(path), path)
        self.assertFalse(broker_module.RECOVERY_PATH.search("/home/nexolab/commander-workspaces/nexolab-1518-test/x.py"))

    WS = "home/nexolab/commander-workspaces"
    ARCHIVED = WS + "/nexolab-wp2c-stage2-47e9dd94-archived-20261127T164605Z"

    def report(self, name: str, outcome: str = "STAGE2_FRONTEND_GREEN", rollback_id: str | None = None) -> None:
        body = {"outcome": outcome, "rollback": {"image_id": rollback_id or "sha256:" + "a" * 64}}
        self.write(f"{self.WS}/nexolab-wp2c-stage2/reports/{name}", json.dumps(body, indent=2) + "\n")

    def scan_stale(self) -> dict:
        result = broker_module.image_references(self.entries, roots=(self.root / "records",))
        return {i["ref"]: i for i in result["images"]}

    def test_archived_records_become_history_only_after_a_verified_newer_release(self) -> None:
        # #1876: an archived Stage 2 workspace's previous_image_id is history once a newer release is live and GREEN
        self.write(f"{self.ARCHIVED}/baseline.json", f'{{"previous_image_id": "{self.stale_id}"}}\n')
        self.write(f"{self.WS}/nexolab-wp2c-stage2/build.json", f'{{"previous_image_id": "{self.rollback_id}"}}\n')
        stale = self.scan_stale()[self.entries[1][0]]
        self.assertEqual((stale["rollback_references"], stale["archived_history_references"]), (1, 0))  # staged only
        self.report("execute-20261128T090000123456Z.json", rollback_id=self.rollback_id)
        by_ref = self.scan_stale()
        stale = by_ref[self.entries[1][0]]
        self.assertEqual((stale["references"], stale["rollback_references"], stale["archived_history_references"]),
                         (1, 0, 1))
        live_rollback = by_ref[self.entries[0][0]]
        self.assertEqual((live_rollback["rollback_references"], live_rollback["archived_history_references"]), (1, 0))

    def test_rolled_back_failed_old_or_symlinked_releases_keep_archived_records_protected(self) -> None:
        self.write(f"{self.ARCHIVED}/preview.json", f'{{"baseline_image_id": "{self.stale_id}"}}\n')
        cases = [
            [("execute-20261128T090000123456Z.json", "ROLLED_BACK_VERIFIED")],
            [("execute-20261127T100000123456Z.json", "STAGE2_FRONTEND_GREEN")],              # older than the archive
            [("execute-20261128T090000123456Z.json", "STAGE2_FRONTEND_GREEN"),
             ("rollback-20261128T100000123456Z.json", "ROLLED_BACK_VERIFIED")],             # explicit rollback after
        ]
        reports = self.root / "records" / self.WS / "nexolab-wp2c-stage2" / "reports"
        for case in cases:
            if reports.exists():
                for old in reports.iterdir():
                    old.unlink()
            for name, outcome in case:
                self.report(name, outcome)
            stale = self.scan_stale()[self.entries[1][0]]
            self.assertEqual((stale["rollback_references"], stale["archived_history_references"]), (1, 0), case)

    def test_protective_references_are_counted_beyond_the_evidence_limit(self) -> None:
        # #1876 review: 40+ archived-history hits must not crowd out a later recovery reference
        self.write(f"{self.ARCHIVED}/build.json",
                   "".join(f'{{"previous_image_id": "{self.stale_id}", "n": {n}}}\n' for n in range(60)))
        self.report("execute-20261128T090000123456Z.json")
        self.write("zz/recovery-cc27b609eea2/compose.yaml", f"image: {self.entries[1][0]}\n")
        stale = self.scan_stale()[self.entries[1][0]]
        self.assertEqual((stale["references"], stale["archived_history_references"], stale["rollback_references"]),
                         (61, 60, 1))
        self.assertLessEqual(len(stale["evidence"]), 40)
        self.assertTrue(stale["evidence"][0]["recovery_path"])

    def test_the_live_rollback_image_is_never_history_even_in_an_archive(self) -> None:
        self.write(f"{self.ARCHIVED}/baseline.json", f'{{"previous_image_id": "{self.rollback_id}"}}\n')
        self.report("execute-20261128T090000123456Z.json", rollback_id=self.rollback_id)
        live = self.scan_stale()[self.entries[0][0]]
        self.assertEqual((live["rollback_references"], live["archived_history_references"]), (1, 0))

    def test_recovery_paths_stage3_and_other_workspaces_are_never_downgraded(self) -> None:
        for path in ("/home/nexolab/commander-workspaces/nexolab-wp2c-stage2-47e9dd94-archived/x.json",
                     "/home/nexolab/commander-workspaces/nexolab-wp2c-stage3-210b478b-archived-20261127T103309Z/x",
                     "/home/nexolab/commander-workspaces/nexolab-1643-release-7db6e1a8/x.json",
                     "/home/nexolab/commander-workspaces/nexolab-wp2c-stage2/x.json"):
            self.assertFalse(broker_module.ARCHIVED_STAGE_WORKSPACE.match(path), path)
        self.write(f"{self.ARCHIVED}/recovery-1/compose.yaml", f"image: {self.stale_id[7:19]}\n")
        self.report("execute-20261128T090000123456Z.json")
        stale = self.scan_stale()[self.entries[1][0]]
        self.assertEqual((stale["rollback_references"], stale["archived_history_references"]), (1, 0))

    def test_snippets_are_redacted(self) -> None:
        self.write("ws/env.txt", f"ROLLBACK_IMAGE={self.stale_id} password=hunter2\n")
        result = broker_module.image_references(self.entries, roots=(self.root / "records",))
        lines = [e["line"] for i in result["images"] for e in i["evidence"]]
        self.assertTrue(lines)
        self.assertFalse([line for line in lines if "hunter2" in line])

    def test_protected_images_file_must_be_root_owned(self) -> None:
        path = self.root / "protected-images"
        path.write_text(f"# comment\n{self.stale_id}\n")
        with self.mock.patch.object(broker_module, "PROTECTED_IMAGES_FILE", path):
            if os.geteuid() == 0:
                self.assertEqual(broker_module.protected_image_ids(), {self.stale_id})
            else:
                with self.assertRaises(broker_module.Rejected):
                    broker_module.protected_image_ids()

    def test_removal_skips_rollback_referenced_and_protected_images(self) -> None:
        evidence = {"complete": True, "images": [
            {"ref": self.entries[0][0], "id": self.rollback_id, "rollback_references": 2, "in_protected_images_file": False},
            {"ref": self.entries[1][0], "id": self.stale_id, "rollback_references": 0, "in_protected_images_file": False}]}
        data = json.dumps({"images": [{"ref": r, "id": i} for r, i in self.entries]}).encode()
        sha = hashlib.sha256(data).hexdigest()
        (self.root / f"{sha}.json").write_bytes(data)
        calls: list[list[str]] = []

        def runner(argv, _timeout, **_kw):
            calls.append(argv)
            out = {("docker", "volume", "ls"): "pg"}.get(tuple(argv[:3]), "")
            if argv[:3] == ["docker", "image", "inspect"]:
                out = dict(self.entries)[argv[-1]]
            if argv[:3] == ["docker", "image", "rm"]:
                out = "Untagged: x\nDeleted: y"
            return broker_module.RunResult(0, out, False, False)

        with self.mock.patch.object(broker_module, "inbox_dir", lambda _b: self.root), \
                self.mock.patch.object(broker_module, "image_references", lambda _e: evidence):
            result = broker_module.op_storage_remove_images(type("B", (), {"runner": staticmethod(runner)})(),
                                                            {"manifest_sha256": sha})
        status = {r["ref"]: r["status"] for r in result["results"]}
        self.assertEqual(status[self.entries[0][0]], "skipped_protected_or_rollback_record")
        self.assertEqual(status[self.entries[1][0]], "deleted")
        self.assertEqual([c for c in calls if c[:3] == ["docker", "image", "rm"]],
                         [["docker", "image", "rm", "--", self.entries[1][0]]])
        evidence["complete"] = False
        with self.mock.patch.object(broker_module, "inbox_dir", lambda _b: self.root), \
                self.mock.patch.object(broker_module, "image_references", lambda _e: evidence):
            with self.assertRaises(broker_module.Rejected):
                broker_module.op_storage_remove_images(type("B", (), {"runner": staticmethod(runner)})(),
                                                       {"manifest_sha256": sha})

    def test_reference_scan_is_a_bounded_read_operation(self) -> None:
        op = broker_module.production_ops()["storage.image-references"]
        self.assertEqual((op.kind, op.heavy), ("read", True))
        source = BROKER.read_text()
        scan = source[source.index("def image_references"):source.index("def op_storage_image_references")]
        self.assertIn("followlinks=False", scan)
        self.assertIn("O_NOFOLLOW", scan)
        for forbidden in ("unlink", "rmtree", "write_", "chmod", "rename"):
            self.assertNotIn(forbidden, scan)


class BrokerV17Tests(unittest.TestCase):
    """v1.7: approval-bound Stage 3 retain_env; Tailscale :8443 inspection route (#1784)."""

    HOST = "nexolab-edge-01.tail7f9b04.ts.net:8443"

    def setUp(self) -> None:
        from unittest import mock
        self.mock = mock
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.backups = Path(self.temp.name) / "tailscale"
        patch = mock.patch.object(broker_module, "SERVE_BACKUP_DIR", self.backups)
        patch.start()
        self.addCleanup(patch.stop)
        sleep = mock.patch.object(broker_module.time, "sleep")
        sleep.start()
        self.addCleanup(sleep.stop)
        self.calls: list[list[str]] = []
        self.handlers = {"/": "http://127.0.0.1:3102", "/api": "http://172.18.48.66:8082/api",
                         "/inspection-login": "unix:/run/nexolab-opera-inspection/login.sock"}
        self.build = "xRUAt2U9c3oug1ETWuLsT"
        self.probe_codes = {"/": "200", "/api/runtime-identity": "200", "/api/v1/telemetry/latest": "400"}

    def broker(self) -> object:
        def runner(argv, _timeout, **_kw):
            self.calls.append(argv)
            out, code = "", 0
            if argv[:4] == ["tailscale", "serve", "status", "--json"]:
                out = json.dumps({"Web": {self.HOST: {"Handlers": {k: {"Proxy": v} for k, v in self.handlers.items()}},
                                          "nexolab-edge-01.tail7f9b04.ts.net:443": {"Handlers": {"/": {"Proxy": "x"}}}}})
            elif argv[:4] == ["tailscale", "serve", "get-config", "--all"]:
                out = json.dumps({"saved": dict(self.handlers)})
            elif argv[:3] == ["tailscale", "serve", "--bg"]:
                path = argv[5].split("=", 1)[1]
                self.handlers[path] = argv[6]
            elif argv[:4] == ["tailscale", "serve", "set-config", "--all"]:
                self.handlers = json.loads(Path(argv[4]).read_text())["saved"]
            elif argv[:3] == ["tailscale", "ip", "-4"]:
                out = "100.113.204.81\n"
            elif argv[0] == "curl" and "-w" in argv:
                out = self.probe_codes[argv[-1].split(":8443", 1)[1]]
            elif argv[0] == "curl":
                out = json.dumps({"build_id": self.build})
            return broker_module.RunResult(code, out, False, False)
        return type("B", (), {"runner": staticmethod(runner)})()

    def test_apply_routes_root_and_api_through_the_gateway_and_keeps_inspection_login(self) -> None:
        result = broker_module.op_tailscale_inspection_route(self.broker(), {"action": "apply"})
        self.assertTrue(result["ok"], result)
        self.assertEqual(self.handlers, {"/": "http://127.0.0.1:80", "/api": "http://127.0.0.1:80/api",
                                         "/inspection-login": "unix:/run/nexolab-opera-inspection/login.sock"})
        backups = list(self.backups.glob("serve-before-*.json"))
        self.assertEqual(len(backups), 1)
        self.assertEqual(oct(backups[0].stat().st_mode & 0o777), "0o600")
        changed = [c for c in self.calls if c[:3] == ["tailscale", "serve", "--bg"]]
        self.assertEqual([c[5] for c in changed], ["--set-path=/", "--set-path=/api"])
        self.assertTrue(all(c[4] == "--https=8443" for c in changed))
        self.assertFalse([c for c in self.calls if "funnel" in c or "--https=443" in c])

    def test_apply_refuses_unknown_shape_or_before_stage2(self) -> None:
        self.handlers["/"] = "http://127.0.0.1:3105"
        with self.assertRaises(broker_module.Rejected):
            broker_module.op_tailscale_inspection_route(self.broker(), {"action": "apply"})
        self.handlers["/"] = "http://127.0.0.1:3102"
        self.build = broker_module.PRE_STAGE2_BUILD
        with self.assertRaises(broker_module.Rejected):
            broker_module.op_tailscale_inspection_route(self.broker(), {"action": "apply"})
        self.assertFalse([c for c in self.calls if c[:3] == ["tailscale", "serve", "--bg"]])

    def test_failed_verification_restores_the_saved_configuration(self) -> None:
        original = dict(self.handlers)
        self.probe_codes["/"] = "502"
        result = broker_module.op_tailscale_inspection_route(self.broker(), {"action": "apply"})
        self.assertFalse(result["ok"])
        self.assertTrue(result["restored"])
        self.assertEqual(self.handlers, original)

    def test_restore_uses_the_newest_backup(self) -> None:
        broker_module.op_tailscale_inspection_route(self.broker(), {"action": "apply"})
        result = broker_module.op_tailscale_inspection_route(self.broker(), {"action": "restore"})
        self.assertEqual(result["after"]["/"], "http://127.0.0.1:3102")

    def test_stage3_prove_retain_env_is_approval_bound(self) -> None:
        schema = broker_module.production_ops()["deploy.backend-loopback"].schema
        self.assertEqual(broker_module.validate_args(schema, {"phase": "prove"}), {"phase": "prove", "retain_env": "none"})
        with self.assertRaises(broker_module.Rejected):
            broker_module.validate_args(schema, {"phase": "prove", "retain_env": "DATABASE_URL"})


class BrokerV19LanRouteTests(unittest.TestCase):
    """v1.9: Tailscale :8444 -> LAN gateway (#1874)."""

    BASE = "nexolab-edge-01.tail7f9b04.ts.net"

    def setUp(self) -> None:
        from unittest import mock
        self.mock = mock
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.backups = Path(self.temp.name) / "tailscale"
        for patch in (mock.patch.object(broker_module, "SERVE_BACKUP_DIR", self.backups),
                      mock.patch.object(broker_module.time, "sleep")):
            patch.start()
            self.addCleanup(patch.stop)
        self.calls: list[list[str]] = []
        self.web = {
            f"{self.BASE}:8444": {"/": "http://172.18.48.66:3000"},
            f"{self.BASE}:8443": {"/": "http://127.0.0.1:80", "/api": "http://127.0.0.1:80/api",
                                  "/inspection-login": "unix:/run/nexolab-opera-inspection/login.sock"},
            f"{self.BASE}:443": {"/": "http://127.0.0.1:18790"},
        }
        self.tcp = {"443": {"HTTPS": True}, "8443": {"HTTPS": True}, "8444": {"HTTPS": True}}
        self.build = "hZgwiFnOtHT1zzeKaTCMl"
        self.codes_before = {"/": "200", "/api/runtime-identity": "200", "/api/v1/auth/session": "404",
                             "/api/v1/telemetry/latest": "404", "/api/v1/telemetry/live": "404"}
        # #1903: the real gateway answers 400 (organization header required) before auth on telemetry/latest
        self.codes_after = {"/": "200", "/api/runtime-identity": "200", "/api/v1/auth/session": "401",
                            "/api/v1/telemetry/latest": "400", "/api/v1/telemetry/live": "101"}
        self.side_effect = None
        self.set_config_works = True

    def routed(self) -> bool:
        return self.web[f"{self.BASE}:8444"] == {"/": "http://127.0.0.1:80"}

    def broker(self) -> object:
        def runner(argv, _timeout, **_kw):
            self.calls.append(argv)
            out = ""
            if argv[:4] == ["tailscale", "serve", "status", "--json"]:
                out = json.dumps({"TCP": self.tcp, "Web": {h: {"Handlers": {k: {"Proxy": v} for k, v in hs.items()}}
                                                           for h, hs in self.web.items()}})
            elif argv[:4] == ["tailscale", "serve", "get-config", "--all"]:
                out = json.dumps({"saved": json.loads(json.dumps(self.web))})
            elif argv[:3] == ["tailscale", "serve", "--bg"]:
                port = argv[4].split("=", 1)[1]
                self.web[f"{self.BASE}:{port}"][argv[5].split("=", 1)[1]] = argv[6]
                if self.side_effect:
                    self.side_effect()
            elif argv[:4] == ["tailscale", "serve", "set-config", "--all"]:
                if self.set_config_works:
                    self.web = json.loads(Path(argv[4]).read_text())["saved"]
            elif argv[:3] == ["tailscale", "ip", "-4"]:
                out = "100.113.204.81\n"
            elif argv[0] == "curl" and "-w" in argv:
                path = argv[-1].split(":8444", 1)[1] if ":8444" in argv[-1] else ""
                out = (self.codes_after if self.routed() else self.codes_before)[path]
            elif argv[0] == "curl":
                out = json.dumps({"build_id": self.build})
            return broker_module.RunResult(0, out, False, False)
        return type("B", (), {"runner": staticmethod(runner)})()

    def apply(self) -> dict:
        return broker_module.op_tailscale_lan_route(self.broker(), {"action": "apply"})

    def test_apply_routes_8444_to_the_gateway_and_verifies_api_and_websocket(self) -> None:
        others = {h: dict(v) for h, v in self.web.items() if not h.endswith(":8444")}
        result = self.apply()
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["probe"]["/api/v1/auth/session"], "401")
        self.assertEqual(result["probe"]["/api/v1/telemetry/latest"], "400")
        self.assertEqual(result["probe"]["websocket"], "101")
        self.assertTrue(self.routed())
        self.assertEqual({h: v for h, v in self.web.items() if not h.endswith(":8444")}, others)
        changed = [c for c in self.calls if c[:3] == ["tailscale", "serve", "--bg"]]
        self.assertEqual(changed, [["tailscale", "serve", "--bg", "--yes", "--https=8444", "--set-path=/",
                                    "http://127.0.0.1:80"]])
        self.assertFalse([c for c in self.calls if "funnel" in c])
        backups = list(self.backups.glob("lan-route-before-8444-*.json"))
        self.assertEqual(len(backups), 1)
        self.assertEqual(oct(backups[0].stat().st_mode & 0o777), "0o600")

    def test_apply_refuses_unknown_shapes_and_pre_stage2_builds_without_changes(self) -> None:
        for handlers in ({"/": "http://127.0.0.1:80"}, {"/": "http://10.0.0.5:3000"},
                         {"/": "http://172.18.48.66:3000", "/api": "http://172.18.48.66:8082/api"},
                         {"/": "http://8.8.8.8:3000"}):
            self.web[f"{self.BASE}:8444"] = handlers
            with self.assertRaises(broker_module.Rejected):
                self.apply()
        self.web[f"{self.BASE}:8444"] = {"/": "http://172.18.48.66:3000"}
        self.build = broker_module.PRE_STAGE2_BUILD
        with self.assertRaises(broker_module.Rejected):
            self.apply()
        self.assertFalse([c for c in self.calls if c[:3] == ["tailscale", "serve", "--bg"]])

    def test_failed_verification_restores_the_saved_configuration(self) -> None:
        original = json.loads(json.dumps(self.web))
        self.codes_after["/api/v1/telemetry/live"] = "404"     # no WebSocket upgrade
        result = self.apply()
        self.assertFalse(result["ok"])
        self.assertTrue(result["restored"])
        self.assertEqual(self.web, original)

    def test_a_side_effect_on_another_port_fails_and_restores(self) -> None:
        original = json.loads(json.dumps(self.web))

        def touch_funnel() -> None:
            self.web[f"{self.BASE}:443"]["/"] = "http://127.0.0.1:3105"
        self.side_effect = touch_funnel
        result = self.apply()
        self.assertFalse(result["ok"])
        self.assertFalse(result["others_unchanged"])
        self.assertTrue(result["restored"])
        self.assertEqual(self.web, original)

    def test_verification_errors_after_the_change_restore_the_configuration(self) -> None:
        original = json.loads(json.dumps(self.web))
        real = self.broker()

        def runner(argv, timeout, **kw):
            if argv[:3] == ["tailscale", "ip", "-4"]:
                return broker_module.RunResult(1, "", False, False)   # tailnet address lookup fails
            return real.runner(argv, timeout, **kw)
        result = broker_module.op_tailscale_lan_route(type("B", (), {"runner": staticmethod(runner)})(),
                                                      {"action": "apply"})
        self.assertFalse(result["ok"])
        self.assertIn("verification incomplete", result["probe"]["error"])
        self.assertTrue(result["restored"])
        self.assertEqual(self.web, original)

    def test_failed_apply_restores_even_when_set_config_is_ineffective(self) -> None:
        # #1903: on the Pi `serve set-config --all` exited 0 but left the new handler in place
        original = json.loads(json.dumps(self.web))
        self.set_config_works = False
        self.codes_after["/api/v1/auth/session"] = "200"     # auth not enforced: must fail and restore
        result = self.apply()
        self.assertFalse(result["ok"])
        self.assertTrue(result["restored"], result)
        self.assertEqual(result["final"], {"/": "http://172.18.48.66:3000"})
        self.assertEqual(self.web, original)
        sets = [c for c in self.calls if c[:3] == ["tailscale", "serve", "--bg"]]
        self.assertEqual(sets[-1], ["tailscale", "serve", "--bg", "--yes", "--https=8444", "--set-path=/",
                                    "http://172.18.48.66:3000"])

    def test_unverifiable_restore_is_reported_not_claimed(self) -> None:
        self.set_config_works = False
        self.codes_after["/api/v1/telemetry/live"] = "404"
        real = self.broker()

        def runner(argv, timeout, **kw):
            if argv[:3] == ["tailscale", "serve", "--bg"] and argv[-1] != "http://127.0.0.1:80":
                return broker_module.RunResult(1, "denied", False, False)   # the explicit restore fails too
            return real.runner(argv, timeout, **kw)
        result = broker_module.op_tailscale_lan_route(type("B", (), {"runner": staticmethod(runner)})(),
                                                      {"action": "apply"})
        self.assertFalse(result["ok"])
        self.assertFalse(result["restored"])
        self.assertEqual(result["restore_exits"], [1, 0])

    def test_restore_action_reapplies_the_saved_handler(self) -> None:
        self.assertTrue(self.apply()["ok"])
        handlers = list(self.backups.glob("lan-route-handler-8444-*.json"))
        self.assertEqual(len(handlers), 1)
        self.assertEqual(json.loads(handlers[0].read_text()), {"/": "http://172.18.48.66:3000"})
        self.set_config_works = False
        result = broker_module.op_tailscale_lan_route(self.broker(), {"action": "restore"})
        self.assertTrue(result["restored"], result)
        self.assertEqual(result["after"], {"/": "http://172.18.48.66:3000"})

    def test_restore_of_a_legacy_backup_is_reported_unverified(self) -> None:
        self.assertTrue(self.apply()["ok"])
        for sidecar in self.backups.glob("lan-route-handler-8444-*.json"):
            sidecar.unlink()                                   # a backup made before v1.15
        self.set_config_works = False
        result = broker_module.op_tailscale_lan_route(self.broker(), {"action": "restore"})
        self.assertIsNone(result["restored"])
        self.assertIn("unverified", result["verification"])

    def test_inspection_restore_never_picks_a_8444_backup(self) -> None:
        self.apply()
        self.assertEqual(sorted(p.name[:22] for p in self.backups.iterdir()),
                         ["lan-route-before-8444-", "lan-route-handler-8444"])
        self.assertFalse(list(self.backups.glob("serve-before-*.json")))   # the :8443 restore selector

    def test_restore_uses_the_newest_8444_backup_and_route_is_never_grantable(self) -> None:
        self.apply()
        result = broker_module.op_tailscale_lan_route(self.broker(), {"action": "restore"})
        self.assertEqual(result["after"], {"/": "http://172.18.48.66:3000"})
        op = broker_module.production_ops()["network.tailscale-lan-route"]
        self.assertEqual(op.kind, "approved")
        self.assertRegex(op.name, broker_module.NEVER_GRANTABLE)

class BrokerTelemetryStorageReportTests(unittest.TestCase):
    """#1551: PostgreSQL on-disk size and growth from lstat() only."""

    def setUp(self) -> None:
        from unittest import mock
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base = Path(self.temp.name)
        self.data = base / "_data"
        pg = self.data / "pgdata"
        (pg / "base" / "16384").mkdir(parents=True)
        (pg / "pg_wal").mkdir()
        (pg / "PG_VERSION").write_text("16\n")
        (pg / "base" / "16384" / "24601").write_bytes(b"x" * 300_000)
        (pg / "base" / "16384" / "24601.1").write_bytes(b"x" * 200_000)
        (pg / "base" / "16384" / "24601_fsm").write_bytes(b"x" * 10_000)
        (pg / "base" / "16384" / "24700").write_bytes(b"x" * 50_000)
        (pg / "pg_wal" / "000000010000000000000001").write_bytes(b"x" * 100_000)
        (pg / "base" / "16384" / "secret-link").symlink_to(base)
        self.growth = base / "growth.jsonl"
        self.calls: list[list[str]] = []
        for patch in (mock.patch.object(broker_module, "GROWTH_FILE", self.growth),
                      mock.patch.object(broker_module, "free_bytes", lambda *_a: 21 * 1024**3)):
            patch.start()
            self.addCleanup(patch.stop)

    def broker(self, mount: str | None = None) -> object:
        mountpoint = mount or "/var/lib/docker/volumes/nexolab-central-postgres-data/_data"

        def runner(argv, _timeout, **_kw):
            self.calls.append(argv)
            return broker_module.RunResult(0, mountpoint + "\n", False, False)
        return type("B", (), {"runner": staticmethod(runner)})()

    def report(self) -> dict:
        with unittest.mock.patch.object(broker_module, "volume_mountpoint", lambda _b, _n: self.data):
            return broker_module.op_telemetry_storage_report(self.broker(), {})

    def test_report_groups_relation_files_and_wal_without_reading_contents(self) -> None:
        result = self.report()
        usage = result["usage"]
        self.assertEqual(usage["largest_relfiles"][0]["relfile"], "16384/24601")
        self.assertGreaterEqual(usage["largest_relfiles"][0]["bytes"], 510_000)
        self.assertGreaterEqual(usage["wal_bytes"], 100_000)
        self.assertFalse(result["file_contents_read"])
        self.assertIsNone(result["growth"]["cluster_bytes_per_day"])
        self.assertEqual(oct(self.growth.stat().st_mode & 0o777), "0o600")

    def test_growth_and_days_to_reserve_from_an_older_snapshot(self) -> None:
        now = time.time()
        current = broker_module.pg_disk_usage(self.data)
        older = {"ts": int(now - 86400), "cluster_bytes": current["cluster_bytes"] - 530_000_000,
                 "relfiles": {"16384/24601": current["largest_relfiles"][0]["bytes"] - 500_000_000}}
        broker_module.write_growth([older], self.growth)
        result = self.report()
        per_day = result["growth"]["cluster_bytes_per_day"]
        self.assertAlmostEqual(per_day, 530_000_000, delta=5_000_000)
        self.assertAlmostEqual(result["growth"]["relfiles_bytes_per_day"]["16384/24601"], 500_000_000, delta=5_000_000)
        self.assertAlmostEqual(result["days_to_reserve"], 1024**3 / per_day, places=0)
        self.assertEqual(result["snapshots"], 2)

    def test_volume_mountpoint_is_validated_and_source_never_runs_sql(self) -> None:
        self.assertEqual(broker_module.volume_mountpoint(self.broker(), "nexolab-central-postgres-data"),
                         Path("/var/lib/docker/volumes/nexolab-central-postgres-data/_data"))
        with self.assertRaises(broker_module.Rejected):
            broker_module.volume_mountpoint(self.broker("/home/x/_data"), "v")
        source = BROKER.read_text()
        part = source[source.index("def pg_disk_usage"):source.index("def growth_per_day")]
        self.assertNotIn("open(", part)
        self.assertNotIn("read_", part)
        op = broker_module.production_ops()["telemetry.storage-report"]
        self.assertEqual((op.kind, op.heavy), ("read", True))


class BrokerWorkspaceRetentionTests(unittest.TestCase):
    """#1876: read-only workspace report and owner-approved, manifest-bound workspace removal."""

    def setUp(self) -> None:
        from unittest import mock
        self.mock = mock
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base = Path(self.temp.name)
        self.home = base / "owner"
        self.root = self.home / "commander-workspaces"
        self.root.mkdir(parents=True)
        self.inbox = base / "dev" / "operator-inbox"
        self.inbox.mkdir(parents=True)
        self.records = base / "records"
        (self.records).mkdir()
        self.checkout = base / "dev" / "nexolab-platform"
        (self.checkout / "docs").mkdir(parents=True)
        (self.checkout / ".project").mkdir()
        self.calls: list[list[str]] = []
        for patch in (mock.patch.object(broker_module, "deploy_account",
                                        lambda _b: (os.environ.get("USER", "x"), self.home, os.getgid())),
                      mock.patch.object(broker_module, "inbox_dir", lambda _b: self.inbox),
                      mock.patch.object(broker_module, "REFERENCE_ROOTS", (self.records, self.root)),
                      mock.patch.object(broker_module, "PROTECTED_IMAGES_FILE", base / "absent")):
            patch.start()
            self.addCleanup(patch.stop)
        import pwd
        self.user = pwd.getpwuid(os.getuid()).pw_name
        user_patch = mock.patch.object(broker_module, "deploy_account", lambda _b: (self.user, self.home, os.getgid()))
        user_patch.start()
        self.addCleanup(user_patch.stop)

    def workspace(self, name: str, mib: int = 1, text: str = "") -> Path:
        path = self.root / name
        (path / "artifact").mkdir(parents=True)
        (path / "artifact" / "blob.bin").write_bytes(os.urandom(mib * 1024 * 1024))
        if text:
            (path / "notes.txt").write_text(text)
        return path

    def broker(self) -> object:
        def runner(argv, _timeout, **_kw):
            self.calls.append(argv)
            if "/usr/bin/rm" in argv:
                import shutil
                shutil.rmtree(argv[-1])
            return broker_module.RunResult(0, "", False, False)
        return type("B", (), {"runner": staticmethod(runner)})()

    def manifest(self, entries: list[tuple[str, int]]) -> str:
        data = json.dumps({"purpose": "test", "workspaces": [{"name": n, "bytes": b} for n, b in entries]}).encode()
        sha = hashlib.sha256(data).hexdigest()
        (self.inbox / f"{sha}.json").write_bytes(data)
        return sha

    def size(self, name: str) -> int:
        return broker_module.tree_bytes(self.root / name, [10_000])[0]

    def test_report_classifies_candidates_protected_and_referenced(self) -> None:
        self.workspace("nexolab-1560-ui-release-staging")
        self.workspace("nexolab-1638-release-f0295409")
        self.workspace("nexolab-1518-recovery-3aaec39a")
        self.workspace("nexolab-wp2c-stage2")
        self.workspace("someone-else")
        (self.checkout / ".project" / "LAST_CHECKPOINT.json").write_text(
            '{"frontend_runtime_evidence": "commander-workspaces/nexolab-1638-release-f0295409/report.json"}\n')
        result = broker_module.op_storage_workspace_report(self.broker(), {})
        rows = {r["name"]: r for r in result["workspaces"]}
        self.assertEqual(rows["nexolab-1560-ui-release-staging"]["class"], "candidate")
        self.assertEqual(rows["nexolab-1638-release-f0295409"]["class"], "referenced")
        self.assertEqual(rows["nexolab-1518-recovery-3aaec39a"]["class"], "protected")
        self.assertEqual(rows["nexolab-wp2c-stage2"]["class"], "protected")
        self.assertEqual(rows["<non-nexolab-workspace>"]["class"], "other")
        self.assertEqual(result["eligible"], 1)
        self.assertGreater(result["eligible_bytes"], 1024 * 1024)
        self.assertFalse([c for c in self.calls if "/usr/bin/rm" in c])

    def status(self, result: dict) -> dict:
        return {r["name"]: r["status"] for r in result["removed"]}

    def test_removal_deletes_only_the_approved_unreferenced_workspace_as_the_owner(self) -> None:
        keep = self.workspace("nexolab-1569-ui-release-staging.SyxIOk")
        self.workspace("nexolab-1560-ui-release-staging")
        sha = self.manifest([("nexolab-1560-ui-release-staging", self.size("nexolab-1560-ui-release-staging"))])
        result = broker_module.op_storage_remove_workspaces(self.broker(), {"manifest_sha256": sha})
        self.assertEqual(self.status(result), {"nexolab-1560-ui-release-staging": "removed"})
        self.assertTrue(keep.is_dir())
        rm = [c for c in self.calls if "/usr/bin/rm" in c]
        self.assertEqual(len(rm), 1)
        self.assertIn(f"--uid={self.user}", rm[0])
        self.assertEqual(rm[0][rm[0].index("/usr/bin/rm"):-1], ["/usr/bin/rm", "-r", "--one-file-system",
                                                                 "--preserve-root", "--"])
        self.assertNotIn("-f", rm[0])

    def test_referenced_or_grown_workspaces_are_skipped_and_the_rest_removed(self) -> None:
        self.workspace("nexolab-1603-release-artifacts")
        (self.records / "baseline.json").write_text('{"rollback": "commander-workspaces/nexolab-1603-release-artifacts"}\n')
        self.workspace("nexolab-1575-publish.ciUiJRqw")
        (self.checkout / "docs" / "x.md").write_text("evidence in nexolab-1575-publish.ciUiJRqw/report.json\n")
        self.workspace("nexolab-1520-artifacts-4be678f6", mib=2)
        self.workspace("nexolab-1643-inputs")
        sha = self.manifest([("nexolab-1603-release-artifacts", 10 * 1024 * 1024),
                             ("nexolab-1575-publish.ciUiJRqw", 10 * 1024 * 1024),
                             ("nexolab-1520-artifacts-4be678f6", 512 * 1024),          # grew beyond approval
                             ("nexolab-1643-inputs", 10 * 1024 * 1024)])
        result = broker_module.op_storage_remove_workspaces(self.broker(), {"manifest_sha256": sha})
        self.assertEqual(self.status(result), {"nexolab-1603-release-artifacts": "skipped_referenced",
                                               "nexolab-1575-publish.ciUiJRqw": "skipped_referenced",
                                               "nexolab-1520-artifacts-4be678f6": "skipped_larger_than_approved",
                                               "nexolab-1643-inputs": "removed"})
        for name in ("nexolab-1603-release-artifacts", "nexolab-1575-publish.ciUiJRqw", "nexolab-1520-artifacts-4be678f6"):
            self.assertTrue((self.root / name).is_dir(), name)

    def test_protection_survives_many_ordinary_references_and_oversized_records(self) -> None:
        # #1876 review: 25 ordinary hits first must not hide a later checkpoint reference
        self.workspace("nexolab-1643-inputs")
        self.workspace("nexolab-1560-ui-release-staging")
        for n in range(25):
            self.workspace(f"nexolab-9{n:03d}-other", text="copied from nexolab-1643-inputs\n")
        (self.checkout / ".project" / "LAST_CHECKPOINT.json").write_text('{"x": "nexolab-1643-inputs"}\n')
        # an oversized record naming the other workspace, beyond the per-file read size
        big = self.checkout / ".project" / "evidence.json"
        with mock_patch_max(1024):
            big.write_text("x" * 5000 + " nexolab-1560-ui-release-staging " + "y" * 5000 + "\n")
            sha = self.manifest([("nexolab-1643-inputs", 10 * 1024 * 1024),
                                 ("nexolab-1560-ui-release-staging", 10 * 1024 * 1024)])
            result = broker_module.op_storage_remove_workspaces(self.broker(), {"manifest_sha256": sha})
        self.assertEqual(self.status(result), {"nexolab-1643-inputs": "skipped_referenced",
                                               "nexolab-1560-ui-release-staging": "skipped_referenced"})
        self.assertTrue((self.root / "nexolab-1643-inputs").is_dir())
        self.assertTrue((self.root / "nexolab-1560-ui-release-staging").is_dir())

    def test_recovery_records_inside_another_workspace_protect_whatever_the_line_says(self) -> None:
        self.workspace("nexolab-1643-inputs")
        catalog = self.root / "nexolab-1518-recovery-3aaec39a" / "recovery" / "catalog.json"
        catalog.parent.mkdir(parents=True)
        catalog.write_text('{"path": "/home/nexolab/commander-workspaces/nexolab-1643-inputs/artifact"}\n')
        sha = self.manifest([("nexolab-1643-inputs", 10 * 1024 * 1024)])
        result = broker_module.op_storage_remove_workspaces(self.broker(), {"manifest_sha256": sha})
        self.assertEqual(self.status(result), {"nexolab-1643-inputs": "skipped_referenced"})
        self.assertTrue((self.root / "nexolab-1643-inputs").is_dir())

    def test_an_unreadable_protection_record_refuses_removal(self) -> None:
        self.workspace("nexolab-1643-inputs")
        record = self.records / "baseline.json"
        record.write_text('{"rollback": "nexolab-1643-inputs"}\n')
        real_open = os.open

        def failing_open(path, flags, *a, **kw):
            if str(path) == str(record):
                raise OSError(5, "Input/output error")
            return real_open(path, flags, *a, **kw)
        sha = self.manifest([("nexolab-1643-inputs", 10 * 1024 * 1024)])
        with self.mock.patch.object(broker_module.os, "open", failing_open):
            with self.assertRaises(broker_module.Rejected):
                broker_module.op_storage_remove_workspaces(self.broker(), {"manifest_sha256": sha})
        self.assertFalse([c for c in self.calls if "/usr/bin/rm" in c])
        self.assertTrue((self.root / "nexolab-1643-inputs").is_dir())

    def test_ineligible_names_links_and_missing_dirs_refuse_the_whole_manifest(self) -> None:
        self.workspace("nexolab-1643-inputs")
        for name in ("nexolab-1518-recovery-3aaec39a", "nexolab-platform", "nexolab-wp2c-stage3", "other-tool",
                     "nexolab-dr-a-20261126", "../nexolab-1560", "nexolab-9999-missing"):
            if WORKSPACE_SAFE(name) and name != "nexolab-9999-missing":
                self.workspace(name)
            sha = self.manifest([("nexolab-1643-inputs", 10 * 1024 * 1024), (name, 1024)])
            with self.assertRaises(broker_module.Rejected):
                broker_module.op_storage_remove_workspaces(self.broker(), {"manifest_sha256": sha})
        (self.root / "nexolab-1561-link").symlink_to(self.root / "nexolab-1643-inputs")
        sha = self.manifest([("nexolab-1561-link", 1024)])
        with self.assertRaises(broker_module.Rejected):
            broker_module.op_storage_remove_workspaces(self.broker(), {"manifest_sha256": sha})
        self.assertFalse([c for c in self.calls if "/usr/bin/rm" in c])
        self.assertTrue((self.root / "nexolab-1643-inputs").is_dir())

    def test_ops_are_registered_and_removal_is_never_grantable(self) -> None:
        ops = broker_module.production_ops()
        self.assertEqual((ops["storage.workspace-report"].kind, ops["storage.workspace-report"].heavy), ("read", True))
        self.assertEqual(ops["storage.remove-workspaces"].kind, "approved")
        self.assertRegex("storage.remove-workspaces", broker_module.NEVER_GRANTABLE)


def mock_patch_max(size: int):
    from unittest import mock
    return mock.patch.object(broker_module, "REFERENCE_MAX_FILE", size)


def WORKSPACE_SAFE(name: str) -> bool:
    return "/" not in name and ".." not in name


class BrokerWorkspacePathTests(unittest.TestCase):
    """DR space (#1428): read-only tree of a protected checkout and owner-approved sub-path removal."""

    def setUp(self) -> None:
        BrokerWorkspaceRetentionTests.setUp(self)  # same owner home, inbox, records and patched account
        self.repo = self.root / "nexolab-platform"
        (self.repo / "src").mkdir(parents=True)
        (self.repo / "docs").mkdir()
        (self.repo / "src" / "a.py").write_text("print('a')\n")
        (self.repo / "docs" / "x.md").write_text("# x\n")
        (self.repo / ".gitignore").write_text("node_modules/\n")
        self.git("init", "-q")
        self.git("add", "-A")
        self.git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "init")
        (self.repo / "src" / "a.py").write_text("print('uncommitted')\n")      # uncommitted change
        (self.repo / "node_modules" / "pkg").mkdir(parents=True)
        (self.repo / "node_modules" / "pkg" / "index.js").write_bytes(b"x" * 65536)
        (self.repo / "guarded-update-1313-df5485f6" / "images").mkdir(parents=True)
        (self.repo / "guarded-update-1313-df5485f6" / "images" / "a.tar").write_bytes(os.urandom(256 * 1024))
        (self.repo / "guarded-update-1313-df5485f6" / "README.md").write_text("guarded-update-1313-df5485f6\n")
        (self.repo / "recovery-pack").mkdir()
        (self.repo / "recovery-pack" / "bundle.tar").write_bytes(b"r" * 4096)
        (self.repo / "vendor-clone" / ".git").mkdir(parents=True)
        (self.repo / "vendor-clone" / "f.txt").write_text("nested\n")

    def git(self, *args: str) -> None:
        subprocess.run(["git", "-C", str(self.repo), *args], check=True, capture_output=True)

    def broker(self) -> object:
        def runner(argv, timeout, **_kw):
            self.calls.append(argv)
            if broker_module.GIT_BIN in argv:
                cmd = ["git", *argv[argv.index(broker_module.GIT_BIN) + 1:]]
                done = subprocess.run(cmd, capture_output=True, timeout=timeout)
                return broker_module.RunResult(done.returncode, done.stdout.decode(), False, False)
            if "/usr/bin/rm" in argv:
                target = Path(argv[-1])
                shutil.rmtree(target) if target.is_dir() and not target.is_symlink() else target.unlink()
            return broker_module.RunResult(0, "", False, False)
        return type("B", (), {"runner": staticmethod(runner)})()

    def paths_manifest(self, entries: list[tuple[str, int]], workspace: str = "nexolab-platform") -> str:
        data = json.dumps({"purpose": "test", "workspace": workspace,
                           "paths": [{"path": p, "bytes": b} for p, b in entries]}).encode()
        sha = hashlib.sha256(data).hexdigest()
        (self.inbox / f"{sha}.json").write_bytes(data)
        return sha

    def test_tree_classifies_git_state_and_hints_without_changes(self) -> None:
        result = broker_module.op_storage_workspace_tree(self.broker(), {"workspace": "nexolab-platform", "path": ""})
        rows = {r["path"]: r for r in result["rows"]}
        self.assertEqual(rows["node_modules"]["git"], "ignored")
        self.assertTrue(rows["node_modules"]["regenerable_name"])
        self.assertEqual(rows["guarded-update-1313-df5485f6"]["git"], "untracked")
        self.assertEqual(rows["src"]["git"], "modified")
        self.assertEqual(rows["docs"]["git"], "tracked")
        self.assertTrue(rows["recovery-pack"]["recovery_like"])
        self.assertTrue(rows["vendor-clone"]["nested_repository"])
        self.assertEqual(result["uncommitted_tracked_changes"], ["src/a.py"])
        self.assertIn([".tar", rows["guarded-update-1313-df5485f6"]["largest_suffixes"][0][1]],
                      rows["guarded-update-1313-df5485f6"]["largest_suffixes"])
        self.assertFalse([c for c in self.calls if "/usr/bin/rm" in c])
        git_calls = [c for c in self.calls if broker_module.GIT_BIN in c]
        self.assertTrue(git_calls)
        for call in git_calls:
            self.assertIn("core.hooksPath=/dev/null", call)
            self.assertTrue({"status", "ls-tree"} & set(call))
        self.assertEqual(rows["guarded-update-1313-df5485f6"]["shared_bytes"], 0)
        self.assertEqual(rows["guarded-update-1313-df5485f6"]["freeable_bytes"],
                         rows["guarded-update-1313-df5485f6"]["bytes"])
        self.assertGreater(result["freeable_bytes_ignored_or_untracked"], 0)
        sub = broker_module.op_storage_workspace_tree(self.broker(), {"workspace": "nexolab-platform",
                                                                     "path": "guarded-update-1313-df5485f6"})
        self.assertEqual({r["path"] for r in sub["rows"]}, {"guarded-update-1313-df5485f6/images",
                                                            "guarded-update-1313-df5485f6/README.md"})

    def test_hard_links_are_counted_once_and_shared_ones_are_not_freeable(self) -> None:
        blob = self.repo / "guarded-update-1313-df5485f6" / "images" / "a.tar"
        os.link(blob, self.repo / "guarded-update-1313-df5485f6" / "images" / "a-copy.tar")   # same inode twice
        (self.repo / "release-1376-energy-export").mkdir()
        os.link(blob, self.repo / "release-1376-energy-export" / "a.tar")                  # shared with outside
        inside = broker_module.tree_usage(self.repo / "guarded-update-1313-df5485f6", [1000])
        blob_bytes = blob.lstat().st_blocks * 512
        self.assertLess(inside["bytes"], 2 * blob_bytes)
        self.assertEqual(inside["shared_bytes"], blob_bytes)
        self.assertEqual(inside["freeable_bytes"], inside["bytes"] - blob_bytes)
        both = broker_module.tree_usage(self.repo, [10_000])
        self.assertEqual(both["shared_bytes"], 0)

    def test_removal_keeps_tracked_modified_recovery_and_nested_paths(self) -> None:
        sha = self.paths_manifest([("node_modules", 10 ** 7), ("guarded-update-1313-df5485f6", 10 ** 7),
                                   ("src", 10 ** 7), ("docs", 10 ** 7), ("recovery-pack", 10 ** 7),
                                   ("vendor-clone", 10 ** 7)])
        result = broker_module.op_storage_remove_workspace_paths(self.broker(), {"manifest_sha256": sha})
        status = {r["path"]: r["status"] for r in result["removed"]}
        self.assertEqual(status, {"node_modules": "removed", "guarded-update-1313-df5485f6": "removed",
                                  "src": "skipped_contains_tracked_files", "docs": "skipped_contains_tracked_files",
                                  "recovery-pack": "skipped_recovery_like_name",
                                  "vendor-clone": "skipped_nested_repository"})
        self.assertEqual((self.repo / "src" / "a.py").read_text(), "print('uncommitted')\n")
        self.assertTrue((self.repo / "recovery-pack" / "bundle.tar").exists())
        self.assertTrue((self.repo / "vendor-clone" / "f.txt").exists())
        self.assertFalse((self.repo / "node_modules").exists())

    def test_an_outside_rollback_record_protects_but_a_self_reference_does_not(self) -> None:
        sha = self.paths_manifest([("guarded-update-1313-df5485f6", 10 ** 7)])
        (self.records / "release.json").write_text('{"rollback_bundle": "guarded-update-1313-df5485f6/images"}\n')
        result = broker_module.op_storage_remove_workspace_paths(self.broker(), {"manifest_sha256": sha})
        self.assertEqual(result["removed"][0]["status"], "skipped_referenced")
        self.assertTrue((self.repo / "guarded-update-1313-df5485f6").exists())
        (self.records / "release.json").unlink()
        result = broker_module.op_storage_remove_workspace_paths(self.broker(), {"manifest_sha256": sha})
        self.assertEqual(result["removed"][0]["status"], "removed")       # its own README names it

    def test_regenerable_name_must_be_ignored_and_size_is_bounded(self) -> None:
        (self.repo / ".gitignore").write_text("")                           # node_modules no longer ignored
        (self.repo / "cache-out").mkdir()
        (self.repo / "cache-out" / "big.bin").write_bytes(os.urandom(512 * 1024))
        sha = self.paths_manifest([("node_modules", 10 ** 7), ("cache-out", 4096)])
        result = broker_module.op_storage_remove_workspace_paths(self.broker(), {"manifest_sha256": sha})
        status = {r["path"]: r["status"] for r in result["removed"]}
        self.assertEqual(status, {"node_modules": "skipped_regenerable_name_not_ignored",
                                  "cache-out": "skipped_larger_than_approved"})

    def test_descendant_evidence_worktrees_and_incomplete_scans_refuse_removal(self) -> None:
        # #1906 review: evidence below a candidate, a linked worktree (.git file) and an exhausted scan
        (self.repo / "scratch" / "evidence").mkdir(parents=True)
        (self.repo / "scratch" / "evidence" / "report.json").write_text("{}")
        (self.repo / "scratch2" / "linked").mkdir(parents=True)
        (self.repo / "scratch2" / "linked" / ".git").write_text("gitdir: /elsewhere/.git/worktrees/linked\n")
        (self.repo / "scratch2" / "linked" / "work.py").write_text("uncommitted\n")
        (self.repo / "scratch3").mkdir()
        (self.repo / "scratch3" / "rollback-receipt.json").write_text("{}")
        (self.repo / "node_modules" / "keyv").mkdir()                    # a package name, not a key
        (self.repo / "node_modules" / "keyv" / "index.js").write_text("x")
        sha = self.paths_manifest([("scratch", 10 ** 7), ("scratch2", 10 ** 7), ("scratch3", 10 ** 7),
                                   ("node_modules", 10 ** 7)])
        result = broker_module.op_storage_remove_workspace_paths(self.broker(), {"manifest_sha256": sha})
        status = {r["path"]: r["status"] for r in result["removed"]}
        self.assertEqual(status, {"scratch": "skipped_protected_descendant",
                                  "scratch2": "skipped_nested_repository",
                                  "scratch3": "skipped_protected_descendant", "node_modules": "removed"})
        self.assertTrue((self.repo / "scratch" / "evidence" / "report.json").exists())
        self.assertTrue((self.repo / "scratch2" / "linked" / "work.py").exists())
        tree = broker_module.op_storage_workspace_tree(self.broker(), {"workspace": "nexolab-platform", "path": ""})
        rows = {r["path"]: r for r in tree["rows"]}
        self.assertTrue(rows["scratch2"]["nested_repository"])
        self.assertEqual(rows["scratch"]["protected_descendants"], ["evidence"])
        (self.repo / "bulk").mkdir()
        for i in range(30):
            (self.repo / "bulk" / f"f{i}").write_text("x")
        sha = self.paths_manifest([("bulk", 10 ** 7)])
        with self.mock.patch.object(broker_module, "WORKSPACE_WALK_MAX", 10):
            result = broker_module.op_storage_remove_workspace_paths(self.broker(), {"manifest_sha256": sha})
        self.assertEqual(result["removed"][0]["status"], "skipped_safety_scan_incomplete")
        self.assertTrue((self.repo / "bulk" / "f29").exists())

    def test_an_evidence_file_selected_directly_is_kept_and_hard_links_fit_the_inventory_size(self) -> None:
        (self.repo / "receipt.json").write_text("{}")
        (self.repo / "tls.pem").write_text("x")
        (self.repo / "dedupe").mkdir()
        (self.repo / "dedupe" / "a.bin").write_bytes(b"d" * 65536)
        os.link(self.repo / "dedupe" / "a.bin", self.repo / "dedupe" / "b.bin")
        inventory = broker_module.tree_usage(self.repo / "dedupe", [100])["bytes"]
        sha = self.paths_manifest([("receipt.json", 10 ** 6), ("tls.pem", 10 ** 6), ("dedupe", inventory)])
        result = broker_module.op_storage_remove_workspace_paths(self.broker(), {"manifest_sha256": sha})
        status = {r["path"]: r["status"] for r in result["removed"]}
        self.assertEqual(status, {"receipt.json": "skipped_recovery_like_name", "tls.pem": "skipped_recovery_like_name",
                                  "dedupe": "removed"})
        self.assertTrue((self.repo / "receipt.json").exists())

    def test_a_record_in_one_candidate_protects_another_and_shared_base_names_are_refused(self) -> None:
        for name in ("old-build", "current-build"):
            (self.repo / name / "bundle").mkdir(parents=True)
            (self.repo / name / "bundle" / "data.bin").write_bytes(b"b" * 4096)
        (self.repo / "current-build" / "notes.json").write_text('{"rollback_bundle": "old-build"}\n')
        sha = self.paths_manifest([("old-build/bundle", 10 ** 6), ("current-build/bundle", 10 ** 6)])
        with self.assertRaises(broker_module.Rejected):
            broker_module.op_storage_remove_workspace_paths(self.broker(), {"manifest_sha256": sha})
        sha = self.paths_manifest([("old-build", 10 ** 6), ("current-build", 10 ** 6)])
        result = broker_module.op_storage_remove_workspace_paths(self.broker(), {"manifest_sha256": sha})
        status = {r["path"]: r["status"] for r in result["removed"]}
        self.assertEqual(status["old-build"], "skipped_referenced")        # named by a record in current-build
        self.assertTrue((self.repo / "old-build" / "bundle" / "data.bin").exists())

    def test_sub_path_scans_never_exclude_the_whole_workspace_and_nested_ancestors_protect(self) -> None:
        other = self.root / "nexolab-export"                                 # base name = workspace name
        (other / "dist" / "nexolab-export").mkdir(parents=True)
        (other / "dist" / "nexolab-export" / "image.tar").write_bytes(b"i" * 4096)
        (other / "docs").mkdir()
        (other / "docs" / "release.json").write_text('{"rollback_bundle": "dist/nexolab-export/image.tar"}\n')
        subprocess.run(["git", "-C", str(other), "init", "-q"], check=True)
        sha = self.paths_manifest([("dist/nexolab-export", 10 ** 6)], workspace="nexolab-export")
        result = broker_module.op_storage_remove_workspace_paths(self.broker(), {"manifest_sha256": sha})
        self.assertEqual(result["removed"][0]["status"], "skipped_referenced")
        self.assertTrue((other / "dist" / "nexolab-export" / "image.tar").exists())
        (self.repo / "node_modules" / "nested" / ".git").mkdir(parents=True)
        (self.repo / "node_modules" / "nested" / "src").mkdir()
        (self.repo / "node_modules" / "nested" / "src" / "work.py").write_text("uncommitted\n")
        sha = self.paths_manifest([("node_modules/nested/src", 10 ** 6)])
        result = broker_module.op_storage_remove_workspace_paths(self.broker(), {"manifest_sha256": sha})
        self.assertEqual(result["removed"][0]["status"], "skipped_inside_nested_repository")
        self.assertTrue((self.repo / "node_modules" / "nested" / "src" / "work.py").exists())

    def test_bare_repositories_are_protected_below_and_above_a_candidate(self) -> None:
        bare = self.repo / "scratch" / "mirror.git"
        subprocess.run(["git", "init", "-q", "--bare", str(bare)], check=True)
        (bare / "hooks-copy").mkdir()
        (bare / "hooks-copy" / "post-receive").write_text("#!/bin/sh\n")
        sha = self.paths_manifest([("scratch", 10 ** 7)])
        result = broker_module.op_storage_remove_workspace_paths(self.broker(), {"manifest_sha256": sha})
        self.assertEqual(result["removed"][0]["status"], "skipped_nested_repository")
        sha = self.paths_manifest([("scratch/mirror.git/hooks-copy", 10 ** 7)])
        result = broker_module.op_storage_remove_workspace_paths(self.broker(), {"manifest_sha256": sha})
        self.assertEqual(result["removed"][0]["status"], "skipped_inside_nested_repository")
        self.assertTrue((bare / "HEAD").exists())

    def test_receipt_directories_below_protect_and_a_file_never_protects_itself(self) -> None:
        (self.repo / "scratch" / "receipts").mkdir(parents=True)
        (self.repo / "scratch" / "receipts" / "run.json").write_text("{}")
        (self.repo / "notes-1234.txt").write_text("notes-1234.txt\n")
        sha = self.paths_manifest([("scratch", 10 ** 7), ("notes-1234.txt", 10 ** 6)])
        result = broker_module.op_storage_remove_workspace_paths(self.broker(), {"manifest_sha256": sha})
        status = {r["path"]: r["status"] for r in result["removed"]}
        self.assertEqual(status, {"scratch": "skipped_protected_descendant", "notes-1234.txt": "removed"})
        self.assertTrue((self.repo / "scratch" / "receipts" / "run.json").exists())

    def test_paths_are_validated_and_removal_is_never_grantable(self) -> None:
        (self.repo / "link").symlink_to(self.repo / "docs")
        for bad in ("../nexolab-other", ".git", "src/../docs", "link", "missing"):
            sha = self.paths_manifest([(bad, 10)])
            with self.assertRaises(broker_module.Rejected, msg=bad):
                broker_module.op_storage_remove_workspace_paths(self.broker(), {"manifest_sha256": sha})
        sha = self.paths_manifest([("node_modules", 10 ** 7), ("node_modules/pkg", 10 ** 7)])
        with self.assertRaises(broker_module.Rejected):
            broker_module.op_storage_remove_workspace_paths(self.broker(), {"manifest_sha256": sha})
        with self.assertRaises(broker_module.Rejected):
            broker_module.op_storage_workspace_tree(self.broker(), {"workspace": "other", "path": ""})
        self.assertFalse([c for c in self.calls if "/usr/bin/rm" in c])
        ops = broker_module.production_ops()
        self.assertEqual(ops["storage.workspace-tree"].kind, "read")
        self.assertEqual(ops["storage.remove-workspace-paths"].kind, "approved")
        self.assertRegex("storage.remove-workspace-paths", broker_module.NEVER_GRANTABLE)


class BrokerInboxArtifactTests(unittest.TestCase):
    """#1428 space: release ZIPs in the inbox are removed only when no live, rollback or record depends on them."""

    LIVE = ("ade0cdab" + "1" * 32, "Ok6BPioQ5LLKOeT4u1uH0")
    ROLLBACK = ("84cf45e7" + "2" * 32, "hZgwiFnOtHT1zzeKaTCMl")
    OLD = ("47e9dd94" + "3" * 32, "aZLeJ3e4oo4Xd5wTt-uRU")
    OLD_HTTPS = ("47e9dd94" + "3" * 32, "30zMx48UZ8ATG5QCPdL_Z")

    def setUp(self) -> None:
        from unittest import mock
        self.mock = mock
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base = Path(self.temp.name)
        self.home = base / "owner"
        (self.home / "commander-workspaces").mkdir(parents=True)
        self.inbox = base / "dev" / "operator-inbox"
        self.inbox.mkdir(parents=True)
        self.records = base / "records"
        self.records.mkdir()
        self.releases = base / "releases"
        self.releases.mkdir()
        self.state = base / "https-state.json"
        self.stack = [("7db6e1a8" + "4" * 32, "CWBsCWWebOZGHa5YyWp18"), self.OLD_HTTPS, ("84cf45e7" + "2" * 32, "hUzaQBG5v2tGcLVYrU3qL"),
                      (self.LIVE[0], "RIdAJppQzsL70Fu-K7MIm")]
        self.write_state()
        reports = self.home / broker_module.STAGE2_WORKSPACE / "reports"
        reports.mkdir(parents=True)
        (reports / "execute-20261130T080000000000Z.json").write_text(json.dumps(
            {"outcome": "STAGE2_FRONTEND_GREEN", "rollback": {"source": self.ROLLBACK[0], "build_id": self.ROLLBACK[1]}}))
        import pwd
        user = pwd.getpwuid(os.getuid()).pw_name
        self.checkout = base / "dev" / "nexolab-platform"
        (self.checkout / "docs").mkdir(parents=True)
        (self.checkout / ".project").mkdir()
        for patch in (mock.patch.object(broker_module, "deploy_account", lambda _b: (user, self.home, os.getgid())),
                      mock.patch.object(broker_module, "inbox_dir", lambda _b: self.inbox),
                      mock.patch.object(broker_module, "REFERENCE_ROOTS", (self.records, self.home / "commander-workspaces")),
                      mock.patch.object(broker_module, "HTTPS_STATE_FILE", self.state),
                      mock.patch.object(broker_module, "HTTPS_RELEASES", self.releases),
                      mock.patch.object(broker_module, "lan_dashboard_build", lambda _b: self.LIVE[1])):
            patch.start()
            self.addCleanup(patch.stop)
        self.calls: list[list[str]] = []

    def write_state(self) -> None:
        self.state.write_text(json.dumps({"schema": 2, "stack": [{"source": s, "build": b} for s, b in self.stack]}))

    def artifact(self, identity: tuple[str, str], https: bool = False) -> str:
        import io
        import zipfile
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            archive.writestr("frontend-source-sha.txt", identity[0] + "\n")
            archive.writestr("frontend-build-id.txt", identity[1] + "\n")
            archive.writestr("frontend-runtime-contract.txt", f"external_https_stage={'true' if https else 'false'}\n")
            archive.writestr("frontend-runtime.tar.gz", os.urandom(2048))
        data = buffer.getvalue()
        sha = hashlib.sha256(data).hexdigest()
        (self.inbox / f"{sha}.zip").write_bytes(data)
        return sha

    https_live: str | None = None

    def broker(self) -> object:
        def runner(argv, _timeout, **_kw):
            self.calls.append(argv)
            if "/usr/bin/rm" in argv:
                Path(argv[-1]).unlink()
            if argv[:1] == ["curl"] and argv[-1] == broker_module.HTTPS_LIVE_IDENTITY:
                live = self.https_live if self.https_live is not None else json.dumps(
                    {"source_commit": self.stack[-1][0], "build_id": self.stack[-1][1]})
                return broker_module.RunResult(0, live, False, False)
            return broker_module.RunResult(0, "", False, False)
        return type("B", (), {"runner": staticmethod(runner), "allowed_uids": {os.getuid()}})()

    def manifest(self, entries: list[tuple[str, tuple[str, str]]], expires_in: int = 3 * 86400) -> str:
        data = json.dumps({"purpose": "test", "artifacts": [
            {"sha256": s, "source": i[0], "build": i[1],
             "ci_artifact": {"digest": f"sha256:{s}", "expires_at_unix": int(time.time()) + expires_in}}
            for s, i in entries]}).encode()
        sha = hashlib.sha256(data).hexdigest()
        (self.inbox / f"{sha}.json").write_bytes(data)
        return sha

    def test_report_keeps_live_rollback_and_top_of_stack_and_offers_older_releases(self) -> None:
        live = self.artifact(self.LIVE)
        rollback = self.artifact(self.ROLLBACK)
        old_lan = self.artifact(self.OLD)
        old_https = self.artifact(self.OLD_HTTPS, https=True)
        (self.releases / f"{self.OLD_HTTPS[0]}-https-{self.OLD_HTTPS[1]}").mkdir()
        rows = {r["sha256"]: r for r in broker_module.op_storage_inbox_report(self.broker(), {})["artifacts"]}
        self.assertIn("lan_live", rows[live]["keep"])
        self.assertIn("lan_rollback_target", rows[rollback]["keep"])
        self.assertEqual(rows[old_lan]["class"], "candidate")
        self.assertEqual(rows[old_https]["class"], "candidate")
        self.assertEqual(rows[old_https]["https_stack_position_from_top"], 3)
        self.assertTrue(rows[old_https]["https_release_dir_present"])
        self.assertEqual(rows[old_https]["channel"], "https")
        self.assertFalse([c for c in self.calls if "/usr/bin/rm" in c])

    def test_stack_entry_without_release_dir_records_and_unknowns_keep_the_zip(self) -> None:
        old_https = self.artifact(self.OLD_HTTPS, https=True)            # no /opt release dir: ZIP is the only copy
        old_lan = self.artifact(self.OLD)
        (self.records / "release.json").write_text(f'{{"rollback_artifact": "{old_lan}"}}\n')
        rows = {r["sha256"]: r for r in broker_module.op_storage_inbox_report(self.broker(), {})["artifacts"]}
        self.assertIn("https_stack_without_release_dir", rows[old_https]["keep"])
        self.assertIn("referenced_by_production_record", rows[old_lan]["keep"])
        self.state.write_text("not json")
        rows = {r["sha256"]: r for r in broker_module.op_storage_inbox_report(self.broker(), {})["artifacts"]}
        self.assertTrue(all("https_stack_unreadable" in r["keep"] for r in rows.values()))
        (self.inbox / ("f" * 64 + ".zip")).write_bytes(b"not the content its name claims")
        rows = {r["sha256"]: r for r in broker_module.op_storage_inbox_report(self.broker(), {})["artifacts"]}
        self.assertIn("content_differs_from_name", rows["f" * 64]["keep"])

    def test_removal_deletes_only_candidates_matching_the_manifest(self) -> None:
        live = self.artifact(self.LIVE)
        old_lan = self.artifact(self.OLD)
        old_https = self.artifact(self.OLD_HTTPS, https=True)
        (self.releases / f"{self.OLD_HTTPS[0]}-https-{self.OLD_HTTPS[1]}").mkdir()
        sha = self.manifest([(old_lan, self.OLD), (old_https, self.OLD_HTTPS), (live, self.LIVE)])
        result = broker_module.op_storage_remove_inbox_artifacts(self.broker(), {"manifest_sha256": sha})
        status = {r["sha256"]: r["status"] for r in result["removed"]}
        self.assertEqual(status, {old_lan: "removed", old_https: "removed", live: "skipped_kept"})
        self.assertTrue((self.inbox / f"{live}.zip").exists())
        removals = [c for c in self.calls if "/usr/bin/rm" in c]
        self.assertEqual(len(removals), 2)
        for call in removals:
            self.assertEqual(call[call.index("/usr/bin/rm"):-1], ["/usr/bin/rm", "-f", "--"])
            self.assertNotIn("-r", call)

    def test_review_cases_unknown_live_path_references_stack_reuse_and_ci_expiry(self) -> None:
        old_lan = self.artifact(self.OLD)
        with self.mock.patch.object(broker_module, "lan_dashboard_build", lambda _b: None):
            rows = {r["sha256"]: r for r in broker_module.op_storage_inbox_report(self.broker(), {})["artifacts"]}
        self.assertIn("lan_live_unknown", rows[old_lan]["keep"])
        (self.records / "recovery.json").write_text(f'{{"artifact": "/home/nexolab-dev/operator-inbox/{old_lan}.zip"}}\n')
        rows = {r["sha256"]: r for r in broker_module.op_storage_inbox_report(self.broker(), {})["artifacts"]}
        self.assertIn("referenced_by_production_record", rows[old_lan]["keep"])
        (self.records / "recovery.json").unlink()
        self.stack = [self.OLD_HTTPS, ("84cf45e7" + "2" * 32, "hUzaQBG5v2tGcLVYrU3qL"), ("1" * 40, "Build12345678"),
                      self.OLD_HTTPS]                                       # A -> B -> C -> A: A is live again
        self.write_state()
        old_https = self.artifact(self.OLD_HTTPS, https=True)
        (self.releases / f"{self.OLD_HTTPS[0]}-https-{self.OLD_HTTPS[1]}").mkdir()
        rows = {r["sha256"]: r for r in broker_module.op_storage_inbox_report(self.broker(), {})["artifacts"]}
        self.assertEqual(rows[old_https]["https_stack_position_from_top"], 1)
        self.assertIn("https_live_or_rollback", rows[old_https]["keep"])
        for expires_in in (3600, -60):
            sha = self.manifest([(old_lan, self.OLD)], expires_in=expires_in)
            result = broker_module.op_storage_remove_inbox_artifacts(self.broker(), {"manifest_sha256": sha})
            self.assertEqual(result["removed"][0]["status"], "skipped_ci_artifact_not_proven_downloadable")
        data = json.dumps({"artifacts": [{"sha256": old_lan, "source": self.OLD[0], "build": self.OLD[1]}]}).encode()
        sha = hashlib.sha256(data).hexdigest()
        (self.inbox / f"{sha}.json").write_bytes(data)
        result = broker_module.op_storage_remove_inbox_artifacts(self.broker(), {"manifest_sha256": sha})
        self.assertEqual(result["removed"][0]["status"], "skipped_ci_artifact_not_proven_downloadable")
        self.assertTrue((self.inbox / f"{old_lan}.zip").exists())

    def test_checkout_evidence_protects_history_does_not_and_https_base_config_is_live(self) -> None:
        old_lan = self.artifact(self.OLD)
        old_https = self.artifact(self.OLD_HTTPS, https=True)
        (self.releases / f"{self.OLD_HTTPS[0]}-https-{self.OLD_HTTPS[1]}").mkdir()
        (self.checkout / "docs" / "release.md").write_text(f"| LAN | ZIP SHA-256 `{old_lan}`, build `x` |\n")
        rows = {r["sha256"]: r for r in broker_module.op_storage_inbox_report(self.broker(), {})["artifacts"]}
        self.assertEqual(rows[old_lan]["class"], "candidate")              # a release-history line only
        (self.checkout / ".project" / "evidence.md").write_text(f"rollback evidence: {old_lan}.zip\n")
        rows = {r["sha256"]: r for r in broker_module.op_storage_inbox_report(self.broker(), {})["artifacts"]}
        self.assertIn("referenced_by_production_record", rows[old_lan]["keep"])
        self.state.unlink()                                                 # HTTPS base configuration
        self.https_live = json.dumps({"source_commit": self.OLD_HTTPS[0], "build_id": self.OLD_HTTPS[1]})
        rows = {r["sha256"]: r for r in broker_module.op_storage_inbox_report(self.broker(), {})["artifacts"]}
        self.assertIn("https_live_or_rollback", rows[old_https]["keep"])
        self.https_live = "unreachable"
        rows = {r["sha256"]: r for r in broker_module.op_storage_inbox_report(self.broker(), {})["artifacts"]}
        self.assertIn("https_stack_unreadable", rows[old_https]["keep"])

    def test_pending_https_transition_live_mismatch_and_missing_lan_execute_keep_everything(self) -> None:
        old_lan = self.artifact(self.OLD)
        (self.releases / f"{self.OLD_HTTPS[0]}-https-{self.OLD_HTTPS[1]}").mkdir()
        self.https_live = json.dumps({"source_commit": "9" * 40, "build_id": "SwitchedNotRecorded"})
        rows = {r["sha256"]: r for r in broker_module.op_storage_inbox_report(self.broker(), {})["artifacts"]}
        self.assertIn("https_stack_unreadable", rows[old_lan]["keep"])
        self.https_live = None
        (self.state.parent / "transition.json").write_text("{}")
        rows = {r["sha256"]: r for r in broker_module.op_storage_inbox_report(self.broker(), {})["artifacts"]}
        self.assertIn("https_stack_unreadable", rows[old_lan]["keep"])
        (self.state.parent / "transition.json").unlink()
        for report in (self.home / broker_module.STAGE2_WORKSPACE / "reports").iterdir():
            report.unlink()                                                  # prepared, not executed yet
        rows = {r["sha256"]: r for r in broker_module.op_storage_inbox_report(self.broker(), {})["artifacts"]}
        self.assertIn("lan_rollback_unknown", rows[old_lan]["keep"])

    def test_identity_mismatch_and_bad_manifests_are_refused(self) -> None:
        old_lan = self.artifact(self.OLD)
        sha = self.manifest([(old_lan, self.OLD_HTTPS)])                   # wrong build for this ZIP
        result = broker_module.op_storage_remove_inbox_artifacts(self.broker(), {"manifest_sha256": sha})
        self.assertEqual(result["removed"][0]["status"], "skipped_identity_differs_from_manifest")
        for bad in ([("x" * 64, self.OLD)], [(old_lan, ("short", "b"))], []):
            data = json.dumps({"artifacts": [{"sha256": s, "source": i[0], "build": i[1]} for s, i in bad]}).encode()
            msha = hashlib.sha256(data).hexdigest()
            (self.inbox / f"{msha}.json").write_bytes(data)
            with self.assertRaises(broker_module.Rejected):
                broker_module.op_storage_remove_inbox_artifacts(self.broker(), {"manifest_sha256": msha})
        self.assertTrue((self.inbox / f"{old_lan}.zip").exists())
        ops = broker_module.production_ops()
        self.assertEqual(ops["storage.inbox-report"].kind, "read")
        self.assertEqual(ops["storage.remove-inbox-artifacts"].kind, "approved")
        self.assertRegex("storage.remove-inbox-artifacts", broker_module.NEVER_GRANTABLE)


class BrokerV18GrantTests(unittest.TestCase):
    """v1.8 (#1881): standing owner grants for fixed frontend-release profiles."""

    def setUp(self) -> None:
        self.broker = RunningBroker()
        self.addCleanup(self.broker.close)

    def audit(self) -> list[dict]:
        return [json.loads(line) for line in (self.broker.state / "audit.jsonl").read_text().splitlines()]

    def test_without_a_grant_every_approved_op_still_needs_a_single_use_approval(self) -> None:
        self.assertEqual(self.broker.call("test.deploy", {"phase": "prepare"})["error"], "approval_required")
        self.assertFalse(self.broker.call("broker.grants")["result"]["grants"][0]["active"])

    def test_active_grant_runs_profile_ops_and_the_audit_records_the_grant(self) -> None:
        self.broker.grant("test-release")
        response = self.broker.call("test.deploy", {"phase": "prepare"})
        self.assertTrue(response["ok"], response)
        entry = self.audit()[-1]
        self.assertEqual(entry["grant"]["profile"], "test-release")
        self.assertFalse(entry["grant"]["switch"])
        self.assertNotIn("approval", entry)
        listed = {g["profile"]: g for g in self.broker.call("broker.grants")["result"]["grants"]}
        self.assertTrue(listed["test-release"]["active"])

    def test_arguments_outside_the_profile_and_never_grantable_ops_are_refused(self) -> None:
        self.broker.grant("test-release")
        self.broker.grant("test-unsafe")
        self.assertTrue(self.broker.call("test.approved", {"target": "alpha"})["ok"])
        self.assertEqual(self.broker.call("test.approved", {"target": "beta"})["error"], "approval_required")
        # a profile that lists a backup/backend/network op is ignored (defence in depth)
        self.assertEqual(self.broker.call("backup.test-start", {"target": "alpha"})["error"], "approval_required")

    def test_expired_or_untrusted_grants_do_not_authorize(self) -> None:
        self.broker.grant("test-release", days=-1 / 24)
        self.assertEqual(self.broker.call("test.deploy", {"phase": "prepare"})["error"], "approval_required")
        self.broker.grant("test-release", mode=0o644)
        self.assertEqual(self.broker.call("test.deploy", {"phase": "prepare"})["error"], "grant_invalid")
        self.broker.grant("test-release", days=90)
        self.assertEqual(self.broker.call("test.deploy", {"phase": "prepare"})["error"], "grant_invalid")
        self.broker.grant("test-release", switches=13)
        self.assertEqual(self.broker.call("test.deploy", {"phase": "prepare"})["error"], "grant_invalid")

    def test_production_switches_are_rate_limited_but_rollback_never_is(self) -> None:
        self.broker.grant("test-release", switches=1)
        self.assertTrue(self.broker.call("test.deploy", {"phase": "execute"})["ok"])
        limited = self.broker.call("test.deploy", {"phase": "execute"})
        self.assertEqual(limited["error"], "grant_rate_limited", limited)
        self.assertTrue(self.broker.call("test.deploy", {"phase": "rollback"})["ok"])
        self.assertEqual(self.broker.call("broker.grants")["result"]["switches_last_24h"], 1)

    def test_explicit_owner_approval_takes_precedence_over_a_grant(self) -> None:
        self.broker.grant("test-release")
        approval = self.broker.approve("test.deploy", {"phase": "execute"})
        response = self.broker.call("test.deploy", {"phase": "execute"}, approval_id=approval)
        self.assertTrue(response["ok"], response)
        entry = self.audit()[-1]
        self.assertEqual(entry["approval"]["approval_id"], approval)
        self.assertNotIn("grant", entry)

    def test_switch_count_is_rebuilt_from_the_audit_chain_after_a_restart(self) -> None:
        path = self.broker.state / "seed.jsonl"
        audit = broker_module.Audit(path)
        audit.append({"op": "deploy.lan-frontend", "grant": {"switch": True, "profile": "frontend-release"}})
        audit.append({"op": "deploy.lan-frontend", "grant": {"switch": False, "profile": "frontend-release"}})
        self.assertEqual(len(broker_module.Audit(path).grant_switches), 1)

    def test_switch_count_survives_more_entries_than_the_replay_memory(self) -> None:
        path = self.broker.state / "busy.jsonl"
        now = time.time()
        lines = [{"seq": 1, "ts": now - 60, "hash": "h1", "op": "deploy.https-frontend",
                  "grant": {"switch": True, "profile": "frontend-release"}},
                 {"seq": 2, "ts": now - 90000, "hash": "h2", "op": "deploy.lan-frontend",
                  "grant": {"switch": True, "profile": "frontend-release"}}]  # older than 24 h: not counted
        lines += [{"seq": 3 + i, "ts": now, "hash": f"r{i}", "op": "system.summary", "request_id": f"r-{i}"}
                  for i in range(broker_module.REPLAY_MEMORY + 49)]
        path.write_text("".join(json.dumps(line) + "\n" for line in lines))
        reloaded = broker_module.Audit(path)
        self.assertEqual(len(reloaded.grant_switches), 1)
        self.assertEqual(reloaded.seq, broker_module.REPLAY_MEMORY + 51)
        self.assertEqual(len(reloaded.seen), broker_module.REPLAY_MEMORY)

    def test_grant_and_revoke_are_root_only(self) -> None:
        if os.geteuid() == 0:
            self.skipTest("runs as root")
        for command in (["grant", "--profile", "frontend-release"], ["revoke", "--profile", "frontend-release"]):
            out = subprocess.run([sys.executable, "-I", "-B", str(BROKER), *command], capture_output=True, text=True,
                                 timeout=30)
            self.assertEqual(out.returncode, 77, out.stderr)

    def test_frontend_profile_is_frontend_only(self) -> None:
        profile = broker_module.GRANT_PROFILES["frontend-release"]
        ops = broker_module.production_ops()
        self.assertEqual(set(profile["ops"]), {"deploy.lan-frontend", "deploy.https-frontend",
                                               "storage.cleanup-regenerable"})
        for name in profile["ops"]:
            self.assertEqual(ops[name].kind, "approved")
            self.assertIsNone(broker_module.NEVER_GRANTABLE.match(name))
        for name in ("deploy.backend-loopback", "backup.start", "storage.remove-images", "wifi.connect-test",
                     "network.tailscale-inspection-route", "service.retire-legacy-https"):
            self.assertIsNotNone(broker_module.NEVER_GRANTABLE.match(name), name)
            self.assertFalse(any(name in p["ops"] for p in broker_module.GRANT_PROFILES.values()))
        self.assertEqual(profile["switches"], {("deploy.lan-frontend", "execute"),
                                               ("deploy.https-frontend", "execute")})


class BrokerV118GrantLimitTests(unittest.TestCase):
    """v1.18 (#2027): up to 12 production switches per rolling 24 h; nothing else about grants changes."""

    def setUp(self) -> None:
        self.broker = RunningBroker()
        self.addCleanup(self.broker.close)

    def execute(self) -> dict:
        return self.broker.call("test.deploy", {"phase": "execute"})

    def used(self) -> int:
        return self.broker.call("broker.grants")["result"]["switches_last_24h"]

    def test_ceiling_is_twelve_and_the_rest_of_the_grant_policy_is_unchanged(self) -> None:
        self.assertEqual(broker_module.GRANT_MAX_SWITCHES, 12)
        self.assertEqual(broker_module.GRANT_MAX_TTL_DAYS, 30)
        self.assertEqual(broker_module.GRANT_WINDOW_SECONDS, 24 * 3600)
        self.assertEqual(broker_module.VERSION, "1.20.0")
        self.assertEqual(broker_module.NEVER_GRANTABLE.pattern,
                         r"^(deploy\.backend|backup\.|network\.|wifi\.|storage\.remove|service\.)")

    def test_a_twelve_switch_grant_is_valid_and_a_thirteen_switch_grant_is_refused(self) -> None:
        self.broker.grant("test-release", days=30, switches=12)
        self.assertTrue(self.broker.call("test.deploy", {"phase": "prepare"})["ok"])
        listed = {g["profile"]: g for g in self.broker.call("broker.grants")["result"]["grants"]}
        self.assertEqual(listed["test-release"]["max_switches_per_day"], 12)
        self.broker.grant("test-release", days=30, switches=13)
        self.assertEqual(self.broker.call("test.deploy", {"phase": "prepare"})["error"], "grant_invalid")
        self.broker.grant("test-release", days=31, switches=12)
        self.assertEqual(self.broker.call("test.deploy", {"phase": "prepare"})["error"], "grant_invalid")

    def test_the_thirteenth_switch_in_24_hours_is_refused_and_rollback_stays_available(self) -> None:
        self.broker.grant("test-release", days=30, switches=12)
        for index in range(12):
            self.assertTrue(self.execute()["ok"], index)
        limited = self.execute()
        self.assertEqual(limited["error"], "grant_rate_limited", limited)
        self.assertIn("12 production switches in 24 h (grant allows 12)", limited["detail"])
        self.assertTrue(self.broker.call("test.deploy", {"phase": "rollback"})["ok"])
        self.assertTrue(self.broker.call("test.deploy", {"phase": "prepare"})["ok"])
        self.assertEqual(self.used(), 12)

    def test_an_existing_four_switch_grant_stays_valid_with_its_own_limit(self) -> None:
        self.broker.grant("test-release", days=30, switches=4, issued=time.time() - 3600)
        for _ in range(4):
            self.assertTrue(self.execute()["ok"])
        self.assertEqual(self.execute()["error"], "grant_rate_limited")
        listed = {g["profile"]: g for g in self.broker.call("broker.grants")["result"]["grants"]}
        self.assertTrue(listed["test-release"]["active"])
        self.assertEqual(listed["test-release"]["max_switches_per_day"], 4)

    def test_switches_used_before_an_upgrade_still_count_against_the_new_limit(self) -> None:
        self.broker.grant("test-release", days=30, switches=4)
        for _ in range(4):
            self.assertTrue(self.execute()["ok"])
        self.broker.restart()  # the upgrade restarts the broker on the same audit chain
        self.assertEqual(self.used(), 4)
        self.broker.grant("test-release", days=30, switches=12)  # the owner activates the 12-switch grant
        self.assertEqual(self.used(), 4)
        for index in range(8):
            self.assertTrue(self.execute()["ok"], index)
        self.assertEqual(self.execute()["error"], "grant_rate_limited")
        self.assertEqual(self.used(), 12)
        audit = [json.loads(line) for line in (self.broker.state / "audit.jsonl").read_text().splitlines()]
        self.assertEqual(sum(1 for entry in audit if entry.get("grant", {}).get("switch") is True), 12)

    def test_grant_cli_accepts_twelve_and_refuses_thirteen(self) -> None:
        if os.geteuid() == 0:
            self.skipTest("runs as root")
        base = [sys.executable, "-I", "-B", str(BROKER), "grant", "--profile", "frontend-release", "--ttl-days", "30"]
        ok = subprocess.run([*base, "--max-switches-per-day", "12"], capture_output=True, text=True, timeout=30)
        self.assertEqual(ok.returncode, 77, ok.stderr)  # argument accepted; only root may grant
        refused = subprocess.run([*base, "--max-switches-per-day", "13"], capture_output=True, text=True, timeout=30)
        self.assertEqual(refused.returncode, 2, refused.stderr)
        self.assertIn("1..12", refused.stderr)


class BrokerHttpsFrontendTests(unittest.TestCase):
    """v1.8 (#1881): deploy.https-frontend runs the pinned v2 tool with bound arguments."""

    SHA = "a" * 64
    SRC = "b" * 40
    CUR = "c" * 40

    def run_op(self, args: dict, output: str = "HTTPS_FRONTEND_GREEN source=x build=y\n", code: int = 0):
        from unittest import mock
        calls: list[list[str]] = []

        def runner(argv, _timeout, **_kw):
            calls.append(argv)
            return broker_module.RunResult(code, output, False, False)
        fake = type("B", (), {"runner": staticmethod(runner), "install_dir": Path("/usr/local/lib/nexolab-operator"),
                              "trusted_uid": 0})()
        schema = broker_module.production_ops()["deploy.https-frontend"].schema
        with mock.patch.object(broker_module, "assert_trusted"), \
                mock.patch.object(broker_module, "stage_artifact",
                                  return_value=Path("/var/lib/nexolab-operator-deploy") / f"{self.SHA}.zip"):
            result = broker_module.op_deploy_https_frontend(fake, broker_module.validate_args(schema, args))
        return result, calls

    def test_execute_binds_artifact_identity_and_live_identity(self) -> None:
        result, calls = self.run_op({"phase": "execute", "artifact_sha256": self.SHA, "expect_source": self.SRC,
                                     "expect_build": "buildId0001", "expect_current_source": self.CUR,
                                     "expect_current_build": "liveBuild01"})
        self.assertTrue(result["ok"], result)
        argv = calls[0]
        self.assertEqual(argv[0], "systemd-run")
        self.assertIn("ProtectSystem=full", argv)
        tool = argv.index("/usr/local/lib/nexolab-operator/nexolab-https-frontend-release.py")
        self.assertEqual(argv[tool + 1:], ["execute", "--artifact", f"/var/lib/nexolab-operator-deploy/{self.SHA}.zip",
                                           "--expect-zip-sha256", self.SHA, "--expect-source", self.SRC,
                                           "--expect-build", "buildId0001", "--expect-current-source", self.CUR,
                                           "--expect-current-build", "liveBuild01"])

    def test_phase_arguments_are_exact(self) -> None:
        with self.assertRaises(broker_module.Rejected) as missing:
            self.run_op({"phase": "execute", "artifact_sha256": self.SHA, "expect_source": self.SRC,
                         "expect_build": "buildId0001"})
        self.assertEqual(missing.exception.code, "missing_argument")
        with self.assertRaises(broker_module.Rejected) as extra:
            self.run_op({"phase": "recover", "artifact_sha256": self.SHA})
        self.assertEqual(extra.exception.code, "unexpected_argument")
        result, calls = self.run_op({"phase": "recover"}, output="HTTPS_FRONTEND_NOTHING_TO_RECOVER\n")
        self.assertTrue(result["ok"])
        self.assertEqual(calls[0][-1], "recover")

    def test_failed_marker_is_not_ok(self) -> None:
        result, _ = self.run_op({"phase": "rollback", "expect_current_source": self.CUR,
                                 "expect_current_build": "liveBuild01"},
                                output="HTTPS_FRONTEND_FAILED live identity differs\n", code=1)
        self.assertFalse(result["ok"])
        self.assertTrue(result["production_changed"])


class BrokerStaticContractTests(unittest.TestCase):
    def test_no_shell_or_generic_execution_paths(self) -> None:
        source = BROKER.read_text()
        for forbidden in ("shell=True", "os.system", "os.popen", "--show-secrets", " -s ", "eval(", "exec(",
                          "docker exec", '"exec"', "/run/docker.sock", "modbus", "pickle"):
            self.assertNotIn(forbidden, source, forbidden)

    def test_production_operations_are_fixed_and_classified(self) -> None:
        ops = broker_module.production_ops()
        self.assertGreaterEqual(len(ops), 15)
        for name, op in ops.items():
            self.assertRegex(name, broker_module.OP_NAME.pattern)
            self.assertIn(op.kind, ("read", "recover", "approved"))
            self.assertNotRegex(name, r"exec|shell|script|run|sudo|prune|delete|rm\b|write|modbus")
        approved = sorted(op.name for op in ops.values() if op.kind == "approved")
        self.assertEqual(approved, ["backup.start", "deploy.backend-loopback", "deploy.https-frontend",
                                    "deploy.lan-frontend",
                                    "network.tailscale-inspection-route", "network.tailscale-lan-route",
                                    "service.restore-legacy-https",
                                    "service.retire-legacy-https", "storage.cleanup-regenerable",
                                    "storage.remove-images", "storage.remove-inbox-artifacts", "storage.remove-workspace-paths",
                                    "storage.remove-workspaces",
                                    "wifi.connect-test",
                                    "wifi.profile-remove"])  # each one reviewed explicitly
        recover = [op for op in ops.values() if op.kind == "recover"]
        self.assertEqual([op.name for op in recover], ["service.recover"])
        self.assertEqual(set(broker_module.RECOVERABLE_UNITS),
                         {"nexolab-lan-gateway.service", "nexolab-network-endpoint-repair.service"})
        self.assertNotIn("nexolab-gitlab-sync.service", broker_module.READABLE_UNITS)

    def test_recover_never_acts_on_a_running_or_disabled_unit(self) -> None:
        def fake_broker(state: dict) -> object:
            calls: list[list[str]] = []

            def runner(argv, _timeout):
                calls.append(argv)
                if argv[:2] == ["systemctl", "show"]:
                    return broker_module.RunResult(0, "\n".join(f"{k}={v}" for k, v in state.items()), False, False)
                return broker_module.RunResult(0, "", False, False)
            return type("B", (), {"runner": staticmethod(runner), "calls": calls})()

        for state in ({"LoadState": "loaded", "UnitFileState": "enabled", "ActiveState": "active"},
                      {"LoadState": "loaded", "UnitFileState": "disabled", "ActiveState": "failed"},
                      {"LoadState": "not-found", "UnitFileState": "", "ActiveState": "inactive"}):
            fake = fake_broker(state)
            with self.assertRaises(broker_module.Rejected):
                broker_module.op_service_recover(fake, {"unit": "nexolab-lan-gateway.service"})
            self.assertFalse(any(c[:2] == ["systemctl", "restart"] for c in fake.calls))
        fake = fake_broker({"LoadState": "loaded", "UnitFileState": "enabled", "ActiveState": "failed"})
        broker_module.op_service_recover(fake, {"unit": "nexolab-lan-gateway.service"})
        self.assertIn(["systemctl", "restart", "--no-block", "nexolab-lan-gateway.service"], fake.calls)

    def test_wifi_profile_never_requests_secrets(self) -> None:
        fields = broker_module.WIFI_PROFILE_FIELDS.split(",")
        self.assertNotIn("802-11-wireless-security.psk", fields)
        self.assertFalse([f for f in fields if re.search(r"psk$|wep-key|password|leap-password", f)])

    def test_service_unit_hardening(self) -> None:
        unit = SERVICE.read_text()
        directives = [line for line in unit.splitlines() if line and not line.startswith("#")]
        text = "\n".join(directives)
        for required in ("NoNewPrivileges=yes", "ProtectSystem=strict", "ProtectHome=read-only", "PrivateTmp=yes",
                         "DevicePolicy=closed", "MemoryMax=", "TasksMax=", "CPUQuota=",
                         "Environment=NEXOLAB_OPERATOR_ALLOWED_UIDS=1001",
                         "ExecStart=/usr/bin/python3 -I -B /usr/local/lib/nexolab-operator/nexolab-operator-broker.py serve",
                         "InaccessiblePaths=-/etc/nexolab-gitlab-sync"):
            self.assertIn(required, text)
        caps = re.search(r"^CapabilityBoundingSet=(.*)$", text, re.M).group(1).split()
        self.assertEqual(set(caps), {"CAP_DAC_READ_SEARCH", "CAP_CHOWN", "CAP_FOWNER"})
        self.assertNotIn("--test", text)
        self.assertNotIn("[Install]", unit)  # only the socket is enabled
        sock = SOCKET_UNIT.read_text()
        for required in ("ListenStream=/run/nexolab-operator/broker.sock", "SocketMode=0660",
                         "SocketGroup=nexolab-dev", "SocketUser=root", "Accept=no"):
            self.assertIn(required, sock)

    def test_installer_pins_every_payload_file(self) -> None:
        text = INSTALLER.read_text()
        pins = dict(re.findall(r'^\s*\[([A-Za-z0-9_./-]+)\]=([0-9a-f]{64})\s*$', text, re.M))
        expected = {
            "nexolab-operator-broker.py": BROKER,
            "nexolab-operator-broker.service": SERVICE,
            "nexolab-operator-broker.socket": SOCKET_UNIT,
            "nexolab-storage-inventory.sh": ROOT / "docs" / "operations" / "storage" / "nexolab-storage-inventory.sh",
            "wp2c-stage2-frontend.py": ROOT / "docs" / "operations" / "network" / "wp2c-stage2-frontend.py",
            "wp2c-stage3-backend.py": ROOT / "docs" / "operations" / "network" / "wp2c-stage3-backend.py",
            "nexolab-https-frontend-release.py":
                ROOT / "docs" / "operations" / "https-frontend-release" / "nexolab-https-frontend-release.py",
        }
        self.assertEqual(set(pins), set(expected))
        for name, path in expected.items():
            self.assertEqual(pins[name], hashlib.sha256(path.read_bytes()).hexdigest(), name)
        self.assertNotIn("broker-test-ops", text)
        for forbidden in ("docker system prune", "volume prune", "down -v", "reboot", "chmod 777", "NOPASSWD"):
            self.assertNotIn(forbidden, text)

    def test_systemd_analyze_accepts_units(self) -> None:
        analyze = shutil.which("systemd-analyze")
        if analyze is None:
            self.skipTest("systemd-analyze not available")
        out = subprocess.run([analyze, "verify", "--man=no", str(SOCKET_UNIT), str(SERVICE)],
                             capture_output=True, text=True, timeout=60)
        problems = [line for line in out.stderr.splitlines()
                    if "nexolab-operator-broker" in line and not re.search(r"is not executable|No such file|Command .* is not|"
                                                      r"Failed to prepare filename|Unit .* not found|"
                                                      r"Failed to create .*: (Permission|Read-only)|"
                                                      r"Neither a valid executable", line)]
        self.assertEqual(problems, [], out.stderr)


if __name__ == "__main__":
    unittest.main()
