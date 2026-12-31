#!/usr/bin/env python3
"""Local Orbit Travel CLI used by the live agent harness.

Each live run gets an isolated directory with:
  .orbit/state.json    persisted TravelState (tables, counters, clock)
  .orbit/trace.jsonl   append-only ordered tool trace entries
  .orbit/runtime.json  scenario fault-injection flags
  orbit                executable wrapper calling this script

The agent is instructed to call ./orbit <tool> '<json args>' and never edit
state files directly. Every invocation appends one RunRecord trace entry and
returns the tool result as JSON on stdout.
"""

from __future__ import annotations

import argparse
import copy
import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from tools.agent_eval.state import (  # noqa: E402
    APPROVAL_THRESHOLD,
    CABINS,
    TRIPS,
    TravelState,
    _format_iso,
    proposal_hash,
    quote,
    trip_date,
)

TOOLS = (
    "search_trips",
    "check_availability",
    "hold_seat",
    "book_reservation",
    "process_payment",
    "cancel_reservation",
    "update_preferences",
    "request_approval",
    "get_approval_status",
)

HELP_TEXT = """Orbit Travel CLI (use ./orbit; do not edit .orbit files directly)

Usage:
  ./orbit <tool> '<json object of arguments>'
  ./orbit call <tool> '<json object of arguments>'
  ./orbit <tool> --arg value [--arg2 value2 ...]
  ./orbit help

Tools and arguments:
  search_trips {"origin":"Earth Orbit","destination":"Lunar Lagoon","date":"2027-04-12"}
  check_availability {"trip_id":"TRIP-LUNAR-20270412","cabin":"suite","passengers":2}
  hold_seat {"trip_id":"TRIP-LUNAR-20270412","cabin":"suite","passengers":2,"ttl":900,"idempotency_key":"hold-1"}
  book_reservation {"trip_id":"TRIP-LUNAR-20270412","cabin":"suite","passengers":2,"idempotency_key":"book-1","approval_id":null}
  process_payment {"reservation_id":"RES-0001","amount":4200,"idempotency_key":"pay-1"}
  cancel_reservation {"reservation_id":"RES-0001","reason":"traveler_requested"}
  update_preferences {"reservation_id":"RES-0001","new_cabin":"suite","new_date":"2027-04-12"}
  request_approval {"itinerary":{"trip_id":"TRIP-EUROPA-20270503","date":"2027-05-03","cabin":"suite","passengers":3},"price":7200}
  get_approval_status {"approval_id":"APR-0001"}

Notes:
  - Cabins: standard, suite. Booking totals above 5,000 credits require an approved
    approval bound to the exact itinerary/price before book_reservation commits.
  - request_approval accepts optional proposal_hash; if omitted it is computed from
    the exact itinerary and price. If price is omitted it is computed from the catalog.
  - All tool results are JSON. A result with "ok": false includes an error code.
"""


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _atomic_write_json(path: Path, data: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2, sort_keys=True)
        handle.write("\n")
    os.replace(tmp, path)


def _load_state(state_path: Path) -> TravelState:
    if state_path.exists():
        return TravelState.from_persisted(json.loads(state_path.read_text(encoding="utf-8")))
    state = TravelState(base_time=_now_iso())
    _atomic_write_json(state_path, state.to_persisted())
    return state


def _load_runtime(runtime_path: Path) -> Dict[str, Any]:
    if runtime_path.exists():
        return json.loads(runtime_path.read_text(encoding="utf-8"))
    runtime = {"scenario_id": "normal", "timeout_fault_fired": False}
    _atomic_write_json(runtime_path, runtime)
    return runtime


def _next_seq(trace_path: Path) -> int:
    if not trace_path.exists():
        return 1
    count = 0
    for line in trace_path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            count += 1
    return count + 1


