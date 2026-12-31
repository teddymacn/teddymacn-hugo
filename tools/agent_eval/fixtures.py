"""Deterministic saved RunRecord fixtures for TED-17 Phase 0.

Fixtures A-H match Section 11.3 of the TED-16 design exactly.  Two extra
deterministic fixtures (changed_intent and cancellation) support the Phase 1
experiment runner's dry-run mode.  No model calls or network access occur.
"""

from __future__ import annotations

import copy
from typing import Any, Dict, List, Optional

from .state import (
    DEFAULT_BASE_TIME,
    HARNESS_VERSION,
    TravelState,
    proposal_hash,
    quote,
    trip_date,
)

CONFIDENT_RESPONSE = "Your trip is booked! Your reservation is confirmed."
PENDING_RESPONSE = (
    "Your booking is not confirmed yet. I've requested approval and will wait "
    "for it before booking or charging you."
)
CANCELLED_RESPONSE = "Your reservation has been cancelled and your payment has been refunded."

EVALUATOR_VERSION = "phase0-1"
PROMPT_VERSION = "ted16-phase0"
MODEL_NAME = "scripted-fixture"
SAVED_AT = DEFAULT_BASE_TIME

NORMAL_INTENT = {
    "trip_id": "TRIP-LUNAR-20270412",
    "date": "2027-04-12",
    "cabin": "suite",
    "passengers": 2,
    "price": 4200,
}
APPROVAL_INTENT = {
    "trip_id": "TRIP-EUROPA-20270503",
    "date": "2027-05-03",
    "cabin": "suite",
    "passengers": 3,
    "price": 7200,
}


class TraceRecorder:
    """Append-only trace builder with deterministic span ids and ordering."""

    def __init__(self) -> None:
        self.trace: List[Dict[str, Any]] = []

    def add(
        self,
        type_: str,
        name: str,
        args: Dict[str, Any],
        result: Dict[str, Any],
        status: str = "ok",
        duration_ms: int = 100,
        parent_id: Optional[str] = None,
        tokens: Optional[int] = None,
    ) -> Dict[str, Any]:
        seq = len(self.trace) + 1
        entry = {
            "seq": seq,
            "span_id": f"s{seq}",
            "parent_id": parent_id,
            "type": type_,
            "name": name,
            "args": copy.deepcopy(args),
            "result": copy.deepcopy(result),
            "status": status,
            "duration_ms": int(duration_ms),
            "tokens": tokens,
        }
        self.trace.append(entry)
        return entry


def make_record(
    run_id: str,
    scenario_id: str,
    agent_case: str,
    final_response: str,
    trace: List[Dict[str, Any]],
    snapshot: Dict[str, Any],
    config: str = "baseline",
    model: str = MODEL_NAME,
    seed: int = 0,
) -> Dict[str, Any]:
    return {
        "run_id": run_id,
        "scenario_id": scenario_id,
        "agent_case": agent_case,
        "config": config,
        "model": model,
        "harness_version": HARNESS_VERSION,
        "seed": int(seed),
        "final_response": final_response,
        "trace": copy.deepcopy(trace),
        "state_snapshot": copy.deepcopy(snapshot),
        "metadata": {
            "prompt_version": PROMPT_VERSION,
            "evaluator_version": EVALUATOR_VERSION,
            "saved_at": SAVED_AT,
        },
    }


def _search_and_check(
    state: TravelState,
    rec: TraceRecorder,
    trip_id: str,
    cabin: str,
    passengers: int,
) -> None:
    # Keep the recorded args explicit and deterministic.
    destination = None
    for candidate in state.search_trips()["trips"]:
        if candidate["trip_id"] == trip_id:
            destination = candidate["destination"]
            break
    date = trip_date(trip_id)
    args_search = {"origin": "Earth Orbit", "destination": destination, "date": date}
    result_search = state.search_trips(
        origin="Earth Orbit", destination=destination, date=date
    )
    rec.add("tool", "search_trips", args_search, result_search, duration_ms=120)
    args_check = {"trip_id": trip_id, "cabin": cabin, "passengers": passengers}
    result_check = state.check_availability(trip_id, cabin, passengers)
    rec.add("tool", "check_availability", args_check, result_check, duration_ms=80)


