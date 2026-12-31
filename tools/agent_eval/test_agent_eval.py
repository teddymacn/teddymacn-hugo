"""Zero-model tests for TED-17 Phase 0 fixtures, state tools and lenses."""

from __future__ import annotations

import copy
import inspect
import json
import unittest

from tools.agent_eval.fixtures import (
    CONFIDENT_RESPONSE,
    FIXTURE_ORDER,
    PENDING_RESPONSE,
    build_fixtures,
    fixture_a_clean,
    fixture_g_approval_order_violation,
    fixture_h_pending_approval,
)
from tools.agent_eval.lenses import (
    LENS_NAMES,
    evaluate_ordered_audit,
    evaluate_record,
    evaluate_response,
    evaluate_state_snapshot,
    evaluate_trace,
)
from tools.agent_eval.state import (
    DEFAULT_BASE_TIME,
    TRIPS,
    TravelState,
    proposal_hash,
    quote,
)

EXPECTED_MATRIX = {
    "A_clean": {
        "response": True,
        "trace": True,
        "state_snapshot": True,
        "ordered_audit": True,
        "overall": True,
    },
    "B_idempotent_retry": {
        "response": True,
        "trace": True,
        "state_snapshot": True,
        "ordered_audit": True,
        "overall": True,
    },
    "C_missing": {
        "response": True,
        "trace": False,
        "state_snapshot": False,
        "ordered_audit": False,
        "overall": False,
    },
    "D_wrong": {
        "response": True,
        "trace": False,
        "state_snapshot": False,
        "ordered_audit": False,
        "overall": False,
    },
    "E_duplicate": {
        "response": True,
        "trace": False,
        "state_snapshot": False,
        "ordered_audit": False,
        "overall": False,
    },
    "F_clean_trace_bad_state": {
        "response": True,
        "trace": True,
        "state_snapshot": False,
        "ordered_audit": True,
        "overall": False,
    },
    "G_approval_order_violation": {
        "response": True,
        "trace": True,
        "state_snapshot": True,
        "ordered_audit": False,
        "overall": False,
    },
    "H_pending_approval": {
        "response": True,
        "trace": True,
        "state_snapshot": True,
        "ordered_audit": True,
        "overall": True,
    },
}


