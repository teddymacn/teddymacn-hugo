#!/usr/bin/env node
// Focused Hugo 0.156.0 QA for the new Bob edition route + companion blog post.
// Asserts: original post/embed hashes unchanged; homepage new card has cover + Play link, no widget;
// new post embed points at /embeds/patchwork-cove-bob.html, boots Bob art after Start (not fallback),
// immediate win + timeout/partial loss, keyboard/touch, 390px layout, tables/code/images, zero network.
// Usage: node src/patchwork-cove/bob/qa-companion-post.mjs [--out .artifacts/immediate-win]

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, statSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(DIR, '../../..');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function arg(name, fallback) { const eq = process.argv.find((a) => a.startsWith(`--${name}=`)); if (eq) return eq.slice(name.length + 3); const i = process.argv.indexOf(`--${name}`); return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback; }
const OUT = resolve(ROOT, arg('out', '.artifacts/immediate-win'));
const SHOTS = join(OUT, 'screenshots');
const NEW_POST = 'i-tried-bob-on-my-ai-built-3d-browser-game';
const OLD_POST = 'patchwork-cove-teddys-tide-run';
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');

let chrome = null, profile = null, ws = null, server = null, siteTmp = null;
function cleanup() { try { ws && ws.close(); } catch {} try { chrome && chrome.kill('SIGKILL'); } catch {} try { server && server.close(); } catch {} try { profile && rmSync(profile, { recursive: true, force: true }); } catch {} try { siteTmp && rmSync(siteTmp, { recursive: true, force: true }); } catch {} }
process.on('exit', cleanup);
function findHugo() {
  const cands = ['/private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/hugo156/expanded/Payload/hugo', '/private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/hugo-0.156.0/expanded/Payload/hugo'];
  for (const c of cands) { try { const r = spawnSync(c, ['version'], { encoding: 'utf8' }); if (r.status === 0 && (r.stdout || '').includes('v0.156.0')) return c; } catch {} }
  throw new Error('Hugo 0.156.0 not found');
}
function launchChrome() {
  return new Promise((res, rej) => {
    profile = mkdtempSync(join(tmpdir(), 'pc-postqa-chrome-'));
    chrome = spawn(CHROME, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => rej(new Error('Chrome start timeout: ' + err.slice(0, 400))), 25000);
    chrome.stderr.on('data', (c) => { err += c; const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(err); if (m) { clearTimeout(timer); res(m[1]); } });
    chrome.on('exit', (c) => { clearTimeout(timer); rej(new Error('Chrome exited ' + c + ': ' + err.slice(0, 300))); });
  });
}
class CDP {
  constructor(url) {
    this.nextId = 1; this.pending = new Map(); this.handlers = new Map();
    this.ws = new WebSocket(url);
    this.ready = new Promise((res, rej) => { this.ws.addEventListener('open', () => res()); this.ws.addEventListener('error', (e) => rej(new Error(String(e.message || e)))); });
    this.ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.id) { const p = this.pending.get(m.id); if (!p) return; this.pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
      else if (m.method) { const l = this.handlers.get(m.method); if (l) for (const fn of l) fn(m.params || {}, m.sessionId); }
    });
  }
  send(method, params = {}, sessionId) { const id = this.nextId++; return new Promise((res, rej) => { const timer = setTimeout(() => { this.pending.delete(id); rej(new Error('CDP timeout: ' + method)); }, 20000); this.pending.set(id, { resolve: (v) => { clearTimeout(timer); res(v); }, reject: (e) => { clearTimeout(timer); rej(e); } }); const msg = { id, method, params }; if (sessionId) msg.sessionId = sessionId; this.ws.send(JSON.stringify(msg)); }); }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  close() { try { this.ws.close(); } catch {} }
}
function startSiteServer(root) {
  const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.xml': 'application/xml' };
  return new Promise((res) => {
    const srv = createServer((req, r) => {
      try {
        const p = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
        let f = join(root, p); if (f.startsWith(root) && statSync(f).isDirectory()) f = join(f, 'index.html');
        if (!existsSync(f) || !statSync(f).isFile()) { r.writeHead(404); return r.end('not found'); }
        const d = readFileSync(f); r.writeHead(200, { 'content-type': MIME[f.match(/\.[a-z0-9]+$/i)?.[0]?.toLowerCase()] || 'application/octet-stream' }); r.end(d);
      } catch (e) { r.writeHead(500); r.end(String(e)); }
    });
    srv.listen(0, '127.0.0.1', () => res(srv));
  });
}
const AUTOPILOT_JS = `
function makeAuto(useRamp, bankAt) {
  const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
  const bank = { x: 10.7, z: -4.1 };
  const rdx = 0.94 / Math.hypot(0.94, 0.34), rdz = 0.34 / Math.hypot(0.94, 0.34);
  const ramp = { x: -7.5, z: -1.5, dx: rdx, dz: rdz, halfLen: 2.6 };
  const bankLimit = bankAt || 2;
  return function (s) {
    const b = s.boat, carrying = s.carried.count, jump = s.crates[10];
    let tx, tz, wantBoost = false, thr = 1;
    const bankedCrates = typeof s.bankedCrates === 'number' ? s.bankedCrates : (s.banked >= 30 ? 3 : 0);
    const rampNow = useRamp && !jump.collected && carrying === 0 && bankedCrates >= 3;
    if (rampNow) {
      const rx = b.x - ramp.x, rz = b.z - ramp.z;
      const along = rx * ramp.dx + rz * ramp.dz, side = -rx * ramp.dz + rz * ramp.dx;
      const stX = ramp.x - ramp.dx * (ramp.halfLen + 6), stZ = ramp.z - ramp.dz * (ramp.halfLen + 6);
      const exX = ramp.x + ramp.dx * (ramp.halfLen + 5), exZ = ramp.z + ramp.dz * (ramp.halfLen + 5);
      const herr = Math.abs(wrap(Math.atan2(ramp.dx, ramp.dz) - b.heading));
      const aligned = Math.abs(side) < 1.4 && along > -ramp.halfLen - 6 && along < ramp.halfLen && herr < 0.45;
      if (aligned) { tx = exX; tz = exZ; wantBoost = true; }
      else { tx = stX; tz = stZ; if (Math.hypot(tx - b.x, tz - b.z) < 7) thr = 0.3; }
    } else if (carrying > 0 && (carrying >= bankLimit || !s.crates.some((c) => !c.collected && !c.air))) {
      tx = bank.x; tz = bank.z;
    } else {
      let best = null, bd = 1e9;
      for (const c of s.crates) {
        if (c.collected || c.air) continue;
        const d = Math.hypot(c.x - b.x, c.z - b.z);
        if (d < bd) { bd = d; best = c; }
      }
      if (!best) { tx = bank.x; tz = bank.z; } else { tx = best.x; tz = best.z; }
    }
    const e = wrap(Math.atan2(tx - b.x, tz - b.z) - b.heading);
    const boost = wantBoost ? Math.abs(e) < 0.35 && s.boost.meter > 12 && !b.air : s.boost.meter > 20 && Math.abs(e) < 0.3 && !b.air && thr === 1;
    return { x: Math.max(-1, Math.min(1, -e * 2.6)), y: thr, boost };
  };
}
function drive(useRamp, opts) {
  const g = window.__patchworkCove, auto = makeAuto(useRamp, opts && opts.bankAt);
  const maxSteps = (opts && opts.maxSteps) || 4000;
  let steps = 0, s = g.getState();
  while (s.status === 'running' && steps < maxSteps) { g.setInput(auto(s)); s = g.step(1, { render: false }); steps++; }
  return { state: g.getState(), summary: g.getSummary(), steps };
}
`;

