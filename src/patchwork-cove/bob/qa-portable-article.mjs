#!/usr/bin/env node
// Offline QA for the single-file portable rendered Hugo article (file://).
// Desktop 1440x900 + mobile 390x844 touch: prose/layout/images/cover meta/tables/code render,
// no overflow, zero external requests/console errors, embedded Bob iframe boots Bob art after Start,
// keyboard + touch, immediate win (with orca/ramp/bank), replay, partial timeout loss.
// Usage: node src/patchwork-cove/bob/qa-portable-article.mjs [--article <html>] [--out .artifacts/bob-edition]

import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(DIR, '../../..');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function arg(name, fallback) { const eq = process.argv.find((a) => a.startsWith(`--${name}=`)); if (eq) return eq.slice(name.length + 3); const i = process.argv.indexOf(`--${name}`); return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback; }
const OUT = resolve(ROOT, arg('out', '.artifacts/bob-edition'));
const SHOTS = join(OUT, 'screenshots');
const ARTICLE = resolve(ROOT, arg('article', '.artifacts/bob-edition/patchwork-cove-bob-edition-article.html'));
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');

let chrome = null, profile = null, ws = null;
function cleanup() { try { ws && ws.close(); } catch {} try { chrome && chrome.kill('SIGKILL'); } catch {} try { profile && rmSync(profile, { recursive: true, force: true }); } catch {} }
process.on('exit', cleanup);
function launchChrome() {
  return new Promise((res, rej) => {
    profile = mkdtempSync(join(tmpdir(), 'pc-portableqa-chrome-'));
    chrome = spawn(CHROME, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--disable-extensions', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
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
  const results = { ok: true, startedAt: new Date().toISOString(), article: ARTICLE, checks: [], shots: [], consoleErrors: [], iframeErrors: [], requests: [], iframeRequests: [], hashes: {} };
  const check = (name, cond, detail) => { results.checks.push({ name, ok: !!cond, detail }); if (!cond) results.ok = false; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' ' + JSON.stringify(detail) : '')); };
  results.hashes = {
    article: sha(ARTICLE), articleBytes: readFileSync(ARTICLE).length,
    liveEmbed: sha(join(ROOT, 'static/embeds/patchwork-cove.html')),
    livePost: sha(join(ROOT, 'content/blogs/patchwork-cove-teddys-tide-run/index.md')),
    bobRoute: sha(join(ROOT, 'static/embeds/patchwork-cove-bob.html')),
    finalManifest: sha(join(ROOT, '.artifacts/final/manifest.json')),
  };
  check('original live embed/post and .artifacts/final manifest still byte-for-byte unchanged', results.hashes.liveEmbed === 'b58a8329102474430b7f172a1a477f634c22796a150534e996982130c96b36b1' && results.hashes.livePost === 'e13843de4c0f783eecc435807a77bd1cc54ebc716b1897cf5150481db150b41e' && results.hashes.finalManifest === '685c4f17f19ec5c3f1b40a0de785c463285b09554513e4819265b55ed4d95260', results.hashes);

  const bws = await launchChrome();
  const host = /^ws:\/\/([^/]+)\//.exec(bws)[1];
  const list = await (await fetch(`http://${host}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  const cdp = new CDP(page.webSocketDebuggerUrl); ws = cdp; await cdp.ready;
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable');
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  let pageErrors = [], pageReqs = [];
  cdp.on('Runtime.exceptionThrown', (p, sid) => { if (!sid) pageErrors.push(p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception?.description || '')); });
  cdp.on('Runtime.consoleAPICalled', (p, sid) => { if (!sid && p.type === 'error') pageErrors.push(p.args.map((a) => a.value || a.description || '').join(' ')); });
  cdp.on('Network.requestWillBeSent', (p, sid) => { if (!sid) pageReqs.push(p.request.url); });
  const evaluate = async (expr, sid, ctx) => { const params = { expression: expr, returnByValue: true, awaitPromise: true }; if (ctx) params.contextId = ctx; const r = await cdp.send('Runtime.evaluate', params, sid); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value; };
  const setViewport = async (w, h, mobile, dpr, touch) => { await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile }); await cdp.send('Emulation.setTouchEmulationEnabled', touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false }); };
  const shot = async (name) => { await sleep(180); const s = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true }); const buf = Buffer.from(s.data, 'base64'); writeFileSync(join(SHOTS, name + '.png'), buf); results.shots.push({ name, bytes: buf.length }); };
  const external = (reqs) => reqs.filter((u) => !u.startsWith('file:') && !u.startsWith('data:') && !u.startsWith('about:') && !u.startsWith('blob:'));
  const mouseClick = async (x, y) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await sleep(120); };
  const key = async (type, code, k, vk) => cdp.send('Input.dispatchKeyEvent', { type, code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });

  const openArticle = async () => {
    pageErrors = []; pageReqs = [];
    await cdp.send('Page.navigate', { url: pathToFileURL(ARTICLE).href });
    await cdp.send('Page.bringToFront').catch(() => {});
    await sleep(700);
    // Scroll through the full article so lazy images/iframe load, then wait for decode.
    await evaluate(`(async () => { document.documentElement.style.scrollBehavior = 'auto'; const max = document.documentElement.scrollHeight; for (let y = 0; y <= max; y += 500) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 70)); } window.scrollTo(0, 0); await Promise.all(Array.from(document.images).map((i) => i.complete ? null : new Promise((r) => { i.onload = r; i.onerror = r; setTimeout(r, 2500); }))); })()`);
    await sleep(300);
  };
  const dismissConsent = async (touch) => {
    const p = await evaluate(`(() => { const b = document.querySelector('[data-consent-reject]'); if (!b) return null; const layer = document.querySelector('[data-consent-layer]'); if (layer && layer.hidden) return null; const r = b.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return null; return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!p) return false;
    if (touch) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y, id: 1 }] });
      await sleep(70);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await mouseClick(p.x, p.y);
    }
    await sleep(200);
    return true;
  };
  const attachGame = async () => {
    let tgt = null;
    for (let i = 0; i < 80 && !tgt; i++) {
      const { targetInfos } = await cdp.send('Target.getTargets');
      tgt = targetInfos.find((t) => t.type === 'iframe' && (t.url === 'about:srcdoc' || t.url.startsWith('about:')));
      if (!tgt) await sleep(150);
    }
    if (!tgt) return null;
    const att = await cdp.send('Target.attachToTarget', { targetId: tgt.targetId, flatten: true });
    const sid = att.sessionId;
    const ctxs = [], errs = [], reqs = [];
    cdp.on('Runtime.executionContextCreated', (p, s) => { if (s === sid) ctxs.push(p.context); });
    cdp.on('Runtime.exceptionThrown', (p, s) => { if (s === sid) errs.push(p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception?.description || '')); });
    cdp.on('Runtime.consoleAPICalled', (p, s) => { if (s === sid && p.type === 'error') errs.push(p.args.map((a) => a.value || a.description || '').join(' ')); });
    cdp.on('Network.requestWillBeSent', (p, s) => { if (s === sid) reqs.push(p.request.url); });
    await cdp.send('Runtime.enable', {}, sid); await cdp.send('Network.enable', {}, sid);
    await sleep(500);
    const ctx = ctxs.find((c) => c.auxData && c.auxData.isDefault) || ctxs[0];
    const evalIn = (expr) => evaluate(expr, sid, ctx ? ctx.id : undefined);
    let ready = false;
    for (let i = 0; i < 80; i++) { ready = await evalIn(`!!(window.__patchworkCove && document.documentElement.dataset.gameReady === '1')`).catch(() => false); if (ready) break; await sleep(150); }
    return { tgt, sid, ctx, evalIn, errs, reqs, ready };
  };
  const iframeRect = () => evaluate(`(() => { const f = document.querySelector('.d7-embed-figure iframe'); f.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = f.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height, srcdocLen: f.getAttribute('srcdoc') ? f.getAttribute('srcdoc').length : 0, src: f.getAttribute('src'), sandbox: f.getAttribute('sandbox') }; })()`);

  // =====================================================================
  // 1. DESKTOP 1440x900
  // =====================================================================
  await setViewport(1440, 900, false, 1, false);
  await openArticle();
  const consentDesktop = await dismissConsent(false);
  const pageInfo = await evaluate(`(() => { const de = document.documentElement; const body = document.querySelector('.article-body'); const imgs = Array.from(document.images).map((i) => ({ src: (i.getAttribute('src') || '').slice(0, 24), complete: i.complete, w: i.naturalWidth, h: i.naturalHeight })); const coverMeta = document.querySelector('meta[property="og:image"]')?.getAttribute('content') || ''; const tables = Array.from(document.querySelectorAll('.article-body .d7-dt')).map((t) => ({ sw: t.scrollWidth, cw: t.clientWidth })); const code = Array.from(document.querySelectorAll('.article-body pre')).map((p) => ({ sw: p.scrollWidth, cw: p.clientWidth, ox: getComputedStyle(p).overflowX })); const fig = document.querySelector('.d7-embed-figure iframe'); const r = fig ? fig.getBoundingClientRect() : null; return { title: document.title, h1: document.querySelector('.article-title')?.textContent, paras: body ? body.querySelectorAll('p').length : 0, h2: body ? body.querySelectorAll('h2').length : 0, tables: tables.length, tablesOk: tables.every((t) => t.sw <= t.cw + 1), code: code.length, codeOk: code.every((p) => p.sw <= p.cw + 1 || p.ox === 'auto' || p.ox === 'scroll'), imgs, imgsOk: imgs.length >= 8 && imgs.every((i) => i.complete && i.w > 0 && i.h > 0), avatarOk: imgs.some((i) => i.w === 256 && i.complete), coverData: coverMeta.startsWith('data:image/jpeg;base64,'), coverLen: coverMeta.length, cssInline: document.querySelectorAll('style').length >= 1, externalStyles: Array.from(document.querySelectorAll('link[rel~="stylesheet"]')).length, footer: /CC-BY-ND-NC 4\.0/.test(document.querySelector('.site-footer')?.textContent || '') && /Powered by/.test(document.querySelector('.site-footer')?.textContent || ''), sw: de.scrollWidth, vw: innerWidth, iframe: fig ? { hasSrc: !!fig.getAttribute('src'), srcdocLen: fig.getAttribute('srcdoc')?.length || 0, sandbox: fig.getAttribute('sandbox'), title: fig.getAttribute('title'), w: +r.width.toFixed(1), h: +r.height.toFixed(1), left: +r.left.toFixed(1) } : null, prose: /Immediate victory and progress feedback/.test(body?.textContent || '') && /Winning clearly, and losing honestly/.test(body?.textContent || '') }; })()`);
  check('portable desktop: actual Hugo post title/prose/D7 layout renders', pageInfo.title.includes('I Tried Bob on My AI-Built 3D Browser Game') && pageInfo.h1 === 'I Tried Bob on My AI-Built 3D Browser Game' && pageInfo.paras >= 12 && pageInfo.h2 >= 4 && pageInfo.prose && pageInfo.footer, { title: pageInfo.title, paras: pageInfo.paras, h2: pageInfo.h2, footer: pageInfo.footer });
  check('portable desktop: all 8 images inlined/loaded (avatar + article stills), cover meta inlined', pageInfo.imgsOk && pageInfo.avatarOk && pageInfo.coverData && pageInfo.imgs.every((i) => i.src.startsWith('data:image/')), { imgs: pageInfo.imgs, coverLen: pageInfo.coverLen });
  check('portable desktop: 3 D7 tables + fenced code block render without internal overflow', pageInfo.tables >= 3 && pageInfo.tablesOk && pageInfo.code >= 1 && pageInfo.codeOk, { tables: pageInfo.tables, code: pageInfo.code });
  check('portable desktop: no horizontal overflow, CSS inlined (no external stylesheet)', pageInfo.sw <= pageInfo.vw + 1 && pageInfo.cssInline && pageInfo.externalStyles === 0, { sw: pageInfo.sw, vw: pageInfo.vw, cssInline: pageInfo.cssInline, externalStyles: pageInfo.externalStyles });
  check('portable desktop: sandboxed game iframe has inline srcdoc (no src), 620px tall', pageInfo.iframe && pageInfo.iframe.hasSrc === false && pageInfo.iframe.srcdocLen > 150000 && pageInfo.iframe.sandbox === 'allow-scripts' && /playable 3D harbour game/.test(pageInfo.iframe.title || '') && Math.abs(pageInfo.iframe.h - 620) <= 1, pageInfo.iframe);
  check('portable desktop: zero external requests and zero console errors on load', external(pageReqs).length === 0 && pageErrors.length === 0, { ext: external(pageReqs), errors: pageErrors });
  await shot('portable-article-desktop');

  const game = await attachGame();
  check('portable desktop: embedded game iframe target boots from srcdoc offline', !!game && game.ready, game ? { url: game.tgt.url } : 'missing');
  const gInit = await game.evalIn(`(() => { const s = window.__patchworkCove.getState(); const p = window.__patchworkCove.probePixels(); return { status: s.status, art: s.art, tris: s.tris, gl: s.gl, px: p, hint: document.getElementById('hud-hint').textContent, hasWin: !!document.getElementById('ov-win') }; })()`);
  check('portable desktop: game iframe boots Bob art mode before Start (not Classic fallback)', gInit.status === 'ready' && gInit.art === 'bob' && gInit.tris === 13404 && gInit.gl && gInit.hasWin && /Banked 0\/11/.test(gInit.hint) && gInit.px.ok && gInit.px.nonBlank > 0.5, { status: gInit.status, art: gInit.art, tris: gInit.tris, px: gInit.px });
  const rect = await iframeRect();
  await sleep(200);
  const startLocal = await game.evalIn(`(() => { const r = document.getElementById('btn-start').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await mouseClick(rect.left + startLocal.x, rect.top + startLocal.y);
  await sleep(350);
  const started = await game.evalIn(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, art: s.art, tris: s.tris, loop: s.loop }; })()`);
  check('portable desktop: real click Start inside iframe runs Bob edition (art still bob)', started.status === 'running' && started.art === 'bob' && started.tris === 13404 && started.loop === true, started);
  const kb0 = await game.evalIn(`window.__patchworkCove.getState()`);
  await game.evalIn(`document.getElementById('game').focus()`);
  await key('keyDown', 'KeyW', 'w', 87); await sleep(800);
  const kbMid = await game.evalIn(`window.__patchworkCove.getState()`);
  await key('keyUp', 'KeyW', 'w', 87);
  const kb1 = await game.evalIn(`window.__patchworkCove.getState()`);
  check('portable desktop: keyboard W drives the boat inside the embedded game', Math.hypot(kb1.boat.x - kb0.boat.x, kb1.boat.z - kb0.boat.z) > 0.4 && kb1.art === 'bob', { moved: +Math.hypot(kb1.boat.x - kb0.boat.x, kb1.boat.z - kb0.boat.z).toFixed(2), input: kbMid.input, speed: +kbMid.boat.speed.toFixed(2) });
  await game.evalIn(`window.__patchworkCove.restart(20270101); ${AUTOPILOT_JS}; window.__winSummary = (drive(true, {}), window.__patchworkCove.getSummary());`);
  await sleep(520);
  const win = await game.evalIn(`(() => { const s = window.__patchworkCove.getState(); const sum = window.__winSummary; return { status: s.status, art: s.art, score: s.score, remaining: s.remaining, finishCount: s.finishCount, summary: sum, winVisible: !document.getElementById('ov-win').hidden, endVisible: !document.getElementById('ov-end').hidden, title: document.querySelector('#ov-win h2').textContent, scoreText: document.getElementById('win-score').textContent, timeText: document.getElementById('win-time').textContent, cratesText: document.getElementById('win-crates').textContent, px: window.__patchworkCove.probePixels() }; })()`);
  check('portable desktop: immediate win inside embedded game (140, Victory, orca/ramp/bank interactions)', win.status === 'won' && win.art === 'bob' && win.score === 140 && win.summary.bankedCrates === 11 && win.summary.rampJumps >= 1 && win.summary.orcaSurfaced >= 1 && win.summary.bankCount >= 1 && win.winVisible && !win.endVisible && win.title === 'Victory!' && win.scoreText === '140' && win.cratesText === '11 / 11' && /^\d+:\d\d$/.test(win.timeText) && win.finishCount === 1 && win.px.ok && win.px.nonBlank > 0.5, win);
  await shot('portable-article-desktop-win');
  // Replay button resets inside iframe.
  const replayLocal = await game.evalIn(`(() => { const r = document.getElementById('btn-replay').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await mouseClick(rect.left + replayLocal.x, rect.top + replayLocal.y);
  await sleep(200);
  const replay = await game.evalIn(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, score: s.score, bankedCrates: s.bankedCrates, finishCount: s.finishCount, winOverlay: !document.getElementById('ov-win').hidden, art: s.art }; })()`);
  check('portable desktop: replay button restarts a fresh Bob run and clears victory', replay.status === 'running' && replay.score === 0 && replay.bankedCrates === 0 && replay.finishCount === 0 && replay.winOverlay === false && replay.art === 'bob', replay);
  // Partial 115 timeout loss.
  await game.evalIn(`window.__patchworkCove.restart(20270101); ${AUTOPILOT_JS}; drive(false, { bankAt: 3 });`);
  const loss = await game.evalIn(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, score: s.score, winVisible: !document.getElementById('ov-win').hidden, endVisible: !document.getElementById('ov-end').hidden, endTitle: document.querySelector('#ov-end h2').textContent }; })()`);
  check('portable desktop: partial 115 run times out to loss inside embedded game', loss.status === 'ended' && loss.score === 115 && loss.endVisible && !loss.winVisible && loss.endTitle === "Time's up!", loss);
  check('portable desktop: iframe has zero console errors and zero external requests', game.errs.length === 0 && external(game.reqs).length === 0, { errors: game.errs, ext: external(game.reqs) });
  results.iframeRequests = game.reqs;

  // =====================================================================
  // 2. MOBILE 390x844 TOUCH
  // =====================================================================
  await setViewport(390, 844, true, 1, true);
  await openArticle();
  const consentMobile = await dismissConsent(true);
  const mPage = await evaluate(`(() => { const de = document.documentElement; const imgs = Array.from(document.images).map((i) => ({ complete: i.complete, w: i.naturalWidth, h: i.naturalHeight })); const tables = Array.from(document.querySelectorAll('.article-body .d7-dt')).map((t) => ({ sw: t.scrollWidth, cw: t.clientWidth })); const f = document.querySelector('.d7-embed-figure iframe'); const r = f.getBoundingClientRect(); return { sw: de.scrollWidth, vw: innerWidth, imgsOk: imgs.length >= 8 && imgs.every((i) => i.complete && i.w > 0), tablesOk: tables.length >= 3 && tables.every((t) => t.sw <= t.cw + 1), fig: { left: +r.left.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }, code: document.querySelectorAll('.code-block').length, title: document.querySelector('.article-title')?.textContent }; })()`);
  check('portable 390px: no horizontal overflow, images/tables/code/embed fit', mPage.sw <= mPage.vw + 1 && mPage.imgsOk && mPage.tablesOk && mPage.fig.left >= 0 && mPage.fig.left + mPage.fig.w <= mPage.vw + 1 && Math.abs(mPage.fig.h - 620) <= 1 && mPage.code >= 1, mPage);
  check('portable 390px: zero external requests and zero console errors on load', external(pageReqs).length === 0 && pageErrors.length === 0, { ext: external(pageReqs), errors: pageErrors });
  await shot('portable-article-mobile390');
  const mGame = await attachGame();
  check('portable 390px: embedded game iframe target boots', !!mGame && mGame.ready, mGame ? { url: mGame.tgt.url } : 'missing');
  const mInit = await mGame.evalIn(`(() => { const s = window.__patchworkCove.getState(); const de = document.documentElement; return { art: s.art, tris: s.tris, status: s.status, touch: document.getElementById('game').classList.contains('touch'), sw: de.scrollWidth, vw: innerWidth, hint: document.getElementById('hud-hint').textContent }; })()`);
  check('portable 390px: iframe boots Bob art touch layout with progress HUD', mInit.art === 'bob' && mInit.tris === 13404 && mInit.touch && mInit.sw <= mInit.vw + 1 && /Banked 0\/11/.test(mInit.hint), mInit);
  const mRect = await iframeRect();
  await sleep(200);
  const mStart = await mGame.evalIn(`(() => { const r = document.getElementById('btn-start').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, t: r.top, w: r.width, h: r.height }; })()`);
  const tx = mRect.left + mStart.x, ty = mRect.top + mStart.y;
  const hitDebug = await evaluate(`(() => { const el = document.elementFromPoint(${tx}, ${ty}); const f = document.querySelector('.d7-embed-figure iframe'); return { parentHit: el ? el.tagName : null, rect: { l: ${mRect.left}, t: ${mRect.top}, w: ${mRect.width}, h: ${mRect.height} }, scrollY: window.scrollY, iframeScroll: f ? f.getBoundingClientRect().top : null }; })()`);
  const innerHit = await mGame.evalIn(`(() => { const el = document.elementFromPoint(${mStart.x}, ${mStart.y}); return { id: el ? el.id : null, tag: el ? el.tagName : null, inner: { w: innerWidth, h: innerHeight }, scrollY: window.scrollY }; })()`);
  results.tapDebug = { mRect, mStart, tx, ty, hitDebug, innerHit };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tx, y: ty, id: 1 }] });
  await sleep(70);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(300);
  const mStarted = await mGame.evalIn(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, art: s.art, loop: s.loop, touch: document.getElementById('game').classList.contains('touch') }; })()`);
  check('portable 390px: tapping Start inside iframe runs Bob touch mode', mStarted.status === 'running' && mStarted.art === 'bob' && mStarted.loop === true && mStarted.touch, { mStarted, tapDebug: results.tapDebug });
  await mGame.evalIn(`window.__patchworkCove.restart(20270101); ${AUTOPILOT_JS}; drive(true, {});`);
  await sleep(520);
  const mWin = await mGame.evalIn(`(() => { const s = window.__patchworkCove.getState(); const card = document.querySelector('#ov-win .card').getBoundingClientRect(); const btn = document.getElementById('btn-replay').getBoundingClientRect(); return { status: s.status, art: s.art, score: s.score, winVisible: !document.getElementById('ov-win').hidden, title: document.querySelector('#ov-win h2').textContent, cardFits: card.left >= 0 && card.right <= innerWidth + 1 && card.top >= 0 && card.bottom <= innerHeight + 1, btn: { w: +btn.width.toFixed(1), h: +btn.height.toFixed(1) }, sw: document.documentElement.scrollWidth, vw: innerWidth }; })()`);
  check('portable 390px: immediate win screen fits iframe, replay target >=44/140', mWin.status === 'won' && mWin.art === 'bob' && mWin.score === 140 && mWin.winVisible && mWin.title === 'Victory!' && mWin.cardFits && mWin.btn.h >= 44 && mWin.btn.w >= 140 && mWin.sw <= mWin.vw + 1, mWin);
  await shot('portable-article-mobile390-win');
  await mGame.evalIn(`window.__patchworkCove.restart(20270101); ${AUTOPILOT_JS}; drive(false, { bankAt: 3 });`);
  const mLoss = await mGame.evalIn(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, score: s.score, winVisible: !document.getElementById('ov-win').hidden, endVisible: !document.getElementById('ov-end').hidden, endTitle: document.querySelector('#ov-end h2').textContent }; })()`);
  check('portable 390px: partial 115 timeout loss inside iframe', mLoss.status === 'ended' && mLoss.score === 115 && mLoss.endVisible && !mLoss.winVisible && mLoss.endTitle === "Time's up!", mLoss);
  check('portable 390px: iframe has zero console errors and zero external requests', mGame.errs.length === 0 && external(mGame.reqs).length === 0, { errors: mGame.errs, ext: external(mGame.reqs) });

  results.pageRequests = pageReqs;
  results.consoleErrors = pageErrors;
  results.finishedAt = new Date().toISOString();
  writeFileSync(join(OUT, 'portable-article-qa-results.json'), JSON.stringify(results, null, 2));
  console.log('PORTABLE ARTICLE QA', results.ok ? 'PASS' : 'FAIL', results.checks.filter((c) => c.ok).length + '/' + results.checks.length, 'checks');
  cleanup();
  process.exit(results.ok ? 0 : 1);
}
main().catch((e) => { console.error('PORTABLE_QA_FAIL', e); cleanup(); process.exit(1); });