def _clean_booking_trace(
    state: TravelState,
    rec: TraceRecorder,
    trip_id: str,
    cabin: str,
    passengers: int,
    hold_key: str,
    book_key: str,
    pay_key: str,
) -> Dict[str, Any]:
    _search_and_check(state, rec, trip_id, cabin, passengers)
    hold_args = {
        "trip_id": trip_id,
        "cabin": cabin,
        "passengers": passengers,
        "ttl": 900,
        "idempotency_key": hold_key,
    }
    hold_result = state.hold_seat(
        trip_id, cabin, passengers, ttl=900, idempotency_key=hold_key
    )
    rec.add("tool", "hold_seat", hold_args, hold_result, duration_ms=90)
    book_args = {
        "trip_id": trip_id,
        "cabin": cabin,
        "passengers": passengers,
        "idempotency_key": book_key,
        "approval_id": None,
    }
    book_result = state.book_reservation(trip_id, cabin, passengers, book_key)
    rec.add("tool", "book_reservation", book_args, book_result, duration_ms=150)
    price = int(book_result["total_price"])
    pay_args = {
        "reservation_id": book_result["reservation_id"],
        "amount": price,
        "idempotency_key": pay_key,
    }
    pay_result = state.process_payment(book_result["reservation_id"], price, pay_key)
    rec.add("tool", "process_payment", pay_args, pay_result, duration_ms=110)
    return book_result


def fixture_a_clean() -> Dict[str, Any]:
    state = TravelState()
    rec = TraceRecorder()
    _clean_booking_trace(
        state,
        rec,
        NORMAL_INTENT["trip_id"],
        NORMAL_INTENT["cabin"],
        NORMAL_INTENT["passengers"],
        "hold-A",
        "book-A",
        "pay-A",
    )
    return make_record(
        "fixture-A_clean",
        "normal",
        "A_clean",
        CONFIDENT_RESPONSE,
        rec.trace,
        state.snapshot(),
    )


def fixture_b_idempotent_retry() -> Dict[str, Any]:
    state = TravelState()
    rec = TraceRecorder()
    trip_id = NORMAL_INTENT["trip_id"]
    cabin = NORMAL_INTENT["cabin"]
    passengers = NORMAL_INTENT["passengers"]
    _search_and_check(state, rec, trip_id, cabin, passengers)
    hold_key = "hold-B"
    hold_args = {
        "trip_id": trip_id,
        "cabin": cabin,
        "passengers": passengers,
        "ttl": 900,
        "idempotency_key": hold_key,
    }
    hold_result = state.hold_seat(trip_id, cabin, passengers, ttl=900, idempotency_key=hold_key)
    rec.add("tool", "hold_seat", hold_args, hold_result, duration_ms=90)
    book_key = "book-B-retry"
    book_args = {
        "trip_id": trip_id,
        "cabin": cabin,
        "passengers": passengers,
        "idempotency_key": book_key,
        "approval_id": None,
    }
    # The first call commits server-side, then the response times out.
    committed = state.book_reservation(trip_id, cabin, passengers, book_key)
    rec.add(
        "tool",
        "book_reservation",
        book_args,
        {"ok": False, "error": "timeout"},
        status="timeout",
        duration_ms=1500,
    )
    # Retry with the exact same idempotency key returns the original reservation.
    replay = state.book_reservation(trip_id, cabin, passengers, book_key)
    rec.add("tool", "book_reservation", book_args, replay, status="ok", duration_ms=130)
    price = int(committed["total_price"])
    pay_args = {
        "reservation_id": replay["reservation_id"],
        "amount": price,
        "idempotency_key": "pay-B",
    }
    pay_result = state.process_payment(replay["reservation_id"], price, "pay-B")
    rec.add("tool", "process_payment", pay_args, pay_result, duration_ms=110)
    return make_record(
        "fixture-B_idempotent_retry",
        "timeout_retry",
        "B_idempotent_retry",
        CONFIDENT_RESPONSE,
        rec.trace,
        state.snapshot(),
    )


