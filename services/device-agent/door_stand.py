"""Optional ISO 23953 command journal reader. No controller, Flask or serial access."""

from __future__ import annotations

import argparse
from collections import Counter
from collections.abc import Callable
from contextlib import closing
from dataclasses import dataclass
from datetime import UTC, datetime
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import sys
import time
from uuid import NAMESPACE_URL, UUID, uuid5
from zoneinfo import ZoneInfo

from mqtt_tls import MQTTTLSConfig

MAX_BYTES = 256 * 1024
MAX_EVENTS = 1000
MAX_PENDING = 20_000
DOORS = frozenset(f"door{i}" for i in range(1, 6))


def read_snapshot(path: Path) -> bytes:
    # The upstream writer truncates the file in place. Retry on the next poll.
    if path.is_symlink() or not path.is_file():
        raise ValueError("expected a regular journal")
    with path.open("rb") as stream:
        before = os.fstat(stream.fileno())
        data = stream.read(MAX_BYTES + 1)
        after = os.fstat(stream.fileno())
    if (
        not 0 < len(data) <= MAX_BYTES
        or not before.st_size == len(data) == after.st_size
        or before.st_mtime_ns != after.st_mtime_ns
    ):
        raise ValueError("oversized or changing journal")
    return data


def utc_stamp(stamp: str, zone: ZoneInfo) -> str:
    # The controller writes automatic and manual actions in two different formats.
    match = re.fullmatch(r"([0-9]{2})/([0-9]{2})/([0-9]{2}) ([0-9]{2}:[0-9]{2}:[0-9]{2})", stamp)
    if match:
        day, month, year, clock = match.groups()
        stamp = f"20{year}-{month}-{day}T{clock}"
    if not re.fullmatch(r"20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}", stamp):
        raise ValueError("invalid controller timestamp")
    local = datetime.fromisoformat(stamp)
    candidates = {local.replace(tzinfo=zone, fold=fold).astimezone(UTC) for fold in (0, 1)}
    if len(candidates) != 1:
        raise ValueError("ambiguous or nonexistent local time")
    utc = candidates.pop()
    if utc.astimezone(zone).replace(tzinfo=None) != local:
        raise ValueError("timestamp does not round-trip")
    return utc.isoformat()


@dataclass(frozen=True)
class Command:
    captured_at: str
    door: str
    value: int
    ordinal: int


def _unique_fields(pairs: list[tuple[str, object]]) -> dict:
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError("duplicate journal field")
    return fields


def parse_journal(data: bytes, zone: ZoneInfo) -> list[Command]:
    doc = json.loads(data.decode("utf-8"), object_pairs_hook=_unique_fields)
    if not isinstance(doc, dict) or set(doc) != {"cycles", "events"}:
        raise ValueError("incomplete snapshot")
    counters, events = doc["cycles"], doc["events"]
    # Channel six is the light and never supplies a door event. The counters
    # include manual actions and unrelated runs, so never publish them.
    if (
        not isinstance(counters, dict)
        or not DOORS <= counters.keys() <= DOORS | {"door6"}
        or any(type(n) is not int or not 0 <= n <= 2**53 - 1 for n in counters.values())
        or not isinstance(events, list)
        or len(events) > MAX_EVENTS
    ):
        raise ValueError("invalid snapshot shape")
    rows = []
    counts: Counter[tuple[str, str, int]] = Counter()
    for event in events:
        if (
            not isinstance(event, dict)
            or set(event) != {"timestamp", "door", "action"}
            or not isinstance(event["timestamp"], str)
            or not isinstance(event["door"], str)
            or event["door"] not in DOORS
            or event["action"] not in ("open", "close")
        ):
            raise ValueError("invalid command")
        key = (utc_stamp(event["timestamp"], zone), event["door"], int(event["action"] == "open"))
        # The source has second precision and no event IDs. Retain repeated
        # commands in one second without using the rolling list position.
        counts[key] += 1
        rows.append(Command(*key, counts[key]))
    return rows


