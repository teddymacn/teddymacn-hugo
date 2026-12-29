---
author: Teddy
title: "Fixture text note: what changes when AI joins the build loop"
date: 2026-03-04
summary: "A text-only fixture entry that exercises headings, lists, quotes, inline code, wide code scrolling, links, and raw-HTML safety."
tags: ["AI", "Craft"]
---

This fixture post is text-only. It exists to prove the stream's Text format, the article measure, and internal code scrolling without shipping any sample content in production.

## What changes in the loop

When an assistant joins the build loop, the useful changes are small and repeatable:

- Keep the feedback loop short: build, open the page, measure.
- Treat the summary as part of the interface, not an afterthought.
- Put safety boundaries in the tooling rather than in reviewer memory.

> Editorial rhythm is mostly restraint: fewer boxes, clearer titles, and room to read.

Inline code such as `format: "text"` and a [link back to the stream](/) should stay inside the 720px reading measure. Raw HTML is not enabled in Markdown, so the probe below must be omitted rather than rendered as an element.

<div class="raw-html-probe">RAW HTML SHOULD NOT RENDER</div>

## A wide code block

The block below intentionally contains a very long line so the block must scroll internally instead of widening the page:

```ts
type StreamEntry = { kind: 'text' | 'image' | 'video' | 'interactive'; slug: string; date: string; summary: string; tags: string[] };
const orderedEntries = entries.filter((entry) => entry.published && !entry.archived).sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).map((entry) => ({ ...entry, label: entry.kind[0].toUpperCase() + entry.kind.slice(1), timeLabel: entry.kind === 'video' ? `${entry.watchTime ?? 4} min watch` : `${entry.readingTime ?? 3} min read` }));
console.log('This line is deliberately long so that the code block overflows horizontally and scrolls inside its own box without creating page overflow.', orderedEntries.length);
```

After the code block, the prose returns to the normal 720px measure.
