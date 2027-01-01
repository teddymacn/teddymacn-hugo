#!/usr/bin/env node
// Build the review-only Bob edition outputs:
//  - static/embeds/patchwork-cove-bob.html (new distinct Bob route; original static/embeds/patchwork-cove.html untouched)
//  - .artifacts/immediate-win/patchwork-cove-bob.html (default Bob art + immediate win + progress HUD)
//  - .artifacts/immediate-win/patchwork-cove-classic.html (byte-for-byte baseline copy)
//  - .artifacts/immediate-win/patchwork-cove-ab-preview.html (portable self-contained A/B comparison, clearly labelled)
//  - .artifacts/immediate-win/source/ (uncommitted Bob edition source snapshot)
// Never writes .artifacts/final/ or the original live embed.
// Usage: node src/patchwork-cove/bob/build-edition.mjs [--out .artifacts/immediate-win]

import { mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { buildHtml } from '../build.mjs';

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(DIR, '../../..');
function arg(name, fallback) { const eq = process.argv.find((a) => a.startsWith(`--${name}=`)); if (eq) return eq.slice(name.length + 3); const i = process.argv.indexOf(`--${name}`); return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback; }
const OUT = resolve(ROOT, arg('out', '.artifacts/immediate-win'));
const SRC = join(OUT, 'source');
const BASELINE = join(ROOT, '.artifacts/baseline/patchwork-cove.baseline.html');
const BOB_ROUTE = join(ROOT, 'static/embeds/patchwork-cove-bob.html');
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

function main() {
  mkdirSync(OUT, { recursive: true });
  mkdirSync(join(OUT, 'screenshots'), { recursive: true });
  const html = buildHtml();
  const artRe = /const artParam\s*=\s*params\.get\('art'\)\s*===\s*'bob'\s*\?\s*'bob'\s*:\s*'classic';/;
  if (!artRe.test(html)) throw new Error('Could not find artParam line in built embed');
  const bobHtml = html.replace(artRe, "const artParam=params.get('art')==='classic'?'classic':'bob';");
  writeFileSync(join(OUT, 'patchwork-cove-bob.html'), bobHtml, 'utf8');
  mkdirSync(dirname(BOB_ROUTE), { recursive: true });
  writeFileSync(BOB_ROUTE, bobHtml, 'utf8');

  const classicHtml = readFileSync(BASELINE, 'utf8');
  writeFileSync(join(OUT, 'patchwork-cove-classic.html'), classicHtml, 'utf8');

  // Portable self-contained A/B preview: old Classic vs new Bob edition, clearly labelled.
  const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
  const preview = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Patchwork Cove — Old Classic vs New Bob edition</title>
<style>
  html,body{margin:0;height:100%;background:#0e1722;color:#fff;font:600 15px/1.25 system-ui,-apple-system,sans-serif;overflow:hidden}
  body{display:flex;flex-direction:column}
  #bar{flex:0 0 auto;display:flex;align-items:center;gap:8px 10px;flex-wrap:wrap;padding:8px 14px;box-sizing:border-box;background:#101c2b;border-bottom:1px solid #26384d}
  #bar strong{font-size:14px;letter-spacing:.02em;white-space:nowrap}
  #bar button{border:0;border-radius:999px;padding:9px 14px;min-width:118px;min-height:44px;text-align:center;font:inherit;cursor:pointer;background:#22354b;color:#d8e4f2;box-sizing:border-box;white-space:nowrap}
  #bar button.on{background:#ffd65a;color:#182433}
  #note{flex:1 1 280px;min-width:0;font-weight:500;color:#b9c9da;font-size:11.5px;line-height:1.35}
  iframe{flex:1 1 auto;min-height:0;display:block;width:100%;border:0;background:#0b1520}
  @media (max-width:760px){
    #bar{padding:7px 10px;gap:6px 8px}
    #bar strong{display:none}
    #bar button{flex:1 1 0;min-width:0;min-height:44px;padding:9px 8px;font-size:13.5px}
    #note{flex-basis:100%;font-size:10px;line-height:1.3}
  }
</style></head><body>
<div id="bar"><strong>Patchwork Cove — edition comparison</strong><button id="b-classic">Old Classic</button><button id="b-bob" class="on">New Bob edition</button><span id="note">Old Classic = original 60-second score challenge (no early win; timeout end screen). New Bob edition = immediate win when all 11 crates are banked. Before victory, mechanics match; the game-ending condition differs.</span></div>
<iframe id="game" title="Patchwork Cove edition game"></iframe>
<script>
const DATA = { classic: '${b64(classicHtml)}', bob: '${b64(bobHtml)}' };
const frame = document.getElementById('game');
function decode(s) { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new TextDecoder().decode(u); }
function show(v) {
  frame.srcdoc = decode(DATA[v]);
  document.getElementById('b-classic').className = v === 'classic' ? 'on' : '';
  document.getElementById('b-bob').className = v === 'bob' ? 'on' : '';
  document.title = 'Patchwork Cove — ' + (v === 'classic' ? 'Old Classic (60-second score challenge)' : 'New Bob edition (immediate win)');
}
document.getElementById('b-classic').onclick = () => show('classic');
document.getElementById('b-bob').onclick = () => show('bob');
show('bob');
</script>
</body></html>
`;
  writeFileSync(join(OUT, 'patchwork-cove-ab-preview.html'), preview, 'utf8');

  // Source snapshot (uncommitted working tree files).
  rmSync(SRC, { recursive: true, force: true });
  mkdirSync(SRC, { recursive: true });
  const copy = (rel) => {
    const from = join(ROOT, rel);
    if (!existsSync(from)) return;
    const to = join(SRC, rel);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  };
  for (const f of ['sim.mjs', 'render.mjs', 'main.mjs', 'template.html', 'build.mjs', 'README.md', 'test.mjs', 'test-immediate-win.mjs']) copy('src/patchwork-cove/' + f);
  const bobFiles = ['README.md', 'convert.mjs', 'build-edition.mjs', 'qa-bob-edition.mjs', 'qa-companion-post.mjs', 'finalize-package.mjs', 'ab-shot.mjs', 'natural-shot.mjs', 'overlap.mjs', 'perf.mjs', 'build-final.mjs', 'final-verify.mjs',
    'tugboat.pipe', 'teddy-captain.pipe', 'orca.pipe', 'crate.pipe', 'lighthouse.pipe', 'ramp.pipe', 'rock.pipe', 'buoy-red.pipe', 'buoy-white.pipe', 'dock.pipe', 'island-props.pipe', 'house.pipe', 'palm.pipe'];
  for (const f of bobFiles) copy('src/patchwork-cove/bob/' + f);
  for (const f of ['boat-art.mjs', 'tugboat.glb', 'teddy-captain.glb', 'orca.glb', 'crate.glb', 'lighthouse.glb', 'ramp.glb', 'rock.glb', 'buoy-red.glb', 'buoy-white.glb', 'dock.glb', 'island-props.glb', 'house.glb', 'palm.glb']) copy('src/patchwork-cove/bob/export/' + f);

  console.log('Built Bob edition outputs in', OUT);
  console.log('  bob html:', Buffer.byteLength(bobHtml), 'bytes', sha(bobHtml));
  console.log('  classic:', Buffer.byteLength(classicHtml), 'bytes', sha(classicHtml));
  console.log('  preview:', Buffer.byteLength(preview), 'bytes', sha(preview));
}
main();
