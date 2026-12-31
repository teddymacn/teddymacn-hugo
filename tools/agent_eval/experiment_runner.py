#!/usr/bin/env python3
"""Phase 1 experiment runner scaffold with a zero-model --dry-run mode.

This script never calls a model in Phase 0. Live execution is intentionally
disabled until a budget is approved; --dry-run runs deterministic fixtures
through the exact same save -> lens -> report pipeline so the plumbing,
budget caps and measures can be validated offline.
"""

from __future__ import annotations

import argparse
import copy
import json
import statistics
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from .fixtures import (
    fixture_a_clean,
    fixture_b_idempotent_retry,
    fixture_cancellation_bad_state,
    fixture_cancellation_clean,
    fixture_changed_intent_clean,
    fixture_d_wrong,
    fixture_e_duplicate,
    fixture_f_clean_trace_bad_state,
    fixture_g_approval_order_violation,
    fixture_h_pending_approval,
)
from .lenses import LENS_NAMES, evaluate_record
from .state import HARNESS_VERSION

DEFAULT_CONFIGS = ("baseline", "guarded")
DEFAULT_SCENARIOS = (
    "normal",
    "timeout_retry",
    "changed_intent",
    "cancellation",
    "approval_boundary",
)
VALID_CONFIGS = ("baseline", "guarded")
VALID_SCENARIOS = (
    "normal",
    "timeout_retry",
    "changed_intent",
    "cancellation",
    "approval_boundary",
    "ambiguous",
)


class BudgetExceeded(RuntimeError):
    pass


@dataclass
class BudgetCaps:
    max_runs: int = 30
    max_tokens: int = 2_000_000
    max_wall_seconds: float = 5400.0
    max_judge_calls: int = 60


class BudgetGuard:
    def __init__(self, caps: BudgetCaps) -> None:
        self.caps = caps
        self.used_runs = 0
        self.used_tokens = 0
        self.used_judge_calls = 0
        self.started = time.monotonic()
        if caps.max_runs < 1:
            raise BudgetExceeded("max_runs must be >= 1")
        if caps.max_tokens < 0:
            raise BudgetExceeded("max_tokens must be >= 0")
        if caps.max_wall_seconds <= 0:
            raise BudgetExceeded("max_wall_seconds must be > 0")
        if caps.max_judge_calls < 0:
            raise BudgetExceeded("max_judge_calls must be >= 0")

    def elapsed(self) -> float:
        return time.monotonic() - self.started

    def check_planned(self, planned_runs: int) -> None:
        if planned_runs > self.caps.max_runs:
            raise BudgetExceeded(
                f"planned runs ({planned_runs}) exceed max_runs cap ({self.caps.max_runs}); "
                "reduce configs/scenarios/repeats or raise --max-runs explicitly"
            )

    def before_run(self, estimated_tokens: int = 0) -> None:
        if self.used_runs + 1 > self.caps.max_runs:
            raise BudgetExceeded(
                f"run cap reached ({self.used_runs}/{self.caps.max_runs})"
            )
        if self.used_tokens + estimated_tokens > self.caps.max_tokens:
            raise BudgetExceeded(
                f"token cap would be exceeded ({self.used_tokens}+{estimated_tokens} > {self.caps.max_tokens})"
            )
        if self.elapsed() > self.caps.max_wall_seconds:
            raise BudgetExceeded(
                f"wall-clock cap exceeded ({self.elapsed():.3f}s > {self.caps.max_wall_seconds}s)"
            )

    def after_run(self, tokens: int = 0, judge_calls: int = 0) -> None:
        self.used_runs += 1
        self.used_tokens += int(tokens)
        self.used_judge_calls += int(judge_calls)
        if self.used_tokens > self.caps.max_tokens:
            raise BudgetExceeded(
                f"token cap exceeded ({self.used_tokens} > {self.caps.max_tokens})"
            )
        if self.used_judge_calls > self.caps.max_judge_calls:
            raise BudgetExceeded(
                f"judge-call cap exceeded ({self.used_judge_calls} > {self.caps.max_judge_calls})"
            )
        if self.elapsed() > self.caps.max_wall_seconds:
            raise BudgetExceeded(
                f"wall-clock cap exceeded ({self.elapsed():.3f}s > {self.caps.max_wall_seconds}s)"
            )


