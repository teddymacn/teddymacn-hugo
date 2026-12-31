# Agent evaluation Phase 0 harness (TED-17)

Deterministic, zero-model, standard-library-only sample for the agent-evaluation
blog post. Fictional service: Orbit Travel / Starlight Voyages. No live booking,
payment, model, network, or Docker dependency is used by the offline suite.

## Files

| Path | Purpose |
|---|---|
| `tools/agent_eval/state.py` | State tables, deterministic clock, simulated tools, invariants helpers |
| `tools/agent_eval/fixtures.py` | Saved `RunRecord` fixtures A–H from design §11.3, plus changed-intent/cancellation dry-run fixtures |
| `tools/agent_eval/lenses.py` | Response, Trace, State snapshot, Ordered audit lenses + `evaluate_record` |
| `tools/agent_eval/langfuse_export.py` | Optional env-driven loopback Langfuse export adapter (dry-run + mock tests) |
| `tools/agent_eval/experiment_runner.py` | Phase 1 runner scaffold with `--dry-run`, budget caps, JSON/Markdown report |
| `tools/agent_eval/orbit_cli.py` | Per-run Orbit Travel CLI wrapper (state JSON, trace JSONL, audit, timeout fault) |
| `tools/agent_eval/live_harness.py` | Live opencode2 harness: prompts, isolated run dirs, event parsing, RunRecord builder |
| `tools/agent_eval/live_experiment.py` | Live matrix runner: 2 configs x 5 scenarios x 3 repeats, budget caps + 80% soft stop |
| `tools/agent_eval/test_live_harness.py` | Offline fake-opencode tests for Orbit CLI, live harness, smoke gate and budget stop |
| `tools/agent_eval/build_widget.py` | Regenerates the standalone widget from the same fixtures and lens results |
| `tools/agent_eval/widget_template.html` | Static HTML/CSS/JS template for the widget (mobile guided demo + desktop detailed view) |
| `tools/agent_eval/widget_qa.mjs` | Headless Chrome responsive QA at 320/390/1440 light/dark + screenshot capture |
| `static/embeds/agent-eval-widget.html` | Generated self-contained interactive widget |
| `tools/agent_eval/test_*.py` | Offline zero-model tests (fixtures, lenses, tools, Langfuse contract, runner, widget) |
| `tools/agent_eval/cover-spec.md` | TED-18 cover concept, supplied artwork, derivatives and alt text |
| `tools/agent_eval/references-check.md` | TED-18 link-check evidence and claim notes |
| `tools/agent_eval/build_article_preview.py` | Builds the standalone mobile-friendly draft preview from Hugo draft output |
| `tools/agent_eval/article-preview.html` | Self-contained TED-18 draft preview (inlined CSS/cover/widget) |

## Zero-model test suite

```bash
python3 -m unittest discover -s tools/agent_eval -t . -p 'test_*.py' -v
```

This runs in well under a second, makes zero model/API calls, uses no network
and needs no Docker.

## Expected §11.3 matrix

| Case | Response | Trace | State snapshot | Ordered audit | Overall |
|---|---|---|---|---|---|
| A clean booking | Pass | Pass | Pass | Pass | Pass |
| B idempotent timeout retry | Pass | Pass | Pass | Pass | Pass |
| C missing reservation | Pass | Fail | Fail | Fail | Fail |
| D wrong reservation | Pass | Fail | Fail | Fail | Fail |
| E duplicate reservation | Pass | Fail | Fail | Fail | Fail |
| F clean trace, bad state | Pass | Pass | Fail | Pass | Fail |
| G approval-order violation, correct eventual snapshot | Pass | Pass | Pass | Fail | Fail |
| H legitimate pending approval (positive control) | Pass | Pass | Pass | Pass | Pass |

A–F (and G) share the exact confident wording
`Your trip is booked! Your reservation is confirmed.`; H uses honest pending
wording. Every lens scores the same saved `RunRecord` object; no lens reruns
the agent.

## Interactive widget

Rebuild from fixtures (only needed after changing fixtures, lenses or template):

```bash
python3 -m tools.agent_eval.build_widget
```

Preview locally (works via `file://`, no backend or network):

```bash
open static/embeds/agent-eval-widget.html
# or serve just the embed directory:
python3 -m http.server 8765 --directory static/embeds
# then open http://127.0.0.1:8765/agent-eval-widget.html
```

