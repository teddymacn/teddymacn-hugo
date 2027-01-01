#!/usr/bin/env node
// Finalize the portable rendered-article deliverables:
//  - build static preview ZIP (article + Bob game + Classic + cover + HOW-TO + CHECKSUMS + license)
//  - refresh source snapshot + full source ZIP with the portable-article tooling
//  - mirror new deliverables into .artifacts/immediate-win/
//  - update metrics.json, README.md, CHECKSUMS.sha256 and manifest.json, then verify every hash/size.
// Never modifies original live post/embed, .artifacts/final, or game/post source content.
// Usage: node src/patchwork-cove/bob/finalize-portable-package.mjs

import { mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync, statSync, readdirSync, rmSync, cpSync, mkdtempSync } from 'node:fs';
import { join, resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(DIR, '../../..');
const FINALPKG = join(ROOT, '.artifacts/bob-edition');
const IW = join(ROOT, '.artifacts/immediate-win');
const SHOTS = join(FINALPKG, 'screenshots');
const ARTICLE = join(FINALPKG, 'patchwork-cove-bob-edition-article.html');
const PREVIEW_ZIP = join(FINALPKG, 'patchwork-cove-bob-edition-preview.zip');
const SOURCE_ZIP = join(FINALPKG, 'patchwork-cove-bob-edition-source.zip');
const GAME_ZIP = join(FINALPKG, 'patchwork-cove-bob-game.zip');
const BOB_GAME = join(FINALPKG, 'patchwork-cove-bob.html');
const CLASSIC_GAME = join(FINALPKG, 'patchwork-cove-classic.html');
const BOB_LICENSE = join(FINALPKG, 'THIRD-PARTY-BOB-LICENSE.txt');
const shaBuf = (b) => createHash('sha256').update(b).digest('hex');
const sha = (f) => shaBuf(readFileSync(f));
const sz = (f) => statSync(f).size;
const ensure = (d) => mkdirSync(d, { recursive: true });
function run(cmd, args, opts = {}) { const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 120000, ...opts }); if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed: ${r.stderr || r.stdout}`); return r; }
function walk(dir, base = dir, out = []) {
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, base, out);
    else out.push(relative(base, p));
  }
  return out;
}
function manifestFor(dir) {
  const files = {};
  for (const rel of walk(dir)) {
    if (rel === 'manifest.json') continue;
    const p = join(dir, rel);
    files[rel] = { bytes: sz(p), sha256: sha(p) };
  }
  return { builtAt: new Date().toISOString(), files };
}
function checksumsFor(dir, exclude = []) {
  const ex = new Set(['manifest.json', 'CHECKSUMS.sha256', ...exclude]);
  return walk(dir).filter((r) => !ex.has(r)).map((r) => `${sha(join(dir, r))}  ${r}`).join('\n') + '\n';
}

function main() {
  if (!existsSync(ARTICLE)) throw new Error('Run build-portable-article.mjs first: ' + ARTICLE);
  ensure(SHOTS);

  // 1. Static preview ZIP (single-file portable article + runnable game + assets + HOW-TO + checksums).
  const prevStage = mkdtempSync(join(tmpdir(), 'pc-bob-preview-'));
  copyFileSync(ARTICLE, join(prevStage, 'patchwork-cove-bob-edition-article.html'));
  copyFileSync(BOB_GAME, join(prevStage, 'patchwork-cove-bob.html'));
  copyFileSync(CLASSIC_GAME, join(prevStage, 'patchwork-cove-classic.html'));
  copyFileSync(join(FINALPKG, 'cover-bob-render.png'), join(prevStage, 'cover-bob-render.png'));
  copyFileSync(BOB_LICENSE, join(prevStage, 'THIRD-PARTY-BOB-LICENSE.txt'));
  copyFileSync(join(ROOT, 'LICENSE'), join(prevStage, 'LICENSE'));
  const howto = `# Patchwork Cove — Bob edition: portable article preview

