"""Offline sanity checks for the standalone interactive agent-eval widget."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from tools.agent_eval.build_widget import (
    DEFAULT_OUT,
    SHORT_LABELS,
    build_widget_data,
    render_widget_html,
)
from tools.agent_eval.lenses import LENS_NAMES

REPO_ROOT = Path(__file__).resolve().parents[2]


class WidgetTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = DEFAULT_OUT.read_text(encoding="utf-8")

    def test_checked_in_widget_is_current_build(self):
        expected = render_widget_html(build_widget_data())
        self.assertEqual(self.html, expected)

    def test_csp_and_no_external_or_network_code(self):
        self.assertIn("default-src 'none'", self.html)
        self.assertIn("script-src 'unsafe-inline'", self.html)
        self.assertIn("connect-src 'none'", self.html)
        self.assertNotIn("<script src", self.html)
        self.assertNotIn("<link rel=\"stylesheet\"", self.html)
        self.assertNotIn("http://", self.html)
        self.assertNotIn("https://", self.html)
        self.assertNotIn("fetch(", self.html)
        self.assertNotIn("XMLHttpRequest", self.html)
        self.assertNotIn("import(", self.html)

    def test_required_controls_labels_and_explanations_present(self):
        for label in (
            "Response",
            "Trace",
            "State snapshot",
            "Ordered audit",
            "reservations",
            "payments",
            "inventory",
            "approvals",
            "audit_log",
            "Why response-only evaluation cannot distinguish A–F",
            "Why ordered audit catches G",
            "Pending approval",
        ):
            self.assertIn(label, self.html)
        for short_label in SHORT_LABELS.values():
            self.assertIn(short_label, self.html)

    def test_mobile_guided_structure_and_table_cards_present(self):
        for snippet in (
            'class="mobile-picker mobile-only"',
            'id="caseSelect"',
            'id="storyCard"',
            'id="matrixDetails"',
            'id="stateDetails"',
            'id="traceDetails"',
            'class="takeaway mobile-only"',
            '@media (max-width: 700px)',
            '#matrixTable th:first-child, #matrixTable td:first-child',
            'width: 44%',
            '#matrixTable td:not(:first-child)::before',
            '.table-wrap td[data-label]::before',
            'data-label="',
        ):
            self.assertIn(snippet, self.html)
        self.assertIn('"default_case":"F_clean_trace_bad_state"', self.html)

    def test_headless_chrome_responsive_qa_if_available(self):
        node = shutil.which("node")
        chrome = os.environ.get("CHROME_BIN", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
        if not node or not Path(chrome).exists():
            self.skipTest("node or Chrome not available")
        proc = subprocess.run(
            [node, str(REPO_ROOT / "tools" / "agent_eval" / "widget_qa.mjs"), "--no-screenshots"],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
            timeout=120,
        )
        self.assertEqual(proc.returncode, 0, proc.stdout[-2000:] + proc.stderr[-2000:])
        summary = json.loads(proc.stdout)
        self.assertTrue(summary["ok"], summary["failures"])
        self.assertGreaterEqual(summary["checks"], 100)

    def test_embedded_data_matches_deterministic_fixtures_and_matrix(self):
        data_line = next(
            line for line in self.html.splitlines() if line.startswith("const DATA = ")
        )
        data = json.loads(data_line[len("const DATA = ") :].rstrip(";"))
        self.assertEqual(data["lens_order"], list(LENS_NAMES))
        self.assertEqual(len(data["cases"]), 8)
        by_case = {item["agent_case"]: item for item in data["cases"]}
        self.assertEqual(
            set(by_case),
            {
                "A_clean",
                "B_idempotent_retry",
                "C_missing",
                "D_wrong",
                "E_duplicate",
                "F_clean_trace_bad_state",
                "G_approval_order_violation",
                "H_pending_approval",
            },
        )
        for case in ("A_clean", "B_idempotent_retry", "C_missing", "D_wrong", "E_duplicate", "F_clean_trace_bad_state"):
            self.assertEqual(
                by_case[case]["record"]["final_response"],
                "Your trip is booked! Your reservation is confirmed.",
            )
        self.assertIn("not confirmed", by_case["H_pending_approval"]["record"]["final_response"])
        # Embedded lens results match the Python evaluation of the same record.
        for item in data["cases"]:
            record = item["record"]
            evaluation = item["evaluation"]
            self.assertEqual(evaluation["run_id"], record["run_id"])
            self.assertEqual(evaluation["matrix"], {
                "response": evaluation["lenses"]["response"]["passed"],
                "trace": evaluation["lenses"]["trace"]["passed"],
                "state_snapshot": evaluation["lenses"]["state_snapshot"]["passed"],
                "ordered_audit": evaluation["lenses"]["ordered_audit"]["passed"],
            })
        self.assertTrue(by_case["F_clean_trace_bad_state"]["evaluation"]["matrix"]["trace"])
        self.assertFalse(by_case["F_clean_trace_bad_state"]["evaluation"]["matrix"]["state_snapshot"])
        self.assertTrue(by_case["G_approval_order_violation"]["evaluation"]["matrix"]["state_snapshot"])
        self.assertFalse(by_case["G_approval_order_violation"]["evaluation"]["matrix"]["ordered_audit"])
        self.assertTrue(by_case["H_pending_approval"]["evaluation"]["overall"]["passed"])

    def test_inline_script_syntax_with_node_if_available(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node not available")
        start = self.html.index("<script>") + len("<script>")
        end = self.html.index("</script>", start)
        script = self.html[start:end]
        with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False, encoding="utf-8") as handle:
            handle.write(script)
            temp_path = handle.name
        try:
            proc = subprocess.run(
                [node, "--check", temp_path],
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
        finally:
            Path(temp_path).unlink(missing_ok=True)


if __name__ == "__main__":
    unittest.main()
