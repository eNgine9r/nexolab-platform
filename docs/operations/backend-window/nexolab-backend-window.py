#!/usr/bin/env python3
"""Backend-only release window (#2413): switch the Telemetry Service image, migrate, verify, roll back.

Owner-run on ``nexolab-edge-01`` as the operator account (docker group, never root). Only the Telemetry Service is
recreated. The compose document is derived from ``docker inspect`` of the running container with the WP2c Stage 3
mechanism (``wp2c-stage3-backend.py``, next to this file or in ``docs/operations/network``), which was proven on the
site. The rollback document is the running container; the candidate document is the rollback document plus exactly:

* ``image``: the candidate reference, pinned by its exact image id and its ``org.opencontainers.image.revision``;
* environment entries inherited from the OLD image's defaults are left to the new image's defaults;
* allow-listed pins (the pre-release review M2: the raw-payload redaction keeps the deployed cadence);
* a healthcheck identical to the old image's own is left to the new image.

Every other setting (volumes, networks and aliases, ports, restart, labels, limits, logging) stays identical and is
proven with a daemon-free ``docker compose config`` comparison. The tool never runs ``down``, ``-v``, ``rm`` of a
volume, ``prune`` or ``--remove-orphans``, never recreates another service and never touches the Device Agent,
serial devices or Modbus.

Modes:

  plan      read-only: the derived delta, the revision, the candidate's heads are not read (no container runs),
            the operator-data preflight of the rollback, optionally the redaction backlog (--measure-backlog).
  execute   plan checks, a fresh Backup Lite ``.verified.json`` (≤ --max-backup-age-hours), the fidelity proof; then
            stop the service -> one-shot migrate with the candidate (``alembic upgrade head`` and the catalog seed,
            exactly as the ``telemetry-migrate`` service) -> heads check -> candidate up -> health, image, settings,
            readiness, continuity. On failure:
              * schema unchanged (migration failed before commit): the old container comes back, verified;
              * schema changed: downgrade with the candidate to the recorded revision (only while the rollback
                preflight finds no operator data), then the old container, verified.
  rollback  explicit, for the latest (or --run) execute: preflight (refused while operator data exists in the new
            tables; export it first, docs/operations/backend-agent-activation-after-dr-1428.md «Rollback»), stop the
            candidate, downgrade with the candidate image, start the old container, verified.

Markers: BACKEND_WINDOW_PLAN (0), BACKEND_WINDOW_GREEN (0), BACKEND_WINDOW_ROLLED_BACK_VERIFIED (3 after a failed
execute, 0 for an explicit rollback), HARD_BLOCKER_ROLLBACK_UNVERIFIED (4), STOP <reason> (2, nothing changed).
"""
from __future__ import annotations

import argparse
import copy
import importlib.util
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent


def _load_stage3():
    for path in (HERE / "wp2c-stage3-backend.py", HERE.parent / "network" / "wp2c-stage3-backend.py"):
        if path.is_file():
            spec = importlib.util.spec_from_file_location("nexolab_wp2c_stage3_backend", path)
            assert spec is not None and spec.loader is not None
            module = importlib.util.module_from_spec(spec)
            sys.modules[spec.name] = module
            spec.loader.exec_module(module)
            return module
    raise SystemExit("STOP wp2c-stage3-backend.py not found next to this tool")


