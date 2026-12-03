#!/usr/bin/env python3
"""Bounded development-only event outbox. No sender or external I/O."""
import multiprocessing as mp
import sqlite3
import tempfile
import unittest
import uuid
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path

EVENTS = frozenset({"permission", "input_required", "turn_end", "api_failure", "rate_limit", "blocker", "ci_failure"})
CAPACITY = 256
TTL = 24 * 3600
LEASE = 60
MAX_ATTEMPTS = 5


def canonical_uuid(value):
    if not isinstance(value, str):
        return False
    try:
        parsed = uuid.UUID(value)
        return parsed.version == 4 and str(parsed) == value
    except ValueError:
        return False


def check_time(now):
    if type(now) is not int or not 0 <= now <= 10**12:
        raise ValueError("invalid timestamp")


@dataclass(frozen=True)
class Claim:
    event_id: str
    kind: str
    lease_id: str
    attempts: int


class Outbox:
    def __init__(self, connection):
        # Caller supplies a dedicated development-only database and short timeout.
        # Never pass a production database or share a connection across threads.
        self.db = connection
        with self.db:
            self.db.execute("""CREATE TABLE IF NOT EXISTS dcc_events (
                event_id TEXT PRIMARY KEY, kind TEXT NOT NULL,
                created INTEGER NOT NULL, available INTEGER NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                state TEXT NOT NULL DEFAULT 'queued',
                lease_id TEXT, lease_until INTEGER
            )""")

    def _prune(self, now):
        self.db.execute("DELETE FROM dcc_events WHERE created <= ?", (now - TTL,))
        self.db.execute("""UPDATE dcc_events SET state='failed', lease_id=NULL, lease_until=NULL
            WHERE state='leased' AND lease_until <= ? AND attempts >= ?""", (now, MAX_ATTEMPTS))

    def enqueue(self, event_id, kind, now):
        check_time(now)
        if not canonical_uuid(event_id) or not isinstance(kind, str) or kind not in EVENTS:
            raise ValueError("invalid event")
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            self._prune(now)
            prior = self.db.execute("SELECT kind FROM dcc_events WHERE event_id=?", (event_id,)).fetchone()
            if prior:
                return "duplicate" if prior[0] == kind else "conflict"
            if self.db.execute("SELECT count(*) FROM dcc_events").fetchone()[0] >= CAPACITY:
                return "full"
            self.db.execute("INSERT INTO dcc_events(event_id,kind,created,available) VALUES(?,?,?,?)", (event_id, kind, now, now))
            return "queued"

    def forget_delivered(self, before):
        """For producers that never reuse an event ID: drop delivered records acknowledged at or
        before `before`, so successful deliveries do not exhaust capacity. Deduplication then
        covers only the records still retained."""
        check_time(before)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return self.db.execute("DELETE FROM dcc_events WHERE state='delivered' AND available <= ?", (before,)).rowcount

    def claim(self, now):
        check_time(now)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            self._prune(now)
            row = self.db.execute("""SELECT event_id,kind,attempts FROM dcc_events
                WHERE available <= ? AND attempts < ? AND (state='queued' OR
                (state='leased' AND lease_until <= ?)) ORDER BY created,event_id LIMIT 1""", (now, MAX_ATTEMPTS, now)).fetchone()
            if not row:
                return None
            event_id, kind, attempts = row
            lease_id = str(uuid.uuid4())
            self.db.execute("""UPDATE dcc_events SET state='leased', attempts=?,lease_id=?,lease_until=?
                WHERE event_id=?""", (attempts + 1, lease_id, now + LEASE, event_id))
            return Claim(event_id, kind, lease_id, attempts + 1)

    def finish(self, claim, delivered, now):
        check_time(now)
        if not isinstance(claim, Claim) or type(delivered) is not bool:
            raise ValueError("invalid completion")
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            self._prune(now)
            row = self.db.execute("""SELECT attempts FROM dcc_events WHERE event_id=? AND state='leased'
                AND lease_id=? AND lease_until > ?""", (claim.event_id, claim.lease_id, now)).fetchone()
            if not row:
                return "stale"
            attempts = row[0]
            state = "delivered" if delivered else "failed" if attempts >= MAX_ATTEMPTS else "queued"
            available = now + min(300, 5 * 2 ** (attempts - 1)) if state == "queued" else now
            self.db.execute("""UPDATE dcc_events SET state=?, available=?, lease_id=NULL, lease_until=NULL
                WHERE event_id=?""", (state, available, claim.event_id))
            return state