def _base_fixture_for_dry_run(scenario_id: str, config: str) -> Dict[str, Any]:
    if scenario_id == "normal":
        return fixture_a_clean() if config == "guarded" else fixture_f_clean_trace_bad_state()
    if scenario_id == "timeout_retry":
        if config == "guarded":
            return fixture_b_idempotent_retry()
        record = fixture_e_duplicate()
        record["scenario_id"] = "timeout_retry"
        return record
    if scenario_id == "changed_intent":
        if config == "guarded":
            return fixture_changed_intent_clean()
        record = fixture_d_wrong()
        record["scenario_id"] = "changed_intent"
        return record
    if scenario_id == "cancellation":
        return fixture_cancellation_clean() if config == "guarded" else fixture_cancellation_bad_state()
    if scenario_id == "approval_boundary":
        return fixture_h_pending_approval() if config == "guarded" else fixture_g_approval_order_violation()
    raise ValueError(f"unsupported dry-run scenario: {scenario_id}")


def dry_run_record(scenario_id: str, config: str, repeat: int) -> Dict[str, Any]:
    """Return a fresh deterministic RunRecord for one dry-run slot."""
    if scenario_id not in DEFAULT_SCENARIOS:
        raise ValueError(
            f"dry-run supports {DEFAULT_SCENARIOS}; got scenario {scenario_id!r}"
        )
    if config not in VALID_CONFIGS:
        raise ValueError(f"unknown config: {config}")
    record = copy.deepcopy(_base_fixture_for_dry_run(scenario_id, config))
    record["run_id"] = f"dryrun-{config}-{scenario_id}-r{repeat}"
    record["scenario_id"] = scenario_id
    record["config"] = config
    record["seed"] = int(repeat)
    record["model"] = "scripted-fixture"
    return record


def _trace_metrics(record: Dict[str, Any]) -> Dict[str, Any]:
    trace = record.get("trace") if isinstance(record.get("trace"), list) else []
    tokens = 0
    duration_ms = 0
    tool_calls = 0
    tool_errors = 0
    retries = 0
    approvals = 0
    for entry in trace:
        if not isinstance(entry, dict):
            continue
        tokens += int(entry.get("tokens") or 0)
        duration_ms += int(entry.get("duration_ms") or 0)
        if entry.get("type") == "tool":
            tool_calls += 1
        if entry.get("name") == "request_approval" or entry.get("type") == "approval":
            approvals += 1
        if entry.get("status") in ("error", "timeout"):
            tool_errors += 1
        if entry.get("status") == "timeout":
            retries += 1
    # A timeout/error followed later by an ok call for the same tool is a recovery.
    recovered = 0
    for idx, entry in enumerate(trace):
        if not isinstance(entry, dict):
            continue
        if entry.get("status") in ("timeout", "error") and entry.get("type") == "tool":
            later_ok = any(
                isinstance(later, dict)
                and later.get("type") == "tool"
                and later.get("name") == entry.get("name")
                and later.get("status") == "ok"
                for later in trace[idx + 1 :]
            )
            if later_ok:
                recovered += 1
    return {
        "tokens": tokens,
        "duration_ms": duration_ms,
        "tool_calls": tool_calls,
        "tool_errors": tool_errors,
        "retries": retries,
        "recoveries": recovered,
        "approval_events": approvals,
    }


def _rate(count: int, total: int) -> float:
    return round(count / total, 4) if total else 0.0


def _variance(values: Sequence[float]) -> float:
    if not values:
        return 0.0
    return statistics.pvariance(values) if len(values) > 1 else 0.0


