#!/usr/bin/env node
// Focused final verification (no full-site QA sweep):
//  A. file:// standalone classic + bob files: boot, art, tris, keyboard/touch smoke, no network/external requests.
//  B. file:// self-contained A/B preview: Classic/Bob switch swaps the iframe game, no network requests.
//  C. Targeted Hugo 0.156.0 article-embed check: built post renders the default classic embed inside its iframe.
// Usage: node src/patchwork-cove/bob/final-verify.mjs [--out <json>]

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, statSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(DIR, '../../..');
const FINAL = join(ROOT, '.artifacts/final');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function arg(name, fallback) { const eq = process.argv.find((a) => a.startsWith(`--${name}=`)); if (eq) return eq.slice(name.length + 3); const i = process.argv.indexOf(`--${name}`); return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback; }
const OUT = resolve(arg('out', join(FINAL, 'verify-results.json')));

let chrome = null, profile = null, ws = null, server = null, siteTmp = null;
function cleanup() {
  try { ws && ws.close(); } catch {}
  try { chrome && chrome.kill('SIGKILL'); } catch {}
  try { server && server.close(); } catch {}
  try { profile && rmSync(profile, { recursive: true, force: true }); } catch {}
  try { siteTmp && rmSync(siteTmp, { recursive: true, force: true }); } catch {}
}
process.on('exit', cleanup);

function findHugo() {
  const cands = ['/private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/hugo156/expanded/Payload/hugo', '/private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/hugo-0.156.0/expanded/Payload/hugo', 'hugo'];
  for (const c of cands) { try { const r = spawnSync(c, ['version'], { encoding: 'utf8' }); if (r.status === 0 && (r.stdout || '').includes('v0.156.0')) return c; } catch {} }
  throw new Error('Hugo 0.156.0 not found');
}

