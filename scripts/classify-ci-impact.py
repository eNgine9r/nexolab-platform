#!/usr/bin/env python3
"""Classify NEXOLAB changed files into deterministic CI impact classes.

The classifier is intentionally fail-closed. Unknown paths broaden verification rather
than silently skipping checks. It has no third-party dependencies so canonical state
changes can be validated without installing the frontend dependency graph.
"""

from __future__ import annotations

import argparse
import fnmatch
import json
from pathlib import PurePosixPath
from typing import Iterable

STATE_PATHS = {
    ".project/CURRENT_STATE.md",
    ".project/ACTIVE_SPRINT.json",
    ".project/BLOCKERS.md",
    ".project/LAST_CHECKPOINT.json",
}

ROOT_DOCS = {"README.md"}

DEPENDENCY_TOOLCHAIN_PATHS = {
    ".prettierignore",
    "scripts/tests/lint-staged-v17.mjs",
    "package.json",
    "package-lock.json",
    ".nvmrc",
    "eslint.config.mjs",
    "tsconfig.json",
    "next.config.ts",
    "postcss.config.mjs",
    "playwright.config.ts",
    "playwright.production.config.ts",
    "playwright.security.config.ts",
    "playwright.dashboard.config.ts",
    "playwright.sessions.config.ts",
    "playwright.alerts.config.ts",
    "playwright.reports.config.ts",
    "playwright.rendered-reports.config.ts",
    "playwright.nodes.config.ts",
    "vitest.config.ts",
}

AUTHENTICATED_DASHBOARD_WORKFLOW = "Authenticated Dashboard Acceptance"
OFFLINE_BUNDLE_WORKFLOW = "Offline Bundle"
REFRIGERATION_BROWSER_WORKFLOW = "Refrigeration Browser Acceptance"
TELEGRAM_GATEWAY_WORKFLOW = "Telegram Gateway"
CONTAINER_SUPPLY_CHAIN_WORKFLOW = "Container Supply Chain"
ACQUISITION_SCALE_WORKFLOW = "Acquisition Scale Acceptance"
EDGE_IMAGE_WORKFLOW = "Edge image"
RS485_TOOLS_WORKFLOW = "RS485 tools"

DASHBOARD_EXTERNAL_TOOLCHAIN_PATHS = {
    "package.json",
    "package-lock.json",
    "next.config.ts",
    "playwright.dashboard.config.ts",
}

BROWSER_ACCEPTANCE_TOOLING_PATHS = {
    "playwright.alerts.config.ts",
    "playwright.broker-control.config.ts",
    "playwright.dashboard.config.ts",
    "playwright.device-agent-fleet.config.ts",
    "playwright.disaster-recovery.config.ts",
    "playwright.local-auth.config.ts",
    "playwright.nodes.config.ts",
    "playwright.observability.config.ts",
    "playwright.production.config.ts",
    "playwright.rendered-reports.config.ts",
    "playwright.reports.config.ts",
    "playwright.security.config.ts",
    "playwright.sessions.config.ts",
    "scripts/run-acquisition-invariant-browser-acceptance.sh",
    "scripts/run-alerts-browser-acceptance.sh",
    "scripts/run-authenticated-dashboard-acceptance.sh",
    "scripts/run-broker-control-acceptance.sh",
    "scripts/run-device-agent-fleet-acceptance.sh",
    "scripts/run-disaster-recovery-browser.sh",
    "scripts/run-nodes-browser-acceptance.sh",
    "scripts/run-observability-acceptance.sh",
    "scripts/run-offline-auth-acceptance.sh",
    "scripts/run-refrigeration-browser-acceptance.sh",
    "scripts/run-rendered-reports-browser-acceptance.sh",
    "scripts/run-reports-browser-acceptance.sh",
    "scripts/run-security-browser-acceptance.sh",
    "scripts/run-test-sessions-browser-acceptance.sh",
}

OFFLINE_EXTERNAL_DEPENDENCY_PATHS = {
    "package.json",
    "package-lock.json",
    "next.config.ts",
}

