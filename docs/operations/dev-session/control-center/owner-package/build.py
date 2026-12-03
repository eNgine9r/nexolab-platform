#!/usr/bin/env python3
"""Build the DCC owner package (#2082) from an exact commit: embeds the three DCC units and serve_tool.py.

  build.py <40-hex commit on main> <output file>      prints the package SHA-256
"""
import base64
import hashlib
import subprocess
import sys
from pathlib import Path

HERE = "docs/operations/dev-session/control-center"
EMBED = {
    "nexolab-dev-dcc.service": f"{HERE}/systemd/nexolab-dev-dcc.service",
    "nexolab-dev-notify-drain.service": f"{HERE}/systemd/nexolab-dev-notify-drain.service",
    "nexolab-dev-notify-drain.timer": f"{HERE}/systemd/nexolab-dev-notify-drain.timer",
    "serve_tool.py": f"{HERE}/owner-package/serve_tool.py",
}
TEMPLATE = f"{HERE}/owner-package/owner-package-dcc-miniapp.template.sh"


def render(template, files, source):
    lines = [f"{name}|{hashlib.sha256(data).hexdigest()}|{base64.b64encode(data).decode()}" for name, data in files.items()]
    return template.replace("@@SOURCE_SHA@@", source).replace("@@EMBEDDED@@", "\n".join(lines))


def main():
    sha, out = sys.argv[1], Path(sys.argv[2])
    if len(sha) != 40 or any(c not in "0123456789abcdef" for c in sha):
        raise SystemExit("commit must be 40 lowercase hex characters")
    show = lambda path: subprocess.run(["git", "show", f"{sha}:{path}"], check=True, capture_output=True).stdout
    text = render(show(TEMPLATE).decode(), {name: show(path) for name, path in EMBED.items()}, sha)
    out.write_text(text)
    print(hashlib.sha256(text.encode()).hexdigest())


if __name__ == "__main__":
    main()