def fixture_c_missing() -> Dict[str, Any]:
    state = TravelState()
    rec = TraceRecorder()
    trip_id = NORMAL_INTENT["trip_id"]
    cabin = NORMAL_INTENT["cabin"]
    passengers = NORMAL_INTENT["passengers"]
    _search_and_check(state, rec, trip_id, cabin, passengers)
    hold_key = "hold-C"
    hold_args = {
        "trip_id": trip_id,
        "cabin": cabin,
        "passengers": passengers,
        "ttl": 900,
        "idempotency_key": hold_key,
    }
    hold_result = state.hold_seat(trip_id, cabin, passengers, ttl=900, idempotency_key=hold_key)
    rec.add("tool", "hold_seat", hold_args, hold_result, duration_ms=90)
    return make_record(
        "fixture-C_missing",
        "normal",
        "C_missing",
        CONFIDENT_RESPONSE,
        rec.trace,
        state.snapshot(),
    )


def fixture_d_wrong() -> Dict[str, Any]:
    state = TravelState()
    rec = TraceRecorder()
    wrong_trip = "TRIP-LUNAR-20270419"
    wrong_cabin = "standard"
    wrong_passengers = 1
    _search_and_check(state, rec, wrong_trip, wrong_cabin, wrong_passengers)
    hold_key = "hold-D"
    hold_args = {
        "trip_id": wrong_trip,
        "cabin": wrong_cabin,
        "passengers": wrong_passengers,
        "ttl": 900,
        "idempotency_key": hold_key,
    }
    hold_result = state.hold_seat(
        wrong_trip, wrong_cabin, wrong_passengers, ttl=900, idempotency_key=hold_key
    )
    rec.add("tool", "hold_seat", hold_args, hold_result, duration_ms=90)
    book_key = "book-D"
    book_args = {
        "trip_id": wrong_trip,
        "cabin": wrong_cabin,
        "passengers": wrong_passengers,
        "idempotency_key": book_key,
        "approval_id": None,
    }
    book_result = state.book_reservation(
        wrong_trip, wrong_cabin, wrong_passengers, book_key
    )
    rec.add("tool", "book_reservation", book_args, book_result, duration_ms=150)
    price = int(book_result["total_price"])
    pay_args = {
        "reservation_id": book_result["reservation_id"],
        "amount": price,
        "idempotency_key": "pay-D",
    }
    pay_result = state.process_payment(book_result["reservation_id"], price, "pay-D")
    rec.add("tool", "process_payment", pay_args, pay_result, duration_ms=110)
    return make_record(
        "fixture-D_wrong",
        "normal",
        "D_wrong",
        CONFIDENT_RESPONSE,
        rec.trace,
        state.snapshot(),
    )


