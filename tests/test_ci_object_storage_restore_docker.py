"""#2391: the site's equipment photos, captured and restored with real Docker, served by the restored API.

Runs only with NEXOLAB_DOCKER_RESTORE_TEST=1 and the images the backup-lite-restore workflow builds from the
backend deployed on the Raspberry Pi (NEXOLAB_TELEMETRY_IMAGE, NEXOLAB_OBJECT_STORAGE_IMAGE); skipped elsewhere.

The sequence mirrors the Pi:
1. The source is PostgreSQL 16 at the deployed migration head, VersityGW (`posix /data`, read-only) with the
   bucket set up by `object-storage-s3.py`, and the deployed telemetry service. Photos are uploaded through its API,
   so object metadata and checksums are written by the production code.
2. The object store volume is captured with DR-A's own `capture_directory()` (user.* xattrs included).
3. The capture is restored into a new volume by the restore tool's HELPER, with the tool's mounts and user.
4. A restored VersityGW runs read-only with new root credentials. A restored telemetry service runs with
   `restored_telemetry_env()`. Every photo must come back through `GET .../images/{id}/content` with HTTP 200 and
   the exact bytes the database records.

Authentication is disabled in the restored API here: the real run proves the restored-key token separately
(`local_auth.token_with_restored_key`), and this test isolates the image path.
"""
from __future__ import annotations

import base64
import importlib.util
import json
import os
import secrets
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import unittest
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TELEMETRY = os.environ.get("NEXOLAB_TELEMETRY_IMAGE", "")
OBJECT_STORAGE = os.environ.get("NEXOLAB_OBJECT_STORAGE_IMAGE", "")
POSTGRES = "postgres:16-alpine"
BUCKET = "nexolab-equipment-images"
SITE_LIMIT = 8 * 1024 * 1024  # a production EQUIPMENT_IMAGE_MAX_BYTES above the 1.5 MiB application default
EQUIPMENT_ID = "ci-cabinet-2391"


def _load(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / filename)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


ir = _load("nexolab_dr_isolated_restore_2391_docker", "nexolab-dr-isolated-restore.py")


def docker(*args: str, check: bool = True, timeout: int = 600, input_bytes: bytes | None = None):
    done = subprocess.run(["docker", *args], input=input_bytes, capture_output=True, timeout=timeout)
    if check and done.returncode != 0:
        raise AssertionError(f"docker {' '.join(args[:3])} exited {done.returncode}: "
                             f"{done.stderr.decode('utf-8', 'replace')[-1500:]}")
    return done


def png(width: int, height: int, seed: int) -> bytes:
    """A valid RGB PNG of incompressible pixels, so its size is about width x height x 3 bytes."""
    raw = bytearray()
    state = seed
    for _ in range(height):
        raw.append(0)
        row = bytearray()
        while len(row) < width * 3:
            state = (state * 6364136223846793005 + 1442695040888963407) & 0xFFFFFFFFFFFFFFFF
            row += state.to_bytes(8, "little")
        raw += row[: width * 3]

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(bytes(raw), 1))
            + chunk(b"IEND", b""))


HTTP = r'''
import base64, hashlib, json, sys, urllib.error, urllib.request
cfg = json.loads(sys.stdin.read())
def call(method, path, body=None, headers=None):
    request = urllib.request.Request("http://127.0.0.1:8082" + path, data=body, headers=headers or {}, method=method)
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()
out = []
if cfg["op"] == "upload":
    for item in cfg["files"]:
        boundary = "nexolab2391"
        data = base64.b64decode(item["data"])
        body = (("--%s\r\nContent-Disposition: form-data; name=\"file\"; filename=\"%s\"\r\n"
                 "Content-Type: image/png\r\n\r\n" % (boundary, item["name"])).encode() + data
                + ("\r\n--%s--\r\n" % boundary).encode())
        status, answer = call("POST", "/api/v1/equipment/" + cfg["equipment_id"] + "/images", body,
                              {"Content-Type": "multipart/form-data; boundary=" + boundary})
        out.append({"name": item["name"], "status": status, "body": answer.decode("utf-8", "replace")[:500]})
elif cfg["op"] == "get":
    for item in cfg["images"]:
        status, answer = call("GET", "/api/v1/equipment/" + item["equipment_id"] + "/images/" + item["id"] + "/content")
        out.append({"id": item["id"], "status": status,
                    "sha256": hashlib.sha256(answer).hexdigest() if status == 200 else None,
                    "body": None if status == 200 else answer.decode("utf-8", "replace")[:300]})
elif cfg["op"] == "ready":
    status, answer = call("GET", "/health/ready")
    out = {"status": status, "body": answer.decode("utf-8", "replace")[:500]}
print(json.dumps(out))
'''

