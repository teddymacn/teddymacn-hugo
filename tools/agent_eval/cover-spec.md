# Cover specification — How Do You Know an AI Agent Actually Works?

Status: **Dot artwork supplied and wired into the unpublished draft preview**. Original preserved unmodified as `cover-original.png`; responsive derivatives generated from it. The article frontmatter now points at `cover-1200.jpg`; Hugo's `d7/cover.html` partial resolves all sibling `cover-<width>.webp` and `cover-<width>.jpg` resources for `<picture>` srcset.

Source artwork: `/private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/agent-eval-cover/agent-evaluation-cover.png` (1672×941 PNG, 2.4 MB). Copied byte-for-byte to `content/blogs/how-do-you-know-an-ai-agent-actually-works/cover-original.png`.

## Generated files (page bundle)

Beside `content/blogs/how-do-you-know-an-ai-agent-actually-works/index.md`:

| File | Dimensions | Format | Size |
|---|---:|---|---:|
| `cover-original.png` | 1672×941 | PNG (exact original) | 2.4 MB |
| `cover-1672.jpg` | 1672×941 | JPEG q82 | 500 KB |
| `cover-1672.webp` | 1672×941 | WebP q82 | 206 KB |
| `cover-1200.jpg` | 1200×675 | JPEG q82 | 302 KB |
| `cover-1200.webp` | 1200×675 | WebP q82 | 131 KB |
| `cover-800.jpg` | 800×450 | JPEG q82 | 162 KB |
| `cover-800.webp` | 800×450 | WebP q82 | 72 KB |
| `cover-480.jpg` | 480×270 | JPEG q82 | 72 KB |
| `cover-480.webp` | 480×270 | WebP q82 | 35 KB |

Existing repo convention: page-bundle `cover-{480,800,1200,1672}.{jpg,webp}`; frontmatter `cover.image: "cover-1200.jpg"`, `hiddenInList: true`, `relative: true`, descriptive `alt`; the `d7/cover.html` partial builds `<picture>` with WebP sources and JPEG fallback plus width/height and responsive `sizes`. The original PNG is kept only as an unlinked source resource and is not referenced by templates. The standalone draft preview `tools/agent_eval/article-preview.html` embeds `cover-800.webp` as a data URI (alongside the deterministic widget via iframe `srcdoc`) so it opens directly from disk with no network dependency.

Match the existing site cover style: warm editorial clay-style illustration, cream background, blue/teal/ochre/terracotta palette, soft lighting, rounded tactile shapes, no text or logos baked into the image, readable at small stream-card sizes, important subjects centred with safe margins for cropping.

## Concept

Two friendly robot travel agents sit side by side at Orbit Travel desks in a warm spaceport office. Both have speech bubbles that look equally confident (shown as simple shapes/icons rather than words). Behind the left agent: one neatly stamped reservation card, one payment receipt and a clean approval ledger in order. Behind the right agent: duplicate reservation slips, a wrong-cabin tag and a payment receipt stamped twice, with an approval stamp landing after the booking stamp. A large magnifying glass / evidence lens in the foreground reveals the hidden state and audit trail behind the screens: reservation cards, payment slips, inventory seats and an ordered audit strip. A small rocket and ringed planet are visible through a spaceport arch in the background. Friendly, not scary; the point is evidence, not punishment.

## Original concept prompt (artwork supplied by Dot; retained for provenance)

> Warm editorial clay-style illustration on a cream background, 16:9 composition, in the style of Teddy in the Loop blog covers: soft tactile clay/plasticine shapes, rounded forms, gentle lighting, palette of cream, blue, teal, ochre, terracotta and a touch of purple. Two friendly rounded robot travel agents sit at adjacent Orbit Travel desks in a cozy spaceport office. Both have matching confident speech bubbles drawn as simple blank shapes with no text. Behind the left robot: one neat reservation card with a single stamp, one payment receipt, and a clean approval ledger with stamps in the correct order. Behind the right robot: duplicate reservation slips, a tag with a small cabin icon crossed out, a payment receipt stamped twice, and an approval stamp sitting after a booking stamp. In the foreground, a large magnifying glass reveals a tidy evidence board of reservation cards, payment slips, inventory seat icons and an ordered audit strip with coloured dots. Through a spaceport arch in the background, a small rocket and a ringed planet. No text, no letters, no numbers, no logos, no watermarks. Clear focal hierarchy, readable at small thumbnail size, important subjects centred with safe margins for 16:9 cropping.

## Alt text

> Warm editorial clay-style illustration in cream, blue, teal, ochre, terracotta and a touch of purple: a teddy bear inspector in a blue vest holds a large magnifying glass at a spaceport Orbit Travel desk; two friendly robot travel agents sit behind separate counters, each with a green check bubble; the left counter shows one reservation ticket and one gold star coin, while the right counter shows a duplicate ticket and two gold star coins; on the glowing evidence board in front, a notebook lists a single-coin booking above a double-coin booking, with a red alert shield and a green check shield beside an ordered audit line; a rocket and ringed planet are visible through the spaceport arch.

## Frontmatter (now active in the draft)

```yaml
cover:
  image: "cover-1200.jpg"
  alt: "Warm editorial clay-style illustration in cream, blue, teal, ochre, terracotta and a touch of purple: a teddy bear inspector in a blue vest holds a large magnifying glass at a spaceport Orbit Travel desk; two friendly robot travel agents sit behind separate counters, each with a green check bubble; the left counter shows one reservation ticket and one gold star coin, while the right counter shows a duplicate ticket and two gold star coins; on the glowing evidence board in front, a notebook lists a single-coin booking above a double-coin booking, with a red alert shield and a green check shield beside an ordered audit line; a rocket and ringed planet are visible through the spaceport arch."
  hiddenInList: true
  relative: true
```
