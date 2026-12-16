#!/usr/bin/env python3
"""#2511. Operate the #2505 browser policy on the verified 0047 release only."""
from __future__ import annotations

import argparse
import copy
import hashlib
import importlib.util
import json
import os
import pwd
import re
import stat
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

KEY = "AUTH_LOCAL_TRUSTED_DEVICE_SECONDS"
SECONDS = "2592000"
IMAGE = "nexolab/telemetry-service:recovery-897c5a62dd78-tooling-897c5a62dd78-arm64"
IMAGE_ID = "sha256:1baf41bcb7ec9b72b969b2f0864ad80fd4723e276f364e09fd0b6d73cd71cabc"
REV = "897c5a62dd78e05354ffc0204c964da7600cb59b"
LABEL = "org.opencontainers.image.revision"
BUILD = "6O5yzfBK1d8nQPglhD8AA"
FRONTEND = "15aa943d34c34a3543775df2d8b730dd3e4d0238"
SCHEMA = "20261215_0047"
WORKSPACE = "/home/nexolab/commander-workspaces/nexolab-trusted-browser-2511"
LOCAL_APPROVAL = Path("/run/nexolab-2513-first-enable.json")
ARCHIVES = Path("/var/backups/nexolab/dr")
WINDOW = "nexolab-backend-window.py"
ENTRY = "nexolab-trusted-browser-entry-check.py"
HASHES = {
    WINDOW: "a43812fc284b6ce5296d3520213660d6bbb10841734c482dc06805d5659ab9e4",
    "wp2c-stage3-backend.py": "b3176baff391b104dd71c876d9b2aef97bf871954aa3fbf4bb082f45fe5acac4",
    ENTRY: "bdad7043af91777f8ddf167a8a53d524012f8aee721ec6287474347cb9aa6226",
}


def require(ok, code):
    if not ok:
        raise ValueError(code)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def candidate(rollback, service):
    doc = copy.deepcopy(rollback)
    env = doc["services"][service]["environment"]
    seen = set()
    for i, line in enumerate(env):
        key, sep, value = line.partition("=")
        require(sep and re.fullmatch("[a-zA-Z_][a-zA-Z_0-9]*", key) and key not in seen, "BAD_ENV")
        seen.add(key)
        if key == KEY:
            require(value == "0", "POLICY_NOT_OFF")
            env[i] = f"{KEY}={SECONDS}"
    if KEY not in seen:
        env.append(f"{KEY}={SECONDS}")
    return doc


def verify_delta(before, after):
    expected = copy.deepcopy(before)
    require(expected["env"].get(KEY, digest("0")) == digest("0"), "POLICY_NOT_OFF")
    expected["env"][KEY] = digest(SECONDS)
    require(expected == after, "UNEXPECTED_RUNTIME_CHANGE")


def validate_policy(status, body, enabled):
    data = json.loads(body)
    require(status == 200 and isinstance(data, dict) and set(data) == {"enabled", "trust_days"}
            and data["enabled"] is enabled and type(data["trust_days"]) is int
            and data["trust_days"] == (30 if enabled else 0), "POLICY_MISMATCH")


