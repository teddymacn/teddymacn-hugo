# Patchwork Cove: Teddy's Tide Run

A deterministic, single-file 3D WebGL2 browser game for the Hugo blog. It builds to
`static/embeds/patchwork-cove.html` (self-contained, strict CSP, no network, no dependencies,
no textures or external assets) and is embedded in the post
`content/blogs/patchwork-cove-teddys-tide-run/` through the sandboxed `{{< embed >}}` shortcode.

## Commands

```bash
# Build static/embeds/patchwork-cove.html from src/patchwork-cove
node src/patchwork-cove/build.mjs

# Deterministic simulation tests (node:test, ~0.15 s)
node --test src/patchwork-cove/test.mjs

# Standalone CDP browser QA (local Chrome + SwiftShader WebGL2, screenshots + results.json).
# Section 7 builds the real Hugo site and plays the embedded game inside the article iframe;
# it needs Hugo 0.156.0 (pass --hugo <bin> or set HUGO_BIN).
node src/patchwork-cove/game-qa.mjs --out /tmp/patchwork-cove-qa

# Repo blog QA (Hugo 0.156.0 required)
node tools/qa/visual-qa.mjs --tier smoke --out /tmp/qa-smoke
node tools/qa/visual-qa.mjs --tier full --out /tmp/qa-full
```

## Architecture

| File | Role |
|---|---|
| `sim.mjs` | Pure deterministic fixed-step (1/60 s) simulation: seeded PRNG (mulberry32), boat handling, collisions, water height, crates, bank ring, ramp launch, orca cycle + wave, boost, timer, events. No DOM/WebGL/timers/`Math.random`. |
| `render.mjs` | Raw WebGL2 renderer: procedural low-poly harbour, lit + water + sky + particle shaders, follow camera, carried stack, decals, particles, HUD sync. Never mutates sim state. |
| `main.mjs` | Canvas/DPR/resize, keyboard + pointer/touch input, overlays, fixed-accumulator rAF loop, visibility/offscreen pause, context loss/restore, WebGL fallback, `window.__patchworkCove` test hooks. |
| `template.html` | HTML/CSS shell (CSP meta, HUD, overlays, touch controls). `build.mjs` inlines the three modules into it. |
| `build.mjs` | Strips module syntax, validates CSP/no external tags/`</script`, writes the single HTML file. |
| `test.mjs` | 14 `node --test` suites covering scoring rules, collisions, ramp, orca, determinism and scripted playability. |
| `game-qa.mjs` | Standalone CDP QA (desktop 1440×900, compact 1440×260 embed card, mobile 390×844 touch, 320×640, landscape 844×390, sandboxed opaque-origin iframe, and the built article page at `/blogs/patchwork-cove-teddys-tide-run/` at 1440×900 + 390×844 in light and dark with the game started inside the 620px iframe). |

Build order in the bundle: `sim.mjs`, `render.mjs`, `main.mjs` inside one IIFE. Top-level names are
prefixed (`PC_`, `pc*`, `R.`) to stay collision-free.

## Gameplay

- 60-second seeded run. 9 yellow crates (10 pts) + 2 bonus crates (25 pts): one seeded in open water,
  one floating over the sea-ramp jump arc. 140 points total, 115 reachable without the ramp.
- **Immediate victory (Bob edition):** `pcCheckVictory(s)` ends the run the moment every crate is
  collected, nothing is carried and the banked value equals the total crate value (140, derived from
  the crate list). The check runs after pickup/bank and before timeout, so a bank on the final 60.0 s
  step wins the tie; partial 115-point or unbanked runs still lose on the existing "Time's up!" card.
  On victory the timer, controls, physics and score freeze and a Victory screen shows final score,
  remaining time and replay. The HUD shows score X/140, banked X/11 crates and an Unbanked cargo cue.
- The original Classic standalone (`.artifacts/final/patchwork-cove-classic.html`, baseline hash
  `b58a8329…36b1`) remains the untouched 60-second score challenge with no explicit win state.
- Score only increases when cargo is banked inside the glowing lighthouse ring. Unbanked cargo at the
  bell is lost and reported on the end card.
- The wooden sea ramp launches the boat (vertical arc + landing splash); the jump bonus crate can only
  be collected in the air.
- A friendly orca telegraphs for 2.6 s (ripple rings + bobbing diamond), surfaces, and sends an
  expanding 3D ring wave (water swell + foam ring) that lifts and briefly wobbles the boat. It never
  fails the run.
