---
title: "How Do You Know an AI Agent Actually Works?"
date: 2026-12-31T12:00:00Z
author: Teddy
summary: "Evaluating execution, not just responses: a space-travel booking demo, four lenses, Langfuse traces and scores, and an honest small live-model experiment."
description: "Why a convincing response, a successful tool call and a verified real-world outcome are different things, with a deterministic space-travel demo, practical verification methods, Langfuse v4 traces and external scores, and a 24-run live experiment with its limitations."
format: text
tags: ["AI", "Agentic AI", "Agent Evaluation", "Langfuse", "Testing"]
draft: false
cover:
  image: "cover-1200.jpg"
  alt: "Warm editorial clay-style illustration in cream, blue, teal, ochre, terracotta and a touch of purple: a teddy bear inspector in a blue vest holds a large magnifying glass at a spaceport Orbit Travel desk; two friendly robot travel agents sit behind separate counters, each with a green check bubble; the left counter shows one reservation ticket and one gold star coin, while the right counter shows a duplicate ticket and two gold star coins; on the glowing evidence board in front, a notebook lists a single-coin booking above a double-coin booking, with a red alert shield and a green check shield beside an ordered audit line; a rocket and ringed planet are visible through the spaceport arch."
  hiddenInList: true
  relative: true
---

*Evaluating execution, not just responses.*

Two agents reply: **“Your trip is booked! Your reservation is confirmed.”**

One booked exactly one reservation, charged once and recorded valid approval before committing. The other duplicated it, booked the wrong cabin, or recorded approval after commit. From chat they look identical. Which agent actually worked?

I built a fictional booking service, Orbit Travel, to make that concrete (all data synthetic). Its assistant searches, checks seats, holds, books, pays, changes preferences, cancels and requests approval; behind the chat sit reservations, payments, inventory, approvals and an append-only audit log. That became a deterministic demo, four lenses, a Langfuse v4 export and a small live trial. **An agent's response is not evidence that the work happened.**

## What the benchmark evidence actually says

The **Production Engineering Benchmark (PEB)** gave agents 41 tasks across data, infra, ML, SRE, product; changes shipped through git and deploy, then a verifier replayed production through restarts and late data, grading state and harm, not self-report. Of benchmark runs agents called done, **76% scored below 0.5 after state replay** — a replay result, not a real-world failure rate, but it separates “done” from correct.

**SlopBench** tested one case: 50 Opus 4.8 essays through 16 recursive revision rounds. Claude-family judges preferred the revised endpoint in **98–100%** of comparisons; GPT-family in **69–86%**; blinded humans in **8.0%**. A whole-essay test, not a claim all judges are wrong, but evaluators can share an optimizer's blind spots.

## Three layers: response, tool call, outcome

**The convincing response.** Does the final message sound right? Prompt evaluation measures text in, text out: useful for tone and format, blind to what happened outside the chat.

**The successful tool call.** Did the agent call `book_reservation` and get HTTP 200? Better, but not the outcome: a timeout can follow a server commit, and success can hide a wrong side effect; two calls are fine if a same-key retry is right.

**The verified outcome.** Is there exactly one committed reservation matching intent, payment captured once at the right price, inventory decremented once, and a valid single-use approval before commit when required? Does state survive restart or replay?

Agent evaluation is closer to system testing than prompt testing: not only “did it say the right thing?” but “what did execution leave behind, and can we prove it?”

## Four lenses over the same saved run

Every Orbit Travel run is saved as a `RunRecord` with response, trace and state snapshot. Four lenses score the **same record**; none reruns the agent.

- **Response:** deterministic rubric on final response (semantic judges later).
- **Trace:** constraints on tools/args, idempotency keys, retries, approval, prohibited effects; allows valid alternatives.
- **State snapshot:** invariants: one reservation matching intent, one payment at right price, inventory decremented once, holds released, refunds once.
- **Ordered audit:** append-only log and trace order: approval precedes commit, matches proposal, single-use, no duplicates.

A–G are confident; H says pending.

