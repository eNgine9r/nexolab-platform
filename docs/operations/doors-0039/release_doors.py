#!/usr/bin/env python3
"""#2481. Only the reviewed ISO 23953 session overlay on the pinned 0039 runtime.

Run with python3 -I -B as nexolab. Never runs migrations, a seed, a backup job, or a
general release command. Reuses the pinned read-only schema check, Compose proof,
lock and readiness probes. Both switch directions recreate only telemetry-service.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import importlib.util
import json
import os
import pwd
import re
import sys
import tempfile
import urllib.request
from pathlib import Path

BASE_ID = "sha256:0f7c60213a9ca946d8746d4174bd4ffe540f2b756f5f034b00e697602ec3bfc2"
BASE_REV = "75ceb4654afbc0e7ae8b59ee5cbbb76917eb1045"
BASE_TAG = "nexolab/telemetry-service:recovery-75ceb4654afb-tooling-75ceb4654afb-protected-arm64"
SCHEMA = "20261116_0039"
REVISION = "org.opencontainers.image.revision"
WORKSPACE = "/home/nexolab/commander-workspaces/nexolab-doors-0039"
TOOLS = {
    "nexolab-backend-window.py": "a43812fc284b6ce5296d3520213660d6bbb10841734c482dc06805d5659ab9e4",
    "wp2c-stage3-backend.py": "b3176baff391b104dd71c876d9b2aef97bf871954aa3fbf4bb082f45fe5acac4",
}


def require(ok, code):
    if not ok:
        raise ValueError(code)


def module(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    instance = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(instance)
    return instance


def load_tools(directory):
    # Import only verified bytes, never a sibling module or cached bytecode from a tools directory.
    with tempfile.TemporaryDirectory() as private:
        for filename, digest in TOOLS.items():
            raw = (directory / filename).read_bytes()
            require(hashlib.sha256(raw).hexdigest() == digest, "TOOL_CHECKSUM")
            (Path(private) / filename).write_bytes(raw)
        return module(Path(private) / "nexolab-backend-window.py")


def failure(error):
    # Compose diagnostics can contain runtime settings. Emit only a machine-readable reason.
    code = str(error).split(" ", 1)[0]
    return code if re.fullmatch(r"[A-Z][A-Z0-9_]{1,64}", code) else type(error).__name__


class Release:
    def __init__(self, args, window, verify_overlay):
        self.args, self.window, self.verify_overlay = args, window, verify_overlay
        self.s3, self.spec = window.s3, window.SPEC
        rev = args.candidate_revision
        require(re.fullmatch("[0-9a-f]{40}", rev) and rev != BASE_REV, "BAD_REVISION")
        require(args.candidate_image == f"nexolab/telemetry-service:doors-0039-{rev[:12]}-arm64", "BAD_TAG")
        require(re.fullmatch("sha256:[0-9a-f]{64}", args.candidate_image_id)
                and args.candidate_image_id != BASE_ID, "BAD_IMAGE_ID")
        self.release = {"candidate": args.candidate_image, "id": args.candidate_image_id,
                        "revision": rev, "base": BASE_ID, "schema": SCHEMA}

    def check_site(self):
        self.s3.identity_checks(self.args)
        require(pwd.getpwuid(os.geteuid()).pw_name == "nexolab", "WRONG_OPERATOR")
        require(not os.environ.get("DOCKER_HOST"), "DOCKER_OVERRIDE")
        endpoint = self.s3.run(["docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"])
        require(endpoint.stdout.strip() in (b"unix:///var/run/docker.sock", b"unix:///run/docker.sock"),
                "DOCKER_NOT_LOCAL")

    def check_schema(self):
        require(not self.window.one_shots(), "OTHER_WINDOW_RUNNING")
        require(self.window.revision() == SCHEMA, "SCHEMA_CHANGED")

    def check_sessions(self):
        # A historical record can retain a running flag and old bindings with
        # no attributable samples. Never change it. Block on any sign of an
        # active test, even if the old attribution code missed its samples.
        counts = self.window.psql("""
            SELECT count(*) FILTER (WHERE state IN ('running', 'paused') AND (
                started_at IS NULL OR started_at >= now() - interval '30 days'
                OR updated_at IS NULL OR updated_at >= now() - interval '30 days'
                OR EXISTS (SELECT FROM session_events e WHERE e.session_id = s.id
                           AND e.inserted_at >= now() - interval '30 days')
                OR EXISTS (SELECT FROM telemetry_session_contexts c WHERE c.session_id = s.id)
                OR EXISTS (
                    SELECT FROM session_channel_bindings b JOIN telemetry_samples t
                      ON (t.node_id, t.equipment_id, t.channel_id, t.metric)
                       = (b.node_id, b.equipment_id, b.channel_id, b.metric)
                    WHERE b.session_id = s.id AND b.released_at IS NULL
                      AND t.captured_at >= now() - interval '24 hours')
            )), count(*) FILTER (WHERE metadata_payload::jsonb ? 'iso23953_door_program')
            FROM public.test_sessions s;
        """)
        require(counts == "0|0", "RUNNING_TEST_OR_RESERVED_METADATA")

    def check_route(self, live, *, installed):
        url = self.s3.local_url(live) + "/api/v1/sessions/00000000-0000-4000-8000-000000000000/door-program"
        request = urllib.request.Request(url, headers={"X-Organization-ID": "00000000-0000-0000-0000-000000000001"})
        status, _ = self.s3.http_get(request)
        require(status in ((401, 403) if installed else (404,)), "DOOR_ROUTE_UNEXPECTED")

    def pinned_image(self, tag, image_id, revision):
        image = self.s3.image_inspect(tag)
        require(image["Id"] == image_id, "IMAGE_ID_MISMATCH")
        require(image["Config"]["Labels"][REVISION] == revision, "REVISION_MISMATCH")
        return image

    def peer_state(self):
        # Verify the unchanged identities and uptimes of the other running NEXOLAB services.
        result = self.s3.run(["docker", "ps", "--format", "{{.Names}}"])
        names = sorted(n for n in result.stdout.decode().split()
                       if n.startswith("nexolab-") and n != self.spec.container)
        require(set(self.s3.DEFAULT_UNTOUCHED).issubset(names), "MISSING_PEER")
        return self.s3.snapshots(names)

    def inspect_service(self, tag, image_id, revision):
        live = self.s3.inspect(self.spec.container)
        labels = self.s3.compose_labels(live)
        require(live["Name"] == "/" + self.spec.container
                and labels.get("com.docker.compose.project") == self.spec.project
                and labels.get("com.docker.compose.service") == self.spec.service, "WRONG_SERVICE")
        require(live["Image"] == image_id and live["Config"]["Image"] == tag
                and live["Config"]["Labels"].get(REVISION) == revision, "WRONG_LIVE_IMAGE")
        return live

    def prepare(self, directory):
        self.check_schema()
        base = self.pinned_image(BASE_TAG, BASE_ID, BASE_REV)
        live = self.inspect_service(BASE_TAG, BASE_ID, BASE_REV)
        require(self.s3.health(live) == "healthy", "UNHEALTHY_BASE")
        for key in ("Cmd", "Entrypoint"):
            require((live["Config"].get(key) or []) == (base["Config"].get(key) or []), "STARTUP_OVERRIDE")
        env = self.s3.env_map(live["Config"]["Env"])
        require(env.get("AUTH_MODE") == "jwt" and env.get("AUTH_LOCAL_ENABLED", "").lower() == "true",
                "LOCAL_AUTH_REQUIRED")
        require(env.get("RETENTION_TELEMETRY_DELETE_ENABLED", "false").lower() == "false", "DELETION_ENABLED")
        self.s3.readiness()
        self.check_sessions()
        self.check_route(live, installed=False)
        a = self.args
        image = self.pinned_image(a.candidate_image, a.candidate_image_id, a.candidate_revision)
        self.verify_overlay(base, image, a.candidate_revision)
        rollback = self.s3.service_model(live, base, self.window.NO_COMPAT_IP)
        candidate = copy.deepcopy(rollback)
        candidate["services"][self.spec.service]["image"] = a.candidate_image
        proof = self.window.prove({
            "container": live, "old_image": base, "candidate_image": image,
            "rollback": rollback, "candidate": candidate,
            "changes": {"image": {"from": BASE_TAG, "to": a.candidate_image}, "healthcheck_left_to_new_image": False},
        }, directory)
        baseline, target = proof["baseline_effective"], proof["candidate_effective"]
        require(set(self.s3.differences(baseline, target)) == {"image_id", "config_image", "labels"},
                "UNEXPECTED_RUNTIME_DELTA")
        require(target["labels"].get(REVISION) == a.candidate_revision, "REVISION_SHADOWED")
        return {**proof, "release": self.release, "old_container": live["Id"]}

    def checked_file(self, directory, proof, kind):
        name = f"{kind}.compose.yaml"
        path = directory / name
        require(path.is_file() and not path.is_symlink() and path.stat().st_mode & 0o077 == 0
                and self.s3.sha256_file(path) == proof["compose_sha256"][name], "COMPOSE_CHANGED")
        return path

    def activate(self, path, expected, floor, peers):
        # No stop, down, run, image pull, volume removal or dependency startup.
        self.s3.run(self.s3.compose_up_argv(path, self.spec), timeout=300)
        live = self.s3.verify_service(self.spec, expected, self.args, {}, candidate=False)
        self.check_route(live, installed=expected["image_id"] != BASE_ID)
        # Require fresh ingestion *after* readiness even if old data already advanced during preflight.
        first = self.s3.parse_ts(self.s3.continuity(self.args, floor))
        require(first is not None, "MISSING_PERSISTENCE_TIME")
        self.s3.continuity(self.args, first)
        self.check_schema()
        require(self.peer_state() == peers, "PEER_CHANGED")
        self.s3.verify_service(self.spec, expected, self.args, {}, candidate=False)

    def restore(self, directory, proof, peers):
        self.check_schema()
        self.pinned_image(BASE_TAG, BASE_ID, BASE_REV)
        path = self.checked_file(directory, proof, "rollback")
        self.activate(path, proof["baseline_effective"], self.s3.last_persisted(), peers)

    def execute(self, workspace):
        directory = Path(tempfile.mkdtemp(prefix="doors-", dir=workspace))
        proof = self.prepare(directory)
        self.s3.write_json(directory / "proof.json", proof, exclusive=True)
        self.s3.write_json(workspace / "latest.json", {
            "name": directory.name, "digest": self.s3.sha256_file(directory / "proof.json"),
        })
        peers = self.peer_state()
        current = self.s3.last_persisted()
        require(current is not None, "NO_INITIAL_PERSISTENCE_TIME")
        floor = self.s3.parse_ts(self.s3.continuity(self.args, current))
        self.check_schema()
        self.pinned_image(BASE_TAG, BASE_ID, BASE_REV)
        self.pinned_image(self.args.candidate_image, self.args.candidate_image_id, self.args.candidate_revision)
        live = self.inspect_service(BASE_TAG, BASE_ID, BASE_REV)
        require(live["Id"] == proof["old_container"] and self.s3.health(live) == "healthy"
                and self.s3.effective(live) == proof["baseline_effective"], "BASE_CHANGED")
        self.checked_file(directory, proof, "rollback")
        candidate = self.checked_file(directory, proof, "candidate")
        self.check_sessions()
        try:
            self.activate(candidate, proof["candidate_effective"], floor, peers)
        except (Exception, KeyboardInterrupt) as error:
            print("DOORS_SWITCH_FAILED", failure(error), flush=True)
            return self.recover(directory, proof, peers, automatic=True)
        print("DOORS_0039_GREEN", json.dumps(self.release), flush=True)
        return 0

    def recover(self, directory, proof, peers, *, automatic):
        try:
            self.restore(directory, proof, peers)
        except (Exception, KeyboardInterrupt) as error:
            print("HARD_BLOCKER_ROLLBACK_UNVERIFIED", failure(error), flush=True)
            return 4
        print("DOORS_0039_ROLLED_BACK_VERIFIED", flush=True)
        print("Do not edit session metadata with the old API where a door programme was saved.", flush=True)
        return 3 if automatic else 0

    def rollback(self, workspace):
        latest = self.s3.read_json(workspace / "latest.json", "NO_EXECUTE")
        require(re.fullmatch("doors-[a-z0-9_]{8}", latest["name"]), "BAD_RUN")
        directory = workspace / latest["name"]
        path = directory / "proof.json"
        require(not directory.is_symlink() and path.is_file() and not path.is_symlink()
                and self.s3.sha256_file(path) == latest["digest"], "PROOF_CHANGED")
        proof = self.s3.read_json(path, "NO_PROOF")
        require(proof["release"] == self.release, "WRONG_RELEASE")
        a = self.args
        live = self.inspect_service(a.candidate_image, a.candidate_image_id, a.candidate_revision)
        require(self.s3.effective(live) == proof["candidate_effective"], "CANDIDATE_DRIFT")
        return self.recover(directory, proof, self.peer_state(), automatic=False)

    def run(self):
        self.check_site()
        if self.args.mode != "rollback":
            self.s3.disk_check(self.args)
        lock = self.s3.hold_lock(Path(self.s3.DEFAULT_LOCK))
        try:
            if self.args.mode == "plan":
                with tempfile.TemporaryDirectory() as tmp:
                    self.prepare(Path(tmp))
                    self.peer_state()
                print("DOORS_0039_PLAN", json.dumps(self.release))
                return 0
            workspace = self.s3.workspace(self.args)
            require(workspace.resolve() == workspace, "UNSAFE_WORKSPACE")
            if self.args.mode == "rollback":
                return self.rollback(workspace)
            require(self.args.mode == "execute", "UNKNOWN_ACTION")
            return self.execute(workspace)
        finally:
            os.close(lock)


def parse_args(argv):
    cli = argparse.ArgumentParser(description=__doc__.splitlines()[0], allow_abbrev=False)
    cli.add_argument("mode", choices=("plan", "execute", "rollback"))
    cli.add_argument("--tools", required=True, type=Path)
    cli.add_argument("--candidate-image", required=True)
    cli.add_argument("--candidate-image-id", required=True)
    cli.add_argument("--candidate-revision", required=True)
    cli.set_defaults(expect_node="nexolab-edge-01", reserve_gib=20, docker_root="/var/lib/docker",
                     workspace=WORKSPACE, wait_seconds=180, continuity_seconds=180)
    return cli.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    os.umask(0o077)
    try:
        window = load_tools(args.tools)
        builder = module(Path(__file__).resolve().with_name("build_doors.py"))
        return Release(args, window, builder.verify_overlay).run()
    except (Exception, KeyboardInterrupt) as error:
        print("STOP", failure(error), flush=True)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
