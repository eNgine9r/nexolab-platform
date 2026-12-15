"""#2481 UI gates. Synthetic artifacts only. No host, broker, Docker or HTTP calls."""
import hashlib
import importlib.util
import io
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import call, patch

MODULE = Path(__file__).resolve().parents[1] / "docs/operations/doors-0039/activate_ui.py"
spec = importlib.util.spec_from_file_location("doors_ui", MODULE)
ui = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ui)
REV, IMAGE = "a" * 40, "sha256:" + "b" * 64


class DoorsUI(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(ui.socket, "gethostname", return_value="nexolab-edge-01"))
        self.enterContext(patch.object(ui.pwd, "getpwuid", return_value=SimpleNamespace(pw_name="nexolab")))
        self.digest = self.enterContext(patch.object(ui, "digest", return_value=ui.TOOL_SHA))
        self.run = self.enterContext(patch.object(ui.subprocess, "run"))
        self.run.return_value = SimpleNamespace(returncode=0, stdout=ui.CLIENT_SHA.encode() + b"  client")
        self.identity = self.enterContext(patch.object(ui, "identity"))
        self.enterContext(patch("sys.stdout", new_callable=io.StringIO))

    def test_preparation_is_inert_and_requires_current_ui(self):
        with patch.object(ui, "broker") as broker, patch.object(ui, "stage") as stage, patch.object(ui, "api") as api:
            ui.release("prepare")
            stage.assert_called_once()
            broker.assert_called_once_with("prepare")
            self.assertEqual(self.identity.call_args_list, [call(ui.OLD), call(ui.OLD)])
            api.assert_not_called()
            self.identity.side_effect = ui.Stop("LIVE_UI_CHANGED")
            with self.assertRaises(ui.Stop):
                ui.release("prepare")
            broker.assert_called_once_with("prepare")

    def test_no_client_access_or_altered_tool_never_switches(self):
        with patch.object(ui, "broker") as broker:
            self.run.return_value.returncode = 1
            with self.assertRaisesRegex(ui.Stop, "CLIENT_CHECK_FAILED"):
                ui.release("execute", REV, IMAGE)
            self.digest.return_value = "wrong"
            with self.assertRaisesRegex(ui.Stop, "HTTPS_TOOL_DRIFT"):
                ui.release("execute", REV, IMAGE)
            broker.assert_not_called()

    def test_broker_requires_operation_receipt_and_positive_phase_marker(self):
        response = {"op": ui.OP, "receipt": {"seq": 20}, "ok": True,
                    "result": {"phase": "execute", "ok": True, "exit": 0, "timed_out": False,
                               "markers": ["HTTPS_FRONTEND_GREEN source=" + ui.NEW[0]]}}
        self.run.return_value.stdout = json.dumps(response).encode()
        ui.broker("execute")
        args = self.run.call_args.args[0]
        self.assertEqual(args[:len(ui.SUDO)], ui.SUDO)
        self.assertIn("expect_current_source=" + ui.OLD[0], args)
        self.assertIn("expect_current_build=" + ui.OLD[1], args)
        self.assertIn("expect_source=" + ui.NEW[0], args)
        self.assertIn("artifact_sha256=" + ui.ZIP, args)
        self.assertNotIn("--approval", args)
        for changes in ({"op": "other"}, {"receipt": {}}, {"ok": False},
                        {"result": {**response["result"], "ok": False}},
                        {"result": {**response["result"], "markers": []}}):
            self.run.return_value.stdout = json.dumps({**response, **changes}).encode()
            with self.assertRaises(ui.Stop):
                ui.broker("execute")

    def test_mismatched_api_never_switches(self):
        with patch.object(ui, "broker") as broker, patch.object(ui.subprocess, "check_output", return_value="old"):
            for rev, image in (("", ""), (REV, IMAGE)):
                with self.assertRaises(ui.Stop):
                    ui.release("execute", rev, image)
            broker.assert_not_called()

    def test_identity_protected_api_probe(self):
        tag = f"nexolab/telemetry-service:doors-0039-{REV[:12]}-arm64"
        inspect = f'{IMAGE} {tag} {REV} healthy [{{"HostIp":"127.0.0.1","HostPort":"8082"}}]'
        with patch.object(ui.subprocess, "check_output", return_value=inspect) as output, \
                patch.object(ui.socket, "socket") as sock, patch.object(ui, "get", return_value=b'{"status":"ready"}') as get:
            ui.api(REV, IMAGE)
            sock.return_value.__enter__.return_value.bind.assert_called_once_with(("127.0.0.1", 0))
            self.assertEqual(get.call_args.args[2], 401)
            output.return_value = inspect.replace("127.0.0.1", "0.0.0.0")
            with self.assertRaisesRegex(ui.Stop, "UNSAFE_BINDING"):
                ui.api(REV, IMAGE)

    def test_http_rejects_cookie_redirect_and_anonymous_success(self):
        with patch.object(ui.http.client, "HTTPConnection") as connection:
            response = connection.return_value.getresponse.return_value
            response.getheader.return_value = None
            for status in (302, 200):
                response.status = status
                with self.assertRaisesRegex(ui.Stop, "UNEXPECTED_HTTP_STATUS"):
                    ui.get(8082, "/test", 401)
            response.status = 401
            response.getheader.return_value = "cookie"
            with self.assertRaisesRegex(ui.Stop, "UNEXPECTED_COOKIE"):
                ui.get(8082, "/test", 401)
            headers = connection.return_value.request.call_args.kwargs["headers"]
            self.assertEqual(set(headers), {"X-Organization-ID"})

    def test_failed_postcheck_rolls_back_to_pinned_previous_ui(self):
        with patch.object(ui, "broker") as broker, patch.object(ui, "api"), \
                patch.object(ui, "get", side_effect=ui.Stop("UNEXPECTED_HTTP_STATUS")):
            with self.assertRaisesRegex(ui.Stop, "POSTCHECK_FAILED_UI_ROLLED_BACK"):
                ui.release("execute", REV, IMAGE)
            self.assertEqual(broker.call_args_list, [call("execute"), call("rollback")])
            self.assertEqual(self.identity.call_args_list, [call(ui.OLD), call(ui.NEW), call(ui.OLD)])

    def test_no_second_switch_if_broker_failed(self):
        with patch.object(ui, "broker", side_effect=ui.Stop("BROKER_PHASE_FAILED")) as broker, patch.object(ui, "api"):
            with self.assertRaisesRegex(ui.Stop, "BROKER_PHASE_FAILED"):
                ui.release("execute", REV, IMAGE)
            broker.assert_called_once_with("execute")

    def test_invalid_rollback_artifact_never_stages(self):
        with patch.object(ui.shutil, "disk_usage", return_value=SimpleNamespace(free=30 * 1024**3)):
            with self.assertRaisesRegex(ui.Stop, "ROLLBACK_ZIP_MISMATCH"):
                ui.stage()
            self.run.assert_not_called()


class Inbox(unittest.TestCase):
    def test_receiver_publishes_exact_bytes_without_clobbering(self):
        payload = b"synthetic release"
        sha = hashlib.sha256(payload).hexdigest()
        with tempfile.TemporaryDirectory() as directory:
            code = ui.RECEIVE.replace("'/home/nexolab-dev/operator-inbox'", repr(directory))
            command = [sys.executable, "-I", "-B", "-c", code, sha]
            target = Path(directory) / (sha + ".zip")
            self.assertEqual(subprocess.run(command, input=b"wrong").returncode, 2)
            self.assertFalse(target.exists())
            subprocess.run(command, input=payload, check=True)
            self.assertEqual(target.read_bytes(), payload)
            self.assertEqual(target.stat().st_mode & 0o777, 0o444)
            inode = target.stat().st_ino
            subprocess.run(command, input=payload, check=True)
            self.assertEqual(target.stat().st_ino, inode)
            target.chmod(0o644)
            self.assertNotEqual(subprocess.run(command, input=payload).returncode, 0)


if __name__ == "__main__":
    unittest.main()
