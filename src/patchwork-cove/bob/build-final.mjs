#!/usr/bin/env node
// Assemble the self-contained review package in .artifacts/final/.
// No network, no dependencies. Usage: node src/patchwork-cove/bob/build-final.mjs

import { mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync, statSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { build } from '../build.mjs';

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(DIR, '../../..');
function arg(name, fallback) { const eq = process.argv.find((a) => a.startsWith(`--${name}=`)); if (eq) return eq.slice(name.length + 3); const i = process.argv.indexOf(`--${name}`); return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback; }
const OUT = resolve(arg('out', join(ROOT, '.artifacts/final')));
const SHOTS = join(OUT, 'screenshots');
const SRC = join(OUT, 'source');
const BASELINE = join(ROOT, '.artifacts/baseline/patchwork-cove.baseline.html');
const EMBED = join(ROOT, 'static/embeds/patchwork-cove.html');

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function main() {
  const built = build();
  const keep = {};
  for (const f of ['perf.json', 'verify-results.json', 'metrics.json']) {
    if (existsSync(join(OUT, f))) keep[f] = readFileSync(join(OUT, f));
  }
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(SHOTS, { recursive: true });
  mkdirSync(SRC, { recursive: true });
  for (const [f, data] of Object.entries(keep)) writeFileSync(join(OUT, f), data);

  // 1. Classic standalone = untouched baseline embed from origin/main (118,951 bytes).
  if (!existsSync(BASELINE)) throw new Error('Missing baseline embed at .artifacts/baseline/patchwork-cove.baseline.html');
  const classicHtml = readFileSync(BASELINE, 'utf8');
  writeFileSync(join(OUT, 'patchwork-cove-classic.html'), classicHtml, 'utf8');

  // 2. Bob standalone = current embed with Bob art as the default (and ?art=classic to compare).
  let bobHtml = readFileSync(EMBED, 'utf8');
  const artRe = /const artParam\s*=\s*params\.get\('art'\)\s*===\s*'bob'\s*\?\s*'bob'\s*:\s*'classic';/;
  if (!artRe.test(bobHtml)) throw new Error('Could not find artParam line in built embed');
  bobHtml = bobHtml.replace(artRe, "const artParam=params.get('art')==='classic'?'classic':'bob';");
  writeFileSync(join(OUT, 'patchwork-cove-bob.html'), bobHtml, 'utf8');

  // 3. Self-contained A/B preview: srcdoc iframes with both game builds base64-inlined.
  const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
  const preview = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Patchwork Cove — Classic vs Bob art A/B</title>
<style>
  html,body{margin:0;height:100%;background:#0e1722;color:#fff;font:600 15px/1.2 system-ui,-apple-system,sans-serif;overflow:hidden}
  #bar{height:52px;display:flex;align-items:center;gap:10px;padding:0 14px;box-sizing:border-box;background:#101c2b;border-bottom:1px solid #26384d;white-space:nowrap}
  #bar strong{font-size:14px;letter-spacing:.02em;margin-right:6px}
  #bar button{border:0;border-radius:999px;padding:9px 16px;min-width:112px;text-align:center;font:inherit;cursor:pointer;background:#22354b;color:#d8e4f2;box-sizing:border-box;white-space:nowrap}
  #bar button.on{background:#ffd65a;color:#182433}
  #seed{margin-left:auto;font-weight:500;color:#9fb4c9;font-size:13px}
  iframe{display:block;width:100%;height:calc(100% - 52px);border:0;background:#0b1520}
  @media (max-width:520px){#bar strong{display:none}#bar{gap:8px;padding:0 10px}#bar button{flex:1 1 0;min-width:0;padding:9px 10px}#seed{display:none}}
</style></head><body>
<div id="bar"><strong>Patchwork Cove A/B</strong><button id="b-classic">Classic</button><button id="b-bob" class="on">Bob tugboat + Teddy</button><span id="seed">Seed 20270101 · same sim/camera/controls</span></div>
<iframe id="game" title="Patchwork Cove game"></iframe>
<script>
const DATA = { classic: '${b64(classicHtml)}', bob: '${b64(bobHtml)}' };
const frame = document.getElementById('game');
function decode(s) { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new TextDecoder().decode(u); }
function show(v) {
  frame.srcdoc = decode(DATA[v]);
  document.getElementById('b-classic').className = v === 'classic' ? 'on' : '';
  document.getElementById('b-bob').className = v === 'bob' ? 'on' : '';
  document.title = 'Patchwork Cove — ' + (v === 'classic' ? 'Classic' : 'Bob art');
}
document.getElementById('b-classic').onclick = () => show('classic');
document.getElementById('b-bob').onclick = () => show('bob');
show('bob');
</script>
</body></html>
`;
  writeFileSync(join(OUT, 'patchwork-cove-ab-preview.html'), preview, 'utf8');

  // 4. Screenshots: classic-vs-Bob A/B side-by-sides, zoomed/full natural motion strips, detail crops,
  //    full-frame stills (JPG for zip compactness), loaded red bonus contrast.
  const abShots = ['desktop-side-by-side', 'mobile390-side-by-side', 'desktop-detail-side-by-side', 'mobile390-detail-side-by-side'];
  const nm = join(ROOT, '.artifacts/natural-milestone');
  const nmPng = ['desktop-motion-strip-zoom', 'mobile390-motion-strip-zoom', 'desktop-peak-wave-detail', 'mobile390-peak-wave-detail', 'desktop-look-only-detail', 'mobile390-look-only-detail', 'desktop-loaded-bonus', 'mobile390-loaded-bonus'];
  const nmJpg = ['desktop-rest', 'desktop-mid-turn', 'desktop-peak-wave', 'desktop-look-only', 'desktop-return', 'mobile390-rest', 'mobile390-mid-turn', 'mobile390-peak-wave', 'mobile390-look-only', 'mobile390-return'];
  const shotNames = [];
  for (const n of abShots) { const src = join(ROOT, '.artifacts/ab', n + '.png'); if (existsSync(src)) { copyFileSync(src, join(SHOTS, n + '.png')); shotNames.push(n + '.png'); } }
  for (const n of nmPng) { const src = join(nm, n + '.png'); if (existsSync(src)) { copyFileSync(src, join(SHOTS, n + '.png')); shotNames.push(n + '.png'); } }
  for (const n of nmJpg) {
    const src = join(nm, n + '.png'), dest = join(SHOTS, n + '.jpg');
    if (!existsSync(src)) continue;
    const r = spawnSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '82', src, '--out', dest], { stdio: 'ignore' });
    if (r.status === 0 && existsSync(dest)) shotNames.push(n + '.jpg'); else { copyFileSync(src, join(SHOTS, n + '.png')); shotNames.push(n + '.png'); }
  }
  copyFileSync(join(ROOT, '.artifacts/ab/results.json'), join(OUT, 'ab-results.json'));
  for (const f of ['natural-results.json', 'timeline.json', 'overlap.json']) if (existsSync(join(nm, f))) copyFileSync(join(nm, f), join(OUT, f));

  // 5. Source bundle (uncommitted working tree files).
  const copy = (rel, destRel) => {
    const dest = join(SRC, destRel);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(join(ROOT, rel), dest);
  };
  for (const f of ['tugboat.pipe', 'teddy-captain.pipe', 'convert.mjs', 'ab-shot.mjs', 'natural-shot.mjs', 'overlap.mjs', 'perf.mjs', 'build-final.mjs', 'final-verify.mjs', 'README.md']) {
    if (existsSync(join(DIR, f))) copy(join('src/patchwork-cove/bob', f), 'src/patchwork-cove/bob/' + f);
  }
  for (const f of ['tugboat.glb', 'teddy-captain.glb', 'boat-art.mjs']) copy(join('src/patchwork-cove/bob/export', f), 'src/patchwork-cove/bob/export/' + f);
  for (const f of ['build.mjs', 'render.mjs', 'main.mjs', 'sim.mjs', 'template.html', 'README.md']) copy(join('src/patchwork-cove', f), 'src/patchwork-cove/' + f);
  copyFileSync(join(DIR, 'README.md'), join(OUT, 'README.md'));

  const files = {};
  for (const n of readdirSync(OUT)) {
    if (n === 'source') continue;
    const p = join(OUT, n);
    if (statSync(p).isFile()) files[n] = { bytes: statSync(p).size, sha256: sha256(readFileSync(p)) };
  }
  for (const n of shotNames) {
    const p = join(SHOTS, n);
    if (existsSync(p)) files['screenshots/' + n] = { bytes: statSync(p).size, sha256: sha256(readFileSync(p)) };
  }
  writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({ builtAt: new Date().toISOString(), embedBytes: built.bytes, files }, null, 2));
  console.log('Final package files in', OUT);
  for (const [n, v] of Object.entries(files)) console.log(String(v.bytes).padStart(8), n);
}
main();