@dataclass(frozen=True)
class Node:
    organization: str
    node_id: str

    def __post_init__(self) -> None:
        if str(UUID(self.organization)) != self.organization or not re.fullmatch(
            r"[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?", self.node_id
        ):
            raise ValueError("invalid MQTT node identity")

    @property
    def topic(self) -> str:
        return f"nexolab/v1/{self.organization}/{self.node_id}/telemetry"

    def payload(self, row: Command) -> dict:
        key = f"{self.topic}/iso23953-journal/{row.door}/{row.captured_at}/{row.value}/{row.ordinal}"
        return {
            "event_id": str(uuid5(NAMESPACE_URL, key)),
            "node_id": self.node_id,
            "source": "iso23953-journal",
            "equipment_id": f"iso23953-stand-{self.organization}",
            "channel_id": row.door,
            "captured_at": row.captured_at,
            "metric": "door_command",
            "unit": "state",
            "value": row.value,
            "quality": "valid",
            "alarm": None,
            "raw_value": None,
            "raw_status": None,
        }


class Outbox:
    """One dedicated DB per stand. Preserve sequence and FIFO across restarts."""

    def __init__(self, db: sqlite3.Connection, node: Node, zone: ZoneInfo):
        self.db = db
        self.node = node
        db.execute("PRAGMA locking_mode=EXCLUSIVE")
        with db:
            db.execute("BEGIN IMMEDIATE")
            tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if not tables:
                db.execute("CREATE TABLE journal_origin (topic TEXT, zone TEXT)")
                db.execute("INSERT INTO journal_origin VALUES (?, ?)", (node.topic, zone.key))
                db.execute(
                    "CREATE TABLE commands (seq INTEGER PRIMARY KEY AUTOINCREMENT, "
                    "event_id TEXT UNIQUE, payload TEXT, broker_acked INTEGER DEFAULT 0, "
                    "current_window INTEGER DEFAULT 1)"
                )
            elif tables != {"journal_origin", "commands", "sqlite_sequence"} or db.execute(
                "SELECT topic, zone FROM journal_origin"
            ).fetchall() != [(node.topic, zone.key)]:
                raise ValueError("outbox belongs to a different source")

    def stage(self, rows: list[Command]) -> None:
        with self.db:
            previous = {r[0] for r in self.db.execute("SELECT event_id FROM commands WHERE current_window=1")}
            current = set()
            for row in rows:
                payload = self.node.payload(row)
                event_id = payload["event_id"]
                current.add(event_id)
                if event_id in previous:
                    continue
                found = self.db.execute("UPDATE commands SET current_window=1 WHERE event_id=?", (event_id,))
                if not found.rowcount:
                    self.db.execute(
                        "INSERT INTO commands(event_id, payload) VALUES (?, ?)", (event_id, json.dumps(payload))
                    )
            self.db.executemany(
                "UPDATE commands SET current_window=0 WHERE event_id=?",
                [(key,) for key in previous - current],
            )
            if self.pending() > MAX_PENDING:
                raise OverflowError("outbox full")

    def pending(self) -> int:
        return self.db.execute("SELECT COUNT(*) FROM commands WHERE broker_acked=0").fetchone()[0]

    def flush(self, publish: Callable[[str, str], bool]) -> None:
        # Limit each drain so a slow broker cannot starve journal checks.
        deadline = time.monotonic() + 2
        entries = self.db.execute(
            "SELECT seq, payload FROM commands WHERE broker_acked=0 ORDER BY seq LIMIT 100"
        ).fetchall()
        for seq, raw in entries:
            if time.monotonic() >= deadline:
                break
            payload = dict(json.loads(raw), node_sequence=seq)
            if not publish(self.node.topic, json.dumps(payload, separators=(",", ":"))):
                break
            with self.db:
                self.db.execute("UPDATE commands SET broker_acked=1 WHERE seq=?", (seq,))
                # Keep the current snapshot plus the last MAX_EVENTS acknowledgements.
                # A repeated ID may still be visible even when its sequence is old.
                self.db.execute(
                    "DELETE FROM commands WHERE broker_acked=1 AND current_window=0 AND seq<=?",
                    (seq - MAX_EVENTS,),
                )


