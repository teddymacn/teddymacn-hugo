---
title: "I Tried Bob on My AI-Built 3D Browser Game"
date: 2027-01-01T20:30:00Z
author: Teddy
summary: "Bob caught my attention today as a trending 3D modeling tool built for AI agents, so I tried it on my existing 3D browser game to see what it brings to asset creation, visuals and performance."
format: interactive
hideStreamMedia: true
streamPlayLabel: "I Tried Bob — Patchwork Cove Bob edition"
tags: ["AI", "Agentic Coding", "Orca", "Bob", "3D", "WebGL"]
draft: false
cover:
  image: "cover-1200.jpg"
  alt: "Bob edition gameplay render for I Tried Bob on My AI-Built 3D Browser Game: Teddy in the blue tugboat beside a floating yellow cargo crate, with the Bob-authored dock, red shore house, sea ramp, lighthouse, palms, rocks and glowing bank ring in the toy harbour."
  hiddenInList: true
  relative: true
---

Bob caught my attention today as a trending 3D modeling tool built for AI agents. Rather than build a throwaway demo, I tried it on an existing playable game — [Patchwork Cove: Teddy's Tide Run](/blogs/patchwork-cove-teddys-tide-run/) — to see what it brings to asset creation, visuals and performance.

This is a companion edition, not a replacement. The [original post](/blogs/patchwork-cove-teddys-tide-run/) and the original game at `/embeds/patchwork-cove.html` stay byte-for-byte untouched. The Bob edition lives at a separate route, keeps the same harbour, controls, physics, collisions, camera and scoring, and adds two things I wanted when playing it: a full Bob-authored harbour and a clear way to win.

## Play: Patchwork Cove — Bob edition

Collect all 11 cargo crates (140 points) and bank them inside the glowing lighthouse ring before the 60-second bell rings. The moment the last crate is banked, the run ends in a **Victory** screen with the final score, time remaining and a replay button. If you only bank part of the haul — for example 115 without the ramp-jump crate — the run continues to the bell and ends as a loss.

**Desktop:** WASD or arrow keys to steer and throttle, Space to boost, Esc or P to pause. **Mobile:** drag the left pad and hold Boost. No account, API key or download required.

{{< embed src="/embeds/patchwork-cove-bob.html" title="Patchwork Cove — Bob edition playable 3D harbour game" caption="Bob edition: all 11 crates banked wins immediately; partial hauls still run to the bell." height="620" >}}

## What changed

The gameplay contract is intentionally narrow. Cargo behaviour, thresholds, boat physics, hitboxes, camera, keyboard and touch controls are unchanged, and the Teddy look-back/wave animation is still visual-only and separate from the simulation. What changed is the art pipeline and the ending:

- **Bob-authored harbour art.** The tugboat and Teddy captain are joined by Bob models for the friendly orca, lighthouse, reusable cargo crates, dock and crane, wooden sea ramp, rocks, marker buoys, palms, red shore house and island props. The water, sky, lighting, island sand/grass base, far hills and clouds stay procedural so the playable silhouettes get the detail budget.
- **Build-time geometry only.** Every Bob `.pipe` source is exported to GLB at build time, then packed by a local converter into compact palette/quantised vertex/index payloads. There is no runtime GLB loader, no network request and no third-party runtime library; the payload is decoded once with the browser's native `DecompressionStream`, with a clean fallback to the Classic art if that is unavailable.
- **Immediate victory and progress feedback.** Classic was a 60-second score challenge with no explicit win state: even a 140-point run ended at the time-up score card. The Bob edition checks `pcCheckVictory(s)` after pickups and banking and before the timeout: all crates collected, nothing carried, and banked value equal to the total crate value (140, derived from the crate list rather than hard-coded). On a win the timer, controls, physics and score freeze; a final-frame bank takes precedence over the bell; replay starts a fresh run. The HUD now shows banked score out of 140, banked crates out of 11 and an "Unbanked" cargo cue when you are carrying cargo.
- **Classic remains the 60-second score challenge.** Classic was a score challenge, not a win/loss run: it ends at the timer and reports the banked score. The A/B preview labels it "Old Classic — 60-second score challenge" and the Bob edition "New Bob edition — immediate win". Before victory the mechanics match; the game-ending condition differs.

{{< image src="images/desktop-classic-vs-bob.png" alt="Side-by-side gameplay at the same seed and pose: old Classic on the left, new Bob edition on the right" caption="Same seed and pose: old Classic (left) and new Bob edition (right). Before victory the mechanics match; the HUD and ending differ." width="1484" height="528" >}}

{{< image src="images/desktop-bob-orca.png" alt="Bob edition gameplay showing the Bob-authored orca leaping beside the boat, with the Bob lighthouse, dock, ramp, crates, rocks and palms" caption="The Bob-authored orca surfaces with its wave beside the boat; the lighthouse, dock, ramp, crates, rocks and palms are all Bob exports placed at the original gameplay coordinates." width="1440" height="900" >}}

## Why Bob fits an agent-built game

[Bob](https://github.com/Bndrwe/bob) is a small 3D modeling, lighting and rendering engine for AI agents, written in Rattle and released under the MIT license. The idea is not to replace a DCC tool for hand modelling. It is to let an agent write a short declarative `.pipe` script, run one local command, and get back a GLB plus compact checks — closed solid, holes, volume, size, near-touching parts — so it can fix its own mistakes without a round trip through a GUI.

For this game that meant every new asset could stay small, reproducible and offline:

```bash
# .pipe -> GLB (Bob 2.0, verified release binary)
./.tools/bob/bob-macos-arm64 eval --scene --out src/patchwork-cove/bob/export/lighthouse.glb src/patchwork-cove/bob/lighthouse.pipe

# GLB exports -> compact renderer-native payloads (welded, palette, quantised, gzip base64)
node src/patchwork-cove/bob/convert.mjs

# Build the separate Bob edition route (original live embed is not touched)
node src/patchwork-cove/bob/build-edition.mjs
```

I used Bob release **v2.0** (`bob-macos-arm64`, SHA-256 verified against the release's `SHA256SUMS`; kept workspace-local in the untracked `.tools/bob/` folder, no permanent install). The repo describes the macOS build as experimental compared with its proved Linux binary, which is a fair caveat.

## Honest numbers

The Bob edition is a different, larger single HTML file than the Classic one: it keeps the original procedural fallback models and adds the compact Bob art payload plus the new objective/win UI. It still uses the same 24 draw calls per frame because the static Bob harbour is merged into the existing world mesh and the crate/rock/buoy/palm geometry is reused.

{{< comparison-table >}}
caption: "Bundle bytes before and after (one shared 0–160,000 B scale)"
labelHeading: "Byte metric"
beforeHeading: "Old Classic"
afterHeading: "New Bob edition"
max: 160000
note: "The Classic standalone is untouched at 118,951 B. Scene triangles are 12,680 vs 13,404 (+5.7%); draw calls stay at 24 per frame in both editions."
rows:
  - label: "Standalone HTML bytes"
    before: "118,951 B"
    after: "154,150 B"
    beforeBar: 118951
    afterBar: 154150
    trend: "+29.6% larger"
  - label: "Compact Bob art payload inside the HTML"
    before: "0 B (procedural)"
    after: "43,126 B"
    beforeBar: 0
    afterBar: 43126
    trend: "added"
{{< /comparison-table >}}

Two accounting notes so the numbers do not get mixed up. First, the 13 Bob GLB exports total 318,412 bytes; the compact renderer-native module is 43,126 bytes (about 13.5% of the GLBs) and is generated at build time, not loaded at runtime. Second, `build.mjs`'s tokenizer-based whitespace/comment compaction saves 27,034 B in the current JS bundle; that compaction is not a Bob feature, it simply keeps the larger edition smaller than an uncompacted build. The scene triangle split is:

{{< data-table >}}
caption: "Scene triangles: old Classic vs new Bob edition"
labelHeading: "Edition"
valueHeading: "Triangles"
max: 13404
note: "Both editions render 24 draw calls per frame. The Bob static world mesh merges 4,744 triangles after reusing 11 rocks, 6 crates, 3 buoys and 4 palms; the Classic scene is 12,680 triangles."
rows:
  - label: "Old Classic (procedural world)"
    value: "12,680"
    bar: 12680
    tone: "neutral"
  - label: "New Bob edition (full Bob harbour)"
    value: "13,404"
    bar: 13404
    tone: "teal"
{{< /data-table >}}

The per-asset Bob triangle split (before reuse) is:

{{< data-table >}}
caption: "Bob-authored asset triangles before reuse (world instances share these meshes)"
labelHeading: "Bob asset"
valueHeading: "Triangles"
max: 1488
note: "The static world mesh merges 4,744 triangles after reuse: 11 rock instances, 6 crate instances, 3 buoys and 4 palms. Scene total is 13,404 triangles including water, rings, particles and backdrop."
rows:
  - label: "Tugboat + Teddy captain (animated)"
    value: "1,488"
    bar: 1488
    tone: "teal"
  - label: "Lighthouse"
    value: "512"
    bar: 512
    tone: "ochre"
  - label: "Dock + crane"
    value: "516"
    bar: 516
    tone: "ochre"
  - label: "Wooden sea ramp"
    value: "296"
    bar: 296
    tone: "ochre"
  - label: "Friendly orca"
    value: "432"
    bar: 432
    tone: "teal"
  - label: "Cargo crate (reused 6× in world + 11 floating + stack)"
    value: "212"
    bar: 212
    tone: "teal"
  - label: "Red shore house"
    value: "224"
    bar: 224
    tone: "neutral"
  - label: "Island props (barrel + flag pole)"
    value: "156"
    bar: 156
    tone: "neutral"
  - label: "Rock (reused 11×)"
    value: "76"
    bar: 76
    tone: "neutral"
  - label: "Marker buoy (two variants, reused 3×)"
    value: "108"
    bar: 108
    tone: "neutral"
  - label: "Palm (reused 4×)"
    value: "152"
    bar: 152
    tone: "neutral"
{{< /data-table >}}

## Winning clearly, and losing honestly

The win rule is deliberately boring to read in code: every crate must be collected, nothing may still be carried, and the banked value must equal the sum of all crate values. Because the target is derived from the crate list, changing a crate's value changes the target automatically; there is no magic 140 in the predicate. The check runs before the timeout on each step, so banking the final crate on the exact 60.0-second step wins the tie instead of losing it. In the Bob edition, a partial 115-point run, or all 11 crates collected but still unbanked when the bell rings, still ends on the existing "Time's up!" loss card.

Is 140 actually attainable in 60 seconds? Yes. A deterministic input-only route on the default seed (no teleporting, only steer/throttle/boost inputs) banks all 11 crates at **47.35 s**, with 12.65 s left; the browser QA run reaches the same immediate win at 46.17 s with 13.83 s left. The tests cover the immediate win, partial-score timeout loss, unbanked-at-timeout loss, final-frame tie precedence, pause/restart/reset, no double finish, timer/control/score freeze and replay after a win.

{{< image src="images/desktop-win.png" alt="Immediate victory screen in the Bob edition showing final score 140, 0:14 remaining, 11/11 crates banked and a Play again button" caption="The immediate victory screen: final score, remaining time, crates banked and replay. The run freezes as soon as the 11th crate is banked." width="1440" height="900" >}}

{{< gallery >}}
{{< gallery-item src="images/desktop-progress.png" alt="Desktop progress HUD showing score out of 140 and banked crates out of 11" caption="Progress during play: score 0/140, banked 0/11 and the objective hint." >}}
{{< gallery-item src="images/mobile390-progress.png" alt="390px mobile progress HUD showing Unbanked cargo cue" caption="390px touch layout: Unbanked cargo cue and banked 2/11." >}}
{{< gallery-item src="images/mobile390-win.png" alt="390px mobile victory screen with final score, time remaining and Play again" caption="390px victory screen with the replay button inside the viewport." >}}
{{< /gallery >}}

{{< image src="images/mobile390-classic-vs-bob.png" alt="Mobile 390px comparison: old Classic left, new Bob edition right" caption="At 390px the Classic (left) and Bob (right) editions keep the same touch layout; Bob adds the objective progress HUD and the new harbour art." width="824" height="922" >}}

## Notes and limits

- The screenshots and browser checks ran in headless Chrome with SwiftShader software WebGL2. The 390px pass uses mobile layout and touch emulation, not a physical phone; iOS Safari remains a manual check.
- Bob's macOS binary is the release build for this machine; the Bob repo notes macOS/Windows binaries are experimental compared with its proved Linux build. Bob is MIT-licensed, copyright (c) 2026 Andrew; the game source keeps its own MIT/CC-BY-ND-NC attribution.
- The world mesh keeps far hills, clouds and the island sand/grass base procedural because they are backdrop/terrain, and because merging Bob instances into one static world mesh keeps draw calls at 24 and scene triangles within +5.7% of Classic.
- Before victory, the two editions share the same mechanics; their game-ending condition differs, and Classic remains a 60-second score challenge rather than a win-at-timeout game.