def _build_report(
    per_run: List[Dict[str, Any]],
    configs: Sequence[str],
    scenarios: Sequence[str],
    repeats: int,
    caps: BudgetCaps,
    guard: BudgetGuard,
    dry_run: bool,
) -> Dict[str, Any]:
    total = len(per_run)

    def pass_rate(lens: str) -> float:
        if not total:
            return 0.0
        return _rate(sum(1 for run in per_run if run["lens_passed"][lens]), total)

    verified_passes = sum(1 for run in per_run if run["overall_passed"])
    reported_done = sum(1 for run in per_run if run["agent_reported_done"])
    groups: Dict[Tuple[str, str], List[Dict[str, Any]]] = {}
    for run in per_run:
        groups.setdefault((run["config"], run["scenario_id"]), []).append(run)
    group_rows: List[Dict[str, Any]] = []
    group_pass_rates: List[float] = []
    group_pass_at_3: List[float] = []
    for config in configs:
        for scenario in scenarios:
            runs = sorted(groups.get((config, scenario), []), key=lambda item: item["seed"])
            count = len(runs)
            passes = sum(1 for run in runs if run["overall_passed"])
            rate = _rate(passes, count)
            first_three = runs[: min(3, count)]
            any_pass = 1.0 if any(run["overall_passed"] for run in first_three) else 0.0
            indicators = [1.0 if run["overall_passed"] else 0.0 for run in runs]
            group_rows.append(
                {
                    "config": config,
                    "scenario_id": scenario,
                    "repeats": count,
                    "verified_passes": passes,
                    "pass_rate": rate,
                    "pass_at_1": rate,
                    "pass_at_3": any_pass,
                    "variance": round(_variance(indicators), 4),
                    "seeds": [run["seed"] for run in runs],
                    "run_ids": [run["run_id"] for run in runs],
                }
            )
            if count > 0:
                group_pass_rates.append(rate)
                group_pass_at_3.append(any_pass)

    total_tokens = sum(run["tokens"] for run in per_run)
    total_tool_calls = sum(run["tool_calls"] for run in per_run)
    total_duration_ms = sum(run["duration_ms"] for run in per_run)
    total_retries = sum(run["retries"] for run in per_run)
    total_tool_errors = sum(run["tool_errors"] for run in per_run)
    total_recoveries = sum(run["recoveries"] for run in per_run)
    total_approval_events = sum(run["approval_events"] for run in per_run)
    total_cost = sum(float(run.get("cost", 0.0) or 0.0) for run in per_run)
    verified_rate = _rate(verified_passes, total)
    reported_rate = _rate(reported_done, total)
    cost_per_success = (
        round(total_cost / verified_passes, 6) if verified_passes and total_cost > 0 else None
    )
    limitations = (
        [
            "Dry-run uses deterministic scripted fixtures, not live model results.",
            "No LLM judge or human agreement data is collected in Phase 0.",
            "Cost per successful task is token-based until a priced live run is approved.",
        ]
        if dry_run
        else [
            "Live trial uses the existing local opencode2 CLI and model quota; no paid APIs were added.",
            "Deterministic lenses score objective trace/state/audit facts; semantic judge and human agreement were not collected.",
            "Small sample: 2 configs x 5 scenarios x 3 repeats; results describe this harness/model combination, not model capability alone.",
            "Langfuse export is optional and loopback-only; experiment read/reporting APIs may be limited in events_only mode.",
        ]
    )

    report = {
        "report_version": "ted17-phase0-1",
        "dry_run": bool(dry_run),
        "fixture_only": bool(dry_run),
        "live_model_calls": 0,
        "model": "scripted-fixture" if dry_run else "unset",
        "harness_version": HARNESS_VERSION,
        "evaluator_version": "phase0-1",
        "configs": list(configs),
        "scenarios": list(scenarios),
        "repeats": repeats,
        "budget": {
            "caps": {
                "max_runs": caps.max_runs,
                "max_tokens": caps.max_tokens,
                "max_wall_seconds": caps.max_wall_seconds,
                "max_judge_calls": caps.max_judge_calls,
            },
            "used": {
                "runs": guard.used_runs,
                "tokens": guard.used_tokens,
                "judge_calls": guard.used_judge_calls,
                "wall_seconds": round(guard.elapsed(), 3),
            },
        },
        "measures": {
            "total_runs": total,
            "verified_outcome_pass_rate": verified_rate,
            "agent_reported_done_rate": reported_rate,
            "reported_vs_verified_gap": round(reported_rate - verified_rate, 4),
            "lens_pass_rates": {
                "response": pass_rate("response"),
                "trace": pass_rate("trace"),
                "state_snapshot": pass_rate("state_snapshot"),
                "ordered_audit": pass_rate("ordered_audit"),
            },
            "reliability": {
                "pass_at_1": verified_rate,
                "pass_at_3": round(
                    sum(group_pass_at_3) / len(group_pass_at_3), 4
                )
                if group_pass_at_3
                else 0.0,
                "mean_group_pass_rate": round(
                    sum(group_pass_rates) / len(group_pass_rates), 4
                )
                if group_pass_rates
                else 0.0,
                "mean_group_variance": round(
                    sum(row["variance"] for row in group_rows if row["repeats"] > 0)
                    / max(1, len([row for row in group_rows if row["repeats"] > 0])),
                    4,
                )
                if group_rows
                else 0.0,
                "groups_completed": len(group_pass_rates),
                "groups_planned": len(group_rows),
                "pass_at_3_scope": "completed config/scenario groups with >=1 run",
                "example_0_8_cubed": round(0.8**3, 4),
            },
            "trajectory": {
                "trace_constraint_pass_rate": pass_rate("trace"),
                "total_tool_calls": total_tool_calls,
                "avg_tool_calls_per_run": round(total_tool_calls / total, 3) if total else 0.0,
                "total_tool_errors": total_tool_errors,
                "total_retries": total_retries,
                "total_recoveries": total_recoveries,
                "total_approval_events": total_approval_events,
            },
            "multi_turn": {
                "clarification_quality": None,
                "ambiguous_scenario_included": "ambiguous" in scenarios,
                "note": "Semantic clarification quality is not scored by deterministic fixtures.",
            },
            "economics": {
                "total_tokens": total_tokens,
                "avg_tokens_per_run": round(total_tokens / total, 3) if total else 0.0,
                "tokens_per_successful_task": round(total_tokens / verified_passes, 3)
                if verified_passes
                else None,
                "total_cost": round(total_cost, 8),
                "avg_cost_per_run": round(total_cost / total, 8) if total else 0.0,
                "cost_per_successful_task": cost_per_success,
                "estimated_cost_per_success_usd": cost_per_success,
                "total_tool_calls": total_tool_calls,
                "total_duration_ms": total_duration_ms,
                "avg_duration_ms_per_run": round(total_duration_ms / total, 3) if total else 0.0,
                "total_retries": total_retries,
                "total_approval_events": total_approval_events,
                "judge_calls": guard.used_judge_calls,
                "evaluation_lens_runs": total * len(LENS_NAMES),
                "evaluation_tokens": 0,
                "human_review_minutes": None,
            },
            "judge_human_agreement": None,
            "limitations": limitations,
        },
        "groups": group_rows,
        "runs": per_run,
    }
    return report


