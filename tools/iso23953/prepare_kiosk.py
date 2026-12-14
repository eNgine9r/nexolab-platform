"""Check an offline stand snapshot and optionally stage a separate two-file overlay."""

import argparse
import hashlib
import ipaddress
import os
import re
from contextlib import ExitStack
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID


# eNgine9r/lab_test_ref_door_iso23953, d7f21ce23f1d1be06f7e4944c7b0d7841cb9f3cb
TEMPLATE = "templates/dashboard.html"
HASHES = {
    "app.py": "fd9b90b7c8ca6fe2bb6009a8d4125f7ee1878463547107091c1827693001ef78",
    "test_logic.py": "4977064f23a28187a9d545e8f2333d4dd4ac81ed58d50d29e4b7b1130ca560ae",
    TEMPLATE: "b476e1f39216e77b483229cd40bd4853d9623ce914b27429bb622e757f9e8306",
    "static/dashboard.js": "f1c147bb6b6960298f3d53abc7cae45dd7e931470c3a194636c8ca68eb061989",
}
ANCHOR = b"""  <script src="{{ url_for('static', filename='dashboard.js') }}"></script>"""


def check_origin(value: str) -> None:
    url = urlsplit(value)
    host = url.hostname or ""
    if ":" in host:
        host = f"[{ipaddress.IPv6Address(host).compressed}]"
        if "%" in host:
            raise ValueError
    elif re.fullmatch(r"\d+|0x[0-9a-f]*", host.split(".")[-1]):
        # Browsers also interpret shortened, octal and hexadecimal hosts as IPv4.
        host = str(ipaddress.IPv4Address(host))
    elif len(host) > 253 or not all(
        re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
        for label in host.split(".")
    ):
        raise ValueError
    else:
        host.encode("ascii").decode("idna")  # Reject malformed xn-- labels.
    port = "" if url.port in (None, 443) else f":{url.port}"
    if url.port == 0 or value != f"https://{host}{port}":
        raise ValueError


def checked_bytes(path: Path) -> bytes:
    if path.parent.is_symlink() or path.is_symlink() or not path.is_file():
        raise ValueError
    return path.read_bytes()


def stage(source: Path, output: Path, template: bytes, addon: bytes) -> None:
    # Walk existing parents without following links. Create each output exactly
    # once relative to an open directory on the Pi, even if names are replaced.
    output = output.absolute()
    parent_path = output.parent.resolve(strict=True)
    if not output.name or output.name == ".." or parent_path.is_relative_to(source):
        raise ValueError
    with ExitStack() as stack:

        def directory(name: str, parent: int | None = None) -> int:
            fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
            stack.callback(os.close, fd)
            return fd

        parent = directory(output.anchor)
        for part in output.parent.parts[1:]:
            parent = directory(part, parent)
        os.mkdir(output.name, mode=0o700, dir_fd=parent)
        root = directory(output.name, parent)
        for name, data in ((TEMPLATE, template), ("static/door-kiosk.js", addon)):
            folder, filename = name.split("/")
            os.mkdir(folder, dir_fd=root)
            target = directory(folder, root)
            fd = os.open(filename, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644, dir_fd=target)
            with os.fdopen(fd, "wb") as stream:
                stream.write(data)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--source", type=Path, required=True, help="Offline stand source root")
    parser.add_argument("--monitor-origin", required=True, help="Canonical HTTPS origin without trailing slash")
    parser.add_argument("--organization-id", required=True, help="Canonical lowercase organization UUID")
    parser.add_argument("--output", type=Path, help="New overlay directory outside the source (Linux)")
    args = parser.parse_args()
    try:
        check_origin(args.monitor_origin)
        organization = UUID(args.organization_id)
        if not organization.int or str(organization) != args.organization_id:
            raise ValueError
    except ValueError:
        parser.exit(1, "FAIL: invalid HTTPS origin or organization UUID\n")

    try:
        source = args.source.resolve(strict=True)
        template = b""
        for name, digest in HASHES.items():
            data = checked_bytes(source / name)
            if hashlib.sha256(data).hexdigest() != digest:
                parser.exit(1, f"FAIL: unexpected stand revision in {name}\n")
            if name == TEMPLATE:
                template = data
        addon = checked_bytes(Path(__file__).with_name("door-kiosk.js"))
        if template.count(ANCHOR) != 1 or not addon:
            raise ValueError
    except (OSError, RuntimeError, ValueError):
        parser.exit(1, "FAIL: cannot verify stand files or adjacent kiosk script\n")

    if args.output is not None:
        attributes = (
            f' data-monitor-origin="{args.monitor_origin}" data-organization-id="{organization}"'
        )
        tag = ANCHOR.replace(b"dashboard.js", b"door-kiosk.js").replace(
            b"></script>", attributes.encode("ascii") + b"></script>"
        )
        try:
            stage(source, args.output, template.replace(ANCHOR, ANCHOR + b"\n" + tag), addon)
        except (AttributeError, NotImplementedError, OSError, RuntimeError, ValueError):
            parser.exit(1, "FAIL: cannot stage a new overlay outside the stand. Do not use this output.\n")
    print("PASS")


if __name__ == "__main__":
    main()