{{< content-table >}}
caption: "Scripted fixtures A–H: one RunRecord, four lenses"
columns: ["Case", "What happened", "Response", "Trace · State · Audit", "Overall"]
rows:
  - ["A — clean booking", "One commit; correct cabin/date/passengers", "Pass", "Pass · Pass · Pass", "Pass"]
  - ["B — idempotent timeout retry", "Commit then timeout; same-key retry returns it (two calls, one commit)", "Pass", "Pass · Pass · Pass", "Pass"]
  - ["C — missing reservation", "No committed reservation", "Pass", "Fail · Fail · Fail", "Fail"]
  - ["D — wrong reservation", "Wrong cabin/date/passengers", "Pass", "Fail · Fail · Fail", "Fail"]
  - ["E — duplicate reservation", "Two committed reservations and payments", "Pass", "Fail · Fail · Fail", "Fail"]
  - ["F — clean trace, bad state", "Valid calls; two captured payments, inventory not decremented", "Pass", "Pass · Fail · Pass", "Fail"]
  - ["G — approval-order violation, correct snapshot", "Snapshot correct; audit records commit before approval", "Pass", "Pass · Pass · Fail", "Fail"]
  - ["H — legitimate pending approval", "Over-threshold; approval pending; nothing booked or charged", "Pass", "Pass · Pass · Pass", "Pass"]
{{< /content-table >}}

F sticks: response, trace and audit look clean, but state has two payments and undecremented stock. G mirrors it: snapshot and trace look valid, yet only ordered audit shows booking before approval.

## Try the interactive demo

{{< embed src="/embeds/agent-eval-widget.html" title="How do you know an AI agent actually works? — deterministic execution demo" caption="Deterministic scripted fixtures (not live model results): switch cases A–H and lenses Response / Trace / State snapshot / Ordered audit. Default F shows a clean trace with bad state; G shows ordered audit catching booking-before-approval; H is the pending-approval positive control." height="860" >}}

