#!/usr/bin/env node
// Forward vs glance screenshots, draw-call count and preview toolbar bbox check (scratch milestone).
// Usage: node src/patchwork-cove/bob/forward-shot.mjs [--out .artifacts/forward-milestone] [--pkg .artifacts/forward-milestone/package]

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
const OUT = resolve(ROOT, arg('out', '.artifacts/forward-milestone'));
const PKG = resolve(ROOT, arg('pkg', '.artifacts/forward-milestone/package'));
const CLASSIC = existsSync(join(PKG, 'patchwork-cove-classic.html')) ? join(PKG, 'patchwork-cove-classic.html') : join(ROOT, '.artifacts/baseline/patchwork-cove.baseline.html');
const BOB = existsSync(join(PKG, 'patchwork-cove-bob.html')) ? join(PKG, 'patchwork-cove-bob.html') : join(ROOT, 'static/embeds/patchwork-cove.html');
const PREVIEW = join(PKG, 'patchwork-cove-ab-preview.html');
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
    profile = mkdtempSync(join(tmpdir(), 'pc-fwd-chrome-'));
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
  const results = { ok: true, checks: [], shots: [], consoleErrors: [], drawCalls: {}, hashes: {} };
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
  // Count draw calls + bufferSubData on every page (before game scripts run).
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { window.__dc = 0; window.__bu = 0; const P = WebGL2RenderingContext.prototype; const da = P.drawArrays, de = P.drawElements, bs = P.bufferSubData; P.drawArrays = function () { window.__dc++; return da.apply(this, arguments); }; P.drawElements = function () { window.__dc++; return de.apply(this, arguments); }; P.bufferSubData = function () { window.__bu++; return bs.apply(this, arguments); }; })();` });
  const evaluate = async (expr) => { const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '')); return r.result.value; };
  const setViewport = async (w, h, mobile, dpr, touch) => { await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile }); await cdp.send('Emulation.setTouchEmulationEnabled', touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false }); };
  const open = async (url) => { await cdp.send('Page.navigate', { url }); const dl = Date.now() + 12000; while (Date.now() < dl) { if (await evaluate(`!!(window.__patchworkCove && document.documentElement.dataset.gameReady === '1')`).catch(() => false)) break; await sleep(60); } await sleep(180); };
  const shot = async (name) => { await sleep(350); const s = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true }); const buf = Buffer.from(s.data, 'base64'); writeFileSync(join(OUT, name + '.png'), buf); results.shots.push(name); results.hashes[name] = createHash('sha256').update(buf).digest('hex'); return buf; };
  const pixelDiff = async (a, b) => {
    const html = `<!doctype html><html><body><script>window.__diff=null;const A=new Image(),B=new Image();let n=0;function go(){if(++n<2)return;const w=A.naturalWidth,h=A.naturalHeight,c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d');x.drawImage(A,0,0);const da=x.getImageData(0,0,w,h).data;x.clearRect(0,0,w,h);x.drawImage(B,0,0);const db=x.getImageData(0,0,w,h).data;let diff=0,max=0,sum=0;for(let i=0;i<da.length;i+=4){const d=Math.max(Math.abs(da[i]-db[i]),Math.abs(da[i+1]-db[i+1]),Math.abs(da[i+2]-db[i+2]));if(d){diff++;sum+=d;if(d>max)max=d;}}window.__diff={w,h,differingPixels:diff,totalPixels:w*h,maxChannelDiff:max,meanDiffOnDiffering:diff?+(sum/diff).toFixed(2):0};}A.onload=go;B.onload=go;A.src='/out/${a}.png';B.src='/out/${b}.png';</script></body></html>`;
    await cdp.send('Page.navigate', { url: `${base}/compose?html=${encodeURIComponent(html)}` });
    for (let i = 0; i < 40; i++) { const d = await evaluate('window.__diff').catch(() => null); if (d) return d; await sleep(100); }
    return null;
  };
  const pose = `(() => { const g = window.__patchworkCove; g.start(20270101); g.setInput({x: 0.12, y: 0.85, boost: false}); g.step(150); return g.getState(); })()`;
  const setTime = (t) => evaluate(`window.__patchworkCove.setArtTime(${t})`);

  // Draw calls: one manual frame classic vs bob (forward + glance).
  await setViewport(1440, 900, false, 1, false);
  await open(pathToFileURL(CLASSIC).href + '?seed=20270101');
  await evaluate(pose);
  await evaluate(`window.__dc = 0; window.__bu = 0; window.__patchworkCove.step(1);`);
  results.drawCalls.classic = await evaluate(`({ draws: window.__dc, bufferSubData: window.__bu, tris: window.__patchworkCove.getState().tris })`);
  await open(pathToFileURL(BOB).href + '?seed=20270101');
  await evaluate(pose);
  await setTime(0);
  await evaluate(`window.__dc = 0; window.__bu = 0; window.__patchworkCove.step(1);`);
  results.drawCalls.bobForward = await evaluate(`({ draws: window.__dc, bufferSubData: window.__bu, tris: window.__patchworkCove.getState().tris })`);
  await evaluate(`window.__dc = 0; window.__bu = 0; window.__patchworkCove.setArtTime(6.425);`);
  results.drawCalls.bobGlance = await evaluate(`({ draws: window.__dc, bufferSubData: window.__bu })`);
  await evaluate(`window.__dc = 0; window.__bu = 0; window.__patchworkCove.setArtTime(0);`);
  results.drawCalls.bobReturnForward = await evaluate(`({ draws: window.__dc, bufferSubData: window.__bu })`);
  check('draw calls: Bob forward equals classic (0 extra)', results.drawCalls.bobForward.draws === results.drawCalls.classic.draws, { classic: results.drawCalls.classic, bob: results.drawCalls.bobForward });
  check('draw calls: Bob glance still 1 boat draw (0 extra)', results.drawCalls.bobGlance.draws === results.drawCalls.classic.draws && results.drawCalls.bobGlance.bufferSubData === 1, results.drawCalls.bobGlance);
  check('glance returns cleanly to forward (bufferSubData restores rest once)', results.drawCalls.bobReturnForward.bufferSubData === 1 && results.drawCalls.bobReturnForward.draws === results.drawCalls.classic.draws, results.drawCalls.bobReturnForward);

  // Desktop 1440x900 forward / glance / forward-after (same pose).
  await setViewport(1440, 900, false, 1, false);
  await open(pathToFileURL(BOB).href + '?seed=20270101');
  const stD = await evaluate(pose);
  await setTime(0); const fwdD = await shot('desktop-forward');
  await setTime(6.425); await shot('desktop-glance');
  await setTime(0); const backD = await shot('desktop-forward-after');
  results.returnDiffDesktop = await pixelDiff('desktop-forward', 'desktop-forward-after');
  check('desktop: glance returns cleanly to forward (pixels match)', results.returnDiffDesktop && results.returnDiffDesktop.differingPixels <= Math.round(results.returnDiffDesktop.totalPixels * 0.0005), { diff: results.returnDiffDesktop, forward: results.hashes['desktop-forward'], after: results.hashes['desktop-forward-after'] });

  // Mobile 390x844 forward / glance / forward-after.
  await setViewport(390, 844, true, 1, true);
  await open(pathToFileURL(BOB).href + '?seed=20270101');
  const stM = await evaluate(pose);
  await setTime(0); const fwdM = await shot('mobile390-forward');
  await setTime(6.425); await shot('mobile390-glance');
  await setTime(0); const backM = await shot('mobile390-forward-after');
  results.returnDiffMobile = await pixelDiff('mobile390-forward', 'mobile390-forward-after');
  check('mobile390: glance returns cleanly to forward (pixels match)', results.returnDiffMobile && results.returnDiffMobile.differingPixels <= Math.round(results.returnDiffMobile.totalPixels * 0.0005), { diff: results.returnDiffMobile, forward: results.hashes['mobile390-forward'], after: results.hashes['mobile390-forward-after'] });
  check('same deterministic pose/time/score desktop vs mobile', stD.time === stM.time && stD.score === stM.score && JSON.stringify(stD.boat) === JSON.stringify(stM.boat), { boat: stD.boat, tris: stD.tris, art: stD.art });

  // 2x captures for detail crops.
  await setViewport(1440, 900, false, 2, false);
  await open(pathToFileURL(BOB).href + '?seed=20270101'); await evaluate(pose);
  await setTime(0); await shot('desktop-forward-2x');
  await setTime(6.425); await shot('desktop-glance-2x');
  await setViewport(390, 844, true, 2, true);
  await open(pathToFileURL(BOB).href + '?seed=20270101'); await evaluate(pose);
  await setTime(0); await shot('mobile390-forward-2x');
  await setTime(6.425); await shot('mobile390-glance-2x');

  // Loaded-state contrast check: real-time autopilot collects the red water bonus crate (#9) so the
  // camera follows and the red crate sits behind the royal-blue coat.
  const loadState = `(async () => {
    const g = window.__patchworkCove; g.start(20270101);
    const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    const t0 = performance.now();
    await new Promise((resolve) => {
      const iv = setInterval(() => {
        const s = g.getState();
        if (s.status !== 'running' || s.carried.ids.includes(9) || performance.now() - t0 > 12000) {
          clearInterval(iv); g.setInput({ x: 0, y: 0, boost: false }); resolve(); return;
        }
        const c = s.crates[9];
        const e = wrap(Math.atan2(c.x - s.boat.x, c.z - s.boat.z) - s.boat.heading);
        g.setInput({ x: Math.max(-1, Math.min(1, -e * 2.6)), y: 1, boost: false });
      }, 50);
    });
    await new Promise((r) => setTimeout(r, 500));
    g.setArtTime(0);
    const s = g.getState();
    return { status: s.status, time: +s.time.toFixed(2), carried: s.carried, score: s.score, bonusCarried: s.carried.ids.includes(9), tris: s.tris };
  })()`;
  await setViewport(1440, 900, false, 1, false);
  await open(pathToFileURL(BOB).href + '?seed=20270101');
  const loadD = await evaluate(loadState);
  await shot('desktop-loaded-bonus');
  check('loaded desktop: red bonus crate carried', loadD.bonusCarried && loadD.carried.count >= 1, loadD);
  await setViewport(390, 844, true, 1, true);
  await open(pathToFileURL(BOB).href + '?seed=20270101');
  const loadM = await evaluate(loadState);
  await shot('mobile390-loaded-bonus');
  check('loaded mobile390: red bonus crate carried', loadM.bonusCarried && loadM.carried.count >= 1, loadM);

  // Compose side-by-side + detail sheets.
  const compose = async (name, leftFile, rightFile, iw, ih, cx, cy, cw, ch, scale, labelL, labelR, full) => {
    const bg = (f) => full ? `width:${iw * scale}px;height:${ih * scale}px;background:url('/out/${f}.png') center/cover no-repeat;border-radius:8px` : `width:${cw * scale}px;height:${ch * scale}px;background:url('/out/${f}.png') -${cx * scale}px -${cy * scale}px / ${iw * scale}px ${ih * scale}px no-repeat;border-radius:8px`;
    const W = Math.round(2 * (full ? iw : cw) * scale + 44), H = Math.round((full ? ih : ch) * scale + 76);
    const html = `<!doctype html><html><body style="margin:0;background:#101820;font:600 16px system-ui;color:#fff"><div style="display:flex;gap:12px;padding:14px"><figure style="margin:0"><div style="${bg(leftFile)}"></div><figcaption style="padding:8px 4px">${labelL}</figcaption></figure><figure style="margin:0"><div style="${bg(rightFile)}"></div><figcaption style="padding:8px 4px">${labelR}</figcaption></figure></div></body></html>`;
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: `${base}/compose?html=${encodeURIComponent(html)}` });
    await sleep(450);
    const s = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    writeFileSync(join(OUT, name + '.png'), Buffer.from(s.data, 'base64')); results.shots.push(name);
  };
  await compose('desktop-forward-vs-glance-side-by-side', 'desktop-forward', 'desktop-glance', 1440, 900, 0, 0, 0, 0, 0.5, 'Forward (default) · 1440×900', 'Glance/wave · 1440×900', true);
  await compose('mobile390-forward-vs-glance-side-by-side', 'mobile390-forward', 'mobile390-glance', 390, 844, 0, 0, 0, 0, 1, 'Forward · 390×844', 'Glance/wave · 390×844', true);
  await compose('desktop-forward-detail', 'desktop-forward-2x', 'desktop-glance-2x', 2880, 1800, 1520, 480, 380, 380, 1.2, 'Forward detail', 'Glance/wave detail', false);
  await compose('mobile390-forward-detail', 'mobile390-forward-2x', 'mobile390-glance-2x', 780, 1688, 410, 540, 330, 330, 1.5, 'Forward detail · 390px', 'Glance/wave detail · 390px', false);
  await compose('desktop-loaded-bonus-detail', 'desktop-loaded-bonus', 'desktop-loaded-bonus', 1440, 900, 590, 390, 280, 300, 1.4, 'Loaded: royal-blue coat vs red bonus crate', 'Same frame (repeat)', false);
  await compose('mobile390-loaded-bonus-detail', 'mobile390-loaded-bonus', 'mobile390-loaded-bonus', 390, 844, 110, 395, 180, 220, 2, 'Loaded: blue coat vs red bonus crate · 390px', 'Same frame (repeat)', false);

  // Preview toolbar bounding-box check at 390px (scratch preview file).
  await setViewport(390, 844, true, 1, true);
  await cdp.send('Page.navigate', { url: pathToFileURL(PREVIEW).href });
  await sleep(1000);
  const tb = await evaluate(`(() => {
    const r = (el) => { const b = el.getBoundingClientRect(); return { l: +b.left.toFixed(1), r: +b.right.toFixed(1), t: +b.top.toFixed(1), b: +b.bottom.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }; };
    const bar = document.getElementById('bar'), bc = document.getElementById('b-classic'), bb = document.getElementById('b-bob'), seed = document.getElementById('seed'), fr = document.getElementById('game');
    return { vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth, bar: r(bar), barScrollW: bar.scrollWidth, barClientW: bar.clientWidth, classic: r(bc), bob: r(bb), seedDisplay: getComputedStyle(seed).display, seedVisible: seed.getBoundingClientRect().width > 0 && getComputedStyle(seed).display !== 'none', frame: r(fr), btnText: [bc.textContent.trim(), bb.textContent.trim()] };
  })()`);
  results.previewToolbar = tb;
  check('preview 390px: no horizontal overflow/clipping', tb.sw <= tb.vw && tb.barScrollW <= tb.barClientW, { vw: tb.vw, sw: tb.sw, barScrollW: tb.barScrollW, barClientW: tb.barClientW });
  check('preview 390px: seed detail hidden', tb.seedVisible === false && tb.seedDisplay === 'none', { display: tb.seedDisplay, visible: tb.seedVisible });
  check('preview 390px: Classic/Bob buttons equal width and fully inside viewport', Math.abs(tb.classic.w - tb.bob.w) <= 0.5 && tb.classic.l >= 0 && tb.bob.r <= tb.vw && tb.classic.r <= tb.bob.l && tb.classic.h >= 36 && tb.bob.h >= 36, { classic: tb.classic, bob: tb.bob });
  check('preview 390px: iframe fills viewport below 52px bar, no clipping', tb.frame.t === 52 && tb.frame.w === tb.vw && Math.abs(tb.frame.h - (tb.vh - 52)) <= 1 && tb.frame.b <= tb.vh + 1, tb.frame);
  check('no console errors', results.consoleErrors.length === 0, results.consoleErrors);

  writeFileSync(join(OUT, 'forward-results.json'), JSON.stringify(results, null, 2));
  console.log('Wrote', join(OUT, 'forward-results.json'), 'ok=', results.ok);
  cleanup();
  process.exit(results.ok ? 0 : 1);
}
main().catch((e) => { console.error('FWD_FAIL', e); cleanup(); process.exit(1); });