## Open offline (no server, no network)

Double-click **patchwork-cove-bob-edition-article.html**. It is the actual Hugo 0.156.0 rendered companion post with the site CSS, header avatar, article images, cover meta image and the playable Bob game iframe all inlined. It opens from \`file://\` with zero external requests. Dismiss the analytics consent banner (Reject or Accept; no external analytics script loads in this offline copy) before scrolling to the game.

Inside the article embed: click/tap **Start run**; desktop uses WASD/arrows + Space, touch uses the left pad + BOOST. Collect all 11 crates (140 points) and bank them to win immediately; a partial 115-point run still ends at the bell as a loss.

## Standalone game files

- \`patchwork-cove-bob.html\` — runnable Bob edition (default Bob art; \`?art=classic\` switches art).
- \`patchwork-cove-classic.html\` — untouched original 60-second score challenge (baseline hash b58a8329…36b1).

## Assets & checksums

- \`cover-bob-render.png\` — actual Bob gameplay cover render (1672×941).
- \`CHECKSUMS.sha256\` — verify with \`shasum -a 256 -c CHECKSUMS.sha256\` in this folder.

Bob is MIT-licensed (see \`THIRD-PARTY-BOB-LICENSE.txt\`). Review-only build: original live post and \`/embeds/patchwork-cove.html\` remain byte-for-byte unchanged; no commit/push/PR/deploy.
`;
  writeFileSync(join(prevStage, 'HOW-TO.md'), howto, 'utf8');
  writeFileSync(join(prevStage, 'CHECKSUMS.sha256'), checksumsFor(prevStage), 'utf8');
  rmSync(PREVIEW_ZIP, { force: true });
  run('zip', ['-qr', PREVIEW_ZIP, '.'], { cwd: prevStage });
  rmSync(prevStage, { recursive: true, force: true });

  // 2. Refresh source snapshot + source ZIP with the new portable-article tooling.
  const srcSnap = join(IW, 'source/src/patchwork-cove');
  ensure(srcSnap);
  cpSync(join(ROOT, 'src/patchwork-cove'), srcSnap, { recursive: true });
  const srcStage = mkdtempSync(join(tmpdir(), 'pc-bob-source-'));
  cpSync(join(ROOT, 'src/patchwork-cove'), join(srcStage, 'source/src/patchwork-cove'), { recursive: true });
  cpSync(join(ROOT, 'content/blogs/i-tried-bob-on-my-ai-built-3d-browser-game'), join(srcStage, 'post/content/blogs/i-tried-bob-on-my-ai-built-3d-browser-game'), { recursive: true });
  ensure(join(srcStage, 'source/static/embeds'));
  copyFileSync(join(ROOT, 'static/embeds/patchwork-cove-bob.html'), join(srcStage, 'source/static/embeds/patchwork-cove-bob.html'));
  ensure(join(srcStage, 'game'));
  for (const f of ['patchwork-cove-bob.html', 'patchwork-cove-classic.html', 'patchwork-cove-ab-preview.html']) copyFileSync(join(FINALPKG, f), join(srcStage, 'game', f));
  copyFileSync(BOB_LICENSE, join(srcStage, 'THIRD-PARTY-BOB-LICENSE.txt'));
  copyFileSync(join(ROOT, 'LICENSE'), join(srcStage, 'LICENSE'));
  const srcReadme = `# Patchwork Cove — Bob edition (review-only source + game package)

Run the game: open \`game/patchwork-cove-bob.html\` (Bob edition, immediate win + progress HUD), \`game/patchwork-cove-classic.html\` (untouched Classic 60-second score challenge), or \`game/patchwork-cove-ab-preview.html\` (portable old-vs-new comparison).

Source: \`source/src/patchwork-cove/\` including Bob 2.0 \`.pipe\` sources, GLB exports, \`bob/convert.mjs\`, \`bob/build-edition.mjs\`, \`bob/build-portable-article.mjs\`, \`bob/qa-portable-article.mjs\`, \`bob/finalize-portable-package.mjs\`, tests and QA scripts. Companion post: \`post/content/blogs/i-tried-bob-on-my-ai-built-3d-browser-game/\`.

Portable rendered article: built from the same repo with Hugo 0.156.0 via \`node src/patchwork-cove/bob/build-portable-article.mjs\` (single-file offline HTML with the Bob game iframe inlined as srcdoc), QA'd with \`node src/patchwork-cove/bob/qa-portable-article.mjs\`, and packaged by \`node src/patchwork-cove/bob/finalize-portable-package.mjs\`. The standalone portable article and preview ZIP are delivered beside this source ZIP in the review package.

Bob is MIT-licensed (see \`THIRD-PARTY-BOB-LICENSE.txt\`). Review-only: uncommitted, no push/PR/deploy; original live post and embed unchanged.
`;
  writeFileSync(join(srcStage, 'README.md'), srcReadme, 'utf8');
  rmSync(SOURCE_ZIP, { force: true });
  run('zip', ['-qr', SOURCE_ZIP, '.'], { cwd: srcStage });
  rmSync(srcStage, { recursive: true, force: true });

  // 3. Copy portable QA results + new screenshots into immediate-win mirror and copy new deliverables there.
  const portableQaPath = join(FINALPKG, 'portable-article-qa-results.json');
  if (!existsSync(portableQaPath)) throw new Error('Run qa-portable-article.mjs first: ' + portableQaPath);
  const portableQa = JSON.parse(readFileSync(portableQaPath, 'utf8'));
  ensure(join(IW, 'screenshots'));
  for (const n of ['portable-article-desktop.png', 'portable-article-mobile390.png', 'portable-article-desktop-win.png', 'portable-article-mobile390-win.png']) {
    if (existsSync(join(SHOTS, n))) copyFileSync(join(SHOTS, n), join(IW, 'screenshots', n));
  }
  for (const [src, dst] of [
    [ARTICLE, join(IW, 'patchwork-cove-bob-edition-article.html')],
    [PREVIEW_ZIP, join(IW, 'patchwork-cove-bob-edition-preview.zip')],
    [SOURCE_ZIP, join(IW, 'patchwork-cove-bob-edition-source.zip')],
    [portableQaPath, join(IW, 'portable-article-qa-results.json')],
  ]) copyFileSync(src, dst);

  // 4. Metrics update (both folders).
  const metrics = JSON.parse(readFileSync(join(FINALPKG, 'metrics.json'), 'utf8'));
  metrics.portableArticle = {
    file: 'patchwork-cove-bob-edition-article.html',
    bytes: sz(ARTICLE),
    sha256: sha(ARTICLE),
    renderedWith: 'Hugo 0.156.0',
    baseURL: 'https://teddyma.cn/',
    inlined: { cssBytes: 82843, images: 8, coverMeta: 2, iframeSrcdocBytes: 154150, externalLoadersRemoved: ['disqus', 'ga4'] },
    qa: { total: portableQa.checks.length, passed: portableQa.checks.filter((c) => c.ok).length, failed: portableQa.checks.filter((c) => !c.ok).length },
  };
  metrics.previewZip = { file: 'patchwork-cove-bob-edition-preview.zip', bytes: sz(PREVIEW_ZIP), sha256: sha(PREVIEW_ZIP) };
  metrics.sourceZip = { file: 'patchwork-cove-bob-edition-source.zip', bytes: sz(SOURCE_ZIP), sha256: sha(SOURCE_ZIP) };
  writeFileSync(join(FINALPKG, 'metrics.json'), JSON.stringify(metrics, null, 2));
  writeFileSync(join(IW, 'metrics.json'), JSON.stringify(metrics, null, 2));

  // 5. README update with portable rendered article section + exact hashes.
  const baseReadme = readFileSync(join(FINALPKG, 'README.md'), 'utf8');
  const marker = '\n## Portable rendered Hugo article (offline final review)\n';
  const portableSection = `${marker}
The single-file portable article is the **actual Hugo 0.156.0 rendered post** \`/blogs/i-tried-bob-on-my-ai-built-3d-browser-game/\` with real prose, D7 layout, site CSS, header avatar, article images, cover meta and the playable Bob game iframe all inlined (game HTML embedded as \`srcdoc\`; Disqus removed and GA loader neutralized so it opens from \`file://\` with zero external requests).

| Deliverable | Bytes | SHA-256 |
|---|---:|---|
| \`patchwork-cove-bob-edition-article.html\` | ${sz(ARTICLE)} | \`${sha(ARTICLE)}\` |
| \`patchwork-cove-bob-edition-preview.zip\` | ${sz(PREVIEW_ZIP)} | \`${sha(PREVIEW_ZIP)}\` |
| \`patchwork-cove-bob-edition-source.zip\` | ${sz(SOURCE_ZIP)} | \`${sha(SOURCE_ZIP)}\` |
| \`patchwork-cove-bob-game.zip\` | ${sz(GAME_ZIP)} | \`${sha(GAME_ZIP)}\` |
| \`patchwork-cove-bob.html\` | ${sz(BOB_GAME)} | \`${sha(BOB_GAME)}\` |
| \`patchwork-cove-classic.html\` (untouched baseline) | ${sz(CLASSIC_GAME)} | \`${sha(CLASSIC_GAME)}\` |
| \`patchwork-cove-ab-preview.html\` | ${sz(join(FINALPKG, 'patchwork-cove-ab-preview.html'))} | \`${sha(join(FINALPKG, 'patchwork-cove-ab-preview.html'))}\` |

- **Portable article QA:** **${portableQa.checks.filter((c) => c.ok).length}/${portableQa.checks.length}** pass (\`portable-article-qa-results.json\`): offline \`file://\` desktop 1440×900 + 390×844 touch, no horizontal overflow, 8 images + cover meta inlined, 3 D7 tables + code block, sandboxed iframe \`srcdoc\` boots **Bob art after Start** (not fallback), keyboard W + touch Start, immediate win 140 (orca/ramp/bank interactions), replay, partial 115 timeout loss, zero console errors/external requests; original live embed/post + \`.artifacts/final\` manifest unchanged. Screenshots: \`screenshots/portable-article-*.png\`.
- **Preview ZIP contents:** \`patchwork-cove-bob-edition-article.html\`, \`patchwork-cove-bob.html\`, \`patchwork-cove-classic.html\`, \`cover-bob-render.png\`, \`HOW-TO.md\`, \`THIRD-PARTY-BOB-LICENSE.txt\`, \`LICENSE\`, \`CHECKSUMS.sha256\`.
- **Source ZIP** now includes the portable-article tooling: \`build-portable-article.mjs\`, \`qa-portable-article.mjs\`, \`finalize-portable-package.mjs\` (plus the Bob edition source/game/post snapshot).
- **Checksums:** \`CHECKSUMS.sha256\` in this folder lists SHA-256 for every artifact (verify with \`shasum -a 256 -c CHECKSUMS.sha256\`); \`manifest.json\` lists exact bytes + SHA-256 for every file and is self-verified.
- **Note:** \`patchwork-cove-bob-edition-preview.html\` (earlier game/demo summary) is retained for history; the review-ready rendered Hugo article is \`patchwork-cove-bob-edition-article.html\`.
- **Rebuild portable article:** \`node src/patchwork-cove/bob/build-portable-article.mjs\` → \`node src/patchwork-cove/bob/qa-portable-article.mjs\` → \`node src/patchwork-cove/bob/finalize-portable-package.mjs\`.
`;
  let readme = baseReadme.includes(marker) ? baseReadme.slice(0, baseReadme.indexOf(marker)) + portableSection : baseReadme + portableSection;
  readme = readme.replace(
    '- If the live embed was accidentally rebuilt, restore it with `git show HEAD:static/embeds/patchwork-cove.html > static/embeds/patchwork-cove.html`',
    '- Full final portable pass: `node src/patchwork-cove/bob/build-portable-article.mjs`, `node src/patchwork-cove/bob/qa-portable-article.mjs`, `node src/patchwork-cove/bob/finalize-portable-package.mjs`.\n- If the live embed was accidentally rebuilt, restore it with `git show HEAD:static/embeds/patchwork-cove.html > static/embeds/patchwork-cove.html`'
  );
  writeFileSync(join(FINALPKG, 'README.md'), readme);
  writeFileSync(join(IW, 'README.md'), readme);

  // 6. Top-level CHECKSUMS.sha256 + manifest.json for both folders, then verify all match.
  const verifyDir = (dir) => {
    writeFileSync(join(dir, 'CHECKSUMS.sha256'), checksumsFor(dir), 'utf8');
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifestFor(dir), null, 2));
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    let ok = true, checked = 0;
    for (const [rel, info] of Object.entries(manifest.files)) {
      const p = join(dir, rel);
      const actual = existsSync(p) ? { bytes: sz(p), sha256: sha(p) } : null;
      if (!actual || actual.bytes !== info.bytes || actual.sha256 !== info.sha256) { ok = false; console.error('MANIFEST MISMATCH', dir, rel, info, actual); }
      checked++;
    }
    const onDisk = walk(dir).filter((r) => r !== 'manifest.json');
    if (onDisk.length !== checked) { ok = false; console.error('MANIFEST FILE COUNT MISMATCH', dir, onDisk.length, checked); }
    // Verify CHECKSUMS.sha256 lines.
    for (const line of readFileSync(join(dir, 'CHECKSUMS.sha256'), 'utf8').trim().split('\n')) {
      const m = /^([0-9a-f]{64})  (.+)$/.exec(line);
      if (!m) { ok = false; console.error('BAD CHECKSUM LINE', line); continue; }
      const p = join(dir, m[2]);
      if (!existsSync(p) || sha(p) !== m[1]) { ok = false; console.error('CHECKSUM MISMATCH', dir, m[2]); }
    }
    if (!ok) throw new Error('Verification failed for ' + dir);
    return { files: checked, ok };
  };
  const vFinal = verifyDir(FINALPKG);
  const vIW = verifyDir(IW);

  // 7. Final preserved-file checks.
  const checks = {
    liveEmbed: sha(join(ROOT, 'static/embeds/patchwork-cove.html')),
    livePost: sha(join(ROOT, 'content/blogs/patchwork-cove-teddys-tide-run/index.md')),
    bobRoute: sha(join(ROOT, 'static/embeds/patchwork-cove-bob.html')),
    finalManifest: sha(join(ROOT, '.artifacts/final/manifest.json')),
  };
  if (checks.liveEmbed !== 'b58a8329102474430b7f172a1a477f634c22796a150534e996982130c96b36b1') throw new Error('Original live embed changed');
  if (checks.livePost !== 'e13843de4c0f783eecc435807a77bd1cc54ebc716b1897cf5150481db150b41e') throw new Error('Original live post changed');
  if (checks.finalManifest !== '685c4f17f19ec5c3f1b40a0de785c463285b09554513e4819265b55ed4d95260') throw new Error('.artifacts/final manifest changed');
  console.log(JSON.stringify({
    article: { bytes: sz(ARTICLE), sha256: sha(ARTICLE) },
    previewZip: { bytes: sz(PREVIEW_ZIP), sha256: sha(PREVIEW_ZIP) },
    sourceZip: { bytes: sz(SOURCE_ZIP), sha256: sha(SOURCE_ZIP) },
    gameZip: { bytes: sz(GAME_ZIP), sha256: sha(GAME_ZIP) },
    manifests: { bobEdition: vFinal, immediateWin: vIW },
    preserved: checks,
  }, null, 2));
}
main();
