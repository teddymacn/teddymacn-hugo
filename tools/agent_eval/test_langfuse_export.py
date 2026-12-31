"""Offline contract tests for the optional loopback Langfuse v4 export adapter."""

from __future__ import annotations

import base64
import contextlib
import io
import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

from tools.agent_eval.fixtures import build_fixtures, fixture_a_clean, fixture_g_approval_order_violation
from tools.agent_eval.langfuse_export import (
    build_export_payload,
    build_otlp_trace_payload,
    build_score_payloads,
    export_run,
    main,
    validate_loopback_host,
)

REPO_ROOT = Path(__file__).resolve().parents[2]


def _spans(otlp):
    return otlp["resourceSpans"][0]["scopeSpans"][0]["spans"]


def _attrs(span):
    return {item["key"]: item["value"] for item in span["attributes"]}


def _attr_string(value):
    return value.get("stringValue")


class LangfuseExportTests(unittest.TestCase):
    def test_missing_env_skips_cleanly_without_network(self):
        called = []

        def transport(*args, **kwargs):
            called.append(args)
            raise AssertionError("transport must not be called when env vars are missing")

        result = export_run(fixture_a_clean(), env={}, transport=transport)
        self.assertFalse(result["exported"])
        self.assertTrue(result["skipped"])
        self.assertIn("LANGFUSE_PUBLIC_KEY", result["reason"])
        self.assertIn("LANGFUSE_SECRET_KEY", result["reason"])
        self.assertEqual(called, [])

    def test_dry_run_builds_otlp_traces_and_scores_without_credentials_or_network(self):
        called = []

        def transport(*args, **kwargs):
            called.append(args)
            raise AssertionError("dry-run must not call transport")

        record = fixture_a_clean()
        result = export_run(record, env={}, dry_run=True, transport=transport)
        self.assertTrue(result["dry_run"])
        self.assertFalse(result["exported"])
        self.assertFalse(result["credentials_present"])
        self.assertEqual(result["host"], "http://127.0.0.1:3000")
        self.assertEqual(result["project_id"], "nova-agent-eval")
        self.assertEqual(result["trace_url"], "http://127.0.0.1:3000/api/public/otel/v1/traces")
        self.assertEqual(result["scores_url"], "http://127.0.0.1:3000/api/public/scores")
        self.assertEqual(called, [])
        payload = result["payload"]
        self.assertEqual(set(payload.keys()), {"otlp", "scores", "metadata"})
        meta = payload["metadata"]
        self.assertEqual(len(meta["trace_id"]), 32)
        self.assertEqual(len(meta["root_span_id"]), 16)
        self.assertEqual(len(meta["child_span_ids"]), len(record["trace"]))
        self.assertTrue(all(len(span_id) == 16 for span_id in meta["child_span_ids"]))
        self.assertEqual(meta["observation_count"], 1 + len(record["trace"]))
        self.assertEqual(meta["score_count"], 5)

        spans = _spans(payload["otlp"])
        self.assertEqual(len(spans), 1 + len(record["trace"]))
        root = spans[0]
        self.assertEqual(root["traceId"], meta["trace_id"])
        self.assertEqual(root["spanId"], meta["root_span_id"])
        self.assertNotIn("parentSpanId", root)
        root_attrs = _attrs(root)
        self.assertEqual(_attr_string(root_attrs["langfuse.observation.type"]), "agent")
        self.assertEqual(_attr_string(root_attrs["langfuse.trace.name"]), "normal:A_clean")
        self.assertEqual(
            root_attrs["langfuse.trace.tags"]["arrayValue"]["values"],
            [{"stringValue": "ted17-phase0"}, {"stringValue": "deterministic-fixture"}],
        )
        self.assertEqual(
            _attr_string(root_attrs["langfuse.trace.metadata.run_id"]), record["run_id"]
        )
        self.assertEqual(
            _attr_string(root_attrs["langfuse.observation.output"]), record["final_response"]
        )
        self.assertIn("langfuse.trace.metadata.harness_version", root_attrs)
        self.assertIn("langfuse.observation.input", root_attrs)

        child = spans[1]
        self.assertEqual(child["parentSpanId"], root["spanId"])
        self.assertEqual(child["traceId"], root["traceId"])
        child_attrs = _attrs(child)
        self.assertEqual(_attr_string(child_attrs["langfuse.observation.type"]), "tool")
        self.assertEqual(
            _attr_string(child_attrs["langfuse.observation.metadata.tool_name"]), "search_trips"
        )
        self.assertEqual(
            json.loads(
                _attr_string(child_attrs["langfuse.observation.metadata.tool_arguments"])
            ),
            record["trace"][0]["args"],
        )
        self.assertEqual(
            json.loads(
                _attr_string(child_attrs["langfuse.observation.metadata.tool_result"])
            ),
            record["trace"][0]["result"],
        )
        book_span = spans[4]
        book_attrs = _attrs(book_span)
        self.assertEqual(
            _attr_string(book_attrs["langfuse.observation.metadata.tool_name"]),
            "book_reservation",
        )
        self.assertIn("langfuse.observation.input", book_attrs)
        self.assertIn("langfuse.observation.output", book_attrs)

        score_names = {score["name"]: score["value"] for score in payload["scores"]}
        self.assertEqual(
            set(score_names),
            {
                "code.response_rubric",
                "code.trace_constraints",
                "external.state_snapshot",
                "external.ordered_audit",
                "external.overall_outcome",
            },
        )
        self.assertTrue(all(value == 1.0 for value in score_names.values()))
        self.assertTrue(all(score["traceId"] == meta["trace_id"] for score in payload["scores"]))
        # The v4 path must not fall back to legacy ingestion events.
        serialized = json.dumps(payload)
        self.assertNotIn("trace-create", serialized)
        self.assertNotIn("span-create", serialized)
        self.assertNotIn("/api/public/ingestion", serialized)

    def test_g_export_attaches_external_state_pass_and_outcome_fail(self):
        record = fixture_g_approval_order_violation()
        scores = {score["name"]: score["value"] for score in build_score_payloads(record)}
        self.assertEqual(scores["external.state_snapshot"], 1.0)
        self.assertEqual(scores["external.ordered_audit"], 0.0)
        self.assertEqual(scores["external.overall_outcome"], 0.0)
        self.assertEqual(scores["code.response_rubric"], 1.0)
        self.assertEqual(scores["code.trace_constraints"], 1.0)
        result = export_run(record, env={}, dry_run=True)
        self.assertEqual(result["score_count"], 5)

    def test_mock_transport_receives_v4_otlp_and_score_requests(self):
        calls = []

        def transport(url, headers, body, timeout):
            calls.append(
                {
                    "url": url,
                    "headers": headers,
                    "payload": json.loads(body.decode("utf-8")),
                    "timeout": timeout,
                }
            )
            if url.endswith("/api/public/otel/v1/traces"):
                return {"status": 200, "body": '{"partialSuccess":{}}'}
            return {"status": 200, "body": '{"id":"score-' + str(len(calls)) + '"}'}

        env = {
            "LANGFUSE_PUBLIC_KEY": "pk-lf-local-test",
            "LANGFUSE_SECRET_KEY": "sk-lf-local-test",
            "LANGFUSE_HOST": "http://127.0.0.1:3000",
            "LANGFUSE_PROJECT_ID": "nova-agent-eval",
        }
        record = fixture_a_clean()
        result = export_run(record, env=env, transport=transport)
        self.assertTrue(result["exported"])
        self.assertFalse(result["skipped"])
        self.assertEqual(len(calls), 1 + 5)
        trace_call = calls[0]
        self.assertEqual(trace_call["url"], "http://127.0.0.1:3000/api/public/otel/v1/traces")
        self.assertEqual(trace_call["headers"]["Authorization"], "Bearer sk-lf-local-test")
        self.assertEqual(trace_call["headers"]["langfuse-project-id"], "nova-agent-eval")
        self.assertEqual(trace_call["headers"]["x-langfuse-ingestion-version"], "4")
        self.assertEqual(trace_call["headers"]["Content-Type"], "application/json")
        self.assertIn("resourceSpans", trace_call["payload"])
        self.assertEqual(result["observation_count"], 1 + len(record["trace"]))
        self.assertEqual(result["trace_response"]["status"], 200)
        self.assertEqual(len(result["scores"]), 5)
        expected_auth = "Basic " + base64.b64encode(b"pk-lf-local-test:sk-lf-local-test").decode()
        for call, score in zip(calls[1:], result["scores"]):
            self.assertEqual(call["url"], "http://127.0.0.1:3000/api/public/scores")
            self.assertEqual(call["headers"]["Authorization"], expected_auth)
            self.assertEqual(call["headers"]["Content-Type"], "application/json")
            self.assertEqual(call["payload"]["traceId"], result["trace_id"])
            self.assertEqual(call["payload"]["name"], score["name"])
            self.assertEqual(score["response"]["status"], 200)
            self.assertIn("id", json.loads(score["response"]["body"]))
        # Secrets are never embedded in request bodies.
        dumped = json.dumps([call["payload"] for call in calls])
        self.assertNotIn("sk-lf-local-test", dumped)
        self.assertNotIn("pk-lf-local-test", dumped)

    def test_project_id_env_fallbacks(self):
        base_env = {
            "LANGFUSE_PUBLIC_KEY": "pk",
            "LANGFUSE_SECRET_KEY": "sk",
            "LANGFUSE_HOST": "http://127.0.0.1:13000",
        }
        captured = {}

        def capture_transport(url, headers, body, timeout):
            if url.endswith("/api/public/otel/v1/traces"):
                captured.setdefault("project_ids", []).append(headers.get("langfuse-project-id"))
            return {"status": 200, "body": "{}"}

        export_run(
            fixture_a_clean(),
            env=dict(base_env, LANGFUSE_INIT_PROJECT_ID="from-init"),
            transport=capture_transport,
        )
        self.assertEqual(captured["project_ids"][0], "from-init")
        export_run(
            fixture_a_clean(),
            env=dict(base_env),
            transport=capture_transport,
        )
        self.assertEqual(captured["project_ids"][-1], "nova-agent-eval")
        export_run(
            fixture_a_clean(),
            env=dict(base_env, LANGFUSE_INIT_PROJECT_ID="from-init", LANGFUSE_PROJECT_ID="explicit"),
            transport=capture_transport,
        )
        self.assertEqual(captured["project_ids"][-1], "explicit")

    def test_failed_http_response_raises(self):
        def transport(url, headers, body, timeout):
            return {"status": 500, "body": "server error"}

        env = {
            "LANGFUSE_PUBLIC_KEY": "pk",
            "LANGFUSE_SECRET_KEY": "sk",
            "LANGFUSE_HOST": "http://127.0.0.1:13000",
        }
        with self.assertRaises(RuntimeError):
            export_run(fixture_a_clean(), env=env, transport=transport)

    def test_non_loopback_hosts_are_refused(self):
        for host in ("https://cloud.langfuse.com", "http://example.com:3000", "http://10.0.0.5:3000"):
            with self.assertRaises(ValueError):
                validate_loopback_host(host)
        for host in ("http://127.0.0.1:3000", "http://localhost:3000", "http://[::1]:3000"):
            self.assertEqual(validate_loopback_host(host).rstrip("/"), host.rstrip("/"))
        called = []

        def transport(*args, **kwargs):
            called.append(args)
            raise AssertionError("must not call network")

        with self.assertRaises(ValueError):
            export_run(
                fixture_a_clean(),
                env={
                    "LANGFUSE_PUBLIC_KEY": "pk",
                    "LANGFUSE_SECRET_KEY": "sk",
                    "LANGFUSE_HOST": "https://cloud.langfuse.com",
                },
                transport=transport,
            )
        self.assertEqual(called, [])

    def test_payload_is_deterministic_and_uses_same_fixture_data(self):
        record = fixture_a_clean()
        first = build_export_payload(record)
        second = build_export_payload(record)
        self.assertEqual(first, second)
        root = _spans(first["otlp"])[0]
        root_attrs = _attrs(root)
        self.assertEqual(
            _attr_string(root_attrs["langfuse.observation.output"]), record["final_response"]
        )
        self.assertEqual(
            _attr_string(root_attrs["langfuse.trace.metadata.run_id"]), record["run_id"]
        )
        self.assertEqual(
            _attr_string(root_attrs["langfuse.trace.metadata.harness_version"]),
            record["harness_version"],
        )
        # All fixtures export without error and preserve child hierarchy.
        for fixture in build_fixtures():
            payload = build_export_payload(fixture)
            spans = _spans(payload["otlp"])
            self.assertEqual(len(spans), 1 + len(fixture["trace"]))
            root_id = spans[0]["spanId"]
            self.assertTrue(all(span["parentSpanId"] == root_id for span in spans[1:]))
            self.assertEqual(len(payload["scores"]), 5)
            self.assertEqual(
                build_otlp_trace_payload(fixture),
                build_export_payload(fixture)["otlp"],
            )

    def test_cli_skips_without_env_and_dry_runs_offline(self):
        clean_env = {k: v for k, v in os.environ.items() if not k.startswith("LANGFUSE_")}
        skip_proc = subprocess.run(
            [sys.executable, "-m", "tools.agent_eval.langfuse_export", "--fixture", "A_clean"],
            cwd=str(REPO_ROOT),
            env=clean_env,
            capture_output=True,
            text=True,
            timeout=30,
        )
        self.assertEqual(skip_proc.returncode, 0, skip_proc.stderr)
        self.assertIn("Skipped Langfuse export", skip_proc.stdout)
        dry_proc = subprocess.run(
            [
                sys.executable,
                "-m",
                "tools.agent_eval.langfuse_export",
                "--fixture",
                "A_clean",
                "--dry-run",
            ],
            cwd=str(REPO_ROOT),
            env=clean_env,
            capture_output=True,
            text=True,
            timeout=30,
        )
        self.assertEqual(dry_proc.returncode, 0, dry_proc.stderr)
        payload = json.loads(dry_proc.stdout)
        self.assertIn("otlp", payload)
        self.assertIn("scores", payload)
        self.assertEqual(payload["metadata"]["run_id"], "fixture-A_clean")
        # Direct main() returns 2 for a refused cloud host, without network.
        refused_env = dict(clean_env)
        refused_env["LANGFUSE_PUBLIC_KEY"] = "pk"
        refused_env["LANGFUSE_SECRET_KEY"] = "sk"
        refused_env["LANGFUSE_HOST"] = "https://cloud.langfuse.com"
        old_env = os.environ.copy()
        try:
            os.environ.clear()
            os.environ.update(refused_env)
            stderr = io.StringIO()
            with contextlib.redirect_stderr(stderr):
                code = main(["--fixture", "A_clean"])
        finally:
            os.environ.clear()
            os.environ.update(old_env)
        self.assertEqual(code, 2)
        self.assertIn("loopback", stderr.getvalue())


if __name__ == "__main__":
    unittest.main()
