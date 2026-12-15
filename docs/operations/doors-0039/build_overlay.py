"""#2481: build only the door programme API for Telemetry Service schema 0039.

Inputs are source directories, never imported. No database, deployment or
network operations. Both sides must match the reviewed release exactly.
"""

from __future__ import annotations

import argparse
import hashlib
from pathlib import Path
from textwrap import indent


BASE = {  # 75ceb4654afbc0e7ae8b59ee5cbbb76917eb1045
    "api.py": "065a950c7f79531fb7a84039984dc765b848dad4afd6a86af78962a23471c810",
    "repository.py": "8b07586252c9af0dc53515e1d421c39b5e544ffb7f32f36a53e90a65fb85139b",
    "schemas.py": "0903467ef68ac54a3a68128d69fdbc0a632bb78fc3c4716cd905ea296ada952f",
}
DOORS = {  # d2f8a457b8da5e98efbc0a3586a0a8bec3645f1c
    "api.py": "cd920ee57a32f0e748b58be0e5c2358a00b24e6a713bc3ba66f2f32ab03d934f",
    "repository.py": "83803b697a19dc99cf2687e9b8abc5fb18fe2b0424a02b0c56ababc5cd7e289c",
    "schemas.py": "3d2b82487913dfc96d1f11d069a6655ade5a66d711e17a63d454a51c42819a59",
}


def read_source(service: Path, pins: dict[str, str]) -> dict[str, str]:
    sources = {}
    for name, expected in pins.items():
        path = service / "app" / "sessions" / name
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError(f"unexpected source SHA-256 for {path}")
        sources[name] = data.decode("utf-8")
    return sources


def api(base: str, doors: str) -> str:
    # Use the new handoff and PATCH handlers as reviewed, including both
    # handoff permissions and the trusted PATCH actor. Creation and transitions
    # keep their 0039 contracts, which predate the event_time module.
    definitions = "IdempotencyKey = "
    get_plan = '    @router.get(\n        "/{session_id}/door-program"'
    patch = '    @router.patch("/{session_id}"'
    events = '    @router.get("/{session_id}/events"'
    imports = doors[:doors.index(definitions)].replace(
        "from app.sessions.event_time import with_server_time\n", ""
    )
    return (
        imports
        + base[base.index(definitions):base.index(patch)]
        + doors[doors.index(get_plan):doors.index(events)]
        + base[base.index(events):]
    )


def repository(base: str, doors: str) -> str:
    # The programme merge and generic metadata protection share the row lock.
    # Only a versioned programme operation changes audit and no-op semantics.
    # Ordinary patches retain the deployed assignment and revision behaviour.
    patch = "    def patch("
    transition = "    def transition("
    audited = "                # #1937:"
    ordinary = "                for field, value in changes.items():"
    done = "\n\n            db_session.expunge(record)"
    start = base.index(patch)
    after = base.index(transition, start)
    original = base[start:after]
    modern = doors[doors.index(patch):doors.index(transition)]
    head = base[:start].replace(
        "from app.sessions.schemas import (\n",
        "from app.sessions.schemas import (\n    DOOR_PROGRAM_KEY,\n",
    )
    return (
        head
        + modern[:modern.index(audited)]
        + '                if "door_program" in payload.model_fields_set:\n'
        + indent(modern[modern.index(audited):modern.index(done)], "    ")
        + "\n                else:\n"
        + indent(original[original.index(ordinary):original.index(done)], "    ")
        + original[original.index(done):]
        + base[after:]
    )


def build(base_service: Path, door_service: Path, output: Path) -> None:
    base = read_source(base_service, BASE)
    doors = read_source(door_service, DOORS)
    # Keep creation and PATCH validators (including rejection of unknown
    # fields, null metadata and reserved keys), but no new transition fields.
    transition = "class SessionTransitionRequest("
    sources = {
        "api.py": api(base["api.py"], doors["api.py"]),
        "repository.py": repository(base["repository.py"], doors["repository.py"]),
        "schemas.py": (
            doors["schemas.py"][:doors["schemas.py"].index(transition)]
            + base["schemas.py"][base["schemas.py"].index(transition):]
        ),
    }
    for name, source in sources.items():
        compile(source, name, "exec", dont_inherit=True)

    if output.is_symlink() or (output.exists() and (not output.is_dir() or any(output.iterdir()))):
        raise ValueError("output must be a new or empty directory")
    output.mkdir(parents=True, exist_ok=True)
    for name, source in sources.items():
        with (output / name).open("xb") as stream:
            stream.write(source.encode("utf-8"))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-service", type=Path, required=True)
    parser.add_argument("--door-service", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        build(args.base_service, args.door_service, args.output)
    except (OSError, ValueError, SyntaxError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