class Tests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.queue = Outbox(self.db)
        self.event = str(uuid.uuid4())

    def test_duplicate_and_validation(self):
        self.assertEqual(self.queue.enqueue(self.event, "turn_end", 0), "queued")
        self.assertEqual(self.queue.enqueue(self.event, "turn_end", 1), "duplicate")
        self.assertEqual(self.queue.enqueue(self.event, "rate_limit", 1), "conflict")
        for event, kind in (("private", "turn_end"), (self.event, "raw transcript"), (self.event, [])):
            with self.assertRaises(ValueError):
                self.queue.enqueue(event, kind, 1)

    def test_claim_and_delivery(self):
        self.queue.enqueue(self.event, "permission", 0)
        claim = self.queue.claim(0)
        self.assertEqual(claim.kind, "permission")
        self.assertIsNone(self.queue.claim(1))
        self.assertEqual(self.queue.finish(claim, True, 1), "delivered")
        self.assertEqual(self.queue.finish(claim, True, 2), "stale")
        self.assertEqual(self.queue.enqueue(self.event, "permission", 3), "duplicate")

    def test_retry_and_terminal(self):
        self.queue.enqueue(self.event, "api_failure", 0)
        now = 0
        for attempt in range(1, MAX_ATTEMPTS + 1):
            claim = self.queue.claim(now)
            self.assertEqual(claim.attempts, attempt)
            state = self.queue.finish(claim, False, now)
            self.assertEqual(state, "failed" if attempt == MAX_ATTEMPTS else "queued")
            self.assertIsNone(self.queue.claim(now))
            now += 5 * 2 ** (attempt - 1)
        self.assertIsNone(self.queue.claim(now))

    def test_stale_lease(self):
        self.queue.enqueue(self.event, "blocker", 0)
        first = self.queue.claim(0)
        second = self.queue.claim(LEASE)
        self.assertNotEqual(first.lease_id, second.lease_id)
        self.assertEqual(self.queue.finish(first, True, LEASE), "stale")
        self.assertEqual(self.queue.finish(second, True, LEASE + 1), "delivered")

    def test_forget_delivered_frees_capacity(self):
        for index in range(CAPACITY):
            event = str(uuid.uuid4())
            self.queue.enqueue(event, "turn_end", index)
            self.assertEqual(self.queue.finish(self.queue.claim(index), True, index), "delivered")
        self.assertEqual(self.queue.enqueue(self.event, "permission", CAPACITY), "full")
        self.assertEqual(self.queue.forget_delivered(9), 10)
        self.assertEqual(self.queue.enqueue(self.event, "permission", CAPACITY), "queued")
        self.assertEqual(self.queue.forget_delivered(CAPACITY), CAPACITY - 10)
        self.assertEqual(self.db.execute("SELECT count(*) FROM dcc_events").fetchone()[0], 1)

    def test_capacity_and_expiry(self):
        for _ in range(CAPACITY):
            self.assertEqual(self.queue.enqueue(str(uuid.uuid4()), "turn_end", 0), "queued")
        self.assertEqual(self.queue.enqueue(self.event, "turn_end", 1), "full")
        self.assertEqual(self.queue.enqueue(self.event, "turn_end", TTL), "queued")
        self.assertEqual(self.db.execute("SELECT count(*) FROM dcc_events").fetchone()[0], 1)


def claim_worker(path, barrier, pipe):
    with closing(sqlite3.connect(path, timeout=3)) as connection:
        outbox = Outbox(connection)
        barrier.wait(timeout=5)
        claim = outbox.claim(100)
        pipe.send(claim)
    pipe.close()


class DiskTests(unittest.TestCase):
    def test_two_processes_and_recovery(self):
        with tempfile.TemporaryDirectory() as directory:
            path = str(Path(directory) / 'dcc.sqlite')
            event_id = str(uuid.uuid4())
            with closing(sqlite3.connect(path, timeout=3)) as connection:
                self.assertEqual(Outbox(connection).enqueue(event_id, 'permission', 100), 'queued')
            ctx = mp.get_context('spawn')
            barrier = ctx.Barrier(2)
            workers = []
            try:
                for _ in range(2):
                    receiver, sender = ctx.Pipe(duplex=False)
                    proc = ctx.Process(target=claim_worker, args=(path, barrier, sender))
                    proc.start()
                    sender.close()
                    workers.append((proc, receiver))
                claims = []
                for proc, receiver in workers:
                    self.assertTrue(receiver.poll(10))
                    claims.append(receiver.recv())
                    proc.join(5)
                    self.assertEqual(proc.exitcode, 0)
                actual = [claim for claim in claims if claim is not None]
                self.assertEqual(len(actual), 1)
                old = actual[0]
                self.assertIsInstance(old, Claim)
                # Neither worker acknowledges the claim; reopen independently.
                with closing(sqlite3.connect(path, timeout=3)) as connection:
                    queue = Outbox(connection)
                    self.assertIsNone(queue.claim(100 + LEASE - 1))
                    recovered = queue.claim(100 + LEASE)
                    self.assertEqual(recovered.event_id, event_id)
                    self.assertEqual(recovered.attempts, 2)
                    self.assertEqual(queue.finish(old, True, 100 + LEASE), 'stale')
                    self.assertEqual(queue.finish(recovered, True, 100 + LEASE + 1), 'delivered')
                with closing(sqlite3.connect(path, timeout=3)) as connection:
                    self.assertEqual(Outbox(connection).enqueue(event_id, 'permission', 100 + LEASE + 2), 'duplicate')
                    self.assertEqual(connection.execute('PRAGMA integrity_check').fetchone()[0], 'ok')
            finally:
                for proc, receiver in workers:
                    receiver.close()
                    if proc.is_alive():
                        proc.terminate()
                    proc.join(5)


if __name__ == "__main__":
    unittest.main()