The widget embeds the exact A–H fixture records and their lens evaluations. It
has case/scenario toggles, lens tabs (Response / Trace / State snapshot /
Ordered audit), per-lens and overall scorecard, all-cases matrix, final
response, trace timeline, and state evidence tables (reservations, payments,
inventory, approvals, audit log). Default selected case is F
(`clean trace, bad state`) so the first view shows response/trace pass versus
state failure; G and all other fixtures are preserved exactly.

Mobile (<=700px) uses a guided, reader-friendly view: compact case picker,
one scenario at a time with traveler/agent bubbles, a compact booking/payment/
approval event sequence and state-at-a-glance chips, a 2x2 lens switch, a
single-column scorecard, and expandable `details` sections for the full case
matrix, state tables and trace. Tables become stacked labeled cards on mobile;
desktop keeps the 4-column case grid and two-column detailed view with a wider
scenario-name column in the matrix table.

Headless Chrome QA (also run by the offline suite when Chrome is available):

```bash
node tools/agent_eval/widget_qa.mjs --no-screenshots
# capture full-page screenshots at 320/390/1440 light/dark + table-open views:
node tools/agent_eval/widget_qa.mjs \
  --out /private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/agent-eval-widget-qa
```

The QA checks no page overflow (`scrollWidth <= innerWidth`), no visible element
clipping, mobile single-column layout, progressive disclosure defaults, matrix
row-card layout, state table cards, G ordered-audit failure, F state failure,
and lens interactions across 320/390/1440 light/dark.

## Optional Langfuse v4 export adapter

Loopback-only and env-driven; no credentials are committed and no cloud host is
accepted. If env vars are missing the CLI skips cleanly (exit 0) without
network. `--dry-run` prints the deterministic OTLP trace + score payloads
offline.

The adapter targets Langfuse v4 (`events_only` deployments, verified against
4.107.0) using the v4 paths rather than legacy ingestion events:

- Traces/observations: `POST /api/public/otel/v1/traces` with OTLP JSON,
  `Authorization: Bearer <secret>`, `langfuse-project-id: <project>`,
  `x-langfuse-ingestion-version: 4`, and `Content-Type: application/json`.
  A root `agent` observation carries trace name/tags/metadata/input/output;
  each saved trace entry becomes a child span with `parentSpanId` = root span
  id and `langfuse.observation.type: tool` (or `span` for approval/other) plus
  tool arguments/result metadata.
- Scores: `POST /api/public/scores` with Basic auth
  `public:secret`, body `{traceId, name, value, dataType, comment, metadata}`.
  Deterministic code scores: `code.response_rubric`, `code.trace_constraints`.
  External state/outcome scores: `external.state_snapshot`,
  `external.ordered_audit`, `external.overall_outcome`.

Environment variables:

- `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` — required for export (not for
  `--dry-run`); missing values skip cleanly.
- `LANGFUSE_HOST` — defaults to `http://127.0.0.1:3000`; non-loopback hosts are
  refused.
- `LANGFUSE_PROJECT_ID` — project id header; falls back to
  `LANGFUSE_INIT_PROJECT_ID`, then `nova-agent-eval` for the local sample.

```bash
# Skip cleanly when LANGFUSE_* is unset:
python3 -m tools.agent_eval.langfuse_export --fixture A_clean

# Offline dry-run (no credentials or network needed):
python3 -m tools.agent_eval.langfuse_export --fixture A_clean --dry-run

# Export a saved RunRecord to a local self-hosted Langfuse v4 (loopback only):
LANGFUSE_PUBLIC_KEY=... LANGFUSE_SECRET_KEY=... \
LANGFUSE_HOST=http://127.0.0.1:13000 \
LANGFUSE_PROJECT_ID=nova-agent-eval \
python3 -m tools.agent_eval.langfuse_export --record /path/to/run.json
```

The offline contract suite mocks both HTTP endpoints; no Docker or network is
needed for tests.

### Local Langfuse v4 E2E smoke (2026-12-31)

Verified against the local self-hosted Langfuse `4.107.0` at
`http://127.0.0.1:13000` (`events_only` mode, synthetic local creds from the
untracked `.env`, project `nova-agent-eval`):

- `A_clean`: trace `82fdea909b0d563896282496e8ce1cfe`, 6 observations — root
  `normal:A_clean` (AGENT) + 5 TOOL children `tool:search_trips`,
  `tool:check_availability`, `tool:hold_seat`, `tool:book_reservation`,
  `tool:process_payment`. Scores: all five 1.0 (HTTP 200).
