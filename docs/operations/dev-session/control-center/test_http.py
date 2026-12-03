"""Repeatable standard-library loopback acceptance for DCC-01."""
import http.client
import json
from pathlib import Path
import tempfile
import threading
import unittest

from control_center import Collector, Handler, Server


class HTTPTests(unittest.TestCase):
    def test_loopback_routes_and_restrictions(self):
        with tempfile.TemporaryDirectory() as directory, Server(("127.0.0.1", 0), Handler) as server:
            server.collector = Collector(Path(directory))
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                def request(method, path, headers=None):
                    connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=3)
                    try:
                        connection.request(method, path, headers=headers or {})
                        response = connection.getresponse()
                        return response.status, dict(response.getheaders()), response.read()
                    finally:
                        connection.close()

                for path in ("/", "/tasks", "/events", "/api/status"):
                    status, headers, body = request("GET", path)
                    self.assertEqual(status, 200)
                    self.assertEqual(headers["Cache-Control"], "no-store")
                    self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
                    self.assertIn("default-src 'none'", headers["Content-Security-Policy"])
                    if path == "/api/status":
                        self.assertEqual(json.loads(body)["ci"], "unknown")
                    else:
                        self.assertIn(b"Development Control Center", body)
                self.assertEqual(request("POST", "/api/status")[0], 405)
                self.assertEqual(request("GET", "/../.project/LAST_CHECKPOINT.json")[0], 404)
                self.assertEqual(request("GET", "/api/status?debug=1")[0], 404)
                self.assertEqual(request("GET", "/", {"Host": "untrusted.example"})[0], 403)
            finally:
                server.shutdown()
                worker.join(3)


if __name__ == "__main__":
    unittest.main()
