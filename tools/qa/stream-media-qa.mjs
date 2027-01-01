#!/usr/bin/env node
// Targeted QA for home stream media opt-out (hideStreamMedia) and Play game link.
// Builds production + fixture sites in temp copies, drives headless Chrome with
// SwiftShader WebGL2. No npm dependencies.
// Usage: node tools/qa/stream-media-qa.mjs [--out <dir>] [--chrome <path>] [--hugo <bin>]

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, statSync, cpSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '../..');
const DEFAULT_OUT = '/tmp/stream-media-qa-v2';
const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function arg(name, fallback) {
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1];
  return fallback;
}
const OUT = resolve(arg('out', DEFAULT_OUT));
const CHROME = arg('chrome', DEFAULT_CHROME);
const TIMEOUT_MS = Number(arg('timeout-ms', 200000));
const START_MS = Date.now();
mkdirSync(OUT, { recursive: true });

let chrome = null, servers = [], profile = null, ws = null, finished = false, tmpDirs = [];
function cleanup() {
  if (finished) return;
  finished = true;
  try { ws && ws.close(); } catch {}
  try { chrome && chrome.kill('SIGKILL'); } catch {}
  for (const s of servers) { try { s.close(); } catch {} }
  try { profile && rmSync(profile, { recursive: true, force: true }); } catch {}
  for (const d of tmpDirs) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
}
function fail(message) {
  cleanup();
  console.error('QA_FAIL:', message);
  try { writeFileSync(join(OUT, 'results.json'), JSON.stringify({ ok: false, error: message, elapsedMs: Date.now() - START_MS }, null, 2)); } catch {}
  process.exit(1);
}
setTimeout(() => fail(`timeout after ${TIMEOUT_MS}ms`), TIMEOUT_MS).unref();