s3 = _load_stage3()
Stop, need = s3.Stop, s3.need
SPEC = s3.TELEMETRY  # nexolab-central / telemetry-service / nexolab-central-telemetry-service-1
POSTGRES_CONTAINER = "nexolab-central-postgres-1"
WORK_PACKAGE = "2413-backend-window"
DEFAULT_WORKSPACE = "/home/nexolab/commander-workspaces/nexolab-backend-window"
NO_COMPAT_IP = "\x00no-compat-ip\x00"  # the Stage 3 compatibility-address scan does not apply to an image switch
REVISION = re.compile(r"^[0-9A-Za-z_]{1,64}$")
IMAGE_ID = re.compile(r"^sha256:[0-9a-f]{64}$")
COMMIT = re.compile(r"^[0-9a-f]{40}$")
MIGRATE_SCRIPT = "alembic upgrade head\npython -m app.climate_catalog.seed\n"  # = compose telemetry-migrate
# Pre-release review M2: keep the deployed redaction cadence (one batch per hour) for the first drain on the Pi.
PIN_RULES = {
    "RETENTION_MAX_BATCHES_PER_CYCLE": (1, 1000),
    "RETENTION_BACKLOG_INTERVAL_SECONDS": (60, 86400),
    "RETENTION_BATCH_SIZE": (1, 100000),
    "TELEMETRY_RETENTION_DAYS": (1, 3650),
    "RETENTION_TELEMETRY_DELETE_ENABLED": None,  # only "false": irreversible deletion stays a separate decision
}
DEFAULT_PINS = {"RETENTION_MAX_BATCHES_PER_CYCLE": "1", "RETENTION_BACKLOG_INTERVAL_SECONDS": "3600",
                "RETENTION_TELEMETRY_DELETE_ENABLED": "false"}
# Operator data a downgrade to 0039 would refuse on or drop (docs: backend-agent-activation-after-dr-1428.md).
OPERATOR_DATA = (
    ("channel_names", "commissioned_channel_names", None),
    ("dashboard_views", "live_dashboards", "view_settings"),
    ("receipt_outbox", "telemetry_committed_receipts", None),
    ("meter_links", "refrigeration_energy_meter_bindings", None),
    ("layout_display_drafts", "refrigeration_layout_drafts", "display_settings"),
    ("layout_display_revisions", "refrigeration_layout_revisions", "display_settings"),
)
BACKUP_STATUS = "LOCAL_RESTORE_VERIFIED"
ONE_SHOT_PREFIX = "nexolab-backend-window-"  # every migrate/heads/downgrade container carries this name


# ---------------------------------------------------------------- pins and documents


def parse_pins(items: list[str]) -> dict[str, str]:
    pins = dict(DEFAULT_PINS)
    for item in items:
        key, sep, value = item.partition("=")
        need(sep and key in PIN_RULES, f"PIN_NOT_ALLOWED {key[:60]} (allowed: {', '.join(sorted(PIN_RULES))})")
        rule = PIN_RULES[key]
        if rule is None:
            need(value == "false", f"PIN_VALUE_REFUSED {key} must stay false")
        else:
            need(value.isdigit() and rule[0] <= int(value) <= rule[1], f"PIN_VALUE_OUT_OF_RANGE {key}={value[:20]}")
        pins[key] = value
    return pins


def candidate_service(rollback: dict, container: dict, old_image: dict, candidate_ref: str,
                      pins: dict[str, str]) -> tuple[dict, dict]:
    """The candidate document and a description of every change against the rollback document."""
    candidate = copy.deepcopy(rollback)
    svc = candidate["services"][SPEC.service]
    old_env = set((old_image.get("Config") or {}).get("Env") or [])
    kept, inherited = [], []
    for entry in svc["environment"]:
        (inherited if entry in old_env else kept).append(entry)
    current = s3.env_map(kept)
    pinned = {}
    for key, value in pins.items():
        if current.get(key) != value:
            pinned[key] = {"from": current.get(key), "to": value}
        current[key] = value
    svc["environment"] = [f"{k}={v}" for k, v in current.items()]
    svc["image"] = candidate_ref
    old_hc = (old_image.get("Config") or {}).get("Healthcheck")
    container_hc = (container.get("Config") or {}).get("Healthcheck")
    healthcheck_from_image = bool(container_hc) and container_hc == old_hc and "healthcheck" in svc
    if healthcheck_from_image:
        del svc["healthcheck"]
    changes = {"image": {"from": rollback["services"][SPEC.service]["image"], "to": candidate_ref},
               "env_left_to_new_image": sorted(s3.env_map(inherited)),
               "env_pinned": pinned, "healthcheck_left_to_new_image": healthcheck_from_image}
    return candidate, changes


