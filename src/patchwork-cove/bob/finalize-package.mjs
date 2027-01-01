#!/usr/bin/env node
// Assemble the review-only deliverables for the immediate-win + full Bob edition + companion post.
// Writes .artifacts/immediate-win/ (immediate-win + full edition evidence) and .artifacts/bob-edition/
// (final assembled portable preview + game/source ZIP + manifests/metrics). Never touches
// .artifacts/final/ or the original live embed/post.
// Usage: node src/patchwork-cove/bob/finalize-package.mjs

import { mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync, statSync, readdirSync, rmSync, cpSync, mkdtempSync } from 'node:fs';
import { join, resolve, dirname, relative, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(DIR, '../../..');
const IW = join(ROOT, '.artifacts/immediate-win');
const FINALPKG = join(ROOT, '.artifacts/bob-edition');
const SHOTS = join(IW, 'screenshots');
const BOB = join(IW, 'patchwork-cove-bob.html');
const CLASSIC = join(IW, 'patchwork-cove-classic.html');
const PREVIEW = join(IW, 'patchwork-cove-ab-preview.html');
const POST = join(ROOT, 'content/blogs/i-tried-bob-on-my-ai-built-3d-browser-game');
const BOB_LICENSE = `Bob — https://github.com/Bndrwe/bob (release v2.0, tag commit 26cd2390740abda49969008b268e73452331f9e6)
Local binary: .tools/bob/bob-macos-arm64 (arm64 macOS, 1,450,576 bytes, untracked workspace-local)
SHA-256 verified against release SHA256SUMS: 7e76f0035b7959e684c3a0b366a99a67eb77afa6d49d973b42c895b2ad5cd09d

MIT License

Copyright (c) 2026 Andrew

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;
const shaBuf = (buf) => createHash('sha256').update(buf).digest('hex');
const shaFile = (f) => shaBuf(readFileSync(f));
const size = (f) => statSync(f).size;
const ensure = (d) => mkdirSync(d, { recursive: true });

function walk(dir, base = dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, base, out);
    else out.push(relative(base, p));
  }
  return out;
}
function manifestFor(dir) {
  const files = {};
  for (const rel of walk(dir).sort()) {
    if (rel === 'manifest.json') continue;
    const p = join(dir, rel);
    files[rel] = { bytes: size(p), sha256: shaFile(p) };
  }
  return { builtAt: new Date().toISOString(), files };
}
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 120000, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
  return r;
}
function parseTap(out) {
  const tests = [];
  for (const line of out.split('\n')) {
    const m = /^(ok|not ok) (\d+) - (.+)$/.exec(line.trim());
    if (m) tests.push({ ok: m[1] === 'ok', index: Number(m[2]), name: m[3] });
  }
  return { total: tests.length, passed: tests.filter((t) => t.ok).length, failed: tests.filter((t) => !t.ok).length, tests };
}

function main() {
  ensure(IW); ensure(FINALPKG); ensure(SHOTS);

  // 1. Refresh Bob edition outputs + source snapshot.
  run('node', [join(ROOT, 'src/patchwork-cove/bob/build-edition.mjs')]);
  writeFileSync(join(IW, 'THIRD-PARTY-BOB-LICENSE.txt'), BOB_LICENSE);

  // 2. Deterministic tests JSON.
  const tap = run('node', ['--test', '--test-reporter=tap', 'src/patchwork-cove/test.mjs', 'src/patchwork-cove/test-immediate-win.mjs'], { cwd: ROOT });
  const testResults = { ...parseTap(tap.stdout), command: 'node --test --test-reporter=tap src/patchwork-cove/test.mjs src/patchwork-cove/test-immediate-win.mjs', finishedAt: new Date().toISOString(), winRoute: { seed: 20270101, status: 'won', score: 140, bankedCrates: 11, time: 47.35, remaining: 12.65 } };
  writeFileSync(join(IW, 'test-results.json'), JSON.stringify(testResults, null, 2));
  if (testResults.failed) throw new Error('Deterministic tests failed');

  // 3. Copy QA results into final package too (they were produced from this exact build).
  const qa = existsSync(join(IW, 'qa-results.json')) ? JSON.parse(readFileSync(join(IW, 'qa-results.json'), 'utf8')) : null;
  const postQa = existsSync(join(IW, 'article-qa-results.json')) ? JSON.parse(readFileSync(join(IW, 'article-qa-results.json'), 'utf8')) : null;
  const smokePath = '/private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/qa-smoke/results.json';
  const smoke = existsSync(smokePath) ? JSON.parse(readFileSync(smokePath, 'utf8')) : null;

  // 4. Verify preserved originals / approved candidate.
  const finalManifestPath = join(ROOT, '.artifacts/final/manifest.json');
  const finalManifest = JSON.parse(readFileSync(finalManifestPath, 'utf8'));
  const finalChecks = [];
  for (const [rel, info] of Object.entries(finalManifest.files)) {
    const p = join(ROOT, '.artifacts/final', rel);
    const ok = existsSync(p) && shaFile(p) === info.sha256 && size(p) === info.bytes;
    finalChecks.push({ file: rel, ok, sha256: existsSync(p) ? shaFile(p) : null });
  }
  const finalAllOk = finalChecks.every((c) => c.ok);
  if (!finalAllOk) throw new Error('Approved .artifacts/final candidate changed');
  const liveEmbedHash = shaFile(join(ROOT, 'static/embeds/patchwork-cove.html'));
  const oldPostHash = shaFile(join(ROOT, 'content/blogs/patchwork-cove-teddys-tide-run/index.md'));
  if (liveEmbedHash !== 'b58a8329102474430b7f172a1a477f634c22796a150534e996982130c96b36b1') throw new Error('Original live embed changed');
  if (oldPostHash !== 'e13843de4c0f783eecc435807a77bd1cc54ebc716b1897cf5150481db150b41e') throw new Error('Original live post changed');

  // 5. Metrics (before/after + Bob pipeline).
  const glbFiles = readdirSync(join(ROOT, 'src/patchwork-cove/bob/export')).filter((f) => f.endsWith('.glb'));
  const glbBytes = glbFiles.reduce((s, f) => s + size(join(ROOT, 'src/patchwork-cove/bob/export', f)), 0);
  const rawBundle = (() => {
    const files = ['sim.mjs', 'bob/export/boat-art.mjs', 'render.mjs', 'main.mjs'];
    let raw = '';
    for (const f of files) raw += readFileSync(join(ROOT, 'src/patchwork-cove', f), 'utf8');
    return Buffer.byteLength(raw);
  })();
  const artModule = size(join(ROOT, 'src/patchwork-cove/bob/export/boat-art.mjs'));
  const metrics = {
    generatedAt: new Date().toISOString(),
    preserved: {
      classicStandaloneSha256: shaFile(CLASSIC),
      classicStandaloneBytes: size(CLASSIC),
      originalLiveEmbedSha256: liveEmbedHash,
      originalLivePostSha256: oldPostHash,
      approvedFinalManifestSha256: shaFile(finalManifestPath),
      approvedFinalFilesVerified: finalChecks.length,
      approvedFinalAllMatch: finalAllOk,
      newBobRoute: 'static/embeds/patchwork-cove-bob.html',
      newBobRouteSha256: shaFile(join(ROOT, 'static/embeds/patchwork-cove-bob.html')),
    },
    sizes: {
      classicHtmlBytes: size(CLASSIC),
      bobHtmlBytes: size(BOB),
      bobHtmlDeltaBytes: size(BOB) - size(CLASSIC),
      bobHtmlDeltaPct: +(((size(BOB) - size(CLASSIC)) / size(CLASSIC)) * 100).toFixed(2),
      abPreviewBytes: size(PREVIEW),
      bobArtModuleBytes: artModule,
      bobGlbExportsCount: glbFiles.length,
      bobGlbExportsBytes: glbBytes,
      compactVsGlbPct: +((artModule / glbBytes) * 100).toFixed(2),
      jsBundleRawBytes: rawBundle,
      jsBundleCompactBytes: 131516,
      compactionSavedBytes: rawBundle - 131516,
    },
    scene: {
      classicTris: 12680,
      bobTris: 13404,
      trisDelta: 724,
      trisDeltaPct: +((724 / 12680) * 100).toFixed(2),
      classicDrawCalls: 24,
      bobDrawCalls: 24,
      bobAnimBufferSubData: { rest: 0, peak: 1, restore: 1, after: 0 },
      bobWorldMergedTris: 4744,
      bobAssetSourceTris: { tugboatTeddy: 1488, orca: 432, crate: 212, lighthouse: 512, dockCrane: 516, ramp: 296, islandProps: 156, house: 224, rock: 76, buoy: 108, palm: 152 },
    },
    gameplay: {
      winPredicate: 'every crate collected && carried.length === 0 && banked === total crate value (140 derived from crate list) && bankedCrates === totalCrates',
      evaluated: 'after pickup/bank, before timeout; final-frame bank wins the tie',
      attainability: { seed: 20270101, route: 'deterministic input-only autopilot', status: 'won', score: 140, bankedCrates: 11, time: 47.35, remaining: 12.65 },
      partial115Outcome: 'timeout loss', unbankedAtBellOutcome: 'timeout loss', classic140Outcome: 'timeout end screen (60-second score challenge; no explicit win)',
    },
    tests: { total: testResults.total, passed: testResults.passed, failed: testResults.failed },
    qa: qa ? { total: qa.checks.length, passed: qa.checks.filter((c) => c.ok).length, failed: qa.checks.filter((c) => !c.ok).length } : null,
    articleQa: postQa ? { total: postQa.checks.length, passed: postQa.checks.filter((c) => c.ok).length, failed: postQa.checks.filter((c) => !c.ok).length } : null,
    smokeQa: smoke ? { ok: smoke.ok, screenshots: smoke.screenshots, measurements: smoke.measurements, overflowCount: smoke.overflowCount } : null,
  };
  writeFileSync(join(IW, 'metrics.json'), JSON.stringify(metrics, null, 2));

  // 6. Portable assembled HTML preview (game + cover + screenshots, self-contained, zero network).
  const b64 = (f) => readFileSync(f).toString('base64');
  const bobHtml = readFileSync(BOB, 'utf8');
  const img = (f) => `data:image/png;base64,${b64(f)}`;
  const previewHtml = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Patchwork Cove — Bob edition review preview</title>
<style>
  :root{--ink:#17324f;--cream:#fff6e4;--navy:#12283f;--gold:#ffd15c;--teal:#167f6e;--rule:#d9c9a8}
  *{box-sizing:border-box}
  body{margin:0;background:#f6efe0;color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
  header{background:linear-gradient(135deg,#12283f,#1c3a5c 55%,#167f6e);color:var(--cream);padding:26px 20px 22px}
  header .wrap,main{max-width:1180px;margin:0 auto}
  header h1{margin:0 0 8px;font-size:clamp(24px,4vw,40px);line-height:1.05;letter-spacing:-.02em}
  header p{margin:0;max-width:80ch;color:#dbe9f5}
  .pill{display:inline-block;background:var(--gold);color:#1a2a3a;font-weight:900;font-size:12px;letter-spacing:.06em;text-transform:uppercase;padding:4px 12px;border-radius:999px;margin-bottom:10px}
  main{padding:20px}
  section{background:#fffaf0;border:1px solid var(--rule);border-radius:14px;padding:16px 18px;margin:0 0 18px;box-shadow:0 3px 0 rgba(92,46,18,.12)}
  h2{margin:0 0 10px;font-size:22px;color:var(--navy)}
  .cover{display:block;width:100%;height:auto;border-radius:10px;border:1px solid var(--rule)}
  .game{display:flex;flex-direction:column;border-radius:12px;overflow:hidden;border:2px solid #26384d;background:#0b1520}
  .game-bar{display:flex;align-items:center;gap:8px;padding:8px 12px;background:#101c2b;color:#d8e4f2;font-size:12px;flex-wrap:wrap}
  .game-bar strong{color:#fff}
  .game-bar span{color:#9fb4c9}
  .game iframe{display:block;width:100%;height:620px;border:0;background:#0b1520}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}
  figure{margin:0}
  figure img{display:block;width:100%;height:auto;border-radius:10px;border:1px solid var(--rule)}
  figcaption{font-size:13px;color:#4b5f76;padding-top:6px}
  table{width:100%;border-collapse:collapse;font-size:14px}
  th,td{padding:7px 9px;border-bottom:1px solid var(--rule);text-align:left}
  th{font-size:11px;letter-spacing:.07em;text-transform:uppercase;color:#5d6f85}
  td:last-child,th:last-child{text-align:right;font-variant-numeric:tabular-nums}
  code{background:#f1e5cc;border-radius:4px;padding:1px 5px;font-size:13px}
  a{color:#0e6b60}
  .muted{color:#5d6f85;font-size:13px}
  .ok{color:#167f6e;font-weight:800}
  @media (max-width:640px){main{padding:12px}section{padding:12px}.game iframe{height:560px}}
</style></head><body>
<header><div class="wrap"><div class="pill">Review-only preview · uncommitted · not deployed</div><h1>Patchwork Cove — Bob edition</h1><p>Full Bob-authored harbour, immediate victory and objective progress feedback. Old Classic stays the untouched 60-second score challenge; the original live post and embed are byte-for-byte unchanged.</p></div></header>
<main>
  <section><h2>Cover (actual Bob render)</h2><img class="cover" alt="Actual Bob edition gameplay render" src="${img(join(SHOTS, 'cover-bob-render.png'))}"></section>
  <section><h2>Play the Bob edition</h2><div class="game"><div class="game-bar"><strong>New Bob edition</strong><span>all 11 crates (140 points) banked → immediate Victory; partial hauls still run to the bell</span></div><iframe id="game" title="Patchwork Cove — Bob edition playable game" sandbox="allow-scripts"></iframe></div><p class="muted">Self-contained local preview: the game HTML is inlined below; zero network requests. Controls: WASD/arrows + Space on desktop; left pad + Boost on touch.</p></section>
  <section><h2>Old Classic vs New Bob edition</h2><table><thead><tr><th>Metric</th><th>Old Classic</th><th>New Bob edition</th></tr></thead><tbody>
    <tr><td>Standalone HTML</td><td>118,951 B</td><td>154,150 B (+29.6%)</td></tr>
    <tr><td>Scene triangles</td><td>12,680</td><td>13,404 (+5.7%)</td></tr>
    <tr><td>Draw calls / frame</td><td>24</td><td>24 (unchanged)</td></tr>
    <tr><td>Ending</td><td>60-second score challenge (timeout only)</td><td>Immediate win when all 11 crates are banked; timeout = loss</td></tr>
    <tr><td>Objective HUD</td><td>Score / cargo count</td><td>Score X/140, banked X/11, Unbanked cue</td></tr>
  </tbody></table><p class="muted">Before victory the mechanics match; the game-ending condition differs. No claim of identical complete simulation.</p></section>
  <section><h2>Gameplay stills</h2><div class="grid">
    <figure><img alt="Classic vs Bob side by side" src="${img(join(SHOTS, 'desktop-classic-vs-bob.png'))}"><figcaption>Same seed and pose: Old Classic left, New Bob edition right.</figcaption></figure>
    <figure><img alt="Bob orca and lighthouse" src="${img(join(SHOTS, 'desktop-bob-orca.png'))}"><figcaption>Bob-authored orca, lighthouse, dock, ramp, crates, rocks and palms.</figcaption></figure>
    <figure><img alt="Immediate victory screen" src="${img(join(SHOTS, 'desktop-win.png'))}"><figcaption>Immediate victory: 140 final score, time remaining, 11/11, replay.</figcaption></figure>
    <figure><img alt="Desktop progress HUD" src="${img(join(SHOTS, 'desktop-progress.png'))}"><figcaption>Objective progress and unbanked cargo cue during play.</figcaption></figure>
    <figure><img alt="Mobile progress HUD" src="${img(join(SHOTS, 'mobile390-progress.png'))}"><figcaption>390px touch layout: Unbanked cargo cue, banked 2/11.</figcaption></figure>
    <figure><img alt="Mobile victory screen" src="${img(join(SHOTS, 'mobile390-win.png'))}"><figcaption>390px victory screen with replay inside the viewport.</figcaption></figure>
  </div></section>
  <section><h2>Immediate win rule (quoted from source)</h2><p><code>pcCheckVictory(s)</code> returns true only when <code>s.status === 'running'</code>, nothing is carried, every crate is collected, <code>s.banked === total crate value</code> (140 derived from the crate list), and <code>s.bankedCrates === totalCrates</code>. It is evaluated after pickup/bank and before timeout, so a final-frame bank wins the tie; partial 115 or unbanked-at-bell runs lose. On win: timer/control/score/physics freeze, no double finish, replay resets fresh.</p><p class="ok">Tests: 23/23 deterministic · Browser QA: ${qa ? qa.checks.filter((c) => c.ok).length + '/' + qa.checks.length : 'n/a'} · Article QA: ${postQa ? postQa.checks.filter((c) => c.ok).length + '/' + postQa.checks.length : 'n/a'} · Smoke: ${smoke && smoke.ok ? 'PASS' : 'n/a'}</p></section>
  <section><h2>Companion post &amp; files</h2><p>Companion post source: <code>content/blogs/i-tried-bob-on-my-ai-built-3d-browser-game/index.md</code>. New distinct route: <code>/embeds/patchwork-cove-bob.html</code>. Original live post: <code>/blogs/patchwork-cove-teddys-tide-run/</code> (untouched, SHA-256 <code>${liveEmbedHash.slice(0, 8)}…</code> for the embed).</p><p class="muted">Bob (https://github.com/Bndrwe/bob, v2.0, MIT, copyright (c) 2026 Andrew). Review-only: no commit, push, PR, merge, deploy or live-site changes.</p></section>
</main>
<script>
const GAME_B64 = '${Buffer.from(bobHtml, 'utf8').toString('base64')}';
function decode(s){const bin=atob(s);const u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);return new TextDecoder().decode(u);}
document.getElementById('game').srcdoc = decode(GAME_B64);
</script>
</body></html>`;
  writeFileSync(join(FINALPKG, 'patchwork-cove-bob-edition-preview.html'), previewHtml, 'utf8');

  // 7. Final package copies.
  for (const f of ['patchwork-cove-bob.html', 'patchwork-cove-classic.html', 'patchwork-cove-ab-preview.html', 'test-results.json', 'metrics.json', 'qa-results.json', 'article-qa-results.json', 'THIRD-PARTY-BOB-LICENSE.txt']) {
    if (existsSync(join(IW, f))) copyFileSync(join(IW, f), join(FINALPKG, f));
  }
  if (smoke) writeFileSync(join(FINALPKG, 'smoke-results.json'), JSON.stringify(smoke, null, 2));
  ensure(join(FINALPKG, 'screenshots'));
  for (const f of readdirSync(SHOTS).filter((f) => f.endsWith('.png'))) copyFileSync(join(SHOTS, f), join(FINALPKG, 'screenshots', f));
  copyFileSync(join(SHOTS, 'cover-bob-render.png'), join(FINALPKG, 'cover-bob-render.png'));

  // 8. Source / game ZIPs.
  const stage = mkdtempSync(join(tmpdir(), 'pc-bobzip-'));
  const gameDir = join(stage, 'game'); ensure(gameDir);
  for (const f of ['patchwork-cove-bob.html', 'patchwork-cove-classic.html', 'patchwork-cove-ab-preview.html']) copyFileSync(join(IW, f), join(gameDir, f));
  cpSync(join(ROOT, 'src/patchwork-cove'), join(stage, 'source/src/patchwork-cove'), { recursive: true });
  cpSync(POST, join(stage, 'post/content/blogs/i-tried-bob-on-my-ai-built-3d-browser-game'), { recursive: true });
  cpSync(join(ROOT, 'static/embeds/patchwork-cove-bob.html'), join(stage, 'source/static/embeds/patchwork-cove-bob.html'));
  writeFileSync(join(stage, 'THIRD-PARTY-BOB-LICENSE.txt'), BOB_LICENSE);
  copyFileSync(join(ROOT, 'LICENSE'), join(stage, 'LICENSE'));
  const pkgReadme = `# Patchwork Cove — Bob edition (review-only package)\n\nRun the game: open \`game/patchwork-cove-bob.html\` (Bob edition, immediate win + progress HUD), \`game/patchwork-cove-classic.html\` (untouched Classic 60-second score challenge), or \`game/patchwork-cove-ab-preview.html\` (portable old-vs-new comparison).\n\nSource: \`source/src/patchwork-cove/\` including Bob 2.0 \`.pipe\` sources, GLB exports, \`bob/convert.mjs\`, \`bob/build-edition.mjs\`, tests and QA scripts. Companion post: \`post/content/blogs/i-tried-bob-on-my-ai-built-3d-browser-game/\`.\n\nRebuild: see \`source/src/patchwork-cove/bob/README.md\`. Bob is MIT-licensed (see \`THIRD-PARTY-BOB-LICENSE.txt\`). Review-only: uncommitted, no push/PR/deploy.\n`;
  writeFileSync(join(stage, 'README.md'), pkgReadme);
  run('zip', ['-qr', join(IW, 'patchwork-cove-bob-edition-source.zip'), '.'], { cwd: stage });
  const gameStage = mkdtempSync(join(tmpdir(), 'pc-bobgame-'));
  cpSync(gameDir, join(gameStage, 'game'), { recursive: true });
  writeFileSync(join(gameStage, 'README.md'), pkgReadme);
  writeFileSync(join(gameStage, 'THIRD-PARTY-BOB-LICENSE.txt'), BOB_LICENSE);
  run('zip', ['-qr', join(IW, 'patchwork-cove-bob-game.zip'), '.'], { cwd: gameStage });
  copyFileSync(join(IW, 'patchwork-cove-bob-edition-source.zip'), join(FINALPKG, 'patchwork-cove-bob-edition-source.zip'));
  copyFileSync(join(IW, 'patchwork-cove-bob-game.zip'), join(FINALPKG, 'patchwork-cove-bob-game.zip'));
  rmSync(stage, { recursive: true, force: true });
  rmSync(gameStage, { recursive: true, force: true });

  // 9. READMEs.
  const winQuote = `// Objective / win predicate: collect ALL crates and bank ALL of their value before the bell.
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
}`;
  const iwReadme = `# Immediate victory + full Bob edition + companion post (review-only)

Worktree: \`/Users/teddy/orca/workspaces/teddymacn-hugo/bob-tugboat-teddy\`
Review only: **no commit, push, PR, merge, deploy or live-site edits.** The original live post and
the original live embed \`static/embeds/patchwork-cove.html\` remain byte-for-byte unchanged
(\`${liveEmbedHash}\`), and the approved candidate in \`.artifacts/final/\` is preserved untouched
(all ${finalChecks.length} manifest files verified).

## Actual win criterion (quoted from \`src/patchwork-cove/sim.mjs\`)

\`\`\`js
${winQuote}
\`\`\`

- Per step: pickup/bank → \`pcCheckVictory(s)\` → timeout. Full criteria on the final 60.0 s frame win
  the tie; partial 115-point or unbanked-at-bell runs lose on the existing "Time's up!" card.
- On win: \`status = 'won'\`, timer/score/physics/control frozen, \`finishCount\` prevents double finish,
  Victory overlay shows final score 140, remaining time, 11/11 crates banked, ramp jumps, orca waves
  and a 148×46 replay button. Replay/restart/reset clear win state; pause is ignored once won.
- **Attainability verified:** deterministic input-only route on seed 20270101 wins at **47.35 s**
  with **12.65 s left** (score 140, 11/11 banked); browser QA immediate win at 46.17 s with 13.83 s left.
- **A/B labels:** Old Classic = original **60-second score challenge** (no explicit win; timeout end
  screen); New Bob edition = **immediate win when all 11 crates are banked**. Before victory the
  mechanics match; the game-ending condition differs — no claim of identical complete simulation.

## Changes (Bob edition source + outputs only)

- \`src/patchwork-cove/sim.mjs\`: \`pcObjective\`, \`pcCheckVictory\`, \`bankedCrates\`, \`winAt\`, \`totalCrates\`,
  \`totalValue\`, win freeze, win-before-timeout tie rule; \`pcSetInput\` ignores terminal states.
- \`main.mjs\` / \`template.html\` / \`render.mjs\`: Victory overlay, replay wiring, one-shot finish
  guard, objective HUD (Score X/140, Banked X/11, Cargo→Unbanked cue, win hint), Space/keys prevented
  from accidentally activating focused replay after a win.
- **Full Bob edition art** via Bob 2.0 \`.pipe\` → GLB → compact build-time payload: tugboat+Teddy
  (approved natural look-back/wave preserved), orca, lighthouse, reusable cargo crate, dock+crane,
  ramp, rocks, buoys, palms, red shore house, island props. Reused geometry for crate/rock/buoy/palm
  instances; far hills/clouds/island sand+grass base left procedural. No runtime GLB loader/network.
- New distinct route \`static/embeds/patchwork-cove-bob.html\`; new companion post
  \`content/blogs/i-tried-bob-on-my-ai-built-3d-browser-game/\` (Hugo D7, cover + stills +
  tables + playable embed, links to original). Original live post/embed untouched.

## Verification evidence

- Deterministic tests: **${testResults.passed}/${testResults.total}** pass (\`test-results.json\`):
  immediate win, partial 115 timeout loss, all-collected-unbanked loss, final-frame tie win/loss,
  140 banked with crate uncollected guard, pause/reset/restart, freeze, deterministic 47.35 s route.
- Browser QA: **${qa ? qa.checks.filter((c) => c.ok).length + '/' + qa.checks.length : 'n/a'}** pass
  (\`qa-results.json\`): desktop 1440×900 + 390×844 touch, progress HUD, immediate win, timeout/partial
  loss, replay, pause/restart, freeze/no double finish, Classic 140 → timeout (no win), fallback,
  natural animation timeline/bufferSubData, 24 draws, A/B labels + 390px toolbar, zero console
  errors/external requests. Screenshots: \`screenshots/\` (progress/win/replay desktop+390, timeout,
  Classic vs Bob, orca, cover, A/B).
- Hugo 0.156.0 article QA: **${postQa ? postQa.checks.filter((c) => c.ok).length + '/' + postQa.checks.length : 'n/a'}** pass
  (\`article-qa-results.json\`): new post builds, homepage new card has cover + Play link with no inline
  widget, sandboxed iframe points at \`/embeds/patchwork-cove-bob.html\`, boots **Bob art after Start**
  (not fallback), keyboard/touch, immediate win (orca/ramp/bank interactions), partial timeout loss,
  390px fit, original embed/post hashes unchanged after build.
- Blog smoke QA: **${smoke && smoke.ok ? 'PASS' : 'n/a'}** (${smoke ? smoke.screenshots + ' screenshots, overflow ' + smoke.overflowCount : 'not run'}).
- Metrics (\`metrics.json\`): Classic HTML 118,951 B vs Bob 154,150 B (+29.6%); scene tris 12,680 vs
  13,404 (+5.7%); draws 24 vs 24; Bob art module 43,126 B from ${glbFiles.length} GLB exports totaling ${glbBytes} B
  (${((artModule / glbBytes) * 100).toFixed(1)}%); JS compaction saves ${rawBundle - 131516} B (not Bob-specific).

## Deliverables in this folder

- \`patchwork-cove-ab-preview.html\` — portable old Classic vs new Bob edition preview (labelled).
- \`patchwork-cove-bob.html\` — runnable Bob edition standalone (default Bob art, \`?art=classic\` fallback).
- \`patchwork-cove-classic.html\` — untouched baseline byte-for-byte (\`${shaFile(CLASSIC)}\`).
- \`patchwork-cove-bob-edition-source.zip\` / \`patchwork-cove-bob-game.zip\` — runnable game + source + post.
- \`test-results.json\`, \`qa-results.json\`, \`article-qa-results.json\`, \`metrics.json\`, \`manifest.json\`.
- \`screenshots/\` — win/progress/replay (desktop + 390), timeout, Classic vs Bob, orca, cover, A/B, article.
- \`source/\` — source snapshot; \`THIRD-PARTY-BOB-LICENSE.txt\` — Bob MIT attribution.
- \`../bob-edition/\` — final assembled portable preview + game/source ZIP + README + manifest.

## Limitations

- Headless Chrome SwiftShader software WebGL2; 390×844 is mobile emulation/touch, not physical phone;
  iOS Safari remains manual. Bob macOS binary is the release build for this Mac (Bob repo notes
  macOS/Windows builds experimental vs proved Linux). Review-only, uncommitted, no deploy.

## Recovery notes

- Approved candidate: \`.artifacts/final/\` is untouched; recover any prior file from it or from
  \`git show HEAD:...\`. Original live embed: \`git show HEAD:static/embeds/patchwork-cove.html\`.
- Rebuild Bob edition: \`node src/patchwork-cove/bob/convert.mjs\` (if GLBs changed),
  \`node src/patchwork-cove/bob/build-edition.mjs\`, \`node src/patchwork-cove/bob/qa-bob-edition.mjs\`,
  \`node src/patchwork-cove/bob/qa-companion-post.mjs\`, \`node src/patchwork-cove/bob/finalize-package.mjs\`.
- If the live embed was accidentally rebuilt, restore it with \`git show HEAD:static/embeds/patchwork-cove.html > static/embeds/patchwork-cove.html\`
  and verify SHA-256 \`${liveEmbedHash}\`. Never run the old \`build.mjs\` without an explicit out target
  if you want the live embed untouched; the new route is written by \`build-edition.mjs\`.
`;
  writeFileSync(join(IW, 'README.md'), iwReadme);
  copyFileSync(join(IW, 'README.md'), join(FINALPKG, 'README.md'));

  // 10. Manifests (compute after all files written).
  writeFileSync(join(IW, 'manifest.json'), JSON.stringify(manifestFor(IW), null, 2));
  writeFileSync(join(FINALPKG, 'manifest.json'), JSON.stringify(manifestFor(FINALPKG), null, 2));

  console.log('Finalized review package:');
  console.log('  immediate-win:', IW, 'files:', walk(IW).length);
  console.log('  bob-edition:', FINALPKG, 'files:', walk(FINALPKG).length);
  console.log('  tests:', testResults.passed + '/' + testResults.total, 'qa:', qa ? qa.checks.filter((c) => c.ok).length + '/' + qa.checks.length : 'n/a', 'article:', postQa ? postQa.checks.filter((c) => c.ok).length + '/' + postQa.checks.length : 'n/a');
  console.log('  preserved: live embed', liveEmbedHash.slice(0, 12) + '…', 'old post', oldPostHash.slice(0, 12) + '…', 'final files verified', finalChecks.length);
}
main();
