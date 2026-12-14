from __future__ import annotations

import importlib.util
import unittest
from fnmatch import fnmatchcase
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MODULE_PATH = ROOT / "scripts" / "classify-ci-impact.py"
SPEC = importlib.util.spec_from_file_location("classify_ci_impact", MODULE_PATH)
assert SPEC and SPEC.loader
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)
classify = MODULE.classify


class ChangeImpactClassifierTests(unittest.TestCase):
    def test_durable_receipt_contract_registers_ci_policy_and_backend(self) -> None:
        # Contract-only schema/validator requires no live publisher or DB migration.
        paths = [
            "contracts/durable_receipt_v1.py",
            "contracts/telemetry-durable-receipt.v1.schema.json",
            "tests/test_ci_durable_receipt_protocol.py",
        ]
        result = classify(paths)
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertEqual(result["classes"], ["backend", "ci_governance", "cross_surface_or_unknown"])
        self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_offline_identity_and_reissue_helpers_require_real_offline_gate(self) -> None:
        for path in ('scripts/generate-offline-bundle-manifest.py', 'scripts/offline_image_archive.py', 'scripts/reissue-offline-bundle.py',
                     'scripts/tests/test_offline_image_identity.py'):
            result = classify([path])
            self.assertFalse(result['fail_closed'])
            self.assertIn('deployment_runtime', result['classes'])
            self.assertTrue(result['verification']['offline_bundle'])

    def test_offline_backup_readonly_preflight_is_known_dr_and_triggers_offline_bundle(self) -> None:
        source = "scripts/nexolab-offline-backup-preflight.py"
        test = "scripts/tests/test_nexolab_offline_backup_preflight.py"
        for path in (source, test):
            with self.subTest(path=path):
                result = classify([path])
                self.assertFalse(result["fail_closed"])
                self.assertEqual(result["unknown_files"], [])
                self.assertEqual(result["classes"], ["deployment_runtime"])
                self.assertEqual(
                    result["verification"]["required_external_workflows"],
                    ["Offline Bundle"],
                )

        paths = [
            source, test,
            "docs/operations/offline-backup-preflight-1460.md",
            ".project/ACTIVE_SPRINT.json",
        ]
        combined = classify(paths)
        self.assertFalse(combined["fail_closed"])
        self.assertEqual(
            combined["verification"]["required_external_workflows"],
            ["Offline Bundle"],
        )

        # A change to the classifier itself intentionally requires the
        # broader external lanes; verify those workflows register via their
        # existing classifier path trigger, never suppress the merge gate.
        classifier_change = classify([*paths, "scripts/classify-ci-impact.py"])
        self.assertFalse(classifier_change["fail_closed"])
        self.assertEqual(
            set(classifier_change["verification"]["required_external_workflows"]),
            {
                "Offline Bundle", "Authenticated Dashboard Acceptance",
                "Refrigeration Browser Acceptance",
            },
        )
        offline_workflow = (ROOT / ".github/workflows/offline-bundle.yml").read_text(
            encoding="utf-8"
        )
        offline_triggers = offline_workflow.split("  pull_request:", 1)[1].split(
            "  workflow_dispatch:", 1
        )[0]
        for path in (source, test):
            self.assertIn(f'      - "{path}"', offline_triggers)
        for workflow_file in (
            "authenticated-dashboard-acceptance.yml",
            "refrigeration-browser-acceptance.yml",
        ):
            other = (ROOT / ".github/workflows" / workflow_file).read_text(
                encoding="utf-8"
            )
            self.assertIn('      - "scripts/classify-ci-impact.py"', other)

    def test_incident_pg_backup_helpers_require_offline_bundle_not_unknown_broadening(self) -> None:
        result = classify([
            "scripts/nexolab-safe-pg-incident-backup.sh",
            "scripts/tests/test_nexolab_incident_pg_backup.py",
            "docs/operations/incident-postgresql-backup-1428.md",
        ])
        self.assertEqual(result["classes"], ["deployment_runtime"])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertEqual(
            result["verification"]["required_external_workflows"],
            ["Offline Bundle"],
        )

    def test_incident_pg_backup_paths_trigger_offline_workflow(self) -> None:
        workflow = (ROOT / ".github/workflows/offline-bundle.yml").read_text(encoding="utf-8")
        trigger = workflow.split("  pull_request:", 1)[1].split("  workflow_dispatch:", 1)[0]
        for path in (
            "scripts/nexolab-safe-pg-incident-backup.sh",
            "scripts/tests/test_nexolab_incident_pg_backup.py",
            "docs/operations/incident-postgresql-backup-1428.md",
        ):
            with self.subTest(path=path):
                self.assertIn(f'      - "{path}"', trigger)

    def test_host_docker_packagekit_guard_is_offline_routed(self) -> None:
        paths = [
            "scripts/verify-host-container-runtime-package-policy.py",
            "scripts/tests/test_host_container_runtime_package_policy.py",
        ]
        result = classify(paths)
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertIn("deployment_runtime", result["classes"])
        self.assertEqual(result["verification"]["required_external_workflows"], ["Offline Bundle"])
        workflow = (ROOT / ".github/workflows/offline-bundle.yml").read_text(encoding="utf-8")
        triggers = workflow.split("  pull_request:", 1)[1].split("  workflow_dispatch:", 1)[0]
        for path in paths:
            with self.subTest(path=path):
                self.assertIn(f'      - "{path}"', triggers)

    def test_scheduled_encrypted_backup_is_dr_routed_without_unknown_paths(self) -> None:
        paths = [
            "scripts/nexolab-dr-stream.py",
            "scripts/nexolab-dr-scheduled-backup.py",
            "tests/test_nexolab_dr_stream.py",
            "tests/test_nexolab_dr_scheduled_backup.py",
            "tests/test_nexolab_dr_backup_review_fixes.py",
            "infrastructure/systemd/nexolab-dr-backup.service",
            "infrastructure/systemd/nexolab-dr-backup.timer",
            "infrastructure/systemd/nexolab-dr-backup.example.json",
        ]
        result = classify(paths)
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertIn("deployment_runtime", result["classes"])
        workflow = (ROOT / ".github/workflows/disaster-recovery-acceptance.yml").read_text(encoding="utf-8")
        triggers = workflow.split("  pull_request:", 1)[1].split("  push:", 1)[0]
        for path in paths[:5]:
            with self.subTest(path=path):
                self.assertIn(f'      - "{path}"', triggers)

    def test_dr_readonly_health_monitor_is_offline_routed(self) -> None:
        paths = [
            "scripts/nexolab-dr-readonly-health.py",
            "tests/test_ci_dr_readonly_health.py",
        ]
        result = classify(paths)
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertIn("deployment_runtime", result["classes"])
        self.assertEqual(result["verification"]["required_external_workflows"], ["Offline Bundle"])
        workflow = (ROOT / ".github/workflows/offline-bundle.yml").read_text(encoding="utf-8")
        triggers = workflow.split("  pull_request:", 1)[1].split("  workflow_dispatch:", 1)[0]
        for path in paths:
            with self.subTest(path=path):
                self.assertIn(f'      - "{path}"', triggers)

    def test_dr_site_config_renderer_is_dr_routed_without_unknown_paths(self) -> None:
        result = classify(["scripts/nexolab-dr-site-config.py", "tests/test_ci_dr_site_config.py",
                           "docs/operations/dr-site-activation-1428.md"])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertIn("deployment_runtime", result["classes"])

    def test_dev_resource_guard_is_governance_routed_without_unknown_paths(self) -> None:
        result = classify(["scripts/dev-resource-guard.py", "tests/test_ci_dev_resource_guard.py",
                           "docs/operations/dev-session-memory.md"])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])

    def test_dr_offdevice_copy_is_dr_routed_without_unknown_paths(self) -> None:
        paths = [
            "scripts/nexolab-dr-offdevice-copy.py",
            "tests/test_ci_dr_offdevice_copy.py",
            "docs/operations/dr-offdevice-copy-1631.md",
        ]
        result = classify(paths)
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertIn("deployment_runtime", result["classes"])

    def test_dr_isolated_restore_is_dr_routed_without_unknown_paths(self) -> None:
        paths = [
            "scripts/nexolab-dr-isolated-restore.py",
            "scripts/nexolab-dr-isolated-restore-rehearsal.py",
            "tests/test_ci_dr_isolated_restore.py",
            "docs/operations/dr-isolated-restore-1632.md",
            "tests/test_ci_dr_health_restore_receipt.py",
            "docs/operations/dr-readonly-backup-health-1441.md",
        ]
        result = classify(paths)
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertIn("deployment_runtime", result["classes"])

    def test_backup_lite_runner_is_dr_routed_without_unknown_paths(self) -> None:
        paths = [
            "scripts/nexolab-backup-lite.py",
            "tests/test_ci_backup_lite.py",
            "scripts/nexolab-dr-isolated-restore.py",
            "tests/test_ci_dr_isolated_restore.py",
            "infrastructure/systemd/nexolab-backup-lite.service",
            "infrastructure/systemd/nexolab-backup-lite.timer",
            "infrastructure/systemd/nexolab-backup-lite.example.json",
            "docs/operations/backup-lite.md",
            "docs/operations/backup-lite/package-files.txt",
            "docs/operations/backup-lite/20-offdevice-copy.conf",
        ]
        result = classify(paths)
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertIn("deployment_runtime", result["classes"])

    def test_dr_object_metadata_xattr_fix_is_dr_routed_without_unknown_paths(self) -> None:
        paths = [
            "scripts/nexolab-volume-archive.py",
            "scripts/nexolab-dr-scheduled-backup.py",
            "scripts/nexolab-dr-isolated-restore.py",
            "scripts/nexolab-dr-isolated-restore-rehearsal.py",
            "tests/test_ci_dr_object_metadata_xattrs.py",
            "docs/operations/dr-scheduled-backup-1630.md",
            "docs/operations/dr-isolated-restore-1632.md",
        ]
        result = classify(paths)
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertIn("deployment_runtime", result["classes"])

    def test_local_textfile_exporter_is_known_offline_workflow_tool(self) -> None:
        path = "scripts/serve-prometheus-textfile.py"
        result = classify([path])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertIn("deployment_runtime", result["classes"])
        self.assertEqual(
            result["verification"]["required_external_workflows"],
            ["Offline Bundle"],
        )
        workflow = (ROOT / ".github/workflows/offline-bundle.yml").read_text(
            encoding="utf-8"
        )
        trigger = workflow.split("  pull_request:", 1)[1].split(
            "  workflow_dispatch:", 1
        )[0]
        self.assertIn('      - "scripts/serve-prometheus-textfile.py"', trigger)
        # Other unknown scripts must still trigger fail-closed routing.
        unknown = classify(["scripts/unregistered-new-external-agent.py"])
        self.assertTrue(unknown["fail_closed"])

    def test_exact_lan_monitor_offline_payload_is_known_and_bundle_required(self) -> None:
        path = "scripts/tests/test_lan_monitor_offline_payload.py"
        result = classify([path])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertIn("deployment_runtime", result["classes"])
        self.assertEqual(result["verification"]["required_external_workflows"], ["Offline Bundle"])
        workflow = (ROOT / ".github/workflows/offline-bundle.yml").read_text(encoding="utf-8")
        trigger = workflow.split("  pull_request:", 1)[1].split("  workflow_dispatch:", 1)[0]
        self.assertIn('      - "' + path + '"', trigger)
        unknown = classify(["scripts/unregistered-new-external-agent.py"])
        self.assertTrue(unknown["fail_closed"])

    def test_site_capture_handoff_is_offline_routed(self) -> None:
        paths = [
            "scripts/nexolab-site-dr-capture-handoff.py",
            "tests/test_ci_site_dr_capture_handoff.py",
        ]
        result = classify(paths)
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertIn("deployment_runtime", result["classes"])
        self.assertEqual(result["verification"]["required_external_workflows"], ["Offline Bundle"])
        workflow = (ROOT / ".github/workflows/offline-bundle.yml").read_text(encoding="utf-8")
        triggers = workflow.split("  pull_request:", 1)[1].split("  workflow_dispatch:", 1)[0]
        for path in paths:
            with self.subTest(path=path):
                self.assertIn(f'      - "{path}"', triggers)

    def test_dr_synthetic_harness_is_deterministically_offline_routed(self) -> None:
        paths = [
            "scripts/nexolab-site-dr-fixture-harness.py",
            "tests/test_ci_site_dr_fixture_harness.py",
        ]
        result = classify(paths)
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertIn("deployment_runtime", result["classes"])
        self.assertEqual(result["verification"]["required_external_workflows"], ["Offline Bundle"])
        content = (ROOT / ".github/workflows/offline-bundle.yml").read_text(encoding="utf-8")
        triggers = content.split("  pull_request:", 1)[1].split("  workflow_dispatch:", 1)[0]
        for path in paths:
            with self.subTest(path=path):
                self.assertIn(f'      - "{path}"', triggers)

    def test_site_dr_readonly_preflight_requires_offline_bundle(self) -> None:
        paths = [
            "scripts/nexolab-site-dr-preflight.py",
            "tests/test_ci_site_dr_preflight.py",
        ]
        result = classify(paths)
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertIn("deployment_runtime", result["classes"])
        self.assertEqual(result["verification"]["required_external_workflows"], ["Offline Bundle"])
        workflow = (ROOT / ".github/workflows/offline-bundle.yml").read_text(
            encoding="utf-8"
        )
        trigger = workflow.split("  pull_request:", 1)[1].split("  workflow_dispatch:", 1)[0]
        for path in paths:
            with self.subTest(path=path):
                self.assertIn(f'      - "{path}"', trigger)

    def test_site_dr_v2_contract_is_offline_and_ci_routed(self) -> None:
        paths = [
            "scripts/validate-site-dr-inventory-v2.py",
            "tests/test_ci_site_dr_inventory_v2.py",
        ]
        result = classify(paths)
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertIn("deployment_runtime", result["classes"])
        self.assertEqual(
            result["verification"]["required_external_workflows"],
            ["Offline Bundle"],
        )
        workflow = (ROOT / ".github/workflows/offline-bundle.yml").read_text(
            encoding="utf-8"
        )
        trigger = workflow.split("  pull_request:", 1)[1].split(
            "  workflow_dispatch:", 1
        )[0]
        for path in paths:
            with self.subTest(path=path):
                self.assertIn(f'      - "{path}"', trigger)

    def test_state_only_is_lightweight(self) -> None:
        result = classify(
            [
                ".project/CURRENT_STATE.md",
                ".project/ACTIVE_SPRINT.json",
                ".project/BLOCKERS.md",
                ".project/LAST_CHECKPOINT.json",
            ]
        )
        self.assertEqual(result["classes"], ["state_only"])
        self.assertTrue(result["state_only"])
        self.assertFalse(result["needs_full_quality"])
        self.assertFalse(result["fail_closed"])

    def test_docs_only_keeps_full_formatting_quality(self) -> None:
        result = classify(["docs/operations/runbook.md", "README.md"])
        self.assertEqual(result["classes"], ["docs_only"])
        self.assertTrue(result["docs_only"])
        self.assertTrue(result["needs_full_quality"])
        self.assertFalse(result["fail_closed"])

    def test_frontend_requires_full_quality(self) -> None:
        result = classify(["src/features/live/export.ts"])
        self.assertIn("frontend", result["classes"])
        self.assertTrue(result["needs_full_quality"])

    def test_backend_and_migration_are_multi_class(self) -> None:
        result = classify(
            [
                "services/telemetry-service/app/main.py",
                "services/telemetry-service/migrations/versions/example.py",
            ]
        )
        self.assertIn("backend", result["classes"])
        self.assertIn("database_migration", result["classes"])
        self.assertIn("cross_surface_or_unknown", result["classes"])
        self.assertTrue(result["needs_full_quality"])
        self.assertFalse(result["fail_closed"])

    def test_frontend_release_parity_tools_get_full_core_without_false_external_gates(self) -> None:
        paths = [
            "scripts/check-frontend-entrypoint-parity.py",
            "scripts/tests/test_frontend_entrypoint_parity.py",
            "docs/operations/nexolab-unified-operator-release-parity.md",
            ".project/CURRENT_STATE.md",
            ".project/ACTIVE_SPRINT.json",
            ".project/BLOCKERS.md",
            ".project/LAST_CHECKPOINT.json",
        ]
        result = classify(paths)
        self.assertEqual(result["classes"], ["verification_tooling"])
        self.assertEqual(result["unknown_files"], [])
        self.assertFalse(result["fail_closed"])
        self.assertTrue(result["needs_full_quality"])
        self.assertFalse(result["state_only"])
        self.assertEqual(result["verification"]["required_external_workflows"], [])
        # Docs still trigger their own actual Telemetry workflow on GitHub;
        # the merge gate must wait for every workflow that *did* run.

    def test_frontend_parity_allowlist_does_not_waive_other_unknown_tools(self) -> None:
        result = classify(["scripts/unregistered-frontend-entrypoint-parity.py"])
        self.assertTrue(result["fail_closed"])
        self.assertIn("scripts/unregistered-frontend-entrypoint-parity.py", result["unknown_files"])
        self.assertEqual(
            result["verification"]["required_external_workflows"],
            ["Authenticated Dashboard Acceptance", "Offline Bundle", "Refrigeration Browser Acceptance"],
        )

    def test_standalone_door_kiosk_changes_register_every_required_browser_and_offline_lane(self) -> None:
        workflows = {
            "Authenticated Dashboard Acceptance": "authenticated-dashboard-acceptance.yml",
            "Offline Bundle": "offline-bundle.yml",
            "Refrigeration Browser Acceptance": "refrigeration-browser-acceptance.yml",
        }
        for name in ("door-kiosk.js", "door-kiosk.test.mjs", "prepare_kiosk.py"):
            path = "tools/iso23953/" + name
            required = classify([path])["verification"]["required_external_workflows"]
            self.assertEqual(set(required), set(workflows))
            for lane in required:
                with self.subTest(path=path, lane=lane):
                    source = (ROOT / ".github/workflows" / workflows[lane]).read_text(encoding="utf-8")
                    trigger = source.split("  pull_request:", 1)[1].split("  workflow_dispatch:", 1)[0]
                    self.assertIn('      - "tools/iso23953/**"', trigger)

    def test_classifier_change_still_triggers_all_matched_specialized_workflows(self) -> None:
        result = classify(["scripts/classify-ci-impact.py"])
        self.assertFalse(result["fail_closed"])
        self.assertTrue(result["needs_full_quality"])
        required = result["verification"]["required_external_workflows"]
        self.assertEqual(
            required,
            ["Authenticated Dashboard Acceptance", "Offline Bundle", "Refrigeration Browser Acceptance"],
        )
        for filename in (
            "authenticated-dashboard-acceptance.yml",
            "offline-bundle.yml",
            "refrigeration-browser-acceptance.yml",
        ):
            workflow = (ROOT / ".github/workflows" / filename).read_text(encoding="utf-8")
            trigger = workflow.split("  pull_request:", 1)[1].split("  workflow_dispatch:", 1)[0]
            self.assertIn('      - "scripts/classify-ci-impact.py"', trigger)

    def test_pi_energy_export_benchmark_is_explicit_verification_only_tool(self) -> None:
        result = classify([
            "scripts/energy-history-export-benchmark.py",
            "docs/audits/energy-history-export-acceptance-1364.md",
            ".project/CURRENT_STATE.md",
            ".project/ACTIVE_SPRINT.json",
            ".project/BLOCKERS.md",
            ".project/LAST_CHECKPOINT.json",
        ])
        self.assertEqual(result["classes"], ["verification_tooling"])
        self.assertEqual(result["unknown_files"], [])
        self.assertFalse(result["fail_closed"])
        self.assertTrue(result["needs_full_quality"])
        self.assertFalse(result["state_only"])
        self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_ai_lite_benchmark_is_explicit_verification_only_tooling(self) -> None:
        """#2280: the local model benchmark is a standalone tool; its workflow is CI governance."""
        result = classify([
            "scripts/ai-lite-benchmark.py",
            "scripts/ai-lite-benchmark-pi.sh",
            "docs/benchmarks/ai-lite/README.md",
            "docs/benchmarks/ai-lite/control-queries.jsonl",
            "docs/benchmarks/ai-lite/candidates.json",
        ])
        self.assertEqual(result["classes"], ["verification_tooling"])
        self.assertEqual(result["unknown_files"], [])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_energy_benchmark_registration_does_not_waive_unknown_script_gates(self) -> None:
        result = classify([
            "scripts/energy-history-export-benchmark.py",
            "scripts/some-future-unknown-benchmark.py",
        ])
        self.assertTrue(result["fail_closed"])
        self.assertIn("scripts/some-future-unknown-benchmark.py", result["unknown_files"])
        self.assertEqual(
            set(result["verification"]["required_external_workflows"]),
            {"Authenticated Dashboard Acceptance", "Offline Bundle", "Refrigeration Browser Acceptance"},
        )

    def test_classifier_amendment_itself_requires_three_external_checks(self) -> None:
        result = classify([
            "scripts/classify-ci-impact.py",
            "tests/test_ci_change_impact.py",
            "scripts/energy-history-export-benchmark.py",
        ])
        self.assertFalse(result["fail_closed"])
        self.assertTrue(result["needs_full_quality"])
        self.assertEqual(
            set(result["verification"]["required_external_workflows"]),
            {"Authenticated Dashboard Acceptance", "Offline Bundle", "Refrigeration Browser Acceptance"},
        )

    def test_repository_recovery_tooling_is_known_deployment_runtime(self) -> None:
        result = classify(["scripts/rebaseline-device-agent-recovery.py"])
        self.assertEqual(result["classes"], ["deployment_runtime"])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_packaged_storage_private_network_probe_routes_offline_bundle(self) -> None:
        paths = [
            "scripts/offline-bundle-smoke.sh",
            "scripts/build-offline-bundle.sh",
            "scripts/verify-packaged-object-storage-network.py",
            "scripts/tests/test_packaged_object_storage_network.py",
            "scripts/tests/standalone-offline-runtime-contract.sh",
            "docs/operations/offline-installation.md",
        ]
        result = classify(paths)
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertEqual(result["classes"], ["deployment_runtime"])
        self.assertEqual(
            result["verification"]["required_external_workflows"],
            ["Offline Bundle"],
        )

    def test_lan_docker_cidr_guard_is_offline_deployment_not_unknown(self) -> None:
        files = [
            "infrastructure/offline/verify-lan-docker-network-isolation.py",
            "infrastructure/offline/tests/test_lan_docker_network_isolation.py",
            "scripts/verify-standalone-offline-raspberry-pi.sh",
            "scripts/tests/standalone-offline-runtime-contract.sh",
        ]
        classification = classify(files)
        self.assertEqual(classification["classes"], ["deployment_runtime"])
        self.assertFalse(classification["fail_closed"])
        self.assertEqual(classification["unknown_files"], [])
        self.assertEqual(
            classification["verification"]["required_external_workflows"],
            ["Offline Bundle"],
        )

    def test_hardware_startup_gate_is_known_deployment_tooling(self) -> None:
        result = classify([
            "scripts/device-agent-startup-gate.py",
            "scripts/tests/test_device_agent_startup_gate.py",
            "scripts/nexolab-version-manager.py",
            "scripts/install-offline-bundle.sh",
            "scripts/build-offline-bundle.sh",
            "infrastructure/compose/compose.hardware.yaml",
        ])
        self.assertEqual(result["classes"], ["deployment_runtime"])
        self.assertEqual(result["unknown_files"], [])
        self.assertFalse(result["fail_closed"])
        self.assertTrue(result["needs_full_quality"])
        self.assertTrue(result["verification"]["offline_bundle"])

    def test_registering_startup_gate_does_not_allow_unknown_script_to_skip_gates(self) -> None:
        result = classify(["scripts/device-agent-startup-gate.py", "scripts/unregistered-new-tool.py"])
        self.assertTrue(result["fail_closed"])
        self.assertIn("scripts/unregistered-new-tool.py", result["unknown_files"])
        self.assertIn("Authenticated Dashboard Acceptance", result["verification"]["required_external_workflows"])

    def test_each_startup_gate_path_requires_and_triggers_offline_bundle(self) -> None:
        workflow = (ROOT / ".github/workflows/offline-bundle.yml").read_text(encoding="utf-8")
        trigger = workflow.split("  pull_request:", 1)[1].split("  workflow_dispatch:", 1)[0]
        patterns = [
            line.strip()[2:].strip('"\'')
            for line in trigger.splitlines()
            if line.strip().startswith("- ")
        ]
        for path in (
            "scripts/device-agent-startup-gate.py",
            "scripts/tests/test_device_agent_startup_gate.py",
        ):
            with self.subTest(path=path):
                result = classify([path])
                self.assertEqual(result["classes"], ["deployment_runtime"])
                self.assertFalse(result["fail_closed"])
                self.assertTrue(result["needs_full_quality"])
                self.assertTrue(result["verification"]["offline_bundle"])
                self.assertIn("Offline Bundle", result["verification"]["required_external_workflows"])
                self.assertTrue(any(fnmatchcase(path, pattern) for pattern in patterns))

    def test_ssd_migration_regression_is_known_deployment_runtime(self) -> None:
        result = classify(
            [
                "scripts/migrate-raspberry-pi-root-to-ssd.sh",
                "scripts/tests/test_ssd_root_mountpoint_contract.py",
                "scripts/tests/standalone-offline-runtime-contract.sh",
                "docs/operations/issue-968-ssd-root-migration.md",
                ".project/CURRENT_STATE.md",
            ]
        )
        self.assertIn("deployment_runtime", result["classes"])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_remote_admin_reliability_is_known_deployment_runtime(self) -> None:
        result = classify(
            [
                "scripts/diagnose-raspberry-pi-remote-admin.sh",
                "scripts/install-raspberry-pi-persistent-journal.sh",
                "scripts/install-raspberry-pi-remote-admin.sh",
                "scripts/tests/standalone-offline-runtime-contract.sh",
                "scripts/tests/test_remote_admin_reliability.py",
                "infrastructure/systemd/journald/60-nexolab-persistent.conf",
                "infrastructure/systemd/user/nexolab-remote-desktop-commander.service",
                "docs/operations/raspberry-pi-remote-admin-reliability.md",
                ".project/CURRENT_STATE.md",
            ]
        )
        self.assertEqual(result["classes"], ["deployment_runtime"])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_disaster_recovery_acceptance_tooling_is_known_deployment_runtime(self) -> None:
        for path in (
            "scripts/run-disaster-recovery-acceptance.sh",
            "tests/test_disaster_recovery_assets.py",
        ):
            with self.subTest(path=path):
                result = classify([path])
                self.assertEqual(result["classes"], ["deployment_runtime"])
                self.assertFalse(result["fail_closed"])
                self.assertEqual(result["unknown_files"], [])
                self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_disaster_recovery_combined_fixture_routes_only_offline_external_lane(self) -> None:
        result = classify(
            [
                "infrastructure/compose/compose.disaster-recovery.yaml",
                "scripts/run-disaster-recovery-acceptance.sh",
                "tests/test_disaster_recovery_assets.py",
            ]
        )
        verification = result["verification"]
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertEqual(verification["dashboard_mode"], "none")
        self.assertFalse(verification["refrigeration_browser"])
        self.assertTrue(verification["offline_bundle"])
        self.assertEqual(verification["required_external_workflows"], ["Offline Bundle"])

    def test_unregistered_recovery_tooling_remains_fail_closed(self) -> None:
        path = "scripts/run-disaster-recovery-unregistered.sh"
        result = classify([path])
        self.assertTrue(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [path])
        self.assertEqual(
            set(result["verification"]["required_external_workflows"]),
            {
                "Authenticated Dashboard Acceptance",
                "Offline Bundle",
                "Refrigeration Browser Acceptance",
            },
        )

    def test_issue_768_representative_file_set_does_not_broaden_as_unknown(self) -> None:
        result = classify(
            [
                ".project/ACTIVE_SPRINT.json",
                ".project/BLOCKERS.md",
                ".project/CURRENT_STATE.md",
                ".project/LAST_CHECKPOINT.json",
                "docs/operations/device-agent-recovery-rebaseline.md",
                "docs/operations/edge-sqlite-cutover-recovery.md",
                "scripts/deploy-current-head-raspberry-pi.sh",
                "scripts/rebaseline-device-agent-recovery.py",
                "scripts/tests/test_rebaseline_device_agent_recovery.py",
            ]
        )
        self.assertIn("deployment_runtime", result["classes"])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_edge_image_workflow_registers_and_validates_rs485_config_changes(self) -> None:
        workflow = Path('.github/workflows/edge-image.yml').read_text(encoding='utf-8')
        self.assertGreaterEqual(workflow.count('config/edge/*-register-map.yaml'), 2)
        self.assertGreaterEqual(workflow.count('config/edge/*-readonly-profile.yaml'), 2)
        self.assertGreaterEqual(workflow.count('config/edge/rs485-device-registry.yaml'), 2)
        self.assertIn('Validate RS-485 registry, register maps and read-only profiles', workflow)
        self.assertIn("allowed_functions must be exactly [3, 4]", workflow)
        self.assertIn("write functions 5, 6, 15 and 16 must be prohibited", workflow)
        self.assertIn('yaml.safe_load', workflow)
        self.assertIn("missing referenced register map", workflow)
        self.assertIn("bus.port must use a direct stable /dev/serial/by-id/ path", workflow)
        self.assertIn("dedicated_adapter must use a direct stable /dev/serial/by-id/ path", workflow)
        self.assertIn("PurePosixPath('/dev/serial/by-id')", workflow)
        self.assertIn("candidate.parent == stable_parent", workflow)
        self.assertIn("'..' not in candidate.parts", workflow)

    def test_rs485_acquisition_surfaces_are_known_device_agent_paths(self) -> None:
        for path, required_workflow in (
            ("config/edge/eastron-sdm120m-v2.4-register-map.yaml", "Edge image"),
            ("config/edge/waveshare-8ai-v3-readonly-profile.yaml", "Edge image"),
            ("config/edge/rs485-device-registry.yaml", "Edge image"),
            ("scripts/run-acquisition-scale-acceptance.py", "Acquisition Scale Acceptance"),
            ("tools/rs485_discovery/scan_rs485.py", "RS485 tools"),
            ("tools/rs485_discovery/test_scan_rs485.py", "RS485 tools"),
        ):
            with self.subTest(path=path):
                result = classify([path])
                self.assertIn("device_agent", result["classes"])
                self.assertFalse(result["fail_closed"])
                self.assertEqual(result["unknown_files"], [])
                self.assertEqual(
                    result["verification"]["required_external_workflows"],
                    [required_workflow],
                )

    def test_nested_register_map_path_remains_fail_closed(self) -> None:
        path = "config/edge/vendor/foo-register-map.yaml"
        result = classify([path])
        self.assertTrue(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [path])
        self.assertNotIn("device_agent", result["classes"])

    def test_unknown_neighboring_acquisition_paths_still_fail_closed(self) -> None:
        for path in (
            "config/edge/unclassified-device-profile.json",
            "config/edge/vendor-unsafe-profile.yaml",
            "scripts/run-unclassified-acquisition-tool.py",
            "tools/other_discovery/scan.py",
        ):
            with self.subTest(path=path):
                result = classify([path])
                self.assertTrue(result["fail_closed"])
                self.assertEqual(result["unknown_files"], [path])

    def test_issue_1105_path_set_avoids_impossible_refrigeration_route(self) -> None:
        result = classify(
            [
                "config/edge/eastron-sdm120m-v2.4-register-map.yaml",
                "config/edge/rs485-device-registry.yaml",
                "scripts/run-acquisition-scale-acceptance.py",
                "tools/rs485_discovery/scan_rs485.py",
                "tools/rs485_discovery/test_scan_rs485.py",
                "services/device-agent/sdm120.py",
                "services/device-agent/modbus_rtu.py",
                "src/components/energy/energy-workspace.tsx",
                "src/features/acquisition/cadence-client.ts",
                "e2e/energy.production.e2e.ts",
                "infrastructure/compose/compose.hardware.yaml",
                ".project/CURRENT_STATE.md",
            ]
        )
        verification = result["verification"]
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertEqual(verification["dashboard_mode"], "full")
        self.assertTrue(verification["offline_bundle"])
        self.assertFalse(verification["refrigeration_browser"])
        self.assertEqual(
            set(verification["required_external_workflows"]),
            {
                "Authenticated Dashboard Acceptance",
                "Offline Bundle",
                "Edge image",
                "Acquisition Scale Acceptance",
                "RS485 tools",
            },
        )

    def test_device_agent_and_deployment_are_multi_class(self) -> None:
        result = classify(
            [
                "services/device-agent/adaptive_scheduler.py",
                "infrastructure/compose/compose.central.yaml",
            ]
        )
        self.assertIn("device_agent", result["classes"])
        self.assertIn("deployment_runtime", result["classes"])
        self.assertTrue(result["needs_full_quality"])

    def test_dependency_and_ci_governance_require_full_quality(self) -> None:
        result = classify(["package-lock.json", ".github/workflows/ci.yml"])
        self.assertIn("dependency_toolchain", result["classes"])
        self.assertIn("ci_governance", result["classes"])
        self.assertTrue(result["needs_full_quality"])

    def test_unknown_path_fails_closed(self) -> None:
        result = classify(["new-area/unknown.file"])
        self.assertEqual(result["classes"], ["cross_surface_or_unknown"])
        self.assertTrue(result["needs_full_quality"])
        self.assertTrue(result["fail_closed"])
        self.assertEqual(result["unknown_files"], ["new-area/unknown.file"])

    def test_state_files_can_accompany_product_change_without_extra_class(self) -> None:
        result = classify(["src/app/page.tsx", ".project/CURRENT_STATE.md"])
        self.assertIn("frontend", result["classes"])
        self.assertNotIn("state_only", result["classes"])
        self.assertTrue(result["needs_full_quality"])

    def test_shared_time_presentation_requires_full_browser_verification(self) -> None:
        for relative in ("src/features/display-time/format.ts", "src/features/display-time/store.ts", "src/hooks/use-display-time-zone.ts", "src/hooks/use-settings-preferences.ts"):
            with self.subTest(path=relative):
                verification = classify([relative])["verification"]
                self.assertEqual(verification["dashboard_mode"], "full")
                self.assertTrue(verification["refrigeration_browser"])

    def test_settings_only_routes_focused_dashboard_without_expensive_unrelated_lanes(self) -> None:
        result = classify(["src/components/settings/settings-workspace.tsx"])
        verification = result["verification"]
        self.assertEqual(verification["dashboard_mode"], "focused")
        self.assertEqual(verification["dashboard_test_match"], "settings.production.e2e.ts")
        self.assertFalse(verification["offline_bundle"])
        self.assertFalse(verification["refrigeration_browser"])
        self.assertEqual(
            verification["required_external_workflows"],
            ["Authenticated Dashboard Acceptance"],
        )

    def test_telegram_miniapp_paths_require_the_focused_browser_test(self) -> None:
        for path in (
            "src/app/telegram-miniapp/page.tsx",
            "src/app/api/telegram-miniapp/report/route.ts",
            "src/components/telegram/telegram-miniapp-report.tsx",
            "e2e/telegram-miniapp.production.e2e.ts",
        ):
            with self.subTest(path=path):
                verification = classify([path])["verification"]
                self.assertEqual(verification["dashboard_mode"], "focused")
                self.assertEqual(verification["dashboard_test_match"], "telegram-miniapp.production.e2e.ts")
                self.assertIn("Authenticated Dashboard Acceptance", verification["required_external_workflows"])

    def test_refrigeration_change_requires_refrigeration_browser_without_offline_bundle(self) -> None:
        result = classify(["src/features/refrigeration/layout.ts"])
        verification = result["verification"]
        self.assertTrue(verification["refrigeration_browser"])
        self.assertFalse(verification["offline_bundle"])
        self.assertIn(
            "Refrigeration Browser Acceptance",
            verification["required_external_workflows"],
        )

    def test_shared_security_and_telemetry_require_full_dashboard_acceptance(self) -> None:
        for path in (
            "src/features/security/session.ts",
            "src/lib/telemetry/websocket-client.ts",
            "src/features/acquisition/cadence.ts",
        ):
            with self.subTest(path=path):
                verification = classify([path])["verification"]
                self.assertEqual(verification["dashboard_mode"], "full")
                self.assertIsNone(verification["dashboard_test_match"])
                self.assertIn(
                    "Authenticated Dashboard Acceptance",
                    verification["required_external_workflows"],
                )

    def test_object_storage_runtime_change_routes_browser_offline_and_supply_chain(self) -> None:
        result = classify(["infrastructure/object-storage/Dockerfile"])
        verification = result["verification"]
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertIn("deployment_runtime", result["classes"])
        self.assertIn("security_supply_chain", result["classes"])
        self.assertEqual(verification["dashboard_mode"], "full")
        self.assertTrue(verification["offline_bundle"])
        self.assertTrue(verification["refrigeration_browser"])
        self.assertEqual(
            set(verification["required_external_workflows"]),
            {
                "Authenticated Dashboard Acceptance",
                "Offline Bundle",
                "Refrigeration Browser Acceptance",
                "Container Supply Chain",
            },
        )

    def test_offline_contract_change_requires_offline_bundle(self) -> None:
        result = classify(["infrastructure/compose/compose.central.yaml"])
        verification = result["verification"]
        self.assertTrue(verification["offline_bundle"])
        self.assertIn("Offline Bundle", verification["required_external_workflows"])

    def test_device_agent_runtime_surface_requires_offline_and_full_dashboard(self) -> None:
        verification = classify(["services/device-agent/modbus_reader.py"])["verification"]
        self.assertTrue(verification["offline_bundle"])
        self.assertEqual(verification["dashboard_mode"], "full")
        self.assertFalse(verification["refrigeration_browser"])
        self.assertEqual(
            set(verification["required_external_workflows"]),
            {"Authenticated Dashboard Acceptance", "Offline Bundle"},
        )

    def test_container_policy_test_family_is_known_security_supply_chain(self) -> None:
        for path in (
            "tests/test_container_supply_chain_policy.py",
            "tests/test_container_vulnerability_policy.py",
            "tests/test_container_release_manifest.py",
            "tests/test_container_release_aggregate.py",
        ):
            with self.subTest(path=path):
                result = classify([path])
                self.assertIn("security_supply_chain", result["classes"])
                self.assertFalse(result["fail_closed"])
                self.assertEqual(result["unknown_files"], [])
                self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_unregistered_container_test_still_fails_closed(self) -> None:
        result = classify(["tests/test_container_unregistered.py"])
        self.assertEqual(result["classes"], ["cross_surface_or_unknown"])
        self.assertTrue(result["fail_closed"])
        self.assertEqual(result["unknown_files"], ["tests/test_container_unregistered.py"])

    def test_inspection_tooling_is_known_security_without_product_external_lanes(self) -> None:
        result = classify(
            [
                "scripts/inspection/opera_tailscale_login.py",
                "scripts/inspection/systemd/nexolab-opera-inspection-login.socket",
                "tests/test_opera_tailscale_inspection.py",
                "docs/operations/opera-tailscale-inspection.md",
                ".project/CURRENT_STATE.md",
            ]
        )
        self.assertEqual(result["classes"], ["security_tooling"])
        self.assertTrue(result["needs_full_quality"])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_security_policy_pr_does_not_force_unrelated_external_acceptance(self) -> None:
        result = classify(
            [
                "security/vulnerability-exceptions.json",
                "tests/test_container_supply_chain_policy.py",
                "docs/operations/device-agent-security-note.md",
                ".project/CURRENT_STATE.md",
            ]
        )
        self.assertEqual(result["classes"], ["security_supply_chain"])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_core_ci_governance_does_not_force_unrelated_external_acceptance(self) -> None:
        result = classify([".github/workflows/ci.yml"])
        self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_project_state_writer_is_ci_governance_not_cross_surface(self) -> None:
        result = classify(["scripts/project-state.py", "tests/test_ci_project_state_v2.py"])
        self.assertEqual(result["classes"], ["ci_governance"])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_core_only_toolchain_changes_do_not_require_unrelated_external_lanes(self) -> None:
        for path in (
            "eslint.config.mjs",
            "tsconfig.json",
            "vitest.config.ts",
            "playwright.security.config.ts",
        ):
            with self.subTest(path=path):
                result = classify([path])
                self.assertFalse(result["fail_closed"])
                self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_formatter_tooling_changes_require_core_quality_without_product_external_lanes(self) -> None:
        result = classify(
            [
                ".prettierignore",
                "scripts/tests/lint-staged-v17.mjs",
                ".project/ACTIVE_SPRINT.json",
                ".project/LAST_CHECKPOINT.json",
            ]
        )
        self.assertEqual(result["classes"], ["dependency_toolchain"])
        self.assertTrue(result["needs_full_quality"])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_dashboard_playwright_config_requires_dashboard_only(self) -> None:
        verification = classify(["playwright.dashboard.config.ts"])["verification"]
        self.assertEqual(
            verification["required_external_workflows"],
            ["Authenticated Dashboard Acceptance"],
        )

    def test_refrigeration_playwright_config_requires_refrigeration_only(self) -> None:
        verification = classify(["playwright.production.config.ts"])["verification"]
        self.assertEqual(
            verification["required_external_workflows"],
            ["Refrigeration Browser Acceptance"],
        )

    def test_next_runtime_config_requires_dashboard_and_offline_only(self) -> None:
        verification = classify(["next.config.ts"])["verification"]
        self.assertEqual(
            set(verification["required_external_workflows"]),
            {"Authenticated Dashboard Acceptance", "Offline Bundle"},
        )

    def test_package_lock_keeps_all_shared_external_lanes(self) -> None:
        verification = classify(["package-lock.json"])["verification"]
        self.assertEqual(
            set(verification["required_external_workflows"]),
            {
                "Authenticated Dashboard Acceptance",
                "Offline Bundle",
                "Refrigeration Browser Acceptance",
            },
        )

    def test_routing_classifier_change_requires_all_routed_external_lanes(self) -> None:
        verification = classify(["scripts/classify-ci-impact.py"])["verification"]
        self.assertEqual(
            set(verification["required_external_workflows"]),
            {
                "Authenticated Dashboard Acceptance",
                "Offline Bundle",
                "Refrigeration Browser Acceptance",
            },
        )

    def test_ci_policy_tests_are_known_governance_without_expensive_external_lanes(self) -> None:
        result = classify(["tests/test_ci_risk_aware_verification.py"])
        self.assertIn("ci_governance", result["classes"])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_clean_candidate_helper_is_known_governance_without_expensive_external_lanes(self) -> None:
        result = classify(["scripts/prepare-clean-verification-worktree.sh"])
        self.assertIn("ci_governance", result["classes"])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_frontend_release_tooling_is_known_deployment_runtime(self) -> None:
        for path in (
            "scripts/build-frontend-release-artifact.sh",
            "scripts/tests/test_raspberry_pi_frontend_release.py",
        ):
            with self.subTest(path=path):
                result = classify([path])
                self.assertEqual(result["classes"], ["deployment_runtime"])
                self.assertFalse(result["fail_closed"])
                self.assertEqual(result["unknown_files"], [])
                self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_protected_handoff_paths_require_and_trigger_offline_bundle(self) -> None:
        workflow = (ROOT / ".github/workflows/offline-bundle.yml").read_text(encoding="utf-8")
        trigger = workflow.split("  pull_request:", 1)[1].split("  workflow_dispatch:", 1)[0]
        patterns = [line.strip()[2:].strip('"\'') for line in trigger.splitlines() if line.strip().startswith("- ")]
        for path in ("scripts/deploy-complete-partial-frontends.py", "scripts/tests/test_deploy_complete_partial_frontends.py",
                     "scripts/nexolab-protected-frontend.py", "scripts/nexolab-protected-package.py",
                     "scripts/tests/test_protected_frontend_release.py", "scripts/tests/test_protected_package.py"):
            with self.subTest(path=path):
                result = classify([path])
                self.assertEqual(result["classes"], ["deployment_runtime"])
                self.assertFalse(result["fail_closed"])
                self.assertEqual(result["verification"]["required_external_workflows"], ["Offline Bundle"])
                self.assertTrue(any(fnmatchcase(path, pattern) for pattern in patterns))
        result = classify(["scripts/nexolab-protected-frontend.py", "scripts/unregistered-new-tool.py"])
        self.assertTrue(result["fail_closed"])

    def test_version_manager_tooling_is_known_deployment_runtime(self) -> None:
        for path in (
            "scripts/nexolab-version-manager.py",
            "scripts/tests/test_nexolab_version_manager.py",
        ):
            with self.subTest(path=path):
                result = classify([path])
                self.assertEqual(result["classes"], ["deployment_runtime"])
                self.assertFalse(result["fail_closed"])
                self.assertEqual(result["unknown_files"], [])
                self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_shared_update_lock_paths_require_and_trigger_offline_bundle(self) -> None:
        workflow = (ROOT / ".github/workflows/offline-bundle.yml").read_text(encoding="utf-8")
        trigger = workflow.split("  pull_request:", 1)[1].split("  workflow_dispatch:", 1)[0]
        patterns = [line.strip()[2:].strip('"\'') for line in trigger.splitlines() if line.strip().startswith("- ")]
        for path in ("scripts/prepare-version-update-lock.py", "scripts/tests/test_prepare_version_update_lock.py"):
            with self.subTest(path=path):
                result = classify([path])
                self.assertEqual(result["classes"], ["deployment_runtime"])
                self.assertFalse(result["fail_closed"])
                self.assertEqual(result["unknown_files"], [])
                self.assertEqual(result["verification"]["required_external_workflows"], ["Offline Bundle"])
                self.assertTrue(any(fnmatchcase(path, pattern) for pattern in patterns))
        result = classify(["scripts/prepare-version-update-lock.py", "scripts/prepare-other-lock.py"])
        self.assertTrue(result["fail_closed"])
        self.assertEqual(result["unknown_files"], ["scripts/prepare-other-lock.py"])

    def test_central_auth_deploy_contract_is_known_deployment_runtime(self) -> None:
        result = classify(["scripts/tests/test_central_smoke_auth_contract.py"])
        self.assertEqual(result["classes"], ["deployment_runtime"])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_local_auth_deploy_change_set_does_not_require_refrigeration(self) -> None:
        result = classify(
            [
                "scripts/deploy-current-head-raspberry-pi.sh",
                "scripts/tests/test_central_smoke_auth_contract.py",
                "services/telemetry-service/app/security/local_service.py",
                "services/telemetry-service/tests/test_local_auth_api.py",
                "src/features/security/local-auth.ts",
                "src/hooks/use-dashboard-security.ts",
                "infrastructure/compose/compose.local-auth.yaml",
                "docs/security/local-operator-authentication.md",
            ]
        )
        verification = result["verification"]
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertFalse(verification["refrigeration_browser"])
        self.assertEqual(
            set(verification["required_external_workflows"]),
            {"Authenticated Dashboard Acceptance", "Offline Bundle"},
        )

    def test_version_manager_with_offline_installer_routes_only_offline_bundle(self) -> None:
        result = classify(
            [
                "scripts/nexolab-version-manager.py",
                "scripts/tests/test_nexolab_version_manager.py",
                "scripts/install-offline-bundle.sh",
            ]
        )
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertEqual(
            result["verification"]["required_external_workflows"],
            ["Offline Bundle"],
        )

    def test_backup_policy_and_contracts_have_registered_routes(self) -> None:
        policy = "scripts/lib/postgresql-backup-client.sh"
        paths = [policy, "scripts/tests/test_nexolab_postgresql_backup.py",
                 "scripts/tests/version-management-contract.sh"]
        result = classify(paths)
        self.assertEqual(result["classes"], ["deployment_runtime"])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertTrue(result["needs_full_quality"])
        self.assertEqual(result["verification"]["required_external_workflows"], ["Offline Bundle"])
        self.assertIn(f'"{policy}"', (ROOT / ".github/workflows/offline-bundle.yml").read_text())
        telemetry = (ROOT / ".github/workflows/telemetry-service.yml").read_text()
        for path in paths:
            with self.subTest(path=path):
                self.assertEqual(telemetry.count(f'      - "{path}"'), 2)

    def test_unregistered_backup_neighbor_still_requires_full_fallback(self) -> None:
        path = "scripts/lib/unregistered-postgresql-backup.sh"
        result = classify([path])
        self.assertTrue(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [path])
        self.assertEqual(set(result["verification"]["required_external_workflows"]),
                         {"Authenticated Dashboard Acceptance", "Offline Bundle", "Refrigeration Browser Acceptance"})

    def test_frontend_release_tooling_with_dashboard_dockerfile_requires_offline_only(self) -> None:
        result = classify(
            [
                "scripts/build-frontend-release-artifact.sh",
                "scripts/tests/test_raspberry_pi_frontend_release.py",
                "infrastructure/offline/Dockerfile.dashboard",
            ]
        )
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertEqual(
            result["verification"]["required_external_workflows"],
            ["Offline Bundle"],
        )

    def test_unknown_path_broadens_external_verification_fail_closed(self) -> None:
        result = classify(["new-area/unknown.file"])
        verification = result["verification"]
        self.assertTrue(result["fail_closed"])
        self.assertTrue(verification["offline_bundle"])
        self.assertTrue(verification["refrigeration_browser"])
        self.assertEqual(verification["dashboard_mode"], "full")
        self.assertEqual(
            set(verification["required_external_workflows"]),
            {
                "Authenticated Dashboard Acceptance",
                "Offline Bundle",
                "Refrigeration Browser Acceptance",
            },
        )

    def test_state_only_requires_no_external_product_workflows(self) -> None:
        result = classify([".project/CURRENT_STATE.md"])
        self.assertEqual(result["verification"]["required_external_workflows"], [])

    def test_empty_change_set_fails_closed(self) -> None:
        result = classify([])
        self.assertEqual(result["classes"], ["cross_surface_or_unknown"])
        self.assertTrue(result["fail_closed"])
        self.assertTrue(result["needs_full_quality"])


    def test_telegram_cross_contract_test_is_known_without_unrelated_browser_lanes(self) -> None:
        result = classify(["tests/telegram-daily-report-schema-contract.test.ts"])
        verification = result["verification"]
        self.assertIn("backend", result["classes"])
        self.assertIn("frontend", result["classes"])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertFalse(verification["offline_bundle"])
        self.assertFalse(verification["refrigeration_browser"])
        self.assertEqual(verification["dashboard_mode"], "none")
        self.assertEqual(
            verification["required_external_workflows"],
            ["Telegram Gateway"],
        )

    def test_issue_855_path_set_routes_only_required_telegram_external_lanes(self) -> None:
        result = classify(
            [
                ".project/ACTIVE_SPRINT.json",
                ".project/BLOCKERS.md",
                ".project/CURRENT_STATE.md",
                ".project/LAST_CHECKPOINT.json",
                "services/telegram-gateway/tests/support.py",
                "services/telegram-gateway/tests/test_miniapp.py",
                "src/components/telegram/telegram-miniapp-report.test.tsx",
                "src/components/telegram/telegram-miniapp-report.tsx",
                "tests/telegram-daily-report-schema-contract.test.ts",
            ]
        )
        verification = result["verification"]
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertEqual(verification["dashboard_mode"], "focused")
        self.assertFalse(verification["refrigeration_browser"])
        self.assertTrue(verification["offline_bundle"])
        self.assertEqual(
            set(verification["required_external_workflows"]),
            {"Authenticated Dashboard Acceptance", "Offline Bundle", "Telegram Gateway", "Container Supply Chain"},
        )

    def test_unregistered_telegram_root_test_still_fails_closed(self) -> None:
        result = classify(["tests/telegram_contract.py"])
        self.assertTrue(result["fail_closed"])
        self.assertEqual(result["unknown_files"], ["tests/telegram_contract.py"])

    def test_telegram_gateway_requires_service_ci_and_offline_bundle(self) -> None:
        result = classify(["services/telegram-gateway/app/main.py"])
        verification = result["verification"]
        self.assertIn("backend", result["classes"])
        self.assertFalse(result["fail_closed"])
        self.assertTrue(verification["offline_bundle"])
        self.assertFalse(verification["refrigeration_browser"])
        self.assertEqual(verification["dashboard_mode"], "none")
        self.assertEqual(
            set(verification["required_external_workflows"]),
            {"Offline Bundle", "Telegram Gateway", "Container Supply Chain"},
        )

    def test_telegram_compose_overlay_requires_gateway_and_offline_ci(self) -> None:
        result = classify(["infrastructure/compose/compose.telegram.yaml"])
        self.assertIn("deployment_runtime", result["classes"])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(
            set(result["verification"]["required_external_workflows"]),
            {"Offline Bundle", "Telegram Gateway"},
        )

    def test_telegram_container_inventory_requires_supply_chain(self) -> None:
        result = classify(["security/container-images.json"])
        self.assertFalse(result["fail_closed"])
        self.assertIn(
            "Container Supply Chain",
            result["verification"]["required_external_workflows"],
        )

    def test_committed_receipt_acceptance_harness_is_known_and_requires_its_workflow(self) -> None:
        result = classify([
            "scripts/run-committed-receipt-acceptance.sh",
            ".github/workflows/committed-receipt-acceptance.yml",
        ])
        self.assertFalse(result["fail_closed"])
        self.assertEqual(result["unknown_files"], [])
        self.assertIn("verification_tooling", result["classes"])
        self.assertIn(
            "Committed Receipt Acceptance",
            result["verification"]["required_external_workflows"],
        )

    def test_receipt_runtime_and_identity_paths_require_committed_receipt_acceptance(self) -> None:
        for path in (
            "services/telemetry-service/app/committed_receipt_runtime.py",
            "services/telemetry-service/app/committed_receipt_publisher.py",
            "services/telemetry-service/bin/nexolab-dynsec-admin",
            "services/device-agent/committed_receipt_mode.py",
            "services/device-agent/receipt_retention.py",
            "services/device-agent/receipt_replay.py",
            "infrastructure/mqtt/dynamic-security/dynsec-admin.sh",
            "infrastructure/compose/compose.committed-receipt-acceptance.yaml",
        ):
            with self.subTest(path=path):
                result = classify([path])
                self.assertFalse(result["fail_closed"])
                self.assertIn(
                    "Committed Receipt Acceptance",
                    result["verification"]["required_external_workflows"],
                )

    def test_unrelated_device_agent_change_does_not_require_receipt_acceptance(self) -> None:
        result = classify(["services/device-agent/xjp60d.py"])
        self.assertNotIn(
            "Committed Receipt Acceptance",
            result["verification"]["required_external_workflows"],
        )

    def test_committed_receipt_patterns_are_all_workflow_pull_request_triggers(self) -> None:
        workflow = (ROOT / ".github/workflows/committed-receipt-acceptance.yml").read_text(
            encoding="utf-8"
        )
        self.assertIn("name: Committed Receipt Acceptance\n", workflow)
        trigger = workflow.split("  pull_request:", 1)[1].split("  workflow_dispatch:", 1)[0]
        filters = [
            line.strip()[3:-1]
            for line in trigger.splitlines()
            if line.strip().startswith('- "')
        ]
        for pattern in MODULE.COMMITTED_RECEIPT_ACCEPTANCE_PATTERNS:
            with self.subTest(pattern=pattern):
                self.assertTrue(
                    any(fnmatchcase(pattern, trigger_filter) for trigger_filter in filters),
                    f"{pattern} is required but would not trigger the workflow",
                )

    def test_unregistered_receipt_neighbour_script_still_fails_closed(self) -> None:
        result = classify(["scripts/run-committed-receipt-something-else.sh"])
        self.assertTrue(result["fail_closed"])


if __name__ == "__main__":
    unittest.main()
