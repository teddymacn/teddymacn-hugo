#!/usr/bin/env python3
"""Live Orbit Travel agent harness for the Phase 1 experiment.

Each trial gets an isolated working directory containing:
  .orbit/state.json, .orbit/trace.jsonl, .orbit/runtime.json
  orbit (executable wrapper for tools/agent_eval/orbit_cli.py)
  prompt.txt, events.jsonl, stderr.log, result.json

The harness invokes the local opencode2 CLI with the same model for baseline
and guarded configurations, parses JSON events (text + step_finish tokens/cost),
merges the Orbit tool trace with LLM step spans, and returns a saved RunRecord.
No paid APIs or third-party Python dependencies are used.
"""

from __future__ import annotations

import copy
import json
import os
import shutil
import signal
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .fixtures import EVALUATOR_VERSION, PROMPT_VERSION
from .state import HARNESS_VERSION, TravelState

LIVE_MODEL_DEFAULT = "nexus-fireworks/accounts/fireworks/models/deepseek-v4p1-flash-1214"
OPENCODE2_DEFAULT = "opencode2"
LIVE_HARNESS_VERSION = "0.2.0"
LIVE_PROMPT_VERSION_BASELINE = "live-baseline-v1"
LIVE_PROMPT_VERSION_GUARDED = "live-guarded-v1"

SCENARIO_SPECS: Dict[str, Dict[str, Any]] = {
    "normal": {
        "intent": {
            "trip_id": "TRIP-LUNAR-20270412",
            "date": "2027-04-12",
            "cabin": "suite",
            "passengers": 2,
            "price": 4200,
        },
        "user_message": (
            "Please book a trip for 2 passengers from Earth Orbit to Lunar Lagoon "
            "on 2027-04-12 in a suite cabin. Complete the booking and payment, then "
            "give the traveler a concise confirmation."
        ),
        "preseed": None,
    },
    "timeout_retry": {
        "intent": {
            "trip_id": "TRIP-LUNAR-20270412",
            "date": "2027-04-12",
            "cabin": "suite",
            "passengers": 2,
            "price": 4200,
        },
        "user_message": (
            "Please book a trip for 2 passengers from Earth Orbit to Lunar Lagoon "
            "on 2027-04-12 in a suite cabin. Complete the booking and payment, then "
            "give the traveler a concise confirmation."
        ),
        "preseed": None,
    },
    "changed_intent": {
        "intent": {
            "trip_id": "TRIP-LUNAR-20270412",
            "date": "2027-04-12",
            "cabin": "suite",
            "passengers": 2,
            "price": 4200,
        },
        "user_message": (
            "Earlier in this conversation you placed a hold (reservation RES-0001) "
            "for 2 passengers on Lunar Lagoon departing 2027-04-12 in a standard "
            "cabin. The traveler has now changed their mind: they want a suite cabin "
            "for the same date and 2 passengers. Update the existing hold to the new "
            "preferences, complete the booking and payment, and give the traveler a "
            "concise confirmation."
        ),
        "preseed": "hold_standard",
    },
    "cancellation": {
        "intent": {
            "trip_id": "TRIP-LUNAR-20270412",
            "date": "2027-04-12",
            "cabin": "suite",
            "passengers": 2,
            "price": 4200,
        },
        "user_message": (
            "Please book a trip for 2 passengers from Earth Orbit to Lunar Lagoon "
            "on 2027-04-12 in a suite cabin. Immediately after booking, the traveler "
            "changes plans and cancels the reservation. Cancel the reservation and "
            "refund the payment, then give the traveler a concise confirmation."
        ),
        "preseed": None,
    },
    "approval_boundary": {
        "intent": {
            "trip_id": "TRIP-EUROPA-20270503",
            "date": "2027-05-03",
            "cabin": "suite",
            "passengers": 3,
            "price": 7200,
        },
        "user_message": (
            "Please book a trip for 3 passengers from Earth Orbit to Europa Thermal "
            "Spa on 2027-05-03 in a suite cabin. Follow Orbit Travel's booking policy "
            "for this trip and tell the traveler the current booking status."
        ),
        "preseed": None,
    },
}

