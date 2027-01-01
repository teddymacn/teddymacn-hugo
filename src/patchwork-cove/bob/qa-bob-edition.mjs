#!/usr/bin/env node
// Focused browser QA for the immediate-win + full Bob edition review build.
// Desktop 1440x900 + mobile 390x844 touch: progress HUD, immediate win, timeout/partial loss,
// replay, pause/restart, freeze/no-double-finish, Classic no-explicit-win, fallback, A/B labels.
// Screenshots: progress / win / replay on desktop + 390px (plus classic vs bob stills).
// Usage: node src/patchwork-cove/bob/qa-bob-edition.mjs [--out .artifacts/immediate-win]

import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(DIR, '../../..');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function arg(name, fallback) { const eq = process.argv.find((a) => a.startsWith(`--${name}=`)); if (eq) return eq.slice(name.length + 3); const i = process.argv.indexOf(`--${name}`); return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback; }
const OUT = resolve(ROOT, arg('out', '.artifacts/immediate-win'));
const SHOTS = join(OUT, 'screenshots');
const BOB = join(OUT, 'patchwork-cove-bob.html');
const CLASSIC = join(OUT, 'patchwork-cove-classic.html');
const PREVIEW = join(OUT, 'patchwork-cove-ab-preview.html');
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');

let chrome = null, profile = null, ws = null;
function cleanup() { try { ws && ws.close(); } catch {} try { chrome && chrome.kill('SIGKILL'); } catch {} try { profile && rmSync(profile, { recursive: true, force: true }); } catch {} }
process.on('exit', cleanup);