def check_candidate_image(image: dict, args: argparse.Namespace, mounts: set[str]) -> None:
    need(image.get("Id") == args.candidate_image_id, f"CANDIDATE_IMAGE_ID_MISMATCH {image.get('Id')}")
    labels = (image.get("Config") or {}).get("Labels") or {}
    need(labels.get("org.opencontainers.image.revision") == args.candidate_revision,
         f"CANDIDATE_REVISION_MISMATCH {labels.get('org.opencontainers.image.revision')}")
    for path in ((image.get("Config") or {}).get("Volumes") or {}):
        need(path in mounts, f"CANDIDATE_IMAGE_VOLUME_NOT_MOUNTED {path} (an anonymous volume would be created)")


def expected_candidate_effective(baseline: dict, document: dict, image: dict, candidate_ref: str) -> dict:
    """The settings the recreated candidate container must show (image-dependent fields from the new image)."""
    exp = copy.deepcopy(baseline)
    svc, cfg = document["services"][SPEC.service], image.get("Config") or {}
    env = s3.env_map(list(cfg.get("Env") or []))
    env.update(s3.env_map(svc["environment"]))
    exp["image_id"], exp["config_image"] = image["Id"], candidate_ref
    exp["env"] = {k: s3.digest(v) for k, v in env.items()}
    exp["user"] = svc.get("user", cfg.get("User") or "")
    exp["cmd"] = svc.get("command", cfg.get("Cmd"))
    exp["entrypoint"] = svc.get("entrypoint", cfg.get("Entrypoint"))
    exp["working_dir"] = svc.get("working_dir", cfg.get("WorkingDir") or "")
    if "healthcheck" not in svc:
        exp["healthcheck"] = s3._norm(cfg.get("Healthcheck") or {})
    exp["stop_signal"] = svc.get("stop_signal", cfg.get("StopSignal") or "")
    published = set((baseline["host_config"].get("PortBindings") or {}))
    exp["exposed_ports"] = sorted(set(cfg.get("ExposedPorts") or {}) | published | set(svc.get("expose") or []))
    labels = dict(cfg.get("Labels") or {})
    labels.update(svc.get("labels") or {})
    exp["labels"] = labels
    return exp


def candidate_config_diffs(rb_cfg: dict, cd_cfg: dict, document: dict, changes: dict) -> list[str]:
    """Rendered candidate = rendered rollback + exactly the intended changes."""
    rb = copy.deepcopy((rb_cfg.get("services") or {}).get(SPEC.service) or {})
    cd = copy.deepcopy((cd_cfg.get("services") or {}).get(SPEC.service) or {})
    need(rb and cd, "COMPOSE_CONFIG_SERVICE_MISSING")
    diffs = []
    if cd.pop("image", None) != document["services"][SPEC.service]["image"]:
        diffs.append("image")
    rb.pop("image", None)
    want_env = s3.env_map(document["services"][SPEC.service]["environment"])
    got_env = {k: "" if v is None else str(s3._unescape(v)) for k, v in (cd.pop("environment", None) or {}).items()}
    if got_env != want_env:
        diffs.append("environment")
    rb.pop("environment", None)
    if changes["healthcheck_left_to_new_image"]:
        rb.pop("healthcheck", None)
    for key in sorted(set(rb) | set(cd)):
        if rb.get(key) != cd.get(key):
            diffs.append(key)
    top = {k: v for k, v in rb_cfg.items() if k not in ("services", "name")}
    if top != {k: v for k, v in cd_cfg.items() if k not in ("services", "name")}:
        diffs.append("top-level")
    return diffs


# ---------------------------------------------------------------- PostgreSQL (read-only) and Alembic


