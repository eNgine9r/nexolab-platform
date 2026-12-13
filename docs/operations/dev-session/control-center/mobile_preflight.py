#!/usr/bin/env python3
"""Offline inspection of a supplied Tailscale Serve JSON snapshot."""
import json
import sys
import unittest

PORT = 9443
LIMIT = 65536
KNOWN = {"TCP", "Web", "AllowFunnel", "Foreground", "Services", "ETag"}


def parse_port(key, host_port):
    if not isinstance(key, str):
        raise ValueError("invalid port")
    if host_port:
        host, sep, key = key.rpartition(":")
        if not sep or not host:
            raise ValueError("invalid host port")
    if not key.isascii() or not key.isdecimal() or not 1 <= int(key) <= 65535:
        raise ValueError("invalid port")
    return int(key)


def assess(config):
    result = {"candidate_port": PORT, "snapshot_check": "unknown", "activation_authorized": False,
              "owner_access_verified": False, "listener_verified": False}
    if not isinstance(config, dict) or set(config) - KNOWN:
        return result
    try:
        occupied = set()
        for name in ("TCP", "Web", "AllowFunnel"):
            entries = config.get(name)
            if entries is None:
                continue
            if not isinstance(entries, dict):
                raise ValueError("invalid map")
            for key, value in entries.items():
                port = parse_port(key, name != "TCP")
                if name == "AllowFunnel":
                    if type(value) is not bool:
                        raise ValueError("invalid funnel flag")
                    if value:
                        occupied.add(port)
                else:
                    if not isinstance(value, dict):
                        raise ValueError("invalid handler")
                    occupied.add(port)
        # Services and foreground routes need version-specific inspection;
        # status --json alone is not an exhaustive Services inventory.
        if PORT in occupied:
            result["snapshot_check"] = "collision"
        elif not config.get("Foreground") and not config.get("Services") and all(
            config.get(k) is None or isinstance(config[k], dict) for k in ("Foreground", "Services")
        ):
            result["snapshot_check"] = "no_collision_in_snapshot"
    except (ValueError, TypeError):
        pass
    return result


def decode(raw):
    if len(raw) > LIMIT:
        return assess(None)
    try:
        return assess(json.loads(raw))
    except (ValueError, RecursionError):
        return assess(None)


class Tests(unittest.TestCase):
    def test_existing_production(self):
        result = assess({"TCP": {"443": {"HTTPS": True}, "8443": {"HTTPS": True}},
                         "Web": {"node.example:8444": {}}, "AllowFunnel": {"node.example:443": True}})
        self.assertEqual(result["snapshot_check"], "no_collision_in_snapshot")
        self.assertFalse(result["activation_authorized"])

    def test_candidate_conflicts(self):
        for config in ({"TCP": {"9443": {}}}, {"Web": {"node:9443": {}}},
                       {"AllowFunnel": {"node:9443": True}}):
            self.assertEqual(assess(config)["snapshot_check"], "collision")

    def test_unknown_routes(self):
        for config in ({"Foreground": {"id": {}}}, {"Services": {"svc": {}}},
                       {"Foreground": []}, {"new_field": 1}, {"TCP": []}):
            self.assertEqual(assess(config)["snapshot_check"], "unknown")

    def test_invalid_input(self):
        for data in (b"not json", b"null", b" " * (LIMIT + 1), b'{"Web":{"bad":{}}}'):
            self.assertEqual(decode(data)["snapshot_check"], "unknown")

    def test_redaction(self):
        result = assess({"Web": {"PRIVATE:443": {"Handlers": {"/": {"Proxy": "PRIVATE"}}}}})
        self.assertNotIn("PRIVATE", json.dumps(result))
        self.assertFalse(result["owner_access_verified"])
        self.assertFalse(result["listener_verified"])


if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        unittest.main(argv=[sys.argv[0]], verbosity=2)
    elif not sys.argv[1:]:
        result = decode(sys.stdin.buffer.read(LIMIT + 1))
        print(json.dumps(result, indent=2))
        # Diagnostic-only: no successful exit may be interpreted as permission to activate.
        sys.exit(0 if result["snapshot_check"] == "no_collision_in_snapshot" else 1)
    else:
        sys.exit(2)