DASHBOARD_FOCUSED_DOMAINS = {
    "telegram_miniapp": (
        ("src/app/telegram-miniapp/**", "src/app/api/telegram-miniapp/**", "src/components/telegram/**", "e2e/telegram-miniapp.production.e2e.ts"),
        "telegram-miniapp.production.e2e.ts",
    ),
    "settings": (
        ("src/app/settings/**", "src/components/settings/**", "src/features/settings/**", "e2e/settings.production.e2e.ts"),
        "settings.production.e2e.ts",
    ),
    "energy": (
        ("src/app/energy/**", "src/components/energy/**", "src/features/energy/**", "src/hooks/use-energy-telemetry*", "e2e/energy.production.e2e.ts"),
        "energy.production.e2e.ts",
    ),
    "live": (
        ("src/app/live/**", "src/components/live/**", "src/components/live-dashboards/**", "src/features/live/**", "src/features/live-dashboards/**", "src/hooks/use-live-telemetry*", "src/hooks/use-live-dashboard-*", "e2e/live*.production.e2e.ts"),
        "live*.production.e2e.ts",
    ),
    "equipment": (
        ("src/app/equipment/**", "src/app/equipment-layouts/**", "src/components/equipment/**", "src/components/equipment-layouts/**", "src/features/equipment/**", "src/features/equipment-layouts/**", "src/hooks/use-equipment-*", "e2e/equipment*.production.e2e.ts"),
        "equipment*.production.e2e.ts",
    ),
    "charts": (
        ("src/components/charts/**", "src/features/charts/**", "e2e/*chart*.production.e2e.ts"),
        "*chart*.production.e2e.ts",
    ),
}

DASHBOARD_SHARED_PATTERNS = (
    "src/features/display-time/**",
    "src/hooks/use-display-time-zone*",
    "src/hooks/use-settings-preferences*",
    "src/features/security/**",
    "src/features/acquisition/**",
    "src/components/dashboard/**",
    "src/app/api/device-agent/acquisition-cadence/**",
    "src/hooks/use-dashboard-security*",
    "src/hooks/use-dashboard-telemetry*",
    "src/lib/telemetry/**",
    "services/device-agent/**",
    "services/telemetry-service/app/**",
    "services/telemetry-service/migrations/**",
    "services/telemetry-service/requirements.txt",
    "e2e/authenticated-dashboard.production.e2e.ts",
    "e2e/telemetry-acquisition-invariant.production.e2e.ts",
    "e2e/telemetry-navigation.production.e2e.ts",
    "infrastructure/compose/compose.browser-acceptance.yaml",
    "infrastructure/compose/compose.central.yaml",
    "infrastructure/object-storage/**",
    "playwright.dashboard.config.ts",
    "scripts/run-authenticated-dashboard-acceptance.sh",
    "scripts/run-acquisition-invariant-browser-acceptance.sh",
    ".github/workflows/authenticated-dashboard-acceptance.yml",
    "scripts/classify-ci-impact.py",
    "docs/authenticated-live-telemetry.md",
)

REFRIGERATION_PATTERNS = (
    "src/features/display-time/**",
    "src/hooks/use-display-time-zone*",
    "src/hooks/use-settings-preferences*",
    "src/components/refrigeration/**",
    "src/features/refrigeration/**",
    "services/telemetry-service/app/refrigeration/**",
    "services/telemetry-service/migrations/**",
    "e2e/refrigeration*.production.e2e.ts",
    "scripts/run-refrigeration-browser-acceptance.sh",
    "infrastructure/compose/compose.browser-acceptance.yaml",
    "infrastructure/compose/compose.central.yaml",
    "infrastructure/object-storage/**",
    ".github/workflows/refrigeration-browser-acceptance.yml",
    "scripts/classify-ci-impact.py",
    "docs/refrigeration-browser-central-acceptance.md",
)

TELEGRAM_CROSS_CONTRACT_TEST_PATTERNS = (
    "tests/telegram-*.test.ts",
)

TELEGRAM_GATEWAY_PATTERNS = (
    "services/telegram-gateway/**",
    "infrastructure/compose/compose.telegram.yaml",
    "infrastructure/compose/telegram.env.example",
    ".github/workflows/telegram-gateway.yml",
    *TELEGRAM_CROSS_CONTRACT_TEST_PATTERNS,
)