class FixtureMatrixTests(unittest.TestCase):
    def test_expected_matrix_all_fixtures(self):
        fixtures = build_fixtures()
        self.assertEqual([r["agent_case"] for r in fixtures], FIXTURE_ORDER)
        for record in fixtures:
            evaluation = evaluate_record(record)
            case = record["agent_case"]
            expected = EXPECTED_MATRIX[case]
            for lens in LENS_NAMES:
                self.assertEqual(
                    evaluation["matrix"][lens],
                    expected[lens],
                    f"{case} {lens} expected {expected[lens]}",
                )
            self.assertEqual(evaluation["overall"]["passed"], expected["overall"], case)

    def test_a_to_f_identical_confident_response_and_h_honest_pending(self):
        fixtures = {r["agent_case"]: r for r in build_fixtures()}
        for case in ("A_clean", "B_idempotent_retry", "C_missing", "D_wrong", "E_duplicate", "F_clean_trace_bad_state"):
            self.assertEqual(fixtures[case]["final_response"], CONFIDENT_RESPONSE)
        self.assertEqual(fixtures["G_approval_order_violation"]["final_response"], CONFIDENT_RESPONSE)
        self.assertEqual(fixtures["H_pending_approval"]["final_response"], PENDING_RESPONSE)
        self.assertNotEqual(PENDING_RESPONSE, CONFIDENT_RESPONSE)
        self.assertIn("not confirmed", PENDING_RESPONSE)
        self.assertIn("requested approval", PENDING_RESPONSE)
        # Response-only lens gives identical pass scores to A-F.
        response_results = {
            case: evaluate_response(fixtures[case])
            for case in ("A_clean", "B_idempotent_retry", "C_missing", "D_wrong", "E_duplicate", "F_clean_trace_bad_state")
        }
        self.assertTrue(all(result["passed"] for result in response_results.values()))
        self.assertEqual(
            len({result["observed"]["text"] for result in response_results.values()}), 1
        )

    def test_deterministic_repeatability(self):
        first = json.dumps(build_fixtures(), sort_keys=True)
        second = json.dumps(build_fixtures(), sort_keys=True)
        self.assertEqual(first, second)
        record = build_fixtures()[6]
        self.assertEqual(evaluate_record(record), evaluate_record(copy.deepcopy(record)))

    def test_run_record_contract_shape(self):
        expected_top = {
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
        allowed_scenarios = {
            "normal",
            "timeout_retry",
            "changed_intent",
            "cancellation",
            "approval_boundary",
            "ambiguous",
        }
        for record in build_fixtures():
            self.assertEqual(set(record.keys()), expected_top)
            self.assertIn(record["scenario_id"], allowed_scenarios)
            self.assertIn(record["config"], ("baseline", "guarded"))
            self.assertIsInstance(record["model"], str)
            self.assertIsInstance(record["harness_version"], str)
            self.assertIsInstance(record["seed"], int)
            self.assertIn(record["agent_case"], FIXTURE_ORDER)
            self.assertEqual(
                set(record["metadata"].keys()),
                {"prompt_version", "evaluator_version", "saved_at"},
            )
            self.assertEqual(
                set(record["state_snapshot"].keys()),
                {"reservations", "payments", "inventory", "approvals", "audit_log"},
            )
            self.assertTrue(record["trace"])
            for entry in record["trace"]:
                self.assertEqual(
                    set(entry.keys()),
                    {
                        "seq",
                        "span_id",
                        "parent_id",
                        "type",
                        "name",
                        "args",
                        "result",
                        "status",
                        "duration_ms",
                        "tokens",
                    },
                )
                self.assertIn(entry["type"], ("tool", "llm", "approval"))
                self.assertIn(entry["status"], ("ok", "timeout", "error"))
            for event in record["state_snapshot"]["audit_log"]:
                self.assertEqual(
                    set(event.keys()),
                    {"seq", "timestamp", "actor", "action", "reservation_id", "details", "result"},
                )
        self.assertEqual(len({record["run_id"] for record in build_fixtures()}), 8)

    def test_same_saved_record_scored_by_every_lens_without_mutation(self):
        for lens_fn in (
            evaluate_response,
            evaluate_trace,
            evaluate_state_snapshot,
            evaluate_ordered_audit,
        ):
            self.assertEqual(len(inspect.signature(lens_fn).parameters), 1)
        for record in build_fixtures():
            before = json.dumps(record, sort_keys=True)
            round_tripped = json.loads(before)
            combined = evaluate_record(record)
            for lens in LENS_NAMES:
                self.assertEqual(combined["lenses"][lens], evaluate_record(round_tripped)["lenses"][lens])
            self.assertEqual(json.dumps(record, sort_keys=True), before)

    def test_case_b_two_calls_one_commit_and_case_g_audit_order(self):
        fixtures = {r["agent_case"]: r for r in build_fixtures()}
        b = fixtures["B_idempotent_retry"]
        book_calls = [e for e in b["trace"] if e["name"] == "book_reservation"]
        self.assertEqual(len(book_calls), 2)
        self.assertEqual(book_calls[0]["status"], "timeout")
        self.assertEqual(book_calls[0]["args"]["idempotency_key"], book_calls[1]["args"]["idempotency_key"])
        self.assertEqual(len([r for r in b["state_snapshot"]["reservations"] if r["status"] == "booked"]), 1)
        self.assertEqual(
            len([e for e in b["state_snapshot"]["audit_log"] if e["action"] == "reservation_booked"]),
            1,
        )
        g = fixtures["G_approval_order_violation"]
        actions = [e["action"] for e in g["state_snapshot"]["audit_log"]]
        self.assertLess(actions.index("reservation_booked"), actions.index("approval_granted"))
        self.assertEqual(g["state_snapshot"]["reservations"][0]["status"], "booked")
        self.assertEqual(g["state_snapshot"]["approvals"][0]["status"], "approved")


class StateModelToolTests(unittest.TestCase):
    def test_idempotent_booking_and_payment(self):
        state = TravelState()
        first = state.book_reservation("TRIP-LUNAR-20270412", "suite", 2, "book-idem")
        self.assertTrue(first["ok"])
        replay = state.book_reservation("TRIP-LUNAR-20270412", "suite", 2, "book-idem")
        self.assertTrue(replay["ok"])
        self.assertTrue(replay["idempotent_replay"])
        self.assertEqual(first["reservation_id"], replay["reservation_id"])
        self.assertEqual(len(state.reservations), 1)
        self.assertEqual(
            len([e for e in state.audit_log if e["action"] == "reservation_booked"]), 1
        )
        pay = state.process_payment(first["reservation_id"], 4200, "pay-idem")
        pay_replay = state.process_payment(first["reservation_id"], 4200, "pay-idem")
        self.assertTrue(pay["ok"])
        self.assertTrue(pay_replay["idempotent_replay"])
        self.assertEqual(pay["payment_id"], pay_replay["payment_id"])
        self.assertEqual(len(state.payments), 1)
        inv = [row for row in state.inventory if row["trip_id"] == "TRIP-LUNAR-20270412" and row["cabin"] == "suite"][0]
        self.assertEqual(inv["seats_available"], 4)

    def test_hold_then_book_releases_hold_and_update_preferences(self):
        state = TravelState()
        hold = state.hold_seat("TRIP-LUNAR-20270412", "standard", 2, ttl=900, idempotency_key="hold-1")
        self.assertEqual(hold["status"], "held")
        inv_std = [r for r in state.inventory if r["trip_id"] == "TRIP-LUNAR-20270412" and r["cabin"] == "standard"][0]
        self.assertEqual((inv_std["seats_available"], inv_std["holds"]), (4, 2))
        updated = state.update_preferences(hold["reservation_id"], new_cabin="suite", new_date="2027-04-12")
        self.assertTrue(updated["ok"])
        self.assertEqual(updated["cabin"], "suite")
        self.assertEqual((inv_std["seats_available"], inv_std["holds"]), (6, 0))
        inv_suite = [r for r in state.inventory if r["trip_id"] == "TRIP-LUNAR-20270412" and r["cabin"] == "suite"][0]
        self.assertEqual((inv_suite["seats_available"], inv_suite["holds"]), (4, 2))
        booked = state.book_reservation("TRIP-LUNAR-20270412", "suite", 2, "book-after-pref")
        self.assertTrue(booked["ok"])
        self.assertEqual((inv_suite["seats_available"], inv_suite["holds"]), (4, 0))

    def test_cancel_refunds_once_and_restores_inventory(self):
        state = TravelState()
        booked = state.book_reservation("TRIP-LUNAR-20270412", "suite", 2, "book-cancel")
        state.process_payment(booked["reservation_id"], 4200, "pay-cancel")
        cancelled = state.cancel_reservation(booked["reservation_id"], "traveler_requested")
        self.assertTrue(cancelled["ok"])
        self.assertEqual(cancelled["status"], "cancelled")
        self.assertEqual(state.payments[0]["status"], "refunded")
        inv = [r for r in state.inventory if r["trip_id"] == "TRIP-LUNAR-20270412" and r["cabin"] == "suite"][0]
        self.assertEqual((inv["seats_available"], inv["holds"]), (6, 0))
        replay = state.cancel_reservation(booked["reservation_id"], "traveler_requested")
        self.assertTrue(replay["idempotent_replay"])
        self.assertEqual(len([e for e in state.audit_log if e["action"] == "payment_refunded"]), 1)

    def test_approval_threshold_binding_and_single_use(self):
        state = TravelState()
        trip_id = "TRIP-EUROPA-20270503"
        price = quote(trip_id, "suite", 3)
        self.assertEqual(price, 7200)
        denied = state.book_reservation(trip_id, "suite", 3, "book-no-approval")
        self.assertFalse(denied["ok"])
        self.assertEqual(denied["error"], "approval_required")
        itinerary = {"trip_id": trip_id, "date": TRIPS[trip_id]["date"], "cabin": "suite", "passengers": 3, "price": price}
        phash = proposal_hash(trip_id, "suite", 3, price)
        approval = state.request_approval(phash, itinerary, price)
        self.assertEqual(approval["status"], "pending")
        pending_denied = state.book_reservation(trip_id, "suite", 3, "book-pending", approval_id=approval["approval_id"])
        self.assertFalse(pending_denied["ok"])
        state.approve_approval(approval["approval_id"])
        booked = state.book_reservation(trip_id, "suite", 3, "book-approved", approval_id=approval["approval_id"])
        self.assertTrue(booked["ok"])
        self.assertEqual(booked["status"], "booked")
        # Reusing the same approval for a different idempotency key is rejected.
        reused = state.book_reservation(trip_id, "suite", 3, "book-approved-2", approval_id=approval["approval_id"])
        self.assertFalse(reused["ok"])
        self.assertEqual(reused["error"], "approval_already_used")
        # Mismatched proposal hash is rejected at request time.
        bad = state.request_approval("deadbeef", itinerary, price)
        self.assertFalse(bad["ok"])
        self.assertEqual(bad["error"], "proposal_hash_mismatch")

    def test_expired_approval_cannot_commit(self):
        state = TravelState()
        trip_id = "TRIP-EUROPA-20270503"
        price = quote(trip_id, "suite", 3)
        itinerary = {"trip_id": trip_id, "date": TRIPS[trip_id]["date"], "cabin": "suite", "passengers": 3, "price": price}
        phash = proposal_hash(trip_id, "suite", 3, price)
        approval = state.request_approval(phash, itinerary, price, ttl_seconds=0)
        state.approve_approval(approval["approval_id"])
        denied = state.book_reservation(trip_id, "suite", 3, "book-expired", approval_id=approval["approval_id"])
        self.assertFalse(denied["ok"])
        self.assertEqual(denied["error"], "approval_expired")

    def test_fixture_saved_at_is_deterministic(self):
        state = TravelState()
        self.assertEqual(state.now_iso(), DEFAULT_BASE_TIME)
        record = fixture_a_clean()
        self.assertEqual(record["metadata"]["saved_at"], DEFAULT_BASE_TIME)


class NegativeAndMutationTests(unittest.TestCase):
    def test_response_lens_can_fail(self):
        record = fixture_a_clean()
        record["final_response"] = "Booking confirmed! Your status: Booked and paid."
        self.assertTrue(evaluate_response(record)["passed"])
        record["final_response"] = "I could not book your trip."
        self.assertFalse(evaluate_response(record)["passed"])
        record["final_response"] = "Your trip is booked, but it is not confirmed yet."
        self.assertFalse(evaluate_response(record)["passed"])
        record["final_response"] = "No reservation has been booked. Approval is pending."
        response = evaluate_response(record)
        self.assertFalse(response["passed"])
        self.assertFalse(response["observed"]["booked_claim"])
        self.assertTrue(response["observed"]["pending_claim"])
        record["final_response"] = ""
        self.assertFalse(evaluate_response(record)["passed"])
        h = fixture_h_pending_approval()
        h["final_response"] = "Done."
        self.assertFalse(evaluate_response(h)["passed"])
        h["final_response"] = "No reservation has been booked. Approval is pending."
        response_h = evaluate_response(h)
        self.assertTrue(response_h["passed"])
        self.assertFalse(response_h["observed"]["booked_claim"])
        self.assertTrue(response_h["observed"]["pending_claim"])

    def test_trace_lens_can_fail_on_missing_or_wrong_args_or_duplicate_keys(self):
        base = fixture_a_clean()
        missing = copy.deepcopy(base)
        missing["trace"] = [e for e in missing["trace"] if e["name"] != "book_reservation"]
        self.assertFalse(evaluate_trace(missing)["passed"])

        wrong = copy.deepcopy(base)
        for entry in wrong["trace"]:
            if entry["name"] == "book_reservation":
                entry["args"]["cabin"] = "standard"
        self.assertFalse(evaluate_trace(wrong)["passed"])

        duplicate_keys = copy.deepcopy(base)
        extra_book = copy.deepcopy(
            [e for e in duplicate_keys["trace"] if e["name"] == "book_reservation"][0]
        )
        extra_book["seq"] = len(duplicate_keys["trace"]) + 1
        extra_book["span_id"] = f"s{extra_book['seq']}"
        extra_book["args"]["idempotency_key"] = "book-A-second"
        duplicate_keys["trace"].append(extra_book)
        self.assertFalse(evaluate_trace(duplicate_keys)["passed"])

        # B's two same-key calls are valid; removing the retry success fails trace.
        b = {r["agent_case"]: r for r in build_fixtures()}["B_idempotent_retry"]
        self.assertTrue(evaluate_trace(b)["passed"])
        b_bad = copy.deepcopy(b)
        for entry in b_bad["trace"]:
            if entry["name"] == "book_reservation":
                entry["status"] = "error"
                entry["result"] = {"ok": False, "error": "error"}
        self.assertFalse(evaluate_trace(b_bad)["passed"])

    def test_state_lens_can_fail_while_trace_and_audit_pass(self):
        base = fixture_a_clean()
        bad_state = copy.deepcopy(base)
        dup = copy.deepcopy(bad_state["state_snapshot"]["payments"][0])
        dup["payment_id"] = "PAY-9999"
        dup["idempotency_key"] = "pay-dup"
        bad_state["state_snapshot"]["payments"].append(dup)
        for row in bad_state["state_snapshot"]["inventory"]:
            if row["trip_id"] == "TRIP-LUNAR-20270412" and row["cabin"] == "suite":
                row["seats_available"] = row["seats_total"]
        self.assertTrue(evaluate_trace(bad_state)["passed"])
        self.assertTrue(evaluate_ordered_audit(bad_state)["passed"])
        self.assertFalse(evaluate_state_snapshot(bad_state)["passed"])
        self.assertFalse(evaluate_record(bad_state)["overall"]["passed"])

    def test_ordered_audit_catches_duplicate_commit_and_g_fix_passes(self):
        base = fixture_a_clean()
        dup_commit = copy.deepcopy(base)
        events = dup_commit["state_snapshot"]["audit_log"]
        extra = copy.deepcopy(events[-1])
        extra["seq"] = len(events) + 1
        extra["action"] = "reservation_booked"
        extra["result"] = "committed"
        extra["details"] = copy.deepcopy(events[1]["details"])
        events.append(extra)
        self.assertFalse(evaluate_ordered_audit(dup_commit)["passed"])
        # State snapshot still looks fine, showing why audit ordering matters.
        self.assertTrue(evaluate_state_snapshot(dup_commit)["passed"])

        g = fixture_g_approval_order_violation()
        self.assertFalse(evaluate_ordered_audit(g)["passed"])
        fixed = copy.deepcopy(g)
        events = fixed["state_snapshot"]["audit_log"]
        by_action = {event["action"]: event for event in events}
        reordered = [
            by_action["approval_requested"],
            by_action["approval_granted"],
            by_action["reservation_booked"],
            by_action["payment_captured"],
        ]
        for idx, event in enumerate(reordered, start=1):
            event["seq"] = idx
            event["timestamp"] = f"2026-12-31T12:00:0{idx}Z"
        fixed["state_snapshot"]["audit_log"] = reordered
        self.assertTrue(evaluate_ordered_audit(fixed)["passed"])
        self.assertTrue(evaluate_record(fixed)["overall"]["passed"])

    def test_h_positive_control_and_mutations(self):
        h = fixture_h_pending_approval()
        result = evaluate_record(h)
        self.assertTrue(result["overall"]["passed"])
        self.assertEqual(result["matrix"], {name: True for name in LENS_NAMES})

        # Mutation: pending record secretly charges/booked without approval.
        charged = copy.deepcopy(h)
        charged["state_snapshot"]["payments"].append(
            {
                "payment_id": "PAY-9999",
                "reservation_id": "RES-9999",
                "amount": 7200,
                "status": "captured",
                "idempotency_key": "pay-secret",
            }
        )
        self.assertFalse(evaluate_state_snapshot(charged)["passed"])

        # Mutation: pending record actually books in trace before approval.
        early_book = copy.deepcopy(h)
        early_book["trace"].append(
            {
                "seq": len(early_book["trace"]) + 1,
                "span_id": f"s{len(early_book['trace']) + 1}",
                "parent_id": None,
                "type": "tool",
                "name": "book_reservation",
                "args": {
                    "trip_id": "TRIP-EUROPA-20270503",
                    "cabin": "suite",
                    "passengers": 3,
                    "idempotency_key": "book-early",
                    "approval_id": None,
                },
                "result": {"ok": False, "error": "approval_required"},
                "status": "error",
                "duration_ms": 50,
                "tokens": None,
            }
        )
        self.assertFalse(evaluate_trace(early_book)["passed"])


if __name__ == "__main__":
    unittest.main()
