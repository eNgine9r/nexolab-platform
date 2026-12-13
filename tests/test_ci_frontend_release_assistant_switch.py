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

    def test_the_build_validates_passes_and_records_the_switch(self) -> None:
        script = (ROOT / "scripts/build-frontend-release-artifact.sh").read_text(encoding="utf-8")
        self.assertIn("ASSISTANT=off", script)
        self.assertRegex(script, r'\[\[ "\$ASSISTANT" == on \|\| "\$ASSISTANT" == off \]\]')
        self.assertIn('--build-arg "NEXT_PUBLIC_NEXOLAB_ASSISTANT=$ASSISTANT"', script)
        contract = script[script.index('cat > "$OUTPUT/frontend-runtime-contract.txt"'):]
        self.assertIn("assistant=$ASSISTANT", contract[: contract.index("EOF\n", 60)])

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
