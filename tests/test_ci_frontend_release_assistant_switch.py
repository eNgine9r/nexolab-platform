"""AI-11 (#2288): the release build turns the «AI Асистент» on only when asked, and records the choice."""
from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class AssistantSwitchTests(unittest.TestCase):
    def test_the_workflow_input_is_off_by_default_and_reaches_both_builds(self) -> None:
        workflow = (ROOT / ".github/workflows/frontend-release-artifact.yml").read_text(encoding="utf-8")
        block = workflow[workflow.index("      assistant:"):workflow.index("      external_origin:")]
        self.assertIn('default: "off"', block)
        self.assertIn('options: ["off", "on"]', block)
        self.assertEqual(workflow.count('--assistant "$ASSISTANT"'), 2)
        self.assertEqual(workflow.count("ASSISTANT: ${{ inputs.assistant }}"), 2)

    def test_the_build_validates_and_passes_the_switch(self) -> None:
        script = (ROOT / "scripts/build-frontend-release-artifact.sh").read_text(encoding="utf-8")
        self.assertIn("ASSISTANT=off", script)
        self.assertRegex(script, r'\[\[ "\$ASSISTANT" == on \|\| "\$ASSISTANT" == off \]\]')
        self.assertIn('--build-arg "NEXT_PUBLIC_NEXOLAB_ASSISTANT=$ASSISTANT"', script)

    def test_the_artifact_format_is_unchanged_for_the_installed_deploy_tools(self) -> None:
        """#2424 review: wp2c-stage2, the protected package and the Pi release library require the exact contract fields
        and file set; the switch never adds a field or a file."""
        script = (ROOT / "scripts/build-frontend-release-artifact.sh").read_text(encoding="utf-8")
        start = script.index('cat > "$OUTPUT/frontend-runtime-contract.txt" <<EOF\n')
        body = script[start:script.index("\nEOF\n", start)].splitlines()[1:]
        self.assertEqual(
            [line.split("=", 1)[0] for line in body],
            ["runtime_mode", "api_base_url", "websocket_url", "auth_provider", "organization_id", "external_https_stage"],
        )
        self.assertNotIn("assistant", script[script.index("sha256sum \\\n"):])

    def test_the_run_name_records_the_switch(self) -> None:
        workflow = (ROOT / ".github/workflows/frontend-release-artifact.yml").read_text(encoding="utf-8")
        self.assertIn("run-name: \"Frontend Release Artifact ${{ inputs.source_ref }} assistant=${{ inputs.assistant }}\"", workflow)

    def test_the_image_is_off_unless_the_build_says_on(self) -> None:
        dockerfile = (ROOT / "infrastructure/offline/Dockerfile.dashboard").read_text(encoding="utf-8")
        self.assertIn("ARG NEXT_PUBLIC_NEXOLAB_ASSISTANT=off", dockerfile)
        self.assertRegex(dockerfile, re.escape("NEXT_PUBLIC_NEXOLAB_ASSISTANT=${NEXT_PUBLIC_NEXOLAB_ASSISTANT}"))

    def test_the_page_turns_on_only_for_on(self) -> None:
        source = (ROOT / "src/features/assistant/client/assistant-availability.ts").read_text(encoding="utf-8")
        self.assertIn("NEXT_PUBLIC_NEXOLAB_ASSISTANT", source)
        self.assertIn('"on"', source)


if __name__ == "__main__":
    unittest.main()
