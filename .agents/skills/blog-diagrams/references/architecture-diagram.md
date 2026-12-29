# Existing `architecture-diagram` notes

`layouts/shortcodes/architecture-diagram.html` and
`assets/css/extended/architecture-diagram.css` implement the first post's
architecture flow. They are a worked example of the diagram rules, not a
reusable template.

## Content and trust boundaries

The diagram shows:

- **Me** — human in the loop.
- **Cloud** — ChatGPT Dot (cloud orchestrator, no local access) and Slack
  channel (cloud, free tier, sole integration).
- **Home machine** — Orca bot and local coding workers.
- **Cloud inference** — Fireworks AI running DeepSeek V4.1 Flash 1214, shown
  as a separate dashed branch off the home-machine rail.
- **Publishing — owner approval** — GitHub pull request (owner approves
  merge) → GitHub Pages (auto deploy) → teddyma.cn (live site).

All selectors in the CSS are scoped under `.d7-arch` (the figure wrapper uses
`.d7-arch-fig`). Connectors are decorative spans with `aria-hidden="true"`;
groups use `role="group"` and `aria-label`; visible labels and borders carry
meaning so colour is never the only cue.

## Layout behavior

- Mobile-first: a single-column grid with visible boundary groups and a
  branch rail for Cloud inference; the publishing group follows on the same
  rail.
- At `min-width: 1000px`, the same groups lay out as a three-row horizontal
  grid with the Cloud inference branch beside the home-machine rail.
- Tokens define separate light and dark values for cloud (teal/blue), home
  machine (warm ochre/sage), approval (terracotta), and publishing (neutral).
  Dark tokens apply through `:root[data-theme="dark"]` and
  `@media (prefers-color-scheme: dark)` with `:root[data-theme="auto"]`.
- Usage is a bare shortcode call: `{{< architecture-diagram >}}`.

## When to author a new diagram

Do not edit or reuse this shortcode for a different architecture or to change
its facts. Create a new shortcode and CSS file following the procedure in
`../SKILL.md`, with its own root class and light/dark tokens. Keep the new
markup local and semantic with no JS, CDN, or external assets, and verify no
horizontal page overflow at 320–390px or desktop.