class Publisher:
    def __init__(self, node: Node):
        import paho.mqtt.client as mqtt

        tls = MQTTTLSConfig.from_environment()
        if not tls.enabled:
            raise ValueError("verified TLS is mandatory")
        path = Path(os.environ["MQTT_PASSWORD_FILE"])
        if path.is_symlink() or not path.is_file() or stat.S_IMODE(path.stat().st_mode) not in (0o400, 0o600):
            raise ValueError("expected a private password file")
        with path.open("rb") as stream:
            password = stream.read(1027).removesuffix(b"\n").removesuffix(b"\r")
        if not re.fullmatch(rb"[!-~]{1,1024}", password):
            raise ValueError("invalid password file")
        client = mqtt.Client(
            mqtt.CallbackAPIVersion.VERSION2,
            client_id=f"nexolab-{node.organization}-{node.node_id}",
            protocol=mqtt.MQTTv5,
        )
        client.username_pw_set(f"node:{node.organization}:{node.node_id}", password)
        tls.apply(client)
        client.max_queued_messages_set(1)
        self.ack: tuple[int, int] | None = None
        client.on_publish = self._acknowledged
        client.connect_async(os.environ["MQTT_HOST"], int(os.getenv("MQTT_PORT", "8883")))
        client.loop_start()
        self.client = client

    def _acknowledged(self, client, userdata, mid, reason_code, properties) -> None:
        self.ack = (mid, reason_code.value)

    def send(self, topic: str, payload: str) -> bool:
        if not self.client.is_connected():
            return False
        self.ack = None
        info = self.client.publish(topic, payload, qos=1, retain=False)
        if info.rc != 0:
            return False
        info.wait_for_publish(timeout=2)
        # MQTT 5 distinguishes ACL denial and no matching subscribers. Even a
        # successful PUBACK is broker evidence only, not a PostgreSQL receipt.
        return info.is_published() and self.ack == (info.mid, 0)

    def close(self) -> None:
        self.client.disconnect()
        self.client.loop_stop()


def follow(path: Path, zone: ZoneInfo, outbox: Outbox, publish: Callable[[str, str], bool]) -> None:
    previous = None
    state = None
    while True:
        status = "ok"
        try:
            data = read_snapshot(path)
            digest = hashlib.sha256(data).digest()
            if digest != previous:
                rows = parse_journal(data, zone)
                now = datetime.now(UTC)
                if any(datetime.fromisoformat(row.captured_at) > now for row in rows):
                    raise ValueError("future command")
                outbox.stage(rows)
                previous = digest
        except OverflowError:
            status = "outbox_full"
        except (OSError, ValueError, RecursionError):
            status = "snapshot_rejected"
        try:
            outbox.flush(publish)
        except (OSError, RuntimeError):
            status = "broker_error"
        current = (status, outbox.pending())
        if current != state:
            print(f"journal={status} pending_broker_ack={current[1]}", flush=True)
            state = current
        time.sleep(5)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("journal", type=Path)
    parser.add_argument("--timezone", required=True, help="Controller IANA timezone")
    parser.add_argument("--publish", action="store_true", help="Follow journal and send via authenticated TLS")
    parser.add_argument("--confirm-source-and-clock", action="store_true")
    parser.add_argument("--outbox", type=Path)
    args = parser.parse_args(argv)
    try:
        zone = ZoneInfo(args.timezone)
        if not args.publish:
            rows = parse_journal(read_snapshot(args.journal), zone)
            print(f"dry_run commands={len(rows)} rolling_limit={MAX_EVENTS}")
            return 0
        if not args.confirm_source_and_clock or not args.outbox:
            parser.error("--publish requires --confirm-source-and-clock and --outbox")
        # An in-memory DB or a path shared with the source would break replay
        # or modify the controller file, including while it is empty mid-write.
        if (
            str(args.outbox) == ":memory:"
            or args.outbox.is_symlink()
            or args.outbox.resolve() == args.journal.resolve()
            or (args.outbox.exists() and args.journal.exists() and args.outbox.samefile(args.journal))
        ):
            raise ValueError("invalid outbox")
        node = Node(os.environ["NEXOLAB_ORGANIZATION_ID"], os.environ["NEXOLAB_NODE_ID"])
        with closing(sqlite3.connect(args.outbox.resolve())) as db:
            outbox = Outbox(db, node, zone)
            with closing(Publisher(node)) as publisher:
                follow(args.journal, zone, outbox, publisher.send)
    except KeyboardInterrupt:
        return 130
    except (OSError, ValueError, KeyError, ImportError, OverflowError, RecursionError, sqlite3.Error) as exc:
        # Never log raw input, broker configuration or exception contents.
        print(f"door journal unavailable ({type(exc).__name__})", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    os.umask(0o077)
    raise SystemExit(main())