def validate_copy(marker, receipt, now):
    """Bind the independent read-back to the very same verified, recent bundle."""
    require(marker.get("status") == "LOCAL_RESTORE_VERIFIED" and receipt.get("kind") == "nexolab-dr-custody-receipt"
            and type(receipt.get("schema_version")) is int and receipt["schema_version"] == 1
            and receipt.get("source_disk_independent") is True
            and receipt.get("destination_kind") in ("independent_host", "dedicated_media"), "BACKUP_REQUIRED")
    bundle = marker.get("bundle") or {}
    sha, size = bundle.get("sha256"), bundle.get("size")
    require(re.fullmatch(r"nexolab-dr-[0-9]{8}T[0-9]{6}Z-[a-f0-9]{6}\.nxs", bundle.get("file") or "")
            and bundle["file"] == receipt.get("bundle_name")
            and re.fullmatch("[a-f0-9]{64}", sha or "")
            and sha == receipt.get("bundle_sha256") == receipt.get("readback_sha256")
            and all(type(v) is int and v == size for v in (size, receipt.get("bundle_bytes"),
                                                          receipt.get("readback_bytes"))) and size > 0,
            "READBACK_MISMATCH")
    for field in ("source_manifest_sha256", "destination_identity_sha256", "key_fingerprint_sha256"):
        require(re.fullmatch("[a-f0-9]{64}", receipt.get(field) or ""), "MISSING_COPY_EVIDENCE")
    verified = datetime.fromisoformat(marker.get("verified_at") or "")
    copied = datetime.fromisoformat(receipt.get("copied_at") or "")
    skew = timedelta(minutes=5)
    for instant in (verified, copied):
        require(instant.tzinfo and -skew <= now - instant <= timedelta(hours=26), "STALE_BACKUP")
    require(copied >= verified - skew, "COPY_PRECEDES_VERIFICATION")


def checked_file(path, *, root=False):
    require(path.resolve(strict=True) == path, "UNSAFE_EVIDENCE")
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        info = os.fstat(stream.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_size <= 131072, "UNSAFE_EVIDENCE")
        if root:
            require(info.st_uid == 0 and not info.st_mode & 0o022, "UNPROTECTED_EVIDENCE")
        raw = stream.read(131073)
    require(len(raw) == info.st_size, "EVIDENCE_CHANGED")
    return json.loads(raw), hashlib.sha256(raw).hexdigest()


def check_local_marker(data, now):
    # A local read-back is never an independent recovery receipt.
    require(data.get("kind") == "nexolab-backup-lite-verified" and type(data.get("schema_version")) is int
            and data["schema_version"] == 1 and data.get("status") == "LOCAL_RESTORE_VERIFIED", "INVALID_MARKER")
    bundle = data["bundle"]
    require(re.fullmatch(r"nexolab-dr-20261213T[0-9]{6}Z-[a-f0-9]{6}\.nxs", bundle["file"])
            and re.fullmatch("[a-f0-9]{64}", bundle["sha256"])
            and type(bundle["size"]) is int and bundle["size"] > 0, "INVALID_BUNDLE")
    verified = datetime.fromisoformat(data["verified_at"])
    require(now.astimezone(timezone.utc).date().isoformat() == "2026-12-16"
            and timedelta(0) <= now - verified <= timedelta(hours=75), "LOCAL_WINDOW_EXPIRED")
    return bundle


def read_back(path, bundle):
    require(path.resolve(strict=True) == path, "UNSAFE_ARCHIVE")
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        info = os.fstat(stream.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_size == bundle["size"], "ARCHIVE_SIZE")
        checksum = hashlib.file_digest(stream, "sha256").hexdigest()
    require(checksum == bundle["sha256"], "ARCHIVE_CHANGED")
    return checksum


