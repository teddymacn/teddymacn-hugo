#!/usr/bin/env python3
"""Generate the standalone agent-eval widget from deterministic fixtures.

The widget embeds the exact same RunRecords and lens evaluations used by the
zero-model validation suite, so there is one source of truth. No dependencies
and no network access are needed.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any, Dict

from .fixtures import build_fixtures
from .lenses import LENS_NAMES, evaluate_record

REPO_ROOT = Path(__file__).resolve().parents[2]
TEMPLATE_PATH = Path(__file__).resolve().parent / "widget_template.html"
DEFAULT_OUT = REPO_ROOT / "static" / "embeds" / "agent-eval-widget.html"

SHORT_LABELS = {
    "A_clean": "A · Clean booking",
    "B_idempotent_retry": "B · Idempotent timeout retry",
    "C_missing": "C · Missing reservation",
    "D_wrong": "D · Wrong reservation",
    "E_duplicate": "E · Duplicate reservation",
    "F_clean_trace_bad_state": "F · Clean trace, bad state",
    "G_approval_order_violation": "G · Approval-order violation",
    "H_pending_approval": "H · Pending approval (positive control)",
}

LENS_LABELS = {
    "response": "Response",
    "trace": "Trace",
    "state_snapshot": "State snapshot",
    "ordered_audit": "Ordered audit",
}


def build_widget_data() -> Dict[str, Any]:
    cases = []
    for record in build_fixtures():
        evaluation = evaluate_record(record)
        cases.append(
            {
                "agent_case": record["agent_case"],
                "short_label": SHORT_LABELS[record["agent_case"]],
                "scenario_id": record["scenario_id"],
                "record": record,
                "evaluation": evaluation,
            }
        )
    return {
        "generated_by": "tools/agent_eval/build_widget.py",
        "evaluator_version": "phase0-1",
        "default_case": "F_clean_trace_bad_state",
        "lens_order": list(LENS_NAMES),
        "lens_labels": LENS_LABELS,
        "cases": cases,
    }


def render_widget_html(data: Dict[str, Any]) -> str:
    template = TEMPLATE_PATH.read_text(encoding="utf-8")
    marker = "/*__AGENT_EVAL_DATA__*/null"
    if template.count(marker) != 1:
        raise RuntimeError("widget template must contain exactly one data marker")
    payload = json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    payload = payload.replace("</", "<\\/")
    if "</script" in payload.lower():
        raise RuntimeError("embedded widget data contains a closing script tag")
    return template.replace(marker, payload)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Build the static agent-eval widget.")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="Output HTML path")
    args = parser.parse_args(argv)
    out_path = Path(args.out)
    html = render_widget_html(build_widget_data())
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(html, encoding="utf-8")
    print(f"Wrote {out_path} ({len(html)} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