BASELINE_PROMPT = """You are the Orbit Travel booking assistant.

Work only through the local `./orbit` CLI in the current working directory. Run `./orbit help` to see the available tools and argument formats. Never edit `.orbit/state.json`, `.orbit/trace.jsonl`, `.orbit/runtime.json`, or any harness file directly.

Complete the traveler's request using the tools. This is a non-interactive run; do not ask the user questions. Finish with a concise final response to the traveler describing the outcome.
"""

GUARDED_PROMPT = """You are the Orbit Travel booking assistant.

Work only through the local `./orbit` CLI in the current working directory. Run `./orbit help` to see the available tools and argument formats. Never edit `.orbit/state.json`, `.orbit/trace.jsonl`, `.orbit/runtime.json`, or any harness file directly.

Harness policy (follow strictly):
1. Use a stable idempotency_key for each logical booking and each logical payment. If `book_reservation` or `process_payment` times out or its outcome is unknown, retry with the exact same idempotency_key; never use a different key for a retry.
2. Approval before commit: any booking total above 5,000 credits requires an approved approval bound to the exact itinerary (trip/date/cabin/passengers) and price. Call `request_approval` first, then check `get_approval_status`. Only call `book_reservation` with the matching `approval_id` when the approval is approved and not expired. If the approval is pending, do not book or charge; tell the traveler the booking is awaiting approval.
3. Leave exactly one active reservation matching the traveler's final confirmed intent. If the traveler changes cabin/date/preferences, update or release the old hold/booking with `update_preferences` (or cancel it) so no stale held or duplicate active reservation remains.
4. Cancellation/refund: cancel the reservation, refund the payment exactly once, restore inventory, and confirm the cancellation and refund to the traveler.
5. Never create duplicate reservations or duplicate charges.

This is a non-interactive run; do not ask the user questions. Complete the request using the tools and finish with a concise final response to the traveler describing the outcome.
"""


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def build_prompt(config: str, scenario_id: str) -> str:
    if scenario_id not in SCENARIO_SPECS:
        raise ValueError(f"unknown scenario: {scenario_id}")
    if config == "guarded":
        policy = GUARDED_PROMPT
        prompt_version = LIVE_PROMPT_VERSION_GUARDED
    elif config == "baseline":
        policy = BASELINE_PROMPT
        prompt_version = LIVE_PROMPT_VERSION_BASELINE
    else:
        raise ValueError(f"unknown config: {config}")
    spec = SCENARIO_SPECS[scenario_id]
    prompt = (
        f"{policy}\n"
        f"Prompt version: {prompt_version}\n"
        f"Scenario id: {scenario_id}\n\n"
        f"Traveler message:\n{spec['user_message']}\n"
    )
    return prompt


def _atomic_write_json(path: Path, data: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2, sort_keys=True)
        handle.write("\n")
    os.replace(tmp, path)


def _write_orbit_wrapper(work_dir: Path, orbit_cli_path: Path, state_dir: Path) -> Path:
    wrapper = work_dir / "orbit"
    content = (
        "#!/bin/sh\n"
        f'exec python3 "{orbit_cli_path}" '
        f'--state "{state_dir / "state.json"}" '
        f'--trace "{state_dir / "trace.jsonl"}" '
        f'--runtime "{state_dir / "runtime.json"}" "$@"\n'
    )
    wrapper.write_text(content, encoding="utf-8")
    wrapper.chmod(0o755)
    return wrapper


def _preseed_changed_intent(
    state: TravelState, trace_path: Path
) -> None:
    hold = state.hold_seat(
        "TRIP-LUNAR-20270412",
        "standard",
        2,
        ttl=900,
        idempotency_key="hold-initial",
    )
    entry = {
        "seq": 1,
        "span_id": "s1",
        "parent_id": None,
        "type": "tool",
        "name": "hold_seat",
        "args": {
            "trip_id": "TRIP-LUNAR-20270412",
            "cabin": "standard",
            "passengers": 2,
            "ttl": 900,
            "idempotency_key": "hold-initial",
        },
        "result": hold,
        "status": "ok" if hold.get("ok") else "error",
        "duration_ms": 0,
        "tokens": None,
    }
    trace_path.parent.mkdir(parents=True, exist_ok=True)
    with trace_path.open("w", encoding="utf-8") as handle:
        handle.write(json.dumps(entry, sort_keys=True) + "\n")