def psql(sql: str, timeout: int = 90) -> str:
    env = s3.env_map(list(s3.inspect(POSTGRES_CONTAINER)["Config"].get("Env") or []))
    user, db = env.get("POSTGRES_USER", "postgres"), env.get("POSTGRES_DB") or env.get("POSTGRES_USER", "postgres")
    need(re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,62}", user) and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,62}", db),
         "POSTGRES_IDENTITY_UNSAFE")
    script = ("SET default_transaction_read_only = on; SET statement_timeout = '60s';\n" + sql)
    result = s3.run(["docker", "exec", "-i", POSTGRES_CONTAINER, "psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1",
                     "-U", user, "-d", db, "-c", script], timeout=timeout)
    return result.stdout.decode().strip().splitlines()[-1] if result.stdout.strip() else ""


def revision() -> str:
    return psql("SELECT string_agg(version_num, ',' ORDER BY version_num) FROM alembic_version;")


def operator_data() -> dict[str, int]:
    """Rows a downgrade to the deployed head would refuse on or drop (zero before the first execute)."""
    present = json.loads(psql(
        "SELECT COALESCE(json_agg(table_name || '.' || column_name), '[]')::text FROM information_schema.columns "
        "WHERE table_schema = 'public';") or "[]")
    columns = set(present)
    tables = {item.split(".", 1)[0] for item in columns}
    parts = []
    for name, table, column in OPERATOR_DATA:
        if table not in tables or (column and f"{table}.{column}" not in columns):
            parts.append(f"'{name}', 0")
        elif column:
            parts.append(f"'{name}', (SELECT count(*) FROM public.{table} WHERE {column} IS NOT NULL)")
        else:
            parts.append(f"'{name}', (SELECT count(*) FROM public.{table})")
    return json.loads(psql(f"SELECT json_build_object({', '.join(parts)})::text;"))


def redaction_backlog() -> int:
    """Pre-release review M2: rows the raw-payload redaction still has to rewrite (a full read-only scan)."""
    return int(psql("SELECT count(*) FROM telemetry_samples WHERE raw_payload_retained "
                    "AND received_at < now() - make_interval(days => 30);", timeout=180) or 0)


def one_shots() -> list[str]:
    result = s3.run(["docker", "ps", "--filter", f"name={ONE_SHOT_PREFIX}", "--format", "{{.Names}}"], timeout=60)
    return [name for name in result.stdout.decode().split() if name.startswith(ONE_SHOT_PREFIX)]


def stop_one_shots() -> None:
    """#2413 review: a timed-out client leaves its container running in the daemon; it is stopped and confirmed
    gone before the schema is read or changed again (a running migration would commit after the check)."""
    for name in one_shots():
        s3.run(["docker", "stop", "--time", "30", name], timeout=120, check=False)
    left = one_shots()
    need(not left, f"ONE_SHOT_STILL_RUNNING {left}")


def compose_run(document: Path, *command: str, timeout: int, purpose: str) -> tuple[float, str]:
    """A one-shot container of the service's document (no ports, no dependencies), as Compose runs a migration."""
    name = f"{ONE_SHOT_PREFIX}{document.parent.name.lower()}-{purpose}"
    argv = ["docker", "compose", "--file", str(document), "--project-name", SPEC.project, "run", "--rm", "--no-deps",
            "--name", name, "-T", SPEC.service, *command]
    started = time.monotonic()
    try:
        result = s3.run(argv, timeout=timeout, check=False)
    except subprocess.TimeoutExpired as error:
        stop_one_shots()
        raise Stop(f"ONE_SHOT_TIMEOUT {purpose} after {timeout}s (its container was stopped)") from error
    seconds = round(time.monotonic() - started, 2)
    diagnostics = (result.stdout + result.stderr).decode(errors="replace")
    need(result.returncode == 0,
         f"ONE_SHOT_FAILED {' '.join(command)[:60]} exit={result.returncode}: {diagnostics[-600:]}")
    return seconds, result.stdout.decode(errors="replace")  # the command's own output; Compose progress is stderr


