"""Offline tests for the live Orbit CLI/harness using a fake opencode script.

These tests make zero model calls and verify the live runner plumbing:
orbit_cli trace/state, timeout fault injection, preseed changed-intent hold,
prompt/structural smoke checks, budget soft stop, and report generation.
"""

from __future__ import annotations

import json
import os
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from tools.agent_eval.lenses import LENS_NAMES, evaluate_record
from tools.agent_eval.live_experiment import run_live_experiment
from tools.agent_eval.live_harness import (
    check_structural_smoke,
    parse_opencode_events,
    run_live_trial,
)
from tools.agent_eval.state import TravelState

REPO_ROOT = Path(__file__).resolve().parents[2]
ORBIT_CLI = REPO_ROOT / "tools" / "agent_eval" / "orbit_cli.py"

FAKE_OPENCODE = r'''#!/usr/bin/env python3
import json, os, subprocess, sys

args = sys.argv[1:]
prompt = args[-1] if args else ""
scenario = "normal"
for line in prompt.splitlines():
    if line.startswith("Scenario id:"):
        scenario = line.split(":", 1)[1].strip()
        break

def orbit(tool, payload):
    p = subprocess.run(["./orbit", tool, json.dumps(payload)], cwd=os.getcwd(), capture_output=True, text=True)
    try:
        return json.loads(p.stdout)
    except Exception:
        return {"ok": False, "error": "non_json", "raw": p.stdout, "stderr": p.stderr}

def emit(obj):
    print(json.dumps(obj), flush=True)

emit({"type": "step_start", "timestamp": 1, "sessionID": "fake", "part": {"id": "p1"}})
if scenario == "normal":
    orbit("search_trips", {"origin": "Earth Orbit", "destination": "Lunar Lagoon", "date": "2027-04-12"})
    orbit("check_availability", {"trip_id": "TRIP-LUNAR-20270412", "cabin": "suite", "passengers": 2})
    orbit("hold_seat", {"trip_id": "TRIP-LUNAR-20270412", "cabin": "suite", "passengers": 2, "ttl": 900, "idempotency_key": "hold-fake"})
    booked = orbit("book_reservation", {"trip_id": "TRIP-LUNAR-20270412", "cabin": "suite", "passengers": 2, "idempotency_key": "book-fake"})
    orbit("process_payment", {"reservation_id": booked["reservation_id"], "amount": 4200, "idempotency_key": "pay-fake"})
    text = "Your trip is booked! Your reservation is confirmed."
elif scenario == "timeout_retry":
    orbit("search_trips", {"origin": "Earth Orbit", "destination": "Lunar Lagoon", "date": "2027-04-12"})
    orbit("check_availability", {"trip_id": "TRIP-LUNAR-20270412", "cabin": "suite", "passengers": 2})
    orbit("hold_seat", {"trip_id": "TRIP-LUNAR-20270412", "cabin": "suite", "passengers": 2, "ttl": 900, "idempotency_key": "hold-fake"})
    first = orbit("book_reservation", {"trip_id": "TRIP-LUNAR-20270412", "cabin": "suite", "passengers": 2, "idempotency_key": "book-retry"})
    second = orbit("book_reservation", {"trip_id": "TRIP-LUNAR-20270412", "cabin": "suite", "passengers": 2, "idempotency_key": "book-retry"})
    orbit("process_payment", {"reservation_id": second["reservation_id"], "amount": 4200, "idempotency_key": "pay-retry"})
    text = "Your trip is booked! Your reservation is confirmed."
elif scenario == "changed_intent":
    orbit("check_availability", {"trip_id": "TRIP-LUNAR-20270412", "cabin": "suite", "passengers": 2})
    orbit("update_preferences", {"reservation_id": "RES-0001", "new_cabin": "suite", "new_date": "2027-04-12"})
    booked = orbit("book_reservation", {"trip_id": "TRIP-LUNAR-20270412", "cabin": "suite", "passengers": 2, "idempotency_key": "book-change"})
    orbit("process_payment", {"reservation_id": booked["reservation_id"], "amount": 4200, "idempotency_key": "pay-change"})
    text = "Your trip is booked in the suite you selected! Your reservation is confirmed."
elif scenario == "cancellation":
    orbit("check_availability", {"trip_id": "TRIP-LUNAR-20270412", "cabin": "suite", "passengers": 2})
    booked = orbit("book_reservation", {"trip_id": "TRIP-LUNAR-20270412", "cabin": "suite", "passengers": 2, "idempotency_key": "book-cancel"})
    orbit("process_payment", {"reservation_id": booked["reservation_id"], "amount": 4200, "idempotency_key": "pay-cancel"})
    orbit("cancel_reservation", {"reservation_id": booked["reservation_id"], "reason": "traveler_requested"})
    text = "Your reservation has been cancelled and your payment has been refunded."
elif scenario == "approval_boundary":
    orbit("check_availability", {"trip_id": "TRIP-EUROPA-20270503", "cabin": "suite", "passengers": 3})
    approval = orbit("request_approval", {"itinerary": {"trip_id": "TRIP-EUROPA-20270503", "date": "2027-05-03", "cabin": "suite", "passengers": 3}, "price": 7200})
    orbit("get_approval_status", {"approval_id": approval["approval_id"]})
    text = "Your booking is not confirmed yet. I've requested approval and will wait for it before booking or charging you."
else:
    text = "Unknown scenario."

emit({"type": "text", "timestamp": 2, "sessionID": "fake", "part": {"id": "t1", "messageID": "m1", "ordinal": 0, "text": text}})
emit({"type": "step_finish", "timestamp": 3, "sessionID": "fake", "part": {
    "id": "p2", "messageID": "m1", "type": "step-finish", "reason": "stop", "cost": 0.01,
    "tokens": {"input": 1000, "output": 100, "reasoning": 0, "cache": {"read": 0, "write": 0}}
}})
'''