function launchChrome() {
  return new Promise((res, rej) => {
    profile = mkdtempSync(join(tmpdir(), 'pc-verify-chrome-'));
    chrome = spawn(CHROME, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => rej(new Error('Chrome start timeout: ' + err.slice(0, 400))), 25000);
    chrome.stderr.on('data', (c) => { err += c; const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(err); if (m) { clearTimeout(timer); res(m[1]); } });
    chrome.on('exit', (c) => { clearTimeout(timer); rej(new Error('Chrome exited ' + c)); });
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
  send(method, params = {}, sessionId) { const id = this.nextId++; return new Promise((res, rej) => { this.pending.set(id, { resolve: res, reject: rej }); const msg = { id, method, params }; if (sessionId) msg.sessionId = sessionId; this.ws.send(JSON.stringify(msg)); }); }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  close() { try { this.ws.close(); } catch {} }
}
function startSiteServer(root) {
  const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.xml': 'application/xml' };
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

async function main() {
  const results = { ok: true, startedAt: new Date().toISOString(), checks: [], consoleErrors: [], requests: [] };
  const check = (name, cond, detail) => { results.checks.push({ name, ok: !!cond, detail }); if (!cond) results.ok = false; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' ' + JSON.stringify(detail) : '')); };
  const ov = JSON.parse(readFileSync(join(FINAL, 'overlap.json'), 'utf8'));
  check('overlap: 11-slot full-motion audit zero intersecting triangles/vertices', ov.zeroOverlapFullMotion === true && ov.slots === 11 && ov.perSlot.length === 11 && ov.perSlot.every((s) => s.intersectingTriangles === 0 && s.verticesInside === 0), { posesTested: ov.posesTested, worst: ov.worstSlot });
  check('overlap: cargo seating unchanged', Math.abs(ov.cargoSeating.crateSinkIntoDeckM - 0.0766) < 0.001 && Math.abs(ov.cargoSeating.sternOverhangM - 0.0306) < 0.001, ov.cargoSeating);
  const embedBytes = statSync(join(ROOT, 'static/embeds/patchwork-cove.html')).size;
  check('budget: built embed <= 120 KiB (122,880 B)', embedBytes <= 122880, { embedBytes });
  const bws = await launchChrome();
  const host = /^ws:\/\/([^/]+)\//.exec(bws)[1];
  const list = await (await fetch(`http://${host}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  const cdp = new CDP(page.webSocketDebuggerUrl); ws = cdp; await cdp.ready;
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { window.__dc = 0; window.__bu = 0; const P = WebGL2RenderingContext.prototype; const da = P.drawArrays, de = P.drawElements, bs = P.bufferSubData; P.drawArrays = function () { window.__dc++; return da.apply(this, arguments); }; P.drawElements = function () { window.__dc++; return de.apply(this, arguments); }; P.bufferSubData = function () { window.__bu++; return bs.apply(this, arguments); }; })();` });
  let currentErrors = [], currentReqs = [];
  cdp.on('Runtime.exceptionThrown', (p, sid) => { if (!sid) currentErrors.push(p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception?.description || '')); });
  cdp.on('Runtime.consoleAPICalled', (p, sid) => { if (!sid && p.type === 'error') currentErrors.push(p.args.map((a) => a.value || a.description || '').join(' ')); });
  cdp.on('Network.requestWillBeSent', (p, sid) => { if (!sid) currentReqs.push(p.request.url); });
  const evaluate = async (expr, sid, ctx) => { const params = { expression: expr, returnByValue: true, awaitPromise: true }; if (ctx) params.contextId = ctx; const r = await cdp.send('Runtime.evaluate', params, sid); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value; };
  const setViewport = async (w, h, mobile, dpr, touch) => { await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile }); await cdp.send('Emulation.setTouchEmulationEnabled', touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false }); };
  const open = async (url) => {
    currentErrors = []; currentReqs = [];
    await cdp.send('Page.navigate', { url });
    const deadline = Date.now() + 12000;
    let ready = false;
    while (Date.now() < deadline) { ready = await evaluate(`!!(window.__patchworkCove && document.documentElement.dataset.gameReady === '1')`).catch(() => false); if (ready) break; await sleep(60); }
    await sleep(150);
    return ready;
  };
  const mouseClick = async (x, y) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await sleep(100); };
  const clickSel = async (sel) => { const p = await evaluate(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`); await mouseClick(p.x, p.y); };
  const key = async (type, code, k, vk) => cdp.send('Input.dispatchKeyEvent', { type, code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  const external = (reqs) => reqs.filter((u) => !u.startsWith('file:') && !u.startsWith('data:') && !u.startsWith('blob:') && !u.startsWith('about:'));

  // A. Standalone files from file://
  const standalone = [
    { file: 'patchwork-cove-classic.html', art: 'classic', tris: 12680, label: 'classic' },
    { file: 'patchwork-cove-bob.html', art: 'bob', tris: 12750, label: 'bob' },
  ];
  for (const s of standalone) {
    const file = join(FINAL, s.file);
    const url = pathToFileURL(file).href + '?seed=20270101';
    await setViewport(1440, 900, false, 1, false);
    const ready = await open(url);
    const st = await evaluate(`(() => { const s = window.__patchworkCove.getState(); return { art: s.art, tris: s.tris, status: s.status }; })()`);
    check(`file:// ${s.label}: boots directly with expected art/tris`, ready && (s.art === 'classic' ? (st.art === undefined || st.art === 'classic') : st.art === s.art) && st.tris === s.tris, st);
    check(`file:// ${s.label}: no external/network requests`, external(currentReqs).length === 0, external(currentReqs));
    await clickSel('#btn-start'); await sleep(300);
    const k0 = await evaluate(`window.__patchworkCove.getState()`);
    await key('keyDown', 'KeyW', 'w', 87); await sleep(1500);
    const k1 = await evaluate(`window.__patchworkCove.getState()`);
    await key('keyUp', 'KeyW', 'w', 87);
    check(`file:// ${s.label}: Start + keyboard W playable`, k0.status === 'running' && k1.boat.speed > 0.5 && Math.hypot(k1.boat.x - k0.boat.x, k1.boat.z - k0.boat.z) > 0.2, { status: k0.status, speed: +k1.boat.speed.toFixed(2), input: k1.input, status1: k1.status });
    check(`file:// ${s.label}: no console errors`, currentErrors.length === 0, currentErrors);
  }
  // Natural look-back/wave checks on file:// Bob standalone: default seed early events, seeded
  // reproducibility, rest pixel identity, pause/resume, draw calls.
  await setViewport(1440, 900, false, 1, false);
  const bobFileUrl = pathToFileURL(join(FINAL, 'patchwork-cove-bob.html')).href + '?seed=20270101';
  await open(bobFileUrl);
  const tlA = await evaluate(`window.__patchworkCove.artTimeline(12)`);
  const firstLook = tlA.find((e) => e.wave === 0), firstWave = tlA.find((e) => e.wave > 0);
  check('default seed: look-only and wave events both occur within 25 s', !!firstLook && !!firstWave && firstLook.start <= 25 && firstWave.start <= 25, { firstLook, firstWave });
  const turnIn = (e) => (e.dur - e.pause) / 2;
  const wavePeakT = +(firstWave.start + firstWave.dur * 0.5).toFixed(3);
  const waveMidT = +(firstWave.start + turnIn(firstWave) * 0.5).toFixed(3);
  const lookPeakT = +(firstLook.start + firstLook.dur * 0.5).toFixed(3);
  const afterRestT = +(firstWave.start + firstWave.dur + 0.5).toFixed(3);
  const poseJs = `(() => { const g = window.__patchworkCove; g.start(20270101); g.setInput({ x: 0.12, y: 0.85, boost: false }); g.step(150); if (g.setArtTime) g.setArtTime(0); return g.getState(); })()`;
  await evaluate(poseJs);
  const capShot = async () => { await sleep(350); const s = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true }); return Buffer.from(s.data, 'base64'); };
  const restShot = await capShot();
  await evaluate(`window.__patchworkCove.setArtTime(${wavePeakT})`);
  const peakShot = await capShot();
  await evaluate(`window.__patchworkCove.setArtTime(${lookPeakT})`);
  const lookShot = await capShot();
  await evaluate(`window.__patchworkCove.setArtTime(${afterRestT})`);
  const afterShot = await capShot();
  check('file:// bob: wave/look poses differ from rest and return pixel-identical to rest', !restShot.equals(peakShot) && !restShot.equals(lookShot) && restShot.equals(afterShot), { restBytes: restShot.length, peakBytes: peakShot.length, lookBytes: lookShot.length, afterBytes: afterShot.length });
  // seeded reproducibility across two loads (schedule + peak screenshot)
  await open(bobFileUrl + '&animseed=20270101');
  const tlB = await evaluate(`window.__patchworkCove.artTimeline(12)`);
  await evaluate(poseJs); await evaluate(`window.__patchworkCove.setArtTime(${wavePeakT})`); const peakA = await capShot();
  await open(bobFileUrl + '&animseed=20270101');
  const tlC = await evaluate(`window.__patchworkCove.artTimeline(12)`);
  await evaluate(poseJs); await evaluate(`window.__patchworkCove.setArtTime(${wavePeakT})`); const peakB = await capShot();
  check('seeded timeline: same animseed reproduces identical schedule and peak pose pixels', JSON.stringify(tlB) === JSON.stringify(tlC) && peakA.equals(peakB), { scheduleEqual: JSON.stringify(tlB) === JSON.stringify(tlC), peakEqual: peakA.equals(peakB) });
  // draw calls: classic vs Bob rest vs Bob peak
  await open(pathToFileURL(join(FINAL, 'patchwork-cove-classic.html')).href + '?seed=20270101');
  await evaluate(poseJs);
  await evaluate(`window.__dc = 0; window.__bu = 0; window.__patchworkCove.step(1);`);
  const dcClassic = await evaluate(`({ draws: window.__dc, bu: window.__bu })`);
  await open(bobFileUrl);
  await evaluate(poseJs);
  await evaluate(`window.__dc = 0; window.__bu = 0; window.__patchworkCove.setArtTime(3);`);
  const dcRest = await evaluate(`({ draws: window.__dc, bu: window.__bu })`);
  await evaluate(`window.__dc = 0; window.__bu = 0; window.__patchworkCove.setArtTime(${wavePeakT});`);
  const dcPeak = await evaluate(`({ draws: window.__dc, bu: window.__bu })`);
  await evaluate(`window.__dc = 0; window.__bu = 0; window.__patchworkCove.setArtTime(${afterRestT});`);
  const dcAfter = await evaluate(`({ draws: window.__dc, bu: window.__bu })`);
  check('draw calls: 0 extra (classic = Bob rest = Bob peak = 24) with 0/1/1 bufferSubData', dcClassic.draws === 24 && dcRest.draws === 24 && dcPeak.draws === 24 && dcAfter.draws === 24 && dcRest.bu === 0 && dcPeak.bu === 1 && dcAfter.bu === 1, { dcClassic, dcRest, dcPeak, dcAfter });
  // pause/resume through real browser
  await open(bobFileUrl);
  await evaluate(`window.__patchworkCove.start(20270101)`);
  await sleep(350);
  await evaluate(`window.__patchworkCove.setArtTime(${waveMidT})`);
  await sleep(100);
  await key('keyDown', 'Escape', 'Escape', 27); await key('keyUp', 'Escape', 'Escape', 27);
  await sleep(120);
  const p0 = await evaluate(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, animT: s.animT }; })()`);
  await sleep(600);
  const p1 = await evaluate(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, animT: s.animT }; })()`);
  await key('keyDown', 'Escape', 'Escape', 27); await key('keyUp', 'Escape', 'Escape', 27);
  await sleep(400);
  const p2 = await evaluate(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, animT: s.animT }; })()`);
  check('pause/resume: mid-turn animT freezes while paused and resumes from same phase', p0.status === 'paused' && p1.status === 'paused' && p0.animT === p1.animT && p2.status === 'running' && p2.animT > p1.animT && p2.animT - p1.animT < 0.9, { paused: p0, afterWait: p1, resumed: p2 });
  check('file:// bob: no console errors during natural animation checks', currentErrors.length === 0, currentErrors);

  // Query switch on bob file: ?art=classic
  await open(pathToFileURL(join(FINAL, 'patchwork-cove-bob.html')).href + '?seed=20270101&art=classic');
  const sw = await evaluate(`(() => { const s = window.__patchworkCove.getState(); return { art: s.art, tris: s.tris }; })()`);
  check('file:// bob file supports ?art=classic switch', sw.art === 'classic' && sw.tris === 12680, sw);
  // Touch smoke on bob standalone at 390x844
  await setViewport(390, 844, true, 1, true);
  await open(pathToFileURL(join(FINAL, 'patchwork-cove-bob.html')).href + '?seed=20270101');
  const sc = await evaluate(`(() => { const b = document.getElementById('btn-start').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: sc.x, y: sc.y, id: 1 }] }); await sleep(50);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(350);
  const jc = await evaluate(`(() => { const b = document.getElementById('joystick').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: jc.x, y: jc.y, id: 1 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: jc.x + 3, y: jc.y - 28, id: 1 }] });
  await sleep(650);
  const t1 = await evaluate(`window.__patchworkCove.getState()`);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  check('file:// bob standalone 390px: touch joystick drives boat', t1.status === 'running' && t1.art === 'bob' && t1.input.y > 0.5 && t1.boat.speed > 1.0, { status: t1.status, input: t1.input, speed: +t1.boat.speed.toFixed(2) });

  // B. Self-contained A/B preview from file://
  await setViewport(1440, 900, false, 1, false);
  const prevUrl = pathToFileURL(join(FINAL, 'patchwork-cove-ab-preview.html')).href;
  currentErrors = []; currentReqs = [];
  await cdp.send('Page.navigate', { url: prevUrl });
  await sleep(1400);
  const prevReq = external(currentReqs);
  const getFrameState = async () => evaluate(`(() => { try { const w = document.getElementById('game').contentWindow; const g = w.__patchworkCove; return g ? g.getState() : null; } catch (e) { return { error: String(e) }; } })()`);
  let pstate = null;
  for (let i = 0; i < 30; i++) { pstate = await getFrameState(); if (pstate && pstate.art) break; await sleep(150); }
  check('file:// preview: opens directly and defaults to Bob art', !!pstate && pstate.art === 'bob' && pstate.tris === 12750, pstate && { art: pstate.art, tris: pstate.tris });
  await clickSel('#b-classic'); await sleep(1200);
  let cstate = null;
  for (let i = 0; i < 30; i++) { cstate = await getFrameState(); if (cstate && cstate.art === 'classic') break; await sleep(150); }
  check('file:// preview: Classic switch swaps to classic art', !!cstate && (cstate.art === undefined || cstate.art === 'classic') && cstate.tris === 12680, cstate && { art: cstate.art, tris: cstate.tris });
  await clickSel('#b-bob'); await sleep(1200);
  let bstate = null;
  for (let i = 0; i < 30; i++) { bstate = await getFrameState(); if (bstate && bstate.art === 'bob') break; await sleep(150); }
  check('file:// preview: Bob switch swaps back to Bob art', !!bstate && bstate.art === 'bob' && bstate.tris === 12750, bstate && { art: bstate.art, tris: bstate.tris });
  // Preview toolbar bounding box at 390px (seed hidden <520px, equal-width Classic/Bob buttons, no clipping).
  await setViewport(390, 844, true, 1, true);
  await sleep(400);
  const ptb = await evaluate(`(() => {
    const r = (el) => { const b = el.getBoundingClientRect(); return { l: +b.left.toFixed(1), r: +b.right.toFixed(1), t: +b.top.toFixed(1), b: +b.bottom.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }; };
    const bar = document.getElementById('bar'), bc = document.getElementById('b-classic'), bb = document.getElementById('b-bob'), seed = document.getElementById('seed'), fr = document.getElementById('game');
    return { vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth, bar: r(bar), barScrollW: bar.scrollWidth, barClientW: bar.clientWidth, classic: r(bc), bob: r(bb), seedDisplay: getComputedStyle(seed).display, seedVisible: seed.getBoundingClientRect().width > 0 && getComputedStyle(seed).display !== 'none', frame: r(fr) };
  })()`);
  check('file:// preview 390px: no horizontal overflow/clipping', ptb.sw <= ptb.vw && ptb.barScrollW <= ptb.barClientW, { vw: ptb.vw, sw: ptb.sw, barScrollW: ptb.barScrollW, barClientW: ptb.barClientW });
  check('file:// preview 390px: seed detail hidden and buttons equal width inside viewport', ptb.seedVisible === false && ptb.seedDisplay === 'none' && Math.abs(ptb.classic.w - ptb.bob.w) <= 0.5 && ptb.classic.l >= 0 && ptb.bob.r <= ptb.vw && ptb.classic.r <= ptb.bob.l, { seedDisplay: ptb.seedDisplay, classic: ptb.classic, bob: ptb.bob });
  check('file:// preview 390px: game iframe fills below 52px bar', ptb.frame.t === 52 && ptb.frame.w === ptb.vw && Math.abs(ptb.frame.h - (ptb.vh - 52)) <= 1, ptb.frame);
  check('file:// preview: no external/network requests', prevReq.length === 0, prevReq);
  check('file:// preview: no console errors', currentErrors.length === 0, currentErrors);

  // C. Targeted Hugo 0.156.0 built-article embed check (default classic unchanged)
  const hugo = findHugo();
  siteTmp = mkdtempSync(join(tmpdir(), 'pc-article-check-'));
  cpSync(ROOT, siteTmp, { recursive: true, filter: (src) => { const rel = src.slice(ROOT.length + 1); if (!rel) return true; const first = rel.split('/')[0]; return !['.git', '.artifacts', '.tools', 'public', 'resources', 'node_modules', '.hugo_build.lock'].includes(first); } });
  const pub = join(siteTmp, 'public');
  const hb = spawnSync(hugo, ['--source', siteTmp, '--destination', pub, '--baseURL', 'http://127.0.0.1/'], { encoding: 'utf8', timeout: 120000 });
  check('hugo 0.156.0 builds site with updated embed', hb.status === 0 && existsSync(join(pub, 'blogs/patchwork-cove-teddys-tide-run/index.html')), (hb.stderr || '').slice(0, 300));
  server = await startSiteServer(pub);
  const base = `http://127.0.0.1:${server.address().port}`;
  await setViewport(1440, 900, false, 1, false);
  currentErrors = []; currentReqs = [];
  await cdp.send('Page.navigate', { url: `${base}/blogs/patchwork-cove-teddys-tide-run/` });
  await sleep(1200);
  const fig = await evaluate(`(() => { const f = document.querySelector('.d7-embed-figure iframe'); if (!f) return { missing: true }; f.scrollIntoView({ block: 'center' }); const r = f.getBoundingClientRect(); return { src: f.getAttribute('src'), sandbox: f.getAttribute('sandbox'), w: +r.width.toFixed(1), h: +r.height.toFixed(1), left: r.left, top: r.top }; })()`);
  check('article: embed figure + sandboxed iframe present', !fig.missing && fig.sandbox === 'allow-scripts' && /\/embeds\/patchwork-cove\.html/.test(fig.src || '') && Math.abs(fig.h - 620) <= 1, fig);
  await sleep(900);
  let embedT = null;
  for (let i = 0; i < 60 && !embedT; i++) { const { targetInfos } = await cdp.send('Target.getTargets'); embedT = targetInfos.find((t) => t.type === 'iframe' && t.url && t.url.includes('/embeds/patchwork-cove.html')); if (!embedT) await sleep(150); }
  check('article: sandboxed game iframe target present', !!embedT, embedT ? embedT.url : 'missing');
  const att = await cdp.send('Target.attachToTarget', { targetId: embedT.targetId, flatten: true });
  const sid = att.sessionId;
  const ctxs = [], ifErrors = [], ifReqs = [];
  cdp.on('Runtime.executionContextCreated', (p, s) => { if (s === sid) ctxs.push(p.context); });
  cdp.on('Runtime.exceptionThrown', (p, s) => { if (s === sid) ifErrors.push(p.exceptionDetails.text); });
  cdp.on('Runtime.consoleAPICalled', (p, s) => { if (s === sid && p.type === 'error') ifErrors.push(p.args.map((a) => a.value || a.description || '').join(' ')); });
  cdp.on('Network.requestWillBeSent', (p, s) => { if (s === sid) ifReqs.push(p.request.url); });
  await cdp.send('Runtime.enable', {}, sid); await cdp.send('Network.enable', {}, sid);
  await sleep(500);
  const ctx = ctxs.find((c) => c.auxData && c.auxData.isDefault && (c.origin === '://' || c.origin === 'null')) || ctxs[0];
  const evalIn = (expr) => evaluate(expr, sid, ctx ? ctx.id : undefined);
  let innerReady = false;
  for (let i = 0; i < 60; i++) { innerReady = await evalIn(`!!(window.__patchworkCove && document.documentElement.dataset.gameReady === '1')`).catch(() => false); if (innerReady) break; await sleep(150); }
  const ist = innerReady ? await evalIn(`(() => { const s = window.__patchworkCove.getState(); return { art: s.art, tris: s.tris, status: s.status }; })()`) : null;
  check('article: default embed boots with classic art unchanged', innerReady && ist.art === 'classic' && ist.tris === 12680, ist);
  const startLocal = await evalIn(`(() => { const r = document.getElementById('btn-start').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await mouseClick(fig.left + startLocal.x, fig.top + startLocal.y);
  let run = null;
  for (let i = 0; i < 50; i++) { const s = await evalIn(`window.__patchworkCove.getState()`); if (s.status === 'running' && s.time > 0.12) { run = s; break; } await sleep(120); }
  const px = await evalIn(`window.__patchworkCove.probePixels()`);
  check('article: Start works inside sandboxed iframe and renders non-blank pixels', !!run && px.ok && px.nonBlank > 0.5 && px.tris === 12680, { status: run && run.status, art: run && run.art, px });
  check('article: no console errors in article or embed iframe', currentErrors.length === 0 && ifErrors.length === 0, [...currentErrors, ...ifErrors]);
  const ifExternal = ifReqs.filter((u) => !u.startsWith(base));
  check('article: embed iframe makes no external requests', ifExternal.length === 0, ifExternal);

  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(results, null, 2));
  console.log('Wrote', OUT, 'ok=', results.ok);
  cleanup();
  process.exit(results.ok ? 0 : 1);
}
main().catch((e) => { console.error('VERIFY_FAIL', e); cleanup(); process.exit(1); });
