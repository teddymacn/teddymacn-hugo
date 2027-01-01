#!/usr/bin/env node
// Frame-timing A/B: classic vs Bob art under the same Chrome headless SwiftShader settings.
// Software-rendered desktop emulation only — not physical-mobile FPS.
// Usage: node src/patchwork-cove/bob/perf.mjs [--out <json>] [--runs 3] [--ms 2500]

import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(DIR, '../../..');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function arg(name, fallback) {
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
}
const OUT = resolve(arg('out', join(ROOT, '.artifacts/final/perf.json')));
const RUNS = Number(arg('runs', 3));
const MS = Number(arg('ms', 2500));
const CLASSIC = existsSync(join(ROOT, '.artifacts/final/patchwork-cove-classic.html')) ? join(ROOT, '.artifacts/final/patchwork-cove-classic.html') : join(ROOT, '.artifacts/baseline/patchwork-cove.baseline.html');
const BOB = existsSync(join(ROOT, '.artifacts/final/patchwork-cove-bob.html')) ? join(ROOT, '.artifacts/final/patchwork-cove-bob.html') : join(ROOT, 'static/embeds/patchwork-cove.html');

let chrome = null, profile = null, ws = null;
function cleanup() {
  try { ws && ws.close(); } catch {}
  try { chrome && chrome.kill('SIGKILL'); } catch {}
  try { profile && rmSync(profile, { recursive: true, force: true }); } catch {}
}
process.on('exit', cleanup);

function launchChrome() {
  return new Promise((res, rej) => {
    profile = mkdtempSync(join(tmpdir(), 'pc-perf-chrome-'));
    chrome = spawn(CHROME, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => rej(new Error('Chrome start timeout: ' + err.slice(0, 400))), 25000);
    chrome.stderr.on('data', (c) => { err += c; const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(err); if (m) { clearTimeout(timer); res(m[1]); } });
    chrome.on('exit', (c) => { clearTimeout(timer); rej(new Error('Chrome exited ' + c)); });
  });
}
class CDP {
  constructor(url) {
    this.nextId = 1; this.pending = new Map();
    this.ws = new WebSocket(url);
    this.ready = new Promise((res, rej) => { this.ws.addEventListener('open', () => res()); this.ws.addEventListener('error', (e) => rej(new Error(String(e.message || e)))); });
    this.ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id) { const p = this.pending.get(m.id); if (!p) return; this.pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } });
  }
  send(method, params = {}) { const id = this.nextId++; return new Promise((res, rej) => { this.pending.set(id, { resolve: res, reject: rej }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  close() { try { this.ws.close(); } catch {} }
}
function stats(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))];
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  return {
    frames: s.length,
    medianMs: +q(0.5).toFixed(2),
    meanMs: +mean.toFixed(2),
    p95Ms: +q(0.95).toFixed(2),
    minMs: +s[0].toFixed(2),
    maxMs: +s[s.length - 1].toFixed(2),
    fpsFromMean: +(1000 / mean).toFixed(1),
  };
}

async function main() {
  const bws = await launchChrome();
  const host = /^ws:\/\/([^/]+)\//.exec(bws)[1];
  const list = await (await fetch(`http://${host}/json/list`)).json();
  const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  const cdp = new CDP(page.webSocketDebuggerUrl); ws = cdp; await cdp.ready;
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
  const evaluate = async (expr) => { const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value; };
  const version = await cdp.send('Browser.getVersion');
  const configs = [
    { name: 'desktop-1440x900', w: 1440, h: 900, mobile: false, touch: false, dpr: 1 },
    { name: 'mobile-390x844', w: 390, h: 844, mobile: true, touch: true, dpr: 1 },
  ];
  const variants = [
    { name: 'classic', url: pathToFileURL(CLASSIC).href, expectArt: 'classic' },
    { name: 'bob', url: pathToFileURL(BOB).href, expectArt: 'bob' },
    { name: 'bobActive', url: pathToFileURL(BOB).href, expectArt: 'bob', active: true },
  ];
  const results = { meta: { chrome: version.product, userAgent: version.userAgent, renderer: 'Chrome headless --use-angle=swiftshader (software WebGL2, desktop emulation)', runs: RUNS, measureMs: MS, note: 'Software-rendered desktop emulation; not physical-mobile FPS. rAF interval statistics while the real-time game loop runs.' }, configs: {} };
  for (const cfg of configs) {
    results.configs[cfg.name] = { viewport: { width: cfg.w, height: cfg.h, dpr: cfg.dpr, mobile: cfg.mobile, touch: cfg.touch }, variants: {} };
    for (const v of variants) {
      const runStats = [], rawAll = [];
      let stateInfo = null;
      for (let r = 0; r < RUNS; r++) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: cfg.w, height: cfg.h, deviceScaleFactor: cfg.dpr, mobile: cfg.mobile });
        await cdp.send('Emulation.setTouchEmulationEnabled', cfg.touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
        await cdp.send('Page.navigate', { url: v.url + '?seed=20270101' });
        const deadline = Date.now() + 12000;
        let ready = false;
        while (Date.now() < deadline) { ready = await evaluate(`!!(window.__patchworkCove && document.documentElement.dataset.gameReady === '1')`).catch(() => false); if (ready) break; await sleep(50); }
        if (!ready) throw new Error(`not ready: ${v.name} ${cfg.name}`);
        await evaluate(`window.__patchworkCove.start(20270101); true`);
        await sleep(700);
        let activeWindow = null;
        if (v.active) {
          activeWindow = await evaluate(`(() => { const g = window.__patchworkCove; const ev = g.artTimeline(12).find((e) => e.wave > 0); const t = +(ev.start + 0.2).toFixed(3); g.setArtTime(t); return { start: t, dur: ev.dur, note: 'measurement starts ~0.2s into first wave event (look-back/wave active for ~' + Math.max(0, ev.dur - 0.2).toFixed(2) + 's of the 2.5s window)' }; })()`);
        }
        const deltas = await evaluate(`new Promise((resolve) => { const out = []; let last = performance.now(); const t0 = last; function tick(now) { out.push(now - last); last = now; if (now - t0 < ${MS}) requestAnimationFrame(tick); else resolve(out); } requestAnimationFrame(tick); })`);
        const st = await evaluate(`(() => { const s = window.__patchworkCove.getState(); return { art: s.art, tris: s.tris, status: s.status, time: +s.time.toFixed(2) }; })()`);
        stateInfo = st;
        if (v.expectArt === 'classic' ? (st.art !== undefined && st.art !== 'classic') : st.art !== v.expectArt) throw new Error(`art mismatch: expected ${v.expectArt} got ${st.art}`);
        const clean = deltas.slice(2).filter((x) => Number.isFinite(x) && x > 0);
        runStats.push(stats(clean));
        rawAll.push(...clean);
        if (activeWindow) results._lastActiveWindow = activeWindow;
      }
      results.configs[cfg.name].variants[v.name] = { state: stateInfo, ...(v.active ? { activeWindow: results._lastActiveWindow } : {}), aggregate: stats(rawAll), runs: runStats };
      console.log(cfg.name, v.name, JSON.stringify(results.configs[cfg.name].variants[v.name].aggregate), 'tris', stateInfo.tris);
    }
  }
  delete results._lastActiveWindow;
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(results, null, 2));
  console.log('Wrote', OUT);
  cleanup();
  process.exit(0);
}
main().catch((e) => { console.error('PERF_FAIL', e); cleanup(); process.exit(1); });
