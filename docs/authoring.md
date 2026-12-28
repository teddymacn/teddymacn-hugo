# Publishing notes (D7 editorial stream)

Posts live under `content/blogs/`. The homepage `Stream` shows every non-archived post in reverse date order. Existing posts with `archived: true` stay reachable at their original URLs and are listed only in Archives (not in the stream, blogs list, tags, search, or RSS).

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

Format detection: an explicit `format` wins (aliases such as `html`/`embed` → interactive, `photo`/`gallery` → image are accepted). If omitted, the first `embed`/`interactive`/`html` shortcode means `interactive`, a `video` shortcode means `video`, an `image`/`gallery`/`figure` shortcode (or a page-bundle image resource / `image` param) means `image`, and everything else is `text`. The stream card's inline preview is taken from the first image, video, or iframe rendered in the post body.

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

Raw HTML in Markdown is **not** enabled (`markup.goldmark.renderer.unsafe` stays off). Use the shortcodes above for media and embeds; ordinary Markdown images (`![alt](src)`), links, lists, blockquotes, tables, and fenced code blocks keep working. Fenced code blocks render as full-width bleed blocks that scroll horizontally inside the block.

## Local preview

Use Hugo **0.156.0** (the version used by GitHub Pages):

```bash
hugo version                 # should report v0.156.0
hugo server -D               # http://localhost:1313/ live preview (drafts included)
hugo --gc -b https://teddyma.cn/   # production build into ./public
```

`hugo --gc -b https://teddyma.cn/` matches `.github/workflows/gh-pages.yaml`; `minifyOutput` is enabled in `hugo.yaml`. With no non-archived posts, the homepage shows the empty stream state and the format filter chips; the nine archived posts remain in Archives.
