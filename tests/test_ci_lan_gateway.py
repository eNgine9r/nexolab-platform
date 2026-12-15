"""Tests for the network-independent LOCAL_LAN gateway (#1734 WP2b)."""

from __future__ import annotations

import base64
import http.client
import http.server
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GATEWAY = ROOT / "docs" / "operations" / "network" / "nexolab-lan-gateway.mjs"
UNIT = ROOT / "docs" / "operations" / "network" / "nexolab-lan-gateway.service"
NODE = shutil.which("node") or str(Path.home() / ".local" / "node" / "bin" / "node")


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class _Upstream(http.server.BaseHTTPRequestHandler):
    name = "upstream"

    def do_GET(self) -> None:  # noqa: N802
        body = json.dumps({"upstream": self.name, "path": self.path,
                           "xff": self.headers.get("x-forwarded-for"),
                           "xfh": self.headers.get("x-forwarded-host")}).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_POST = do_GET

    def log_message(self, *args: object) -> None:
        pass


class _Api(_Upstream):
    name = "api"


class _Dashboard(_Upstream):
    name = "dashboard"


DEVICE_COOKIE = "__Host-nexolab_device=v1.0f8fad5b-d9cb-469f-a165-70867728950e." + "s" * 64
DEVICE_SET_COOKIE = DEVICE_COOKIE + "; Max-Age=2591000; Path=/; Secure; HttpOnly; SameSite=Strict"


class _DeviceApi(_Upstream):
    """Echoes what a remembered-browser request looks like to Telemetry Service (#2505)."""

    name = "api"

    def do_POST(self) -> None:  # noqa: N802
        body = json.dumps({key: self.headers.get(key) for key in
                           ("cookie", "origin", "host", "x-forwarded-proto", "sec-fetch-site")}).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.send_header("set-cookie", DEVICE_SET_COOKIE)
        self.end_headers()
        self.wfile.write(body)