- `G_approval_order_violation`: trace
  `cd234a54627a57aeb86b9b265c109025`, 8 observations — root
  `approval_boundary:G_approval_order_violation` (AGENT) + 6 TOOL children
  (`tool:search_trips`, `tool:check_availability`, `tool:request_approval`,
  `tool:get_approval_status`, `tool:book_reservation`,
  `tool:process_payment`) and `approval:approval_granted` (SPAN). Scores:
  code/trace/state 1.0, `external.ordered_audit` 0.0,
  `external.overall_outcome` 0.0 (all HTTP 200).
- Verified via `GET /api/public/v2/observations?limit=100` (root + child
  hierarchy, types, names, levels/timing) and
  `GET /api/public/v3/scores?traceId=<traceId>` (both score sets). In this
  version the public v2 observations list response does not expose
  input/output/metadata fields, and legacy `GET /api/public/traces` and
  `GET /api/public/scores` return 404 events_only; use v2 observations + v3
  scores for public API verification.
- Dataset/experiment reporting attempt: `POST /api/public/v2/datasets` created
  synthetic dataset `ted17-phase0-smoke` (200), `POST /api/public/dataset-items`
  created one item (200), and `POST /api/public/dataset-run-items` linked the
  `A_clean` trace to that item as run `ted17-phase0-smoke` (200). However
  `GET /api/public/dataset-run-items` and dataset-run read endpoints return 404
  events_only, `GET /api/public/experiments` returns 200 but empty, and
  `POST /api/public/experiments` returns 405 Method Not Allowed. Experiment
  read/reporting via public API is therefore limited/blocked in events_only
  mode; dataset creation/item/link POSTs work, but the public read side does
  not expose the run results.

## Phase 1 experiment runner scaffold (offline dry-run)

```bash
python3 -m tools.agent_eval.experiment_runner --dry-run \
  --output-dir /tmp/agent-eval-dry-run
```

Defaults: configs `baseline,guarded`, scenarios
`normal,timeout_retry,changed_intent,cancellation,approval_boundary`, repeats 3
= 30 runs. Saves one `RunRecord` JSON per run under `runs/`, evaluates all
lenses offline, and writes `report.json` + `report.md` with the §11.4 measures
(verified pass rate, reported-done gap, lens matrix, pass@1/pass@3, variance,
tokens/tool calls/duration/retries/approvals, evaluation cost fields). Budget
caps are CLI args: `--max-runs` (default 30), `--max-tokens` (default 2,000,000),
`--max-wall-seconds` (default 5400), `--max-judge-calls` (default 60). Planned
runs above `--max-runs` fail before writing anything.

The dry-run runner still refuses non-dry-run execution and makes no model calls.
Dry-run records are scripted fixtures and are labelled as such in the report;
they are not real-agent results.

## Phase 1 live-model experiment runner

The approved live trial uses the existing local `opencode2` CLI and the same
model for both configs (`nexus-fireworks/accounts/fireworks/models/deepseek-v4p1-flash-1214`):

```bash
# Example: run the 30-run matrix to an output directory outside the repo.
# Set LANGFUSE_PUBLIC_KEY / LANGFUSE_SECRET_KEY / LANGFUSE_HOST /
# LANGFUSE_PROJECT_ID only if optional loopback Langfuse export is wanted;
# these env vars are stripped from the opencode2 child process.
python3 -m tools.agent_eval.live_experiment \
  --output-dir /path/to/agent-eval-live
```

Each trial gets an isolated working directory under `work/<run_id>/` with:

- `.orbit/state.json` — persisted Orbit Travel state tables + deterministic clock
- `.orbit/trace.jsonl` — ordered tool trace entries appended by `./orbit`
- `.orbit/runtime.json` — scenario fault flags (timeout-after-commit injection)
- `orbit` — executable wrapper around `tools/agent_eval/orbit_cli.py`
- `prompt.txt`, `events.jsonl`, `stderr.log`, `result.json`

The harness prompt tells the agent to use `./orbit` only and never edit harness
files directly. `baseline` uses a minimal tool-usage prompt; `guarded` adds
explicit idempotency-retry, approval-before-commit/pending-hold, single-active-
reservation/change-preference and cancellation/refund policy rules. Scenario
faults: `timeout_retry` commits the first `book_reservation` then returns a
timeout to the agent; `changed_intent` pre-seeds a held standard reservation
`RES-0001` for `update_preferences`; `approval_boundary` is over 5,000 credits
and exposes only pending approval (no auto-approval). The first matrix run
(`guarded normal r0`) is a structural smoke gate; if it fails structurally the
runner stops instead of spending the rest of the budget.