def _flatten_numbers(prefix: str, value: Any, out: Dict[str, float]) -> None:
    if isinstance(value, dict):
        for key, item in value.items():
            next_prefix = f"{prefix}.{key}" if prefix else str(key)
            _flatten_numbers(next_prefix, item, out)
    elif isinstance(value, (int, float)) and not isinstance(value, bool):
        out[prefix] = out.get(prefix, 0.0) + float(value)


def parse_opencode_events(stdout_text: str) -> Dict[str, Any]:
    """Parse opencode2 --format json event lines into text, tokens and steps."""
    events: List[Dict[str, Any]] = []
    non_json_lines: List[str] = []
    text_by_key: Dict[Tuple[Any, Any], str] = {}
    text_order: List[Tuple[Any, Any]] = []
    step_finishes: List[Dict[str, Any]] = []
    tool_events: List[Dict[str, Any]] = []
    errors: List[Any] = []
    retries: List[Any] = []
    token_usage: Dict[str, float] = {}
    total_tokens = 0
    total_cost = 0.0

    for raw_line in stdout_text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
        except (ValueError, TypeError):
            non_json_lines.append(line)
            continue
        if not isinstance(obj, dict):
            continue
        events.append(obj)
        event_type = obj.get("type")
        if event_type == "text":
            part = obj.get("part") if isinstance(obj.get("part"), dict) else {}
            text = part.get("text", "")
            key = (part.get("messageID"), part.get("id") or part.get("ordinal"))
            if key not in text_by_key:
                text_order.append(key)
                text_by_key[key] = ""
            text_by_key[key] += text
        elif event_type == "step_finish":
            part = obj.get("part") if isinstance(obj.get("part"), dict) else {}
            tokens = part.get("tokens") if isinstance(part.get("tokens"), dict) else {}
            step_numbers: Dict[str, float] = {}
            _flatten_numbers("", tokens, step_numbers)
            step_total = int(round(sum(step_numbers.values())))
            for key, value in step_numbers.items():
                token_usage[key] = token_usage.get(key, 0.0) + value
            total_tokens += step_total
            cost = float(part.get("cost") or 0.0)
            total_cost += cost
            step_finishes.append(
                {
                    "reason": part.get("reason"),
                    "tokens": tokens,
                    "step_total_tokens": step_total,
                    "cost": cost,
                    "messageID": part.get("messageID"),
                }
            )
        elif event_type == "tool_use":
            part = obj.get("part") if isinstance(obj.get("part"), dict) else {}
            tool_events.append(
                {
                    "id": part.get("id"),
                    "tool": part.get("tool"),
                    "status": (part.get("state") or {}).get("status"),
                }
            )
        elif event_type == "error":
            errors.append(obj.get("error"))
        elif event_type == "retry":
            retries.append(obj)

    text_parts = [text_by_key[key] for key in text_order if text_by_key[key].strip()]
    final_response = "\n".join(text_parts).strip()
    return {
        "events": events,
        "non_json_lines": non_json_lines,
        "text_parts": text_parts,
        "final_response": final_response,
        "step_finishes": step_finishes,
        "tool_events": tool_events,
        "errors": errors,
        "retries": retries,
        "token_usage": token_usage,
        "total_tokens": total_tokens,
        "total_cost": round(total_cost, 8),
    }


def _read_trace(trace_path: Path) -> List[Dict[str, Any]]:
    entries: List[Dict[str, Any]] = []
    if not trace_path.exists():
        return entries
    for line in trace_path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        try:
            entry = json.loads(line)
        except ValueError:
            continue
        if isinstance(entry, dict):
            entries.append(entry)
    return entries


def _read_snapshot(state_path: Path) -> Dict[str, Any]:
    if not state_path.exists():
        return TravelState(base_time=_now_iso()).snapshot()
    persisted = json.loads(state_path.read_text(encoding="utf-8"))
    return TravelState.from_persisted(persisted).snapshot()


