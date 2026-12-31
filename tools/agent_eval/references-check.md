# TED-18 reference link check

Checked 31 December 2026. All 10 reference URLs in
`content/blogs/how-do-you-know-an-ai-agent-actually-works/index.md` returned
HTTP 200, as did the live companion sample repo and its raw README.

| # | URL | Check | Notes |
|---:|---|---|---|
| 1 | https://arxiv.org/abs/2612.37838 | 200 | PEB abstract; 41 tasks, 76% of runs resolved as done scored <0.5 |
| 2 | https://arxiv.org/abs/2612.40127 | 200 | SlopBench abstract; 50 essays, 16 rounds, 98–100% / 69–86% / 8.0% |
| 3 | https://github.com/evolvent-ai/the-climb | 200 | 31 tasks / 9 fields; model + harness leaderboard |
| 4 | https://langfuse.com/docs | 200 | Langfuse overview and self-hosting links |
| 5 | https://langfuse.com/docs/evaluation/evaluation-methods/code-evaluators | 200 | Deterministic observation/trace code evaluators |
| 6 | https://langfuse.com/docs/evaluation/evaluation-methods/scores-via-sdk | 200 | Scores via API/SDK, score types, trace/session attachment |
| 7 | https://github.com/sierra-research/tau2-bench | 200 | τ-bench / τ²-bench simulated user/tool/state domains |
| 8 | https://www.anthropic.com/research/demystifying-evals-for-ai-agents | 200 | Anthropic Engineering, 9 Jan 2026; agent eval guidance, pass@k and pass^k |
| 9 | https://langfuse.com/docs/evaluation/scores/data-model | 200 | Score and ScoreConfig schemas, score types and attachment |
| 10 | https://langfuse.com/docs/evaluation/scores/score-analytics | 200 | Score Analytics distributions, trends and comparisons (beta) |

Companion sample repo (live, verified by coordinator): public, default branch
`main`, commit `3d8ed684b14aa2fc4f288edfd7dbeb927569836e`, 72 files;
`https://github.com/teddymacn/agent-evaluation-sample` and raw README returned
HTTP 200 on 31 December 2026.

## Claim notes

- PEB: described as “76% of benchmark runs agents self-reported as done scored
  below 0.5 after state replay” — not a real-world release failure rate.
- SlopBench: described as a specific whole-essay recursive-revision test, not a
  claim that all LLM judges/reviews are wrong.
- The Climb: labelled model + harness leaderboard, not isolated model capability.
- Langfuse local v4 evidence comes from the local 4.107.0 loopback stack tested
  in this worktree; `events_only` read/reporting limits are stated as observed
  on that deployment, not as universal product behaviour. Local trace/score
  readback was verified; the full experiment dashboard was not.
- Score management distinction: Langfuse stores and analyzes scores; grading and
  aggregation stay in our own evaluator, with all four component lenses required
  for the final Boolean outcome and missing evaluations distinct from failures.