- Boost drains a meter (30/s) and regenerates (16/s); it only works under forward throttle on water.

## Controls

- **Desktop:** `WASD` / arrow keys steer and throttle, `Space` boosts, `Esc` / `P` pauses.
- **Touch:** drag the bottom-left joystick to steer and throttle; hold the bottom-right `BOOST`
  button; pause button top-right. Pointer capture handles release, `pointercancel` and
  `lostpointercapture`; `touch-action: none` is set on the game surface and controls.
- Keyboard `preventDefault` only applies to game keys while the run is active or paused.

## Test hooks (`window.__patchworkCove`)

- `start(seed?)` — start a fresh run (default: `?seed=` or 20270101), real-time loop.
- `pause()` / `resume()` — pause and resume (resume returns to real-time).
- `restart(seed?)` — reset deterministically with `seed` or the current run's seed.
- `getState()` — snapshot: time, remaining, score, banked, carried, lost, crates (collected flags),
  boat pose, boost, input, orcaEvents, waveEvents, stats, plus runtime (`manual`, `gl`, `renderScale`,
  `canvas`, `tris`, `loop`).
- `setInput({x, y, boost})` — set clamped sim input (`x` steer −1..1, `y` throttle −1..1).
- `step(n, opts?)` — switch to manual mode (rAF stepping stops) and advance `n` fixed steps.
  `opts.render === false` skips the redraw for fast scripted runs. Returns `getState()`.
- `getSummary()` — compact summary (banked/final score, lost cargo, crates, ramp jumps, orca hits).
- `probePixels()` — render and read back the WebGL framebuffer (QA evidence: non-blank fraction,
  distinct colours, triangle count).
- Debug query `?nowebgl=1` forces the "WebGL not available" fallback UI (used by QA).

## Rendering & performance notes

- Native WebGL2, one lit vertex-colour shader, one analytic wave water shader (shared height function
  with the sim), fullscreen sky gradient, billboard particle batch. Geometry is merged per model
  (static world, boat+Teddy, orca, crate, rings, diamond) — roughly 12.5k triangles in total.
- No per-frame allocations in the loop: preallocated matrices, uniform ring/shore arrays, fixed
  particle pool, HUD text updated only on change, event cursors for particle bursts.
- DPR capped at 2 (desktop) / 1.5 (touch or narrow viewports), adaptive render scale 1.0 → 0.55 when
  the smoothed frame time exceeds 24 ms.
- No loop runs before Start or while paused/hidden/offscreen; `visibilitychange` and
  IntersectionObserver pause the run; `webglcontextlost` pauses and shows a restoring overlay,
  `webglcontextrestored` rebuilds GL resources and resumes.
- No audio, no storage, no cookies, no pointer lock, no fullscreen, no external requests.

## Overlay & embed notes

- Normal start overlay (viewport height >= 471 px) shows title, kicker, description, a balanced 2×2
  controls grid, Start button and seed line. At <= 470 px height (for example the 260 px home-stream
  inline preview or a landscape phone) a compact overlay keeps the title, a one-line controls hint
  and the Start button, hiding the description and controls grid.
- Compact End overlay: at viewport heights <= 420 px (260 px desktop feed cards, 340 px mobile feed
  cards, landscape phones) the End card hides the prose lost-cargo line, puts the four stats in one
  row and shrinks score/padding so the 148x46 "Play again" button sits fully inside the card and
  viewport with no internal scroll (verified at 1440x260, 600x260, 390x340, 320x340 and in the 620 px
  article iframe). Normal End overlay is unchanged at >= 421 px height.
- The `<meta name="viewport">` tag is added by `main.mjs` only when the game is the top-level
  document; inside an embed iframe the iframe's CSS box is the viewport, so mobile layouts are not
  rescaled.
- Touch targets: every interactive control is at least 44x44 px. Primary `.btn` buttons (Start run,
  Resume, Restart, Play again) are 148x46 px (min-width 148, min-height 46) in normal, <=470px compact
  and <=300px compact layouts; the pause button is 44x44 px; joystick and BOOST are larger (>=76 px).
  `game-qa.mjs` asserts these sizes at desktop, 260px embed card, 390x844, 320x640, 844x390,
  390x340 / 320x340 mobile feed cards and inside the 620px article iframe.
- Built-article mobile QA screenshots use `deviceScaleFactor: 1`: headless CDP scales out-of-process
  (sandboxed) iframe viewports by launch-DSF / override-DSF, which would halve the iframe viewport at
  DPR 2. Top-level mobile QA sections still run at DPR 2.
