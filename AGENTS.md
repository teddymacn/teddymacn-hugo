# AGENTS.md — Teddy in the Loop (Hugo)

Project entrypoint for agents working in this repository. Keep it brief; the linked docs are the source of truth.

## Start here

- Read [docs/authoring.md](docs/authoring.md) for frontmatter, formats, media, shortcodes (including `data-table`, `comparison-table` and `architecture-diagram`), archive behavior, preview and approval rules.
- Read [docs/orca-workflow.md](docs/orca-workflow.md) for the tiered visual QA harness, worker handoffs and model constraints.

## Working rules

- Use Hugo **0.156.0** (matches `.github/workflows/gh-pages.yaml`).
- Start from the latest `origin/main`; keep preview work in its own worktree/branch and uncommitted until the user approves. **No commit, push, merge, publish or deploy without explicit user approval.**
- Preview changes on desktop and mobile in both light and dark themes.
- Use accessible semantic native HTML data tables/shortcodes for quantitative tables; diagrams use local scoped semantic HTML/CSS shortcodes with responsive desktop flow / stacked mobile and clear connectors and trust boundaries.
- No global unsafe raw HTML, external CDN/scripts or unnecessary dependencies; keep blog covers colorful while `format` follows the primary content.
- Archives lists archived + active published posts; archived posts stay reachable at their URLs but are omitted from stream, blogs, tags, search and RSS.

## QA

```bash
# Iterate
node tools/qa/visual-qa.mjs --tier smoke --out /tmp/qa-smoke

# Once after final visual/doc changes
node tools/qa/visual-qa.mjs --tier full --out /tmp/qa-full
```

See [docs/orca-workflow.md](docs/orca-workflow.md) for harness details, timeouts and handoff conventions.
