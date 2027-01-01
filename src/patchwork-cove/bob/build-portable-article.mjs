#!/usr/bin/env node
// Build a single-file portable rendered Hugo article for the Bob edition companion post.
// Runs Hugo 0.156.0 on a temporary copy of the repo, then inlines every loaded resource:
// site CSS, images (header avatar + article stills), cover meta image, and the Bob game iframe
// as srcdoc. Neutralizes Disqus/GA external loaders so the file opens offline with zero external
// requests. Never modifies the live post/embed or .artifacts/final.
// Usage: node src/patchwork-cove/bob/build-portable-article.mjs [--out <html>]

import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, cpSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(DIR, '../../..');
const POST = 'blogs/i-tried-bob-on-my-ai-built-3d-browser-game';
const BASE = 'https://teddyma.cn/';
function arg(name, fallback) { const eq = process.argv.find((a) => a.startsWith(`--${name}=`)); if (eq) return eq.slice(name.length + 3); const i = process.argv.indexOf(`--${name}`); if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1]; return fallback; }
const OUT = resolve(ROOT, arg('out', '.artifacts/bob-edition/patchwork-cove-bob-edition-article.html'));
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

function findHugo() {
  const cands = ['/private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/hugo156/expanded/Payload/hugo', '/private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/hugo-0.156.0/expanded/Payload/hugo'];
  for (const c of cands) { try { const r = spawnSync(c, ['version'], { encoding: 'utf8' }); if (r.status === 0 && (r.stdout || '').includes('v0.156.0')) return c; } catch {} }
  throw new Error('Hugo 0.156.0 not found');
}
function attr(tag, name) {
  const m = new RegExp(`\\b${name}=(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
}
function setAttr(tag, name, value) {
  const re = new RegExp(`\\s+${name}=(?:"[^"]*"|'[^']*'|[^\\s>]+)`, 'i');
  const attrStr = ` ${name}="${value}"`;
  if (re.test(tag)) return tag.replace(re, attrStr);
  return tag.replace(/\s*(\/?)>$/, (m, slash) => attrStr + (slash ? '/>' : '>'));
}
function removeAttr(tag, name) {
  return tag.replace(new RegExp(`\\s+${name}=(?:"[^"]*"|'[^']*'|[^\\s>]+)`, 'i'), '');
}
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
function localPath(publicDir, url) {
  if (!url) return null;
  let u = url.trim();
  if (u.startsWith(BASE)) u = u.slice(BASE.length);
  else if (/^https?:\/\//i.test(u)) return null;
  if (u.startsWith('//')) return null;
  u = u.split('#')[0].split('?')[0];
  try { u = decodeURIComponent(u); } catch {}
  u = u.replace(/^\/+/, '');
  return join(publicDir, u);
}
function dataUri(publicDir, url) {
  const p = localPath(publicDir, url);
  if (!p || !existsSync(p)) throw new Error('Missing local resource for ' + url + ' -> ' + p);
  const mime = MIME[extname(p).toLowerCase()] || 'application/octet-stream';
  return `data:${mime};base64,${readFileSync(p).toString('base64')}`;
}
function escapeAttr(s) { return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function main() {
  const hugo = findHugo();
  const tmp = mkdtempSync(join(tmpdir(), 'pc-portable-article-'));
  try {
    const site = join(tmp, 'site');
    cpSync(ROOT, site, { recursive: true, filter: (src) => {
      const rel = src.slice(ROOT.length + 1);
      if (!rel) return true;
      const first = rel.split('/')[0];
      return !['.git', '.artifacts', '.tools', 'public', 'resources', 'node_modules', '.hugo_build.lock'].includes(first);
    } });
    const pub = join(tmp, 'public');
    const hb = spawnSync(hugo, ['--source', site, '--destination', pub, '--baseURL', BASE], { encoding: 'utf8', timeout: 120000 });
    if (hb.status !== 0) throw new Error('Hugo build failed: ' + (hb.stderr || hb.stdout).slice(0, 600));
    const postHtmlPath = join(pub, POST, 'index.html');
    if (!existsSync(postHtmlPath)) throw new Error('Built article missing: ' + postHtmlPath);
    let html = readFileSync(postHtmlPath, 'utf8');
    const stats = { inlineCss: 0, inlineImages: 0, inlineCoverMeta: 0, iframeSrcdocBytes: 0, removedExternalLoaders: [] };

    // 1. Inline stylesheet links; replace icon links with a data favicon; drop mask/apple icons.
    let firstIcon = true;
    html = html.replace(/<link\b[^>]*>/gi, (tag) => {
      const rel = (attr(tag, 'rel') || '').toLowerCase();
      const href = attr(tag, 'href') || '';
      if (rel.includes('stylesheet')) {
        const p = localPath(pub, href);
        if (!p || !existsSync(p)) throw new Error('Missing stylesheet: ' + href);
        const css = readFileSync(p, 'utf8').replace(/<\/style/gi, '<\\/style');
        stats.inlineCss += Buffer.byteLength(css);
        return `<style>${css}</style>`;
      }
      if (rel.includes('icon') || rel.includes('mask-icon') || rel.includes('apple-touch-icon')) {
        if (rel === 'icon' && firstIcon) { firstIcon = false; return '<link rel="icon" href="data:,">'; }
        return '';
      }
      return tag;
    });

    // 2. Inline every <img> (header avatar + article stills); remove srcset/sizes.
    html = html.replace(/<img\b[^>]*>/gi, (tag) => {
      const src = attr(tag, 'src');
      if (src && !src.startsWith('data:')) {
        tag = setAttr(tag, 'src', dataUri(pub, src));
        stats.inlineImages++;
      }
      tag = removeAttr(tag, 'srcset');
      tag = removeAttr(tag, 'sizes');
      return tag;
    });

    // 3. Inline og:image / twitter:image cover meta as data URI.
    const coverUri = dataUri(pub, `${POST}/cover-1200.jpg`);
    html = html.replace(/<meta\b[^>]*>/gi, (tag) => {
      const prop = (attr(tag, 'property') || attr(tag, 'name') || '').toLowerCase();
      if (prop === 'og:image' || prop === 'twitter:image') {
        stats.inlineCoverMeta++;
        return setAttr(tag, 'content', coverUri);
      }
      return tag;
    });

    // 4. Replace the sandboxed game iframe src with inline srcdoc (Bob edition standalone HTML).
    const gamePath = join(pub, 'embeds/patchwork-cove-bob.html');
    if (!existsSync(gamePath)) throw new Error('Built Bob game embed missing');
    const gameHtml = readFileSync(gamePath, 'utf8');
    let sawIframe = false;
    html = html.replace(/<iframe\b[^>]*>/gi, (tag) => {
      const src = attr(tag, 'src') || '';
      if (!src.includes('/embeds/patchwork-cove-bob.html')) return tag;
      sawIframe = true;
      tag = removeAttr(tag, 'src');
      tag = setAttr(tag, 'srcdoc', escapeAttr(gameHtml));
      stats.iframeSrcdocBytes = Buffer.byteLength(gameHtml);
      return tag;
    });
    if (!sawIframe) throw new Error('Bob game iframe not found in rendered article');

    // 5. Remove Disqus external comments loader (would request embed.js on file:// hostnames).
    const cs = html.indexOf('<div class="article-shell comments-shell">');
    const mainEnd = html.indexOf('</main>', cs);
    if (cs >= 0 && mainEnd > cs) {
      const safe = '<div class="article-shell comments-shell"><p class="muted" style="color:var(--secondary);font-size:13px">Comments are available on the live article; this offline review copy does not load third-party scripts.</p></div></main>';
      html = html.slice(0, cs) + safe + html.slice(mainEnd + '</main>'.length);
      stats.removedExternalLoaders.push('disqus');
    }
    // 6. Neutralize Google Analytics loader string (consent script remains functional locally).
    if (html.includes('https://www.googletagmanager.com/gtm.js?id=')) {
      html = html.split('https://www.googletagmanager.com/gtm.js?id=').join('data:text/javascript,/*offline*/');
      stats.removedExternalLoaders.push('ga4');
    }
    // 7. Any remaining external <script src> or <source srcset> would be a leak.
    if (/<script\b[^>]*\bsrc=/i.test(html)) throw new Error('External script src remains');
    if (/<source\b[^>]*\bsrcset=/i.test(html)) throw new Error('Source srcset remains');
    if (/<img\b[^>]*\bsrc=(?:https?:)?\/\//i.test(html)) throw new Error('External img src remains');
    if (/<iframe\b[^>]*\bsrc=/i.test(html)) throw new Error('External iframe src remains');
    if (/url\(\s*["']?https?:/i.test(html)) throw new Error('External CSS url() remains');

    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, html, 'utf8');
    const buf = readFileSync(OUT);
    const result = { out: OUT, bytes: buf.length, sha256: sha(buf), hugo: hugo, baseURL: BASE, article: POST, gameSha256: sha(readFileSync(gamePath)), stats };
    console.log(JSON.stringify(result, null, 2));
    return result;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
