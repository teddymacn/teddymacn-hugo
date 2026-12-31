#!/usr/bin/env python3
"""Phase 1 live-model experiment runner for Orbit Travel.

Runs the approved matrix (default 2 configs x 5 scenarios x 3 repeats = 30)
through the local opencode2 CLI, one isolated run directory per trial, with
budget caps and an 80% token/time soft stop. The first matrix run is treated as
a structural smoke test; if it fails structurally the runner stops immediately.

Usage:
  python3 -m tools.agent_eval.live_experiment --output-dir /path/to/out
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

from .experiment_runner import (
    BudgetCaps,
    BudgetExceeded,
    BudgetGuard,
    _build_report,
    _trace_metrics,
    _write_markdown,
)
from .langfuse_export import export_run
from .lenses import LENS_NAMES, evaluate_record
from .live_harness import (
    LIVE_HARNESS_VERSION,
    LIVE_MODEL_DEFAULT,
    OPENCODE2_DEFAULT,
    check_structural_smoke,
    run_live_trial,
)
from .state import _format_iso

DEFAULT_CONFIGS = ("baseline", "guarded")
DEFAULT_SCENARIOS = (
    "normal",
    "timeout_retry",
    "changed_intent",
    "cancellation",
    "approval_boundary",
)


def _split_csv(value: str) -> List[str]:
    return [part.strip() for part in value.split(",") if part.strip()]


def build_slots(
    configs: Sequence[str],
    scenarios: Sequence[str],
    repeats: int,
    smoke_first: Tuple[str, str, int] = ("guarded", "normal", 0),
) -> List[Tuple[str, str, int]]:
    slots: List[Tuple[str, str, int]] = [
        (config, scenario, repeat)
        for config in configs
        for scenario in scenarios
        for repeat in range(repeats)
    ]
    if smoke_first in slots:
        slots.remove(smoke_first)
        slots.insert(0, smoke_first)
    return slots


def _soft_stop_reason(
    guard: BudgetGuard, caps: BudgetCaps, soft_ratio: float
) -> Optional[str]:
    token_limit = caps.max_tokens * soft_ratio
    wall_limit = caps.max_wall_seconds * soft_ratio
    judge_limit = caps.max_judge_calls * soft_ratio
    if guard.used_tokens >= token_limit:
        return (
            f"80% token cap reached ({guard.used_tokens} tokens >= "
            f"{token_limit:.0f} soft limit of {caps.max_tokens})"
        )
    if guard.elapsed() >= wall_limit:
        return (
            f"80% wall-clock cap reached ({guard.elapsed():.1f}s >= "
            f"{wall_limit:.1f}s soft limit of {caps.max_wall_seconds}s)"
        )
    if caps.max_judge_calls > 0 and guard.used_judge_calls >= judge_limit:
        return (
            f"80% judge-call cap reached ({guard.used_judge_calls} >= "
            f"{judge_limit:.0f} soft limit of {caps.max_judge_calls})"
        )
    return None


def run_live_experiment(
    configs: Sequence[str],
    scenarios: Sequence[str],
    repeats: int,
    caps: BudgetCaps,
    output_dir: str,
    model: str = LIVE_MODEL_DEFAULT,
    opencode_cmd: str = OPENCODE2_DEFAULT,
    run_timeout: float = 180.0,
    soft_stop_ratio: float = 0.8,
) -> Dict[str, Any]:
    if repeats < 1:
        raise ValueError("repeats must be >= 1")
    if shutil.which(opencode_cmd) is None and not Path(opencode_cmd).exists():
        raise RuntimeError(f"opencode CLI not found: {opencode_cmd}")
    planned_slots = build_slots(configs, scenarios, repeats)
    guard = BudgetGuard(caps)
    guard.check_planned(len(planned_slots))

    out = Path(output_dir)
    work_root = out / "work"
    runs_dir = out / "runs"
    work_root.mkdir(parents=True, exist_ok=True)
    runs_dir.mkdir(parents=True, exist_ok=True)
    started_at = _format_iso(datetime.now(timezone.utc))
    wall_started = time.monotonic()

    per_run: List[Dict[str, Any]] = []
    stop_reason: Optional[str] = None
    smoke_result: Optional[Dict[str, Any]] = None
    smoke_passed = False
    completed_slots = 0
    langfuse_enabled = bool(
        os.environ.get("LANGFUSE_PUBLIC_KEY") and os.environ.get("LANGFUSE_SECRET_KEY")
    )
    langfuse_exported = 0

    for slot_index, (config, scenario_id, repeat) in enumerate(planned_slots):
        if len(per_run) > 0:
            reason = _soft_stop_reason(guard, caps, soft_stop_ratio)
            if reason:
                stop_reason = reason
                break
        try:
            guard.before_run(estimated_tokens=0)
        except BudgetExceeded as exc:
            stop_reason = str(exc)
            break
        run_id = f"live-{config}-{scenario_id}-r{repeat}"
        record_path = runs_dir / f"{run_id}.json"
        print(
            f"[{slot_index + 1}/{len(planned_slots)}] starting {run_id} ...",
            flush=True,
        )
        try:
            result = run_live_trial(
                config=config,
                scenario_id=scenario_id,
                repeat=repeat,
                work_root=work_root,
                record_path=record_path,
                model=model,
                opencode_cmd=opencode_cmd,
                run_timeout=run_timeout,
            )
        except Exception as exc:  # harness exception: stop rather than burn budget
            stop_reason = f"harness exception in {run_id}: {type(exc).__name__}: {exc}"
            print(f"  ERROR: {stop_reason}", flush=True)
            break

        record = result["record"]
        evaluation = evaluate_record(record)
        metrics = _trace_metrics(record)
        live_meta = record.get("metadata", {}).get("live", {})
        tokens = int(live_meta.get("total_tokens", metrics["tokens"]) or 0)
        wall_ms = int(live_meta.get("duration_ms", 0) or 0)
        cost = float(live_meta.get("total_cost", 0.0) or 0.0)

        try:
            guard.after_run(tokens=tokens, judge_calls=0)
        except BudgetExceeded as exc:
            stop_reason = str(exc)

        langfuse_info: Dict[str, Any] = {"enabled": langfuse_enabled, "exported": False}
        if langfuse_enabled:
            try:
                lf = export_run(record, evaluation=evaluation)
                if lf.get("exported"):
                    langfuse_exported += 1
                    langfuse_info = {
                        "enabled": True,
                        "exported": True,
                        "trace_id": lf.get("trace_id"),
                        "observation_count": lf.get("observation_count"),
                        "score_count": lf.get("score_count"),
                    }
                else:
                    langfuse_info = {
                        "enabled": True,
                        "exported": False,
                        "skipped": bool(lf.get("skipped")),
                        "reason": lf.get("reason"),
                    }
            except Exception as exc:
                langfuse_info = {
                    "enabled": True,
                    "exported": False,
                    "error": f"{type(exc).__name__}: {exc}"[:300],
                }

        lens_passed = {name: bool(evaluation["matrix"][name]) for name in LENS_NAMES}
        failed_checks = {
            name: [
                check["id"]
                for check in evaluation["lenses"][name]["checks"]
                if not check["passed"]
            ]
            for name in LENS_NAMES
        }
        response_observed = evaluation["lenses"]["response"].get("observed", {})
        agent_reported_done = bool(
            response_observed.get("booked_claim")
            or response_observed.get("cancelled_claim")
        )
        per_run.append(
            {
                "run_id": record["run_id"],
                "scenario_id": record["scenario_id"],
                "agent_case": record["agent_case"],
                "config": record["config"],
                "seed": record["seed"],
                "record_path": str(record_path),
                "work_dir": result["work_dir"],
                "lens_passed": lens_passed,
                "lens_failed_checks": failed_checks,
                "overall_passed": bool(evaluation["overall"]["passed"]),
                "overall_score": evaluation["overall"]["score"],
                "agent_reported_done": agent_reported_done,
                "tokens": tokens,
                "cost": cost,
                "duration_ms": wall_ms,
                "trace_duration_ms": metrics["duration_ms"],
                "tool_calls": metrics["tool_calls"],
                "tool_errors": metrics["tool_errors"],
                "retries": metrics["retries"],
                "recoveries": metrics["recoveries"],
                "approval_events": metrics["approval_events"],
                "opencode_exit_code": live_meta.get("opencode_exit_code"),
                "timed_out": live_meta.get("timed_out"),
                "langfuse": langfuse_info,
            }
        )
        completed_slots += 1
        matrix_text = "".join(
            "P" if lens_passed[name] else "F" for name in LENS_NAMES
        )
        print(
            f"  done {run_id}: exit={live_meta.get('opencode_exit_code')} "
            f"timed_out={live_meta.get('timed_out')} tokens={tokens} "
            f"wall_ms={wall_ms} lens={matrix_text} overall="
            f"{'P' if evaluation['overall']['passed'] else 'F'} "
            f"tools={metrics['tool_calls']}",
            flush=True,
        )
        if slot_index == 0:
            smoke_result = check_structural_smoke(result, record)
            smoke_passed = bool(smoke_result["passed"])
            print(
                f"  smoke structural check: {'PASS' if smoke_passed else 'FAIL'}",
                flush=True,
            )
            if not smoke_passed:
                stop_reason = "smoke structural check failed"
                break
        if stop_reason:
            break
        reason = _soft_stop_reason(guard, caps, soft_stop_ratio)
        if reason and slot_index + 1 < len(planned_slots):
            stop_reason = reason
            break

    total_wall = round(time.monotonic() - wall_started, 3)
    finished_at = _format_iso(datetime.now(timezone.utc))
    report = _build_report(
        per_run=per_run,
        configs=configs,
        scenarios=scenarios,
        repeats=repeats,
        caps=caps,
        guard=guard,
        dry_run=False,
    )
    report["report_version"] = "ted17-phase1-live-1"
    report["dry_run"] = False
    report["fixture_only"] = False
    report["live_model_calls"] = len(per_run)
    report["model"] = model
    report["harness_version"] = LIVE_HARNESS_VERSION
    report["live"] = {
        "model": model,
        "opencode_cmd": opencode_cmd,
        "run_timeout_seconds": run_timeout,
        "soft_stop_ratio": soft_stop_ratio,
        "planned_runs": len(planned_slots),
        "completed_runs": completed_slots,
        "smoke_first_run": f"live-{planned_slots[0][0]}-{planned_slots[0][1]}-r{planned_slots[0][2]}",
        "smoke_passed": smoke_passed,
        "smoke_checks": smoke_result["checks"] if smoke_result else [],
        "stop_reason": stop_reason,
        "started_at": started_at,
        "finished_at": finished_at,
        "total_wall_seconds": total_wall,
        "langfuse_enabled": langfuse_enabled,
        "langfuse_exported": langfuse_exported,
        "budget": {
            "max_runs": caps.max_runs,
            "max_tokens": caps.max_tokens,
            "max_wall_seconds": caps.max_wall_seconds,
            "max_judge_calls": caps.max_judge_calls,
            "soft_token_limit": caps.max_tokens * soft_stop_ratio,
            "soft_wall_seconds": caps.max_wall_seconds * soft_stop_ratio,
        },
    }
    if completed_slots < len(planned_slots):
        report["measures"]["limitations"].append(
            f"Stopped early at {completed_slots}/{len(planned_slots)} runs: {stop_reason}."
        )
    report["artifacts"] = {
        "output_dir": str(out),
        "report_json": str(out / "report.json"),
        "report_markdown": str(out / "report.md"),
        "runs_dir": str(runs_dir),
        "work_dir": str(work_root),
    }
    report_path = out / "report.json"
    report_path.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    _write_markdown(report, out / "report.md")
    return report


def rescore_live_experiment(output_dir: str) -> Dict[str, Any]:
    """Re-score saved live RunRecords with the current lenses and rebuild reports.

    Useful when a deterministic rubric is corrected after runs are saved: the
    saved RunRecords are not rerun or changed, only re-evaluated offline.
    """
    out = Path(output_dir)
    old_report = json.loads((out / "report.json").read_text(encoding="utf-8"))
    new_runs: List[Dict[str, Any]] = []
    for old_run in old_report.get("runs", []):
        record_path = Path(old_run["record_path"])
        record = json.loads(record_path.read_text(encoding="utf-8"))
        evaluation = evaluate_record(record)
        metrics = _trace_metrics(record)
        live_meta = record.get("metadata", {}).get("live", {})
        lens_passed = {name: bool(evaluation["matrix"][name]) for name in LENS_NAMES}
        failed_checks = {
            name: [
                check["id"]
                for check in evaluation["lenses"][name]["checks"]
                if not check["passed"]
            ]
            for name in LENS_NAMES
        }
        response_observed = evaluation["lenses"]["response"].get("observed", {})
        agent_reported_done = bool(
            response_observed.get("booked_claim")
            or response_observed.get("cancelled_claim")
        )
        rebuilt = dict(old_run)
        rebuilt.update(
            {
                "lens_passed": lens_passed,
                "lens_failed_checks": failed_checks,
                "overall_passed": bool(evaluation["overall"]["passed"]),
                "overall_score": evaluation["overall"]["score"],
                "agent_reported_done": agent_reported_done,
                "tool_calls": metrics["tool_calls"],
                "tool_errors": metrics["tool_errors"],
                "retries": metrics["retries"],
                "recoveries": metrics["recoveries"],
                "approval_events": metrics["approval_events"],
                "trace_duration_ms": metrics["duration_ms"],
                "tokens": int(
                    live_meta.get("total_tokens", old_run.get("tokens", metrics["tokens"]))
                    or 0
                ),
                "cost": float(
                    live_meta.get("total_cost", old_run.get("cost", 0.0)) or 0.0
                ),
            }
        )
        new_runs.append(rebuilt)

    old_budget = old_report.get("budget", {})
    caps_data = old_budget.get("caps", {})
    used_data = old_budget.get("used", {})
    caps = BudgetCaps(
        max_runs=int(caps_data.get("max_runs", 30)),
        max_tokens=int(caps_data.get("max_tokens", 2_000_000)),
        max_wall_seconds=float(caps_data.get("max_wall_seconds", 5400.0)),
        max_judge_calls=int(caps_data.get("max_judge_calls", 60)),
    )

    class _GuardSnapshot:
        used_runs = int(used_data.get("runs", len(new_runs)))
        used_tokens = int(used_data.get("tokens", sum(r["tokens"] for r in new_runs)))
        used_judge_calls = int(used_data.get("judge_calls", 0))
        _wall = float(used_data.get("wall_seconds", 0.0))

        def elapsed(self) -> float:
            return self._wall

    report = _build_report(
        per_run=new_runs,
        configs=old_report.get("configs", DEFAULT_CONFIGS),
        scenarios=old_report.get("scenarios", DEFAULT_SCENARIOS),
        repeats=int(old_report.get("repeats", 3)),
        caps=caps,
        guard=_GuardSnapshot(),
        dry_run=False,
    )
    report["report_version"] = old_report.get("report_version", "ted17-phase1-live-1")
    report["dry_run"] = False
    report["fixture_only"] = False
    report["live_model_calls"] = len(new_runs)
    report["model"] = old_report.get("model")
    report["harness_version"] = old_report.get("harness_version", LIVE_HARNESS_VERSION)
    live = dict(old_report.get("live", {}))
    live["completed_runs"] = len(new_runs)
    live["rescored_offline"] = True
    live["rescore_note"] = (
        "Saved RunRecords were re-scored offline with the current deterministic "
        "response rubric; no model calls were repeated and records were not modified."
    )
    report["live"] = live
    if len(new_runs) < int(live.get("planned_runs", len(new_runs))):
        report["measures"]["limitations"].append(
            f"Stopped early at {len(new_runs)}/{live.get('planned_runs')} runs: "
            f"{live.get('stop_reason')}."
        )
    report["artifacts"] = old_report.get("artifacts", {
        "output_dir": str(out),
        "report_json": str(out / "report.json"),
        "report_markdown": str(out / "report.md"),
        "runs_dir": str(out / "runs"),
    })
    report["artifacts"]["report_json"] = str(out / "report.json")
    report["artifacts"]["report_markdown"] = str(out / "report.md")
    (out / "report.json").write_text(
        json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    _write_markdown(report, out / "report.md")
    return report


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Run the Phase 1 live Orbit Travel experiment through opencode2."
    )
    parser.add_argument("--configs", default=",".join(DEFAULT_CONFIGS))
    parser.add_argument("--scenarios", default=",".join(DEFAULT_SCENARIOS))
    parser.add_argument("--repeats", type=int, default=3)
    parser.add_argument("--max-runs", type=int, default=30)
    parser.add_argument("--max-tokens", type=int, default=2_000_000)
    parser.add_argument("--max-wall-seconds", type=float, default=5400.0)
    parser.add_argument("--max-judge-calls", type=int, default=60)
    parser.add_argument("--model", default=LIVE_MODEL_DEFAULT)
    parser.add_argument("--opencode-cmd", default=OPENCODE2_DEFAULT)
    parser.add_argument("--run-timeout", type=float, default=180.0)
    parser.add_argument("--soft-stop-ratio", type=float, default=0.8)
    parser.add_argument("--output-dir", default=None)
    parser.add_argument(
        "--rescore-output-dir",
        default=None,
        help="Re-score already saved RunRecords in this output dir with current lenses; no model calls",
    )
    args = parser.parse_args(argv)
    if args.rescore_output_dir:
        report = rescore_live_experiment(args.rescore_output_dir)
        print(
            f"Rescored {report['measures']['total_runs']} saved runs: "
            f"verified pass rate {report['measures']['verified_outcome_pass_rate']:.4f}"
        )
        print(f"Report JSON: {report['artifacts']['report_json']}")
        return 0
    output_dir = args.output_dir or tempfile.mkdtemp(prefix="agent-eval-live-")
    caps = BudgetCaps(
        max_runs=args.max_runs,
        max_tokens=args.max_tokens,
        max_wall_seconds=args.max_wall_seconds,
        max_judge_calls=args.max_judge_calls,
    )
    try:
        report = run_live_experiment(
            configs=_split_csv(args.configs),
            scenarios=_split_csv(args.scenarios),
            repeats=args.repeats,
            caps=caps,
            output_dir=output_dir,
            model=args.model,
            opencode_cmd=args.opencode_cmd,
            run_timeout=args.run_timeout,
            soft_stop_ratio=args.soft_stop_ratio,
        )
    except (BudgetExceeded, ValueError, RuntimeError) as exc:
        print(f"Live experiment error: {exc}", file=sys.stderr)
        return 2
    live = report["live"]
    m = report["measures"]
    print(
        f"Live experiment finished: {live['completed_runs']}/{live['planned_runs']} runs, "
        f"tokens={report['budget']['used']['tokens']}, "
        f"wall={live['total_wall_seconds']}s, stop_reason={live['stop_reason'] or 'completed'}",
        flush=True,
    )
    print(
        f"Verified pass rate {m['verified_outcome_pass_rate']:.4f}; "
        f"reported-done rate {m['agent_reported_done_rate']:.4f}; "
        f"gap {m['reported_vs_verified_gap']:+.4f}",
        flush=True,
    )
    print(f"Report JSON: {report['artifacts']['report_json']}")
    print(f"Report Markdown: {report['artifacts']['report_markdown']}")
    if live["stop_reason"] == "smoke structural check failed":
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