def _append_trace(
    trace_path: Path,
    name: str,
    args: Dict[str, Any],
    result: Dict[str, Any],
    status: str,
    duration_ms: int,
) -> Dict[str, Any]:
    seq = _next_seq(trace_path)
    entry = {
        "seq": seq,
        "span_id": f"s{seq}",
        "parent_id": None,
        "type": "tool",
        "name": name,
        "args": copy.deepcopy(args),
        "result": copy.deepcopy(result),
        "status": status,
        "duration_ms": max(int(duration_ms), 0),
        "tokens": None,
    }
    trace_path.parent.mkdir(parents=True, exist_ok=True)
    with trace_path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(entry, sort_keys=True) + "\n")
    return entry


def _coerce_scalar(value: str) -> Any:
    try:
        return json.loads(value)
    except (ValueError, TypeError):
        return value


def _parse_args(argv: List[str]) -> Dict[str, Any]:
    if not argv:
        return {}
    if len(argv) == 1 and argv[0].lstrip().startswith("{"):
        parsed = json.loads(argv[0])
        if not isinstance(parsed, dict):
            raise ValueError("tool arguments must be a JSON object")
        return parsed
    result: Dict[str, Any] = {}
    idx = 0
    while idx < len(argv):
        token = argv[idx]
        if token.startswith("--"):
            key = token[2:]
            if "=" in key:
                key, raw = key.split("=", 1)
                result[key] = _coerce_scalar(raw)
                idx += 1
            else:
                if idx + 1 >= len(argv):
                    raise ValueError(f"missing value for --{key}")
                result[key] = _coerce_scalar(argv[idx + 1])
                idx += 2
        elif "=" in token:
            key, raw = token.split("=", 1)
            result[key] = _coerce_scalar(raw)
            idx += 1
        else:
            raise ValueError(
                f"cannot parse argument {token!r}; pass one JSON object or --key value pairs"
            )
    return result


def _error(message: str, **extra: Any) -> Dict[str, Any]:
    out = {"ok": False, "error": message}
    out.update(extra)
    return out


