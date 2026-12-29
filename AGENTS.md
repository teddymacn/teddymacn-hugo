# AGENTS.md — Teddy in the Loop (Hugo)

Project entrypoint for agents working in this repository. Keep it brief; the linked docs and skills are the source of truth.

## Start here

- Read [docs/authoring.md](docs/authoring.md) for frontmatter, formats, media, embeds, archives, licensing, preview and approval rules.
- Read [docs/orca-workflow.md](docs/orca-workflow.md) for the tiered visual QA harness, worker handoffs and model constraints.

## Skills index (`.agents/skills/`)

Repo-level Agent Skills use the standard one-folder-per-skill layout (`SKILL.md` with `name` and `description`). Orca workers discover `.agents/skills/*/SKILL.md`; if your harness does not auto-discover skills, **manual fallback:** read the matching `SKILL.md` path in the table below before editing. Load only the skill(s) that match the task.

| Trigger | Load this path |
|---|---|
| Quantitative tables, before/after comparisons, `data-table` / `comparison-table`, table CSS | [`.agents/skills/blog-data-tables/SKILL.md`](.agents/skills/blog-data-tables/SKILL.md) |
| Architecture/process diagrams, trust boundaries, connectors, `architecture-diagram`, diagram CSS | [`.agents/skills/blog-diagrams/SKILL.md`](.agents/skills/blog-diagrams/SKILL.md) |
| Fenced code, Chroma syntax highlighting, language tags, copy button, inline code | [`.agents/skills/blog-code/SKILL.md`](.agents/skills/blog-code/SKILL.md) |
| Other post authoring (frontmatter, formats, covers, media, embeds, archives, preview/QA) | [docs/authoring.md](docs/authoring.md) |

Future rendering skills: add `.agents/skills/blog-<topic>/SKILL.md` and a row in this table; keep skills generic and scoped.

## Working rules

- Use Hugo **0.156.0** (matches `.github/workflows/gh-pages.yaml`).
- Start from the latest `origin/main`; keep preview work in its own worktree/branch and uncommitted until the user approves. **No commit, push, merge, publish or deploy without explicit user approval.**
- Preview changes on desktop and mobile in both light and dark themes.
- Keep rendering semantic, accessible, local and scoped: use the relevant skill above for tables, diagrams and code; no global unsafe raw HTML, external CDN/scripts or unnecessary dependencies. Keep blog covers colorful while `format` follows the primary content.
- Keep `LICENSE` and footer attribution intact (CC-BY-ND-NC 4.0, Hugo, PaperMod, ICP); see [docs/authoring.md](docs/authoring.md#licensing-and-attribution).
- Archives lists archived + active published posts; archived posts stay reachable at their URLs but are omitted from stream, blogs, tags, search and RSS.

## QA

```bash
# Iterate
node tools/qa/visual-qa.mjs --tier smoke --out /tmp/qa-smoke

# Once after final visual/doc changes
node tools/qa/visual-qa.mjs --tier full --out /tmp/qa-full
```

See [docs/orca-workflow.md](docs/orca-workflow.md) for harness details, timeouts and handoff conventions.
