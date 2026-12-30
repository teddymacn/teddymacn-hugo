---
name: blog-diagrams
description: >-
  Author or review architecture and process diagrams in Teddy in the Loop blog
  posts using local, scoped semantic HTML/CSS shortcodes. Use when a post needs
  a flow diagram, trust boundaries, connectors or arrows, responsive desktop
  and mobile diagram layout, or edits to diagram shortcodes or CSS. Covers the
  existing architecture-diagram caveat, light/dark tokens, overflow checks at
  320-390px, and verification.
---

# Blog diagrams

Use a local, scoped semantic HTML/CSS shortcode (or equivalent accessible
local vector). No JS, CDN, or external assets. Keep every diagram's markup and
CSS scoped to its own root class so it cannot affect other pages.

## Existing diagram: `architecture-diagram`

The first post's diagram lives in `layouts/shortcodes/architecture-diagram.html`
(CSS: `assets/css/extended/architecture-diagram.css`) and is used as:

```md
{{< architecture-diagram >}}
```

It is specific to the first post's content (Me → ChatGPT Dot/Slack → Orca
bot/coding workers, Fireworks AI cloud inference, owner-approved GitHub PR →
GitHub Pages → teddyma.cn). **Do not reuse it as a generic template with
different or false content**; author a new scoped shortcode and CSS for a
different architecture. See [references/architecture-diagram.md](references/architecture-diagram.md)
for its content map and layout/CSS notes.

## Procedure for a new diagram

1. Define the diagram's content first: nodes, semantic groups, trust
   boundaries, connectors/arrows, and visible text labels. If it describes a
   different architecture, create a new shortcode instead of editing or
   repurposing `architecture-diagram`.
2. Add `layouts/shortcodes/<diagram-name>.html` with semantic HTML: grouped
   nodes (`role="group"` with `aria-label` where useful), visible labels,
   connectors marked `aria-hidden="true"` when decorative, and a `<figcaption>`
   if the figure needs a caption.
3. Add `assets/css/extended/<diagram-name>.css`, scoping every selector under
   the diagram's root class. Use light tokens by default and flip tokens for
   dark via `:root[data-theme="dark"]` and `@media (prefers-color-scheme: dark)`
   with `:root[data-theme="auto"]`.
4. Make desktop a horizontal flow and mobile a vertically stacked flow, with
   clear connectors/arrows and visible trust boundaries. Do not rely on colour
   alone; labels and borders carry meaning.
5. Verify no horizontal page overflow at 320–390px or desktop, check both
   light and dark themes, and run the tiered QA in `docs/orca-workflow.md`:
   smoke during iteration; full once before handoff and once after final
   fixes.
6. Keep preview work uncommitted until the user approves; no commit, push,
   merge, publish, or deploy without explicit user approval.

## Rules

- Show clear connectors/arrows and trust boundaries with visible text labels
  and semantic groups; use a horizontal flow on desktop and a vertically
  stacked flow on mobile, with no horizontal page overflow at 320–390px or
  desktop. Diagrams use `.bleed` to fill the header-aligned article content
  column from `docs/authoring.md#width-and-alignment`.
- `architecture-diagram` is specific to the first post's content (Me → ChatGPT
  Dot/Slack → Orca bot/coding workers, Fireworks AI cloud inference,
  owner-approved GitHub PR → GitHub Pages → teddyma.cn). Do not reuse it as a
  generic template with different or false content; author a new scoped
  shortcode and CSS for a different architecture.
- Keep diagram CSS scoped under its root class, flip tokens for light/dark
  themes, and avoid global unsafe raw HTML, external CDN/scripts, or
  unnecessary dependencies.

## Files

- Existing diagram: `layouts/shortcodes/architecture-diagram.html`,
  `assets/css/extended/architecture-diagram.css`
- Existing diagram notes: [references/architecture-diagram.md](references/architecture-diagram.md)
- Site-level authoring, approval, and QA rules: `docs/authoring.md` and
  `docs/orca-workflow.md`
