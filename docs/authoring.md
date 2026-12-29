# Publishing notes (D7 editorial stream)

Posts live under `content/blogs/`. The homepage `Stream` shows every non-archived post in reverse date order. Existing posts with `archived: true` stay reachable at their original URLs. Archives lists all published posts (archived + active); archived posts are omitted from every other feed (stream, blogs list, tags, search, and RSS).

## Frontmatter

```yaml
---
title: "My post title"
date: 2026-03-12
summary: "One or two sentences shown as the stream excerpt and article deck."
tags: ["RabbitMQ", "AI"]
format: text            # text | image | video | interactive (optional; inferred if omitted)
readingTime: 5          # optional override; defaults to Hugo's ReadingTime
watchTime: 9            # optional for video posts; defaults to ReadingTime
# archived: true        # archive-only: hidden from stream/blogs/tags/search/RSS
# hiddenInHomeList: true
---
```

Format detection: an explicit `format` wins (aliases such as `html`/`embed` → interactive, `photo`/`gallery` → image are accepted). If omitted, the first `embed`/`interactive`/`html` shortcode means `interactive`, a `video` shortcode means `video`, an `image`/`gallery`/`figure` shortcode (or a page-bundle image resource / `image` param) means `image`, and everything else is `text`. The stream card's inline preview is taken from the first image, video, or iframe rendered in the post body. Blog covers may use the full warm palette; `format` is still determined by the post's primary content, not by the cover.

## Where media lives

- **Page bundle** (recommended for post-specific images/video): create `content/blogs/my-post/index.md` and put files beside it, e.g. `content/blogs/my-post/images/diagram.png`. Reference them relatively: `src="images/diagram.png"`. Raster page-bundle images automatically get `srcset` resizing and intrinsic dimensions; SVGs are used as-is.
- **Static files** (good for shared embeds/posters): put files under `static/`, e.g. `static/embeds/queue-simulator.html`, and reference them from the site root: `src="/embeds/queue-simulator.html"`.

Do not add mockup or sample assets to production; only real post media belongs in `content/` or `static/`.

## Shortcodes

**Full-width image figure** (`alt` is required; pass `width`/`height` for static files so the aspect-ratio box prevents layout shift):

```md
{{< image src="images/diagram.png" alt="Deployment diagram" caption="Figure 1 — deployment flow" width="1200" height="675" >}}
```

**Three-up gallery** (stacks to one column on mobile):

```md
{{< gallery >}}
{{< gallery-item src="images/step-1.svg" alt="Step 1" caption="Enqueue" >}}
{{< gallery-item src="images/step-2.svg" alt="Step 2" caption="Dispatch" >}}
{{< gallery-item src="images/step-3.svg" alt="Step 3" caption="Acknowledge" >}}
{{< /gallery >}}
```

(Use matching opening/closing shortcode tags: `{{</* gallery */>}}` … `{{</* /gallery */>}}`.)

**Responsive native video** (controls, `preload="metadata"`, `playsinline`, never autoplay; poster optional; `type` inferred from extension):

```md
{{< video src="media/walkthrough.webm" poster="media/poster.svg" caption="Queue walkthrough" width="1280" height="720" >}}
```

**Interactive HTML embed** (sandboxed iframe, `sandbox="allow-scripts"` only, lazy-loaded, with an "Open embed" fallback link; `title` is required and used as the iframe accessible name):

```md
{{< embed src="/embeds/queue-simulator.html" title="Queue simulator demo" caption="Try the enqueue/drain controls." height="380" >}}
```

Put the self-contained demo HTML file in `static/embeds/` (or in a page bundle and reference it relatively). It can include its own CSS and JavaScript; it cannot navigate the parent page, open popups, or share the site origin because of the sandbox.

**Semantic data tables** (prefer these for tabular quantitative content instead of ASCII/fenced tables; YAML inner content, scoped CSS in `assets/css/extended/data-tables.css`; no raw HTML, JS or CDN). `data-table` renders proportional horizontal indicators for one value per row:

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

`comparison-table` renders Before/After columns with paired bars on one common scale (`max`) and a text status label per row:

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

Table rules:

- Use native semantic `<table>` output with a `<caption>`, `scope="col"`/`scope="row"` headings, and exact numeric values as text; decorative bars are `aria-hidden`. Meaning must not depend on colour alone (pair colour with text labels such as `faster`/`slower` and exact figures).
- Use one common scale (`max`) for comparison bars and never imply a regression was faster (for example, the full visual gate in the second post is labelled `slightly slower`). Do not use misleading chart encodings; keep exact figures and status text visible.
- Keep the D7 warm teal/ochre/terracotta palette with light/dark contrast. Tables must fit desktop and 320–390px mobile widths without horizontal scrolling or clipping. If a new table needs different semantics, add a scoped shortcode/CSS rather than enabling global raw HTML.

**Architecture/process diagrams** (local, scoped semantic HTML/CSS shortcode or equivalent accessible local vector; no JS, CDN or external assets). The first post's diagram lives in `layouts/shortcodes/architecture-diagram.html` (CSS: `assets/css/extended/architecture-diagram.css`) and is used as:

```md
{{< architecture-diagram >}}
```

Diagram rules:

- Show clear connectors/arrows and trust boundaries with visible text labels and semantic groups; use a horizontal flow on desktop and a vertically stacked flow on mobile, with no horizontal page overflow at 320–390px or desktop.
- `architecture-diagram` is specific to the first post's content (Me → ChatGPT Dot/Slack → Orca bot/coding workers, Fireworks AI cloud inference, owner-approved GitHub PR → GitHub Pages → teddyma.cn). Do not reuse it as a generic template with different or false content; author a new scoped shortcode and CSS for a different architecture.
- Keep diagram CSS scoped under its root class, flip tokens for light/dark themes, and avoid global unsafe raw HTML, external CDN/scripts, or unnecessary dependencies.

Raw HTML in Markdown is **not** enabled (`markup.goldmark.renderer.unsafe` stays off). Use the shortcodes above for media, embeds, data tables and diagrams; ordinary Markdown images (`![alt](src)`), links, lists, blockquotes, tables, and fenced code blocks keep working. Fenced code blocks render as full-width bleed blocks that scroll horizontally inside the block. Do not add external CDN/scripts or unnecessary dependencies.

## Preview, QA and approval

Start from the latest `origin/main` and keep preview work uncommitted until the user approves; never commit, push, merge, publish or deploy without explicit user approval. Preview every change on desktop and mobile in both light and dark themes.

Use Hugo **0.156.0** (the version used by GitHub Pages):

```bash
hugo version                 # should report v0.156.0
hugo server -D               # http://localhost:1313/ live preview (drafts included)
hugo --gc -b https://teddyma.cn/   # production build into ./public
```

`hugo --gc -b https://teddyma.cn/` matches `.github/workflows/gh-pages.yaml`; `minifyOutput` is enabled in `hugo.yaml`. With no non-archived posts, the homepage shows the empty stream state and the format filter chips; the nine archived posts remain in Archives.

Tiered visual QA (details and limits in `docs/orca-workflow.md`):

```bash
# During iteration (fast subset)
node tools/qa/visual-qa.mjs --tier smoke --out /tmp/qa-smoke

# Once after final visual/doc changes before handoff
node tools/qa/visual-qa.mjs --tier full --out /tmp/qa-full
```