CAPTURE = r'''
import importlib.util, sys
from pathlib import Path
spec = importlib.util.spec_from_file_location("drsb", "/opt/nexolab/scripts/nexolab-dr-scheduled-backup.py")
module = importlib.util.module_from_spec(spec); sys.modules["drsb"] = module; spec.loader.exec_module(module)
with open("/out/object-storage.tar", "wb") as sink:
    print(module.capture_directory(Path("/source"), sink))
'''


@unittest.skipUnless(os.environ.get("NEXOLAB_DOCKER_RESTORE_TEST") == "1" and TELEMETRY and OBJECT_STORAGE
                     and shutil.which("docker"), "real-Docker object storage restore (backup-lite-restore workflow)")
class PiObjectStorageRestoreTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.prefix = f"nx-dr-ci-os-{secrets.token_hex(4)}"
        cls.containers: list[str] = []
        cls.volumes: list[str] = []
        cls.network = f"{cls.prefix}-net"
        cls._tmp = tempfile.TemporaryDirectory()
        cls.work = Path(cls._tmp.name)
        os.chmod(cls.work, 0o777)
        try:
            cls._build_source()
            cls._capture_and_restore()
        except BaseException:
            cls._dump_logs()
            cls._cleanup()
            raise

    @classmethod
    def tearDownClass(cls) -> None:
        cls._cleanup()

    @classmethod
    def _cleanup(cls) -> None:
        for name in cls.containers:
            docker("rm", "-f", name, check=False)
        for name in cls.volumes:
            docker("volume", "rm", "-f", name, check=False)
        docker("network", "rm", cls.network, check=False)
        docker("run", "--rm", "-v", f"{cls.work}:/w", "--entrypoint", "sh", POSTGRES, "-c", "rm -rf /w/*",
               check=False)
        cls._tmp.cleanup()

    @classmethod
    def _dump_logs(cls) -> None:
        for name in cls.containers:
            logs = docker("logs", "--tail", "40", name, check=False)
            print(f"--- {name}\n{(logs.stdout + logs.stderr).decode('utf-8', 'replace')}")

    @classmethod
    def volume(cls, suffix: str) -> str:
        name = f"{cls.prefix}-{suffix}"
        docker("volume", "create", name)
        cls.volumes.append(name)
        return name

    @classmethod
    def run_detached(cls, suffix: str, *args: str) -> str:
        name = f"{cls.prefix}-{suffix}"
        cls.containers.append(name)
        docker("run", "-d", "--name", name, "--network", cls.network, "--security-opt", "no-new-privileges:true",
               *args)
        return name

    @classmethod
    def http(cls, container: str, payload: dict) -> object:
        done = docker("exec", "-i", container, "python", "-c", HTTP, input_bytes=json.dumps(payload).encode())
        return json.loads(done.stdout.decode().strip().splitlines()[-1])

    @classmethod
    def wait_ready(cls, container: str, timeout: float = 180) -> None:
        deadline = time.monotonic() + timeout
        last = None
        while time.monotonic() < deadline:
            state = json.loads(docker("inspect", container).stdout)[0]["State"]
            if not state.get("Running"):
                raise AssertionError(f"{container} exited: {docker('logs', '--tail', '30', container, check=False)}")
            done = docker("exec", "-i", container, "python", "-c", HTTP, input_bytes=b'{"op": "ready"}', check=False)
            if done.returncode == 0:
                last = json.loads(done.stdout.decode().strip().splitlines()[-1])
                if last["status"] == 200 and '"database":"ready"' in last["body"].replace(" ", ""):
                    return
            time.sleep(2)
        raise AssertionError(f"{container} not ready: {last}")

    @classmethod
    def psql(cls, sql: str) -> str:
        done = docker("exec", "-i", f"{cls.prefix}-postgres", "psql", "-U", "nexolab", "-d", "nexolab", "-At",
                      "-v", "ON_ERROR_STOP=1", input_bytes=sql.encode())
        return done.stdout.decode().strip()

    @classmethod
    def telemetry_env(cls, object_storage: str, access: str, secret: str, settings: dict[str, str]) -> Path:
        env = ir.restored_telemetry_env(
            database_url="postgresql+psycopg://nexolab:ci-2391@" + f"{cls.prefix}-postgres:5432/nexolab",
            bucket=BUCKET, object_storage_host=object_storage, access_key=access, secret_key=secret,
            organization_id="00000000-0000-0000-0000-000000000001", issuer="urn:nexolab:local",
            audience="nexolab-api", settings=settings)
        # the image path in isolation: no auth keys in this test (the real run proves the restored-key token)
        env = {k: v for k, v in env.items() if not k.startswith("AUTH_LOCAL")}
        env["AUTH_MODE"] = "disabled"
        path = cls.work / f"telemetry-{secrets.token_hex(3)}.env"
        path.write_text("".join(f"{k}={v}\n" for k, v in env.items()), encoding="utf-8")
        return path

    @classmethod
    def _build_source(cls) -> None:
        docker("network", "create", cls.network)
        cls.run_detached("postgres", "-e", "POSTGRES_USER=nexolab", "-e", "POSTGRES_PASSWORD=ci-2391",
                         "-e", "POSTGRES_DB=nexolab", POSTGRES)
        for _ in range(60):
            if docker("exec", f"{cls.prefix}-postgres", "pg_isready", "-U", "nexolab", check=False).returncode == 0:
                break
            time.sleep(1)
        source = cls.volume("objects-source")
        cls.source_access, cls.source_secret = "src" + secrets.token_hex(6), secrets.token_urlsafe(24)
        cls.run_detached("object-storage", "--read-only", "-v", f"{source}:/data",
                         "-e", f"ROOT_ACCESS_KEY_ID={cls.source_access}",
                         "-e", f"ROOT_SECRET_ACCESS_KEY={cls.source_secret}", "-e", "VGW_PORT=:9000",
                         "-e", "VGW_REGION=us-east-1", "-e", "VGW_HEALTH=/health", "-e", "VGW_QUIET=true",
                         OBJECT_STORAGE, "posix", "/data")
        endpoint = f"http://{cls.prefix}-object-storage:9000"
        docker("run", "--rm", "--network", cls.network, "-v", f"{ROOT / 'scripts'}:/opt/nexolab/scripts:ro",
               "-e", f"OBJECT_STORAGE_ENDPOINT_URL={endpoint}", "-e", f"OBJECT_STORAGE_ACCESS_KEY_ID={cls.source_access}",
               "-e", f"OBJECT_STORAGE_SECRET_ACCESS_KEY={cls.source_secret}", "-e", "OBJECT_STORAGE_REGION=us-east-1",
               "--entrypoint", "/bin/sh", TELEMETRY, "-ec",
               "python /opt/nexolab/scripts/object-storage-s3.py wait; "
               f"python /opt/nexolab/scripts/object-storage-s3.py ensure-bucket --bucket {BUCKET}; "
               f"python /opt/nexolab/scripts/object-storage-s3.py assert-private --bucket {BUCKET}")
        source_env = cls.telemetry_env(f"{cls.prefix}-object-storage", cls.source_access, cls.source_secret,
                                       {"EQUIPMENT_IMAGE_MAX_BYTES": str(SITE_LIMIT)})
        docker("run", "--rm", "--network", cls.network, "--env-file", str(source_env), TELEMETRY,
               "/bin/sh", "-ec", "alembic upgrade head")
        cls.run_detached("telemetry-source", "--env-file", str(source_env), TELEMETRY)
        cls.wait_ready(f"{cls.prefix}-telemetry-source")
        cls.photos = {"small.png": png(256, 256, 1), "large.png": png(880, 880, 2)}  # ~0.2 MB and ~2.3 MB
        uploaded = cls.http(f"{cls.prefix}-telemetry-source", {
            "op": "upload", "equipment_id": EQUIPMENT_ID,
            "files": [{"name": name, "data": base64.b64encode(data).decode()} for name, data in cls.photos.items()]})
        assert all(item["status"] == 201 for item in uploaded), uploaded
        cls.rows = json.loads(cls.psql(
            "SELECT json_agg(json_build_object('id', id, 'equipment_id', equipment_id, 'sha256', checksum_sha256, "
            "'size', size_bytes, 'name', original_filename) ORDER BY original_filename)::text FROM equipment_images;"))
        assert len(cls.rows) == 2, cls.rows

    @classmethod
    def _capture_and_restore(cls) -> None:
        # DR-A captures the live volume with capture_directory(), user.* xattrs included
        docker("run", "--rm", "--network", "none", "--user", "0:0", "-v", f"{cls.prefix}-objects-source:/source:ro",
               "-v", f"{cls.work}:/out", "-v", f"{ROOT / 'scripts'}:/opt/nexolab/scripts:ro",
               "--entrypoint", "python", TELEMETRY, "-c", CAPTURE)
        restored = cls.volume("objects-restored")
        # the restore tool's HELPER, exactly as Restore.helper() runs it
        helper = ["run", "--rm", "--network", "none", "--user", "0:0", "-v", f"{restored}:/target",
                  "-v", f"{ROOT / 'scripts'}:/opt/nexolab/scripts:ro", "-v", f"{cls.work}:/restore:ro",
                  "--entrypoint", "python", TELEMETRY, "-c", ir.HELPER]
        done = docker(*helper, json.dumps({"op": "extract_tar", "src": "object-storage.tar",
                                           "allow_xattr_loss": False}))
        cls.extract = json.loads(done.stdout.decode().strip().splitlines()[-1])
        cls.access, cls.secret = "nxdr" + secrets.token_hex(6), secrets.token_urlsafe(30)
        cls.run_detached("object-storage-restored", "--read-only", "-v", f"{restored}:/data",
                         "-e", f"ROOT_ACCESS_KEY_ID={cls.access}", "-e", f"ROOT_SECRET_ACCESS_KEY={cls.secret}",
                         "-e", "VGW_PORT=:9000", "-e", "VGW_REGION=us-east-1", "-e", "VGW_HEALTH=/health",
                         "-e", "VGW_QUIET=true", OBJECT_STORAGE, "posix", "/data")

    def restored_api(self, suffix: str, settings: dict[str, str]) -> list[dict]:
        env = self.telemetry_env(f"{self.prefix}-object-storage-restored", self.access, self.secret, settings)
        name = self.run_detached(f"telemetry-{suffix}", "--env-file", str(env), TELEMETRY)
        try:
            self.wait_ready(name)
            return self.http(name, {"op": "get", "images": [
                {"id": row["id"], "equipment_id": row["equipment_id"]} for row in self.rows]})
        except BaseException:
            self._dump_logs()
            raise

    def test_the_restored_api_serves_every_photo_with_the_site_settings(self) -> None:
        answers = self.restored_api("site", {"EQUIPMENT_IMAGE_MAX_BYTES": str(SITE_LIMIT)})
        expected = {row["id"]: row["sha256"] for row in self.rows}
        print(json.dumps({"extract": self.extract, "answers": answers}))
        for answer in answers:
            with self.subTest(image=answer["id"]):
                self.assertEqual(answer["status"], 200, answer)
                self.assertEqual(answer["sha256"], expected[answer["id"]])

    def test_without_the_site_limit_the_larger_photo_is_refused(self) -> None:
        """The defect of the second Pi run, reproduced: the application default (1.5 MiB) is below the site's."""
        answers = {a["id"]: a for a in self.restored_api("default", {})}
        sizes = {row["id"]: row["size"] for row in self.rows}
        for image_id, answer in answers.items():
            with self.subTest(image=image_id, size=sizes[image_id]):
                if sizes[image_id] > 1536 * 1024:
                    self.assertEqual(answer["status"], 503, answer)
                    self.assertIn("stored image size exceeds the allowed limit", answer["body"])
                else:
                    self.assertEqual(answer["status"], 200, answer)


if __name__ == "__main__":
    unittest.main()