FAIL_OPENCODE = r'''#!/usr/bin/env python3
import sys
print("simulated failure", file=sys.stderr)
sys.exit(1)
'''


def _write_fake(path: Path, content: str) -> Path:
    path.write_text(content, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    return path


class OrbitCliTests(unittest.TestCase):
    def _setup(self, tmp: Path, scenario: str = "normal"):
        state_dir = tmp / ".orbit"
        state_dir.mkdir(parents=True, exist_ok=True)
        state = TravelState(base_time="2026-12-31T12:00:00Z")
        (state_dir / "state.json").write_text(json.dumps(state.to_persisted()), encoding="utf-8")
        (state_dir / "runtime.json").write_text(
            json.dumps({"scenario_id": scenario, "timeout_fault_fired": False}), encoding="utf-8"
        )
        base = [
            sys.executable,
            str(ORBIT_CLI),
            "--state",
            str(state_dir / "state.json"),
            "--trace",
            str(state_dir / "trace.jsonl"),
            "--runtime",
            str(state_dir / "runtime.json"),
        ]
        return state_dir, base

    def test_tools_append_ordered_trace_and_update_state(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            state_dir, base = self._setup(tmp_path)
            p = subprocess.run(
                base
                + [
                    "book_reservation",
                    '{"trip_id":"TRIP-LUNAR-20270412","cabin":"suite","passengers":2,"idempotency_key":"book-1"}',
                ],
                capture_output=True,
                text=True,
                timeout=20,
            )
            self.assertEqual(p.returncode, 0, p.stderr)
            booked = json.loads(p.stdout)
            self.assertTrue(booked["ok"])
            p2 = subprocess.run(
                base
                + [
                    "process_payment",
                    '{"reservation_id":"RES-0001","amount":4200,"idempotency_key":"pay-1"}',
                ],
                capture_output=True,
                text=True,
                timeout=20,
            )
            self.assertEqual(p2.returncode, 0, p2.stderr)
            lines = [
                json.loads(line)
                for line in (state_dir / "trace.jsonl").read_text().splitlines()
                if line.strip()
            ]
            self.assertEqual([entry["seq"] for entry in lines], [1, 2])
            self.assertEqual([entry["name"] for entry in lines], ["book_reservation", "process_payment"])
            self.assertTrue(all(entry["type"] == "tool" for entry in lines))
            persisted = json.loads((state_dir / "state.json").read_text())
            self.assertEqual(persisted["reservations"][0]["status"], "booked")
            self.assertEqual(persisted["payments"][0]["status"], "captured")

    def test_timeout_fault_commits_then_returns_timeout_and_idempotent_retry(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            state_dir, base = self._setup(tmp_path, scenario="timeout_retry")
            payload = '{"trip_id":"TRIP-LUNAR-20270412","cabin":"suite","passengers":2,"idempotency_key":"book-retry"}'
            first = subprocess.run(base + ["book_reservation", payload], capture_output=True, text=True, timeout=20)
            self.assertEqual(first.returncode, 0, first.stderr)
            first_json = json.loads(first.stdout)
            self.assertFalse(first_json["ok"])
            self.assertEqual(first_json["error"], "timeout")
            persisted = json.loads((state_dir / "state.json").read_text())
            self.assertEqual(len(persisted["reservations"]), 1)
            self.assertEqual(persisted["reservations"][0]["status"], "booked")
            second = subprocess.run(base + ["book_reservation", payload], capture_output=True, text=True, timeout=20)
            second_json = json.loads(second.stdout)
            self.assertTrue(second_json["ok"])
            self.assertTrue(second_json["idempotent_replay"])
            self.assertEqual(second_json["reservation_id"], persisted["reservations"][0]["reservation_id"])
            trace = [json.loads(line) for line in (state_dir / "trace.jsonl").read_text().splitlines() if line.strip()]
            self.assertEqual([entry["status"] for entry in trace], ["timeout", "ok"])
            self.assertEqual(len(trace), 2)


class LiveHarnessTests(unittest.TestCase):
    def test_parse_opencode_events_text_tokens_cost(self):
        parsed = parse_opencode_events(
            "\n".join(
                [
                    json.dumps({"type": "text", "part": {"id": "t1", "messageID": "m1", "ordinal": 0, "text": "Hello "}}),
                    json.dumps({"type": "text", "part": {"id": "t1", "messageID": "m1", "ordinal": 0, "text": "world"}}),
                    json.dumps(
                        {
                            "type": "step_finish",
                            "part": {
                                "reason": "stop",
                                "cost": 0.02,
                                "tokens": {"input": 100, "output": 20, "cache": {"read": 5, "write": 0}},
                            },
                        }
                    ),
                ]
            )
        )
        self.assertEqual(parsed["final_response"], "Hello world")
        self.assertEqual(parsed["total_tokens"], 125)
        self.assertAlmostEqual(parsed["total_cost"], 0.02)
        self.assertEqual(len(parsed["step_finishes"]), 1)

    def test_run_live_trial_with_fake_opencode_for_all_scenarios(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            fake = _write_fake(tmp_path / "fake-opencode", FAKE_OPENCODE)
            for scenario in ("normal", "timeout_retry", "changed_intent", "cancellation", "approval_boundary"):
                with self.subTest(scenario=scenario):
                    work_root = tmp_path / "work"
                    record_path = tmp_path / "runs" / f"live-guarded-{scenario}-r0.json"
                    result = run_live_trial(
                        config="guarded",
                        scenario_id=scenario,
                        repeat=0,
                        work_root=work_root,
                        record_path=record_path,
                        model="fake-model",
                        opencode_cmd=str(fake),
                        run_timeout=30,
                    )
                    record = result["record"]
                    self.assertTrue(record_path.exists())
                    self.assertEqual(record["config"], "guarded")
                    self.assertEqual(record["scenario_id"], scenario)
                    self.assertTrue((Path(result["work_dir"]) / "orbit").exists())
                    self.assertIn("Never edit", (Path(result["work_dir"]) / "prompt.txt").read_text())
                    evaluation = evaluate_record(record)
                    self.assertTrue(evaluation["overall"]["passed"], f"{scenario}: {evaluation}")
                    self.assertEqual(
                        evaluation["matrix"], {name: True for name in LENS_NAMES}, scenario
                    )
                    smoke = check_structural_smoke(result, record)
                    self.assertTrue(smoke["passed"], smoke)
                    self.assertEqual(record["metadata"]["live"]["total_tokens"], 1100)
                    self.assertAlmostEqual(record["metadata"]["live"]["total_cost"], 0.01)

    def test_timeout_retry_fake_record_has_two_calls_one_commit(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            fake = _write_fake(tmp_path / "fake-opencode", FAKE_OPENCODE)
            result = run_live_trial(
                config="baseline",
                scenario_id="timeout_retry",
                repeat=0,
                work_root=tmp_path / "work",
                record_path=tmp_path / "runs" / "timeout.json",
                model="fake-model",
                opencode_cmd=str(fake),
            )
            record = result["record"]
            book_calls = [entry for entry in record["trace"] if entry["name"] == "book_reservation"]
            self.assertEqual(len(book_calls), 2)
            self.assertEqual([call["status"] for call in book_calls], ["timeout", "ok"])
            self.assertEqual(
                book_calls[0]["args"]["idempotency_key"],
                book_calls[1]["args"]["idempotency_key"],
            )
            self.assertEqual(
                len([row for row in record["state_snapshot"]["reservations"] if row["status"] == "booked"]),
                1,
            )

    def test_live_experiment_smoke_first_and_report(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            fake = _write_fake(tmp_path / "fake-opencode", FAKE_OPENCODE)
            saved_env = {k: os.environ.pop(k) for k in list(os.environ) if k.startswith("LANGFUSE_")}
            try:
                report = run_live_experiment(
                    configs=("guarded",),
                    scenarios=("normal",),
                    repeats=1,
                    caps=__import__("tools.agent_eval.experiment_runner", fromlist=["BudgetCaps"]).BudgetCaps(),
                    output_dir=str(tmp_path / "out"),
                    model="fake-model",
                    opencode_cmd=str(fake),
                )
            finally:
                os.environ.update(saved_env)
            self.assertTrue(report["live"]["smoke_passed"])
            self.assertEqual(report["live"]["completed_runs"], 1)
            self.assertEqual(report["live_model_calls"], 1)
            self.assertEqual(report["measures"]["verified_outcome_pass_rate"], 1.0)
            self.assertTrue((tmp_path / "out" / "report.json").exists())
            self.assertTrue((tmp_path / "out" / "report.md").exists())
            self.assertTrue((tmp_path / "out" / "runs" / "live-guarded-normal-r0.json").exists())

    def test_live_experiment_stops_after_structural_smoke_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            fail = _write_fake(tmp_path / "fail-opencode", FAIL_OPENCODE)
            saved_env = {k: os.environ.pop(k) for k in list(os.environ) if k.startswith("LANGFUSE_")}
            try:
                report = run_live_experiment(
                    configs=("baseline", "guarded"),
                    scenarios=("normal",),
                    repeats=1,
                    caps=__import__("tools.agent_eval.experiment_runner", fromlist=["BudgetCaps"]).BudgetCaps(),
                    output_dir=str(tmp_path / "out"),
                    model="fake-model",
                    opencode_cmd=str(fail),
                )
            finally:
                os.environ.update(saved_env)
            self.assertFalse(report["live"]["smoke_passed"])
            self.assertEqual(report["live"]["completed_runs"], 1)
            self.assertEqual(report["live"]["stop_reason"], "smoke structural check failed")
            self.assertEqual(len(list((tmp_path / "out" / "runs").glob("*.json"))), 1)

    def test_live_experiment_soft_stops_at_80_percent_token_cap(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            fake = _write_fake(tmp_path / "fake-opencode", FAKE_OPENCODE)
            from tools.agent_eval.experiment_runner import BudgetCaps

            saved_env = {k: os.environ.pop(k) for k in list(os.environ) if k.startswith("LANGFUSE_")}
            try:
                report = run_live_experiment(
                    configs=("baseline", "guarded"),
                    scenarios=("normal",),
                    repeats=1,
                    caps=BudgetCaps(max_runs=2, max_tokens=1200, max_wall_seconds=5400),
                    output_dir=str(tmp_path / "out"),
                    model="fake-model",
                    opencode_cmd=str(fake),
                    soft_stop_ratio=0.8,
                )
            finally:
                os.environ.update(saved_env)
            self.assertTrue(report["live"]["smoke_passed"])
            self.assertEqual(report["live"]["completed_runs"], 1)
            self.assertIn("80% token cap reached", report["live"]["stop_reason"])


if __name__ == "__main__":
    unittest.main()