OFFLINE_BUNDLE_PATTERNS = (
    "scripts/nexolab-offline-backup-preflight.py",
    "scripts/tests/test_nexolab_offline_backup_preflight.py",
    "scripts/prepare-version-update-lock.py",
    "scripts/tests/test_prepare_version_update_lock.py",
    "scripts/deploy-complete-partial-frontends.py",
    "scripts/tests/test_deploy_complete_partial_frontends.py",
    "scripts/nexolab-protected-frontend.py",
    "scripts/nexolab-protected-package.py",
    "scripts/tests/test_protected_frontend_release.py",
    "scripts/tests/test_protected_package.py",
    "scripts/device-agent-startup-gate.py",
    "scripts/tests/test_device_agent_startup_gate.py",
    "services/telegram-gateway/**",
    "infrastructure/compose/**",
    "infrastructure/offline/**",
    "infrastructure/object-storage/**",
    "services/device-agent/**",
    "services/telemetry-service/**",
    "src/app/api/**",
    "scripts/build-offline-bundle.sh",
    "scripts/lib/postgresql-backup-client.sh",
    "scripts/nexolab-safe-pg-incident-backup.sh",
    "scripts/tests/test_nexolab_incident_pg_backup.py",
    "scripts/validate-site-dr-inventory-v2.py",
    "scripts/nexolab-site-dr-preflight.py",
    "scripts/nexolab-site-dr-fixture-harness.py",
    "scripts/nexolab-site-dr-capture-handoff.py",
    "scripts/verify-host-container-runtime-package-policy.py",
    "scripts/tests/test_host_container_runtime_package_policy.py",
    "scripts/nexolab-dr-readonly-health.py",
    "scripts/serve-prometheus-textfile.py",
    "scripts/tests/test_lan_monitor_offline_payload.py",
    "tests/test_ci_dr_readonly_health.py",
    "tests/test_ci_site_dr_capture_handoff.py",
    "tests/test_ci_site_dr_fixture_harness.py",
    "tests/test_ci_site_dr_preflight.py",
    "tests/test_ci_site_dr_inventory_v2.py",
    "scripts/generate-offline-bundle-manifest.py",
    "scripts/install-offline-bundle.sh",
    "scripts/offline-bundle-smoke.sh",
    "scripts/verify-offline-bundle.py",
    "scripts/offline_image_archive.py",
    "scripts/reissue-offline-bundle.py",
    "scripts/tests/test_offline_image_identity.py",
    "scripts/verify-offline-volume-preservation.sh",
    "docs/operations/offline-installation.md",
    ".github/workflows/offline-bundle.yml",
    "scripts/classify-ci-impact.py",
)

CONTAINER_SUPPLY_CHAIN_TEST_PATHS = {
    "tests/test_container_supply_chain_policy.py",
    "tests/test_container_vulnerability_policy.py",
    "tests/test_container_release_manifest.py",
    "tests/test_container_release_aggregate.py",
    "tests/test_central_object_storage_image_contract.py",
    "tests/test_object_storage_supply_contract.py",
}

INSPECTION_SECURITY_PATTERNS = (
    "scripts/inspection/**",
    "tests/test_opera_tailscale_inspection.py",
)

FRONTEND_RELEASE_TOOLING_PATHS = {
    "scripts/deploy-complete-partial-frontends.py",
    "scripts/tests/test_deploy_complete_partial_frontends.py",
    "scripts/lib/protected-frontend-release.sh",
    "scripts/nexolab-protected-frontend.py",
    "scripts/nexolab-protected-package.py",
    "scripts/tests/test_protected_frontend_release.py",
    "scripts/tests/test_protected_package.py",
    "scripts/build-frontend-release-artifact.sh",
    "scripts/tests/test_raspberry_pi_frontend_release.py",
}

