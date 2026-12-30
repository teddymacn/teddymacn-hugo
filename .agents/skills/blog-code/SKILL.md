---
name: blog-code
description: >-
  Author or review code rendering in Teddy in the Loop blog posts using
  ordinary Markdown fenced code blocks and inline code with Hugo/PaperMod
  Chroma highlighting and the copy button. Use when a post includes code,
  shell commands, config snippets, language tags, inline code, or code block
  styling/overflow checks. Covers light/dark readability, 320px overflow,
  avoiding secrets and unsafe raw HTML, and verified rendering caveats.
---

# Blog code

Use ordinary Markdown fenced code blocks and inline code. Do not add raw HTML,
external scripts/CDNs, packages, or theme/CSS/JS/config changes without
separate approval; the existing render hook, Chroma CSS, and copy-button
script already handle fenced code.

## Procedure

1. Write fenced blocks with a valid Chroma language tag, for example:

   ````md
   ```ts
   const value = await load();
   ```
   ````

   Use `text` for plain output, logs, or untagged content. Always use a
   supported tag: an unknown tag renders unhighlighted and currently gets no
   copy button. Existing posts use `bash`, `text`, and `csharp`; `ts` is also
   verified.
2. Keep inline code in single backticks for short identifiers, flags, paths,
   and values inside prose. Do not use inline code for multi-line blocks.
3. Do not paste secrets, API keys, tokens, passwords, private URLs, or real
   credentials into examples. Redact them or use placeholders/environment
   variable names, and check the snippet before publishing.
4. Never use raw HTML for code or callouts. Raw HTML in Markdown is not
   enabled (`markup.goldmark.renderer.unsafe` stays off); HTML inside a fenced
   block is escaped and shown as text.
5. Keep long lines readable; let the existing block scroll horizontally
   inside its own box rather than forcing page overflow. Do not manually wrap
   commands into misleading fragments unless the content requires it.
6. Preview on desktop and mobile (including 320px) in both light and dark
   themes. Check that code remains readable, the language label is correct,
   long lines scroll inside the block, and the page does not overflow
   horizontally.
7. Run the tiered QA in `docs/orca-workflow.md`: smoke during iteration; full
   once before handoff and once after final fixes. Keep preview work
   uncommitted until the user approves; no commit, push, merge, publish, or
   deploy without explicit user approval.

## What the repository actually does

- `layouts/_default/_markup/render-codeblock.html` wraps each fenced block in
  `.bleed.bleed-block.d7-code-wrap` → `.code-block` → `.code-head` (language
  label + `code`) and calls Hugo's `highlight` with the fence language.
  Untagged blocks default to `text`.
- `hugo.yaml` enables `pygmentsUseClasses: true` and `minifyOutput: true`;
  PaperMod loads Chroma class styles and `assets/css/extended/d7-editorial.css`
  maps syntax tokens to D7 light/dark colors. Fenced blocks are full-width
  bleed blocks whose `pre` scrolls internally (`overflow-x: auto`). Prose,
  inline code, tables, and bleed blocks all share the header-aligned article
  content column described in `docs/authoring.md#width-and-alignment`.
- `layouts/partials/footer.html` injects a `.copy-code` button for each
  `pre > code` when `ShowCodeCopyButtons` is enabled (it is enabled in
  `hugo.yaml`). The button is hidden until hover or focus-within; keyboard
  focus on the focusable `pre` reveals it.
- Verified caveats and exact implementation details are in
  [references/rendering-behavior.md](references/rendering-behavior.md).

## Verification

- For a rendering change, use a temporary local fixture build outside the
  repo with Hugo 0.156.0 and remove it afterward; never commit fixtures or
  sample assets to production.
- Confirm the page has no horizontal overflow at 320px and desktop, the `pre`
  scrolls internally when a line is long, inline code stays in the article
  content column, light/dark token colors are readable, and the copy button
  works on hover or focus.
- Run `node tools/qa/visual-qa.mjs --tier smoke` during iteration; run full
  once before handoff and once after final fixes, per `docs/orca-workflow.md`.
