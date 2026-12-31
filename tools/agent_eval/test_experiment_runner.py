"""Zero-model tests for the Phase 1 experiment runner scaffold (dry-run only)."""

from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

from tools.agent_eval.experiment_runner import (
    BudgetCaps,
    BudgetExceeded,
    BudgetGuard,
    DEFAULT_CONFIGS,
    DEFAULT_SCENARIOS,
    dry_run_record,
    main,
    run_experiment,
)
from tools.agent_eval.lenses import LENS_NAMES, evaluate_record

EXPECTED_TOP_FIELDS = {
    "run_id",
    "scenario_id",
    "agent_case",
    "config",
    "model",
    "harness_version",
    "seed",
    "final_response",
    "trace",
    "state_snapshot",
    "metadata",
}


class ExperimentRunnerTests(unittest.TestCase):
    def test_default_dry_run_saves_30_records_and_report(self):
        with tempfile.TemporaryDirectory() as tmp:
            report = run_experiment(
                configs=DEFAULT_CONFIGS,
                scenarios=DEFAULT_SCENARIOS,
                repeats=3,
                caps=BudgetCaps(),
                output_dir=tmp,
                dry_run=True,
            )
            self.assertTrue(report["dry_run"])
            self.assertTrue(report["fixture_only"])
            self.assertEqual(report["live_model_calls"], 0)
            self.assertEqual(report["measures"]["total_runs"], 30)
            self.assertEqual(report["budget"]["used"]["runs"], 30)
            self.assertEqual(report["budget"]["used"]["tokens"], 0)
            measures = report["measures"]
            self.assertEqual(measures["verified_outcome_pass_rate"], 0.5)
            self.assertEqual(measures["agent_reported_done_rate"], 0.9)
            self.assertEqual(measures["reported_vs_verified_gap"], 0.4)
            self.assertEqual(measures["lens_pass_rates"]["response"], 1.0)
            self.assertEqual(measures["lens_pass_rates"]["trace"], 0.8)
            self.assertEqual(measures["lens_pass_rates"]["state_snapshot"], 0.6)
            self.assertEqual(measures["lens_pass_rates"]["ordered_audit"], 0.6)
            self.assertEqual(measures["reliability"]["pass_at_1"], 0.5)
            self.assertEqual(measures["reliability"]["pass_at_3"], 0.5)
            self.assertEqual(measures["reliability"]["example_0_8_cubed"], 0.512)
            self.assertEqual(len(report["groups"]), 10)
            runs_dir = Path(tmp) / "runs"
            files = sorted(runs_dir.glob("*.json"))
            self.assertEqual(len(files), 30)
            self.assertTrue((Path(tmp) / "report.json").exists())
            markdown = (Path(tmp) / "report.md").read_text(encoding="utf-8")
            self.assertIn("DRY-RUN", markdown)
            self.assertIn("Verified outcome pass rate", markdown)
            self.assertIn("Lens score matrix", markdown)
            for file_path in files:
                record = json.loads(file_path.read_text(encoding="utf-8"))
                self.assertEqual(set(record.keys()), EXPECTED_TOP_FIELDS)
                self.assertIn(record["config"], ("baseline", "guarded"))
                self.assertIn(record["scenario_id"], DEFAULT_SCENARIOS)
                self.assertEqual(record["model"], "scripted-fixture")
            # Report lens results match scoring the saved RunRecord offline.
            sample = report["runs"][0]
            loaded = json.loads(Path(sample["record_path"]).read_text(encoding="utf-8"))
            evaluation = evaluate_record(loaded)
            self.assertEqual(sample["overall_passed"], evaluation["overall"]["passed"])
            self.assertEqual(
                sample["lens_passed"],
                {name: evaluation["matrix"][name] for name in LENS_NAMES},
            )

    def test_dry_run_mapping_covers_all_scenarios_and_configs(self):
        for scenario in DEFAULT_SCENARIOS:
            for config in DEFAULT_CONFIGS:
                record = dry_run_record(scenario, config, 1)
                self.assertEqual(record["scenario_id"], scenario)
                self.assertEqual(record["config"], config)
                self.assertEqual(record["seed"], 1)
                self.assertEqual(record["run_id"], f"dryrun-{config}-{scenario}-r1")
                self.assertEqual(evaluate_record(record)["overall"]["passed"], config == "guarded")

    def test_budget_cap_planned_runs_enforced_before_writes(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "out"
            with self.assertRaises(BudgetExceeded):
                run_experiment(
                    configs=("baseline", "guarded"),
                    scenarios=("normal",),
                    repeats=3,
                    caps=BudgetCaps(max_runs=5),
                    output_dir=str(out),
                    dry_run=True,
                )
            self.assertFalse(out.exists())
            stderr = io.StringIO()
            with contextlib.redirect_stderr(stderr):
                code = main(
                    [
                        "--configs",
                        "baseline,guarded",
                        "--scenarios",
                        "normal",
                        "--repeats",
                        "3",
                        "--max-runs",
                        "5",
                        "--dry-run",
                        "--output-dir",
                        str(out),
                    ]
                )
            self.assertEqual(code, 2)
            self.assertIn("Budget cap enforced", stderr.getvalue())
            self.assertFalse(out.exists())

    def test_budget_guard_token_time_judge_caps(self):
        with self.assertRaises(BudgetExceeded):
            BudgetGuard(BudgetCaps(max_tokens=-1))
        with self.assertRaises(BudgetExceeded):
            BudgetGuard(BudgetCaps(max_wall_seconds=0))
        guard = BudgetGuard(BudgetCaps(max_runs=1, max_tokens=100, max_judge_calls=1))
        guard.before_run(estimated_tokens=50)
        guard.after_run(tokens=50, judge_calls=1)
        with self.assertRaises(BudgetExceeded):
            guard.before_run()
        guard2 = BudgetGuard(BudgetCaps(max_tokens=10))
        with self.assertRaises(BudgetExceeded):
            guard2.before_run(estimated_tokens=11)
        guard3 = BudgetGuard(BudgetCaps(max_tokens=10))
        guard3.before_run(estimated_tokens=5)
        with self.assertRaises(BudgetExceeded):
            guard3.after_run(tokens=11)
        guard4 = BudgetGuard(BudgetCaps(max_judge_calls=1))
        guard4.before_run()
        with self.assertRaises(BudgetExceeded):
            guard4.after_run(judge_calls=2)

    def test_live_execution_is_refused_without_model_calls(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(RuntimeError):
                run_experiment(
                    configs=("guarded",),
                    scenarios=("normal",),
                    repeats=1,
                    caps=BudgetCaps(),
                    output_dir=tmp,
                    dry_run=False,
                )
            stderr = io.StringIO()
            with contextlib.redirect_stderr(stderr):
                code = main(["--output-dir", tmp])
            self.assertEqual(code, 2)
            self.assertIn("Refusing live execution", stderr.getvalue())
            self.assertFalse((Path(tmp) / "runs").exists())

    def test_cli_dry_run_subset_writes_report_and_returns_zero(self):
        with tempfile.TemporaryDirectory() as tmp:
            stdout = io.StringIO()
            with contextlib.redirect_stdout(stdout):
                code = main(
                    [
                        "--configs",
                        "guarded",
                        "--scenarios",
                        "normal",
                        "--repeats",
                        "1",
                        "--dry-run",
                        "--output-dir",
                        tmp,
                    ]
                )
            self.assertEqual(code, 0)
            self.assertIn("Dry-run complete: 1 runs", stdout.getvalue())
            report = json.loads((Path(tmp) / "report.json").read_text(encoding="utf-8"))
            self.assertEqual(report["measures"]["total_runs"], 1)
            self.assertEqual(report["measures"]["verified_outcome_pass_rate"], 1.0)
            self.assertEqual(len(list((Path(tmp) / "runs").glob("*.json"))), 1)


if __name__ == "__main__":
    unittest.main()