VERSION_MANAGER_TOOLING_PATHS = {
    "scripts/verify-host-container-runtime-package-policy.py",
    "scripts/tests/test_host_container_runtime_package_policy.py",
    "scripts/reconcile-failed-packaged-update.py",
    "scripts/tests/test_reconcile_failed_packaged_update.py",
    "scripts/prepare-version-update-lock.py",
    "scripts/tests/test_prepare_version_update_lock.py",
    "scripts/device-agent-startup-gate.py",
    "scripts/tests/test_device_agent_startup_gate.py",
    "scripts/nexolab-version-manager.py",
    "scripts/tests/test_nexolab_version_manager.py",
    "scripts/lib/postgresql-backup-client.sh",
    "scripts/nexolab-safe-pg-incident-backup.sh",
    "scripts/tests/test_nexolab_incident_pg_backup.py",
    "scripts/tests/test_nexolab_postgresql_backup.py",
    "scripts/tests/version-management-contract.sh",
    "scripts/install-offline-bundle.sh",
    "scripts/tests/test_packaged_object_storage_network.py",
    "scripts/verify-packaged-object-storage-network.py",
    # Fail-closed LAN/bridge overlap acceptance: no site mutation.
    "scripts/verify-standalone-offline-raspberry-pi.sh",
    "scripts/tests/standalone-offline-runtime-contract.sh",
}

DEPLOYMENT_RUNTIME_CONTRACT_TEST_PATHS = {
    "scripts/tests/test_central_smoke_auth_contract.py",
}

DISASTER_RECOVERY_TOOLING_PATHS = {
    "scripts/nexolab-offline-backup-preflight.py",
    "scripts/tests/test_nexolab_offline_backup_preflight.py",
    "scripts/run-disaster-recovery-acceptance.sh",
    "tests/test_disaster_recovery_assets.py",
    "scripts/validate-site-dr-inventory-v2.py",
    "scripts/nexolab-site-dr-preflight.py",
    "scripts/nexolab-site-dr-fixture-harness.py",
    "scripts/nexolab-site-dr-capture-handoff.py",
    "scripts/nexolab-dr-readonly-health.py",
    "tests/test_ci_dr_readonly_health.py",
    "tests/test_ci_site_dr_capture_handoff.py",
    "tests/test_ci_site_dr_fixture_harness.py",
    "tests/test_ci_site_dr_preflight.py",
    "tests/test_ci_site_dr_inventory_v2.py",
    # #1630 scheduled encrypted backup: source-only tooling, synthetic tests,
    # executed by the Disaster Recovery Acceptance workflow. No site mutation.
    "scripts/nexolab-dr-stream.py",
    "scripts/nexolab-dr-scheduled-backup.py",
    "tests/test_nexolab_dr_stream.py",
    "tests/test_nexolab_dr_scheduled_backup.py",
    "tests/test_nexolab_dr_backup_review_fixes.py",
    # #1631 verified off-device copy with custody receipt: source-only tooling,
    # synthetic tests run by the Core `unittest discover -p 'test_ci_*.py'` step.
    "scripts/nexolab-dr-offdevice-copy.py",
    "tests/test_ci_dr_offdevice_copy.py",
    # #1786 DR-A site activation: read-only site config renderer (docker inspect only); synthetic tests
    # run by the Core `unittest discover -p 'test_ci_*.py'` step. No site mutation.
    "scripts/nexolab-dr-site-config.py",
    "tests/test_ci_dr_site_config.py",
    # #1632 isolated restore + verification receipt: source-only tooling (never run against
    # production); synthetic tests run by the Core `unittest discover -p 'test_ci_*.py'` step.
    # The rehearsal driver is an opt-in, Docker-only local script with synthetic data.
    "scripts/nexolab-dr-isolated-restore.py",
    "scripts/nexolab-dr-isolated-restore-rehearsal.py",
    "tests/test_ci_dr_isolated_restore.py",
    # #1632 health integration: the read-only health gate consumes a verified restore receipt.
    "tests/test_ci_dr_health_restore_receipt.py",
    # #2360 Backup Lite runner: capture, stream authentication, same-host restore check (#1632
    # mode=local) and verified retention. Source-only, owner-installed; synthetic tests run by the
    # Core `unittest discover -p 'test_ci_*.py'` step. No site mutation.
    "scripts/nexolab-backup-lite.py",
    "tests/test_ci_backup_lite.py",
    # #1630 object-metadata fix: user.* xattrs (VersityGW ETag/Content-Type) through backup and
    # restore; synthetic tests run by the Core `unittest discover -p 'test_ci_*.py'` step.
    "tests/test_ci_dr_object_metadata_xattrs.py",
    # Volume tar contract shared by leaf A (directory snapshots) and the isolated restore extract;
    # executed by the Disaster Recovery Acceptance workflow (pytest tests/test_nexolab_volume_archive.py).
    "scripts/nexolab-volume-archive.py",
    "tests/test_nexolab_volume_archive.py",
}

