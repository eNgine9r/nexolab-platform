"""NEXOLAB developer workbench. No service, source upload or implicit network setup."""
from __future__ import annotations

import argparse
import hashlib
import html
import io
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PIN = "3383334ae2d443457af080e4f611e94c26cf12a6"
DIGEST = "9bd02384334090925b39bd08475b08853969c123bd8d120e85eefcc11c903277"
URL = f"https://raw.githubusercontent.com/tt-a1i/archify/{PIN}/archify.zip"
CACHE = Path.home() / ".cache" / "nexolab-archify" / f"{DIGEST}.zip"
MAPS = {
    "platform": "architecture",
    "operations": "architecture",
    "access": "architecture",
    "telemetry": "architecture",
    "laboratory": "architecture",
    "doors": "sequence",
    "continuity": "architecture",
}
SCOPES = {
    "sessions": (("ts", "src/components/sessions"), ("py", "services/telemetry-service/app")),
    "core": (("ts", "src"), ("py", "services")),
    "frontend": (("ts", "src"),),
    "telemetry": (("py", "services/telemetry-service/app"),),
    "edge": (("py", "services/device-agent"),),
}
# Signals for a human review. Presence is not evidence of operability.
CONTRACT = {
    "src/app/doors/page.tsx": "<DoorOpeningWorkspace",
    "src/components/dashboard/sidebar.tsx": 'href: "/doors"',
    "src/components/doors/door-opening-workspace.tsx": "<DoorProgramFields",
    "src/app/doors/link/route.ts": "nexolab-dooropen.sock",
    "src/components/sessions/door-program-panel.tsx": "getDoorProgramForKiosk(",
    "src/components/sessions/use-door-kiosk.ts": "nexolab.door.plan",
    "src/lib/sessions/api-client.ts": "/door-program",
    "services/telemetry-service/app/sessions/api.py": "/{session_id}/door-program",
    "tools/iso23953/door-kiosk.js": "nexolab.door.received",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def local_env():
    keys = {"PATH", "HOME", "USERPROFILE", "TEMP", "TMP", "TMPDIR", "SYSTEMROOT", "COMSPEC",
            "PATHEXT", "LOCALAPPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "ARCHIFY_CHROME"}
    return {**{k: v for k, v in os.environ.items() if k.upper() in keys},
            "ARCHIFY_UPDATE_CHECK_DISABLED": "1", "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": os.devnull, "GIT_NO_REPLACE_OBJECTS": "1",
            "GIT_ALLOW_PROTOCOL": "", "GIT_TERMINAL_PROMPT": "0", "GIT_NO_LAZY_FETCH": "1",
            "GIT_OPTIONAL_LOCKS": "0", "LC_ALL": "C.UTF-8"}


def run(args, root, timeout=60):
    result = subprocess.run(args, cwd=root, env=local_env(), capture_output=True,
                            stdin=subprocess.DEVNULL, timeout=timeout)
    # Never echo captured source, configuration or output into the CI log.
    if result.returncode:
        raise ValueError(f"{args[0]} {args[2]} failed ({result.returncode}). Check tools, refs and scope.")
    return result.stdout


def git(root, *args):
    return run(["git", "--no-replace-objects", *args], root)


def verify_commit(root, sha):
    require(re.fullmatch(r"[0-9a-f]{40}", sha), "Use a full lowercase commit SHA")
    require(git(root, "cat-file", "-t", sha).strip() == b"commit", "Expected a local Git commit")


def inventory(root, sha):
    verify_commit(root, sha)
    rows = git(root, "ls-tree", "-rz", "--full-tree", sha, "--", "src", "services", "tools")
    result = {}
    for row in rows.split(b"\0"):
        if row:
            meta, name = row.split(b"\t", 1)
            if meta.split()[0] in (b"100644", b"100755"):
                result[name.decode("utf-8")] = meta.split()[2].decode("ascii")
    return result


def compare(root, base, head):
    old, new = inventory(root, base), inventory(root, head)

    def routes(tree):
        return {p for p in tree if re.fullmatch(r"src/app/(?:.*/)?(?:page|route)\.[jt]sx?", p)}

    before, after = routes(old), routes(new)
    require(before and after, "No Next.js routes in the selected revision")
    missing = []
    for name, marker in CONTRACT.items():
        if name not in new or marker.encode() not in git(root, "cat-file", "blob", new[name]):
            missing.append(name)
    return {"base": base, "head": head, "routes": len(after), "added": sorted(after - before),
            "removed": sorted(before - after), "door_signals_missing": missing,
            "review_required": bool(missing or before - after)}


def external(path, root):
    path = path.expanduser().resolve()
    require(not path.is_relative_to(root.resolve()), "Use a path outside the project")
    return path


def checked(data):
    require(hashlib.sha256(data).hexdigest() == DIGEST, "Archify ZIP checksum mismatch")
    return data


def setup(archive):
    if archive.exists():
        checked(archive.read_bytes())
        return
    with urllib.request.urlopen(URL, timeout=60) as response:
        data = checked(response.read(8 * 1024 * 1024))
    archive.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with archive.open("xb") as output:
        output.write(data)


def invoke(cli, *args):
    return run(["node", cli, *args], cli.parent, timeout=600)


def maps(cli, root, out, browser):
    for name, kind in MAPS.items():
        spec = HERE / f"{name}.json"
        meta = json.loads(spec.read_bytes())["meta"]
        verify_commit(root, meta["repository"]["revision"])
        target = out / (name + ".html")
        command = "finalize" if browser else "deliver"
        invoke(cli, command, kind, spec, target, "--repo-root", root,
               "--no-update-notice", "--quality", "showcase", "--json")
        invoke(cli, "check", target, "--require-provenance", "--json")
        receipt = json.loads(target.with_suffix(".delivery.json").read_bytes())
        for key, file in (("specification", spec), ("artifact", target)):
            require(receipt[key]["sha256"] == hashlib.sha256(file.read_bytes()).hexdigest(),
                    "Archify provenance mismatch")
        print(f"{name}: {command} + provenance OK, source {meta['repository']['revision']}")


def analysis(cli, root, dest, language, scope, base, head):
    receipt = json.loads(invoke(cli, "code-analysis", "prepare", root, "--base", base, "--head", head,
                                "--scope", scope, "--language", language, "--locale", "en", "--out", dest))
    require((receipt["schemaVersion"], receipt["command"], receipt["status"]) == (1, "prepare", "ok"),
            "Invalid analysis receipt")
    folder = dest / "analysis"
    report = folder / "repo.analysis.html"
    require(report.is_file() and report.stat().st_size and Path(receipt["html"]).resolve() == report,
            "Missing offline HTML")
    for location, rev in [(folder, head), (folder / "base", base)]:
        result = json.loads((location / "findings.json").read_bytes())
        info = result["repository"]
        require((info["sourceKind"], info["root"], info["revision"], info["baseRevision"], info["language"])
                == ("git-tree", scope, rev, base, language), "Report not bound to selected source")
        coverage = result["analysis"]["coverage"]
        require(coverage["files"] > 0 and not coverage["parseErrors"], f"Incomplete parse for {scope}")
    summary = receipt["summary"]
    review = json.loads((folder / "review.json").read_bytes())["comparison"]
    return {"language": language, "scope": scope, "files": summary["coverage"]["files"]["analyzed"],
            "counts": summary["counts"], "comparable": review["comparable"],
            "new": len(review["new"]) if review["comparable"] else None}


def write_review(out, result):
    result["review_required"] |= any(not row["comparable"] for row in result["analysis"])
    result["archify"] = PIN
    links = []
    for row in result["analysis"]:
        counts = row["counts"]
        new = row["new"] if row["comparable"] else "зіставлення неможливе"
        links.append(f'<li><a href="{row["language"]}/analysis/repo.analysis.html">{row["scope"]}</a>'
                     f' · файлів {row["files"]} · попереджень {counts["warning"]} · '
                     f'помилок {counts["error"]} · нових знахідок {new}</li>')
    items = "".join(f"<li>{html.escape(x)}</li>" for x in sorted(set(
        result["removed"] + result["door_signals_missing"])))
    status = ("Потрібна перевірка змін" if result["review_required"]
              else "Втрат за перевіреними ознаками не виявлено")
    page = f"""<!doctype html><html lang="uk"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>NEXOLAB · Огляд змін</title>
<style>body{{background:#101a28;color:#eef5ff;font:17px/1.6 system-ui;margin:6vh auto;
max-width:52rem;padding:1rem;overflow-wrap:anywhere}}a,small{{color:#6ce7d2}}
code{{color:#afc4df}}h1{{line-height:1.2}}li{{margin:.6rem 0}}</style>
<small>NEXOLAB · ARCHIFY 3.3.5</small><h1>{status}</h1>
<p>Базова версія <code>{result["base"]}</code><br>Кандидат <code>{result["head"]}</code></p>
<h2>Сторінки та API</h2><p>Маршрутів {result["routes"]} · додано {len(result["added"])}
· вилучено {len(result["removed"])} · відсутніх ознак модуля дверей {len(result["door_signals_missing"])}</p>
<ul>{items}</ul><h2>Статичний аналіз</h2><ul>{''.join(links)}</ul>
<p>Лише для внутрішнього перегляду. Звіти містять код. Зовнішні зв’язки, права,
обладнання й роботу системи перевіряють окремо. Огляд не дозволяє встановлення.</p></html>"""
    (out / "index.html").write_text(page, encoding="utf-8")
    (out / "summary.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return int(result["review_required"])


def full_scan(paths):
    """Only known documentation and state changes qualify for the light lane."""
    def light(path):
        return (path in {"README.md", "AGENTS.md", "CLAUDE.md", ".github/pull_request_template.md"}
                or path.startswith("docs/") and path.endswith(".md")
                or path in {".project/" + name for name in (
                    "CURRENT_STATE.md", "LAST_CHECKPOINT.json", "ACTIVE_SPRINT.json", "BLOCKERS.md")})
    return any(not light(path) for path in paths)


def source_status(root, head, name):
    # Read the candidate's specification, never an uncommitted local edit.
    spec = json.loads(git(root, "show", f"{head}:.github/archify/{name}.json"))
    pinned = spec["meta"]["repository"]["revision"]
    verify_commit(root, pinned)
    parts = spec.get("components") or spec["participants"]
    require(parts and all(p["sources"] for p in parts), "Missing diagram evidence")
    paths = {s["path"] for p in parts for s in p["sources"]}
    require(all(p.startswith(("src/", "services/", "tools/", "docs/")) and ".." not in p
                for p in paths), "Invalid diagram path")
    def objects(rev):
        data = git(root, "ls-tree", "-rz", rev, "--", "src", "services", "tools", "docs")
        return {path.decode(): meta for row in data.split(b"\0") if row
                for meta, path in [row.split(b"\t", 1)] if meta.split()[0] in (b"100644", b"100755")}
    before, after = objects(pinned), objects(head)
    require(paths <= before.keys(), "Diagram cites a missing source in its pinned revision")
    return len(paths), sum(before[p] != after.get(p) for p in paths), len(paths - after.keys())


def plan(root, result, release=False):
    base, head = result["base"], result["head"]
    names = git(root, "diff", "--no-ext-diff", "--no-renames", "--name-only", "-z", base, head, "--")
    paths = [os.fsdecode(p) for p in names.split(b"\0") if p]
    full = release or full_scan(paths)
    print(f"Base {base}\nHead {head}\nChanged files {len(paths)}")
    print(f"Routes {result['routes']}, added {len(result['added'])}, removed {len(result['removed'])}, "
          f"missing door signals {len(result['door_signals_missing'])}")
    required = result["review_required"]
    for name in MAPS:
        count, drift, missing = source_status(root, head, name)
        print(f"{name} sources {count}, changed since map {drift}, missing {missing}")
        if drift:
            print(f"Review {name} citations against the candidate")
        required |= bool(missing)
    print("Analysis required" if full else "Documentation only")
    return int(required)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["setup", "maps", "review", "routes", "plan"])
    parser.add_argument("--archive", type=Path, default=CACHE)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--base")
    parser.add_argument("--head")
    parser.add_argument("--profile", choices=SCOPES, default="sessions")
    parser.add_argument("--browser", action="store_true", help="Require Chrome for maps")
    parser.add_argument("--release", action="store_true", help="Require full release analysis in plan")
    opt = parser.parse_args()
    require(not opt.release or opt.command == "plan", "--release requires plan")
    root = ROOT
    require(socket.gethostname().lower().split(".")[0] != "nexolab-edge-01", "Developer machines only")
    require(not opt.browser or opt.command == "maps", "--browser requires maps")
    if opt.command in ("routes", "review", "plan"):
        require(opt.base and opt.head, "Specify --base and --head")
        result = compare(root, opt.base, opt.head)
        if opt.command == "plan":
            return plan(root, result, opt.release)
        print(f"Routes {result['routes']}, removed {len(result['removed'])}, "
              f"missing door signals {len(result['door_signals_missing'])}")
        if opt.command == "routes":
            print(json.dumps(result, ensure_ascii=True))
            return int(result["review_required"])
    archive = external(opt.archive, root)
    if opt.command == "setup":
        setup(archive)
        print(f"Verified {archive}")
        return 0
    require(opt.out, "Choose a new private directory with --out")
    out = external(opt.out, root)
    require(not out.exists(), "Output already exists")
    with tempfile.TemporaryDirectory(prefix="nexolab-archify-", dir=out.parent) as tmp:
        with zipfile.ZipFile(io.BytesIO(checked(archive.read_bytes()))) as package:
            package.extractall(tmp)
        cli = Path(tmp).resolve() / "archify/bin/archify.mjs"
        invoke(cli, "doctor")
        out.mkdir(mode=0o700)
        if opt.command == "maps":
            maps(cli, root, out, opt.browser)
            return 0
        result["analysis"] = []
        for language, scope in SCOPES[opt.profile]:
            row = analysis(cli, root, out / language, language, scope, opt.base, opt.head)
            result["analysis"].append(row)
            print(f"{scope}: files {row['files']}, errors {row['counts']['error']}, "
                  f"warnings {row['counts']['warning']}, new {row['new']}")
        status = write_review(out, result)
        print(out / "index.html")
        return status


if __name__ == "__main__":
    os.umask(0o077)
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired, zipfile.BadZipFile) as error:
        print(f"Archify failed: {error if type(error) is ValueError else type(error).__name__}", file=sys.stderr)
        sys.exit(2)