function launchChrome() {
  return new Promise((res, rej) => {
    profile = mkdtempSync(join(tmpdir(), 'pc-bobqa-chrome-'));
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
      else if (m.method) { const l = this.handlers.get(m.method); if (l) for (const fn of l) fn(m.params || {}); }
    });
  }
  send(method, params = {}) { const id = this.nextId++; return new Promise((res, rej) => { const timer = setTimeout(() => { this.pending.delete(id); rej(new Error('CDP timeout: ' + method)); }, 20000); this.pending.set(id, { resolve: (v) => { clearTimeout(timer); res(v); }, reject: (e) => { clearTimeout(timer); rej(e); } }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  close() { try { this.ws.close(); } catch {} }
}

// Shared in-page autopilot using only real sim inputs via the public test hook (no teleporting).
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
    const boost = wantBoost
      ? Math.abs(e) < 0.35 && s.boost.meter > 12 && !b.air
      : s.boost.meter > 20 && Math.abs(e) < 0.3 && !b.air && thr === 1;
    return { x: Math.max(-1, Math.min(1, -e * 2.6)), y: thr, boost };
  };
}
function drive(useRamp, opts) {
  const g = window.__patchworkCove, auto = makeAuto(useRamp, opts && opts.bankAt);
  const maxSteps = (opts && opts.maxSteps) || 4000;
  let steps = 0, s = g.getState();
  while (s.status === 'running' && steps < maxSteps) {
    if (opts && opts.until && opts.until(s)) break;
    g.setInput(auto(s));
    s = g.step(1, { render: false });
    steps++;
  }
  return { state: g.getState(), summary: g.getSummary(), steps };
}
`;

async function main() {
  mkdirSync(SHOTS, { recursive: true });
  const results = { ok: true, startedAt: new Date().toISOString(), checks: [], shots: [], consoleErrors: [], requests: [], hashes: {}, metrics: {} };
  const check = (name, cond, detail) => { results.checks.push({ name, ok: !!cond, detail }); if (!cond) results.ok = false; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' ' + JSON.stringify(detail) : '')); };

  // ---- static hash checks ----
  results.hashes = {
    classic: sha(CLASSIC),
    bob: sha(BOB),
    preview: sha(PREVIEW),
    liveEmbed: existsSync(join(ROOT, 'static/embeds/patchwork-cove.html')) ? sha(join(ROOT, 'static/embeds/patchwork-cove.html')) : null,
    livePost: existsSync(join(ROOT, 'content/blogs/patchwork-cove-teddys-tide-run/index.md')) ? sha(join(ROOT, 'content/blogs/patchwork-cove-teddys-tide-run/index.md')) : null,
    finalManifest: existsSync(join(ROOT, '.artifacts/final/manifest.json')) ? sha(join(ROOT, '.artifacts/final/manifest.json')) : null,
  };
  check('Classic standalone byte-for-byte baseline hash', results.hashes.classic === 'b58a8329102474430b7f172a1a477f634c22796a150534e996982130c96b36b1', results.hashes.classic);
  check('live blog embed (static/embeds/patchwork-cove.html) unchanged byte-for-byte', results.hashes.liveEmbed === 'b58a8329102474430b7f172a1a477f634c22796a150534e996982130c96b36b1', results.hashes.liveEmbed);
  check('original live blog post markdown unchanged byte-for-byte', results.hashes.livePost === 'e13843de4c0f783eecc435807a77bd1cc54ebc716b1897cf5150481db150b41e', results.hashes.livePost);

  const bws = await launchChrome();
  const host = /^ws:\/\/([^/]+)\//.exec(bws)[1];
  const list = await (await fetch(`http://${host}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  const cdp = new CDP(page.webSocketDebuggerUrl); ws = cdp; await cdp.ready;
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable');
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { window.__dc = 0; window.__bu = 0; const P = WebGL2RenderingContext.prototype; const da = P.drawArrays, de = P.drawElements, bs = P.bufferSubData; P.drawArrays = function () { window.__dc++; return da.apply(this, arguments); }; P.drawElements = function () { window.__dc++; return de.apply(this, arguments); }; P.bufferSubData = function () { window.__bu++; return bs.apply(this, arguments); }; })();` });
  let curErrors = [], curReqs = [];
  cdp.on('Runtime.exceptionThrown', (p) => curErrors.push(p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception?.description || '')));
  cdp.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') curErrors.push(p.args.map((a) => a.value || a.description || '').join(' ')); });
  cdp.on('Network.requestWillBeSent', (p) => curReqs.push(p.request.url));
  const evaluate = async (expr) => { const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value; };
  const setViewport = async (w, h, mobile, dpr, touch) => { await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile }); await cdp.send('Emulation.setTouchEmulationEnabled', touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false }); };
  const open = async (url) => {
    curErrors = []; curReqs = [];
    await cdp.send('Page.navigate', { url });
    await cdp.send('Page.bringToFront').catch(() => {});
    const dl = Date.now() + 15000;
    let ready = false;
    while (Date.now() < dl) { ready = await evaluate(`!!(window.__patchworkCove && document.documentElement.dataset.gameReady === '1')`).catch(() => false); if (ready) break; await sleep(60); }
    await sleep(180);
    return ready;
  };
  const shot = async (name) => { await sleep(180); const s = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true }); const buf = Buffer.from(s.data, 'base64'); writeFileSync(join(SHOTS, name + '.png'), buf); results.shots.push({ name, bytes: buf.length }); return buf; };
  const mouseClick = async (x, y) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await sleep(120); };
  const clickSel = async (sel) => { const p = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`); if (!p) throw new Error('missing ' + sel); await mouseClick(p.x, p.y); };
  const tapSel = async (sel) => { const p = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`); await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y, id: 1 }] }); await sleep(70); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(160); };
  const key = async (type, code, k, vk) => cdp.send('Input.dispatchKeyEvent', { type, code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  const external = (reqs) => reqs.filter((u) => !u.startsWith('file:') && !u.startsWith('data:') && !u.startsWith('blob:') && !u.startsWith('about:'));
  const bobUrl = pathToFileURL(BOB).href;
  const classicUrl = pathToFileURL(CLASSIC).href;
  const previewUrl = pathToFileURL(PREVIEW).href;

  // =====================================================================
  // 1. DESKTOP 1440x900
  // =====================================================================
  await setViewport(1440, 900, false, 1, false);
  await open(bobUrl);
  const init = await evaluate(`(() => { const g = window.__patchworkCove; const s = g.getState(); const p = g.probePixels(); return { status: s.status, art: s.art, tris: s.tris, gl: s.gl, px: p, hud: { score: document.getElementById('hud-score').textContent, cargo: document.getElementById('hud-cargo').textContent, cargoLabel: document.getElementById('hud-cargo-label').textContent, hint: document.getElementById('hud-hint').textContent }, startSub: document.querySelector('#ov-start .sub').textContent }; })()`);
  check('desktop: Bob standalone boots with Bob art and WebGL2', init.status === 'ready' && init.art === 'bob' && init.gl && init.px.nonBlank > 0.5, { status: init.status, art: init.art, tris: init.tris, px: init.px });
  check('desktop: HUD shows objective progress (0/140 score, 0/11 banked, bank-all-to-win hint)', init.hud.score === '0/140' && init.hud.cargo === '0' && init.hud.cargoLabel === 'Cargo' && /Banked 0\/11 crates/.test(init.hud.hint) && /bank all 11 to win/.test(init.hud.hint), init.hud);
  check('desktop: start overlay states the win objective (all 11 crates, 140 points)', /all 11 cargo crates/i.test(init.startSub) && /140 points/i.test(init.startSub), init.startSub);
  check('desktop: Bob scene triangles = 13,404 and no console errors', init.tris === 13404 && curErrors.length === 0, { tris: init.tris, errors: curErrors });
  check('desktop: no external network requests on file://', external(curReqs).length === 0, external(curReqs));
  results.metrics.desktop = { art: init.art, tris: init.tris, pixels: init.px };

  // Natural captain animation preserved: seeded timeline + peak/rest bufferSubData + draw calls.
  const anim = await evaluate(`(() => { const g = window.__patchworkCove; const tlA = g.artTimeline(12); const tlB = g.artTimeline(12); const wave = tlA.find((e) => e.wave > 0); const peak = +(wave.start + wave.dur * 0.5).toFixed(3); const rest = 3.0;
    g.start(20270101); g.setInput({ x: 0, y: 0, boost: false }); g.step(1);
    window.__dc = 0; window.__bu = 0; g.setArtTime(rest); const restCounts = { draws: window.__dc, bu: window.__bu };
    window.__dc = 0; window.__bu = 0; g.setArtTime(peak); const peakCounts = { draws: window.__dc, bu: window.__bu };
    window.__dc = 0; window.__bu = 0; g.setArtTime(rest + 0.5); const restoreCounts = { draws: window.__dc, bu: window.__bu };
    window.__dc = 0; window.__bu = 0; g.setArtTime(rest + 1.0); const afterCounts = { draws: window.__dc, bu: window.__bu };
    g.restart(20270101); g.step(1); window.__dc = 0; window.__bu = 0; g.step(1); const frameCounts = { draws: window.__dc, bu: window.__bu };
    return { reproducible: JSON.stringify(tlA) === JSON.stringify(tlB), waveStart: wave.start, waveDur: wave.dur, restCounts, peakCounts, restoreCounts, afterCounts, frameCounts };
  })()`);
  results.metrics.animation = anim;
  check('desktop: natural captain look-back/wave timeline preserved (reproducible, peak upload 1, restore 1, rest/after 0, 24 draws)', anim.reproducible && anim.peakCounts.bu === 1 && anim.restoreCounts.bu === 1 && anim.restCounts.bu === 0 && anim.afterCounts.bu === 0 && anim.restCounts.draws === 24 && anim.peakCounts.draws === 24 && anim.afterCounts.draws === 24 && anim.frameCounts.draws === 24, anim);

  // Real click Start, then deterministic input-only autopilot for progress + immediate win.
  await clickSel('#btn-start');
  await evaluate(AUTOPILOT_JS);
  const prog = await evaluate(`(() => { const r = drive(true, { until: (s) => s.bankedCrates >= 2 && s.carried.count > 0 }); const s = window.__patchworkCove.getState(); return { status: s.status, banked: s.banked, bankedCrates: s.bankedCrates, carried: s.carried.count, scoreText: document.getElementById('hud-score').textContent, cargoText: document.getElementById('hud-cargo').textContent, cargoLabel: document.getElementById('hud-cargo-label').textContent, hint: document.getElementById('hud-hint').textContent, summary: r.summary }; })()`);
  check('desktop: progress HUD updates during play (banked X/11, X/140, unbanked cue)', prog.status === 'running' && prog.bankedCrates >= 2 && prog.carried > 0 && prog.scoreText === prog.banked + '/140' && prog.cargoText === String(prog.carried) && prog.cargoLabel === 'Unbanked' && new RegExp('Banked ' + prog.bankedCrates + '/11').test(prog.hint) && /Unbanked/.test(prog.hint), prog);
  await shot('desktop-progress');

  const win = await evaluate(`(() => { const r = drive(true, {}); const g = window.__patchworkCove; const s = g.getState(); return { state: s, summary: r.summary, steps: r.steps, dom: { winVisible: !document.getElementById('ov-win').hidden, endVisible: !document.getElementById('ov-end').hidden, title: document.querySelector('#ov-win h2').textContent, score: document.getElementById('win-score').textContent, time: document.getElementById('win-time').textContent, crates: document.getElementById('win-crates').textContent, replayText: document.getElementById('btn-replay').textContent, seed: document.getElementById('win-seed').textContent } }; })()`);
  await sleep(520);
  const winTimeOk = /^\d+:\d\d$/.test(win.dom.time) && win.state.remaining > 0;
  check('desktop: all 11 crates banked -> immediate terminal win before the bell', win.state.status === 'won' && win.summary.won === true && win.state.score === 140 && win.state.bankedCrates === 11 && win.state.remaining > 0 && win.summary.outcome === 'win', { status: win.state.status, score: win.state.score, remaining: win.state.remaining, steps: win.steps });
  check('desktop: win overlay is prominent with final score 140, remaining time, 11/11 and replay button', win.dom.winVisible && !win.dom.endVisible && win.dom.title === 'Victory!' && win.dom.score === '140' && winTimeOk && win.dom.crates === '11 / 11' && /Play again/.test(win.dom.replayText), win.dom);
  await shot('desktop-win');

  // Freeze: keyboard, pause key, stepping and repeated finish attempts must not mutate state or double-finish.
  const freezeBefore = await evaluate(`(() => { const s = window.__patchworkCove.getState(); return { time: s.time, remaining: s.remaining, score: s.score, x: s.boat.x, z: s.boat.z, status: s.status, finishCount: s.finishCount, winAt: s.winAt }; })()`);
  await key('keyDown', 'KeyW', 'w', 87); await key('keyDown', 'Space', ' ', 32);
  await sleep(350);
  await key('keyUp', 'KeyW', 'w', 87); await key('keyUp', 'Space', ' ', 32);
  await key('keyDown', 'Escape', 'Escape', 27); await key('keyUp', 'Escape', 'Escape', 27);
  const freezeMid = await evaluate(`(() => { const s = window.__patchworkCove.getState(); const r = window.__patchworkCove.step(120, { render: false }); return { time: s.time, remaining: s.remaining, score: s.score, x: s.boat.x, z: s.boat.z, status: s.status, finishCount: s.finishCount, winAt: s.winAt, loop: s.loop, afterStep: { status: r.status, time: r.time, score: r.score, finishCount: r.finishCount }, pauseOverlay: !document.getElementById('ov-pause').hidden, winOverlay: !document.getElementById('ov-win').hidden, input: s.input }; })()`);
  check('desktop: win freezes timer, control, physics and score; no double finish; pause ignored', freezeMid.status === 'won' && freezeMid.time === freezeBefore.time && freezeMid.remaining === freezeBefore.remaining && freezeMid.score === 140 && freezeMid.x === freezeBefore.x && freezeMid.z === freezeBefore.z && freezeMid.finishCount === 1 && freezeMid.afterStep.finishCount === 1 && freezeMid.afterStep.status === 'won' && freezeMid.loop === false && freezeMid.pauseOverlay === false && freezeMid.winOverlay === true && freezeMid.input.x === 0 && freezeMid.input.y === 0, { before: freezeBefore, mid: freezeMid });

  // Replay button (real click) resets to a fresh run.
  await cdp.send('Page.bringToFront').catch(() => {});
  await clickSel('#btn-replay');
  const replayImmediate = await evaluate(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, time: s.time, loop: s.loop, manual: s.manual, hidden: document.hidden }; })()`);
  await sleep(220);
  const replay = await evaluate(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, time: s.time, score: s.score, bankedCrates: s.bankedCrates, finishCount: s.finishCount, winOverlay: !document.getElementById('ov-win').hidden, endOverlay: !document.getElementById('ov-end').hidden, scoreText: document.getElementById('hud-score').textContent, hint: document.getElementById('hud-hint').textContent, loop: s.loop, manual: s.manual, immediate: ${JSON.stringify(null)} }; })()`);
  replay.immediate = replayImmediate;
  check('desktop: replay button restarts a fresh run and clears win state/overlay', replay.status === 'running' && replay.time < 0.7 && replay.score === 0 && replay.bankedCrates === 0 && replay.finishCount === 0 && replay.winOverlay === false && replay.endOverlay === false && replay.scoreText === '0/140' && /Banked 0\/11/.test(replay.hint) && (replay.loop === true || replay.immediate.loop === true), replay);
  await shot('desktop-replay');

  // Pause / restart during play.
  await key('keyDown', 'Escape', 'Escape', 27); await key('keyUp', 'Escape', 'Escape', 27);
  await sleep(100);
  const paused = await evaluate(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, pauseOverlay: !document.getElementById('ov-pause').hidden, t: s.time }; })()`);
  await sleep(180);
  const paused2 = await evaluate(`window.__patchworkCove.getState()`);
  check('desktop: pause freezes running play and shows pause overlay', paused.status === 'paused' && paused.pauseOverlay && Math.abs(paused2.time - paused.t) < 1e-9, { paused, t2: paused2.time });
  await clickSel('#btn-restart-pause');
  await sleep(100);
  const restarted = await evaluate(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, time: s.time, score: s.score, finishCount: s.finishCount }; })()`);
  check('desktop: restart from pause resets cleanly', restarted.status === 'running' && restarted.time < 0.6 && restarted.score === 0 && restarted.finishCount === 0, restarted);

  // Partial objective (no ramp -> max 115) runs to timeout and loses.
  await evaluate(`window.__patchworkCove.restart(20270101)`);
  const partial = await evaluate(`(() => { const r = drive(false, { bankAt: 3 }); const s = window.__patchworkCove.getState(); return { state: s, summary: r.summary, dom: { winVisible: !document.getElementById('ov-win').hidden, endVisible: !document.getElementById('ov-end').hidden, endTitle: document.querySelector('#ov-end h2').textContent, endScore: document.getElementById('end-score').textContent } }; })()`);
  check('desktop: partial objective (115 without jump bonus) runs to timeout and loses', partial.state.status === 'ended' && partial.summary.won === false && partial.state.score === 115 && partial.state.bankedCrates === 10 && partial.summary.outcome === 'timeout' && partial.dom.endVisible && !partial.dom.winVisible && partial.dom.endTitle === "Time's up!" && partial.dom.endScore === '115', { status: partial.state.status, score: partial.state.score, dom: partial.dom });
  await shot('desktop-timeout-partial');

  console.log('  [desktop checks done]');
  // =====================================================================
  // 2. CLASSIC ORIGINAL: 60-second score challenge, no explicit win even at 140 banked
  // =====================================================================
  await open(classicUrl);
  const classicInit = await evaluate(`(() => { const g = window.__patchworkCove; const s = g.getState(); g.start(20270101); g.step(1); window.__dc = 0; window.__bu = 0; g.step(1); return { art: s.art, tris: s.tris, draws: window.__dc, bu: window.__bu, hasWinOverlay: !!document.getElementById('ov-win'), hint: document.getElementById('hud-hint').textContent, score: document.getElementById('hud-score').textContent }; })()`);
  check('classic: original standalone boots classic art, 12,680 tris, 24 draws, no win overlay/objective HUD', classicInit.tris === 12680 && classicInit.draws === 24 && classicInit.bu === 0 && classicInit.hasWinOverlay === false && classicInit.score === '0', classicInit);
  results.metrics.classicDraws = { draws: classicInit.draws, bu: classicInit.bu, tris: classicInit.tris };
  await evaluate(`window.__patchworkCove.start(20270101)`);
  await evaluate(AUTOPILOT_JS);
  const classicAll = await evaluate(`(() => { const r = drive(true, { maxSteps: 4000 }); const s = window.__patchworkCove.getState(); return { state: s, summary: r.summary, steps: r.steps, dom: { endVisible: !document.getElementById('ov-end').hidden, winOverlayExists: !!document.getElementById('ov-win'), endTitle: document.querySelector('#ov-end h2').textContent, endScore: document.getElementById('end-score').textContent } }; })()`);
  check('classic: banking all 11 crates (140) does NOT trigger an early win; runs to timeout score challenge end', classicAll.state.status === 'ended' && classicAll.state.score === 140 && classicAll.dom.endVisible && classicAll.dom.endTitle === "Time's up!" && classicAll.dom.endScore === '140' && classicAll.state.time >= 59.9, { status: classicAll.state.status, score: classicAll.state.score, time: classicAll.state.time, dom: classicAll.dom });
  await shot('desktop-classic-timeout');

  console.log('  [classic checks done]');
  // =====================================================================
  // 3. MOBILE 390x844 TOUCH
  // =====================================================================
  await setViewport(390, 844, true, 1, true);
  await open(bobUrl);
  const mInit = await evaluate(`(() => { const de = document.documentElement; const s = window.__patchworkCove.getState(); const hint = document.getElementById('hud-hint').getBoundingClientRect(); return { status: s.status, art: s.art, sw: de.scrollWidth, bw: document.body.scrollWidth, vw: innerWidth, touch: document.getElementById('game').classList.contains('touch'), hint: document.getElementById('hud-hint').textContent, hintW: +hint.width.toFixed(1), scoreFont: parseFloat(getComputedStyle(document.getElementById('hud-score')).fontSize), timerFont: parseFloat(getComputedStyle(document.getElementById('hud-time')).fontSize) }; })()`);
  check('mobile390: Bob boots touch layout, no horizontal overflow, progress HUD readable', mInit.status === 'ready' && mInit.art === 'bob' && mInit.touch && mInit.sw <= mInit.vw + 1 && mInit.bw <= mInit.vw + 1 && /Banked 0\/11/.test(mInit.hint) && mInit.hintW > 200 && mInit.scoreFont >= 16 && mInit.timerFont >= 16, mInit);
  await tapSel('#btn-start');
  await sleep(160);
  const mStarted = await evaluate(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, loop: s.loop, touch: document.getElementById('game').classList.contains('touch') }; })()`);
  check('mobile390: tapping Start starts the run', mStarted.status === 'running' && mStarted.loop === true, mStarted);
  await evaluate(AUTOPILOT_JS);
  const mProg = await evaluate(`(() => { const r = drive(true, { until: (s) => s.bankedCrates >= 2 && s.carried.count > 0 }); const s = window.__patchworkCove.getState(); const hb = document.getElementById('hud-hint').getBoundingClientRect(); return { status: s.status, banked: s.banked, bankedCrates: s.bankedCrates, carried: s.carried.count, cargoLabel: document.getElementById('hud-cargo-label').textContent, scoreText: document.getElementById('hud-score').textContent, hint: document.getElementById('hud-hint').textContent, hintRight: +hb.right.toFixed(1), vw: innerWidth, sw: document.documentElement.scrollWidth }; })()`);
  check('mobile390: progress feedback updates (banked X/11, score X/140, Unbanked cue) without overflow', mProg.status === 'running' && mProg.bankedCrates >= 2 && mProg.carried > 0 && mProg.cargoLabel === 'Unbanked' && mProg.scoreText === mProg.banked + '/140' && new RegExp('Banked ' + mProg.bankedCrates + '/11').test(mProg.hint) && mProg.hintRight <= mProg.vw + 1 && mProg.sw <= mProg.vw + 1, mProg);
  await shot('mobile390-progress');

  const mWinRaw = await evaluate(`(() => { const r = drive(true, {}); const s = window.__patchworkCove.getState(); return { state: s, summary: r.summary }; })()`);
  await sleep(520);
  const mWin = await evaluate(`(() => { const s = window.__patchworkCove.getState(); const card = document.querySelector('#ov-win .card').getBoundingClientRect(); const btn = document.getElementById('btn-replay').getBoundingClientRect(); return { state: s, summary: ${JSON.stringify(null)}, dom: { winVisible: !document.getElementById('ov-win').hidden, endVisible: !document.getElementById('ov-end').hidden, title: document.querySelector('#ov-win h2').textContent, score: document.getElementById('win-score').textContent, time: document.getElementById('win-time').textContent, crates: document.getElementById('win-crates').textContent, card: { l: +card.left.toFixed(1), t: +card.top.toFixed(1), r: +card.right.toFixed(1), b: +card.bottom.toFixed(1), w: +card.width.toFixed(1), h: +card.height.toFixed(1) }, btn: { l: +btn.left.toFixed(1), t: +btn.top.toFixed(1), r: +btn.right.toFixed(1), b: +btn.bottom.toFixed(1), w: +btn.width.toFixed(1), h: +btn.height.toFixed(1) }, vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth } }; })()`);
  mWin.summary = mWinRaw.summary;
  check('mobile390: immediate win screen fits 390x844 with score 140, remaining time, 11/11, replay target >=44/140', mWin.state.status === 'won' && mWin.state.score === 140 && mWin.state.remaining > 0 && mWin.dom.winVisible && !mWin.dom.endVisible && mWin.dom.title === 'Victory!' && mWin.dom.score === '140' && mWin.dom.crates === '11 / 11' && mWin.dom.card.l >= 0 && mWin.dom.card.r <= mWin.dom.vw + 1 && mWin.dom.card.t >= 0 && mWin.dom.card.b <= mWin.dom.vh + 1 && mWin.dom.btn.h >= 44 && mWin.dom.btn.w >= 140 && mWin.dom.btn.b <= mWin.dom.vh + 1 && mWin.dom.sw <= mWin.dom.vw + 1, mWin.dom);
  await shot('mobile390-win');
  await tapSel('#btn-replay');
  await sleep(120);
  const mReplay = await evaluate(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, time: s.time, score: s.score, bankedCrates: s.bankedCrates, finishCount: s.finishCount, winOverlay: !document.getElementById('ov-win').hidden, loop: s.loop }; })()`);
  check('mobile390: tapping replay restarts fresh and clears win overlay', mReplay.status === 'running' && mReplay.time < 0.7 && mReplay.score === 0 && mReplay.bankedCrates === 0 && mReplay.finishCount === 0 && mReplay.winOverlay === false && mReplay.loop === true, mReplay);
  await shot('mobile390-replay');

  // Mobile timeout loss screen
  await evaluate(`window.__patchworkCove.restart(20270101)`);
  const mTimeout = await evaluate(`(() => { const r = drive(false, { bankAt: 3 }); const s = window.__patchworkCove.getState(); const card = document.querySelector('#ov-end .card').getBoundingClientRect(); return { status: s.status, score: s.score, won: r.summary.won, endVisible: !document.getElementById('ov-end').hidden, winVisible: !document.getElementById('ov-win').hidden, cardBottom: +card.bottom.toFixed(1), vh: innerHeight }; })()`);
  check('mobile390: timeout/partial loss shows Time\'s up overlay, not win', mTimeout.status === 'ended' && mTimeout.won === false && mTimeout.score === 115 && mTimeout.endVisible && !mTimeout.winVisible && mTimeout.cardBottom <= mTimeout.vh + 1, mTimeout);
  await shot('mobile390-timeout-partial');

  console.log('  [mobile checks done]');
  // =====================================================================
  // 4. CLASSIC vs BOB side-by-side stills + A/B preview
  // =====================================================================
  await setViewport(1440, 900, false, 1, false);
  await open(classicUrl);
  await evaluate(`(() => { const g = window.__patchworkCove; g.start(20270101); g.setInput({ x: 0.12, y: 0.85, boost: false }); g.step(150); })()`);
  const classicShot = await shot('desktop-classic');
  await open(bobUrl);
  await evaluate(`(() => { const g = window.__patchworkCove; g.start(20270101); g.setInput({ x: 0.12, y: 0.85, boost: false }); g.step(150); })()`);
  const bobShot = await shot('desktop-bob');
  results.metrics.sideBySide = { classicBytes: classicShot.length, bobBytes: bobShot.length };

  await setViewport(390, 844, true, 1, true);
  await open(classicUrl);
  await evaluate(`(() => { const g = window.__patchworkCove; g.start(20270101); g.setInput({ x: 0.12, y: 0.85, boost: false }); g.step(150); })()`);
  const classicMShot = await shot('mobile390-classic');
  await open(bobUrl);
  await evaluate(`(() => { const g = window.__patchworkCove; g.start(20270101); g.setInput({ x: 0.12, y: 0.85, boost: false }); g.step(150); })()`);
  const bobMShot = await shot('mobile390-bob');
  results.metrics.sideBySideMobile = { classicBytes: classicMShot.length, bobBytes: bobMShot.length };

  // Orca + lighthouse Bob detail pose: steer toward the telegraphed orca, capture its leap/wave
  await setViewport(1440, 900, false, 1, false);
  await open(bobUrl);
  const orcaPose = await evaluate(`(() => { const g = window.__patchworkCove; g.start(20270101); g.setInput({ x: 0, y: 0, boost: false }); let s = g.getState(); let guard = 0; let target = null;
    while (guard++ < 1200) {
      s = g.getState();
      const ev = s.orcaEvents.find((e) => e.phase === 'telegraph' || e.phase === 'wave');
      if (ev) { target = ev; break; }
      s = g.step(1, { render: false });
    }
    if (target) {
      while (guard++ < 1800) {
        s = g.getState();
        const b = s.boat;
        const dx = target.x - b.x, dz = target.z - b.z;
        const dist = Math.hypot(dx, dz);
        let e = Math.atan2(dx, dz) - b.heading;
        while (e > Math.PI) e -= Math.PI * 2;
        while (e < -Math.PI) e += Math.PI * 2;
        const near = dist < 8.5;
        if (s.time >= target.surfaceAt + 0.85 && near) break;
        g.setInput({ x: near ? 0 : Math.max(-1, Math.min(1, -e * 2.6)), y: near ? 0 : 1, boost: false });
        s = g.step(1, { render: false });
      }
    }
    g.setInput({ x: 0, y: 0, boost: false });
    s = g.step(1);
    return { time: s.time, orca: s.orcaEvents.filter((e) => e.phase === 'wave').map((e) => ({ x: e.x, z: e.z, waveRadius: e.waveRadius })), tris: s.tris };
  })()`);
  await shot('desktop-bob-orca');
  check('desktop: Bob orca surfaces and renders its wave (interaction preserved)', orcaPose.orca.length >= 1 && orcaPose.orca[0].waveRadius > 1.5 && orcaPose.tris === 13404, orcaPose);

  // Cover render (actual Bob gameplay at 1672x941, matching the site cover ratio)
  await setViewport(1672, 941, false, 1, false);
  await open(bobUrl);
  await evaluate(`(() => { const g = window.__patchworkCove; g.start(20270101); g.setInput({ x: 0, y: 1, boost: false }); g.step(115); })()`);
  await shot('cover-bob-render');

  // A/B preview labels + toggles + 390px layout
  await setViewport(1440, 900, false, 1, false);
  await cdp.send('Page.navigate', { url: previewUrl });
  await cdp.send('Page.bringToFront').catch(() => {});
  await sleep(900);
  const previewInfo = await evaluate(`(() => { const bar = document.getElementById('bar'); const txt = bar ? bar.textContent.replace(/\\s+/g, ' ').trim() : ''; const frame = document.getElementById('game'); const doc = frame && frame.contentDocument; return { ready: !!window.__patchworkCove || !!(doc && doc.getElementById('gl')), txt, btnClassic: document.getElementById('b-classic').textContent, btnBob: document.getElementById('b-bob').textContent, note: document.getElementById('note') ? document.getElementById('note').textContent : '', title: document.title }; })()`);
  check('A/B preview: clearly labels old Classic vs new Bob edition and states mechanics match before victory / ending differs', /Old Classic/i.test(previewInfo.btnClassic) && /New Bob/i.test(previewInfo.btnBob) && /before victory/i.test(previewInfo.note) && /ending/i.test(previewInfo.note) && /60-second score challenge/i.test(previewInfo.note) && /immediate win/i.test(previewInfo.note), previewInfo);
  await sleep(500);
  const prevFrameBob = await evaluate(`(() => { const f = document.getElementById('game'); return { title: document.title, srcdocHasWin: /ov-win/.test(f.srcdoc), srcLen: f.srcdoc.length }; })()`);
  await evaluate(`document.getElementById('b-classic').click()`);
  await sleep(400);
  const prevFrameClassic = await evaluate(`(() => { const f = document.getElementById('game'); return { title: document.title, srcdocHasWin: /ov-win/.test(f.srcdoc), srcLen: f.srcdoc.length }; })()`);
  check('A/B preview: Bob frame is new edition (has win overlay), Classic frame is original (no win overlay)', prevFrameBob.srcdocHasWin && !prevFrameClassic.srcdocHasWin && /Classic/.test(prevFrameClassic.title), { bob: prevFrameBob, classic: prevFrameClassic });
  await evaluate(`document.getElementById('b-bob').click()`);
  await shot('desktop-ab-preview');

  await setViewport(390, 844, true, 1, true);
  const prevM = await evaluate(`(() => { const de = document.documentElement; const bar = document.getElementById('bar').getBoundingClientRect(); const b1 = document.getElementById('b-classic').getBoundingClientRect(); const b2 = document.getElementById('b-bob').getBoundingClientRect(); return { sw: de.scrollWidth, vw: innerWidth, barW: +bar.width.toFixed(1), b1: { l: +b1.left.toFixed(1), r: +b1.right.toFixed(1), h: +b1.height.toFixed(1) }, b2: { l: +b2.left.toFixed(1), r: +b2.right.toFixed(1), h: +b2.height.toFixed(1) } }; })()`);
  check('A/B preview 390px: toolbar fits with equal-width 44px+ buttons and no overflow', prevM.sw <= prevM.vw + 1 && prevM.barW <= prevM.vw + 1 && prevM.b1.l >= 0 && prevM.b2.r <= prevM.vw + 1 && Math.abs(prevM.b1.h - prevM.b2.h) < 1 && prevM.b1.h >= 44, prevM);
  await shot('mobile390-ab-preview');

  // Fallback: with DecompressionStream unavailable, ?art=bob falls back to Classic art cleanly.
  await setViewport(1440, 900, false, 1, false);
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(window, 'DecompressionStream', { value: undefined, configurable: true });` });
  await open(bobUrl + '?art=bob');
  const fallback = await evaluate(`(() => { const s = window.__patchworkCove.getState(); const p = window.__patchworkCove.probePixels(); return { art: s.art, tris: s.tris, gl: s.gl, nonBlank: p.nonBlank }; })()`);
  check('fallback: missing DecompressionStream falls back to Classic art cleanly', fallback.art === 'classic' && fallback.tris === 12680 && fallback.gl && fallback.nonBlank > 0.5, fallback);
  results.fallback = fallback;

  // Compose labelled Classic-vs-Bob side-by-side stills for the companion post / artifacts.
  const compose = async (name, leftFile, rightFile, w, h, labelL, labelR, scale) => {
    const toUrl = (f) => 'data:image/png;base64,' + readFileSync(join(SHOTS, f + '.png')).toString('base64');
    const html = `<!doctype html><html><body style="margin:0;background:#101820;font:600 18px system-ui;color:#fff"><div style="display:flex;gap:12px;padding:14px"><figure style="margin:0"><img src="${toUrl(leftFile)}" style="width:${w * scale}px;height:${h * scale}px;display:block;border-radius:8px"><figcaption style="padding:8px 4px">${labelL}</figcaption></figure><figure style="margin:0"><img src="${toUrl(rightFile)}" style="width:${w * scale}px;height:${h * scale}px;display:block;border-radius:8px"><figcaption style="padding:8px 4px">${labelR}</figcaption></figure></div></body></html>`;
    await setViewport(Math.round(2 * w * scale + 44), Math.round(h * scale + 78), false, 1, false);
    await cdp.send('Page.navigate', { url: 'data:text/html;charset=utf-8,' + encodeURIComponent(html) });
    await sleep(500);
    await shot(name);
  };
  await compose('desktop-classic-vs-bob', 'desktop-classic', 'desktop-bob', 1440, 900, 'Old Classic · 60-second score challenge', 'New Bob edition · immediate win + Bob harbour art', 0.5);
  await compose('mobile390-classic-vs-bob', 'mobile390-classic', 'mobile390-bob', 390, 844, 'Old Classic · 390px', 'New Bob edition · 390px', 1);

  results.consoleErrors = curErrors;
  check('no console errors in final checks', curErrors.length === 0, curErrors);
  results.finishedAt = new Date().toISOString();
  writeFileSync(join(OUT, 'qa-results.json'), JSON.stringify(results, null, 2));
  console.log('QA', results.ok ? 'PASS' : 'FAIL', results.checks.filter((c) => c.ok).length + '/' + results.checks.length, 'checks; screenshots:', results.shots.map((s) => s.name).join(', '));
  cleanup();
  process.exit(results.ok ? 0 : 1);
}
main().catch((e) => { console.error(e); cleanup(); process.exit(1); });
