#!/usr/bin/env node
// Focused A/B screenshots + smoke checks for the Bob tugboat/Teddy art variant.
// Compares classic art (baseline embed) vs ?art=bob at the same seed/pose, desktop 1440x900
// and mobile 390x844, plus keyboard/touch smoke checks through the real entry point.
// Usage: node src/patchwork-cove/bob/ab-shot.mjs [--out <dir>] [--baseline <html>]

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '../../..');
const EMBED_FILE = join(REPO_ROOT, 'static/embeds/patchwork-cove.html');
const DEFAULT_OUT = join(REPO_ROOT, '.artifacts/ab');
const DEFAULT_BASELINE = join(REPO_ROOT, '.artifacts/baseline/patchwork-cove.baseline.html');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function arg(name, fallback) {
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
}
const OUT = resolve(arg('out', DEFAULT_OUT));
const BASELINE = resolve(arg('baseline', DEFAULT_BASELINE));
mkdirSync(OUT, { recursive: true });

let chrome = null, profile = null, ws = null, server = null;
function cleanup() {
  try { ws && ws.close(); } catch {}
  try { chrome && chrome.kill('SIGKILL'); } catch {}
  try { server && server.close(); } catch {}
  try { profile && rmSync(profile, { recursive: true, force: true }); } catch {}
}
process.on('exit', cleanup);