HEAD_LINE = re.compile(r"^([0-9A-Za-z_]{1,64}) \(head\)(?: \(effective head\))?$")


def heads(document: Path) -> list[str]:
    """Only complete «<revision> (head)» records of ``alembic heads``; any other line is never a revision."""
    _, output = compose_run(document, "alembic", "heads", timeout=300, purpose="heads")
    found = sorted({match.group(1) for line in output.splitlines() if (match := HEAD_LINE.match(line.strip()))})
    need(found, f"ALEMBIC_HEADS_NOT_FOUND {output[-300:]!r}")
    return found


# ---------------------------------------------------------------- backup gate


def verify_backup_marker(args: argparse.Namespace) -> dict:
    """A Backup Lite set verified on this host no longer than --max-backup-age-hours ago (ADR 0014)."""
    need(args.backup_verified, "BACKUP_VERIFIED_MARKER_REQUIRED (--backup-verified <stem>.verified.json)")
    path = Path(args.backup_verified)
    data = s3.read_json(path, "BACKUP_VERIFIED_MARKER_MISSING " + str(path))
    need(isinstance(data, dict) and data.get("status") == BACKUP_STATUS, "BACKUP_SET_NOT_VERIFIED")
    when = s3.parse_ts(data.get("verified_at"))
    need(when is not None, "BACKUP_VERIFIED_AT_MISSING")
    age = datetime.now(timezone.utc) - when
    need(timedelta(minutes=-5) <= age <= timedelta(hours=args.max_backup_age_hours),
         f"BACKUP_SET_STALE age={age.total_seconds() / 3600:.1f}h max={args.max_backup_age_hours}h")
    return {"path": str(path), "sha256": s3.sha256_file(path), "bundle": (data.get("bundle") or {}).get("file"),
            "verified_at": data.get("verified_at"), "age_hours": round(age.total_seconds() / 3600, 2)}


# ---------------------------------------------------------------- plan / prove


def validate_args(args: argparse.Namespace) -> None:
    need(args.candidate_image and not args.candidate_image.startswith("-") and " " not in args.candidate_image,
         "CANDIDATE_IMAGE_REQUIRED")
    need(IMAGE_ID.match(args.candidate_image_id or ""), "CANDIDATE_IMAGE_ID_REQUIRED (sha256:<64 hex>)")
    need(COMMIT.match(args.candidate_revision or ""), "CANDIDATE_REVISION_REQUIRED (40-hex commit)")
    need(REVISION.match(args.expected_revision or ""), "EXPECTED_REVISION_INVALID")


def gather(args: argparse.Namespace) -> dict:
    container = s3.inspect(SPEC.container)
    old_image = s3.image_inspect(container["Image"])
    candidate_image = s3.image_inspect(args.candidate_image)
    mounts = {m.get("Destination") for m in container.get("Mounts") or []}
    check_candidate_image(candidate_image, args, mounts)
    need(container["Image"] != candidate_image["Id"], "CANDIDATE_ALREADY_RUNNING")
    need(s3.health(container) == s3.wanted_health(container), f"SERVICE_NOT_HEALTHY {s3.health(container)}")
    rollback = s3.service_model(container, old_image, NO_COMPAT_IP)
    candidate, changes = candidate_service(rollback, container, old_image, args.candidate_image, parse_pins(args.pin))
    current = revision()
    need(current == args.expected_revision, f"SCHEMA_REVISION_UNEXPECTED {current} (expected {args.expected_revision})")
    data = operator_data()
    return {"container": container, "old_image": old_image, "candidate_image": candidate_image,
            "rollback": rollback, "candidate": candidate, "changes": changes, "revision": current,
            "operator_data": data}


def public_plan(state: dict, args: argparse.Namespace) -> dict:
    return {"work_package": WORK_PACKAGE, "service": SPEC.container, "running_image_id": state["container"]["Image"],
            "running_image": state["container"]["Config"]["Image"], "candidate_image": args.candidate_image,
            "candidate_image_id": args.candidate_image_id, "candidate_revision": args.candidate_revision,
            "schema_revision": state["revision"], "rollback_to": args.expected_revision, "changes": state["changes"],
            "operator_data": state["operator_data"]}