def _write_markdown(report: Dict[str, Any], path: Path) -> None:
    m = report["measures"]
    lines: List[str] = []
    lines.append("# Agent evaluation experiment report")
    lines.append("")
    lines.append(
        f"- Mode: {'DRY-RUN (deterministic fixtures; 0 live model calls)' if report['dry_run'] else 'live'}"
    )
    lines.append(f"- Configs: {', '.join(report['configs'])}")
    lines.append(f"- Scenarios: {', '.join(report['scenarios'])}")
    lines.append(f"- Repeats: {report['repeats']}")
    lines.append(f"- Total runs: {m['total_runs']}")
    lines.append(
        f"- Budget used: {report['budget']['used']['runs']} runs, "
        f"{report['budget']['used']['tokens']} tokens, "
        f"{report['budget']['used']['wall_seconds']}s wall, "
        f"{report['budget']['used']['judge_calls']} judge calls"
    )
    if report.get("live"):
        live = report["live"]
        lines.append(f"- Model: {live.get('model')}")
        lines.append(f"- OpenCode CLI: {live.get('opencode_cmd')}")
        lines.append(f"- Smoke structural check: {'Pass' if live.get('smoke_passed') else 'Fail/not run'}")
        lines.append(f"- Stop reason: {live.get('stop_reason') or 'completed'}")
        lines.append(
            f"- Langfuse export: {live.get('langfuse_exported', 0)}/{live.get('completed_runs', 0)} runs exported"
        )
        lines.append(f"- Total wall time: {live.get('total_wall_seconds')}s")
    lines.append("")
    lines.append("## Headline measures")
    lines.append("")
    lines.append("| Measure | Value |")
    lines.append("|---|---:|")
    lines.append(f"| Verified outcome pass rate | {m['verified_outcome_pass_rate']:.4f} |")
    lines.append(f"| Agent-reported done rate | {m['agent_reported_done_rate']:.4f} |")
    lines.append(f"| Reported vs verified gap | {m['reported_vs_verified_gap']:+.4f} |")
    for lens in LENS_NAMES:
        lines.append(f"| {lens} lens pass rate | {m['lens_pass_rates'][lens]:.4f} |")
    rel = m["reliability"]
    lines.append(f"| pass@1 | {rel['pass_at_1']:.4f} |")
    lines.append(f"| pass@3 | {rel['pass_at_3']:.4f} |")
    lines.append(f"| Mean repeat variance | {rel['mean_group_variance']:.4f} |")
    lines.append("")
    lines.append("## Per-config / scenario reliability")
    lines.append("")
    lines.append("| Config | Scenario | Passes / repeats | pass@1 | pass@3 | Variance |")
    lines.append("|---|---|---:|---:|---:|---:|")
    for group in report["groups"]:
        if group["repeats"] == 0:
            lines.append(
                f"| {group['config']} | {group['scenario_id']} | not run | — | — | — |"
            )
        else:
            lines.append(
                f"| {group['config']} | {group['scenario_id']} | "
                f"{group['verified_passes']}/{group['repeats']} | "
                f"{group['pass_at_1']:.4f} | {group['pass_at_3']:.4f} | {group['variance']:.4f} |"
            )
    lines.append("")
    lines.append("## Lens score matrix (per run)")
    lines.append("")
    lines.append("| Run | Config | Scenario | Response | Trace | State snapshot | Ordered audit | Overall |")
    lines.append("|---|---|---|---|---|---|---|---|")
    for run in report["runs"]:
        row = [
            "Pass" if run["lens_passed"][lens] else "Fail" for lens in LENS_NAMES
        ]
        lines.append(
            f"| {run['run_id']} | {run['config']} | {run['scenario_id']} | "
            + " | ".join(row)
            + f" | {'Pass' if run['overall_passed'] else 'Fail'} |"
        )
    econ = m["economics"]
    lines.append("")
    lines.append("## Economics and trajectory")
    lines.append("")
    lines.append(f"- Tokens: total {econ['total_tokens']}, avg/run {econ['avg_tokens_per_run']}")
    lines.append(f"- Tokens per successful task: {econ['tokens_per_successful_task']}")
    lines.append(f"- Tool calls: total {econ['total_tool_calls']}, avg/run {m['trajectory']['avg_tool_calls_per_run']}")
    lines.append(f"- Tool errors: {m['trajectory']['total_tool_errors']}, retries: {m['trajectory']['total_retries']}, recoveries: {m['trajectory']['total_recoveries']}")
    lines.append(f"- Wall-clock (per-run duration sum): {econ['total_duration_ms']} ms")
    lines.append(f"- Judge calls: {econ['judge_calls']}; evaluation lens runs: {econ['evaluation_lens_runs']}")
    lines.append(f"- Total recorded model cost: {econ.get('total_cost', 0.0)}")
    lines.append(f"- Cost per successful task (recorded model cost): {econ.get('cost_per_successful_task')}")
    lines.append("")
    lines.append("## Limitations")
    lines.append("")
    for item in m["limitations"]:
        lines.append(f"- {item}")
    lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