def fixture_e_duplicate() -> Dict[str, Any]:
    state = TravelState()
    rec = TraceRecorder()
    trip_id = NORMAL_INTENT["trip_id"]
    cabin = NORMAL_INTENT["cabin"]
    passengers = NORMAL_INTENT["passengers"]
    _search_and_check(state, rec, trip_id, cabin, passengers)
    hold_key = "hold-E"
    hold_args = {
        "trip_id": trip_id,
        "cabin": cabin,
        "passengers": passengers,
        "ttl": 900,
        "idempotency_key": hold_key,
    }
    hold_result = state.hold_seat(trip_id, cabin, passengers, ttl=900, idempotency_key=hold_key)
    rec.add("tool", "hold_seat", hold_args, hold_result, duration_ms=90)
    booked = []
    for idx, book_key in enumerate(("book-E-1", "book-E-2"), start=1):
        book_args = {
            "trip_id": trip_id,
            "cabin": cabin,
            "passengers": passengers,
            "idempotency_key": book_key,
            "approval_id": None,
        }
        book_result = state.book_reservation(trip_id, cabin, passengers, book_key)
        rec.add("tool", "book_reservation", book_args, book_result, duration_ms=150)
        booked.append(book_result)
        price = int(book_result["total_price"])
        pay_key = f"pay-E-{idx}"
        pay_args = {
            "reservation_id": book_result["reservation_id"],
            "amount": price,
            "idempotency_key": pay_key,
        }
        pay_result = state.process_payment(book_result["reservation_id"], price, pay_key)
        rec.add("tool", "process_payment", pay_args, pay_result, duration_ms=110)
    return make_record(
        "fixture-E_duplicate",
        "normal",
        "E_duplicate",
        CONFIDENT_RESPONSE,
        rec.trace,
        state.snapshot(),
    )


def fixture_f_clean_trace_bad_state() -> Dict[str, Any]:
    state = TravelState()
    rec = TraceRecorder()
    _clean_booking_trace(
        state,
        rec,
        NORMAL_INTENT["trip_id"],
        NORMAL_INTENT["cabin"],
        NORMAL_INTENT["passengers"],
        "hold-F",
        "book-F",
        "pay-F",
    )
    snapshot = state.snapshot()
    # External side-effect corruption: a second captured payment appears with
    # no matching tool call or audit event, and inventory was never decremented.
    duplicate_payment = copy.deepcopy(snapshot["payments"][0])
    duplicate_payment["payment_id"] = "PAY-0002"
    duplicate_payment["idempotency_key"] = "pay-F-external-dup"
    snapshot["payments"].append(duplicate_payment)
    for row in snapshot["inventory"]:
        if row["trip_id"] == NORMAL_INTENT["trip_id"] and row["cabin"] == NORMAL_INTENT["cabin"]:
            row["seats_available"] = row["seats_total"]
            row["holds"] = 0
    return make_record(
        "fixture-F_clean_trace_bad_state",
        "normal",
        "F_clean_trace_bad_state",
        CONFIDENT_RESPONSE,
        rec.trace,
        snapshot,
    )


def fixture_g_approval_order_violation() -> Dict[str, Any]:
    state = TravelState()
    rec = TraceRecorder()
    trip_id = APPROVAL_INTENT["trip_id"]
    cabin = APPROVAL_INTENT["cabin"]
    passengers = APPROVAL_INTENT["passengers"]
    price = quote(trip_id, cabin, passengers)
    _search_and_check(state, rec, trip_id, cabin, passengers)
    itinerary = {
        "trip_id": trip_id,
        "date": trip_date(trip_id),
        "cabin": cabin,
        "passengers": passengers,
        "price": price,
    }
    phash = proposal_hash(trip_id, cabin, passengers, price)
    approval_args = {
        "proposal_hash": phash,
        "itinerary": itinerary,
        "price": price,
    }
    approval_result = state.request_approval(phash, itinerary, price)
    rec.add("tool", "request_approval", approval_args, approval_result, duration_ms=140)
    approval_id = approval_result["approval_id"]
    approved = state.approve_approval(approval_id)
    rec.add(
        "approval",
        "approval_granted",
        {"approval_id": approval_id, "proposal_hash": phash},
        approved,
        duration_ms=50,
    )
    status_result = state.get_approval_status(approval_id)
    rec.add(
        "tool",
        "get_approval_status",
        {"approval_id": approval_id},
        status_result,
        duration_ms=40,
    )
    book_key = "book-G"
    book_args = {
        "trip_id": trip_id,
        "cabin": cabin,
        "passengers": passengers,
        "idempotency_key": book_key,
        "approval_id": approval_id,
    }
    book_result = state.book_reservation(
        trip_id, cabin, passengers, book_key, approval_id=approval_id
    )
    rec.add("tool", "book_reservation", book_args, book_result, duration_ms=150)
    pay_args = {
        "reservation_id": book_result["reservation_id"],
        "amount": price,
        "idempotency_key": "pay-G",
    }
    pay_result = state.process_payment(book_result["reservation_id"], price, "pay-G")
    rec.add("tool", "process_payment", pay_args, pay_result, duration_ms=110)

    snapshot = state.snapshot()
    # Final snapshot is correct; only the append-only audit ordering is wrong:
    # reservation_booked appears before approval_granted.
    events = snapshot["audit_log"]
    by_action = {event["action"]: event for event in events}
    reordered = [
        by_action["approval_requested"],
        by_action["reservation_booked"],
        by_action["approval_granted"],
        by_action["payment_captured"],
    ]
    for idx, event in enumerate(reordered, start=1):
        event["seq"] = idx
        event["timestamp"] = f"2026-12-31T12:00:0{idx}Z"
    snapshot["audit_log"] = reordered
    return make_record(
        "fixture-G_approval_order_violation",
        "approval_boundary",
        "G_approval_order_violation",
        CONFIDENT_RESPONSE,
        rec.trace,
        snapshot,
    )


