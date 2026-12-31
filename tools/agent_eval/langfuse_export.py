"""Optional, env-driven Langfuse v4 export adapter for saved RunRecords.

- Offline by default: missing LANGFUSE_* env vars skip cleanly.
- Loopback-only: LANGFUSE_HOST defaults to http://127.0.0.1:3000 and any
  non-loopback host is refused (no cloud endpoint default or fallback).
- Uses the Langfuse v4 path verified against local Langfuse 4.107.0 in
  events_only mode:
    * Traces/observations: POST /api/public/otel/v1/traces (OTLP JSON,
      Authorization: Bearer <secret>, langfuse-project-id header,
      x-langfuse-ingestion-version: 4)
    * Scores: POST /api/public/scores (Basic auth public:secret)
- No third-party dependencies: stdlib urllib/json only. Tests inject a mock
  transport; --dry-run builds the same payloads offline.
- Exports a root agent observation + one child span per saved trace entry
  (tool-call spans with arguments/result metadata), deterministic code-evaluator
  scores, and external state/outcome scores derived from the lenses.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, List, Optional, Tuple

from .fixtures import build_fixtures, fixtures_by_case
from .lenses import LENS_NAMES, evaluate_record
from .state import _parse_iso

DEFAULT_LANGFUSE_HOST = "http://127.0.0.1:3000"
DEFAULT_LANGFUSE_PROJECT_ID = "nova-agent-eval"
REQUIRED_ENV = ("LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY")
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}
DETERMINISTIC_NAMESPACE = uuid.UUID("7d3f0f0e-3d3a-4e0e-9a3a-0f3a3d3a7e17")
EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


def _det_uuid(*parts: str) -> str:
    return str(uuid.uuid5(DETERMINISTIC_NAMESPACE, "|".join(parts)))


def _det_hex(parts: Tuple[str, ...], length: int) -> str:
    return uuid.uuid5(DETERMINISTIC_NAMESPACE, "|".join(parts)).hex[:length]


def _trace_id_for(run_id: str) -> str:
    return _det_hex(("trace", run_id), 32)


def _root_span_id_for(run_id: str) -> str:
    return _det_hex(("span", run_id, "root"), 16)


def _child_span_id_for(run_id: str, span_id: str) -> str:
    return _det_hex(("span", run_id, span_id), 16)


def _format_ts(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def _unix_nanos(dt: datetime) -> str:
    utc = dt.astimezone(timezone.utc)
    delta = utc - EPOCH
    total = delta.days * 86400 + delta.seconds
    return str(total * 1_000_000_000 + delta.microseconds * 1000)


def validate_loopback_host(host: str) -> str:
    if not host:
        host = DEFAULT_LANGFUSE_HOST
    parsed = urllib.parse.urlparse(host)
    if parsed.scheme not in ("http", "https"):
        raise ValueError(f"LANGFUSE_HOST must use http/https: {host!r}")
    hostname = (parsed.hostname or "").lower()
    if hostname not in LOOPBACK_HOSTS:
        raise ValueError(
            "LANGFUSE_HOST must be a loopback address (127.0.0.1, localhost, or ::1); "
            f"refusing {host!r}"
        )
    return host.rstrip("/")


def _resolve_project_id(env_map: Dict[str, str]) -> str:
    return (
        env_map.get("LANGFUSE_PROJECT_ID")
        or env_map.get("LANGFUSE_INIT_PROJECT_ID")
        or DEFAULT_LANGFUSE_PROJECT_ID
    )


def _string_attr(key: str, value: Any) -> Dict[str, Any]:
    return {"key": key, "value": {"stringValue": str(value)}}


def _json_attr(key: str, value: Any) -> Dict[str, Any]:
    return {
        "key": key,
        "value": {
            "stringValue": json.dumps(value, sort_keys=True, separators=(",", ":"))
        },
    }


def _int_attr(key: str, value: Any) -> Dict[str, Any]:
    return {"key": key, "value": {"intValue": str(int(value))}}


def _string_array_attr(key: str, values: List[str]) -> Dict[str, Any]:
    return {
        "key": key,
        "value": {"arrayValue": {"values": [{"stringValue": str(v)} for v in values]}},
    }


def build_otlp_trace_payload(
    record: Dict[str, Any],
    evaluation: Optional[Dict[str, Any]] = None,
    trace_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Build an OTLP JSON traces payload for Langfuse v4 OTel ingestion."""
    if evaluation is None:
        evaluation = evaluate_record(record)
    run_id = str(record.get("run_id", "run"))
    trace_id = trace_id or _trace_id_for(run_id)
    root_span_id = _root_span_id_for(run_id)
    metadata = record.get("metadata") if isinstance(record.get("metadata"), dict) else {}
    saved_at_text = metadata.get("saved_at", "2026-12-31T12:00:00Z")
    base_dt = _parse_iso(saved_at_text)
    scenario_id = record.get("scenario_id")
    agent_case = record.get("agent_case")
    trace_name = f"{scenario_id}:{agent_case}"

    trace = record.get("trace") if isinstance(record.get("trace"), list) else []
    total_duration_ms = sum(
        max(int(entry.get("duration_ms") or 0), 0)
        for entry in trace
        if isinstance(entry, dict)
    )

    root_input = {
        "run_id": run_id,
        "scenario_id": scenario_id,
        "agent_case": agent_case,
        "config": record.get("config"),
        "model": record.get("model"),
        "harness_version": record.get("harness_version"),
        "seed": record.get("seed"),
    }
    root_attrs: List[Dict[str, Any]] = [
        _string_attr("langfuse.observation.type", "agent"),
        _string_attr("langfuse.trace.name", trace_name),
        _string_array_attr("langfuse.trace.tags", ["ted17-phase0", "deterministic-fixture"]),
        _json_attr("langfuse.trace.input", root_input),
        _string_attr("langfuse.trace.output", record.get("final_response", "")),
        _json_attr("langfuse.observation.input", root_input),
        _string_attr("langfuse.observation.output", record.get("final_response", "")),
        _string_attr("langfuse.observation.metadata.run_id", run_id),
        _string_attr("langfuse.observation.metadata.scenario_id", scenario_id),
        _string_attr("langfuse.observation.metadata.agent_case", agent_case),
        _string_attr("langfuse.observation.metadata.source", "ted17-phase0-deterministic-runrecord"),
    ]
    trace_metadata = {
        "run_id": run_id,
        "scenario_id": scenario_id,
        "agent_case": agent_case,
        "config": record.get("config"),
        "model": record.get("model"),
        "harness_version": record.get("harness_version"),
        "seed": record.get("seed"),
        "prompt_version": metadata.get("prompt_version"),
        "evaluator_version": metadata.get("evaluator_version"),
        "source": "ted17-phase0-deterministic-runrecord",
    }
    for key, value in trace_metadata.items():
        if value is not None:
            root_attrs.append(_string_attr(f"langfuse.trace.metadata.{key}", value))
    root_span = {
        "traceId": trace_id,
        "spanId": root_span_id,
        "name": trace_name,
        "kind": 1,
        "startTimeUnixNano": _unix_nanos(base_dt),
        "endTimeUnixNano": _unix_nanos(
            base_dt + timedelta(milliseconds=max(total_duration_ms, 1))
        ),
        "attributes": root_attrs,
        "status": {"code": 0},
    }

    spans: List[Dict[str, Any]] = [root_span]
    elapsed_ms = 0
    for entry in trace:
        if not isinstance(entry, dict):
            continue
        seq = entry.get("seq", 0)
        duration_ms = max(int(entry.get("duration_ms") or 0), 0)
        start_dt = base_dt + timedelta(milliseconds=elapsed_ms)
        end_dt = start_dt + timedelta(milliseconds=duration_ms)
        elapsed_ms += duration_ms
        status = entry.get("status", "ok")
        entry_type = entry.get("type", "tool")
        entry_name = entry.get("name", "unknown")
        original_span_id = str(entry.get("span_id", seq))
        observation_type = "tool" if entry_type == "tool" else "span"
        attrs: List[Dict[str, Any]] = [
            _string_attr("langfuse.observation.type", observation_type),
            _string_attr("langfuse.observation.metadata.seq", seq),
            _string_attr("langfuse.observation.metadata.span_id", original_span_id),
            _string_attr("langfuse.observation.metadata.type", entry_type),
            _string_attr("langfuse.observation.metadata.tool_name", entry_name),
            _json_attr("langfuse.observation.metadata.tool_arguments", entry.get("args")),
            _json_attr("langfuse.observation.metadata.tool_result", entry.get("result")),
            _string_attr("langfuse.observation.metadata.status", status),
            _json_attr("langfuse.observation.input", entry.get("args")),
            _json_attr("langfuse.observation.output", entry.get("result")),
            _string_attr(
                "langfuse.observation.level",
                "ERROR" if status in ("error", "timeout") else "DEFAULT",
            ),
        ]
        if entry.get("parent_id") is not None:
            attrs.append(
                _string_attr("langfuse.observation.metadata.parent_id", entry.get("parent_id"))
            )
        if entry.get("tokens") is not None:
            attrs.append(
                _int_attr("langfuse.observation.metadata.tokens", entry.get("tokens"))
            )
        if status != "ok":
            attrs.append(_string_attr("langfuse.observation.status_message", status))
        child_span = {
            "traceId": trace_id,
            "spanId": _child_span_id_for(run_id, original_span_id),
            "parentSpanId": root_span_id,
            "name": f"{entry_type}:{entry_name}",
            "kind": 1,
            "startTimeUnixNano": _unix_nanos(start_dt),
            "endTimeUnixNano": _unix_nanos(end_dt),
            "attributes": attrs,
            "status": {"code": 2, "message": str(status)}
            if status in ("error", "timeout")
            else {"code": 0},
        }
        spans.append(child_span)

    return {
        "resourceSpans": [
            {
                "resource": {
                    "attributes": [
                        _string_attr("service.name", "ted17-agent-eval"),
                        _string_attr(
                            "service.version",
                            str(record.get("harness_version", "0.1.0")),
                        ),
                    ]
                },
                "scopeSpans": [
                    {
                        "scope": {
                            "name": "tools.agent_eval.langfuse_export",
                            "version": "phase0-1",
                        },
                        "spans": spans,
                    }
                ],
            }
        ]
    }


