from __future__ import annotations

from contextlib import closing, redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import secrets
import sqlite3
import tempfile
import unittest
from unittest.mock import Mock, patch
from uuid import UUID
from zoneinfo import ZoneInfo

import door_stand as stand


ORG = "00000000-0000-4000-8000-000000000001"
NODE = stand.Node(ORG, "stand-01")
KYIV = ZoneInfo("Europe/Kyiv")
OPEN = {"timestamp": "14/12/25 14:12:00", "door": "door1", "action": "open"}
CLOSE = {"timestamp": "2025-12-14T14:12:16", "door": "door1", "action": "close"}


def journal(*events: dict) -> bytes:
    counters = {f"door{i}": i * 5 for i in range(1, 7)}
    return json.dumps({"cycles": counters, "events": events}).encode()


class JournalTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.path = self.root / "cycles.json"
        self.path.write_bytes(journal(OPEN, CLOSE))
        self.db = self.root / "stand.sqlite"

    def test_default_offline_read_and_explicit_publish_gate(self):
        args = [str(self.path), "--timezone", "Europe/Kyiv"]
        with patch("door_stand.Publisher") as connect, patch("sqlite3.connect") as database:
            with redirect_stdout(StringIO()) as output:
                self.assertEqual(stand.main(args), 0)
                self.assertIn("dry_run commands=2", output.getvalue())
            with self.assertRaises(SystemExit), redirect_stderr(StringIO()):
                stand.main([*args, "--publish", "--outbox", str(self.db)])
            connect.assert_not_called()
            database.assert_not_called()
        self.assertEqual(self.path.read_bytes(), journal(OPEN, CLOSE))

    def test_outbox_cannot_overwrite_even_an_empty_journal(self):
        args = [
            str(self.path), "--timezone", "UTC", "--publish", "--confirm-source-and-clock", "--outbox"
        ]
        self.path.write_bytes(b"")
        self.db.hardlink_to(self.path)
        with patch("sqlite3.connect") as database, redirect_stderr(StringIO()):
            for path in (self.path, self.db, ":memory:"):
                self.assertEqual(stand.main([*args, str(path)]), 1)
            database.assert_not_called()
        self.assertEqual(self.path.read_bytes(), b"")

    def test_command_identity_formats_and_counter_separation(self):
        self.assertEqual(stand.parse_journal(journal(), KYIV), [])
        rows = stand.parse_journal(journal(OPEN, OPEN, CLOSE), KYIV)
        self.assertEqual([r.captured_at for r in rows], [
            "2025-12-14T12:12:00+00:00", "2025-12-14T12:12:00+00:00", "2025-12-14T12:12:16+00:00",
        ])
        payloads = [NODE.payload(row) for row in rows]
        self.assertEqual([p["value"] for p in payloads], [1, 1, 0])
        self.assertEqual(len({UUID(p["event_id"]) for p in payloads}), 3)
        sample = payloads[-1]
        self.assertEqual(sample["equipment_id"], f"iso23953-stand-{ORG}")
        self.assertEqual(sample["source"], "iso23953-journal")
        self.assertEqual(sample["metric"], "door_command")
        self.assertEqual(sample["unit"], "state")
        self.assertEqual(sample["channel_id"], "door1")
        self.assertEqual(sample, NODE.payload(stand.parse_journal(journal(CLOSE), KYIV)[0]))
        for node in (stand.Node(ORG, "stand-02"), stand.Node(ORG[:-1] + "2", NODE.node_id)):
            self.assertNotEqual(sample["event_id"], node.payload(rows[-1])["event_id"])

    def test_rejects_entire_malformed_snapshot_and_dst_ambiguity(self):
        for data in (
            b'{"cycles":',
            b'{"events":[]}',
            journal(OPEN).replace(b'"action":', b'"action":"close", "action":'),
            journal(OPEN, dict(CLOSE, door="door6")),
            journal(OPEN, dict(CLOSE, action="reset")),
            journal(OPEN, dict(CLOSE, door=[])),
            journal(OPEN, dict(CLOSE, timestamp="2025-02-30T14:12:16")),
            journal(OPEN, dict(CLOSE, timestamp="30/03/25 03:15:00")),
            journal(OPEN, dict(CLOSE, timestamp="2025-10-26T03:10:00")),
            journal(*([OPEN] * 1001)),
            journal().replace(b'"door1": 5', b'"door1": true'),
        ):
            with self.subTest(data=data[-100:]), self.assertRaises(ValueError):
                stand.parse_journal(data, KYIV)
        self.path.write_bytes(b" " * (stand.MAX_BYTES + 1))
        with self.assertRaises(ValueError):
            stand.read_snapshot(self.path)

    def test_retries_fifo_with_same_ids_and_sequence_after_restart(self):
        rows = stand.parse_journal(journal(OPEN, CLOSE), KYIV)
        first = Mock(return_value=False)
        with closing(sqlite3.connect(self.db)) as connection:
            box = stand.Outbox(connection, NODE, KYIV)
            box.stage(rows)
            box.flush(first)
            first.assert_called_once()
            self.assertEqual(box.pending(), 2)

        with closing(sqlite3.connect(self.db)) as connection:
            box = stand.Outbox(connection, NODE, KYIV)
            box.stage(rows)
            published = Mock(return_value=True)
            box.flush(published)
            self.assertEqual(first.call_args, published.call_args_list[0])
            self.assertEqual(first.call_args.args[0], f"nexolab/v1/{ORG}/stand-01/telemetry")
            self.assertEqual([json.loads(c.args[1])["node_sequence"] for c in published.call_args_list], [1, 2])
            box.stage(rows)
            self.assertEqual(box.pending(), 0)
            box.stage(stand.parse_journal(journal(CLOSE, dict(OPEN, door="door5")), KYIV))
            box.flush(published)
            self.assertEqual(json.loads(published.call_args.args[1])["node_sequence"], 3)

    def test_capacity_rejects_batch_without_evicting_pending(self):
        with closing(sqlite3.connect(self.db)) as db, patch.object(stand, "MAX_PENDING", 2):
            box = stand.Outbox(db, NODE, KYIV)
            box.stage(stand.parse_journal(journal(OPEN), KYIV))
            with self.assertRaises(OverflowError):
                box.stage(stand.parse_journal(journal(OPEN, CLOSE, dict(OPEN, door="door2")), KYIV))
            self.assertEqual(box.pending(), 1)
            send = Mock(return_value=True)
            box.flush(send)
            self.assertEqual(json.loads(send.call_args.args[1])["value"], 1)

    def test_acknowledged_history_is_bounded_and_current_window_deduplicated(self):
        with closing(sqlite3.connect(self.db)) as db, patch.object(stand, "MAX_EVENTS", 2):
            box = stand.Outbox(db, NODE, KYIV)
            for door in range(1, 6):
                rows = stand.parse_journal(journal(dict(OPEN, door=f"door{door}"), CLOSE), KYIV)
                box.stage(rows)
                box.flush(lambda *_: True)
            self.assertLessEqual(db.execute("SELECT count(*) FROM commands").fetchone()[0], 4)
            box.stage(rows)
            self.assertEqual(box.pending(), 0)

    def test_identity_and_outbox_are_isolated(self):
        for org, node in ((ORG, "node/#"), ("other", NODE.node_id), (ORG, "stand_2")):
            with self.assertRaises(ValueError):
                stand.Node(org, node)
        with closing(sqlite3.connect(self.db)) as db:
            stand.Outbox(db, NODE, KYIV)
            with self.assertRaises(ValueError):
                stand.Outbox(db, NODE, ZoneInfo("UTC"))
            with self.assertRaises(ValueError):
                stand.Outbox(db, stand.Node(ORG, "other"), KYIV)

    def test_transient_write_retried_while_prior_queue_drains(self):
        with closing(sqlite3.connect(self.db)) as db:
            box = stand.Outbox(db, NODE, KYIV)
            box.stage(stand.parse_journal(journal(OPEN), KYIV))
            publish = Mock(return_value=True)
            with (
                patch("door_stand.read_snapshot", side_effect=[b"{", journal(OPEN, CLOSE)]),
                patch("time.sleep", side_effect=[None, KeyboardInterrupt]),
                redirect_stdout(StringIO()) as log,
                self.assertRaises(KeyboardInterrupt),
            ):
                stand.follow(self.path, KYIV, box, publish)
            self.assertIn("snapshot_rejected pending_broker_ack=0", log.getvalue())
            self.assertIn("journal=ok", log.getvalue())
            self.assertEqual(publish.call_count, 2)

    def test_requires_tls_private_credentials_and_successful_puback(self):
        credential = self.root / "node"
        credential.write_text(secrets.token_urlsafe())
        credential.chmod(0o600)
        env = {"MQTT_HOST": "broker.invalid", "MQTT_PASSWORD_FILE": str(credential)}
        with patch.dict(os.environ, env, clear=True), patch("paho.mqtt.client.Client") as factory:
            with self.assertRaises(ValueError):
                stand.Publisher(NODE)
            factory.assert_not_called()
            os.environ.update(MQTT_TLS_REQUIRED="true", MQTT_TLS_CA_FILE=str(self.path))
            credential.chmod(0o644)
            with self.assertRaises(ValueError):
                stand.Publisher(NODE)
            credential.chmod(0o400)
            with patch.object(stand.MQTTTLSConfig, "build_context"), closing(stand.Publisher(NODE)) as pub:
                client = factory.return_value
                client.tls_set_context.assert_called_once()
                client.connect_async.assert_called_once_with("broker.invalid", 8883)
                self.assertEqual(factory.call_args.kwargs["client_id"], f"nexolab-{ORG}-stand-01")
                self.assertEqual(client.username_pw_set.call_args.args[0], f"node:{ORG}:stand-01")
                info = client.publish.return_value
                info.rc, info.mid = 0, 23
                info.is_published.return_value = True
                for code in (16, 135, 0):
                    def ack(timeout):
                        client.on_publish(client, None, 23, Mock(value=code), None)
                    info.wait_for_publish.side_effect = ack
                    self.assertEqual(pub.send(NODE.topic, "{}"), code == 0)
                client.publish.assert_called_with(NODE.topic, "{}", qos=1, retain=False)
                info.is_published.return_value = False
                self.assertFalse(pub.send(NODE.topic, "{}"))
                client.is_connected.return_value = False
                self.assertFalse(pub.send(NODE.topic, "{}"))
