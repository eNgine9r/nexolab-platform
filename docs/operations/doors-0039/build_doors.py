"""Build and verify the schema-0039 doors-only Telemetry image from local inputs (#2481)."""
from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile


OLD_ID = "sha256:0f7c60213a9ca946d8746d4174bd4ffe540f2b756f5f034b00e697602ec3bfc2"
OLD_REV = "75ceb4654afbc0e7ae8b59ee5cbbb76917eb1045"
OLD_TAG = "nexolab/telemetry-service:recovery-75ceb4654afb-tooling-75ceb4654afb-protected-arm64"
LABEL = "org.opencontainers.image.revision"
FILES = {
    "api.py": "6f9c03c5dfce5ec9ea23516d46e9be4765e89ad327e81201f3f422cd1de3abe3",
    "repository.py": "98c3fa99e85837054ba8d6305ef3ae7ff8587149285b540d67a50dd67eab85a6",
    "schemas.py": "e0810e94e9f87e92936f44cfc93304e2300a77450c78090a2e5a3c1b7c9d40d8",
}
DIRECTORY = "app/app/sessions"
LIMIT = 256 * 1024


def require(ok, message: str) -> None:
    if not ok:
        raise ValueError(message)


def check_layer(layer: bytes) -> None:
    """Check every entry, including duplicate paths, whiteouts and links, without extracting."""
    expected = {f"{DIRECTORY}/{name}": digest for name, digest in FILES.items()}
    seen = set()
    with tarfile.open(fileobj=io.BytesIO(layer), mode="r:") as archive:
        for item in archive:
            name = item.name
            require(name not in seen and not item.uid and not item.gid, "duplicate or non-root entry")
            seen.add(name)
            if item.isdir():
                require(name in {"app", "app/app", DIRECTORY} and item.mode == 0o755, "unexpected directory")
            else:
                require(item.isreg() and name in expected and item.mode == 0o644, "unexpected entry")
                require(0 < item.size < LIMIT and not item.pax_headers.keys() - {"mtime", "atime", "ctime"},
                        "unexpected file attributes")
                digest = hashlib.sha256(archive.extractfile(item).read()).hexdigest()
                require(digest == expected.pop(name), "unexpected file digest")
        require(not any(layer[archive.offset:]), "trailing archive entries")
    require(not expected, "incomplete layer")


def verify_stream(stream, diff_id: str) -> None:
    """Read Docker's image stream once. Only the small final layer is inspected in memory."""
    found = False
    with tarfile.open(fileobj=stream, mode="r|", bufsize=1024 * 1024) as archive:
        for item in archive:
            if not item.isreg() or not 0 < item.size <= LIMIT:
                continue
            data = archive.extractfile(item).read()
            if data.startswith(b"\x1f\x8b"):
                with gzip.GzipFile(fileobj=io.BytesIO(data)) as compressed:
                    data = compressed.read(LIMIT + 1)
            if "sha256:" + hashlib.sha256(data).hexdigest() == diff_id:
                require(not found and len(data) <= LIMIT, "invalid layer")
                check_layer(data)
                found = True
    require(found, "missing COPY layer")


def verify_overlay(base: dict, candidate: dict, revision: str) -> None:
    require(base["Id"] == OLD_ID and base["Config"]["Labels"][LABEL] == OLD_REV, "unapproved base")
    require(re.fullmatch("[0-9a-f]{40}", revision) and revision != OLD_REV, "invalid source")
    require(re.fullmatch("sha256:[0-9a-f]{64}", candidate["Id"]), "invalid image ID")
    for image in (base, candidate):
        require(image["Architecture"] == "arm64" and image["Os"] == "linux", "wrong platform")
    config = base["Config"]
    expected = {**config, "Labels": {**config["Labels"], LABEL: revision}}
    require(candidate["Config"] == expected, "container defaults changed")
    layers = candidate["RootFS"]["Layers"]
    require(layers and layers[:-1] == base["RootFS"]["Layers"], "expected one new layer")
    # No live container, volume, registry connection, output file or database is involved.
    with subprocess.Popen(["docker", "image", "save", candidate["Id"]], stdout=subprocess.PIPE) as process:
        try:
            verify_stream(process.stdout, layers[-1])
            while process.stdout.read(1024 * 1024):
                pass
            require(process.wait(timeout=30) == 0, "failed to inspect layer stream")
        finally:
            if process.poll() is None:
                process.kill()


def docker(*args: str, **kw) -> str:
    return subprocess.check_output(["docker", *args], timeout=240, text=True, **kw).strip()


def inspect(tag: str) -> dict:
    return json.loads(docker("image", "inspect", tag))[0]


def build(base_service: Path, door_service: Path, revision: str) -> None:
    import build_overlay

    require(re.fullmatch("[0-9a-f]{40}", revision) and revision != OLD_REV, "invalid revision")
    base = inspect(OLD_TAG)
    require(base["Id"] == OLD_ID, "base tag moved")
    tag = f"nexolab/telemetry-service:doors-0039-{revision[:12]}-arm64"
    if not docker("image", "ls", "--quiet", "--no-trunc", tag):
        with tempfile.TemporaryDirectory(prefix="nexolab-doors-0039-") as temp:
            root = Path(temp)
            build_overlay.build(base_service, door_service, root)
            require({p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in root.iterdir()} == FILES,
                    "generated overlay does not match reviewed sources")
            recipe = (f"FROM {OLD_TAG}\nLABEL {LABEL}={revision}\n"
                      f"COPY --chmod=0644 api.py repository.py schemas.py /{DIRECTORY}/\n")
            docker("buildx", "build", "--builder", "default", "--pull=false", "--network=none",
                   "--provenance=false", "--load", "-t", tag, "-f", "-", ".", input=recipe, cwd=root)
    image = inspect(tag)
    verify_overlay(base, image, revision)
    print(json.dumps({"tag": tag, "revision": revision, "image_id": image["Id"],
                      "layer": image["RootFS"]["Layers"][-1], "verified_source_files": len(FILES)}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-service", type=Path, required=True)
    parser.add_argument("--door-service", type=Path, required=True)
    parser.add_argument("--revision", required=True)
    args = parser.parse_args()
    build(args.base_service, args.door_service, args.revision)