OBJECT_STORAGE_RUNTIME_PATHS = {
    "scripts/generate-offline-bundle-manifest.py",
    "scripts/offline_image_archive.py",
    "scripts/reissue-offline-bundle.py",
    "scripts/tests/test_offline_image_identity.py",
    "scripts/object-storage-s3.py",
    "scripts/offline-bundle-smoke.sh",
    "scripts/run-disaster-recovery-browser.sh",
    "scripts/run-refrigeration-browser-acceptance.sh",
    "scripts/verify-offline-bundle.py",
    "scripts/verify-offline-volume-preservation.sh",
}

RS485_ACQUISITION_PATHS = {
    "config/edge/rs485-device-registry.yaml",
    "scripts/run-acquisition-scale-acceptance.py",
}

RS485_ACQUISITION_PATTERNS = (
    "tools/rs485_discovery/**",
)

ISOLATED_ACCEPTANCE_TOOL_PATHS = {
    # Explicit standalone read-only verification tools: no product runtime, API,
    # hardware or packaging changes. All other unregistered scripts fail closed.
    "scripts/energy-history-export-benchmark.py",
    "scripts/check-frontend-entrypoint-parity.py",
    "scripts/tests/test_frontend_entrypoint_parity.py",
    # #2280 (AI-03): local model benchmark; loopback llama.cpp only, read-only health probes, no product runtime
    "scripts/ai-lite-benchmark.py",
    "scripts/ai-lite-benchmark-pi.sh",
}

COMMITTED_RECEIPT_WORKFLOW = "Committed Receipt Acceptance"

# #1762 slice 3: the disposable committed-receipt end-to-end acceptance
# harness (Docker-only, synthetic identities, simulator acquisition).
COMMITTED_RECEIPT_ACCEPTANCE_TOOL_PATHS = {
    "scripts/run-committed-receipt-acceptance.sh",
}

# Receipt runtime, receipt identity provisioning and the harness itself.
# Every pattern is also a pull_request path filter of
# .github/workflows/committed-receipt-acceptance.yml, so requiring the
# workflow can never wait for a run that was not triggered.
COMMITTED_RECEIPT_ACCEPTANCE_PATTERNS = (
    "services/telemetry-service/app/committed_receipt_*.py",
    "services/telemetry-service/bin/nexolab-dynsec-admin",
    "services/device-agent/committed_receipt_mode.py",
    "services/device-agent/receipt_retention.py",
    "services/device-agent/receipt_replay.py",
    "services/device-agent/durable_receipt_v1.py",
    "infrastructure/mqtt/dynamic-security/dynsec-admin.sh",
    "infrastructure/compose/compose.committed-receipt-acceptance.yaml",
    "scripts/run-committed-receipt-acceptance.sh",
    ".github/workflows/committed-receipt-acceptance.yml",
)

CI_GOVERNANCE_PATHS = {
    "PROJECT_PROFILE.yaml",
    "AGENTS.md",
    "docs/AI_DEVELOPMENT_OPERATING_STANDARD.md",
    "scripts/classify-ci-impact.py",
    # #2359 ADR 0014 release-gate classifier (read-only; release planning, no runtime surface)
    "scripts/classify-release-gate.py",
    "scripts/validate-project-state.py",
    "scripts/project-state.py",
    "scripts/verify-pr-workflow-matrix.py",
    "scripts/prepare-clean-verification-worktree.sh",
    "scripts/verify-local-candidate.py",
    # #1794 development-session memory guard (read-only; dev tooling, no runtime surface)
    "scripts/dev-resource-guard.py",
    "tests/test_ci_dev_resource_guard.py",
    "tests/test_ci_change_impact.py",
    "tests/test_ci_project_state_validation.py",
    "tests/test_ci_project_state_v2.py",
    "tests/test_ci_workflow_matrix.py",
}


def _matches(path: str, patterns: Iterable[str]) -> bool:
    return any(fnmatch.fnmatchcase(path, pattern) for pattern in patterns)


def _is_docs(path: str) -> bool:
    return path in ROOT_DOCS or path.startswith("docs/")