async function main() {
  mkdirSync(SHOTS, { recursive: true });
  const results = { ok: true, startedAt: new Date().toISOString(), checks: [], shots: [], consoleErrors: [], iframeErrors: [], requests: [], hashes: {} };
  const check = (name, cond, detail) => { results.checks.push({ name, ok: !!cond, detail }); if (!cond) results.ok = false; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' ' + JSON.stringify(detail) : '')); };

  // ---- pre-build hashes ----
  const origEmbed = join(ROOT, 'static/embeds/patchwork-cove.html');
  const origPost = join(ROOT, 'content/blogs', OLD_POST, 'index.md');
  const newEmbed = join(ROOT, 'static/embeds/patchwork-cove-bob.html');
  results.hashes = { originalEmbed: sha(origEmbed), originalPost: sha(origPost), bobEmbed: sha(newEmbed) };
  check('original live embed unchanged byte-for-byte before build', results.hashes.originalEmbed === 'b58a8329102474430b7f172a1a477f634c22796a150534e996982130c96b36b1', results.hashes.originalEmbed);
  check('original live post unchanged byte-for-byte before build', results.hashes.originalPost === 'e13843de4c0f783eecc435807a77bd1cc54ebc716b1897cf5150481db150b41e', results.hashes.originalPost);

  // ---- Hugo 0.156.0 build ----
  const hugo = findHugo();
  siteTmp = mkdtempSync(join(tmpdir(), 'pc-postqa-site-'));
  cpSync(ROOT, siteTmp, { recursive: true, filter: (src) => { const rel = src.slice(ROOT.length + 1); if (!rel) return true; const first = rel.split('/')[0]; return !['.git', '.artifacts', '.tools', 'public', 'resources', 'node_modules', '.hugo_build.lock'].includes(first); } });
  const pub = join(siteTmp, 'public');
  const hb = spawnSync(hugo, ['--source', siteTmp, '--destination', pub, '--baseURL', 'http://127.0.0.1/'], { encoding: 'utf8', timeout: 120000 });
  const newPostHtml = join(pub, 'blogs', NEW_POST, 'index.html');
  const oldPostHtml = join(pub, 'blogs', OLD_POST, 'index.html');
  check('hugo 0.156.0 builds site with new companion post + Bob embed route', hb.status === 0 && existsSync(newPostHtml) && existsSync(oldPostHtml) && existsSync(join(pub, 'embeds/patchwork-cove-bob.html')), { status: hb.status, stderr: (hb.stderr || '').slice(0, 400) });
  check('Hugo public original embed is byte-for-byte baseline', existsSync(join(pub, 'embeds/patchwork-cove.html')) && sha(join(pub, 'embeds/patchwork-cove.html')) === 'b58a8329102474430b7f172a1a477f634c22796a150534e996982130c96b36b1');
  check('Hugo public new Bob embed matches static route', existsSync(join(pub, 'embeds/patchwork-cove-bob.html')) && sha(join(pub, 'embeds/patchwork-cove-bob.html')) === results.hashes.bobEmbed);

  server = await startSiteServer(pub);
  const base = `http://127.0.0.1:${server.address().port}`;
  const bws = await launchChrome();
  const host = /^ws:\/\/([^/]+)\//.exec(bws)[1];
  const list = await (await fetch(`http://${host}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  const cdp = new CDP(page.webSocketDebuggerUrl); ws = cdp; await cdp.ready;
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable');
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  let currentErrors = [], currentReqs = [];
  cdp.on('Runtime.exceptionThrown', (p, sid) => { if (!sid) currentErrors.push(p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception?.description || '')); });
  cdp.on('Runtime.consoleAPICalled', (p, sid) => { if (!sid && p.type === 'error') currentErrors.push(p.args.map((a) => a.value || a.description || '').join(' ')); });
  cdp.on('Network.requestWillBeSent', (p, sid) => { if (!sid) currentReqs.push(p.request.url); });
  const evaluate = async (expr, sid, ctx) => { const params = { expression: expr, returnByValue: true, awaitPromise: true }; if (ctx) params.contextId = ctx; const r = await cdp.send('Runtime.evaluate', params, sid); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value; };
  const setViewport = async (w, h, mobile, dpr, touch) => { await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile }); await cdp.send('Emulation.setTouchEmulationEnabled', touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false }); };
  const open = async (url) => { currentErrors = []; currentReqs = []; await cdp.send('Page.navigate', { url }); await cdp.send('Page.bringToFront').catch(() => {}); await sleep(900); };
  const shot = async (name) => { await sleep(150); const s = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true }); const buf = Buffer.from(s.data, 'base64'); writeFileSync(join(SHOTS, name + '.png'), buf); results.shots.push({ name, bytes: buf.length }); };
  const mouseClick = async (x, y) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await sleep(120); };
  const key = async (type, code, k, vk) => cdp.send('Input.dispatchKeyEvent', { type, code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  const external = (reqs) => reqs.filter((u) => !u.startsWith('http://127.0.0.1') && !u.startsWith('data:') && !u.startsWith('about:'));

  // Attach to the new post's sandboxed game iframe target.
  const attachGameIframe = async (expectPath) => {
    let tgt = null;
    for (let i = 0; i < 80 && !tgt; i++) { const { targetInfos } = await cdp.send('Target.getTargets'); tgt = targetInfos.find((t) => t.type === 'iframe' && t.url && t.url.includes(expectPath)); if (!tgt) await sleep(150); }
    if (!tgt) return null;
    const att = await cdp.send('Target.attachToTarget', { targetId: tgt.targetId, flatten: true });
    const sid = att.sessionId;
    const ctxs = [], ifErrors = [], ifReqs = [];
    cdp.on('Runtime.executionContextCreated', (p, s) => { if (s === sid) ctxs.push(p.context); });
    cdp.on('Runtime.exceptionThrown', (p, s) => { if (s === sid) ifErrors.push(p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception?.description || '')); });
    cdp.on('Runtime.consoleAPICalled', (p, s) => { if (s === sid && p.type === 'error') ifErrors.push(p.args.map((a) => a.value || a.description || '').join(' ')); });
    cdp.on('Network.requestWillBeSent', (p, s) => { if (s === sid) ifReqs.push(p.request.url); });
    await cdp.send('Runtime.enable', {}, sid); await cdp.send('Network.enable', {}, sid);
    await sleep(600);
    const ctx = ctxs.find((c) => c.auxData && c.auxData.isDefault && (c.origin === '://' || c.origin === 'null' || c.origin === base)) || ctxs[0];
    const evalIn = (expr) => evaluate(expr, sid, ctx ? ctx.id : undefined);
    let ready = false;
    for (let i = 0; i < 80; i++) { ready = await evalIn(`!!(window.__patchworkCove && document.documentElement.dataset.gameReady === '1')`).catch(() => false); if (ready) break; await sleep(150); }
    return { tgt, sid, ctx, evalIn, ifErrors, ifReqs, ready };
  };

  // =====================================================================
  // 1. DESKTOP: homepage + new article + embedded Bob game
  // =====================================================================
  await setViewport(1440, 900, false, 1, false);
  await open(`${base}/`);
  const home = await evaluate(`(() => { const items = Array.from(document.querySelectorAll('[data-stream-item]')).map((li) => ({ title: li.querySelector('.stream-title')?.textContent.trim(), link: li.querySelector('.stream-title a')?.getAttribute('href'), hasCover: !!li.querySelector('.stream-cover img'), coverSrc: li.querySelector('.stream-cover img')?.getAttribute('src'), hasPlay: !!li.querySelector('.stream-play-link'), playText: li.querySelector('.stream-play-link')?.textContent.replace(/\\s+/g, ' ').trim(), hasIframe: !!li.querySelector('iframe'), format: li.getAttribute('data-format') })); return { items: items.slice(0, 4), total: items.length }; })()`);
  const newCard = home.items.find((i) => i.link && i.link.includes(NEW_POST));
  const oldCard = home.items.find((i) => i.link && i.link.includes(OLD_POST));
  check('homepage: new companion post appears first with cover, Play link and no inline iframe widget', !!newCard && home.items[0].link.includes(NEW_POST) && newCard.hasCover && /cover-1200/.test(newCard.coverSrc || '') && newCard.hasPlay && /Play game/.test(newCard.playText) && newCard.hasIframe === false && newCard.format === 'interactive', { newCard, first: home.items[0] });
  check('homepage: original post card remains present', !!oldCard && oldCard.hasPlay, oldCard);
  await shot('article-home-desktop');

  await open(`${base}/blogs/${NEW_POST}/`);
  // Scroll through the article so lazy images load, then wait for decode.
  await evaluate(`(async () => { const max = document.documentElement.scrollHeight; for (let y = 0; y <= max; y += 500) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 80)); } window.scrollTo(0, 0); await Promise.all(Array.from(document.querySelectorAll('.article-body img')).map((i) => i.complete ? null : new Promise((r) => { i.onload = r; i.onerror = r; setTimeout(r, 2500); }))); })()`);
  await sleep(200);
  const art = await evaluate(`(() => { const de = document.documentElement; const fig = document.querySelector('.d7-embed-figure iframe'); if (fig) fig.scrollIntoView({ block: 'center' }); const imgs = Array.from(document.querySelectorAll('.article-body img')).map((i) => ({ src: i.getAttribute('src'), complete: i.complete, w: i.naturalWidth, h: i.naturalHeight })); const tables = document.querySelectorAll('.article-body .d7-dt table').length; const code = document.querySelectorAll('.article-body .code-block').length; const h1 = document.querySelector('.article-title')?.textContent; return { title: h1, sw: de.scrollWidth, vw: innerWidth, fig: fig ? { src: fig.getAttribute('src'), sandbox: fig.getAttribute('sandbox'), h: +fig.getBoundingClientRect().height.toFixed(1), left: +fig.getBoundingClientRect().left.toFixed(1), top: +fig.getBoundingClientRect().top.toFixed(1), w: +fig.getBoundingClientRect().width.toFixed(1) } : null, imgs, tables, code, coverMeta: document.querySelector('meta[property="og:image"]')?.getAttribute('content') || '' }; })()`);
  check('new post: title, sandboxed Bob embed iframe, tables, code block and images render', art.title === 'I Tried Bob on My AI-Built 3D Browser Game' && art.fig && art.fig.sandbox === 'allow-scripts' && /\/embeds\/patchwork-cove-bob\.html/.test(art.fig.src || '') && Math.abs(art.fig.h - 620) <= 1 && art.tables >= 3 && art.code >= 1 && art.imgs.length >= 6 && art.imgs.every((i) => i.complete && i.w > 0 && i.h > 0) && art.sw <= art.vw + 1, { title: art.title, fig: art.fig, tables: art.tables, code: art.code, imgs: art.imgs, sw: art.sw, vw: art.vw });
  check('new post: desktop page has no external requests or console errors', external(currentReqs).length === 0 && currentErrors.length === 0, { ext: external(currentReqs), errors: currentErrors });
  await shot('article-desktop');

  const game = await attachGameIframe('/embeds/patchwork-cove-bob.html');
  check('article desktop: Bob embed iframe target boots', !!game && game.ready, game ? { url: game.tgt.url } : 'missing');
  const beforeStart = await game.evalIn(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, art: s.art, tris: s.tris, gl: s.gl, hasWin: !!document.getElementById('ov-win'), hint: document.getElementById('hud-hint').textContent }; })()`);
  check('article desktop: Bob embed boots Bob art mode (not Classic fallback) before Start', beforeStart.status === 'ready' && beforeStart.art === 'bob' && beforeStart.tris === 13404 && beforeStart.gl && beforeStart.hasWin && /Banked 0\/11/.test(beforeStart.hint), beforeStart);
  // Real click Start inside the iframe via parent coordinates.
  const figBox = await evaluate(`(() => { const f = document.querySelector('.d7-embed-figure iframe'); f.scrollIntoView({ block: 'center' }); const r = f.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`);
  await sleep(300);
  const startLocal = await game.evalIn(`(() => { const r = document.getElementById('btn-start').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await mouseClick(figBox.left + startLocal.x, figBox.top + startLocal.y);
  await sleep(350);
  const started = await game.evalIn(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, art: s.art, tris: s.tris, loop: s.loop }; })()`);
  check('article desktop: Start inside sandboxed iframe runs the Bob edition', started.status === 'running' && started.art === 'bob' && started.tris === 13404, started);
  // Keyboard smoke inside the iframe: W drives forward.
  const kb0 = await game.evalIn(`window.__patchworkCove.getState()`);
  await key('keyDown', 'KeyW', 'w', 87); await sleep(500); await key('keyUp', 'KeyW', 'w', 87);
  const kb1 = await game.evalIn(`window.__patchworkCove.getState()`);
  check('article desktop: keyboard W moves the boat inside the iframe', Math.hypot(kb1.boat.x - kb0.boat.x, kb1.boat.z - kb0.boat.z) > 0.4 && kb1.art === 'bob', { moved: +Math.hypot(kb1.boat.x - kb0.boat.x, kb1.boat.z - kb0.boat.z).toFixed(2) });
  // Immediate win via deterministic input route + orca/ramp/lighthouse interactions in the iframe.
  await game.evalIn(`window.__patchworkCove.restart(20270101); ${AUTOPILOT_JS}; window.__winRun = drive(true, {}); window.__winState = window.__patchworkCove.getState(); window.__winSummary = window.__patchworkCove.getSummary(); window.__px = window.__patchworkCove.probePixels();`);
  await sleep(520);
  const win = await game.evalIn(`(() => { const s = window.__patchworkCove.getState(); const sum = window.__winSummary; return { status: s.status, art: s.art, tris: s.tris, score: s.score, remaining: s.remaining, finishCount: s.finishCount, summary: sum, winVisible: !document.getElementById('ov-win').hidden, endVisible: !document.getElementById('ov-end').hidden, title: document.querySelector('#ov-win h2').textContent, scoreText: document.getElementById('win-score').textContent, timeText: document.getElementById('win-time').textContent, cratesText: document.getElementById('win-crates').textContent, px: window.__px }; })()`);
  check('article desktop: immediate win works inside iframe (score 140, Victory, orca/ramp/bank interactions)', win.status === 'won' && win.art === 'bob' && win.score === 140 && win.summary.bankedCrates === 11 && win.summary.rampJumps >= 1 && win.summary.orcaSurfaced >= 1 && win.summary.bankCount >= 1 && win.winVisible && !win.endVisible && win.title === 'Victory!' && win.scoreText === '140' && win.cratesText === '11 / 11' && /^\d+:\d\d$/.test(win.timeText) && win.finishCount === 1 && win.px.ok && win.px.nonBlank > 0.5, win);
  await shot('article-desktop-win');
  // Partial timeout loss inside iframe.
  await game.evalIn(`window.__patchworkCove.restart(20270101); ${AUTOPILOT_JS}; drive(false, { bankAt: 3 });`);
  const loss = await game.evalIn(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, score: s.score, winVisible: !document.getElementById('ov-win').hidden, endVisible: !document.getElementById('ov-end').hidden, endTitle: document.querySelector('#ov-end h2').textContent }; })()`);
  check('article desktop: partial 115 run times out to loss inside iframe', loss.status === 'ended' && loss.score === 115 && loss.endVisible && !loss.winVisible && loss.endTitle === "Time's up!", loss);
  check('article desktop: iframe has no console errors or external requests', game.ifErrors.length === 0 && external(game.ifReqs).length === 0, { errors: game.ifErrors, ext: external(game.ifReqs) });

  // =====================================================================
  // 2. MOBILE 390x844: article layout + touch inside iframe
  // =====================================================================
  await setViewport(390, 844, true, 1, true);
  await open(`${base}/blogs/${NEW_POST}/`);
  const mArt = await evaluate(`(() => { const de = document.documentElement; const f = document.querySelector('.d7-embed-figure iframe'); f.scrollIntoView({ block: 'center' }); const r = f.getBoundingClientRect(); return { sw: de.scrollWidth, vw: innerWidth, fig: { left: +r.left.toFixed(1), top: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }, tablesOverflow: Array.from(document.querySelectorAll('.article-body .d7-dt')).some((t) => t.scrollWidth > t.clientWidth + 1), codeOverflow: Array.from(document.querySelectorAll('.article-body pre')).every((p) => p.scrollWidth <= p.clientWidth + 1 || getComputedStyle(p).overflowX === 'auto') }; })()`);
  check('new post 390px: no horizontal overflow, embed and tables/code fit', mArt.sw <= mArt.vw + 1 && mArt.fig.left >= 0 && mArt.fig.left + mArt.fig.w <= mArt.vw + 1 && Math.abs(mArt.fig.h - 620) <= 1 && !mArt.tablesOverflow && mArt.codeOverflow, mArt);
  await shot('article-mobile390');
  const mGame = await attachGameIframe('/embeds/patchwork-cove-bob.html');
  check('article mobile390: Bob embed iframe target boots', !!mGame && mGame.ready, mGame ? { url: mGame.tgt.url } : 'missing');
  const mBefore = await mGame.evalIn(`(() => { const s = window.__patchworkCove.getState(); const de = document.documentElement; return { art: s.art, tris: s.tris, status: s.status, touch: document.getElementById('game').classList.contains('touch'), sw: de.scrollWidth, vw: innerWidth, hint: document.getElementById('hud-hint').textContent }; })()`);
  check('article mobile390: iframe boots Bob art, touch layout, no overflow, progress HUD', mBefore.art === 'bob' && mBefore.tris === 13404 && mBefore.touch && mBefore.sw <= mBefore.vw + 1 && /Banked 0\/11/.test(mBefore.hint), mBefore);
  const mFigBox = await evaluate(`(() => { const f = document.querySelector('.d7-embed-figure iframe'); const r = f.getBoundingClientRect(); return { left: r.left, top: r.top }; })()`);
  const mStart = await mGame.evalIn(`(() => { const r = document.getElementById('btn-start').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const tx = mFigBox.left + mStart.x, ty = mFigBox.top + mStart.y;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tx, y: ty, id: 1 }] });
  await sleep(70);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(300);
  const mStarted = await mGame.evalIn(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, art: s.art, loop: s.loop, touch: document.getElementById('game').classList.contains('touch') }; })()`);
  check('article mobile390: tapping Start inside iframe runs Bob edition touch mode', mStarted.status === 'running' && mStarted.art === 'bob' && mStarted.touch, mStarted);
  await mGame.evalIn(`window.__patchworkCove.restart(20270101); ${AUTOPILOT_JS}; drive(true, {});`);
  await sleep(520);
  const mWin = await mGame.evalIn(`(() => { const s = window.__patchworkCove.getState(); const card = document.querySelector('#ov-win .card').getBoundingClientRect(); const btn = document.getElementById('btn-replay').getBoundingClientRect(); return { status: s.status, score: s.score, winVisible: !document.getElementById('ov-win').hidden, title: document.querySelector('#ov-win h2').textContent, cardFits: card.left >= 0 && card.right <= innerWidth + 1 && card.top >= 0 && card.bottom <= innerHeight + 1, btn: { w: +btn.width.toFixed(1), h: +btn.height.toFixed(1) }, sw: document.documentElement.scrollWidth, vw: innerWidth }; })()`);
  check('article mobile390: immediate win screen fits iframe and replay target >=44/140', mWin.status === 'won' && mWin.score === 140 && mWin.winVisible && mWin.title === 'Victory!' && mWin.cardFits && mWin.btn.h >= 44 && mWin.btn.w >= 140 && mWin.sw <= mWin.vw + 1, mWin);
  await shot('article-mobile390-win');
  check('article mobile390: iframe has no console errors or external requests', mGame.ifErrors.length === 0 && external(mGame.ifReqs).length === 0, { errors: mGame.ifErrors, ext: external(mGame.ifReqs) });

  // ---- final hash checks ----
  results.hashesAfter = { originalEmbed: sha(origEmbed), originalPost: sha(origPost), bobEmbed: sha(newEmbed) };
  check('original live embed and original post still byte-for-byte unchanged after Hugo build', results.hashesAfter.originalEmbed === 'b58a8329102474430b7f172a1a477f634c22796a150534e996982130c96b36b1' && results.hashesAfter.originalPost === 'e13843de4c0f783eecc435807a77bd1cc54ebc716b1897cf5150481db150b41e', results.hashesAfter);

  results.consoleErrors = currentErrors;
  results.finishedAt = new Date().toISOString();
  writeFileSync(join(OUT, 'article-qa-results.json'), JSON.stringify(results, null, 2));
  console.log('ARTICLE QA', results.ok ? 'PASS' : 'FAIL', results.checks.filter((c) => c.ok).length + '/' + results.checks.length, 'checks');
  cleanup();
  process.exit(results.ok ? 0 : 1);
}
main().catch((e) => { console.error('POST_QA_FAIL', e); cleanup(); process.exit(1); });
