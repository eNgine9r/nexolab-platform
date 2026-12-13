"""#2405: the release round trip with real Docker and the real images.

Runs only with NEXOLAB_DOCKER_REHEARSAL_TEST=1 and the images the release-rehearsal workflow builds; skipped
elsewhere:
- NEXOLAB_TELEMETRY_IMAGE: the Telemetry Service deployed on the Raspberry Pi (DEPLOYED_BACKEND_REF);
- NEXOLAB_CANDIDATE_IMAGE: the candidate built from this tree;
- NEXOLAB_OBJECT_STORAGE_IMAGE: VersityGW as deployed.

The source stack is built exactly as in the equipment-photo restore test, by the deployed code: PostgreSQL at the
deployed migration head, the private bucket, and two photos uploaded through the deployed API. Then, as the Backup
Lite release rehearsal does on the restored copy:
1. the candidate's `alembic upgrade head`, timed; the revision must be the candidate's head;
2. the candidate API must reach ready and serve every photo with its exact bytes;
3. the candidate's `alembic downgrade <deployed head>`, timed; every table must have its row count again;
4. the deployed API must reach ready on the downgraded database and serve every photo;
5. the candidate upgrades again: a forward fix after a rollback stays possible.
"""
from __future__ import annotations

import importlib.util
import json
import os
import re
import secrets
import shutil
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CANDIDATE = os.environ.get("NEXOLAB_CANDIDATE_IMAGE", "")
ROLLBACK_TO = os.environ.get("NEXOLAB_ROLLBACK_TO", "20261116_0039")


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


photos = _load("test_ci_object_storage_restore_docker_2405", ROOT / "tests" / "test_ci_object_storage_restore_docker.py")
docker = photos.docker


def _borrow(name: str) -> classmethod:
    """The photo test's own classmethods, bound to this class: the same source stack, built the same way."""
    return classmethod(getattr(photos.PiObjectStorageRestoreTests, name).__func__)


@unittest.skipUnless(os.environ.get("NEXOLAB_DOCKER_REHEARSAL_TEST") == "1" and photos.TELEMETRY and CANDIDATE
                     and photos.OBJECT_STORAGE and shutil.which("docker"),
                     "real-Docker release round trip (release-rehearsal workflow)")
class ReleaseRoundTripTests(unittest.TestCase):
    _cleanup = _borrow("_cleanup")
    _dump_logs = _borrow("_dump_logs")
    volume = _borrow("volume")
    run_detached = _borrow("run_detached")
    http = _borrow("http")
    wait_ready = _borrow("wait_ready")
    psql = _borrow("psql")
    telemetry_env = _borrow("telemetry_env")
    _build_source = _borrow("_build_source")

    @classmethod
    def setUpClass(cls) -> None:
        cls.prefix = f"nx-dr-ci-rel-{secrets.token_hex(4)}"
        cls.containers: list[str] = []
        cls.volumes: list[str] = []
        cls.network = f"{cls.prefix}-net"
        cls._tmp = tempfile.TemporaryDirectory()
        cls.work = Path(cls._tmp.name)
        os.chmod(cls.work, 0o777)
        try:
            cls._build_source()
        except BaseException:
            cls._dump_logs()
            cls._cleanup()
            raise

    @classmethod
    def tearDownClass(cls) -> None:
        cls._cleanup()

    def env(self) -> Path:
        return self.telemetry_env(f"{self.prefix}-object-storage", self.source_access, self.source_secret,
                                  {"EQUIPMENT_IMAGE_MAX_BYTES": str(photos.SITE_LIMIT)})

    def revision(self) -> str:
        return self.psql("SELECT string_agg(version_num, ',' ORDER BY version_num) FROM alembic_version;")

    def tables(self) -> list[str]:
        names = self.psql("SELECT string_agg(table_name, ',' ORDER BY table_name) FROM information_schema.tables "
                          "WHERE table_schema = 'public' AND table_type = 'BASE TABLE' "
                          "AND table_name <> 'alembic_version';")
        return [name for name in names.split(",") if name]

    def counts(self, tables: list[str]) -> dict[str, int]:
        counts: dict[str, int] = {}
        for start in range(0, len(tables), 40):  # json_build_object takes at most 100 arguments
            parts = ", ".join(f"'{name}', (SELECT count(*) FROM ONLY public.\"{name}\")"
                              for name in tables[start:start + 40])
            counts.update(json.loads(self.psql(f"SELECT json_build_object({parts})::text;")))
        return counts

    def alembic(self, image: str, *args: str) -> tuple[float, str]:
        started = time.monotonic()
        done = docker("run", "--rm", "--network", self.network, "--env-file", str(self.env()), image,
                      "alembic", *args, timeout=1800)
        return round(time.monotonic() - started, 2), done.stdout.decode("utf-8", "replace")

    def serve(self, suffix: str, image: str) -> list[dict]:
        name = self.run_detached(suffix, "--env-file", str(self.env()), image)
        try:
            self.wait_ready(name)
            return self.http(name, {"op": "get", "images": [
                {"id": row["id"], "equipment_id": row["equipment_id"]} for row in self.rows]})
        except BaseException:
            self._dump_logs()
            raise
        finally:
            docker("rm", "-f", name, check=False)

    def assert_photos(self, answers: list[dict]) -> None:
        expected = {row["id"]: row["sha256"] for row in self.rows}
        self.assertEqual(len(answers), len(expected))
        for answer in answers:
            with self.subTest(image=answer["id"]):
                self.assertEqual(answer["status"], 200, answer)
                self.assertEqual(answer["sha256"], expected[answer["id"]])

    def test_upgrade_serve_downgrade_and_serve_with_the_deployed_backend(self) -> None:
        self.assertEqual(self.revision(), ROLLBACK_TO, "the source is not at the deployed head")
        tables = self.tables()
        baseline = self.counts(tables)
        self.assertGreater(baseline.get("equipment_images", 0), 0)
        docker("rm", "-f", f"{self.prefix}-telemetry-source")  # the window stops the backend first

        upgrade_seconds, _ = self.alembic(CANDIDATE, "upgrade", "head")
        _, heads_out = self.alembic(CANDIDATE, "heads")
        heads = sorted(token for token in heads_out.split() if re.fullmatch(r"[0-9A-Za-z_]+", token)
                       and token != "head")
        self.assertTrue(heads)
        self.assertEqual(sorted(self.revision().split(",")), heads)
        self.assertNotIn(ROLLBACK_TO, heads, "the candidate adds no revision")
        self.assertEqual({k: v for k, v in self.counts(tables).items()}, baseline,
                         "the upgrade changed rows of the deployed tables")
        self.assert_photos(self.serve("telemetry-candidate", CANDIDATE))

        downgrade_seconds, _ = self.alembic(CANDIDATE, "downgrade", ROLLBACK_TO)
        self.assertEqual(self.revision(), ROLLBACK_TO)
        self.assertEqual(self.tables(), tables, "the downgrade left or removed tables")
        self.assertEqual(self.counts(tables), baseline, "the downgrade changed rows of the deployed tables")
        self.assert_photos(self.serve("telemetry-previous", photos.TELEMETRY))

        again_seconds, _ = self.alembic(CANDIDATE, "upgrade", "head")
        self.assertEqual(sorted(self.revision().split(",")), heads)
        print(json.dumps({"rollback_to": ROLLBACK_TO, "candidate_heads": heads, "tables": len(tables),
                          "rows": baseline, "upgrade_seconds": upgrade_seconds,
                          "downgrade_seconds": downgrade_seconds, "re_upgrade_seconds": again_seconds}))


if __name__ == "__main__":
    unittest.main()