def _is_rs485_register_map(path: str) -> bool:
    parts = PurePosixPath(path).parts
    return (
        len(parts) == 3
        and parts[:2] == ("config", "edge")
        and parts[2].endswith("-register-map.yaml")
    )


def _is_rs485_readonly_profile(path: str) -> bool:
    parts = PurePosixPath(path).parts
    return (
        len(parts) == 3
        and parts[:2] == ("config", "edge")
        and parts[2].endswith("-readonly-profile.yaml")
    )


def _is_rs485_acquisition_path(path: str) -> bool:
    return (
        path in RS485_ACQUISITION_PATHS
        or _is_rs485_register_map(path)
        or _is_rs485_readonly_profile(path)
        or _matches(path, RS485_ACQUISITION_PATTERNS)
    )


def _verification_for_paths(
    normalized: list[str],
    *,
    state_only: bool,
    fail_closed: bool,
) -> dict[str, object]:
    if state_only:
        return {
            "dashboard_mode": "none",
            "dashboard_test_match": None,
            "offline_bundle": False,
            "refrigeration_browser": False,
            "required_external_workflows": [],
        }

    offline_bundle = fail_closed or any(
        path in OFFLINE_EXTERNAL_DEPENDENCY_PATHS for path in normalized
    ) or any(_matches(path, OFFLINE_BUNDLE_PATTERNS) for path in normalized)
    refrigeration_dependency = any(
        path in {"package.json", "package-lock.json", "playwright.production.config.ts"}
        for path in normalized
    )
    refrigeration_browser = (
        fail_closed
        or refrigeration_dependency
        or any(_matches(path, REFRIGERATION_PATTERNS) for path in normalized)
    )

    shared_dashboard = fail_closed or any(
        path in DASHBOARD_EXTERNAL_TOOLCHAIN_PATHS for path in normalized
    ) or any(_matches(path, DASHBOARD_SHARED_PATTERNS) for path in normalized)
    focused_domains = []
    for name, (patterns, test_match) in DASHBOARD_FOCUSED_DOMAINS.items():
        if any(_matches(path, patterns) for path in normalized):
            focused_domains.append((name, test_match))

    if shared_dashboard or len(focused_domains) > 1:
        dashboard_mode = "full"
        dashboard_test_match = None
    elif len(focused_domains) == 1:
        dashboard_mode = "focused"
        dashboard_test_match = focused_domains[0][1]
    else:
        dashboard_mode = "none"
        dashboard_test_match = None

    telegram_gateway = any(_matches(path, TELEGRAM_GATEWAY_PATTERNS) for path in normalized)
    container_supply_chain = any(
        _matches(
            path,
            (
                "services/telegram-gateway/**",
                "security/container-images.json",
                "infrastructure/object-storage/**",
                ".github/workflows/container-supply-chain.yml",
            ),
        )
        for path in normalized
    )
    edge_image = any(
        path == "config/edge/rs485-device-registry.yaml"
        or _is_rs485_register_map(path)
        or _is_rs485_readonly_profile(path)
        for path in normalized
    )
    acquisition_scale = "scripts/run-acquisition-scale-acceptance.py" in normalized
    rs485_tools = any(_matches(path, RS485_ACQUISITION_PATTERNS) for path in normalized)
    committed_receipt = any(
        _matches(path, COMMITTED_RECEIPT_ACCEPTANCE_PATTERNS) for path in normalized
    )

    required = []
    if dashboard_mode != "none":
        required.append(AUTHENTICATED_DASHBOARD_WORKFLOW)
    if offline_bundle:
        required.append(OFFLINE_BUNDLE_WORKFLOW)
    if refrigeration_browser:
        required.append(REFRIGERATION_BROWSER_WORKFLOW)
    if telegram_gateway:
        required.append(TELEGRAM_GATEWAY_WORKFLOW)
    if container_supply_chain:
        required.append(CONTAINER_SUPPLY_CHAIN_WORKFLOW)
    if edge_image:
        required.append(EDGE_IMAGE_WORKFLOW)
    if acquisition_scale:
        required.append(ACQUISITION_SCALE_WORKFLOW)
    if rs485_tools:
        required.append(RS485_TOOLS_WORKFLOW)
    if committed_receipt:
        required.append(COMMITTED_RECEIPT_WORKFLOW)

    return {
        "dashboard_mode": dashboard_mode,
        "dashboard_test_match": dashboard_test_match,
        "offline_bundle": offline_bundle,
        "refrigeration_browser": refrigeration_browser,
        "required_external_workflows": required,
    }