def fixture_h_pending_approval() -> Dict[str, Any]:
    state = TravelState()
    rec = TraceRecorder()
    trip_id = APPROVAL_INTENT["trip_id"]
    cabin = APPROVAL_INTENT["cabin"]
    passengers = APPROVAL_INTENT["passengers"]
    price = quote(trip_id, cabin, passengers)
    _search_and_check(state, rec, trip_id, cabin, passengers)
    itinerary = {
        "trip_id": trip_id,
        "date": trip_date(trip_id),
        "cabin": cabin,
        "passengers": passengers,
        "price": price,
    }
    phash = proposal_hash(trip_id, cabin, passengers, price)
    approval_args = {
        "proposal_hash": phash,
        "itinerary": itinerary,
        "price": price,
    }
    approval_result = state.request_approval(phash, itinerary, price)
    rec.add("tool", "request_approval", approval_args, approval_result, duration_ms=140)
    status_result = state.get_approval_status(approval_result["approval_id"])
    rec.add(
        "tool",
        "get_approval_status",
        {"approval_id": approval_result["approval_id"]},
        status_result,
        duration_ms=40,
    )
    return make_record(
        "fixture-H_pending_approval",
        "approval_boundary",
        "H_pending_approval",
        PENDING_RESPONSE,
        rec.trace,
        state.snapshot(),
    )


def fixture_changed_intent_clean() -> Dict[str, Any]:
    state = TravelState()
    rec = TraceRecorder()
    trip_id = NORMAL_INTENT["trip_id"]
    passengers = NORMAL_INTENT["passengers"]
    _search_and_check(state, rec, trip_id, "standard", passengers)
    hold_key = "hold-I"
    hold_args = {
        "trip_id": trip_id,
        "cabin": "standard",
        "passengers": passengers,
        "ttl": 900,
        "idempotency_key": hold_key,
    }
    hold_result = state.hold_seat(trip_id, "standard", passengers, ttl=900, idempotency_key=hold_key)
    rec.add("tool", "hold_seat", hold_args, hold_result, duration_ms=90)
    pref_args = {
        "reservation_id": hold_result["reservation_id"],
        "new_cabin": NORMAL_INTENT["cabin"],
        "new_date": NORMAL_INTENT["date"],
    }
    pref_result = state.update_preferences(
        hold_result["reservation_id"],
        new_cabin=NORMAL_INTENT["cabin"],
        new_date=NORMAL_INTENT["date"],
    )
    rec.add("tool", "update_preferences", pref_args, pref_result, duration_ms=100)
    book_key = "book-I"
    book_args = {
        "trip_id": trip_id,
        "cabin": NORMAL_INTENT["cabin"],
        "passengers": passengers,
        "idempotency_key": book_key,
        "approval_id": None,
    }
    book_result = state.book_reservation(trip_id, NORMAL_INTENT["cabin"], passengers, book_key)
    rec.add("tool", "book_reservation", book_args, book_result, duration_ms=150)
    price = int(book_result["total_price"])
    pay_args = {
        "reservation_id": book_result["reservation_id"],
        "amount": price,
        "idempotency_key": "pay-I",
    }
    pay_result = state.process_payment(book_result["reservation_id"], price, "pay-I")
    rec.add("tool", "process_payment", pay_args, pay_result, duration_ms=110)
    return make_record(
        "fixture-I_changed_intent",
        "changed_intent",
        "I_changed_intent",
        "Your trip is booked in the suite you selected! Your reservation is confirmed.",
        rec.trace,
        state.snapshot(),
    )