class _WebSocketEcho(threading.Thread):
    """Accepts one upgrade, answers 101 and echoes raw bytes back."""

    def __init__(self, server: socket.socket) -> None:
        super().__init__(daemon=True)
        self.server = server
        self.request = b""

    def run(self) -> None:
        conn, _ = self.server.accept()
        with conn:
            while b"\r\n\r\n" not in self.request:
                self.request += conn.recv(4096)
            conn.sendall(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n")
            data = conn.recv(4096)
            conn.sendall(data)


@unittest.skipUnless(Path(NODE).exists(), "node is required")
class GatewayTests(unittest.TestCase):
    def setUp(self) -> None:
        self.servers = []
        self.api = self._serve(_Api)
        self.dash = self._serve(_Dashboard)
        self.port = _free_port()
        self.proc = self._start(self.api, self.dash)

    def _serve(self, handler: type) -> int:
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.servers.append(server)
        return server.server_address[1]

    def _start(self, api: int, dash: int, extra: dict | None = None) -> subprocess.Popen:
        env = {**os.environ, "NEXOLAB_LAN_GATEWAY_HOST": "127.0.0.1", "NEXOLAB_LAN_GATEWAY_PORT": str(self.port),
               "NEXOLAB_LAN_GATEWAY_API": f"http://127.0.0.1:{api}", "NEXOLAB_LAN_GATEWAY_DASHBOARD": f"http://127.0.0.1:{dash}",
               **(extra or {})}
        proc = subprocess.Popen([NODE, str(GATEWAY)], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            try:
                with socket.create_connection(("127.0.0.1", self.port), timeout=0.2):
                    return proc
            except OSError:
                if proc.poll() is not None:
                    return proc
                time.sleep(0.05)
        return proc

    def tearDown(self) -> None:
        self.proc.terminate()
        self.proc.wait(timeout=5)
        for stream in (self.proc.stdout, self.proc.stderr):
            if stream:
                stream.close()
        for server in self.servers:
            server.shutdown()
            server.server_close()

    def _get(self, path: str, host: str | None = None) -> tuple[int, dict | str]:
        request = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}")
        if host:
            request.add_header("Host", host)
        try:
            with urllib.request.urlopen(request, timeout=5) as res:
                raw = res.read().decode()
                return res.status, json.loads(raw) if raw.startswith("{") else raw
        except urllib.error.HTTPError as error:
            return error.code, error.read().decode()

    def test_routes_api_and_dashboard_on_the_same_origin(self) -> None:
        status, body = self._get("/api/v1/telemetry/latest?x=1", host="192.168.1.220:3000")
        self.assertEqual(status, 200)
        self.assertEqual(body["upstream"], "api")
        self.assertEqual(body["path"], "/api/v1/telemetry/latest?x=1")
        self.assertEqual(body["xfh"], "192.168.1.220:3000")
        self.assertEqual(self._get("/api/v1")[1]["upstream"], "api")
        for path in ("/", "/live", "/api/runtime-identity", "/api/device-agent/x", "/api/v10/x"):
            self.assertEqual(self._get(path)[1]["upstream"], "dashboard", path)

    def test_health_endpoint(self) -> None:
        status, body = self._get("/__nexolab_lan_gateway/health")
        self.assertEqual((status, body["status"]), (200, "ok"))

    def test_api_outage_is_explicit_and_dashboard_stays_up(self) -> None:
        self.servers[0].shutdown()
        self.servers[0].server_close()
        status, body = self._get("/api/v1/health/ready")
        self.assertEqual(status, 503)
        self.assertIn("telemetry api unavailable", body)
        self.assertEqual(self._get("/")[1]["upstream"], "dashboard")

    def test_websocket_upgrade_is_proxied_to_api_only(self) -> None:
        listener = socket.socket()
        listener.bind(("127.0.0.1", 0))
        listener.listen(1)
        echo = _WebSocketEcho(listener)
        echo.start()
        self.proc.terminate()
        self.proc.wait(timeout=5)
        for stream in (self.proc.stdout, self.proc.stderr):
            stream and stream.close()
        self.proc = self._start(listener.getsockname()[1], self.dash)
        key = base64.b64encode(os.urandom(16)).decode()
        with socket.create_connection(("127.0.0.1", self.port), timeout=5) as client:
            client.sendall((f"GET /api/v1/telemetry/live HTTP/1.1\r\nHost: nexolab-edge-01.local:3000\r\n"
                            f"Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\n"
                            "Sec-WebSocket-Version: 13\r\n\r\n").encode())
            reply = b""
            while b"\r\n\r\n" not in reply:
                reply += client.recv(4096)
            self.assertIn(b"101 Switching Protocols", reply)
            client.sendall(b"frame-bytes")
            self.assertEqual(client.recv(4096), b"frame-bytes")
        echo.join(timeout=5)
        self.assertIn(b"GET /api/v1/telemetry/live HTTP/1.1", echo.request)
        self.assertIn(b"sec-websocket-key: " + key.encode(), echo.request)
        listener.close()
        with socket.create_connection(("127.0.0.1", self.port), timeout=5) as client:
            client.sendall(b"GET /live HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n")
            self.assertIn(b"400", client.recv(4096))

    def test_traversal_is_rejected(self) -> None:
        with socket.create_connection(("127.0.0.1", self.port), timeout=5) as client:
            client.sendall(b"GET /api/v1/../../etc HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
            self.assertIn(b"400", client.recv(4096))


@unittest.skipUnless(Path(NODE).exists(), "node is required")
class TrustedDeviceCookieTests(unittest.TestCase):
    """#2505: the LAN gateway is a transparent relay for the device cookie and never claims HTTPS."""

    _serve = GatewayTests._serve
    _start = GatewayTests._start
    tearDown = GatewayTests.tearDown

    def setUp(self) -> None:
        self.servers = []
        self.port = _free_port()
        self.proc = self._start(self._serve(_DeviceApi), self._serve(_Dashboard))

    def _post(self, headers: dict[str, str]) -> tuple[dict, list[str]]:
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            connection.request("POST", "/api/v1/auth/device/restore", body=b"{}", headers=headers)
            response = connection.getresponse()
            return json.loads(response.read()), response.headers.get_all("set-cookie") or []
        finally:
            connection.close()

    def test_cookie_origin_and_host_reach_the_api_unchanged_and_set_cookie_returns_unchanged(self) -> None:
        seen, set_cookie = self._post({
            "Host": "edge.lab.example:8443",
            "Origin": "https://edge.lab.example:8443",
            "Cookie": f"other=1; {DEVICE_COOKIE}",
            "Sec-Fetch-Site": "same-origin",
            "Content-Type": "application/json",
        })
        self.assertEqual(seen["cookie"], f"other=1; {DEVICE_COOKIE}")
        self.assertEqual(seen["origin"], "https://edge.lab.example:8443")
        self.assertEqual(seen["host"], "edge.lab.example:8443")
        self.assertEqual(seen["sec-fetch-site"], "same-origin")
        self.assertEqual(set_cookie, [DEVICE_SET_COOKIE])

    def test_plain_lan_http_is_never_presented_as_https(self) -> None:
        # The service issues and accepts the secret only for an https:// Origin. On the plain LAN
        # entry the browser sends an http:// Origin, and a client cannot talk the gateway into
        # claiming otherwise.
        seen, _ = self._post({
            "Host": "192.168.1.220",
            "Origin": "http://192.168.1.220",
            "X-Forwarded-Proto": "https",
            "Content-Type": "application/json",
        })
        self.assertEqual(seen["origin"], "http://192.168.1.220")
        self.assertEqual(seen["x-forwarded-proto"], "http")
        self.assertIsNone(seen["cookie"])


class ConfigTests(unittest.TestCase):
    def _refused(self, api: str) -> str:
        env = {**os.environ, "NEXOLAB_LAN_GATEWAY_HOST": "127.0.0.1", "NEXOLAB_LAN_GATEWAY_PORT": str(_free_port()),
               "NEXOLAB_LAN_GATEWAY_API": api}
        result = subprocess.run([NODE, str(GATEWAY)], env=env, capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 64, result.stderr)
        return result.stderr

    def test_refuses_non_loopback_or_unsafe_upstreams(self) -> None:
        for api in ("http://192.168.1.220:8082", "http://172.18.48.66:8082", "https://127.0.0.1:8082",
                    "http://user:pw@127.0.0.1:8082", "http://127.0.0.1:8082/x", "http://evil.example:8082",
                    "http://127.0.0.1"):
            self.assertIn("NEXOLAB_LAN_GATEWAY_CONFIG_REFUSED", self._refused(api), api)


class UnitContractTests(unittest.TestCase):
    def test_unit_is_bounded_and_binds_all_interfaces(self) -> None:
        unit = UNIT.read_text(encoding="utf-8")
        for line in ("NoNewPrivileges=yes", "ProtectSystem=strict", "MemoryMax=", "Restart=always",
                     "NEXOLAB_LAN_GATEWAY_HOST=auto", "NEXOLAB_LAN_GATEWAY_PORT=80",
                     "NEXOLAB_LAN_GATEWAY_API=http://127.0.0.1:8082/",
                     "CapabilityBoundingSet=CAP_NET_BIND_SERVICE", "AmbientCapabilities=CAP_NET_BIND_SERVICE"):
            self.assertIn(line, unit)
        self.assertNotIn("0.0.0.0", unit.split("[Service]", 1)[1])
        self.assertNotIn("172.18.48.66", unit.split("[Service]", 1)[1])
        dropin = (UNIT.parent / "nexolab-lan-gateway-stage1-compat.conf").read_text(encoding="utf-8")
        self.assertIn("NEXOLAB_LAN_GATEWAY_ALLOW_COMPAT=172.18.48.66", dropin)
        self.assertNotIn("192.168.", unit)


@unittest.skipUnless(Path(NODE).exists(), "node is required")
class AutoBindTests(unittest.TestCase):
    def select(self, interfaces: dict) -> list[str]:
        code = ("import(process.argv[1]).then(m => console.log(JSON.stringify(m.selectAddresses(JSON.parse(process.argv[2])))))")
        out = subprocess.run([NODE, "--input-type=module", "-e", code, GATEWAY.as_uri(), json.dumps(interfaces)],
                             capture_output=True, text=True, timeout=20)
        self.assertEqual(out.returncode, 0, out.stderr)
        return json.loads(out.stdout)

    def test_listens_on_lan_and_loopback_never_tailnet_docker_or_compat(self) -> None:
        v4 = lambda a: {"address": a, "family": "IPv4"}
        interfaces = {
            "lo": [v4("127.0.0.1")], "eth0": [v4("192.168.1.220"), {"address": "fe80::1", "family": "IPv6"}],
            "wlan0": [v4("10.20.30.40")], "tailscale0": [v4("100.113.204.81")], "docker0": [v4("172.17.0.1")],
            "br-f9c3e2a71ba5": [v4("172.18.0.1")], "veth1": [v4("169.254.1.1")], "nxcompat0": [v4("172.18.48.66")],
            "enp1s0": [v4("100.64.0.5"), v4("169.254.9.9")],
        }
        self.assertEqual(self.select(interfaces), ["10.20.30.40", "127.0.0.1", "192.168.1.220"])

    def test_dhcp_change_is_followed_without_configuration(self) -> None:
        before = self.select({"eth0": [{"address": "192.168.1.220", "family": "IPv4"}]})
        after = self.select({"eth0": [{"address": "192.168.1.77", "family": "IPv4"}]})
        self.assertEqual((before, after), (["192.168.1.220"], ["192.168.1.77"]))

    def test_auto_mode_serves_on_loopback(self) -> None:
        api = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Api)
        dash = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Dashboard)
        for server in (api, dash):
            threading.Thread(target=server.serve_forever, daemon=True).start()
        port = _free_port()
        env = {**os.environ, "NEXOLAB_LAN_GATEWAY_HOST": "auto", "NEXOLAB_LAN_GATEWAY_PORT": str(port),
               "NEXOLAB_LAN_GATEWAY_INTERFACES": "lo", "NEXOLAB_LAN_GATEWAY_RESCAN_MS": "200",
               "NEXOLAB_LAN_GATEWAY_API": f"http://127.0.0.1:{api.server_address[1]}",
               "NEXOLAB_LAN_GATEWAY_DASHBOARD": f"http://127.0.0.1:{dash.server_address[1]}"}
        proc = subprocess.Popen([NODE, str(GATEWAY)], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        output = ("", "")
        try:
            body = None
            deadline = time.monotonic() + 20  # node start-up on a loaded CI runner (flake seen at 5 s)
            while time.monotonic() < deadline and proc.poll() is None:
                try:
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/v1/x", timeout=2) as res:
                        body = json.loads(res.read())
                        break
                except OSError:
                    time.sleep(0.1)
        finally:
            proc.terminate()
            output = proc.communicate(timeout=5)
            for server in (api, dash):
                server.shutdown()
                server.server_close()
        self.assertEqual(body and body["upstream"], "api", f"gateway exit={proc.returncode} output={output}")

    def test_compat_upstream_needs_the_exact_explicit_flag(self) -> None:
        def start(extra):
            env = {**os.environ, "NEXOLAB_LAN_GATEWAY_HOST": "127.0.0.1", "NEXOLAB_LAN_GATEWAY_PORT": str(_free_port()),
                   "NEXOLAB_LAN_GATEWAY_API": "http://172.18.48.66:8082/", **extra}
            proc = subprocess.Popen([NODE, str(GATEWAY)], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            try:
                return proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                proc.terminate()
                proc.communicate(timeout=5)
                return "running"
            finally:
                if proc.stdout:
                    proc.stdout.close()
                if proc.stderr:
                    proc.stderr.close()
        self.assertEqual(start({}), 64)
        self.assertEqual(start({"NEXOLAB_LAN_GATEWAY_ALLOW_COMPAT": "192.168.1.220"}), 64)
        self.assertEqual(start({"NEXOLAB_LAN_GATEWAY_ALLOW_COMPAT": "172.18.48.66"}), "running")


SANDBOX = ROOT / "docs" / "operations" / "network" / "sandbox-restrict-address-families.py"


def _unit_families() -> list[str]:
    for line in UNIT.read_text(encoding="utf-8").splitlines():
        if line.startswith("RestrictAddressFamilies="):
            return line.split("=", 1)[1].split()
    raise AssertionError("RestrictAddressFamilies missing")


def _sandbox_supported() -> bool:
    import platform
    return sys.platform == "linux" and platform.machine() in ("x86_64", "aarch64")


@unittest.skipUnless(Path(NODE).exists() and _sandbox_supported(), "node and Linux seccomp required")
class SystemdSandboxTests(unittest.TestCase):
    """#1756: run the real gateway under the unit's own RestrictAddressFamilies (seccomp emulation)."""

    def start(self, families: list[str]) -> tuple[subprocess.Popen, int]:
        port = _free_port()
        env = {**os.environ, "NEXOLAB_LAN_GATEWAY_HOST": "auto", "NEXOLAB_LAN_GATEWAY_PORT": str(port),
               "NEXOLAB_LAN_GATEWAY_INTERFACES": "lo", "NEXOLAB_LAN_GATEWAY_RESCAN_MS": "200"}
        cmd = [sys.executable, "-I", str(SANDBOX), ",".join(families), "--", NODE, str(GATEWAY)]
        return subprocess.Popen(cmd, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True), port

    def test_gateway_serves_under_the_units_address_families(self) -> None:
        families = _unit_families()
        self.assertIn("AF_NETLINK", families)
        proc, port = self.start(families)
        try:
            body = None
            for _ in range(60):
                try:
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}/__nexolab_lan_gateway/health", timeout=1) as res:
                        body = json.loads(res.read())
                        break
                except OSError:
                    if proc.poll() is not None:
                        break
                    time.sleep(0.1)
            self.assertEqual(body and body.get("status"), "ok", proc.stderr.read() if proc.poll() is not None else "")
            time.sleep(0.5)  # several re-scans under the sandbox
            self.assertIsNone(proc.poll())
        finally:
            proc.terminate()
            proc.communicate(timeout=5)

    def test_negative_control_without_netlink_reproduces_errno_97(self) -> None:
        proc, _ = self.start([f for f in _unit_families() if f != "AF_NETLINK"])
        _, err = proc.communicate(timeout=20)
        self.assertEqual(proc.returncode, 64)
        self.assertIn("NEXOLAB_LAN_GATEWAY_CONFIG_REFUSED", err)
        self.assertIn("97", err)

    def test_netlink_stays_read_only_no_admin_capability(self) -> None:
        directives = "\n".join(l for l in UNIT.read_text(encoding="utf-8").splitlines() if not l.startswith("#"))
        self.assertIn("CapabilityBoundingSet=CAP_NET_BIND_SERVICE\n", directives)
        self.assertIn("AmbientCapabilities=CAP_NET_BIND_SERVICE\n", directives)
        self.assertNotIn("CAP_NET_ADMIN", directives)
        self.assertNotIn("CAP_NET_RAW", directives)
        self.assertEqual(sorted(_unit_families()), ["AF_INET", "AF_INET6", "AF_NETLINK", "AF_UNIX"])


if __name__ == "__main__":
    unittest.main()