def prove(state: dict, run_dir: Path) -> dict:
    rb_path, cd_path = run_dir / "rollback.compose.yaml", run_dir / "candidate.compose.yaml"
    s3.write_private(rb_path, s3.render_compose(state["rollback"], SPEC, "Backend window ROLLBACK = the running "
                                                f"container {state['container']['Id'][:12]}"))
    s3.write_private(cd_path, s3.render_compose(state["candidate"], SPEC, "Backend window CANDIDATE"))
    rb_cfg, cd_cfg = s3.compose_config(rb_path, SPEC), s3.compose_config(cd_path, SPEC)
    diffs = s3.config_vs_container(rb_cfg, state["rollback"], state["container"], state["old_image"], SPEC)
    need(not diffs, f"COMPOSE_FIDELITY_FAILED rollback differs from the running container: {diffs}")
    diffs = candidate_config_diffs(rb_cfg, cd_cfg, state["candidate"], state["changes"])
    need(not diffs, f"COMPOSE_FIDELITY_FAILED candidate differs beyond the intended changes: {diffs}")
    baseline = s3.effective(state["container"])
    print("COMPOSE_FIDELITY_PROVEN (rollback = running container; candidate = rollback + intended changes)", flush=True)
    return {"rollback_file": rb_path.name, "candidate_file": cd_path.name,
            "compose_sha256": {rb_path.name: s3.sha256_file(rb_path), cd_path.name: s3.sha256_file(cd_path)},
            "baseline_effective": baseline,
            "candidate_effective": expected_candidate_effective(baseline, state["candidate"], state["candidate_image"],
                                                                state["changes"]["image"]["to"])}


# ---------------------------------------------------------------- execute / rollback


def bring_up(run_dir: Path, name: str, expected: dict, args: argparse.Namespace) -> None:
    s3.run(s3.compose_up_argv(run_dir / name, SPEC), timeout=300)
    s3.verify_service(SPEC, expected, args, {}, candidate=False)


def stop_service() -> None:
    """Stops the Telemetry Service and confirms it: the schema is never changed under a running backend."""
    s3.run(["docker", "stop", "--time", "60", SPEC.container], timeout=120, check=False)
    state = (s3.inspect(SPEC.container).get("State") or {})
    need(not state.get("Running"), "SERVICE_NOT_STOPPED (the schema is not changed under a running backend)")


def restore_previous(run_dir: Path, manifest: dict, args: argparse.Namespace, report: dict, floor) -> None:
    """Schema at the rollback revision: the old container comes back, verified, and ingestion continues."""
    now = revision()
    need(now == manifest["rollback_to"], f"SCHEMA_NOT_AT_ROLLBACK_REVISION {now}")
    bring_up(run_dir, manifest["rollback_file"], manifest["baseline_effective"], args)
    report["continuity_after_rollback"] = s3.continuity(args, floor)


def downgrade_and_restore(run_dir: Path, manifest: dict, args: argparse.Namespace, report: dict, floor) -> None:
    data = operator_data()
    report["operator_data_before_downgrade"] = data
    need(not any(data.values()), f"ROLLBACK_REFUSED_OPERATOR_DATA {data} (export first; see the activation plan)")
    report["downgrade_seconds"], _ = compose_run(run_dir / manifest["candidate_file"], "alembic", "downgrade",
                                                 manifest["rollback_to"], timeout=args.migrate_timeout,
                                                 purpose="downgrade")
    restore_previous(run_dir, manifest, args, report, floor)


