"""#2368: every production container writes bounded logs (json-file, max-size and max-file set).

Plain text parsing, no PyYAML: this runs in the CI governance job with the system Python.
"""
from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE_FILES = (
    "infrastructure/compose/compose.central.yaml",
    "infrastructure/compose/compose.observability.yaml",
    "infrastructure/compose/compose.edge.yaml",
    "infrastructure/compose/compose.telegram.yaml",
)
OVERLAYS = ("infrastructure/offline/compose.central.offline.yaml", "infrastructure/offline/compose.edge.offline.yaml")
ANCHOR = (
    "x-nexolab-logging: &nexolab-logging\n"
    "  driver: json-file\n"
    "  options:\n"
    '    max-size: "10m"\n'
    '    max-file: "5"\n'
)


def service_blocks(path: str) -> dict[str, list[str]]:
    """The lines of each service under the top-level `services:` key."""
    blocks: dict[str, list[str]] = {}
    current = None
    in_services = False
    for line in (ROOT / path).read_text(encoding="utf-8").splitlines():
        if line and not line[0].isspace() and not line.startswith("#"):
            in_services = line.startswith("services:")
            current = None
            continue
        if not in_services:
            continue
        match = re.match(r"^  ([A-Za-z0-9_.-]+):\s*(#.*)?$", line)
        if match:
            current = match.group(1)
            blocks[current] = []
        elif current is not None:
            blocks[current].append(line)
    return blocks


def uses_bounded_logging(lines: list[str]) -> bool:
    return "    logging: *nexolab-logging" in lines


class ComposeLogLimitTests(unittest.TestCase):
    def test_the_anchor_bounds_json_file_logs(self) -> None:
        for path in (*BASE_FILES, OVERLAYS[0]):
            with self.subTest(path=path):
                self.assertIn(ANCHOR, (ROOT / path).read_text(encoding="utf-8"))

    def test_every_base_service_has_bounded_logs(self) -> None:
        for path in BASE_FILES:
            blocks = service_blocks(path)
            self.assertTrue(blocks, path)
            for name, lines in blocks.items():
                with self.subTest(path=path, service=name):
                    self.assertTrue(uses_bounded_logging(lines))

    def test_overlay_services_keep_or_add_bounded_logs(self) -> None:
        base = {name for path in BASE_FILES for name in service_blocks(path)}
        for path in OVERLAYS:
            for name, lines in service_blocks(path).items():
                with self.subTest(path=path, service=name):
                    if name in base:
                        # merged with the base service; the overlay must not replace its logging
                        self.assertFalse(any(line.strip().startswith("logging:") for line in lines))
                    else:
                        self.assertTrue(uses_bounded_logging(lines))


if __name__ == "__main__":
    unittest.main()
