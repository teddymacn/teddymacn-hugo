# Public sample sanitization audit

Folder: `public-sample/` (ready for owner approval; **not pushed**, no remote content created)
Audit date: 31 December 2026
Files scanned: 72 (2.1 MB); no `.git` directory/history present; no `__pycache__` directories; no `.env` files; no `static/` directory or widget-specific files.

## Widget boundary

The interactive widget belongs to the blog article/repo only. Removed from `public-sample/`:

- `static/embeds/agent-eval-widget.html` (and empty `static/` dirs)
- `tools/agent_eval/build_widget.py`
- `tools/agent_eval/widget_template.html`
- `tools/agent_eval/widget_qa.mjs`
- `tools/agent_eval/test_widget.py`

`public-sample/README.md` and `tools/agent_eval/README.md` now state that the interactive widget is hosted with the blog article/repo, not in the sample repository. The blog worktree's `static/embeds/agent-eval-widget.html` and widget code were left untouched.

## Pattern scan results

| Pattern class | Hits | Result |
|---|---:|---|
| `/Users/` or `/private/` absolute paths | 0 | clean |
| `/tmp/` paths | 0 | clean (quickstart uses `./agent-eval-dry-run`) |
| Email addresses | 0 | clean |
| `slack` / `slack.com` mentions | 0 | clean |
| `orca` / `Orca` mentions | 0 | clean |
| `share.orca`, `orca.dev`, `linear.app`, Notion/Drive internal links | 0 | clean |
| Internal ticket IDs (`TED-*`) | 0 | clean (sanitized code docstrings too) |
| Known secret prefixes (`sk-lf-`, `pk-lf-`, `ghp_`, `AKIA…`) | 0 | clean (test placeholders renamed to `test-public-key` / `test-secret-key`) |
| Bot/worker/session IDs (`task_*`, `ctx_*`, `msg_*`, `dispatch_*`, `orca_session_id`) | 0 | clean |
| `.env` filenames | 0 actual files | clean (only `.env`/`.env.*` ignore patterns in `.gitignore`) |
| Reports/runs absolute paths, `work_dir`, local hostnames | 0 | clean; `record_path` values are relative `runs/<run_id>.json`; `work_dir` removed; `opencode_cmd` normalized to `opencode2` |
| Widget-specific files | 0 | removed; only 3 intentional README sentences say the widget is hosted with the blog article/repo |

## Remaining benign references

- Loopback URLs (`http://127.0.0.1:3000`, `http://localhost`) appear in README export instructions and loopback-refusal tests. These are local-only defaults, not remote hostnames.
- Negative tests use reserved/example hosts (`cloud.example.invalid`, `example.com`, `10.0.0.5`) to prove non-loopback refusal; no credentials.
- `langfuse_export.py` reads `env_map["LANGFUSE_SECRET_KEY"]` from the environment; no secret literal is present.
- No absolute local paths, usernames, emails, unrelated logs, credentials or internal collaboration links remain in the public sample.

## Contents checked

- `public-sample/README.md`, `LICENSE`, `.gitignore`
- `public-sample/tools/agent_eval/` (Python sample code, tests, README; no widget files)
- `public-sample/reports/live-experiment-report.{md,json}` and `reports/README.md`
- `public-sample/runs/*.json` (24 sanitized RunRecords)
- `public-sample/exports/langfuse/original-readback-evidence.json`
- `public-sample/exports/langfuse/reconstructed-payloads/` (2 fixtures + 24 live payloads + README)

No git history exists in `public-sample/`; no commit or push was performed. Standalone offline test suite from `public-sample/`: 40 tests passed, OK (widget tests removed with the widget boundary).