def mode_execute(args: argparse.Namespace, ws: Path) -> int:
    backup = verify_backup_marker(args)
    state = gather(args)
    need(not any(state["operator_data"].values()), f"OPERATOR_DATA_PRESENT_BEFORE_UPGRADE {state['operator_data']}")
    run_dir = ws / "runs" / datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    run_dir.mkdir(mode=0o700, parents=True)
    manifest = {**public_plan(state, args), **prove(state, run_dir), "backup": backup, "created_at_utc": s3.utc_now(),
                "readiness_before": {"last_persisted_at": s3.readiness().get("last_persisted_at")}}
    s3.write_json(run_dir / "manifest.json", manifest)
    s3.write_private(ws / "LATEST", run_dir.name + "\n")
    floor = s3.parse_ts(manifest["readiness_before"]["last_persisted_at"])
    report = {"work_package": WORK_PACKAGE, "mode": "execute", "run": run_dir.name, "started_at_utc": s3.utc_now(),
              "plan": public_plan(state, args), "backup": backup}
    stage = "stop"
    try:
        stop_service()
        stage = "migrate"
        report["migrate_seconds"], _ = compose_run(run_dir / manifest["candidate_file"], "/bin/sh", "-ec",
                                                   MIGRATE_SCRIPT, timeout=args.migrate_timeout, purpose="migrate")
        stage = "heads"
        head_ids = heads(run_dir / manifest["candidate_file"])
        report["revision_after"] = revision()
        need(head_ids and sorted(report["revision_after"].split(",")) == head_ids,
             f"SCHEMA_NOT_AT_CANDIDATE_HEAD {report['revision_after']} heads={head_ids}")
        stage = "candidate"
        bring_up(run_dir, manifest["candidate_file"], manifest["candidate_effective"], args)
        report["continuity"] = s3.continuity(args, floor)
    except Exception as error:  # noqa: BLE001 - every failure goes to a verified rollback
        report.update(failed_stage=stage, error=str(error)[:600])
        print(f"BACKEND_WINDOW_FAILED stage={stage} {str(error)[:300]}", flush=True)
        try:
            stop_one_shots()  # no migration may still be running when the revision is read
            if stage == "stop" or revision() == manifest["rollback_to"]:
                restore_previous(run_dir, manifest, args, report, floor)
            else:
                stop_service()  # confirmed before any downgrade; otherwise the rollback stays unverified
                report["candidate_stopped"] = True
                downgrade_and_restore(run_dir, manifest, args, report, floor)
        except Exception as rollback_error:  # noqa: BLE001
            report.update(outcome="HARD_BLOCKER_ROLLBACK_UNVERIFIED", rollback_error=str(rollback_error)[:600],
                          finished_at_utc=s3.utc_now())
            s3.record(run_dir, report, "execute")
            print("HARD_BLOCKER_ROLLBACK_UNVERIFIED " + str(rollback_error)[:400], flush=True)
            return 4
        report.update(outcome="ROLLED_BACK_VERIFIED", finished_at_utc=s3.utc_now())
        s3.record(run_dir, report, "execute")
        print("BACKEND_WINDOW_ROLLED_BACK_VERIFIED", flush=True)
        return 3
    report.update(outcome="GREEN", finished_at_utc=s3.utc_now())
    s3.record(run_dir, report, "execute")
    print(f"BACKEND_WINDOW_GREEN migrate={report['migrate_seconds']}s revision={report['revision_after']}", flush=True)
    return 0