const SITE_MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.mp4': 'video/mp4', '.webm': 'video/webm' };
function startSiteServer(root) {
  return new Promise((resolveP, rejectP) => {
    const srv = createServer((req, res) => {
      try {
        const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
        if (/^\/favicon(-32x32|-16x16)?\.(ico|png)$/.test(pathname)) { res.writeHead(204); return res.end(); }
        let file = join(root, pathname);
        if (!file.startsWith(root)) { res.writeHead(403); return res.end('forbidden'); }
        let isDir = false;
        try { isDir = statSync(file).isDirectory(); } catch {}
        if (isDir) file = join(file, 'index.html');
        if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); return res.end('not found'); }
        const data = readFileSync(file);
        const ext = (file.match(/\.[a-z0-9]+$/i) || [''])[0].toLowerCase();
        res.writeHead(200, { 'content-type': SITE_MIME[ext] || 'application/octet-stream', 'content-length': data.length, 'cache-control': 'no-store' });
        res.end(data);
      } catch (e) { res.writeHead(500); res.end(String(e)); }
    });
    srv.on('error', rejectP);
    srv.listen(0, '127.0.0.1', () => { servers.push(srv); resolveP(srv); });
  });
}
function findHugo() {
  const cands = [];
  const explicit = arg('hugo', process.env.HUGO_BIN);
  if (explicit) cands.push(explicit);
  cands.push('hugo');
  cands.push('/private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/hugo156/expanded/Payload/hugo');
  cands.push('/private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/hugo-0.156.0/expanded/Payload/hugo');
  cands.push('/private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/bin/hugo');
  for (const c of cands) {
    try {
      const r = spawnSync(c, ['version'], { encoding: 'utf8' });
      if (r.status === 0 && (r.stdout || '').includes('v0.156.0')) return c;
    } catch {}
  }
  throw new Error('Hugo 0.156.0 is required; pass --hugo <bin> or set HUGO_BIN');
}
function copyRepoForBuild(dest) {
  mkdirSync(dest, { recursive: true });
  cpSync(REPO_ROOT, dest, {
    recursive: true,
    filter: (src) => {
      const rel = src.slice(REPO_ROOT.length + 1);
      if (!rel) return true;
      const first = rel.split('/')[0];
      if (['.git', 'public', 'resources', 'node_modules', '.qa', 'screenshots', 'live-screenshots', 'preview-screenshots', '.hugo_build.lock'].includes(first)) return false;
      return true;
    },
  });
}
function overlayDir(src, dest) {
  mkdirSync(dest, { recursive: true });
  for (const e of readdirSync(src)) cpSync(join(src, e), join(dest, e), { recursive: true, force: true });
}
function launchChrome() {
  return new Promise((resolveP, rejectP) => {
    profile = mkdtempSync(join(tmpdir(), 'stream-media-v2-chrome-'));
    chrome = spawn(CHROME, [
      '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio',
      '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
      '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => rejectP(new Error(`Chrome did not start: ${stderr.slice(0, 500)}`)), 25000);
    chrome.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr);
      if (m) { clearTimeout(timer); resolveP(m[1]); }
    });
    chrome.on('exit', (code) => { clearTimeout(timer); rejectP(new Error(`Chrome exited early (${code}): ${stderr.slice(0, 500)}`)); });
  });
}
class CDP {
  constructor(url) {
    this.nextId = 1; this.pending = new Map(); this.handlers = new Map();
    this.ws = new WebSocket(url);
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', () => res());
      this.ws.addEventListener('error', (e) => rej(new Error(`WS error: ${e.message || e}`)));
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${msg.error.message} (${msg.error.code})`)); else p.resolve(msg.result);
      } else if (msg.method) {
        const list = this.handlers.get(msg.method);
        if (list) for (const fn of list) fn(msg.params || {}, msg.sessionId);
      }
    });
  }
  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej });
      const msg = { id, method, params };
      if (sessionId) msg.sessionId = sessionId;
      this.ws.send(JSON.stringify(msg));
    });
  }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  close() { try { this.ws.close(); } catch {} }
}
async function getPageWsUrl(browserWsUrl) {
  const host = /^ws:\/\/([^/]+)\//.exec(browserWsUrl)[1];
  const list = await (await fetch(`http://${host}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!page) throw new Error('No page target found');
  return page.webSocketDebuggerUrl;
}

async function main() {
  if (!existsSync(CHROME)) throw new Error(`Chrome not found at ${CHROME}`);
  const hugo = findHugo();
  const buildTmp = mkdtempSync(join(tmpdir(), 'stream-media-v2-site-'));
  tmpDirs.push(buildTmp);
  const prodSrc = join(buildTmp, 'prod-src'), prodPub = join(buildTmp, 'prod-public'), prodCache = join(buildTmp, 'prod-cache');
  const fixSrc = join(buildTmp, 'fix-src'), fixPub = join(buildTmp, 'fix-public'), fixCache = join(buildTmp, 'fix-cache');
  copyRepoForBuild(prodSrc);
  copyRepoForBuild(fixSrc);
  overlayDir(join(REPO_ROOT, 'tools/qa/fixtures/content/blogs'), join(fixSrc, 'content/blogs'));
  overlayDir(join(REPO_ROOT, 'tools/qa/fixtures/static/embeds'), join(fixSrc, 'static/embeds'));
  const prodSrv = await startSiteServer(prodPub);
  const fixSrv = await startSiteServer(fixPub);
  const base = `http://127.0.0.1:${prodSrv.address().port}`;
  const fixBase = `http://127.0.0.1:${fixSrv.address().port}`;
  for (const [src, pub, cache, url, name] of [[prodSrc, prodPub, prodCache, base, 'production'], [fixSrc, fixPub, fixCache, fixBase, 'fixture']]) {
    const r = spawnSync(hugo, ['--gc', '-b', `${url}/`, '--destination', pub, '--cacheDir', cache], { cwd: src, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`Hugo build failed (${name}): ${((r.stderr || '') + (r.stdout || '')).slice(0, 600)}`);
  }

  const pageWsUrl = await getPageWsUrl(await launchChrome());
  const cdp = new CDP(pageWsUrl);
  ws = cdp;
  await cdp.ready;
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Log.enable');

  let current = { consoleErrors: [], failed: [], badResponses: [] };
  cdp.on('Runtime.consoleAPICalled', (p, sid) => { if (!sid && p.type === 'error') current.consoleErrors.push(p.args.map((a) => a.value || a.description || '').join(' ')); });
  cdp.on('Runtime.exceptionThrown', (p, sid) => { if (!sid) current.consoleErrors.push(p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception?.description || '')); });
  cdp.on('Log.entryAdded', (p, sid) => { if (!sid && p.entry && p.entry.level === 'error') current.consoleErrors.push(p.entry.text); });
  cdp.on('Network.loadingFailed', (p) => { if (!p.canceled) current.failed.push(`${p.errorText} ${p.type || ''}`); });
  cdp.on('Network.responseReceived', (p) => { if (p.response && p.response.status >= 400) current.badResponses.push(`${p.response.status} ${p.response.url}`); });

  async function evaluate(expression, sessionId, contextId) {
    const params = { expression, returnByValue: true, awaitPromise: true };
    if (contextId) params.contextId = contextId;
    const res = await cdp.send('Runtime.evaluate', params, sessionId);
    if (res.exceptionDetails) throw new Error(`Eval exception: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}`);
    return res.result.value;
  }
  const results = { ok: true, startedAt: new Date().toISOString(), out: OUT, checks: [], screenshots: [], geometry: {}, notes: [] };
  function check(name, cond, detail) {
    results.checks.push({ name, ok: !!cond, detail: detail === undefined ? '' : detail });
    if (!cond) throw new Error(`CHECK FAILED: ${name}${detail !== undefined ? ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`);
  }
  function note(msg) { results.notes.push(msg); console.log('  note:', msg); }
  async function setViewport(width, height, mobile = false, touch = false) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await cdp.send('Emulation.setTouchEmulationEnabled', touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  }
  async function waitForDoc() {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const ok = await evaluate(`document.readyState === 'complete'`).catch(() => false);
      if (ok) break;
      await sleep(60);
    }
    await sleep(300);
  }
  async function openWithTheme(url, theme) {
    current = { consoleErrors: [], failed: [], badResponses: [] };
    await cdp.send('Page.navigate', { url });
    await waitForDoc();
    await evaluate(`localStorage.setItem('pref-theme', ${JSON.stringify(theme)})`);
    await cdp.send('Page.reload', {});
    await waitForDoc();
  }
  async function screenshot(name) {
    await sleep(200);
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const buf = Buffer.from(shot.data, 'base64');
    const file = join(OUT, `${name}.png`);
    writeFileSync(file, buf);
    results.screenshots.push({ name, file, bytes: buf.length });
    return buf.length;
  }
  async function clipCardShot(name) {
    const box = await evaluate(`(() => { const el = document.querySelector('.stream-item[data-format="interactive"]'); const r = el.getBoundingClientRect(); return { x: Math.max(0, r.left), y: r.top + window.scrollY, w: Math.min(innerWidth, r.width), h: r.height }; })()`);
    await sleep(200);
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: true, clip: { x: box.x, y: box.y, width: box.w, height: box.h, scale: 1 } });
    const buf = Buffer.from(shot.data, 'base64');
    const file = join(OUT, `${name}.png`);
    writeFileSync(file, buf);
    results.screenshots.push({ name, file, bytes: buf.length });
    return buf.length;
  }
  const waitFor = async (fn, timeout = 5000, step = 80) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); }
    return null;
  };

  const HOME_GEOMETRY_JS = `(() => {
    const items = [...document.querySelectorAll('.stream-item')];
    const item = items.find((el) => { const a = el.querySelector('.stream-title a'); return a && a.getAttribute('href').includes('patchwork-cove-teddys-tide-run'); });
    if (!item) return { missing: true };
    const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { l: +b.left.toFixed(2), t: +b.top.toFixed(2), r: +b.right.toFixed(2), b: +b.bottom.toFixed(2), w: +b.width.toFixed(2), h: +b.height.toFixed(2) }; };
    const card = item.getBoundingClientRect();
    const cs = getComputedStyle(item);
    const borderL = parseFloat(cs.borderLeftWidth), borderR = parseFloat(cs.borderRightWidth);
    const head = item.querySelector('.stream-item-head');
    const copy = item.querySelector('.stream-copy');
    const title = item.querySelector('.stream-title');
    const titleLink = item.querySelector('.stream-title a');
    const excerpt = item.querySelector('.stream-excerpt');
    const cover = item.querySelector('.stream-cover');
    const coverImg = item.querySelector('.stream-cover img');
    const foot = item.querySelector('.stream-foot');
    const play = item.querySelector('.stream-play-link');
    const playP = item.querySelector('.stream-play');
    const pcs = play ? getComputedStyle(play) : null;
    const pr = play ? play.getBoundingClientRect() : null;
    const pill = item.querySelector('.stream-item-head .pill');
    const otherCover = items.find((el) => el !== item && el.classList.contains('stream-item--cover'));
    const otherInfo = otherCover ? (() => {
      const ocs = getComputedStyle(otherCover);
      const oc = otherCover.querySelector('.stream-cover');
      const of = otherCover.querySelector('.stream-foot');
      return { areas: ocs.gridTemplateAreas, display: ocs.display, cover: r(oc), foot: r(of), hasMedia: !!otherCover.querySelector('.stream-media'), hasIframe: !!otherCover.querySelector('iframe'), title: otherCover.querySelector('.stream-title') ? otherCover.querySelector('.stream-title').textContent.trim() : '' };
    })() : null;
    return {
      theme: document.documentElement.dataset.theme,
      vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth, bw: document.body.scrollWidth,
      display: cs.display, areas: cs.gridTemplateAreas,
      card: { ...r(item), borderL, borderR },
      expectedContent: { l: +(card.left + borderL + 22).toFixed(2), r: +(card.right - borderR - 22).toFixed(2), w: +(card.width - borderL - borderR - 44).toFixed(2) },
      head: r(head), copy: r(copy), title: r(title), excerpt: r(excerpt),
      cover: r(cover), coverImg: r(coverImg), foot: r(foot),
      children: [...item.children].map((c) => c.className.split(' ')[0]),
      hasMedia: !!item.querySelector('.stream-media'),
      hasMiniDemo: !!item.querySelector('.mini-demo'),
      iframeCount: item.querySelectorAll('iframe').length,
      pageIframeCount: document.querySelectorAll('iframe').length,
      titleText: title ? title.textContent.trim() : '',
      titleHref: titleLink ? titleLink.getAttribute('href') : null,
      excerptText: excerpt ? excerpt.textContent.trim() : '',
      coverImgSrc: coverImg ? coverImg.getAttribute('src') : null,
      coverImgAlt: coverImg ? coverImg.getAttribute('alt') : null,
      footText: foot ? foot.textContent.replace(/\\s+/g, ' ').trim() : '',
      footSpans: foot ? [...foot.querySelectorAll('span')].map((s) => s.textContent.trim()) : [],
      pillText: pill ? pill.textContent.trim() : '',
      dataFormat: item.getAttribute('data-format'),
      filterChips: [...document.querySelectorAll('[data-format-bar] [data-format]')].map((b) => b.getAttribute('data-format')),
      play: play ? {
        exists: true, href: play.getAttribute('href'), ariaLabel: play.getAttribute('aria-label'), text: play.textContent.replace(/\\s+/g, ' ').trim(),
        rect: r(play), display: pcs.display, visibility: pcs.visibility, opacity: pcs.opacity,
        inCopy: copy.contains(play), tag: play.tagName, tabIndex: play.tabIndex,
      } : { exists: false },
      playParagraph: playP ? r(playP) : null,
      hasMediaCards: document.querySelectorAll('.stream-item--has-media').length,
      totalCards: items.length,
      coverCards: document.querySelectorAll('.stream-item--cover').length,
      otherCover,
      otherCoverInfo: otherInfo,
    };
  })()`;

  async function focusPlayLinkViaKeyboard() {
    // Focus the article title link, then press real Tab to reach the Play game link.
    const ok = await evaluate(`(() => { const a = document.querySelector('.stream-item[data-format="interactive"] .stream-title a'); if (!a) return false; a.focus(); return document.activeElement === a; })()`);
    if (!ok) return { ok: false, step: 'title-focus' };
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
    await sleep(120);
    return evaluate(`(() => {
      const a = document.activeElement;
      if (!a) return { ok: false };
      const cs = getComputedStyle(a);
      const r = a.getBoundingClientRect();
      return { ok: a.classList.contains('stream-play-link'), tag: a.tagName, cls: a.className, href: a.getAttribute('href'), outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth, outlineColor: cs.outlineColor, rect: { l: +r.left.toFixed(1), t: +r.top.toFixed(1), r: +r.right.toFixed(1), b: +r.bottom.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) } };
    })()`);
  }

  // =====================================================================
  // 1. HOME STREAM: Patchwork Cove card without media, with Play game link
  // =====================================================================
  const viewports = [
    { name: 'desktop-1440', width: 1440, height: 900, mobile: false, touch: false, desktop: true },
    { name: 'desktop-1920', width: 1920, height: 1080, mobile: false, touch: false, desktop: true },
    { name: 'mobile-390', width: 390, height: 844, mobile: true, touch: true, desktop: false },
    { name: 'mobile-320', width: 320, height: 640, mobile: true, touch: true, desktop: false },
  ];
  for (const vp of viewports) {
    for (const theme of ['light', 'dark']) {
      const label = `${vp.name}-${theme}`;
      console.log(`[home] ${label}`);
      await setViewport(vp.width, vp.height, vp.mobile, vp.touch);
      await openWithTheme(`${base}/`, theme);
      const g = await evaluate(HOME_GEOMETRY_JS);
      check(`${label}: Patchwork Cove stream card found`, !g.missing, g);
      check(`${label}: theme applied`, g.theme === theme, g.theme);
      check(`${label}: card has NO stream-media, mini-demo or iframe on home`, !g.hasMedia && !g.hasMiniDemo && g.iframeCount === 0 && g.pageIframeCount === 0 && g.hasMediaCards === 0, { hasMedia: g.hasMedia, hasMiniDemo: g.hasMiniDemo, iframeCount: g.iframeCount, pageIframeCount: g.pageIframeCount, hasMediaCards: g.hasMediaCards });
      check(`${label}: card children are head, copy, cover, foot (no media row)`, g.children.join(',') === 'stream-item-head,stream-copy,stream-cover,stream-foot', g.children);
      check(`${label}: no horizontal overflow`, g.sw <= g.vw && g.bw <= g.vw, { sw: g.sw, bw: g.bw, vw: g.vw });
      check(`${label}: title, summary, cover image and tags present`, g.titleText.length > 10 && g.excerptText.length > 20 && !!g.coverImgSrc && g.coverImgAlt.length > 10 && g.footSpans.length >= 4 && g.footSpans.some((t) => /AI/i.test(t)) && g.footSpans.some((t) => /WEBGL/i.test(t)), { title: g.titleText, excerptLen: g.excerptText.length, cover: g.coverImgSrc, footSpans: g.footSpans });
      check(`${label}: Interactive pill, data-format and filter chip preserved`, g.dataFormat === 'interactive' && g.pillText.toUpperCase() === 'INTERACTIVE' && g.filterChips.includes('interactive'), { pill: g.pillText, dataFormat: g.dataFormat, chips: g.filterChips });
      check(`${label}: article title link href unchanged`, g.titleHref === '/blogs/patchwork-cove-teddys-tide-run/', g.titleHref);
      // Play game link.
      check(`${label}: Play game link present in copy with correct href and accessible label`, g.play.exists && g.play.inCopy && g.play.tag === 'A' && g.play.href === '/blogs/patchwork-cove-teddys-tide-run/' && g.play.ariaLabel === "Play game: Patchwork Cove — Teddy's Tide Run" && /Play game/i.test(g.play.text) && g.play.display !== 'none' && g.play.visibility !== 'hidden' && g.play.opacity !== '0', g.play);
      check(`${label}: Play game link visible inside card with usable size`, !!g.play.rect && g.play.rect.w >= 70 && g.play.rect.h >= 16 && g.play.rect.l >= g.card.l && g.play.rect.r <= g.card.r && g.play.rect.t >= g.card.t && g.play.rect.b <= g.card.b, g.play.rect);
      check(`${label}: Play game link sits in text block below summary and above foot, aligned with text`, g.playParagraph && g.playParagraph.t >= g.excerpt.b - 0.5 && g.playParagraph.b <= g.foot.t + 0.5 && Math.abs(g.playParagraph.l - g.title.l) <= 0.5, { playP: g.playParagraph, excerpt: g.excerpt, foot: g.foot, titleLeft: g.title.l });
      const kb = await focusPlayLinkViaKeyboard();
      check(`${label}: Play game link reachable by keyboard Tab with visible focus outline`, kb.ok && kb.outlineStyle !== 'none' && parseFloat(kb.outlineWidth) >= 1, kb);
      // Geometry.
      if (vp.desktop) {
        check(`${label}: desktop uses normal 3-row cover grid template`, g.display === 'grid' && g.areas.replace(/\s+/g, ' ') === '"head cover" "copy cover" "foot cover"', { display: g.display, areas: g.areas });
        check(`${label}: cover column is 420px wide at right edge, image 398px`, Math.abs(g.cover.w - 420) <= 0.6 && Math.abs(g.cover.r - (g.card.r - g.card.borderR)) <= 0.6 && Math.abs(g.coverImg.w - 398) <= 0.8 && Math.abs(g.coverImg.r - g.expectedContent.r) <= 0.6, { cover: g.cover, coverImg: g.coverImg, card: g.card });
        check(`${label}: footer/tags sit in left column beneath text`, g.foot.l >= g.card.l && g.foot.r <= g.cover.l + 0.6 && g.foot.t >= g.copy.b - 0.5, { foot: g.foot, coverLeft: g.cover.l, copyBottom: g.copy.b });
        check(`${label}: title/summary stay at inner left in left column`, Math.abs(g.title.l - g.expectedContent.l) <= 0.6 && Math.abs(g.excerpt.l - g.expectedContent.l) <= 0.6 && g.title.r <= g.cover.l + 0.6 && g.excerpt.r <= g.cover.l + 0.6, { title: g.title, excerpt: g.excerpt, coverLeft: g.cover.l });
        check(`${label}: no blank media row (card height compact, not inflated)`, g.card.h <= Math.max(g.cover.h, g.foot.b - g.card.t) + 4 && g.card.h < 450, { cardH: g.card.h, coverH: g.cover.h, footBottom: g.foot.b });
      } else {
        check(`${label}: mobile keeps display block and DOM order head, copy, cover, foot`, g.display === 'block' && g.children.join(',') === 'stream-item-head,stream-copy,stream-cover,stream-foot', { display: g.display, children: g.children });
        check(`${label}: mobile cover and footer fit inside card without clipping`, g.cover.l >= g.card.l - 0.5 && g.cover.r <= g.card.r + 0.5 && g.foot.l >= g.card.l - 0.5 && g.foot.r <= g.card.r + 0.5 && g.play.rect.l >= g.card.l - 0.5 && g.play.rect.r <= g.card.r + 0.5, { card: g.card, cover: g.cover, foot: g.foot, play: g.play.rect });
        check(`${label}: mobile order head -> copy -> cover -> foot`, g.head.t <= g.copy.t && g.copy.b <= g.cover.t + 0.5 && g.cover.b <= g.foot.t + 0.5, { head: g.head.t, copy: [g.copy.t, g.copy.b], cover: [g.cover.t, g.cover.b], foot: g.foot.t });
      }
      // Other stream cards unchanged (normal cover card still original layout).
      if (vp.desktop) {
        check(`${label}: other stream cards unchanged (cover card original grid, 420 cover, left-column foot, no media)`, !!g.otherCoverInfo && g.otherCoverInfo.display === 'grid' && g.otherCoverInfo.areas.replace(/\s+/g, ' ') === '"head cover" "copy cover" "foot cover"' && !g.otherCoverInfo.hasMedia && !g.otherCoverInfo.hasIframe && g.otherCoverInfo.cover.w <= 420.5 && g.otherCoverInfo.foot.r < g.otherCoverInfo.cover.l + 1, g.otherCoverInfo);
      } else {
        check(`${label}: other stream cards unchanged on mobile (block layout, cover/foot within card, no media)`, !!g.otherCoverInfo && g.otherCoverInfo.display === 'block' && !g.otherCoverInfo.hasMedia && !g.otherCoverInfo.hasIframe && g.otherCoverInfo.cover.w <= g.card.w && g.otherCoverInfo.foot.r <= g.card.r + 0.5, g.otherCoverInfo);
      }
      check(`${label}: no console errors on home`, current.consoleErrors.length === 0, { errors: current.consoleErrors, bad: current.badResponses, failed: current.failed });
      results.geometry[label] = g;
      // Screenshots (blur keyboard focus so resting card styling is captured).
      await evaluate(`(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); const el = [...document.querySelectorAll('.stream-item')].find((x) => { const a = x.querySelector('.stream-title a'); return a && a.getAttribute('href').includes('patchwork-cove-teddys-tide-run'); }); const y = el.getBoundingClientRect().top + window.scrollY - 8; window.scrollTo(0, y); return true; })()`);
      await sleep(350);
      const bytes = vp.desktop ? await screenshot(`home-${label}`) : await clipCardShot(`home-${label}`);
      check(`${label}: screenshot substantial`, bytes > 15000, bytes);
    }
  }

  // =====================================================================
  // 2. FIXTURE INTERACTIVE FEED EMBED STILL RENDERS (global behavior intact)
  // =====================================================================
  console.log('[fixture] interactive feed embed still renders');
  await setViewport(1440, 900, false, false);
  await openWithTheme(`${fixBase}/`, 'light');
  const fix = await evaluate(`(() => {
    const item = [...document.querySelectorAll('.stream-item')].find((el) => { const a = el.querySelector('.stream-title a'); return a && a.getAttribute('href').includes('fixture-interactive-post'); });
    if (!item) return { missing: true };
    const media = item.querySelector('.stream-media');
    const iframe = item.querySelector('.stream-media iframe');
    const mini = item.querySelector('.stream-media .mini-demo');
    const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { l: +b.left.toFixed(1), t: +b.top.toFixed(1), r: +b.right.toFixed(1), b: +b.bottom.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }; };
    return { missing: false, hasMedia: !!media, hasMini: !!mini, hasIframe: !!iframe, iframeSrc: iframe ? iframe.getAttribute('src') : null, iframeSandbox: iframe ? iframe.getAttribute('sandbox') : null, iframeTitle: iframe ? iframe.getAttribute('title') : null, iframeRect: r(iframe), mediaRect: r(media), cardPlayLinks: item.querySelectorAll('.stream-play-link').length, sw: document.documentElement.scrollWidth, vw: innerWidth, cards: document.querySelectorAll('.stream-item').length };
  })()`);
  check('fixture: interactive feed card found', !fix.missing, fix);
  check('fixture: interactive feed embed still renders (stream-media + sandboxed iframe)', fix.hasMedia && fix.hasMini && fix.hasIframe && /\/embeds\/queue-simulator\.html/.test(fix.iframeSrc || '') && fix.iframeSandbox === 'allow-scripts' && Math.abs(fix.iframeRect.h - 260) <= 1 && fix.iframeRect.w > 400, fix);
  check('fixture: fixture interactive card does not get Play game link (opt-out only)', fix.cardPlayLinks === 0, fix.cardPlayLinks);
  check('fixture: no horizontal overflow', fix.sw <= fix.vw, { sw: fix.sw, vw: fix.vw });
  await evaluate(`(() => { const el = [...document.querySelectorAll('.stream-item')].find((x) => { const a = x.querySelector('.stream-title a'); return a && a.getAttribute('href').includes('fixture-interactive-post'); }); const y = el.getBoundingClientRect().top + window.scrollY - 8; window.scrollTo(0, y); return true; })()`);
  await sleep(300);
  await screenshot('fixture-interactive-feed-1440-light');
  results.geometry.fixture = fix;

  // =====================================================================
  // 3. ARTICLE PAGE EMBED UNCHANGED (620px, sandbox allow-scripts, no overflow)
  // =====================================================================
  for (const vp of [
    { name: 'article-1440', width: 1440, height: 900, mobile: false, touch: false, themes: ['light', 'dark'] },
    { name: 'article-390', width: 390, height: 844, mobile: true, touch: true, themes: ['light'] },
  ]) {
    for (const theme of vp.themes) {
      const label = `${vp.name}-${theme}`;
      console.log(`[article] ${label}`);
      await setViewport(vp.width, vp.height, vp.mobile, vp.touch);
      await openWithTheme(`${base}/blogs/patchwork-cove-teddys-tide-run/`, theme);
      await evaluate(`(() => { const f = document.querySelector('.d7-embed-figure iframe'); if (f) f.scrollIntoView({ block: 'center' }); return !!f; })()`);
      await sleep(500);
      const art = await evaluate(`(() => {
        const f = document.querySelector('.d7-embed-figure iframe');
        if (!f) return { missing: true };
        const r = f.getBoundingClientRect();
        return { theme: document.documentElement.dataset.theme, w: +r.width.toFixed(1), h: +r.height.toFixed(1), top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1), sandbox: f.getAttribute('sandbox'), src: f.getAttribute('src'), title: f.getAttribute('title'), sw: document.documentElement.scrollWidth, vw: innerWidth, vh: innerHeight, iframes: document.querySelectorAll('iframe').length };
      })()`);
      check(`${label}: article embed iframe exists with 620px height and allow-scripts`, !art.missing && art.theme === theme && Math.abs(art.h - 620) <= 1 && art.sandbox === 'allow-scripts' && /\/embeds\/patchwork-cove\.html/.test(art.src || '') && art.iframes === 1, art);
      check(`${label}: article iframe inside viewport with no horizontal overflow`, art.sw <= art.vw + 1 && art.left >= 0 && art.right <= art.vw + 1 && art.top >= -1 && art.bottom <= art.vh + 1, art);
      if (vp.mobile) check(`${label}: mobile article iframe has no horizontal overflow`, art.sw <= art.vw + 1 && art.left >= -0.5 && art.right <= art.vw + 0.5, art);
      const bytes = await screenshot(`article-embed-${label}`);
      check(`${label}: article screenshot substantial`, bytes > 15000, bytes);
      results.geometry[label] = art;
      if (vp.name === 'article-1440' && theme === 'light') {
        // Verify the game actually boots and renders inside the unchanged article iframe.
        let embedTarget = null;
        for (let i = 0; i < 60 && !embedTarget; i++) {
          const { targetInfos } = await cdp.send('Target.getTargets');
          embedTarget = targetInfos.find((t) => t.type === 'iframe' && t.url && t.url.includes('/embeds/patchwork-cove.html'));
          if (!embedTarget) await sleep(150);
        }
        check('article: sandboxed game iframe target present', !!embedTarget, embedTarget ? embedTarget.url : 'missing');
        const att = await cdp.send('Target.attachToTarget', { targetId: embedTarget.targetId, flatten: true });
        const session = att.sessionId;
        const ctxs = [];
        const onCtx = (p, sid) => { if (sid === session) ctxs.push(p.context); };
        cdp.on('Runtime.executionContextCreated', onCtx);
        await cdp.send('Runtime.enable', {}, session);
        const ctx = await waitFor(() => ctxs.find((c) => c.auxData && c.auxData.isDefault && (c.origin === '://' || c.origin === 'null')) || null, 8000, 100);
        const evalIn = (expr) => evaluate(expr, session, ctx ? ctx.id : undefined);
        const ready = await waitFor(() => evalIn(`!!(window.__patchworkCove && document.documentElement.dataset.gameReady === '1')`).catch(() => false), 15000, 120);
        const meta = ready ? await evalIn(`(() => { const s = window.__patchworkCove.getState(); const px = window.__patchworkCove.probePixels(); return { status: s.status, gl: s.gl, px, vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight }; })()`) : null;
        check('article: game boots inside 620px iframe with WebGL2 rendering and no overflow', ready === true && meta && meta.gl === true && meta.px.ok && meta.px.nonBlank > 0.5 && meta.px.distinctColors > 20 && Math.abs(meta.vh - 620) <= 1 && meta.sw <= meta.vw + 1 && meta.sh <= meta.vh + 1, meta);
        results.geometry.articleGame = meta;
        try { await cdp.send('Target.detachFromTarget', { sessionId: session }); } catch {}
      }
    }
  }

  results.ok = true;
  results.elapsedMs = Date.now() - START_MS;
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`OK: ${results.checks.length} checks passed, ${results.screenshots.length} screenshots -> ${OUT}`);
  cleanup();
}
main().catch((err) => fail(err && err.stack ? err.stack : String(err)));
