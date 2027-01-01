# Patchwork Cove — Bob edition (review-only)

Companion Bob-authored edition of Patchwork Cove: full Bob harbour art, immediate victory and
objective progress feedback. The original live article, the original live embed
(`static/embeds/patchwork-cove.html`, SHA-256 `b58a8329…36b1`) and the approved `.artifacts/final/`
candidate are untouched. The new separate route is `static/embeds/patchwork-cove-bob.html`.

## Immediate victory (Bob edition)

Actual predicate in `src/patchwork-cove/sim.mjs`:

```js
// Objective / win predicate: collect ALL crates and bank ALL of their value before the bell.
// Targets are derived from the live crate list (never hard-coded thresholds).
function pcCheckVictory(s) {
  if (s.status !== 'running') return false;
  if (s.carried.length !== 0) return false;
  const totalCrates = s.crates.length;
  if (totalCrates === 0) return false;
  let totalValue = 0, collected = 0;
  for (const c of s.crates) {
    totalValue += c.value;
    if (c.collected) collected++;
    else return false;
  }
  return collected === totalCrates && s.banked === totalValue && (s.bankedCrates || 0) === totalCrates;
}
```

- Per step: pickup/bank → `pcCheckVictory(s)` → timeout. Full criteria on the 60.0 s final frame
  wins the tie; partial 115-point or unbanked-at-bell runs lose on the existing "Time's up!" card.
- On win: `status = 'won'`, `winAt` set, timer/score/physics/input frozen, `finishRun('won')` runs
  once (`finishCount` guards double finish), Victory overlay shows final score 140, remaining time,
  11/11 crates banked, ramp jumps, orca waves and a 148×46 replay button. Replay/restart/reset
  clear win state cleanly; pause is ignored once won.
- Attainability: deterministic input-only route on the default seed banks all 11 crates at 47.35 s
  (12.65 s left); browser QA reaches the same immediate win at 46.17 s (13.83 s left).
- Progress feedback: HUD Score `X/140`, cargo label switches `Cargo` → `Unbanked`, hint shows
  `Banked X/11 crates · X/140 pts — bank all 11 to win` or `Unbanked: N crate(s) — bank at the ring!`.
- A/B labels: **Old Classic = original 60-second score challenge (no explicit win; timeout end
  screen)**; **New Bob edition = immediate win when all 11 crates are banked**. Before victory the
  mechanics match; the game-ending condition differs.

## Bob-authored assets

All geometry is authored in Bob 2.0 `.pipe` files, exported to GLB at build time, then converted by
`convert.mjs` into compact palette/quantised vertex/index payloads (gzip base64) decoded once with
browser-native `DecompressionStream`; no runtime GLB loader, network or third-party runtime library.
If `DecompressionStream` is unavailable or decoding fails, `?art=bob` falls back to Classic art.

| Asset | `.pipe` | GLB | Source tris | Notes |
|---|---|---|---:|---|
| Tugboat + Teddy captain | `tugboat.pipe`, `teddy-captain.pipe` | `tugboat.glb`, `teddy-captain.glb` | 1,488 | Existing approved natural look-back/wave animation preserved |
| Friendly orca | `orca.pipe` | `orca.glb` | 432 | Same sim position, leap arc, yaw, scale and wave |
| Cargo crate | `crate.pipe` | `crate.glb` | 212 | Reused for 11 floating crates, carried stack and 6 world crate instances |
| Lighthouse | `lighthouse.pipe` | `lighthouse.glb` | 512 | Exact classic position, door faces bank ring, glowing lantern |
| Dock + crane | `dock.pipe` | `dock.glb` | 516 | Planks, pilings, railing, bollards, crane; crates reused from `crate.pipe` |
| Wooden sea ramp | `ramp.pipe` | `ramp.glb` | 296 | Exact ramp placement/slope, chevrons, rails, back wall |
| Island props | `island-props.pipe` | `island-props.glb` | 156 | Barrel + flag pole at classic coordinates |
| Red shore house | `house.pipe` | `house.glb` | 224 | Exact classic position/size |
| Rock | `rock.pipe` | `rock.glb` | 76 | Reused 11× (3 water rocks, 7 beach rocks, 1 islet) |
| Marker buoys | `buoy-red.pipe`, `buoy-white.pipe` | `buoy-red.glb`, `buoy-white.glb` | 108 | Reused 3× near harbour edges |
| Palm | `palm.pipe` | `palm.glb` | 152 | Reused 4× (3 island, 1 islet) |

Intentionally procedural (documented): far hills, clouds, island sand/grass base and the small islet
base — backdrop/terrain kept out of the art budget. Water, sky, lighting, collisions, hitboxes,
positions, camera and controls are unchanged.

## Rebuild (review-only)

```bash
# Bob 2.0 binary (workspace-local, untracked; SHA-256 checked against release SHA256SUMS)
mkdir -p .tools/bob && cd .tools/bob
curl -fsSL -O https://github.com/Bndrwe/bob/releases/download/v2.0/bob-macos-arm64
curl -fsSL -O https://github.com/Bndrwe/bob/releases/download/v2.0/SHA256SUMS
shasum -a 256 -c --ignore-missing SHA256SUMS && chmod +x bob-macos-arm64
cd ../../..

# Export every Bob .pipe source to GLB
for name in tugboat teddy-captain orca crate lighthouse ramp rock buoy-red buoy-white dock island-props house palm; do
  ./.tools/bob/bob-macos-arm64 eval --scene --out "src/patchwork-cove/bob/export/$name.glb" "src/patchwork-cove/bob/$name.pipe"
done

# GLB -> compact payload module, build Bob edition + A/B preview + source snapshot
node src/patchwork-cove/bob/convert.mjs
node src/patchwork-cove/bob/build-edition.mjs

# Deterministic tests + focused browser QA
node --test src/patchwork-cove/test.mjs src/patchwork-cove/test-immediate-win.mjs
node src/patchwork-cove/bob/qa-bob-edition.mjs
```

`build-edition.mjs` writes the new route `static/embeds/patchwork-cove-bob.html` and the review
artifacts under `.artifacts/immediate-win/`; it never writes the original live embed or
`.artifacts/final/`.

## Measured metrics (full Bob edition)

| Metric | Old Classic | New Bob edition | Delta |
|---|---:|---:|---|
| Standalone HTML bytes | 118,951 | 154,150 | +35,199 (+29.6%) |
| Scene triangles (`getState().tris`) | 12,680 | 13,404 | +724 (+5.7%) |
| Draw calls per frame | 24 | 24 | 0 |
| Bob art payload module | 0 | 43,126 B | 13 GLB exports total 318,412 B |
| Preview HTML bytes | — | 366,753 | both editions inlined |

Compaction: `build.mjs` tokenizer-based whitespace/comment compaction saves 27,034 B in the
current JS bundle; that is not a Bob feature and is reported separately. Natural captain animation
still uses one `bufferSubData` during active events (0 rest / 1 peak / 1 restore / 0 after) and 24
draw calls.

## Limits

- Review-only: no commit, push, PR, merge, deploy or live-site changes. New route is separate.
- Headless Chrome SwiftShader software WebGL2 screenshots; 390×844 is mobile emulation/touch, not a
  physical device; iOS Safari remains manual.
- Bob macOS binary is the release build for this machine; the Bob repo notes macOS/Windows builds are
  experimental compared with its proved Linux build. Bob is MIT-licensed (copyright (c) 2026 Andrew).
- Classic art remains available in the Bob standalone via `?art=classic` and as the clean fallback.