def mode_rollback(args: argparse.Namespace, ws: Path) -> int:
    latest = ws / "LATEST"
    need(args.run or (latest.is_file() and not latest.is_symlink()), "NO_EXECUTE_RUN_RECORDED")
    name = args.run or latest.read_text(encoding="utf-8").strip()
    need(re.fullmatch(r"[0-9]{8}T[0-9]{12}Z", name or ""), "RUN_NAME_INVALID")
    run_dir = ws / "runs" / name
    manifest = s3.read_json(run_dir / "manifest.json", "RUN_MANIFEST_MISSING " + name)
    for file, digest in manifest["compose_sha256"].items():
        need(s3.sha256_file(run_dir / file) == digest, "RUN_COMPOSE_CHANGED " + file)
    container = s3.inspect(SPEC.container)
    need(container["Image"] == manifest["candidate_image_id"], "CANDIDATE_NOT_RUNNING (nothing to roll back)")
    report = {"work_package": WORK_PACKAGE, "mode": "rollback", "run": name, "started_at_utc": s3.utc_now()}
    floor = s3.last_persisted()  # best effort: an unready candidate must still be rolled back
    data = operator_data()
    report["operator_data_before_downgrade"] = data
    need(not any(data.values()), f"ROLLBACK_REFUSED_OPERATOR_DATA {data} (export first; see the activation plan)")
    try:
        stop_service()
        downgrade_and_restore(run_dir, manifest, args, report, floor)
    except Exception as error:  # noqa: BLE001
        report.update(outcome="HARD_BLOCKER_ROLLBACK_UNVERIFIED", rollback_error=str(error)[:600],
                      finished_at_utc=s3.utc_now())
        s3.record(run_dir, report, "rollback")
        print("HARD_BLOCKER_ROLLBACK_UNVERIFIED " + str(error)[:400], flush=True)
        return 4
    report.update(outcome="ROLLED_BACK_VERIFIED", finished_at_utc=s3.utc_now())
    s3.record(run_dir, report, "rollback")
    print("BACKEND_WINDOW_ROLLED_BACK_VERIFIED", flush=True)
    return 0


def mode_plan(args: argparse.Namespace) -> int:
    state = gather(args)
    plan = public_plan(state, args)
    if args.measure_backlog:
        plan["redaction_backlog_rows"] = redaction_backlog()
    print("BACKEND_WINDOW_PLAN " + json.dumps(plan, sort_keys=True), flush=True)
    return 0


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("mode", choices=("plan", "execute", "rollback"))
    p.add_argument("--candidate-image", help="the bundle's Telemetry Service image reference")
    p.add_argument("--candidate-image-id", help="its exact sha256: image id from the bundle manifest")
    p.add_argument("--candidate-revision", help="its source commit (org.opencontainers.image.revision)")
    p.add_argument("--expected-revision", default="20261116_0039", help="the schema revision now (the rollback target)")
    p.add_argument("--pin", action="append", default=[], help="KEY=VALUE, allow-listed environment pins")
    p.add_argument("--backup-verified", help="execute: a Backup Lite <stem>.verified.json copied for the operator")
    p.add_argument("--max-backup-age-hours", type=float, default=26.0)
    p.add_argument("--measure-backlog", action="store_true", help="plan: count the redaction backlog (full scan)")
    p.add_argument("--run", help="rollback: the run directory name (default: the latest execute)")
    p.add_argument("--workspace", default=DEFAULT_WORKSPACE)
    p.add_argument("--lock", default=s3.DEFAULT_LOCK)
    p.add_argument("--expect-node", default="nexolab-edge-01")
    p.add_argument("--reserve-gib", type=int, default=20)
    p.add_argument("--docker-root", default="/var/lib/docker")
    p.add_argument("--wait-seconds", type=int, default=600)
    p.add_argument("--continuity-seconds", type=int, default=300)
    p.add_argument("--migrate-timeout", type=int, default=3600)
    return p


def main(argv: list[str] | None = None) -> int:
    args = parser().parse_args(argv)
    try:
        s3.identity_checks(args)
        if args.mode == "rollback":
            ws = s3.workspace(args)
            fd = s3.hold_lock(Path(args.lock))
            try:
                return mode_rollback(args, ws)
            finally:
                os.close(fd)
        validate_args(args)
        if args.mode == "plan":
            return mode_plan(args)
        ws = s3.workspace(args)
        s3.disk_check(args)
        fd = s3.hold_lock(Path(args.lock))
        try:
            return mode_execute(args, ws)
        finally:
            os.close(fd)
    except Stop as error:
        print(f"STOP {error}", flush=True)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