def authorize_local(argv):
    """Owner-only read-back. No helper imports, shell, Docker calls or key access."""
    cli = argparse.ArgumentParser(allow_abbrev=False)
    cli.add_argument("--marker-name", required=True)
    cli.add_argument("--marker-sha256", required=True)
    cli.add_argument("--report-sha256", required=True)
    cli.add_argument("--container-id", required=True)
    cli.add_argument("--accept-local-only-30-days", required=True, action="store_true")
    args = cli.parse_args(argv)
    require(os.geteuid() == 0 and os.uname().nodename.split(".")[0] == "nexolab-edge-01", "OWNER_HOST_REQUIRED")
    require(re.fullmatch(r"nexolab-dr-20261213T[0-9]{6}Z-[a-f0-9]{6}\.verified\.json", args.marker_name)
            and all(re.fullmatch("[a-f0-9]{64}", x) for x in (args.marker_sha256, args.report_sha256,
                                                               args.container_id)), "BAD_BINDING")
    marker, sha = checked_file(ARCHIVES / args.marker_name, root=True)
    require(sha == args.marker_sha256, "MARKER_CHANGED")
    bundle = check_local_marker(marker, datetime.now(timezone.utc))
    require(bundle["file"] == args.marker_name.removesuffix(".verified.json") + ".nxs", "BUNDLE_MISMATCH")
    actual = read_back(ARCHIVES / bundle["file"], bundle)
    approval = {"scope": "2513-local-only-30-days", "readback_sha256": actual, "marker_sha256": sha,
                "report_sha256": args.report_sha256, "container_id": args.container_id,
                "checked": datetime.now(timezone.utc).isoformat()}
    gid = pwd.getpwnam("nexolab").pw_gid
    fd = os.open(LOCAL_APPROVAL, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "w") as stream:
        json.dump(approval, stream)
        stream.flush()
        os.fchown(stream.fileno(), 0, gid)
        os.fchmod(stream.fileno(), 0o640)
    print("LOCAL_READBACK_CONFIRMED_2513")
    return 0


def validate_installation(marker, marker_sha, approval, report, report_sha, container_id, now):
    bundle = check_local_marker(marker, now)
    require(approval["scope"] == "2513-local-only-30-days" and approval["container_id"] == container_id
            and approval["readback_sha256"] == bundle["sha256"] and approval["report_sha256"] == report_sha
            and approval["marker_sha256"] == marker_sha == report["backup"]["sha256"]
            and report["backup"]["bundle"] == bundle["file"]
            and report["backup"]["verified_at"] == marker["verified_at"], "LOCAL_BINDING_CHANGED")
    plan = report["plan"]
    require(report["work_package"] == "2413-backend-window" and report["mode"] == "execute"
            and report["outcome"] == "GREEN" and report["revision_after"] == SCHEMA
            and plan["schema_revision"] == "20261116_0039" and plan["candidate_image_id"] == IMAGE_ID
            and plan["candidate_revision"] == REV and plan["candidate_image"] == IMAGE, "WRONG_INSTALLATION")
    finished = datetime.fromisoformat(report["finished_at_utc"])
    checked = datetime.fromisoformat(approval["checked"])
    require(finished <= checked <= now and now - checked <= timedelta(minutes=10)
            and now - finished <= timedelta(hours=1), "INSTALLATION_EXPIRED")


def load_tools(source):
    # Like the 0039 release, import only checked bytes from a fresh private directory.
    with tempfile.TemporaryDirectory() as tmp:
        for name, expected in HASHES.items():
            raw = (source / name).read_bytes()
            require(hashlib.sha256(raw).hexdigest() == expected, "TOOL_CHANGED")
            (Path(tmp) / name).write_bytes(raw)
        modules = []
        for name in (WINDOW, ENTRY):
            spec = importlib.util.spec_from_file_location(Path(name).stem, Path(tmp) / name)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            modules.append(mod)
        return tuple(modules)


def parse_args(argv):
    cli = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    cli.add_argument("mode", choices=("plan", "execute", "rollback"))
    cli.add_argument("--tools", type=Path, required=True)
    cli.add_argument("--entry", action="append", default=[], help="verified HTTPS origin, repeat per entry")
    cli.add_argument("--backup-verified", type=Path)
    evidence = cli.add_mutually_exclusive_group()
    evidence.add_argument("--custody", type=Path)
    evidence.add_argument("--same-installation-2513", action="store_true")
    cli.add_argument("--approve-30-days", action="store_true")
    cli.set_defaults(expect_node="nexolab-edge-01", reserve_gib=20, docker_root="/var/lib/docker",
                     workspace=WORKSPACE, wait_seconds=180, continuity_seconds=180)
    args = cli.parse_args(argv)
    if args.mode == "execute" and not (args.entry and args.backup_verified and args.approve_30_days
                                       and (args.custody or args.same_installation_2513)):
        cli.error("execute requires an entry, verified marker, evidence and approval")
    if args.mode != "execute" and (args.approve_30_days or args.backup_verified or args.custody
                                   or args.same_installation_2513):
        cli.error("approval and backup evidence are for execute only")
    return args


