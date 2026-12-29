# Orca worker workflow: tiered QA, fast handoffs, fresh-context phases

These conventions apply to teddymacn-hugo work run by Orca workers (for example blog preview, revision, and deploy-verification tasks). They are per-task workflow rules plus one reusable script; no global Orca setting, paid model, or router is changed.

## Invariants

- Keep the current worker model: **DeepSeek V4.1 Flash 1214** on the Nexus/Fireworks provider (`--agent opencode --model 'nexus-fireworks/accounts/fireworks/models/deepseek-v4p1-flash-1214'`). Do not upgrade the model or router as part of QA efficiency work.
- Owner approval is still required for any merge, publish, deploy, or shared/sensitive configuration change. Never bypass approvals or force-push.
- Preview and benchmark work stays in an isolated Orca worktree; no live blog deployment from a preview/benchmark task.
- Use Hugo **0.156.0**, matching `.github/workflows/gh-pages.yaml`. The harness refuses a different Hugo version; pass `--hugo /path/to/hugo` or set `HUGO_BIN`.
- Keep the blog's quality gate: the full tier must run once before handoff and once after final fixes. Smoke is for iteration only.

## Tiered visual QA

The reusable harness is `tools/qa/visual-qa.mjs`. It builds the production site and a fixed-content fixture site in temporary directories, serves both on ephemeral localhost ports, drives one headless Chrome instance through a private DevTools port, and cleans up Chrome, servers, temp profiles, and temp builds on success, error, timeout, or signal. It kills stale `teddymacn-qa-chrome-*` profiles at start.

```bash
# During iteration: 4 screenshots (prod home + fixture text article, desktop 1440 + mobile 390)
# plus overflow, header/content alignment, theme persistence, feed filter, prose/bleed/code, raw-HTML and a11y checks.
node tools/qa/visual-qa.mjs --tier smoke --out /tmp/qa-smoke

# Before handoff and after final fixes, once each: full gate.
# 32 screenshots, 102 responsive measurements, behavior, parity, accessibility, dark palette.
node tools/qa/visual-qa.mjs --tier full --out /tmp/qa-full
```

Defaults and limits:

| Tier | Coverage | Default hard timeout | Target wall time |
|---|---|---:|---:|
| `smoke` | 4 screenshots, 4 geometry measurements, core behavior/a11y checks; fixture feed order + chip filter | 120s | < 30s |
| `full` | 32 screenshots, 102 measurements, all behavior/parity/a11y/dark-palette checks | 300s | ~2–3 min |

Rules:

1. **Iterate on smoke.** After an edit, run `--tier smoke` first. Do not run the full gate after every edit.
2. **Full once before handoff.** When smoke passes, run `--tier full` once. If it passes, report the results directory and summary.
3. **Full once after final fixes.** If review or owner feedback changes code, run smoke while fixing, then full once at the end. Do not repeat full after unchanged code.
4. **Fail fast.** Never run a browser suite without a timeout; the harness enforces a hard cap and per-call timeouts. Do not background a long browser run and wait on a 600s shell timeout. If a run is stuck, let the harness timeout/cleanup fire; check for stale `teddymacn-qa-chrome-*` or orphan servers before retrying.
5. **Reuse deterministic resources.** Use the harness's single Chrome instance, ephemeral ports, fixed fixture overlay, and cached Hugo build instead of ad-hoc browser evals or hand-started servers. For one-off probes, keep expressions short and verify page handles instead of long multi-step `eval` strings.
6. **Do not weaken the gate.** The full tier is the final coverage. Smoke is a subset; a smoke-only handoff is not acceptable unless the task explicitly says smoke only.
7. **Artifacts stay out of the repo.** `--out` defaults to the OS temp directory; do not commit screenshots, builds, or results. The fixture files live under `tools/qa/fixtures/` and are only overlaid in the temporary fixture build, never in production.

## Short worker specs

Keep specs short (about 10–15 lines). Long restated history and repeated checklists increase reasoning and context cost without improving outcomes. Use this shape:

```markdown
Goal: <one sentence outcome>
Worktree/branch: <path or "existing worktree X">
Approval: <preview only | owner approved <exact action> on <item/thread>>
Do:
1. <small concrete step>
2. <small concrete step>
Verify: `node tools/qa/visual-qa.mjs --tier smoke` after edits; `--tier full` once before handoff.
Constraints: no merge/deploy without direct owner approval; no unrelated changes; keep DeepSeek 1214/Nexus.
Report: <files changed, QA summary/artifact dir, risks, anything not verified>
Follow-up: acknowledge first, check `git status` and existing artifacts, then continue or hand off per docs/orca-workflow.md.
```

## Fresh worker context for independent phases

Independent phases should not inherit a 250k–424k-token session. After owner approval for merge/publish/deploy/verification, start a **fresh worker on the existing worktree** instead of sending a 4th–5th follow-up to the preview worker:

```bash
orca orchestration worker-start \
  --worktree 'id:<existing-worktree-id>' \
  --agent opencode \
  --model 'nexus-fireworks/accounts/fireworks/models/deepseek-v4p1-flash-1214' \
  --item <approval-item-number> \
  --task-title '<phase title>' \
  --spec-file <short-spec.md>
```

The handoff spec carries only the exact approval text, PR/branch/head, verification checklist, and report format. It does not restate the design history. This preserves the approval boundary while starting with a small context window.

## Follow-up acknowledgement and resume handling

When a follow-up or owner feedback arrives:

1. **Acknowledge first.** Post a one-line working note in the waking thread before tool work (accepted, what is being checked, any blocker such as missing access).
2. **Check existing state.** Read `git status`, recent diff/commit, existing QA artifacts, and open approval/PR state. Do not redo completed work.
3. **Choose resume vs fresh context.**
   - Same phase, small context, clear next edit: resume the existing worker with `orca orchestration send --to dispatch:<id>`.
   - Independent phase, approval-gated deploy/verification, or context already large (> ~150k tokens): start a fresh worker on the existing worktree with the short handoff spec above.
4. **Reuse the QA gate.** After a follow-up edit, run smoke; only rerun full if code changed since the last passing full gate. If no code changed, cite the existing full results.
5. **Keep the requester updated.** On tasks delegated by `shijie.ma-dot` via `#orca`, `@mention` them at accepted, working, blocker, milestone, and completion transitions with the concrete result or blocker.

## Adoption and rollback

- **Adopt per task:** point the worker spec at `tools/qa/visual-qa.mjs` and the rules above. No global Orca configuration is required.
- **Adopt for a repo:** merge the docs/tools commit (requires owner approval; it does not change the built Hugo site).
- **Rollback:** revert the commit or delete the branch/worktree. The harness writes only to `--out` and temp directories and leaves no global state; no config or model/router changes to undo.
- **Benchmark:** fixed before/after tasks and the read-only timing analyzer live under `tools/qa/benchmark/`; see its README for the reproducible method.