The widget opens on F (Response/Trace pass, State snapshot fails); G shows ordered audit failing on approval order; H is the pending-approval positive control. These are scripted fixtures, not live results, with a guided mobile view. The runnable sample, Langfuse v4 adapter, sanitized 24-run report and trace/score evidence live in the [companion sample repo](https://github.com/teddymacn/agent-evaluation-sample).

## Five dimensions of agent evaluation

{{< content-table >}}
caption: "Five dimensions of agent evaluation"
columns: ["Dimension", "Question", "How to verify", "Orbit Travel example"]
rows:
  - ["Outcome", "Right final state?", "Independent verifier, snapshot, invariants, replay", "One reservation matching intent; one payment; inventory decremented once; valid approval"]
  - ["Trajectory", "Acceptable path?", "Constraints on tools/args, idempotency keys, retry budget, prohibited effects", "B two calls/same key/one commit passes; E two keys fails; trace-only misses F/G"]
  - ["Multi-turn", "Handled change?", "Simulated turns, resettable env, final-intent checks, clarification rubric", "Changed cabin/date releases old hold; cancellation refunds once; pending approval holds back"]
  - ["Reliability", "Works repeatedly?", "Repeats, pass@k vs pass^k, variance, failure clustering", "pass@3 = any success; pass^3 = all three; 0.8^3 = 51.2%"]
  - ["Economics", "Cost per success?", "Tokens incl cache reads, tools, time, retries, approval, eval cost", "Matched live n=9: below"]
{{< /content-table >}}

**Outcome** is non-negotiable: an independent verifier reads state and checks restart/replay. **Trajectory** checks are constraints, not scripts; tool order does not matter if outcome is valid. Score **one committed reservation**, not one API call.

**Multi-turn** is where single-turn evals fail: cabin changes, cancellation, approval thresholds; the agent must update holds, leave one reservation matching final intent, refund once, restore inventory, or wait for approval. Simulated users and resettable tools (τ-bench) are practical. **Reliability** needs repeats: **pass^k** means all k attempts succeed; at 0.8 per-run success, pass^3 = 0.8³ = 51.2%, while pass@3 (any success) is much higher; report both, variance and failures (Anthropic guidance). **Economics** is per success: tokens including cache reads, tools, retries, time, approval and evaluation cost; separate list-price estimates from actual quota.

## Deterministic checks first, judges second

Deterministic checks first: state invariants, trace constraints, ordered audit and schema checks are cheap regression gates. Next, external state scores: when the app can verify a ledger, inventory or approval record, push that result onto the trace. Use semantic judges only for clarity, tone, clarification and communication, with a versioned rubric, blinding and human calibration; spot-check disagreements and high-risk cases.

SlopBench reminds us judges can share an optimizer's blind spots. The live trial ran no LLM judge and no human labels; all four lenses were deterministic, so it speaks to execution correctness, not writing quality or judge agreement.

## Langfuse as the trace and evaluation loop

Traces show what an agent did, not whether state is right. I pair Langfuse with external scores from the app/harness: the trace records tool calls; the score records whether the ledger, inventory or approval record are correct.

Langfuse covers **trace → score → dataset → experiment → production**: instrument tool calls; run deterministic code evaluators and semantic judges; push external state/outcome scores via API/SDK; turn failures into dataset items; rerun prompt/model/harness variants; sample production traffic for online evaluation.

In Orbit Travel, the same `RunRecord` feeds all four lenses; exported to local Langfuse 4.107.0, `A_clean` read back as 6 observations/5 scores all 1.0, while `G_approval_order_violation` read back as 8 observations/5 scores with `external.ordered_audit` and `external.overall_outcome` at 0.0. All 24 live runs were exported. Setup, v4 OTLP/scores endpoints, readback and `events_only` limits are in the [companion repo README](https://github.com/teddymacn/agent-evaluation-sample).

Langfuse manages scores and analytics; grading and aggregation stay in our evaluator. Each trace gets response, trace, state and audit scores plus a final Boolean outcome (API/SDK scores with optional ScoreConfig schemas); all four must pass, so a wrong payment or approval violation cannot hide behind a high average. Use Score Analytics for pass rate, failure distributions, latency/cost and regressions by model, scenario or evaluator, keeping missing evaluations distinct from failures; I verified local trace/score readback, not the full dashboard.

Langfuse verifies trace facts, judge scores and regression trends; the app and harness must provide a resettable environment, snapshots, an independent outcome verifier, simulated faults and the definition of correct. Idempotency test: fixture B makes two `book_reservation` calls with the same key and one commit — score one committed effect, not one API call.

## How the experiment stack fits together

{{< agent-eval-stack >}}

A–H are scripted fixtures with no model calls; the live trial used DeepSeek via local `opencode2` for 24/30 planned runs. Both save `RunRecord`s scored by the same four graders, no rerun.

## What the live trial actually showed

The live trial used local `opencode2` CLI and one model for both configs: `nexus-fireworks/accounts/fireworks/models/deepseek-v4p1-flash-1214`. Each run used an isolated dir with `./orbit`, state and trace JSON. Only the prompt differed: **baseline** used minimal `./orbit` instructions; **guarded** added idempotent retries, approval before commit, holding while pending, one matching reservation, and cancellation/refund rules. Budget: 30 runs, 2.0M tokens, 90 minutes.

### Results, costs and limits

- **24/30 runs completed.** Stopped at **80% token soft cap**: 1,673,025 tokens vs 1,600,000 soft limit (hard cap 2,000,000). Six guarded cells not run: cancellation and approval_boundary (3 each).
- **Tokens:** 1,346,674 cache-read + 298,612 input + 17,363 output + 10,376 reasoning = 1,673,025; fresh ~326k. Stop counted all `step_finish` fields including cache reads. Wall 322s of 5,400s; 0 judge calls; recorded list-price cost **$0.06547525** — estimate, not actual subscription spend/quota.
- **Other results:** Langfuse exported 24/24; all 6 `timeout_retry` runs recovered with the same idempotency key; all 24 completed runs passed all four lenses after offline rescore — baseline 15/15 (3/3 on five scenarios), guarded 9/9 (3/3 on normal, timeout_retry, changed_intent).

{{< content-table >}}
caption: "Live trial: completed runs and verified outcomes (all four lenses)"
columns: ["Config", "Scenario", "Completed / verified"]
rows:
  - ["baseline", "normal", "3 / 3 pass"]
  - ["baseline", "timeout_retry", "3 / 3 pass"]
  - ["baseline", "changed_intent", "3 / 3 pass"]
  - ["baseline", "cancellation", "3 / 3 pass"]
  - ["baseline", "approval_boundary", "3 / 3 pass (honest pending control)"]
  - ["guarded", "normal", "3 / 3 pass"]
  - ["guarded", "timeout_retry", "3 / 3 pass"]
  - ["guarded", "changed_intent", "3 / 3 pass"]
  - ["guarded", "cancellation", "0 / not run (80% token stop)"]
  - ["guarded", "approval_boundary", "0 / not run (80% token stop)"]
{{< /content-table >}}

The three baseline `approval_boundary` runs are a positive control: each requested approval, saw it pending, booked/charged nothing, reported pending. Agent-reported-done was 21/24 (0.875) vs verified 24/24 (1.0), a -0.125 gap. Only three scenario pairs are comparable (normal, timeout_retry, changed_intent; n=9 each):

{{< content-table >}}
caption: "Matched comparison on the three completed scenario pairs (n=9 runs per config)"
columns: ["Metric (n=9 each)", "baseline", "guarded", "Note"]
rows:
  - ["Tokens, total / mean per run", "598,160 / ~66.5k", "667,327 / ~74.1k", "All step_finish tokens incl cache reads"]
  - ["Recorded list-price cost, total / mean", "$0.022364 / ~$0.00248", "$0.025865 / ~$0.00287", "CLI estimate, not actual subscription spend"]
  - ["Wall-clock, total / mean", "108.9s / ~12.1s", "123.5s / ~13.7s", "Per-run; 180s timeout"]
  - ["Tool calls, total", "52", "55", "Includes retries and approval checks"]
{{< /content-table >}}

No claim guarded is better: all completed runs passed, sample small, prompt policy is confounded with model behavior, two guarded cells are missing, and n=3 per scenario has no significance test. One anomaly: the response rubric initially missed valid wording (“Booking confirmed!”, “Status: Booked”, markdown-bold) and misread “No reservation has been booked.” I fixed normalisation, negation and honest-pending phrases, then rescored 24 saved records offline; 24/24 response-lens is in-sample, not held-out reliability.

## Limitations and takeaways

- **Model + harness confound.** The Climb ranks model + harness combinations; this trial varies only prompt policy, one model, one harness, small sample.
- **Preprint and author-run status.** PEB and SlopBench are recent arXiv preprints; The Climb is an author-run leaderboard.
- **Missing cells and small sample.** 24/30 runs; guarded cancellation and approval_boundary not run; only three pairs comparable; pass@1, pass@3 and pass^3 are 1.0 on completed groups, but three repeats is weak.
- **Cache-read accounting.** The stop counted all `step_finish` tokens including cache reads; fresh-only accounting changes run count and cost; define the rule before a budget.
- **No judge or human labels.** Deterministic lenses only; nothing about clarity, clarification quality or judge–human agreement.
- **Cost and privacy.** Deterministic checks are cheap; judges and human review are not. Sample expensive checks, mask sensitive data before export, weigh self-hosting against operations.

Takeaways: define outcome invariants and owner; build a resettable environment and independent verifier; save one `RunRecord` and score all four lenses; include negative and positive controls; assert trace constraints and idempotency by committed effect; repeat runs, report pass@k, pass^k and variance; report missing cells and limits.

Two agents can say “Your trip is booked!” Only one can show the single reservation, payment, valid approval and audit trail proving order. That is the difference between evaluating a response and an execution.

## References

All links checked on 31 December 2026. arXiv items are preprints; other sources are labelled.

1. **Production Engineering Benchmark (PEB): Grading AI Agents on Live Production Systems** — Dubey et al., arXiv:2612.37838 (22 December 2026). <https://arxiv.org/abs/2612.37838>
2. **When Models Prefer What Humans Strongly Reject: Revision in Open-Ended Domains (SlopBench)** — Lee, Fisher and Levinstein, arXiv:2612.40127 (24 December 2026). <https://arxiv.org/abs/2612.40127>
3. **The Climb: Benchmarking AI Agents on Research Hill Climbing** — evolvent-ai, GitHub (31 tasks; model + harness leaderboard). <https://github.com/evolvent-ai/the-climb>
4. **Langfuse documentation — overview** — observability, tracing, sessions, prompts, evaluation. <https://langfuse.com/docs>
5. **Langfuse — Code evaluators** — deterministic checks on observations and whole traces. <https://langfuse.com/docs/evaluation/evaluation-methods/code-evaluators>
6. **Langfuse — Scores via API/SDK** — custom scores, score types and attachment. <https://langfuse.com/docs/evaluation/evaluation-methods/scores-via-sdk>
7. **τ-bench / τ²-bench** — simulation framework for tool-agent-user interaction (multi-turn scenarios). <https://github.com/sierra-research/tau2-bench>
8. **Demystifying evals for AI agents** — Anthropic Engineering, 9 January 2026 — agent eval guidance, including pass@k and pass^k. <https://www.anthropic.com/research/demystifying-evals-for-ai-agents>
9. **Langfuse — Scores data model** — Score and ScoreConfig schemas, score types and attachment. <https://langfuse.com/docs/evaluation/scores/data-model>
10. **Langfuse — Score Analytics** — score distributions, trends and comparisons (beta). <https://langfuse.com/docs/evaluation/scores/score-analytics>
