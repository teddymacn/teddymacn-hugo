#!/usr/bin/env node
// Natural look-back milestone evidence: rest/mid/peak/look-only/return stills, motion strip,
// seeded timeline samples + reproducibility, pause/resume, draw calls, pixel-identical rest.
// Usage: node src/patchwork-cove/bob/natural-shot.mjs [--out .artifacts/natural-milestone] [--pkg .artifacts/natural-milestone/package]

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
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
const OUT = resolve(ROOT, arg('out', '.artifacts/natural-milestone'));
const PKG = resolve(ROOT, arg('pkg', '.artifacts/natural-milestone/package'));
const CLASSIC = existsSync(join(PKG, 'patchwork-cove-classic.html')) ? join(PKG, 'patchwork-cove-classic.html') : join(ROOT, '.artifacts/baseline/patchwork-cove.baseline.html');
const BOB = existsSync(join(PKG, 'patchwork-cove-bob.html')) ? join(PKG, 'patchwork-cove-bob.html') : join(ROOT, 'static/embeds/patchwork-cove.html');
const TEST_SEED = 20270101;
const BOB_URL = pathToFileURL(BOB).href + '?seed=20270101&animseed=' + TEST_SEED;
mkdirSync(OUT, { recursive: true });

let chrome = null, profile = null, ws = null, server = null;
function cleanup() { try { ws && ws.close(); } catch {} try { chrome && chrome.kill('SIGKILL'); } catch {} try { server && server.close(); } catch {} try { profile && rmSync(profile, { recursive: true, force: true }); } catch {} }
process.on('exit', cleanup);
function startServer() {
  return new Promise((res, rej) => {
    const srv = createServer((req, r) => {
      try {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (u.pathname === '/compose') { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return r.end(u.searchParams.get('html') || ''); }
        if (u.pathname.startsWith('/out/')) { const f = join(OUT, u.pathname.slice(5)); if (existsSync(f)) { r.writeHead(200, { 'content-type': 'image/png' }); return r.end(readFileSync(f)); } }
        r.writeHead(404); r.end('not found');
      } catch (e) { r.writeHead(500); r.end(String(e)); }
    });
    srv.on('error', rej); srv.listen(0, '127.0.0.1', () => res(srv));
  });
}
function launchChrome() {
  return new Promise((res, rej) => {
    profile = mkdtempSync(join(tmpdir(), 'pc-nat-chrome-'));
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
    this.ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id) { const p = this.pending.get(m.id); if (!p) return; this.pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } else if (m.method) { const l = this.handlers.get(m.method); if (l) for (const fn of l) fn(m.params || {}, m.sessionId); } });
  }
  send(method, params = {}) { const id = this.nextId++; return new Promise((res, rej) => { this.pending.set(id, { resolve: res, reject: rej }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  close() { try { this.ws.close(); } catch {} }
}

async function main() {
  const results = { ok: true, checks: [], shots: [], consoleErrors: [], hashes: {}, drawCalls: {}, timeline: {}, pauseResume: {}, returnToRest: {} };
  const check = (name, cond, detail) => { results.checks.push({ name, ok: !!cond, detail }); if (!cond) results.ok = false; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' ' + JSON.stringify(detail) : '')); };
  server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const bws = await launchChrome();
  const host = /^ws:\/\/([^/]+)\//.exec(bws)[1];
  const list = await (await fetch(`http://${host}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  const cdp = new CDP(page.webSocketDebuggerUrl); ws = cdp; await cdp.ready;
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable');
  cdp.on('Runtime.exceptionThrown', (p) => results.consoleErrors.push(p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception?.description || '')));
  cdp.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') results.consoleErrors.push(p.args.map((a) => a.value || a.description || '').join(' ')); });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { window.__dc = 0; window.__bu = 0; const P = WebGL2RenderingContext.prototype; const da = P.drawArrays, de = P.drawElements, bs = P.bufferSubData; P.drawArrays = function () { window.__dc++; return da.apply(this, arguments); }; P.drawElements = function () { window.__dc++; return de.apply(this, arguments); }; P.bufferSubData = function () { window.__bu++; return bs.apply(this, arguments); }; })();` });
  const evaluate = async (expr) => { const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value; };
  const setViewport = async (w, h, mobile, dpr, touch) => { await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile }); await cdp.send('Emulation.setTouchEmulationEnabled', touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false }); };
  const open = async (url) => { await cdp.send('Page.navigate', { url }); const dl = Date.now() + 12000; while (Date.now() < dl) { if (await evaluate(`!!(window.__patchworkCove && document.documentElement.dataset.gameReady === '1')`).catch(() => false)) break; await sleep(60); } await sleep(200); };
  const shot = async (name) => { await sleep(320); const s = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true }); const buf = Buffer.from(s.data, 'base64'); writeFileSync(join(OUT, name + '.png'), buf); results.shots.push(name); results.hashes[name] = createHash('sha256').update(buf).digest('hex'); return buf; };
  const pose = `(() => { const g = window.__patchworkCove; g.start(20270101); g.setInput({ x: 0.12, y: 0.85, boost: false }); g.step(150); if (g.setArtTime) g.setArtTime(0); return g.getState(); })()`;
  const setTime = (t) => evaluate(`window.__patchworkCove.setArtTime(${t})`);

  // ---- timeline samples + reproducibility ----
  await setViewport(1440, 900, false, 1, false);
  await open(BOB_URL);
  const tlTestA = await evaluate(`window.__patchworkCove.artTimeline(12)`);
  const tlTest20 = await evaluate(`window.__patchworkCove.artTimeline(20)`);
  await open(BOB_URL);
  const tlTestB = await evaluate(`window.__patchworkCove.artTimeline(12)`);
  await open(pathToFileURL(BOB).href + '?seed=20270101');
  const tlDefault = await evaluate(`window.__patchworkCove.artTimeline(12)`);
  await open(pathToFileURL(BOB).href + '?seed=20270101&animseed=424242');
  const tlOther = await evaluate(`window.__patchworkCove.artTimeline(12)`);
  const waveEv = tlTestA.find((e) => e.wave > 0);
  const lookEv = tlTestA.find((e) => e.wave === 0);
  const turnIn = (e) => (e.dur - e.pause) / 2;
  const times = {
    rest: 3.0,
    waveMid: +(waveEv.start + turnIn(waveEv) * 0.5).toFixed(3),
    wavePeak: +(waveEv.start + waveEv.dur * 0.5).toFixed(3),
    waveReturn: +(waveEv.start + waveEv.dur - turnIn(waveEv) * 0.5).toFixed(3),
    afterWave: +(waveEv.start + waveEv.dur + 0.5).toFixed(3),
    lookPeak: +(lookEv.start + lookEv.dur * 0.5).toFixed(3),
  };
  results.timeline = { testSeed: TEST_SEED, defaultSeed: 20270101, testSeedSample12: tlTestA, defaultSeedSample12: tlDefault, reproducibleSameSeed: JSON.stringify(tlTestA) === JSON.stringify(tlTestB), differsOtherSeed: JSON.stringify(tlTestA) !== JSON.stringify(tlOther), times, waveEvent: waveEv, lookOnlyEvent: lookEv };
  const allT = [...tlTest20];
  const stats = { sample20WaveCount: allT.filter((e) => e.wave > 0).length, sample20LookOnlyCount: allT.filter((e) => e.wave === 0).length, minGap: Math.min(...allT.map((e) => e.gap)), maxGap: Math.max(...allT.map((e) => e.gap)), minDur: Math.min(...allT.map((e) => e.dur)), maxDur: Math.max(...allT.map((e) => e.dur)), minPause: Math.min(...allT.map((e) => e.pause)), maxPause: Math.max(...allT.map((e) => e.pause)), minAmp: Math.min(...allT.map((e) => e.amp)), maxAmp: Math.max(...allT.map((e) => e.amp)), cycles: [...new Set(allT.map((e) => e.cycles))] };
  results.timeline.stats20 = stats;
  check('timeline: same animseed reproduces identical schedule', results.timeline.reproducibleSameSeed, { first: tlTestA[0], second: tlTestB[0] });
  check('timeline: different animseed changes schedule', results.timeline.differsOtherSeed, { other0: tlOther[0] });
  check('timeline: ranges 5-13s gaps, 1.5-2.4s dur, 0.2-0.4s pause, 0.85-1.10 amp, first event delayed', stats.minGap >= 5 && stats.maxGap <= 13 && stats.minDur >= 1.5 && stats.maxDur <= 2.4 && stats.minPause >= 0.2 && stats.maxPause <= 0.4 && stats.minAmp >= 0.85 && stats.maxAmp <= 1.1 && tlTestA[0].start >= 5 && stats.sample20WaveCount >= 10 && stats.sample20LookOnlyCount >= 4, stats);
  check('timeline: wave event and look-only event available in sample', !!waveEv && !!lookEv, { waveEv, lookEv });
  writeFileSync(join(OUT, 'timeline.json'), JSON.stringify(results.timeline, null, 2));

  // ---- draw calls + bufferSubData counts ----
  await open(pathToFileURL(CLASSIC).href + '?seed=20270101');
  await evaluate(pose);
  await evaluate(`window.__dc = 0; window.__bu = 0; window.__patchworkCove.step(1);`);
  results.drawCalls.classic = await evaluate(`({ draws: window.__dc, bufferSubData: window.__bu, tris: window.__patchworkCove.getState().tris })`);
  await open(BOB_URL);
  await evaluate(pose);
  await evaluate(`window.__dc = 0; window.__bu = 0; window.__patchworkCove.setArtTime(${times.rest});`);
  results.drawCalls.bobRest = await evaluate(`({ draws: window.__dc, bufferSubData: window.__bu, tris: window.__patchworkCove.getState().tris })`);
  await evaluate(`window.__dc = 0; window.__bu = 0; window.__patchworkCove.setArtTime(${times.waveMid});`);
  results.drawCalls.bobMid = await evaluate(`({ draws: window.__dc, bufferSubData: window.__bu })`);
  await evaluate(`window.__dc = 0; window.__bu = 0; window.__patchworkCove.setArtTime(${times.wavePeak});`);
  results.drawCalls.bobPeak = await evaluate(`({ draws: window.__dc, bufferSubData: window.__bu })`);
  await evaluate(`window.__dc = 0; window.__bu = 0; window.__patchworkCove.setArtTime(${times.afterWave});`);
  results.drawCalls.bobRestore = await evaluate(`({ draws: window.__dc, bufferSubData: window.__bu })`);
  await evaluate(`window.__dc = 0; window.__bu = 0; window.__patchworkCove.setArtTime(${times.afterWave + 0.5});`);
  results.drawCalls.bobRestAgain = await evaluate(`({ draws: window.__dc, bufferSubData: window.__bu })`);
  check('draw calls: 24 classic / 24 Bob at rest, mid-turn, peak, restore (0 extra)', results.drawCalls.classic.draws === 24 && results.drawCalls.bobRest.draws === 24 && results.drawCalls.bobMid.draws === 24 && results.drawCalls.bobPeak.draws === 24 && results.drawCalls.bobRestore.draws === 24, results.drawCalls);
  check('bufferSubData: 0 at rest, 1 mid-turn, 1 peak, 1 restore, 0 rest again', results.drawCalls.bobRest.bufferSubData === 0 && results.drawCalls.bobMid.bufferSubData === 1 && results.drawCalls.bobPeak.bufferSubData === 1 && results.drawCalls.bobRestore.bufferSubData === 1 && results.drawCalls.bobRestAgain.bufferSubData === 0, results.drawCalls);
  check('triangles: Bob 12,750 vs classic 12,680 (+0.55%)', results.drawCalls.bobRest.tris === 12750 && results.drawCalls.classic.tris === 12680, { classic: results.drawCalls.classic.tris, bob: results.drawCalls.bobRest.tris });

  // ---- stills + return-to-rest pixel identity (desktop + 390) ----
  const stillsFor = async (vp, prefix) => {
    await setViewport(vp.w, vp.h, vp.mobile, 1, vp.touch);
    await open(BOB_URL);
    const st = await evaluate(pose);
    await setTime(times.rest); const rest = await shot(`${prefix}-rest`);
    await setTime(times.waveMid); await shot(`${prefix}-mid-turn`);
    await setTime(times.wavePeak); await shot(`${prefix}-peak-wave`);
    await setTime(times.lookPeak); await shot(`${prefix}-look-only`);
    await setTime(times.waveReturn); await shot(`${prefix}-return`);
    await setTime(times.afterWave); const after = await shot(`${prefix}-rest-after`);
    return { rest, after, st };
  };
  const dStill = await stillsFor({ w: 1440, h: 900, mobile: false, touch: false }, 'desktop');
  const mStill = await stillsFor({ w: 390, h: 844, mobile: true, touch: true }, 'mobile390');
  results.returnToRest.desktop = { pixelIdentical: dStill.rest.equals(dStill.after), restHash: results.hashes['desktop-rest'], afterHash: results.hashes['desktop-rest-after'] };
  results.returnToRest.mobile390 = { pixelIdentical: mStill.rest.equals(mStill.after), restHash: results.hashes['mobile390-rest'], afterHash: results.hashes['mobile390-rest-after'] };
  check('desktop: return to rest is pixel-identical to neutral rest', results.returnToRest.desktop.pixelIdentical, results.returnToRest.desktop);
  check('mobile390: return to rest is pixel-identical to neutral rest', results.returnToRest.mobile390.pixelIdentical, results.returnToRest.mobile390);
  check('same deterministic pose/time/score desktop vs 390', dStill.st.time === mStill.st.time && dStill.st.score === mStill.st.score && JSON.stringify(dStill.st.boat) === JSON.stringify(mStill.st.boat), { boat: dStill.st.boat, tris: dStill.st.tris });

  // Seed/pose reproducibility across two loads (peak look screenshot hash).
  await setViewport(1440, 900, false, 1, false);
  await open(BOB_URL); await evaluate(pose); await setTime(times.wavePeak); const peakA = await shot('repro-peak-runA');
  await open(BOB_URL); await evaluate(pose); await setTime(times.wavePeak); const peakB = await shot('repro-peak-runB');
  check('pose reproducibility: same animseed + same time gives identical peak screenshot', peakA.equals(peakB), { a: results.hashes['repro-peak-runA'], b: results.hashes['repro-peak-runB'] });

  // 2x captures for detail crops.
  await setViewport(1440, 900, false, 2, false);
  await open(BOB_URL); await evaluate(pose);
  for (const [n, t] of [['rest', times.rest], ['mid-turn', times.waveMid], ['peak-wave', times.wavePeak], ['look-only', times.lookPeak]]) { await setTime(t); await shot(`desktop-${n}-2x`); }
  await setViewport(390, 844, true, 2, true);
  await open(BOB_URL); await evaluate(pose);
  for (const [n, t] of [['rest', times.rest], ['mid-turn', times.waveMid], ['peak-wave', times.wavePeak], ['look-only', times.lookPeak]]) { await setTime(t); await shot(`mobile390-${n}-2x`); }

  // ---- motion sequence frame strips ----
  const stripTimes = [0.12, 0.25, 0.38, 0.50, 0.62, 0.75, 0.88].map((u) => ({ u, t: +(waveEv.start + waveEv.dur * u).toFixed(3) }));
  const stripFrames = [{ label: 'rest', t: +(waveEv.start - 1).toFixed(3) }, ...stripTimes.map((x) => ({ label: `u=${x.u.toFixed(2)}`, t: x.t })), { label: 'rest after', t: +(waveEv.start + waveEv.dur + 0.5).toFixed(3) }];
  const stripCapture = async (vp, prefix, fw, fh) => {
    await setViewport(vp.w, vp.h, vp.mobile, 1, vp.touch);
    await open(BOB_URL); await evaluate(pose);
    const files = [];
    for (let i = 0; i < stripFrames.length; i++) {
      await setTime(stripFrames[i].t);
      const name = `strip-${prefix}-${i}`;
      await shot(name);
      files.push(name);
    }
    return files;
  };
  const dStripFiles = await stripCapture({ w: 1440, h: 900, mobile: false, touch: false }, 'desktop');
  const mStripFiles = await stripCapture({ w: 390, h: 844, mobile: true, touch: true }, 'mobile390');
  const composeStrip = async (name, files, fw, fh, thumbW, thumbH, cols) => {
    const cells = files.map((f, i) => `<figure style="margin:0"><img src="/out/${f}.png" style="width:${thumbW}px;height:${thumbH}px;display:block;border-radius:6px"><figcaption style="padding:6px 2px;font:600 13px system-ui;color:#e8f0f8">t=${stripFrames[i].t.toFixed(2)}s · ${stripFrames[i].label}</figcaption></figure>`).join('');
    const html = `<!doctype html><html><body style="margin:0;background:#101820"><div style="padding:14px;display:grid;grid-template-columns:repeat(${cols},${thumbW}px);gap:12px">${cells}</div></body></html>`;
    const rows = Math.ceil(files.length / cols);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: cols * thumbW + (cols + 1) * 12 + 16, height: rows * (thumbH + 34) + (rows + 1) * 12 + 16, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: `${base}/compose?html=${encodeURIComponent(html)}` });
    await sleep(700);
    const s = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    writeFileSync(join(OUT, name + '.png'), Buffer.from(s.data, 'base64')); results.shots.push(name);
  };
  await composeStrip('desktop-motion-strip', dStripFiles, 1440, 900, 460, 288, 3);
  await composeStrip('mobile390-motion-strip', mStripFiles, 390, 844, 260, 563, 3);

  // ---- zoomed boat-detail strips + official detail crops ----
  const stripCapture2x = async (vp, prefix) => {
    await setViewport(vp.w, vp.h, vp.mobile, 2, vp.touch);
    await open(BOB_URL); await evaluate(pose);
    const files = [];
    for (let i = 0; i < stripFrames.length; i++) {
      await setTime(stripFrames[i].t);
      const name = `strip2x-${prefix}-${i}`;
      await shot(name);
      files.push(name);
    }
    return files;
  };
  const dStrip2 = await stripCapture2x({ w: 1440, h: 900, mobile: false, touch: false }, 'desktop');
  const mStrip2 = await stripCapture2x({ w: 390, h: 844, mobile: true, touch: true }, 'mobile390');
  const composeZoomStrip = async (name, files, iw, ih, cx, cy, cw, ch, thumb, cols) => {
    const sc = thumb / cw;
    const cells = files.map((f, i) => `<figure style="margin:0"><div style="width:${thumb}px;height:${thumb}px;background:url('/out/${f}.png') -${cx * sc}px -${cy * sc}px / ${iw * sc}px ${ih * sc}px no-repeat;border-radius:6px"></div><figcaption style="padding:6px 2px;font:600 13px system-ui;color:#e8f0f8">t=${stripFrames[i].t.toFixed(2)}s · ${stripFrames[i].label}</figcaption></figure>`).join('');
    const html = `<!doctype html><html><body style="margin:0;background:#101820"><div style="padding:14px;display:grid;grid-template-columns:repeat(${cols},${thumb}px);gap:12px">${cells}</div></body></html>`;
    const rows = Math.ceil(files.length / cols);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: cols * thumb + (cols + 1) * 12 + 16, height: rows * (thumb + 34) + (rows + 1) * 12 + 16, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: `${base}/compose?html=${encodeURIComponent(html)}` });
    await sleep(700);
    const s = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    writeFileSync(join(OUT, name + '.png'), Buffer.from(s.data, 'base64')); results.shots.push(name);
  };
  await composeZoomStrip('desktop-motion-strip-zoom', dStrip2, 2880, 1800, 1540, 460, 440, 440, 300, 3);
  await composeZoomStrip('mobile390-motion-strip-zoom', mStrip2, 780, 1688, 400, 530, 340, 340, 280, 3);
  const composeDetail = async (name, file, iw, ih, cx, cy, cw, ch, scale) => {
    const W = Math.round(cw * scale), H = Math.round(ch * scale);
    const html = `<!doctype html><html><body style="margin:0;background:#0b1520"><div style="width:${W}px;height:${H}px;background:url('/out/${file}.png') -${cx * scale}px -${cy * scale}px / ${iw * scale}px ${ih * scale}px no-repeat"></div></body></html>`;
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: `${base}/compose?html=${encodeURIComponent(html)}` });
    await sleep(600);
    const s = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    writeFileSync(join(OUT, name + '.png'), Buffer.from(s.data, 'base64')); results.shots.push(name);
  };
  await composeDetail('desktop-peak-wave-detail', 'desktop-peak-wave-2x', 2880, 1800, 1540, 460, 440, 440, 1.4);
  await composeDetail('desktop-look-only-detail', 'desktop-look-only-2x', 2880, 1800, 1540, 460, 440, 440, 1.4);
  await composeDetail('mobile390-peak-wave-detail', 'mobile390-peak-wave-2x', 780, 1688, 400, 530, 340, 340, 1.55);
  await composeDetail('mobile390-look-only-detail', 'mobile390-look-only-2x', 780, 1688, 400, 530, 340, 340, 1.55);

  // ---- loaded red bonus-crate contrast (real-time autopilot) ----
  const loadState = `(async () => {
    const g = window.__patchworkCove; g.start(20270101);
    const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    const t0 = performance.now();
    await new Promise((resolve) => {
      const iv = setInterval(() => {
        const s = g.getState();
        if (s.status !== 'running' || s.carried.ids.includes(9) || performance.now() - t0 > 12000) { clearInterval(iv); g.setInput({ x: 0, y: 0, boost: false }); resolve(); return; }
        const c = s.crates[9];
        const e = wrap(Math.atan2(c.x - s.boat.x, c.z - s.boat.z) - s.boat.heading);
        g.setInput({ x: Math.max(-1, Math.min(1, -e * 2.6)), y: 1, boost: false });
      }, 50);
    });
    await new Promise((r) => setTimeout(r, 500));
    g.setArtTime(0);
    const s = g.getState();
    return { status: s.status, time: +s.time.toFixed(2), carried: s.carried, bonusCarried: s.carried.ids.includes(9), tris: s.tris };
  })()`;
  await setViewport(1440, 900, false, 1, false);
  await open(BOB_URL); const loadD = await evaluate(loadState); await shot('desktop-loaded-bonus');
  await setViewport(390, 844, true, 1, true);
  await open(BOB_URL); const loadM = await evaluate(loadState); await shot('mobile390-loaded-bonus');
  check('loaded desktop + 390: red bonus crate carried', loadD.bonusCarried && loadM.bonusCarried, { desktop: loadD, mobile: loadM });

  // ---- pause / resume through real browser ----
  await setViewport(1440, 900, false, 1, false);
  await open(BOB_URL);
  const animBeforeStart = await evaluate(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, animT: s.animT, animSeed: s.animSeed }; })()`);
  await sleep(500);
  const animStillBefore = await evaluate(`window.__patchworkCove.getState().animT`);
  check('animation idle before start (animT stays 0)', animBeforeStart.animT === 0 && animStillBefore === 0, { before: animBeforeStart.animT, after500ms: animStillBefore });
  await evaluate(`window.__patchworkCove.start(20270101)`);
  await sleep(350);
  await evaluate(`window.__patchworkCove.setArtTime(${times.waveMid})`);
  await sleep(120);
  const key = async (type, code, k, vk) => cdp.send('Input.dispatchKeyEvent', { type, code, key: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await key('keyDown', 'Escape', 'Escape', 27); await key('keyUp', 'Escape', 'Escape', 27);
  await sleep(120);
  const p0 = await evaluate(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, animT: s.animT }; })()`);
  await sleep(700);
  const p1 = await evaluate(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, animT: s.animT }; })()`);
  await key('keyDown', 'Escape', 'Escape', 27); await key('keyUp', 'Escape', 'Escape', 27);
  await sleep(450);
  const p2 = await evaluate(`(() => { const s = window.__patchworkCove.getState(); return { status: s.status, animT: s.animT }; })()`);
  results.pauseResume = { beforeStart: animBeforeStart, pausedAt: p0, afterPauseWait700ms: p1, afterResume450ms: p2 };
  check('pause mid-turn freezes visual timeline (animT unchanged while paused)', p0.status === 'paused' && p1.status === 'paused' && p0.animT === p1.animT, { pausedAt: p0, after700ms: p1 });
  check('resume continues from same phase without jump', p2.status === 'running' && p2.animT > p1.animT && p2.animT - p1.animT < 0.9, { paused: p1.animT, resumed: p2.animT, delta: +(p2.animT - p1.animT).toFixed(3) });

  check('no console errors', results.consoleErrors.length === 0, results.consoleErrors);
  writeFileSync(join(OUT, 'natural-results.json'), JSON.stringify(results, null, 2));
  console.log('Wrote', join(OUT, 'natural-results.json'), 'ok=', results.ok);
  cleanup();
  process.exit(results.ok ? 0 : 1);
}
main().catch((e) => { console.error('NAT_FAIL', e); cleanup(); process.exit(1); });
