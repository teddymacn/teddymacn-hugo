# Worker latency benchmark (read-only measurement)

Fixed, low-cost benchmark from the Dec 28 performance review. It runs on an isolated `teddymacn-hugo` worktree at the fixed D7 baseline commit (`a45a824`), with **no merge and no deploy**, and keeps DeepSeek V4.1 Flash 1214 on Nexus/Fireworks.

## Fixed tasks (3 tasks × 2 runs per condition)

1. **Task A — targeted read-only audit.** Inspect the D7 homepage/article templates and CSS; report exactly 3 overflow/accessibility findings with file:line. No edits, build, or QA.
2. **Task B — browser-heavy iteration.** Append one prescribed CSS rule to `assets/css/extended/d7-editorial.css`, build, and validate the 4 core views (prod home + fixture text article, desktop 1440 + mobile 390).
   - **Before (legacy):** run the legacy monolithic full suite (32 screenshots, 102 measurements, ~2 min) because no smoke tier exists.
   - **After (tiered):** run `node tools/qa/visual-qa.mjs --tier smoke` (4 screenshots + core checks, ~8s).
3. **Task C — full visual gate once.** Run the full gate once (32 screenshots, 102 measurements, behavior/parity/accessibility); no edits.
   - **Before:** legacy `browser-test.mjs` wrapper.
   - **After:** `node tools/qa/visual-qa.mjs --tier full`.

Each run is a fresh Orca worker (`--agent opencode --model nexus-fireworks/accounts/fireworks/models/deepseek-v4p1-flash-1214`) in its own isolated worktree; the CSS edit is reset between runs. Before specs are verbose (old style); after specs use the short template in `docs/orca-workflow.md`. Only one worker runs at a time so timings are comparable.

## Measurement

`analyze-worker.mjs` is read-only and reports from Orca `orchestration.db` + OpenCode `opencode.db`:

- wall time (`dispatch`/task created → completed), start delay, queue/approval time
- model inference time (`created → streamed` per turn), merged tool time, residual share
- TTFT median/p95, turns, tool calls, timeouts/retries, tokens/cache, peak prompt tokens

```bash
node tools/qa/benchmark/analyze-worker.mjs --dispatch <ctx_id> --out <metrics.json>
```

Compare the two conditions on wall time, browser-heavy Task B wall time, model/tool share, tool calls/timeouts/retries, and **identical final full-gate results** (Task C: 32 screenshots, 102 measurements, errors `[]`). Success criterion: identical final pass results, no added failures/retries, and ≥25–30% lower browser-heavy wall time.

## Measured result (2026-12-29, fixed baseline `a45a824`)

Sequential runs on the same machine, DeepSeek V4.1 Flash 1214 / Nexus, isolated `qa-bench-before` (legacy) and `qa-bench-after` (tiered) worktrees; 2 runs per task per condition, no merge/deploy.

| Task | Before wall (runs) | After wall (runs) | Median change |
|---|---:|---:|---:|
| A — read-only audit (model-bound control) | 107.3s, 13.0s | 76.0s, 105.6s | noise; 97–99% model time, no browser/tool component |
| B — CSS edit + build + 4-view check (browser-heavy iteration) | 131.8s, 129.9s | 15.4s, 15.0s | **−88.4%** (130.8s → 15.2s) |
| C — full visual gate once | 129.4s, 134.1s | 132.1s, 134.7s | +1.2% (131.8s → 133.4s; within noise) |

- **Browser-heavy B+C mean wall:** 131.3s → 74.3s (**−43.4%**), meeting the ≥25–30% target.
- **All-task mean wall:** 107.6s → 79.8s (−25.8%; Task A is noisy and model-bound).
- **Final coverage identical:** Task C before/after both `32` screenshots, `102` measurements, overflow `0`, max deltas `0 / 0.01 / 0 / 0.01 / 0.01`, errors `[]`; accessibility, parity, measurement arrays and screenshot names identical.
- **No added failures/retries:** every worker succeeded; timeouts `0`, retries `0` in both conditions.
- **Model retained:** every worker configured `nexus-fireworks/accounts/fireworks/models/deepseek-v4p1-flash-1214`; no global Orca setting or router change.
- **Raw artifacts:** archived outside the repo under `qa-bench/out/<condition>-<task>-run<k>/` (`metrics.json`, `qa-out/`).