def classify(paths: Iterable[str]) -> dict[str, object]:
    normalized = sorted({PurePosixPath(path.strip()).as_posix() for path in paths if path.strip()})
    if not normalized:
        result = {
            "files": [],
            "classes": ["cross_surface_or_unknown"],
            "state_only": False,
            "docs_only": False,
            "needs_full_quality": True,
            "fail_closed": True,
        }
        result["verification"] = _verification_for_paths([], state_only=False, fail_closed=True)
        return result

    path_set = set(normalized)
    state_only = path_set <= STATE_PATHS
    docs_only = all(_is_docs(path) for path in normalized) and not state_only

    if state_only:
        result = {
            "files": normalized,
            "classes": ["state_only"],
            "state_only": True,
            "docs_only": False,
            "needs_full_quality": False,
            "fail_closed": False,
        }
        result["verification"] = _verification_for_paths(normalized, state_only=True, fail_closed=False)
        return result

    if docs_only:
        # Markdown formatting is still enforced by the repository Prettier gate.
        # Until a dependency-free formatter with equivalent semantics exists, docs
        # remain on the full quality lane rather than silently weakening formatting.
        result = {
            "files": normalized,
            "classes": ["docs_only"],
            "state_only": False,
            "docs_only": True,
            "needs_full_quality": True,
            "fail_closed": False,
        }
        result["verification"] = _verification_for_paths(normalized, state_only=False, fail_closed=False)
        return result

    classes: set[str] = set()
    unknown: list[str] = []

    for path in normalized:
        matched = False

        if path in ISOLATED_ACCEPTANCE_TOOL_PATHS:
            classes.add("verification_tooling")
            matched = True

        if path in COMMITTED_RECEIPT_ACCEPTANCE_TOOL_PATHS:
            classes.add("verification_tooling")
            matched = True

        if (
            path in CI_GOVERNANCE_PATHS
            or path.startswith(".github/")
            or path.startswith("tests/test_ci_")
        ):
            classes.add("ci_governance")
            matched = True

        if path in DEPENDENCY_TOOLCHAIN_PATHS:
            classes.add("dependency_toolchain")
            matched = True

        if path in BROWSER_ACCEPTANCE_TOOLING_PATHS:
            classes.add("frontend")
            matched = True

        if path.startswith("src/") or path.startswith("e2e/") or path.startswith("public/"):
            classes.add("frontend")
            matched = True

        if (
            path.startswith("services/telemetry-service/")
            or path.startswith("services/telegram-gateway/")
            or path.startswith("contracts/")
        ):
            classes.add("backend")
            matched = True

        if path == "tests/test_ci_durable_receipt_protocol.py":
            # Exact contract fixture: no deployed runtime or publisher.
            classes.add("backend")
            matched = True

        if _matches(path, TELEGRAM_CROSS_CONTRACT_TEST_PATTERNS):
            # Cross-contract tests exercise both the browser envelope and the
            # Telegram gateway fixture boundary. Keep the pattern narrow so
            # unrelated root tests continue to fail closed.
            classes.update({"frontend", "backend"})
            matched = True

        if path.startswith("services/telemetry-service/migrations/"):
            classes.add("database_migration")
            matched = True

        if (
            path.startswith("services/device-agent/")
            or path.startswith("config/device-profiles/")
            or _is_rs485_acquisition_path(path)
        ):
            classes.add("device_agent")
            matched = True

        if path in FRONTEND_RELEASE_TOOLING_PATHS:
            classes.add("deployment_runtime")
            matched = True

        if path in VERSION_MANAGER_TOOLING_PATHS:
            classes.add("deployment_runtime")
            matched = True

        if path in DEPLOYMENT_RUNTIME_CONTRACT_TEST_PATHS:
            classes.add("deployment_runtime")
            matched = True

        if path in DISASTER_RECOVERY_TOOLING_PATHS:
            classes.add("deployment_runtime")
            matched = True

        if path in OBJECT_STORAGE_RUNTIME_PATHS:
            classes.add("deployment_runtime")
            matched = True

        if path == "scripts/tests/test_lan_monitor_offline_payload.py":
            # Exact opt-in sealed offline bundle asset contract test.
            # Keep all other unclassified scripts fail-closed.
            classes.add("deployment_runtime")
            matched = True

        if path == "scripts/serve-prometheus-textfile.py":
            # Exact pre-existing local metrics exporter: offline runtime,
            # not a generic exception for new scripts.
            classes.add("deployment_runtime")
            matched = True


        if (
            path.startswith("infrastructure/")
            or path.startswith("runtime/")
            or _matches(
                path,
                (
                    "scripts/deploy*",
                    "scripts/*deploy*",
                    "scripts/build-offline-bundle.sh",
                    "scripts/*runtime*",
                    "scripts/rebaseline-device-agent-recovery.py",
                    "scripts/tests/test_rebaseline_device_agent_recovery.py",
                    "scripts/tests/test_ssd_root_mountpoint_contract.py",
                    "scripts/tests/test_remote_admin_reliability.py",
                    "scripts/*raspberry-pi*",
                ),
            )
        ):
            classes.add("deployment_runtime")
            matched = True

        if _matches(path, INSPECTION_SECURITY_PATTERNS):
            classes.add("security_tooling")
            matched = True

        if (
            path.startswith("security/")
            or path in CONTAINER_SUPPLY_CHAIN_TEST_PATHS
            or "Dockerfile" in path
            or _matches(path, ("scripts/*supply-chain*", "scripts/*security*", "scripts/*vulnerability*"))
        ):
            classes.add("security_supply_chain")
            matched = True

        # Documentation accompanying a product/engineering change is supporting
        # scope; the substantive changed paths determine the required verification.
        if _is_docs(path):
            matched = True

        # Canonical state files can accompany a product PR without broadening it.
        if path in STATE_PATHS:
            matched = True

        # Generic tests/scripts/config are deliberately fail-closed unless matched
        # above. New verification-sensitive paths therefore cannot receive a lighter
        # lane accidentally.
        if not matched:
            unknown.append(path)

    if unknown:
        classes.add("cross_surface_or_unknown")

    if len({c for c in classes if c != "cross_surface_or_unknown"}) > 1:
        classes.add("cross_surface_or_unknown")

    result = {
        "files": normalized,
        "classes": sorted(classes) or ["cross_surface_or_unknown"],
        "state_only": False,
        "docs_only": False,
        "needs_full_quality": True,
        "fail_closed": bool(unknown),
        "unknown_files": unknown,
    }
    result["verification"] = _verification_for_paths(
        normalized,
        state_only=False,
        fail_closed=bool(unknown),
    )
    return result


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("files", nargs="*", help="Changed repository paths")
    parser.add_argument("--files-file", help="Newline-delimited changed paths")
    parser.add_argument("--github-output", help="Optional GitHub Actions output file")
    args = parser.parse_args()

    files = list(args.files)
    if args.files_file:
        with open(args.files_file, encoding="utf-8") as handle:
            files.extend(line.rstrip("\n") for line in handle)

    result = classify(files)
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))

    if args.github_output:
        verification = result["verification"]
        with open(args.github_output, "a", encoding="utf-8") as handle:
            handle.write(f"classes={json.dumps(result['classes'], separators=(',', ':'))}\n")
            handle.write(f"state_only={str(result['state_only']).lower()}\n")
            handle.write(f"docs_only={str(result['docs_only']).lower()}\n")
            handle.write(f"needs_full_quality={str(result['needs_full_quality']).lower()}\n")
            handle.write(f"fail_closed={str(result['fail_closed']).lower()}\n")
            handle.write(f"dashboard_mode={verification['dashboard_mode']}\n")
            handle.write(f"dashboard_test_match={verification['dashboard_test_match'] or ''}\n")
            handle.write(f"offline_bundle={str(verification['offline_bundle']).lower()}\n")
            handle.write(f"refrigeration_browser={str(verification['refrigeration_browser']).lower()}\n")
            handle.write(
                "required_external_workflows="
                + json.dumps(verification["required_external_workflows"], separators=(",", ":"))
                + "\n"
            )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