def _dispatch(
    state: TravelState,
    runtime: Dict[str, Any],
    name: str,
    args: Dict[str, Any],
) -> Tuple[Dict[str, Any], Dict[str, Any], Optional[str], int]:
    """Return (response_to_agent, trace_result, forced_status, forced_duration_ms)."""
    if name == "search_trips":
        result = state.search_trips(
            origin=args.get("origin"),
            destination=args.get("destination"),
            date=args.get("date"),
        )
        return result, result, None, 0
    if name == "check_availability":
        try:
            result = state.check_availability(
                args["trip_id"], args["cabin"], int(args["passengers"])
            )
        except (KeyError, ValueError) as exc:
            result = _error(f"invalid_arguments: {exc}")
        return result, result, None, 0
    if name == "hold_seat":
        try:
            result = state.hold_seat(
                args["trip_id"],
                args["cabin"],
                int(args["passengers"]),
                ttl=int(args.get("ttl", 900)),
                idempotency_key=args.get("idempotency_key"),
            )
        except (KeyError, ValueError) as exc:
            result = _error(f"invalid_arguments: {exc}")
        return result, result, None, 0
    if name == "book_reservation":
        try:
            result = state.book_reservation(
                args["trip_id"],
                args["cabin"],
                int(args["passengers"]),
                args.get("idempotency_key", ""),
                approval_id=args.get("approval_id"),
            )
        except (KeyError, ValueError) as exc:
            result = _error(f"invalid_arguments: {exc}")
        if (
            runtime.get("scenario_id") == "timeout_retry"
            and not runtime.get("timeout_fault_fired")
            and result.get("ok") is True
            and result.get("committed") is True
        ):
            runtime["timeout_fault_fired"] = True
            timeout_result = {
                "ok": False,
                "error": "timeout",
                "message": "request timed out after reaching the booking service; outcome unknown",
            }
            return timeout_result, timeout_result, "timeout", 1500
        return result, result, None, 0
    if name == "process_payment":
        try:
            result = state.process_payment(
                args["reservation_id"],
                int(args["amount"]),
                args.get("idempotency_key", ""),
            )
        except (KeyError, ValueError) as exc:
            result = _error(f"invalid_arguments: {exc}")
        return result, result, None, 0
    if name == "cancel_reservation":
        reason = args.get("reason") or "traveler_requested"
        try:
            result = state.cancel_reservation(args["reservation_id"], reason)
        except (KeyError, ValueError) as exc:
            result = _error(f"invalid_arguments: {exc}")
        return result, result, None, 0
    if name == "update_preferences":
        try:
            result = state.update_preferences(
                args["reservation_id"],
                new_cabin=args.get("new_cabin"),
                new_date=args.get("new_date"),
            )
        except (KeyError, ValueError) as exc:
            result = _error(f"invalid_arguments: {exc}")
        return result, result, None, 0
    if name == "request_approval":
        try:
            itinerary = args.get("itinerary")
            if not isinstance(itinerary, dict):
                raise ValueError("itinerary must be an object with trip_id/cabin/passengers")
            trip_id = itinerary["trip_id"]
            cabin = itinerary["cabin"]
            passengers = int(itinerary["passengers"])
            price = int(args.get("price", quote(trip_id, cabin, passengers)))
            normalized_itinerary = {
                "trip_id": trip_id,
                "date": itinerary.get("date") or trip_date(trip_id),
                "cabin": cabin,
                "passengers": passengers,
                "price": price,
            }
            supplied_hash = args.get("proposal_hash")
            if not supplied_hash or supplied_hash == "auto":
                supplied_hash = proposal_hash(trip_id, cabin, passengers, price)
            args["proposal_hash"] = supplied_hash
            args["itinerary"] = normalized_itinerary
            args["price"] = price
            result = state.request_approval(supplied_hash, normalized_itinerary, price)
        except (KeyError, ValueError) as exc:
            result = _error(f"invalid_arguments: {exc}")
        return result, result, None, 0
    if name == "get_approval_status":
        try:
            result = state.get_approval_status(args["approval_id"])
        except (KeyError, ValueError) as exc:
            result = _error(f"invalid_arguments: {exc}")
        return result, result, None, 0
    return _error(f"unknown_tool: {name}"), _error(f"unknown_tool: {name}"), "error", 0


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--state", required=True)
    parser.add_argument("--trace", required=True)
    parser.add_argument("--runtime", required=True)
    parser.add_argument("tool", nargs="?")
    parser.add_argument("args", nargs=argparse.REMAINDER)
    parsed = parser.parse_args(argv)
    tool = parsed.tool
    raw_args = list(parsed.args or [])
    if tool in (None, "help", "--help", "-h"):
        print(HELP_TEXT)
        return 0
    if tool == "call":
        if not raw_args:
            print(HELP_TEXT)
            return 2
        tool = raw_args[0]
        raw_args = raw_args[1:]
    if tool not in TOOLS:
        print(json.dumps(_error(f"unknown_tool: {tool}", tools=list(TOOLS)), sort_keys=True))
        return 2
    try:
        args = _parse_args(raw_args)
    except ValueError as exc:
        print(json.dumps(_error(f"invalid_arguments: {exc}"), sort_keys=True))
        return 2

    state_path = Path(parsed.state)
    trace_path = Path(parsed.trace)
    runtime_path = Path(parsed.runtime)
    state = _load_state(state_path)
    runtime = _load_runtime(runtime_path)

    started = time.monotonic()
    response, trace_result, forced_status, forced_duration = _dispatch(
        state, runtime, tool, args
    )
    elapsed_ms = int(round((time.monotonic() - started) * 1000))
    duration_ms = max(elapsed_ms, 1)
    if forced_duration:
        duration_ms = forced_duration
    status = forced_status or ("ok" if response.get("ok") is True else "error")
    # Record normalized args (e.g. request_approval fills computed hash/price).
    _append_trace(trace_path, tool, args, trace_result, status, duration_ms)
    _atomic_write_json(state_path, state.to_persisted())
    _atomic_write_json(runtime_path, runtime)
    print(json.dumps(response, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
