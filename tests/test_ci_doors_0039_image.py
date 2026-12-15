"""#2481. Synthetic Docker archives only. No Docker daemon, hardware or live data."""
import copy
import gzip
import hashlib
import importlib.util
import io
from pathlib import Path
import tarfile
import unittest
from unittest.mock import patch

TOOL = Path(__file__).resolve().parents[1] / "docs/operations/doors-0039/build_doors.py"
spec = importlib.util.spec_from_file_location("doors_image", TOOL)
image = importlib.util.module_from_spec(spec)
spec.loader.exec_module(image)


def archived(entries):
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w") as archive:
        for name, data in entries:
            item = tarfile.TarInfo(name)
            if data is None:
                item.type, item.linkname = tarfile.SYMTYPE, "outside"
                archive.addfile(item)
            else:
                item.size = len(data)
                archive.addfile(item, io.BytesIO(data))
    return stream.getvalue()


def sha(data):
    return hashlib.sha256(data).hexdigest()


class ImageTest(unittest.TestCase):
    def setUp(self):
        contents = {name: name.encode() for name in image.FILES}
        self.files = [(f"{image.DIRECTORY}/{n}", data) for n, data in contents.items()]
        pins = patch.dict(image.FILES, {n: sha(data) for n, data in contents.items()})
        pins.start()
        self.addCleanup(pins.stop)

    def test_accept_only_the_layer_matching_the_uncompressed_digest(self):
        layer = archived(self.files)
        for data in (layer, gzip.compress(layer)):
            stream = io.BytesIO(archived([("blobs/sha256/a", b"base"), ("blobs/sha256/b", data)]))
            image.verify_stream(stream, "sha256:" + sha(layer))
        with self.assertRaisesRegex(ValueError, "missing"):
            image.verify_stream(io.BytesIO(archived([("layer.tar", layer)])), "sha256:" + "0" * 64)

    def test_reject_changes_even_if_the_supplied_layer_digest_matches(self):
        for entries in (self.files[:-1], self.files * 2, self.files + [("app/.wh.file", b"")],
                        self.files + [("../escape", b"x")], self.files + [("link", None)],
                        self.files[:-1] + [(self.files[-1][0], b"changed")]):
            with self.subTest(entries=entries), self.assertRaises(ValueError):
                image.check_layer(archived(entries))

    def test_refuse_new_runtime_settings_or_additional_layers_before_inspection(self):
        rev = "b" * 40
        base = {"Id": image.OLD_ID, "Architecture": "arm64", "Os": "linux",
                "Config": {"Labels": {image.LABEL: image.OLD_REV}, "Cmd": ["service"]},
                "RootFS": {"Layers": ["a"]}}
        new = copy.deepcopy(base)
        new["Id"] = "sha256:" + "2" * 64
        new["Config"]["Labels"][image.LABEL] = rev
        new["RootFS"]["Layers"].append("b")
        for change in ({"Architecture": "amd64"}, {"RootFS": {"Layers": ["a", "x", "b"]}},
                       {"Config": {**new["Config"], "Cmd": ["new"]}}):
            with self.assertRaises(ValueError):
                image.verify_overlay(base, {**new, **change}, rev)
