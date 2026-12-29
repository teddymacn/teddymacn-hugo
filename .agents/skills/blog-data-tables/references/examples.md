# Data table examples and field notes

These are the canonical examples for the repository's semantic table
shortcodes. Both shortcodes read YAML from their inner content and render
native semantic tables; all styling is scoped in
`assets/css/extended/data-tables.css` under `.d7-dt`.

## `data-table`

Use for one value per row with proportional horizontal indicators.

```md
{{< data-table >}}
caption: "Time breakdown for the editorial redesign task"
labelHeading: "Activity"
valueHeading: "Time"
max: 54
note: "Bars share one scale; the overhead bar is capped and shown as <1 min."
rows:
  - label: "Tool execution"
    value: "~47 min"
    bar: 47
    tone: "teal"          # teal | ochre | terracotta | neutral
  - label: "Worker startup and other overhead"
    value: "<1 min"
    bar: 0.75
    tone: "terracotta"
    cap: true             # striped, capped indicator for approximate bounds
{{< /data-table >}}
```

Fields:

- `caption`, `labelHeading`, `valueHeading`, `note`: visible text; `labelHeading`
  defaults to `Item`, `valueHeading` defaults to `Value`, `max` defaults to `1`.
- `rows[].label` and `rows[].value`: exact visible row label and value.
- `rows[].bar`: numeric bar value on the shared `max` scale.
- `rows[].tone`: `teal` (default), `ochre`, `terracotta`, or `neutral`.
- `rows[].cap`: optional boolean for a striped capped indicator such as `<1 min`.

## `comparison-table`

Use for Before/After comparisons with paired bars on one common scale and a
visible status label per row.

```md
{{< comparison-table >}}
caption: "Benchmark task durations before and after the workflow changes"
labelHeading: "Task"
beforeHeading: "Before"
afterHeading: "After"
max: 140
note: "All bars share one 0–140 s scale."
rows:
  - label: "CSS change and QA"
    before: "130.8s"
    after: "15.2s"
    beforeBar: 130.8
    afterBar: 15.2
    trend: "faster"       # faster | slower | unchanged (or another short status label)
{{< /comparison-table >}}
```

Fields:

- `caption`, `labelHeading`, `beforeHeading`, `afterHeading`, `note`: visible
  text; `labelHeading` defaults to `Task`, `beforeHeading` to `Before`,
  `afterHeading` to `After`, `max` to `1`.
- `rows[].before` / `rows[].after`: exact visible values.
- `rows[].beforeBar` / `rows[].afterBar`: numeric values on the shared `max`
  scale.
- `rows[].trend`: short status text; `faster` uses teal, `unchanged` uses
  ochre, other non-empty labels use terracotta. Never label a regression
  `faster`; use wording such as `slower` or `slightly slower`.

## Files and rendering

- `layouts/shortcodes/data-table.html` renders `<div class="d7-dt d7-dt--bars">`
  with a native `<table>`, `<caption>`, `scope="col"` header cells,
  `scope="row"` row headers, exact value text, and `aria-hidden="true"` bars.
- `layouts/shortcodes/comparison-table.html` renders
  `<div class="d7-dt d7-dt--compare">` with the same semantic structure and
  paired before/after bars plus a status label.
- `assets/css/extended/data-tables.css` defines the D7 light/dark palette,
  fixed wrapping table layout, and responsive behavior. Every selector is
  scoped under `.d7-dt`.
- Shortcode files include their own usage comments; keep those comments and
  the scoped CSS in sync if the shortcodes are extended.

## Review checklist

- Semantic `<table>` with `<caption>`, column and row headings, exact values.
- Decorative bars `aria-hidden`; meaning readable without colour.
- Common `max` scale; no misleading encodings or unlabelled regressions.
- Light and dark contrast preserved; no horizontal scroll or clipping at
  desktop or 320–390px mobile widths.
- No raw HTML, JS, CDN, or new dependencies.