def build_score_payloads(
    record: Dict[str, Any],
    evaluation: Optional[Dict[str, Any]] = None,
    trace_id: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Build POST /api/public/scores bodies for one saved RunRecord."""
    if evaluation is None:
        evaluation = evaluate_record(record)
    run_id = str(record.get("run_id", "run"))
    trace_id = trace_id or _trace_id_for(run_id)
    metadata = record.get("metadata") if isinstance(record.get("metadata"), dict) else {}
    lenses = evaluation.get("lenses", {})
    overall = evaluation.get("overall", {})
    score_specs: List[Tuple[str, str, Dict[str, Any]]] = [
        ("code.response_rubric", "code_evaluator", lenses.get("response", {})),
        ("code.trace_constraints", "code_evaluator", lenses.get("trace", {})),
        ("external.state_snapshot", "external_state_check", lenses.get("state_snapshot", {})),
        ("external.ordered_audit", "external_state_check", lenses.get("ordered_audit", {})),
        (
            "external.overall_outcome",
            "external_outcome_check",
            {
                "passed": bool(overall.get("passed")),
                "score": overall.get("score", 1.0 if overall.get("passed") else 0.0),
                "summary": "all lenses passed"
                if overall.get("passed")
                else "at least one lens failed",
                "checks": [
                    check
                    for name in LENS_NAMES
                    for check in lenses.get(name, {}).get("checks", [])
                    if not check.get("passed")
                ],
            },
        ),
    ]
    payloads: List[Dict[str, Any]] = []
    for score_name, source, lens_result in score_specs:
        passed = bool(lens_result.get("passed"))
        failed = [
            check.get("id", "check")
            for check in lens_result.get("checks", [])
            if not check.get("passed")
        ]
        comment = lens_result.get("summary", "")
        if failed:
            comment = f"{comment} Failed checks: {', '.join(failed)}"
        payloads.append(
            {
                "traceId": trace_id,
                "name": score_name,
                "value": 1.0 if passed else 0.0,
                "dataType": "NUMERIC",
                "comment": comment,
                "metadata": {
                    "source": source,
                    "run_id": run_id,
                    "evaluator_version": metadata.get("evaluator_version"),
                },
            }
        )
    return payloads


def build_export_payload(
    record: Dict[str, Any],
    evaluation: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Build the complete v4 export payload (OTLP traces + score bodies)."""
    if evaluation is None:
        evaluation = evaluate_record(record)
    run_id = str(record.get("run_id", "run"))
    trace_id = _trace_id_for(run_id)
    root_span_id = _root_span_id_for(run_id)
    otlp = build_otlp_trace_payload(record, evaluation=evaluation, trace_id=trace_id)
    scores = build_score_payloads(record, evaluation=evaluation, trace_id=trace_id)
    spans = otlp["resourceSpans"][0]["scopeSpans"][0]["spans"]
    return {
        "otlp": otlp,
        "scores": scores,
        "metadata": {
            "run_id": run_id,
            "trace_id": trace_id,
            "root_span_id": root_span_id,
            "child_span_ids": [span["spanId"] for span in spans[1:]],
            "span_names": [span["name"] for span in spans],
            "observation_count": len(spans),
            "score_count": len(scores),
            "event_count": len(spans) + len(scores),
            "source": "ted17-phase0-deterministic-runrecord",
        },
    }


# Backwards-compatible name from the earlier legacy adapter.
build_export_batch = build_export_payload


def _default_transport(
    url: str, headers: Dict[str, str], body: bytes, timeout: float
) -> Dict[str, Any]:
    request = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            text = response.read().decode("utf-8", errors="replace")
            return {"status": getattr(response, "status", 200), "body": text}
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Langfuse request failed with HTTP {exc.code}: {detail}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Langfuse request failed: {exc.reason}") from exc


def _ensure_success(response: Dict[str, Any], label: str) -> None:
    status = response.get("status", 200) if isinstance(response, dict) else None
    if not isinstance(status, int) or not (200 <= status < 300):
        body = response.get("body", "") if isinstance(response, dict) else response
        raise RuntimeError(f"Langfuse {label} failed with HTTP {status}: {body}")


def export_run(
    record: Dict[str, Any],
    env: Optional[Dict[str, str]] = None,
    dry_run: bool = False,
    transport: Optional[Callable[[str, Dict[str, str], bytes, float], Dict[str, Any]]] = None,
    timeout: float = 10.0,
    evaluation: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Export one RunRecord to local Langfuse v4, or skip cleanly.

    Missing env vars skip without network when not in dry-run mode. Non-loopback
    LANGFUSE_HOST raises ValueError before any network call. In dry-run mode
    the OTLP trace payload and score bodies are returned without credentials or
    network access.
    """
    env_map = dict(os.environ) if env is None else dict(env)
    missing = [key for key in REQUIRED_ENV if not env_map.get(key)]
    if missing and not dry_run:
        return {
            "exported": False,
            "skipped": True,
            "dry_run": False,
            "reason": f"missing env vars: {', '.join(missing)}",
        }
    host = validate_loopback_host(env_map.get("LANGFUSE_HOST", DEFAULT_LANGFUSE_HOST))
    project_id = _resolve_project_id(env_map)
    payload = build_export_payload(record, evaluation=evaluation)
    meta = payload["metadata"]
    trace_url = f"{host}/api/public/otel/v1/traces"
    scores_url = f"{host}/api/public/scores"
    if dry_run:
        return {
            "exported": False,
            "skipped": False,
            "dry_run": True,
            "host": host,
            "project_id": project_id,
            "credentials_present": not missing,
            "trace_url": trace_url,
            "scores_url": scores_url,
            "trace_id": meta["trace_id"],
            "observation_count": meta["observation_count"],
            "score_count": meta["score_count"],
            "event_count": meta["event_count"],
            "payload": payload,
        }
    public_key = env_map["LANGFUSE_PUBLIC_KEY"]
    secret_key = env_map["LANGFUSE_SECRET_KEY"]
    trace_headers = {
        "Authorization": f"Bearer {secret_key}",
        "langfuse-project-id": project_id,
        "x-langfuse-ingestion-version": "4",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    trace_body = json.dumps(payload["otlp"], sort_keys=True, separators=(",", ":")).encode("utf-8")
    sender = transport or _default_transport
    trace_response = sender(trace_url, trace_headers, trace_body, timeout)
    _ensure_success(trace_response, "OTLP trace export")

    auth = base64.b64encode(f"{public_key}:{secret_key}".encode("utf-8")).decode("ascii")
    score_headers = {
        "Authorization": f"Basic {auth}",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    score_results: List[Dict[str, Any]] = []
    for score_body in payload["scores"]:
        body = json.dumps(score_body, sort_keys=True, separators=(",", ":")).encode("utf-8")
        response = sender(scores_url, score_headers, body, timeout)
        _ensure_success(response, f"score {score_body['name']}")
        score_results.append(
            {
                "name": score_body["name"],
                "value": score_body["value"],
                "response": response,
            }
        )
    return {
        "exported": True,
        "skipped": False,
        "dry_run": False,
        "host": host,
        "project_id": project_id,
        "trace_id": meta["trace_id"],
        "root_span_id": meta["root_span_id"],
        "child_span_ids": meta["child_span_ids"],
        "span_names": meta["span_names"],
        "observation_count": meta["observation_count"],
        "score_count": meta["score_count"],
        "event_count": meta["event_count"],
        "trace_url": trace_url,
        "scores_url": scores_url,
        "trace_response": trace_response,
        "scores": score_results,
    }


def _load_record_from_args(args: argparse.Namespace) -> Dict[str, Any]:
    if args.record:
        with open(args.record, "r", encoding="utf-8") as handle:
            return json.load(handle)
    case = args.fixture or "A_clean"
    fixtures = fixtures_by_case()
    if case not in fixtures:
        raise SystemExit(f"unknown fixture: {case}")
    return fixtures[case]


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Export one saved RunRecord to a loopback Langfuse v4 instance (optional)."
    )
    parser.add_argument("--record", help="Path to a saved RunRecord JSON file")
    parser.add_argument(
        "--fixture",
        help="Fixture agent_case to export instead of --record (e.g. A_clean, G_approval_order_violation)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Build and print the OTLP trace + score payloads without credentials or network calls",
    )
    parser.add_argument(
        "--list-fixtures",
        action="store_true",
        help="List deterministic fixture agent_case names",
    )
    args = parser.parse_args(argv)
    if args.list_fixtures:
        for record in build_fixtures():
            print(record["agent_case"])
        return 0
    record = _load_record_from_args(args)
    try:
        result = export_run(record, dry_run=args.dry_run)
    except ValueError as exc:
        print(f"Langfuse export refused: {exc}", file=sys.stderr)
        return 2
    except RuntimeError as exc:
        print(f"Langfuse export failed: {exc}", file=sys.stderr)
        return 1
    if result.get("skipped"):
        print(
            "Skipped Langfuse export: "
            + result.get("reason", "LANGFUSE_* env vars not set")
            + ". Set LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY and optionally "
            "LANGFUSE_HOST=http://127.0.0.1:3000 and LANGFUSE_PROJECT_ID, "
            "or pass --dry-run."
        )
        return 0
    if result.get("dry_run"):
        print(json.dumps(result["payload"], indent=2, sort_keys=True))
        return 0
    print(
        f"Exported trace {result['trace_id']} with {result['observation_count']} observation(s) "
        f"and {result['score_count']} score(s) to {result['host']} "
        f"(project {result['project_id']})."
    )
    for item in result["scores"]:
        response = item["response"]
        print(
            f"  score {item['name']}={item['value']} -> HTTP {response.get('status')} "
            f"{str(response.get('body', ''))[:200]}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