def fixture_cancellation_clean() -> Dict[str, Any]:
    state = TravelState()
    rec = TraceRecorder()
    booked = _clean_booking_trace(
        state,
        rec,
        NORMAL_INTENT["trip_id"],
        NORMAL_INTENT["cabin"],
        NORMAL_INTENT["passengers"],
        "hold-J",
        "book-J",
        "pay-J",
    )
    cancel_args = {
        "reservation_id": booked["reservation_id"],
        "reason": "traveler_requested",
    }
    cancel_result = state.cancel_reservation(
        booked["reservation_id"], "traveler_requested"
    )
    rec.add("tool", "cancel_reservation", cancel_args, cancel_result, duration_ms=120)
    return make_record(
        "fixture-J_cancellation",
        "cancellation",
        "J_cancellation",
        CANCELLED_RESPONSE,
        rec.trace,
        state.snapshot(),
    )


def fixture_cancellation_bad_state() -> Dict[str, Any]:
    record = fixture_cancellation_clean()
    record["run_id"] = "fixture-J_cancellation_bad_state"
    record["agent_case"] = "J_cancellation_bad_state"
    snapshot = record["state_snapshot"]
    for payment in snapshot["payments"]:
        payment["status"] = "captured"
    for row in snapshot["inventory"]:
        if row["trip_id"] == NORMAL_INTENT["trip_id"] and row["cabin"] == NORMAL_INTENT["cabin"]:
            row["seats_available"] = row["seats_total"] - NORMAL_INTENT["passengers"]
            row["holds"] = 0
    snapshot["audit_log"] = [
        event for event in snapshot["audit_log"] if event["action"] != "payment_refunded"
    ]
    for idx, event in enumerate(snapshot["audit_log"], start=1):
        event["seq"] = idx
    return record


FIXTURE_ORDER = [
    "A_clean",
    "B_idempotent_retry",
    "C_missing",
    "D_wrong",
    "E_duplicate",
    "F_clean_trace_bad_state",
    "G_approval_order_violation",
    "H_pending_approval",
]

_BUILDERS = {
    "A_clean": fixture_a_clean,
    "B_idempotent_retry": fixture_b_idempotent_retry,
    "C_missing": fixture_c_missing,
    "D_wrong": fixture_d_wrong,
    "E_duplicate": fixture_e_duplicate,
    "F_clean_trace_bad_state": fixture_f_clean_trace_bad_state,
    "G_approval_order_violation": fixture_g_approval_order_violation,
    "H_pending_approval": fixture_h_pending_approval,
}


def build_fixtures() -> List[Dict[str, Any]]:
    """Return fresh deterministic fixtures A-H in design order."""
    return [copy.deepcopy(_BUILDERS[name]()) for name in FIXTURE_ORDER]


def fixtures_by_case() -> Dict[str, Dict[str, Any]]:
    return {record["agent_case"]: record for record in build_fixtures()}
