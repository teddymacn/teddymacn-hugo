# Verified code rendering behavior

This note records the current repository behavior inspected from the files
below and validated with a temporary local Hugo 0.156.0 fixture build (the
fixture was outside the repo and was not committed). Re-check if the render
hook, theme, CSS, footer script, or Hugo config changes.

## Implementation map

- `hugo.yaml`: `pygmentsUseClasses: true`, `minifyOutput: true`,
  `params.ShowCodeCopyButtons: true`; `markup.goldmark.renderer.unsafe` is not
  enabled (raw HTML in Markdown stays off).
- `layouts/_default/_markup/render-codeblock.html`: Hugo render hook for
  fenced code. Uses `.Type` (fence language, default `text`) and calls
  `highlight .Inner .Type .Options`. Output structure:

  ```html
  <div class="bleed bleed-block d7-code-wrap">
    <div class="code-block">
      <div class="code-head"><span>ts</span><span>code</span></div>
      <div class="highlight">
        <pre tabindex="0" class="chroma">
          <code class="language-ts" data-lang="ts">…Chroma spans…</code>
        </pre>
      </div>
    </div>
  </div>
  ```

  `minifyOutput` removes optional quotes/whitespace in the built HTML; class
  names and structure remain the same.
- `themes/PaperMod/layouts/partials/head.html` loads PaperMod's
  `chroma-styles.css` and `chroma-mod.css` (class-based Chroma styles) before
  `assets/css/extended/*.css`.
- `assets/css/extended/d7-editorial.css`:
  - Article title, cover, `.article-body` children (prose, lists, tables), and
    `.bleed` blocks all fill the header-aligned article content column defined
    in `article-width.css` (`min(88vw, 1280px)` with responsive gutters); see
    `docs/authoring.md#width-and-alignment`.
  - `.d7-article .article-body code` styles inline code with the soft surface,
    border, monospace font, and readable ink.
  - `.code-block` / `.code-head` / `.code-block pre` / `.code-block pre code`
    style the bleed code block; `pre` has `overflow-x: auto`,
    `white-space: pre`, and mobile padding/font adjustments.
  - Light tokens: `--code-kw: #6b3a7a`, `--code-str: #2f5d50`,
    `--code-num: #8a4b1f`, `--code-fn: #1f4e79`,
    `--code-comment: #6b6b66`; dark tokens: `#d9b8e8`, `#a8d8c8`, `#f0c39a`,
    `#a9c8f0`, `#969690`. Code surface is `--soft` (`#f5f5f2` light,
    `#1a1b1e` dark) and code ink is `--ink` (`#111111` light, `#f1f1ed` dark).
  - `.d7-article .copy-code` styles the copy button and
    `.d7-article .highlight:focus-within .copy-code` reveals it on focus.
- `layouts/partials/footer.html` (rendered through the local footer override):
  when `.Kind` is `page` (not archives/search) and `ShowCodeCopyButtons` is
  true, a script creates one `<button class="copy-code">` per `pre > code`.
  It copies `codeblock.textContent` with `navigator.clipboard.writeText` when
  available, otherwise falls back to `document.execCommand('copy')`, and
  changes its label to `copied!` for two seconds.
- `themes/PaperMod/assets/css/common/main.css` sets `.copy-code` to
  `display: none` and shows it on `div.highlight:hover .copy-code` or
  `pre:hover .copy-code`; the D7 override adds focus-within visibility.

## Verified behavior (temporary Hugo 0.156.0 fixture)

- Tagged blocks (`ts`, `bash`) render `.highlight > pre.chroma > code` with
  Chroma class spans, a `.code-head` language label, and a copy button.
- Untagged blocks default to `text`: `.code-head` shows `text`, Hugo wraps
  them in `.highlight > pre.chroma`, and they get a copy button.
- Inline code (`\`format: "text"\``) stays inside the article content column
  with the soft background, border, monospace font, and readable ink in both
  themes.
- At 1440px, 390px, and 320px the page had no horizontal overflow
  (`documentElement.scrollWidth === clientWidth`). A deliberately long `ts`
  line overflowed inside `.code-block pre` (`scrollWidth > clientWidth`,
  computed `overflow-x: auto`) while the page width stayed at the viewport;
  the block spanned the article width with 16px side gutters on mobile.
- Computed colors flipped correctly: light keyword `rgb(107, 58, 122)`,
  string `rgb(47, 93, 80)`, code ink `rgb(17, 17, 17)`, surface
  `rgb(245, 245, 242)`; dark keyword `rgb(217, 184, 232)`, string
  `rgb(168, 216, 200)`, code ink `rgb(241, 241, 237)`, surface
  `rgb(26, 27, 30)`. The copy button inverted with the theme.
- Clicking `.copy-code` changed its label to `copied!` and passed the code
  block's text to the clipboard writer.
- Raw HTML placed in the Markdown body was not rendered (the raw-HTML probe
  was absent from the built page).

## Caveats

- **Unknown language tags lose highlighting and the copy button.** Hugo's
  `highlight` returned a plain `<pre><code>` without a `.highlight` wrapper
  for an invented tag (`notalanguage`); `.code-head` still showed the tag,
  the block still received `.code-block`/`pre` styles and internal scrolling,
  but the PaperMod copy script's line-number branch skipped it, so no copy
  button was created (3 buttons for 4 blocks in the probe). Use a valid
  Chroma language tag or `text`.
- **Copy button is not permanently visible.** It is `display: none` until
  hover or focus-within; on touch screens it may require focusing the
  focusable `pre[tabindex=0]` to appear. Keyboard users can tab to the `pre`
  and then the button.
- **Clipboard fallback has no rejection handling.** The script calls
  `copyingDone()` immediately after `navigator.clipboard.writeText`; a denied
  clipboard promise is not caught in this repository's footer script.
- **Highlighting depends on class mode.** Keep `pygmentsUseClasses: true` and
  PaperMod's Chroma styles; Chroma emitted no inline styles in the verified
  build. Do not add inline colors or bypass the render hook without a
  separate approved theme/CSS change.
- **No raw HTML or external code embeds.** Raw HTML in Markdown is off, and
  there are no CDN scripts or third-party code embeds. Keep code in fenced
  Markdown blocks or inline code and avoid secrets.
- **Version/tooling note.** The QA harness requires Hugo 0.156.0 to match
  `.github/workflows/gh-pages.yaml`; the default `hugo` on a developer machine
  may be a different version. Pass `--hugo`/`HUGO_BIN` to a 0.156.0 binary
  for verification.