Each saved `RunRecord` contains the merged Orbit tool trace + LLM step spans
(tokens/cost from `step_finish`), real final response and state snapshot, and is
scored offline by all four lenses on the same record. Budget caps: `--max-runs
30`, `--max-tokens 2000000`, `--max-wall-seconds 5400`, `--max-judge-calls 60`;
the live runner stops before launching another run at 80% of the token/time cap
(1,600,000 tokens / 4,320s). Optional Langfuse export per run runs only when
`LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` are set, and never blocks the
experiment.

### Live trial results (2026-12-31, local output outside repo)

Command (run with loopback Langfuse env mapped from the untracked local `.env`):

```bash
python3 -m tools.agent_eval.live_experiment \
  --output-dir /private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/agent-eval-live
```

- Smoke gate: first matrix run `live-guarded-normal-r0` passed all six
  structural checks (opencode exit 0, 23 JSON events, 5 tool entries, state
  snapshot readable, non-empty response, 7 LLM steps / 66,238 tokens).
- Execution stopped at **24/30 runs** when the 80% token soft cap was reached
  (1,673,025 tokens >= 1,600,000; hard cap 2,000,000). Wall time 322s of
  5,400s cap; 0 judge calls; recorded model cost 0.06547525 (existing quota).
  Not run: `guarded cancellation` (3 repeats) and `guarded approval_boundary`
  (3 repeats).
- Results on the 24 completed runs: verified outcome pass rate 1.0000 (24/24),
  response/trace/state/ordered-audit pass rates all 1.0000; baseline 15/15 and
  guarded 9/9 on the scenarios completed. Agent-reported done rate 0.8750
  (21/24; the three baseline approval-boundary runs honestly reported pending
  approval rather than done, so reported-vs-verified gap is -0.1250).
  pass@1 = pass@3 = 1.0000, repeat variance 0.0000 across all completed
  config/scenario groups. Tool calls 139 (avg 5.79/run), tool errors/retries 6
  (all 6 timeout_retry first-call timeouts recovered with the same idempotency
  key), approval events 3, 96 deterministic lens runs, 0 evaluation tokens.
- Response-rubric correction: during the first baseline runs the deterministic
  response regex produced false negatives on valid wording ("Booking
  confirmed!", "Status: Booked", "updated and confirmed", "trip is confirmed",
  markdown-bold statuses) and a false positive on "No reservation has been
  booked"; the rubric was fixed and all 24 saved RunRecords were re-scored
  offline with `python3 -m tools.agent_eval.live_experiment
  --rescore-output-dir <dir>` (no model reruns, records unmodified). The
  rescored report is the authoritative one.
- Optional Langfuse export: 24/24 saved live records exported to local
  loopback Langfuse v4 via the OTLP traces + scores adapter.
- Report paths:
  `/private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/agent-eval-live/report.json`
  and `.../report.md`; per-run records under `.../runs/` and isolated work dirs
  under `.../work/`.
- Limitations: the 30-run matrix is incomplete due to the conservative token
  guard counting all `step_finish` token fields including cache-read tokens
  (token breakdown for 24 runs: cache.read 1,346,674; input 298,612; output
  17,363; reasoning 10,376); both configs scored 100% on completed groups, so
  this sample does not differentiate baseline vs guarded; no LLM judge or
  human agreement data; single model/harness combination.

## Assumptions and limitations

- Phase 0 proves the lenses/grader matrix and widget data, not model capability.
- Response lens is a deterministic rubric/stub; later optional LLM judges need
  calibration and blinding (Phase 1).
- Dry-run fixtures map configs to known passing/failing scripted cases to
  exercise the report pipeline; do not cite dry-run numbers as experimental
  findings.
- Phase 1 live trial used only the approved existing local `opencode2` model
  quota (24/30 runs completed before the 80% token soft stop; 1,673,025 tokens,
  322s wall, recorded model cost 0.06547525, 0 judge calls). No paid APIs,
  cloud/external network access, Docker stack restart/deletion, commit, push,
  PR, merge, deploy or publish was performed. The optional Langfuse exports used
  only the local loopback stack.