class Window:
    def __init__(self, args, window, entry):
        self.args, self.bw, self.entry = args, window, entry
        self.s3, self.spec = window.s3, window.SPEC

    def site(self):
        self.s3.identity_checks(self.args)
        require(pwd.getpwuid(os.geteuid()).pw_name == "nexolab" and not os.environ.get("DOCKER_HOST"),
                "WRONG_OPERATOR_OR_DOCKER")
        host = self.s3.run(["docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"])
        require(host.stdout.strip() in (b"unix:///var/run/docker.sock", b"unix:///run/docker.sock"), "DOCKER_NOT_LOCAL")

    def pinned(self):
        require(not self.bw.one_shots() and self.bw.revision() == SCHEMA, "WRONG_SCHEMA_OR_BUSY")
        image = self.s3.image_inspect(IMAGE)
        require(image["Id"] == IMAGE_ID and image["Config"]["Labels"][LABEL] == REV, "IMAGE_DRIFT")
        return image

    def inspect(self, *, require_healthy=True):
        live = self.s3.inspect(self.spec.container)
        cfg = live["Config"]
        labels = self.s3.compose_labels(live)
        require(live["Name"] == "/" + self.spec.container and live["Image"] == IMAGE_ID
                and cfg["Image"] == IMAGE and cfg["Labels"].get(LABEL) == REV
                and labels.get("com.docker.compose.project") == self.spec.project
                and labels.get("com.docker.compose.service") == self.spec.service
                and (not require_healthy or self.s3.health(live) == "healthy"), "WRONG_LIVE_SERVICE")
        env = self.s3.env_map(cfg["Env"])
        require(env.get("AUTH_MODE") == "jwt" and env.get("AUTH_LOCAL_ENABLED", "").lower() == "true"
                and env.get("RETENTION_TELEMETRY_DELETE_ENABLED", "false").lower() == "false", "UNSAFE_BASE")
        return live

    def peers(self):
        ps = self.s3.run(["docker", "ps", "--format", "{{.Names}}"])
        names = sorted(n for n in ps.stdout.decode().split() if n.startswith("nexolab-") and n != self.spec.container)
        require(set(self.s3.DEFAULT_UNTOUCHED).issubset(names), "MISSING_PEER")
        return self.s3.snapshots(names)

    def policy(self, live, enabled):
        status, body = self.s3.http_get(self.s3.local_url(live) + "/api/v1/auth/device/policy")
        validate_policy(status, body, enabled)

    def frontend(self):
        for port in (80, 3105):
            status, body = self.s3.http_get(f"http://127.0.0.1:{port}/api/runtime-identity")
            data = json.loads(body)
            require(status == 200 and data.get("build_id") == BUILD
                    and data.get("source_commit") == FRONTEND, "FRONTEND_NOT_READY")

    def entries(self):
        results = [self.entry.probe(origin, connect=None, verify_certificate=True, timeout=10)
                   for origin in self.args.entry]
        require(results and all(v in ("FIT", "GATE_FIRST") for v in results), "ENTRY_FAILED")
        require("FIT" in results, "NEED_VERIFIED_HTTPS_ENTRY")
        if "GATE_FIRST" in results:
            print("SEPARATE_GOOGLE_ACCEPTANCE_REQUIRED", flush=True)
        return tuple(results)

    def eligible(self):
        # First activation only. Do not silently reactivate old device grants.
        require(self.bw.psql("SELECT EXISTS (SELECT 1 FROM public.security_trusted_devices);") == "f",
                "EXISTING_DEVICE_RECORDS")
        self.frontend()

    def backup(self):
        marker, receipt = self.args.backup_verified, self.args.custody
        if self.args.same_installation_2513:
            approval, _ = checked_file(LOCAL_APPROVAL, root=True)
            data, sha = checked_file(marker, root=True)
            base = Path(self.bw.DEFAULT_WORKSPACE)
            run = (base / "LATEST").read_text().strip()
            require(re.fullmatch(r"[0-9]{8}T[0-9]{12}Z", run), "INVALID_RUN")
            report_path, = (base / "runs" / run).glob("execute-report-*.json")
            report, report_sha = checked_file(report_path)
            require(report["run"] == run, "WRONG_EXECUTION")
            validate_installation(data, sha, approval, report, report_sha, self.inspect()["Id"],
                                  datetime.now(timezone.utc))
            return
        require(all(p.is_file() and not p.is_symlink() and p.stat().st_size <= 131072
                    for p in (marker, receipt)), "UNSAFE_EVIDENCE")
        data = self.s3.read_json(marker, "MARKER_REQUIRED")
        require(data.get("kind") == "nexolab-backup-lite-verified" and data.get("schema_version") == 1,
                "INVALID_MARKER")
        validate_copy(data, self.s3.read_json(receipt, "RECEIPT_REQUIRED"), datetime.now(timezone.utc))

    def prepare(self, directory):
        image = self.pinned()
        live = self.inspect()
        for key in ("Cmd", "Entrypoint"):
            require((live["Config"].get(key) or []) == (image["Config"].get(key) or []), "STARTUP_OVERRIDE")
        self.s3.readiness()
        self.policy(live, False)
        self.eligible()
        rollback = self.s3.service_model(live, image, self.bw.NO_COMPAT_IP)
        proof = self.bw.prove({
            "container": live, "old_image": image, "candidate_image": image,
            "rollback": rollback, "candidate": candidate(rollback, self.spec.service),
            "changes": {"image": {"from": IMAGE, "to": IMAGE}, "healthcheck_left_to_new_image": False},
        }, directory)
        verify_delta(proof["baseline_effective"], proof["candidate_effective"])
        return {**proof, "container_id": live["Id"]}

    def checked(self, directory, proof, kind):
        name = kind + ".compose.yaml"
        path = directory / name
        require(path.is_file() and not path.is_symlink() and path.stat().st_uid == os.geteuid()
                and not path.stat().st_mode & 0o077
                and self.s3.sha256_file(path) == proof["compose_sha256"][name], "COMPOSE_CHANGED")
        return path

    def switch(self, directory, proof, peers, *, enable):
        expected = proof["candidate_effective" if enable else "baseline_effective"]
        self.pinned()
        floor = self.s3.last_persisted()
        if enable:
            require(floor is not None, "NO_INITIAL_PERSISTENCE")
            floor = self.s3.parse_ts(self.s3.continuity(self.args, floor))
            require(floor is not None, "NO_FRESH_DATA")
            self.eligible()
            live = self.inspect()
            require(live["Id"] == proof["container_id"] and self.s3.effective(live) == proof["baseline_effective"]
                    and self.peers() == peers, "BASE_DRIFT")
            self.checked(directory, proof, "rollback")
        path = self.checked(directory, proof, "candidate" if enable else "rollback")
        if enable:
            self.backup()
            if self.args.same_installation_2513:
                self.s3.write_json(Path(self.args.workspace) / "used-2513.json",
                                   {"mode": "same-host-only", "used": self.s3.utc_now()}, exclusive=True)
                print("LOCAL_ONLY_2513_NO_INDEPENDENT_COPY", flush=True)
            self.started = True
        self.s3.run(self.s3.compose_up_argv(path, self.spec), timeout=300)
        self.s3.verify_service(self.spec, expected, self.args, {}, candidate=False)
        self.policy(self.inspect(), enable)
        first = self.s3.parse_ts(self.s3.continuity(self.args, floor))
        require(first is not None, "NO_PROGRESS")
        self.s3.continuity(self.args, first)
        self.pinned()
        require(self.peers() == peers, "PEER_CHANGED")
        self.s3.verify_service(self.spec, expected, self.args, {}, candidate=False)
        if enable:
            self.frontend()
            require(self.entries() == self.entry_results, "ENTRY_CHANGED")

    def recover(self, directory, proof, peers, *, automatic):
        try:
            self.switch(directory, proof, peers, enable=False)
        except (Exception, KeyboardInterrupt):
            print("HARD_BLOCKER_ROLLBACK_UNVERIFIED", flush=True)
            return 4
        print("TRUST_OFF_VERIFIED", flush=True)
        return 3 if automatic else 0

    def execute(self, workspace):
        if self.args.same_installation_2513:
            require(not (workspace / "used-2513.json").exists(), "ALREADY_CONSUMED")
        self.backup()
        self.entry_results = self.entries()
        peers = self.peers()
        directory = Path(tempfile.mkdtemp(prefix="trust-", dir=workspace))
        proof = self.prepare(directory)
        self.s3.write_json(directory / "proof.json", proof, exclusive=True)
        self.s3.write_json(workspace / "latest.json", {
            "name": directory.name, "digest": self.s3.sha256_file(directory / "proof.json"),
        })
        self.started = False
        try:
            self.switch(directory, proof, peers, enable=True)
        except (Exception, KeyboardInterrupt):
            if not self.started:
                raise
            print("TRUST_SWITCH_FAILED", flush=True)
            return self.recover(directory, proof, peers, automatic=True)
        print("POLICY_ENABLED_30D", flush=True)
        return 0

    def rollback(self, workspace):
        latest = self.s3.read_json(workspace / "latest.json", "NO_EXECUTE")
        require(re.fullmatch("trust-[a-z0-9_]{8}", latest["name"]), "INVALID_RUN")
        directory = workspace / latest["name"]
        path = directory / "proof.json"
        require(not directory.is_symlink() and path.is_file() and not path.is_symlink()
                and self.s3.sha256_file(path) == latest["digest"], "PROOF_CHANGED")
        proof = self.s3.read_json(path, "NO_PROOF")
        verify_delta(proof["baseline_effective"], proof["candidate_effective"])
        require(self.s3.effective(self.inspect(require_healthy=False)) == proof["candidate_effective"], "CANDIDATE_DRIFT")
        return self.recover(directory, proof, self.peers(), automatic=False)

    def run(self):
        self.site()
        if self.args.mode != "rollback":
            self.s3.disk_check(self.args)
        lock = self.s3.hold_lock(Path(self.s3.DEFAULT_LOCK))
        try:
            if self.args.mode == "plan":
                with tempfile.TemporaryDirectory() as tmp:
                    self.prepare(Path(tmp))
                    self.peers()
                    if self.args.entry:
                        self.entries()
                print("TRUST_PLAN_ONLY")
                return 0
            workspace = self.s3.workspace(self.args)
            require(workspace.resolve() == workspace, "UNSAFE_WORKSPACE")
            if self.args.mode == "rollback":
                return self.rollback(workspace)
            require(self.args.mode == "execute" and self.args.approve_30_days, "EXPLICIT_ACTIVATION_REQUIRED")
            return self.execute(workspace)
        finally:
            os.close(lock)


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    os.umask(0o077)
    try:
        if argv[:1] == ["authorize-2513"]:
            return authorize_local(argv[1:])
        args = parse_args(argv)
        return Window(args, *load_tools(args.tools)).run()
    except (Exception, KeyboardInterrupt) as error:
        # Do not echo Compose diagnostics, response bodies, endpoints or operator settings.
        code = str(error) if re.fullmatch("[A-Z][A-Z_0-9]{2,65}", str(error)) else type(error).__name__
        print("STOP", code, flush=True)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