function startServer() {
  return new Promise((res, rej) => {
    const srv = createServer((req, r) => {
      try {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (u.pathname === '/classic.html') { const d = readFileSync(BASELINE); r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return r.end(d); }
        if (u.pathname === '/bob.html') { const d = readFileSync(EMBED_FILE); r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return r.end(d); }
        if (u.pathname.startsWith('/out/')) { const f = join(OUT, u.pathname.slice(5)); if (existsSync(f)) { const d = readFileSync(f); r.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html; charset=utf-8' : 'image/png' }); return r.end(d); } }
        if (u.pathname === '/compose') {
          const html = u.searchParams.get('html') || '';
          r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return r.end(html);
        }
        r.writeHead(404); r.end('not found');
      } catch (e) { r.writeHead(500); r.end(String(e)); }
    });
    srv.on('error', rej);
    srv.listen(0, '127.0.0.1', () => res(srv));
  });
}

function launchChrome() {
  return new Promise((res, rej) => {
    profile = mkdtempSync(join(tmpdir(), 'pc-ab-chrome-'));
    chrome = spawn(CHROME, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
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
      else if (m.method) { const l = this.handlers.get(m.method); if (l) for (const fn of l) fn(m.params || {}); }
    });
  }
  send(method, params = {}) { const id = this.nextId++; return new Promise((res, rej) => { this.pending.set(id, { resolve: res, reject: rej }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  close() { try { this.ws.close(); } catch {} }
}

async function main() {
  const results = { ok: true, startedAt: new Date().toISOString(), bundleBytes: { classic: readFileSync(BASELINE).length, bob: readFileSync(EMBED_FILE).length }, shots: [], checks: [], metrics: {}, consoleErrors: [] };
  const check = (name, cond, detail) => { results.checks.push({ name, ok: !!cond, detail }); if (!cond) results.ok = false; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' ' + JSON.stringify(detail) : '')); };
  server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const bws = await launchChrome();
  const host = /^ws:\/\/([^/]+)\//.exec(bws)[1];
  const list = await (await fetch(`http://${host}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  const cdp = new CDP(page.webSocketDebuggerUrl); ws = cdp; await cdp.ready;
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
  cdp.on('Runtime.exceptionThrown', (p) => results.consoleErrors.push(p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception?.description || '')));
  cdp.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') results.consoleErrors.push(p.args.map((a) => a.value || a.description || '').join(' ')); });
  const evaluate = async (expr) => { const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value; };
  const setViewport = async (w, h, mobile, dpr, touch) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile });
    await cdp.send('Emulation.setTouchEmulationEnabled', touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  };
  const open = async (url) => {
    await cdp.send('Page.navigate', { url });
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      if (await evaluate(`!!(window.__patchworkCove && document.documentElement.dataset.gameReady === '1')`).catch(() => false)) break;
      await sleep(50);
    }
    await sleep(200);
  };
  const shot = async (name) => {
    await sleep(120);
    const s = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const buf = Buffer.from(s.data, 'base64');
    writeFileSync(join(OUT, name + '.png'), buf);
    results.shots.push({ name, file: join(OUT, name + '.png'), bytes: buf.length });
    return buf;
  };
  const pose = `(() => { const g = window.__patchworkCove; g.start(20270101); g.setInput({x: 0.12, y: 0.85, boost: false}); g.step(150); const s = g.getState(); const p = g.probePixels(); return { art: s.art, tris: s.tris, time: s.time, score: s.score, boat: {x: +s.boat.x.toFixed(4), y: +s.boat.y.toFixed(4), z: +s.boat.z.toFixed(4), heading: +s.boat.heading.toFixed(4)}, px: p }; })()`;

  // Desktop 1440x900
  await setViewport(1440, 900, false, 1, false);
  await open(`${base}/classic.html`);
  results.metrics.desktopClassic = await evaluate(pose);
  await shot('desktop-classic');
  await open(`${base}/bob.html?art=bob`);
  results.metrics.desktopBob = await evaluate(pose);
  await shot('desktop-bob');

  // Desktop 2x captures for detail crops (same pose, DPR 2)
  await setViewport(1440, 900, false, 2, false);
  await open(`${base}/classic.html`);
  await evaluate(pose); await shot('desktop-classic-2x');
  await open(`${base}/bob.html?art=bob`);
  await evaluate(pose); await shot('desktop-bob-2x');

  // Mobile 390x844
  await setViewport(390, 844, true, 1, true);
  await open(`${base}/classic.html`);
  results.metrics.mobileClassic = await evaluate(pose);
  await shot('mobile390-classic');
  await open(`${base}/bob.html?art=bob`);
  results.metrics.mobileBob = await evaluate(pose);
  await shot('mobile390-bob');

  // Mobile 390x844 @2x captures for detail crops
  await setViewport(390, 844, true, 2, true);
  await open(`${base}/classic.html`);
  await evaluate(pose); await shot('mobile390-classic-2x');
  await open(`${base}/bob.html?art=bob`);
  await evaluate(pose); await shot('mobile390-bob-2x');

  // Same seed/state checks
  const dc = results.metrics.desktopClassic, db = results.metrics.desktopBob;
  check('desktop classic baseline has no bob art flag', dc.art === undefined || dc.art === 'classic', dc.art);
  check('desktop bob art is bob', db.art === 'bob', db.art);
  check('desktop same deterministic pose/score/time across A/B', JSON.stringify(dc.boat) === JSON.stringify(db.boat) && dc.time === db.time && dc.score === db.score, { classic: dc.boat, bob: db.boat });
  check('desktop bob triangle count <= +10% vs classic', db.tris <= Math.ceil(dc.tris * 1.10), { classic: dc.tris, bob: db.tris, pct: +((db.tris / dc.tris - 1) * 100).toFixed(2) });
  const mc = results.metrics.mobileClassic, mb = results.metrics.mobileBob;
  check('mobile same deterministic pose/score/time across A/B', JSON.stringify(mc.boat) === JSON.stringify(mb.boat) && mc.time === mb.time && mc.score === mb.score, { classic: mc.boat, bob: mb.boat });
  check('pixels non-blank classic/bob', dc.px.ok && db.px.ok && dc.px.nonBlank > 0.5 && db.px.nonBlank > 0.5, { classic: dc.px, bob: db.px });

  // Keyboard smoke through real entry point (desktop, bob art)
  await setViewport(1440, 900, false, 1, false);
  await open(`${base}/bob.html?art=bob`);
  const click = async (sel) => { const p = await evaluate(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return {x: b.left + b.width/2, y: b.top + b.height/2}; })()`); for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 }); await sleep(120); };
  const key = async (type, code, k, vk) => cdp.send('Input.dispatchKeyEvent', { type, code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await click('#btn-start');
  await sleep(300);
  const k0 = await evaluate(`window.__patchworkCove.getState()`);
  await key('keyDown', 'KeyW', 'w', 87);
  await sleep(700);
  const k1 = await evaluate(`window.__patchworkCove.getState()`);
  await key('keyUp', 'KeyW', 'w', 87);
  await key('keyDown', 'KeyD', 'd', 68);
  await sleep(450);
  const k2 = await evaluate(`window.__patchworkCove.getState()`);
  await key('keyUp', 'KeyD', 'd', 68);
  await key('keyDown', 'Escape', 'Escape', 27);
  await key('keyUp', 'Escape', 'Escape', 27);
  await sleep(150);
  const k3 = await evaluate(`window.__patchworkCove.getState()`);
  check('keyboard: Start button starts run with bob art', k0.status === 'running' && k0.art === 'bob', { status: k0.status, art: k0.art });
  check('keyboard: W drives forward', k1.input.y > 0.5 && k1.boat.speed > 1.0 && Math.hypot(k1.boat.x - k0.boat.x, k1.boat.z - k0.boat.z) > 0.5, { input: k1.input, speed: +k1.boat.speed.toFixed(2) });
  check('keyboard: D steers (heading changes)', k2.input.x > 0.5 && Math.abs(k2.boat.heading - k1.boat.heading) > 0.15, { input: k2.input, heading: [+k1.boat.heading.toFixed(3), +k2.boat.heading.toFixed(3)] });
  check('keyboard: Escape pauses', k3.status === 'paused', k3.status);

  // Touch smoke through real entry point (mobile 390x844, bob art)
  await setViewport(390, 844, true, 1, true);
  await open(`${base}/bob.html?art=bob`);
  const centerOf = async (sel) => evaluate(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return {x: b.left + b.width/2, y: b.top + b.height/2, w: b.width, h: b.height}; })()`);
  const tap = async (x, y) => { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] }); await sleep(60); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(120); };
  const startC = await centerOf('#btn-start');
  await tap(startC.x, startC.y);
  await sleep(350);
  const t0 = await evaluate(`window.__patchworkCove.getState()`);
  const joyC = await centerOf('#joystick'), boostC = await centerOf('#btn-boost');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: joyC.x, y: joyC.y, id: 1 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: joyC.x + 4, y: joyC.y - 30, id: 1 }] });
  await sleep(700);
  const t1 = await evaluate(`window.__patchworkCove.getState()`);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: joyC.x + 4, y: joyC.y - 30, id: 1 }, { x: boostC.x, y: boostC.y, id: 2 }] });
  await sleep(450);
  const t2 = await evaluate(`window.__patchworkCove.getState()`);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(200);
  const t3 = await evaluate(`window.__patchworkCove.getState()`);
  check('touch: Start button starts run with bob art', t0.status === 'running' && t0.art === 'bob', { status: t0.status, art: t0.art });
  check('touch: joystick drives forward', t1.input.y > 0.5 && t1.boat.speed > 1.0, { input: t1.input, speed: +t1.boat.speed.toFixed(2) });
  check('touch: BOOST button boosts while held', t2.input.boost === true && t2.boost.active === true, { input: t2.input, active: t2.boost.active });
  check('touch: release clears input', t3.input.x === 0 && t3.input.y === 0 && t3.input.boost === false, t3.input);

  check('no console errors', results.consoleErrors.length === 0, results.consoleErrors);
  // Compose side-by-side contact sheets using the same Chrome (no image libs needed).
  await setViewport(1480, 560, false, 1, false);
  const compose = async (name, leftFile, rightFile, w, h, labelL, labelR, scale) => {
    const html = `<!doctype html><html><body style="margin:0;background:#101820;font:600 18px system-ui;color:#fff"><div style="display:flex;gap:12px;padding:14px"><figure style="margin:0"><img src="/out/${leftFile}.png" style="width:${w * scale}px;height:${h * scale}px;display:block;border-radius:8px"><figcaption style="padding:8px 4px">${labelL}</figcaption></figure><figure style="margin:0"><img src="/out/${rightFile}.png" style="width:${w * scale}px;height:${h * scale}px;display:block;border-radius:8px"><figcaption style="padding:8px 4px">${labelR}</figcaption></figure></div></body></html>`;
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: Math.round(2 * w * scale + 44), height: Math.round(h * scale + 76), deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: `${base}/compose?html=${encodeURIComponent(html)}` });
    await sleep(500);
    const s = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const buf = Buffer.from(s.data, 'base64'); writeFileSync(join(OUT, name + '.png'), buf);
    results.shots.push({ name, file: join(OUT, name + '.png'), bytes: buf.length });
  };
  await compose('desktop-side-by-side', 'desktop-classic', 'desktop-bob', 1440, 900, 'Classic (baseline) · seed 20270101', 'Bob tugboat + Teddy captain (?art=bob)', 0.5);
  await compose('mobile390-side-by-side', 'mobile390-classic', 'mobile390-bob', 390, 844, 'Classic · 390px', 'Bob art · 390px', 1);

  const composeCrop = async (name, leftFile, rightFile, iw, ih, cx, cy, cw, ch, scale, labelL, labelR) => {
    const bg = (f) => `width:${cw * scale}px;height:${ch * scale}px;background:url('/out/${f}.png') -${cx * scale}px -${cy * scale}px / ${iw * scale}px ${ih * scale}px no-repeat;border-radius:8px`;
    const html = `<!doctype html><html><body style="margin:0;background:#101820;font:600 16px system-ui;color:#fff"><div style="display:flex;gap:12px;padding:14px"><figure style="margin:0"><div style="${bg(leftFile)}"></div><figcaption style="padding:8px 4px">${labelL}</figcaption></figure><figure style="margin:0"><div style="${bg(rightFile)}"></div><figcaption style="padding:8px 4px">${labelR}</figcaption></figure></div></body></html>`;
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: Math.round(2 * cw * scale + 44), height: Math.round(ch * scale + 74), deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: `${base}/compose?html=${encodeURIComponent(html)}` });
    await sleep(500);
    const s = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const buf = Buffer.from(s.data, 'base64'); writeFileSync(join(OUT, name + '.png'), buf);
    results.shots.push({ name, file: join(OUT, name + '.png'), bytes: buf.length });
  };
  await composeCrop('desktop-detail-side-by-side', 'desktop-classic-2x', 'desktop-bob-2x', 2880, 1800, 1520, 480, 380, 380, 1.2, 'Classic detail', 'Bob tugboat + Teddy detail');
  await composeCrop('mobile390-detail-side-by-side', 'mobile390-classic-2x', 'mobile390-bob-2x', 780, 1688, 410, 540, 330, 330, 1.5, 'Classic detail · 390px', 'Bob tugboat + Teddy detail · 390px');

  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  console.log('Wrote', join(OUT, 'results.json'), 'ok=', results.ok);
  cleanup();
  process.exit(results.ok ? 0 : 1);
}
main().catch((e) => { console.error('AB_FAIL', e); cleanup(); process.exit(1); });
