---
name: blog-data-tables
description: >-
  Author or review quantitative tables in Teddy in the Loop blog posts with
  the repository's semantic data-table and comparison-table shortcodes. Use
  when a post needs tabular data, before/after comparisons, proportional bar
  indicators, or edits to table shortcodes or CSS. Covers native table
  accessibility, common-scale and status-label rules, the D7 warm palette,
  responsive fit at 320-390px, and verification.
---

# Blog data tables

Use native semantic HTML tables for tabular quantitative content. Prefer the
local shortcodes below over ASCII art or fenced Markdown tables. Keep table
rendering local and scoped: YAML inner content, scoped shortcode/CSS, no raw
HTML, JS, CDN, or new dependencies.

## Choose the shortcode

- `data-table`: one value per row with proportional horizontal indicators.
  Source: `layouts/shortcodes/data-table.html`.
- `comparison-table`: Before/After columns with paired bars on one common
  scale (`max`) and a short status label per row.
  Source: `layouts/shortcodes/comparison-table.html`.
- Shared scoped CSS: `assets/css/extended/data-tables.css` (all selectors are
  scoped under `.d7-dt`).
- If a table needs different semantics, add a new scoped shortcode and CSS
  rather than enabling global raw HTML or forcing a misleading encoding.

## Procedure

1. Read [references/examples.md](references/examples.md) for complete YAML
   examples, field meanings, and the file map.
2. Put the table YAML inside the matching shortcode (`{{< data-table >}}` or
   `{{< comparison-table >}}`). Provide `caption`, headings, `max`, and
   `rows`; keep every `bar`/`beforeBar`/`afterBar` numeric and consistent with
   `max`. Use `tone` values `teal`, `ochre`, `terracotta`, or `neutral`;
   `cap: true` only for approximate bounds; `trend` is a short visible status
   label such as `faster`, `slower`, `slightly slower`, or `unchanged`.
3. Keep exact values as visible text and keep decorative bars
   `aria-hidden`. Pair colour with text labels and figures so meaning never
   depends on colour alone.
4. Use one common scale for comparisons and never imply a regression was
   faster. Keep status text and exact figures visible.
5. Preserve the D7 warm teal/ochre/terracotta palette with light/dark
   contrast. Verify both themes.
6. Preview and measure at desktop and 320-390px mobile widths: no horizontal
   scrolling or clipping inside or outside the table.
7. Run the tiered QA in `docs/orca-workflow.md`: smoke during iteration; full
   once before handoff and once after final fixes. Keep preview work
   uncommitted until the user approves; no commit, push, merge, publish, or
   deploy without explicit user approval.

## Rules

- Use native semantic `<table>` output with a `<caption>`,
  `scope="col"`/`scope="row"` headings, and exact numeric values as text;
  decorative bars are `aria-hidden`. Meaning must not depend on colour alone
  (pair colour with text labels such as `faster`/`slower` and exact figures).
- Use one common scale (`max`) for comparison bars and never imply a
  regression was faster (for example, the full visual gate in the second post
  is labelled `slightly slower`). Do not use misleading chart encodings; keep
  exact figures and status text visible.
- Keep the D7 warm teal/ochre/terracotta palette with light/dark contrast.
  Tables fill the header-aligned article content column from
  `docs/authoring.md#width-and-alignment` and must fit desktop and 320–390px
  mobile widths without horizontal scrolling or clipping. If a new table
  needs different semantics, add a scoped shortcode/CSS rather than enabling
  global raw HTML.

## Files

- `layouts/shortcodes/data-table.html`, `layouts/shortcodes/comparison-table.html`
- `assets/css/extended/data-tables.css`
- Examples and field notes: [references/examples.md](references/examples.md)
- Site-level authoring, approval, and QA rules: `docs/authoring.md` and
  `docs/orca-workflow.md`