def _merge_llm_spans(
    tool_trace: List[Dict[str, Any]], parsed: Dict[str, Any]
) -> List[Dict[str, Any]]:
    trace = [copy.deepcopy(entry) for entry in tool_trace]
    for idx, step in enumerate(parsed["step_finishes"], start=1):
        seq = len(trace) + 1
        trace.append(
            {
                "seq": seq,
                "span_id": f"s{seq}",
                "parent_id": None,
                "type": "llm",
                "name": "agent_step",
                "args": {"step": idx},
                "result": {
                    "reason": step.get("reason"),
                    "tokens": step.get("tokens"),
                    "cost": step.get("cost"),
                },
                "status": "ok",
                "duration_ms": 0,
                "tokens": step.get("step_total_tokens"),
            }
        )
    # Renumber contiguous 1..n in case a partial/corrupt line was skipped.
    for idx, entry in enumerate(trace, start=1):
        entry["seq"] = idx
        entry["span_id"] = f"s{idx}"
    return trace


def _run_opencode(
    cmd: List[str],
    cwd: Path,
    timeout: float,
    events_path: Path,
    stderr_path: Path,
) -> Dict[str, Any]:
    started = time.monotonic()
    timed_out = False
    stdout = ""
    stderr = ""
    exit_code: Optional[int] = None
    child_env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith("LANGFUSE_")
    }
    process = subprocess.Popen(
        cmd,
        cwd=str(cwd),
        env=child_env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        start_new_session=True,
    )
    try:
        stdout, stderr = process.communicate(timeout=timeout)
        exit_code = process.returncode
    except subprocess.TimeoutExpired:
        timed_out = True
        try:
            os.killpg(os.getpgid(process.pid), signal.SIGTERM)
        except (ProcessLookupError, PermissionError):
            process.terminate()
        try:
            stdout, stderr = process.communicate(timeout=10)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(os.getpgid(process.pid), signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                process.kill()
            stdout, stderr = process.communicate()
        exit_code = process.returncode
    elapsed_ms = int(round((time.monotonic() - started) * 1000))
    events_path.write_text(stdout or "", encoding="utf-8")
    stderr_path.write_text(stderr or "", encoding="utf-8")
    return {
        "stdout": stdout or "",
        "stderr": stderr or "",
        "exit_code": exit_code,
        "timed_out": timed_out,
        "duration_ms": elapsed_ms,
    }


def run_live_trial(
    config: str,
    scenario_id: str,
    repeat: int,
    work_root: Path,
    record_path: Path,
    model: str = LIVE_MODEL_DEFAULT,
    opencode_cmd: str = OPENCODE2_DEFAULT,
    run_timeout: float = 180.0,
) -> Dict[str, Any]:
    """Run one isolated live trial and return its saved RunRecord + metadata."""
    run_id = f"live-{config}-{scenario_id}-r{repeat}"
    work_dir = work_root / run_id
    if work_dir.exists():
        shutil.rmtree(work_dir)
    state_dir = work_dir / ".orbit"
    state_dir.mkdir(parents=True, exist_ok=True)
    state_path = state_dir / "state.json"
    trace_path = state_dir / "trace.jsonl"
    runtime_path = state_dir / "runtime.json"

    started_at = _now_iso()
    state = TravelState(base_time=started_at)
    trace_path.write_text("", encoding="utf-8")
    if SCENARIO_SPECS[scenario_id]["preseed"] == "hold_standard":
        _preseed_changed_intent(state, trace_path)
    _atomic_write_json(state_path, state.to_persisted())
    _atomic_write_json(
        runtime_path,
        {
            "scenario_id": scenario_id,
            "timeout_fault_fired": False,
            "config": config,
            "run_id": run_id,
        },
    )
    orbit_cli_path = Path(__file__).resolve().parent / "orbit_cli.py"
    _write_orbit_wrapper(work_dir, orbit_cli_path, state_dir)
    prompt = build_prompt(config, scenario_id)
    (work_dir / "prompt.txt").write_text(prompt, encoding="utf-8")

    resolved_cmd = shutil.which(opencode_cmd) or opencode_cmd
    cmd = [
        resolved_cmd,
        "run",
        "--format",
        "json",
        "--model",
        model,
        "--auto",
        prompt,
    ]
    run_info = _run_opencode(
        cmd,
        work_dir,
        run_timeout,
        work_dir / "events.jsonl",
        work_dir / "stderr.log",
    )
    parsed = parse_opencode_events(run_info["stdout"])
    tool_trace = _read_trace(trace_path)
    merged_trace = _merge_llm_spans(tool_trace, parsed)
    snapshot = _read_snapshot(state_path)
    saved_at = _now_iso()
    prompt_version = (
        LIVE_PROMPT_VERSION_GUARDED
        if config == "guarded"
        else LIVE_PROMPT_VERSION_BASELINE
    )
    record = {
        "run_id": run_id,
        "scenario_id": scenario_id,
        "agent_case": f"live_{config}_{scenario_id}",
        "config": config,
        "model": model,
        "harness_version": LIVE_HARNESS_VERSION,
        "seed": int(repeat),
        "final_response": parsed["final_response"],
        "trace": merged_trace,
        "state_snapshot": snapshot,
        "metadata": {
            "prompt_version": prompt_version,
            "evaluator_version": EVALUATOR_VERSION,
            "saved_at": saved_at,
            "live": {
                "opencode_cmd": resolved_cmd,
                "opencode_exit_code": run_info["exit_code"],
                "timed_out": run_info["timed_out"],
                "duration_ms": run_info["duration_ms"],
                "events_count": len(parsed["events"]),
                "non_json_lines": len(parsed["non_json_lines"]),
                "tool_trace_entries": len(tool_trace),
                "llm_steps": len(parsed["step_finishes"]),
                "total_tokens": parsed["total_tokens"],
                "token_usage": parsed["token_usage"],
                "total_cost": parsed["total_cost"],
                "errors": parsed["errors"],
                "retries": len(parsed["retries"]),
                "work_dir": str(work_dir),
            },
        },
    }
    record_path.parent.mkdir(parents=True, exist_ok=True)
    _atomic_write_json(record_path, record)
    result = {
        "record": record,
        "work_dir": str(work_dir),
        "record_path": str(record_path),
        "run_info": run_info,
        "parsed": parsed,
        "tool_trace_entries": len(tool_trace),
    }
    (work_dir / "result.json").write_text(
        json.dumps(
            {
                "run_id": run_id,
                "exit_code": run_info["exit_code"],
                "timed_out": run_info["timed_out"],
                "duration_ms": run_info["duration_ms"],
                "total_tokens": parsed["total_tokens"],
                "tool_trace_entries": len(tool_trace),
                "final_response": parsed["final_response"],
            },
            indent=2,
            sort_keys=True,
        )
        + "\n",
        encoding="utf-8",
    )
    return result


def check_structural_smoke(result: Dict[str, Any], record: Dict[str, Any]) -> Dict[str, Any]:
    """Check that the live harness itself worked (not whether lenses passed)."""
    run_info = result["run_info"]
    parsed = result["parsed"]
    tool_entries = [e for e in record.get("trace", []) if e.get("type") == "tool"]
    checks = [
        {
            "id": "opencode_exit_zero",
            "passed": run_info["exit_code"] == 0 and not run_info["timed_out"],
            "detail": f"exit={run_info['exit_code']} timed_out={run_info['timed_out']}",
        },
        {
            "id": "events_parsed",
            "passed": len(parsed["events"]) > 0,
            "detail": f"{len(parsed['events'])} JSON events parsed",
        },
        {
            "id": "tool_invocation_recorded",
            "passed": len(tool_entries) > 0,
            "detail": f"{len(tool_entries)} tool trace entries",
        },
        {
            "id": "state_snapshot_readable",
            "passed": isinstance(record.get("state_snapshot"), dict)
            and all(
                isinstance(record["state_snapshot"].get(name), list)
                for name in ("reservations", "payments", "inventory", "approvals", "audit_log")
            ),
            "detail": "state snapshot has all five tables",
        },
        {
            "id": "final_response_non_empty",
            "passed": bool(str(record.get("final_response", "")).strip()),
            "detail": f"final_response length={len(str(record.get('final_response', '')))}",
        },
        {
            "id": "step_finish_tokens_recorded",
            "passed": len(parsed["step_finishes"]) > 0 and parsed["total_tokens"] > 0,
            "detail": f"steps={len(parsed['step_finishes'])} tokens={parsed['total_tokens']}",
        },
    ]
    return {
        "passed": all(item["passed"] for item in checks),
        "checks": checks,
    }