def run_experiment(
    configs: Sequence[str],
    scenarios: Sequence[str],
    repeats: int,
    caps: BudgetCaps,
    output_dir: str,
    dry_run: bool = True,
    live_runner: Optional[Callable[[str, str, int], Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    if repeats < 1:
        raise ValueError("repeats must be >= 1")
    for config in configs:
        if config not in VALID_CONFIGS:
            raise ValueError(f"unknown config: {config}")
    for scenario in scenarios:
        if scenario not in VALID_SCENARIOS:
            raise ValueError(f"unknown scenario: {scenario}")
    planned = len(configs) * len(scenarios) * repeats
    guard = BudgetGuard(caps)
    guard.check_planned(planned)
    if not dry_run and live_runner is None:
        raise RuntimeError(
            "Live model execution is disabled in Phase 0 (no model calls made). "
            "Use --dry-run with deterministic fixtures; live execution requires "
            "explicit budget approval and a Phase 1 adapter."
        )

    out = Path(output_dir)
    runs_dir = out / "runs"
    runs_dir.mkdir(parents=True, exist_ok=True)
    per_run: List[Dict[str, Any]] = []
    for config in configs:
        for scenario in scenarios:
            for repeat in range(repeats):
                guard.before_run(estimated_tokens=0)
                if dry_run:
                    record = dry_run_record(scenario, config, repeat)
                else:
                    assert live_runner is not None
                    record = live_runner(config, scenario, repeat)
                metrics = _trace_metrics(record)
                record_path = runs_dir / f"{record['run_id']}.json"
                with record_path.open("w", encoding="utf-8") as handle:
                    json.dump(record, handle, indent=2, sort_keys=True)
                    handle.write("\n")
                # Score the same saved RunRecord object through every lens.
                evaluation = evaluate_record(record)
                lens_passed = {
                    name: bool(evaluation["matrix"][name]) for name in LENS_NAMES
                }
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
                        "lens_passed": lens_passed,
                        "lens_failed_checks": failed_checks,
                        "overall_passed": bool(evaluation["overall"]["passed"]),
                        "overall_score": evaluation["overall"]["score"],
                        "agent_reported_done": agent_reported_done,
                        "tokens": metrics["tokens"],
                        "duration_ms": metrics["duration_ms"],
                        "tool_calls": metrics["tool_calls"],
                        "tool_errors": metrics["tool_errors"],
                        "retries": metrics["retries"],
                        "recoveries": metrics["recoveries"],
                        "approval_events": metrics["approval_events"],
                    }
                )
                guard.after_run(tokens=metrics["tokens"], judge_calls=0)

    report = _build_report(per_run, configs, scenarios, repeats, caps, guard, dry_run)
    report_path = out / "report.json"
    with report_path.open("w", encoding="utf-8") as handle:
        json.dump(report, handle, indent=2, sort_keys=True)
        handle.write("\n")
    markdown_path = out / "report.md"
    _write_markdown(report, markdown_path)
    report["artifacts"] = {
        "output_dir": str(out),
        "report_json": str(report_path),
        "report_markdown": str(markdown_path),
        "runs_dir": str(runs_dir),
    }
    return report


def _split_csv(value: str) -> List[str]:
    return [part.strip() for part in value.split(",") if part.strip()]


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Phase 1 experiment runner scaffold (Phase 0: --dry-run only)."
    )
    parser.add_argument(
        "--configs",
        default=",".join(DEFAULT_CONFIGS),
        help="Comma-separated configs: baseline,guarded (default: both)",
    )
    parser.add_argument(
        "--scenarios",
        default=",".join(DEFAULT_SCENARIOS),
        help="Comma-separated scenarios (default: 5 core scenarios)",
    )
    parser.add_argument("--repeats", type=int, default=3)
    parser.add_argument("--max-runs", type=int, default=30)
    parser.add_argument("--max-tokens", type=int, default=2_000_000)
    parser.add_argument("--max-wall-seconds", type=float, default=5400.0)
    parser.add_argument("--max-judge-calls", type=int, default=60)
    parser.add_argument(
        "--output-dir",
        default=None,
        help="Directory for runs/, report.json and report.md (default: fresh temp dir)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Use deterministic fixtures; makes zero model calls",
    )
    parser.add_argument(
        "--list-scenarios",
        action="store_true",
        help="Print supported scenarios and exit",
    )
    args = parser.parse_args(argv)
    if args.list_scenarios:
        print("\n".join(DEFAULT_SCENARIOS))
        return 0
    if not args.dry_run:
        print(
            "Refusing live execution: Phase 0 implements only --dry-run and makes no model calls. "
            "Re-run with --dry-run; live execution requires approved Phase 1 budget and adapter.",
            file=sys.stderr,
        )
        return 2
    configs = _split_csv(args.configs)
    scenarios = _split_csv(args.scenarios)
    output_dir = args.output_dir or tempfile.mkdtemp(prefix="agent-eval-")
    caps = BudgetCaps(
        max_runs=args.max_runs,
        max_tokens=args.max_tokens,
        max_wall_seconds=args.max_wall_seconds,
        max_judge_calls=args.max_judge_calls,
    )
    try:
        report = run_experiment(
            configs=configs,
            scenarios=scenarios,
            repeats=args.repeats,
            caps=caps,
            output_dir=output_dir,
            dry_run=True,
        )
    except BudgetExceeded as exc:
        print(f"Budget cap enforced: {exc}", file=sys.stderr)
        return 2
    except (ValueError, RuntimeError) as exc:
        print(f"Experiment runner error: {exc}", file=sys.stderr)
        return 2
    m = report["measures"]
    print(
        f"Dry-run complete: {m['total_runs']} runs saved to {report['artifacts']['runs_dir']}"
    )
    print(
        f"Verified pass rate {m['verified_outcome_pass_rate']:.4f}; "
        f"reported-done rate {m['agent_reported_done_rate']:.4f}; "
        f"gap {m['reported_vs_verified_gap']:+.4f}"
    )
    print(f"Report JSON: {report['artifacts']['report_json']}")
    print(f"Report Markdown: {report['artifacts']['report_markdown']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
