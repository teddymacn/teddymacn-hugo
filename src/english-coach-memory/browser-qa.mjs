#!/usr/bin/env node
// Browser QA for the two interactive comic-strip English-coach demos.
// Uses local Chrome via CDP (no external dependencies). No network calls from the widgets.
// Usage: node src/english-coach-memory/browser-qa.mjs [--out <dir>] [--chrome <path>] [--timeout-ms <n>]

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '../..');
const EMBED_DIR = join(REPO_ROOT, 'static/embeds');
const DEFAULT_OUT = join(tmpdir(), 'english-coach-memory-qa');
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
const TIMEOUT_MS = Number(arg('timeout-ms', 180000));
const START = Date.now();
mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { name: 'desktop-1440', width: 1440, height: 900, mobile: false },
  { name: 'mobile-390', width: 390, height: 844, mobile: true },
  { name: 'mobile-320', width: 320, height: 640, mobile: true },
];
const THEMES = ['light', 'dark'];
const MIME = { '.html': 'text/html; charset=utf-8' };

let chrome = null;
let server = null;
let profile = null;
let ws = null;
let finished = false;

function cleanup() {
  if (finished) return;
  finished = true;
  try { ws && ws.close(); } catch {}
  try { chrome && chrome.kill('SIGKILL'); } catch {}
  try { server && server.close(); } catch {}
  try { profile && rmSync(profile, { recursive: true, force: true }); } catch {}
}

function fail(message) {
  cleanup();
  console.error('QA_FAIL:', message);
  process.exit(1);
}

setTimeout(() => fail(`timeout after ${TIMEOUT_MS}ms`), TIMEOUT_MS).unref();

function startServer() {
  return new Promise((resolveP, rejectP) => {
    const srv = createServer((req, res) => {
      try {
        const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
        const file = join(EMBED_DIR, pathname.replace(/^\/+/, ''));
        if (!file.startsWith(EMBED_DIR) || !existsSync(file) || !statSync(file).isFile()) {
          res.writeHead(404);
          return res.end('not found');
        }
        const data = readFileSync(file);
        res.writeHead(200, {
          'content-type': MIME[extname(file)] || 'application/octet-stream',
          'content-length': data.length,
          'cache-control': 'no-store',
        });
        res.end(data);
      } catch (e) {
        res.writeHead(500);
        res.end(String(e));
      }
    });
    srv.on('error', rejectP);
    srv.listen(0, '127.0.0.1', () => resolveP(srv));
  });
}

function launchChrome() {
  return new Promise((resolveP, rejectP) => {
    profile = mkdtempSync(join(tmpdir(), 'ecm-qa-chrome-'));
    chrome = spawn(
      CHROME,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--hide-scrollbars',
        '--remote-debugging-port=0',
        `--user-data-dir=${profile}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let stderr = '';
    const timer = setTimeout(() => rejectP(new Error(`Chrome did not start: ${stderr.slice(0, 400)}`)), 20000);
    chrome.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr);
      if (m) {
        clearTimeout(timer);
        resolveP(m[1]);
      }
    });
    chrome.on('exit', (code) => {
      clearTimeout(timer);
      rejectP(new Error(`Chrome exited early with code ${code}: ${stderr.slice(0, 400)}`));
    });
  });
}

class CDP {
  constructor(url) {
    this.nextId = 1;
    this.pending = new Map();
    this.events = new Map();
    this.ws = new WebSocket(url);
    this.ready = new Promise((resolveP, rejectP) => {
      this.ws.addEventListener('open', () => resolveP());
      this.ws.addEventListener('error', (e) => rejectP(new Error(`WS error: ${e.message || e}`)));
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else p.resolve(msg.result);
      } else if (msg.method) {
        const list = this.events.get(msg.method);
        if (list) for (const fn of list) fn(msg.params || {});
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolveP, rejectP) => {
      this.pending.set(id, { resolve: resolveP, reject: rejectP });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) {
    if (!this.events.has(method)) this.events.set(method, []);
    this.events.get(method).push(fn);
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

async function getPageWsUrl(browserWsUrl) {
  const m = /^ws:\/\/([^/]+)\//.exec(browserWsUrl);
  if (!m) throw new Error(`Unexpected browser WS URL: ${browserWsUrl}`);
  const host = m[1];
  const res = await fetch(`http://${host}/json/list`);
  const targets = await res.json();
  const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!page) throw new Error('No page target found');
  return page.webSocketDebuggerUrl;
}

async function main() {
  if (!existsSync(CHROME)) throw new Error(`Chrome not found at ${CHROME}`);
  for (const file of ['english-coach-memory-compare.html', 'english-coach-memory-lifecycle.html']) {
    if (!existsSync(join(EMBED_DIR, file))) throw new Error(`Missing built embed ${file}; run node src/english-coach-memory/build.mjs`);
  }
  server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browserWsUrl = await launchChrome();
  const pageWsUrl = await getPageWsUrl(browserWsUrl);
  const cdp = new CDP(pageWsUrl);
  ws = cdp;
  await cdp.ready;

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Log.enable');

  let current = { consoleErrors: [], requests: [], failed: [] };
  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') current.consoleErrors.push(p.args.map((a) => a.value || a.description || '').join(' '));
  });
  cdp.on('Runtime.exceptionThrown', (p) => {
    current.consoleErrors.push(p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception?.description || ''));
  });
  cdp.on('Log.entryAdded', (p) => {
    if (p.entry && p.entry.level === 'error') current.consoleErrors.push(p.entry.text);
  });
  cdp.on('Network.requestWillBeSent', (p) => {
    current.requests.push(p.request.url);
  });
  cdp.on('Network.loadingFailed', (p) => {
    current.failed.push(`${p.errorText} ${p.type || ''}`);
  });

  async function evaluate(expression) {
    const res = await cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval exception: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}`);
    }
    return res.result.value;
  }

  async function openPage(url, vp, theme, reducedMotion = false) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: vp.width,
      height: vp.height,
      deviceScaleFactor: 1,
      mobile: vp.mobile,
    });
    const features = [{ name: 'prefers-color-scheme', value: theme }];
    if (reducedMotion) features.push({ name: 'prefers-reduced-motion', value: 'reduce' });
    await cdp.send('Emulation.setEmulatedMedia', { features });
    current = { consoleErrors: [], requests: [], failed: [], pageUrl: url };
    await cdp.send('Page.navigate', { url });
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const ready = await evaluate(
        `(() => document.readyState === 'complete' && document.documentElement.dataset.widgetReady === '1')()`,
      ).catch(() => false);
      if (ready) break;
      await sleep(40);
    }
    await sleep(120);
    const ok = await evaluate(`document.documentElement.dataset.widgetReady === '1'`);
    if (!ok) throw new Error(`Widget not ready at ${url}`);
  }

  async function assertClean(label) {
    const errors = [...current.consoleErrors];
    const failed = [...current.failed];
    const extraRequests = current.requests.filter((u) => u !== current.pageUrl && !u.startsWith('data:'));
    if (errors.length) throw new Error(`${label}: console errors: ${errors.join(' | ')}`);
    if (failed.length) throw new Error(`${label}: failed requests: ${failed.join(' | ')}`);
    if (extraRequests.length) throw new Error(`${label}: unexpected network requests: ${extraRequests.join(' | ')}`);
  }

  async function checkOverflow(label) {
    const res = await evaluate(`(() => {
      const vw = window.innerWidth;
      const de = document.documentElement;
      const body = document.body;
      const offenders = [];
      for (const el of document.querySelectorAll('body *')) {
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.right > vw + 1 || r.left < -1)) {
          offenders.push({
            tag: el.tagName,
            cls: typeof el.className === 'string' ? el.className.slice(0, 48) : '',
            left: Math.round(r.left),
            right: Math.round(r.right),
          });
          if (offenders.length >= 6) break;
        }
      }
      return { innerWidth: vw, docScrollWidth: de.scrollWidth, bodyScrollWidth: body.scrollWidth, offenders };
    })()`);
    if (res.docScrollWidth > res.innerWidth + 1 || res.bodyScrollWidth > res.innerWidth + 1 || res.offenders.length) {
      throw new Error(`${label}: horizontal overflow ${JSON.stringify(res)}`);
    }
    return res;
  }

  async function screenshot(name) {
    await sleep(550);
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const file = join(OUT, `${name}.png`);
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    return file;
  }

  const results = { startedAt: new Date().toISOString(), out: OUT, checks: [], screenshots: [] };
  const compareUrl = `${base}/english-coach-memory-compare.html`;
  const lifecycleUrl = `${base}/english-coach-memory-lifecycle.html`;
  const bgByWidgetTheme = { compare: {}, lifecycle: {} };

  for (const widget of [
    { id: 'compare', url: compareUrl },
    { id: 'lifecycle', url: lifecycleUrl },
  ]) {
    for (const theme of THEMES) {
      for (const vp of VIEWPORTS) {
        const label = `${widget.id}/${vp.name}/${theme}`;
        await openPage(widget.url, vp, theme);

        const baseInfo = await evaluate(`(() => {
          const text = document.body.textContent;
          const visible = document.body.innerText;
          const bg = getComputedStyle(document.body).backgroundColor;
          const vh = window.innerHeight;
          const rect = (sel) => {
            const el = document.querySelector(sel);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { top: r.top, bottom: r.bottom, height: r.height, width: r.width };
          };
          const details = [...document.querySelectorAll('details')];
          const activeScenes = [...document.querySelectorAll('[data-comic-scene]')].filter((s) => !s.hidden);
          return {
            bg,
            hasSimLabel: /Deterministic simulation/i.test(visible),
            hasTokenizerLabel: /estimate, not a tokenizer/i.test(text),
            title: document.querySelector('h1') ? document.querySelector('h1').textContent : '',
            vh,
            strip: rect('#comic-strip'),
            nextBtn: rect('#story-next'),
            activeScenes: activeScenes.map((s) => s.dataset.comicScene),
            detailsCount: details.length,
            detailsOpen: details.filter((d) => d.open).length,
            detailsClosed: details.every((d) => !d.open),
            svgChars: document.querySelectorAll('svg.char-svg').length,
            minaChars: document.querySelectorAll('svg.char-mina').length,
            robotChars: document.querySelectorAll('svg.char-robot').length,
            visibleText: visible,
            nextLabel: document.getElementById('story-next') ? document.getElementById('story-next').textContent.trim() : '',
            replayExists: !!document.getElementById('story-replay'),
          };
        })()`);

        if (!baseInfo.hasSimLabel) throw new Error(`${label}: missing deterministic simulation label`);
        if (!baseInfo.hasTokenizerLabel) throw new Error(`${label}: missing token estimate label`);
        if (!baseInfo.detailsClosed) throw new Error(`${label}: details should be collapsed by default (${baseInfo.detailsOpen}/${baseInfo.detailsCount})`);
        if (baseInfo.activeScenes.join(',') !== '1') throw new Error(`${label}: scene 1 should be active by default, got ${baseInfo.activeScenes.join(',')}`);
        if (baseInfo.svgChars < 2 || baseInfo.minaChars < 1 || baseInfo.robotChars < 1) {
          throw new Error(`${label}: expected learner and robot character SVGs`);
        }
        if (baseInfo.nextLabel !== 'Next scene' || !baseInfo.replayExists) throw new Error(`${label}: missing Next/Replay controls`);
        if (!baseInfo.strip || baseInfo.strip.top >= baseInfo.vh - 100) {
          throw new Error(`${label}: comic strip starts too low (${baseInfo.strip ? Math.round(baseInfo.strip.top) : 'missing'}px of ${baseInfo.vh}px)`);
        }
        if (!baseInfo.nextBtn || baseInfo.nextBtn.bottom > baseInfo.vh) {
          throw new Error(`${label}: primary Next/Play button not on first screen (${baseInfo.nextBtn ? Math.round(baseInfo.nextBtn.bottom) : 'missing'}px of ${baseInfo.vh}px)`);
        }
        bgByWidgetTheme[widget.id][theme] = baseInfo.bg;
        await checkOverflow(`${label}/initial`);

        if (widget.id === 'compare') {
          if (!/How does the coach remember\?/.test(baseInfo.title)) throw new Error(`${label}: unexpected strip 1 title: ${baseInfo.title}`);
          if (!/I am knowing the answer/.test(baseInfo.visibleText) || !/We say/.test(baseInfo.visibleText)) {
            throw new Error(`${label}: scene 1 dialogue missing`);
          }
          if (!/Deterministic simulation/i.test(baseInfo.visibleText)) throw new Error(`${label}: simulated label missing`);

          // Scene 1 -> 2 -> 3
          const s2 = await evaluate(`(() => {
            document.getElementById('story-next').click();
            const active = [...document.querySelectorAll('[data-comic-scene]')].filter((s) => !s.hidden).map((s) => s.dataset.comicScene);
            const caption = document.querySelector('[data-comic-scene="2"] .comic-caption').textContent;
            const notebook = document.querySelector('[data-comic-scene="2"] .notebook');
            const notebookLines = notebook ? [...notebook.querySelectorAll(':scope > span:not(.notebook-meta)')] : [];
            const nbRect = notebook ? notebook.getBoundingClientRect() : null;
            return {
              active,
              caption,
              bubbles: document.querySelectorAll('[data-comic-scene="2"] .bubble-mini').length,
              notebook: !!notebook,
              notebookText: notebook ? notebook.textContent : '',
              notebookLines: notebookLines.length,
              visibleNotebookLines: notebookLines.filter((l) => { const r = l.getBoundingClientRect(); return r.width > 20 && r.height > 4; }).length,
              notebookHeight: nbRect ? nbRect.height : 0,
              memoryCards: document.querySelectorAll('[data-comic-scene="2"] .memory-card-mini').length,
              counter: document.getElementById('scene-counter').textContent,
            };
          })()`);
          if (s2.active.join(',') !== '2' || !/Scene 2 · A week passes/.test(s2.caption)) throw new Error(`${label}: scene 2 did not activate`);
          if (s2.bubbles < 3 || !s2.notebook || s2.memoryCards < 3) throw new Error(`${label}: scene 2 storage visuals missing`);
          if (s2.notebookLines < 3 || s2.visibleNotebookLines !== s2.notebookLines || s2.notebookHeight < 40 || !/summary version 2/.test(s2.notebookText)) {
            throw new Error(`${label}: scene 2 notebook summary not visibly readable: ${JSON.stringify(s2)}`);
          }
          if (!/Scene 2 of 3/.test(s2.counter)) throw new Error(`${label}: scene counter wrong`);
          await checkOverflow(`${label}/scene2`);

          const s3 = await evaluate(`(() => {
            document.getElementById('story-next').click();
            const active = [...document.querySelectorAll('[data-comic-scene]')].filter((s) => !s.hidden).map((s) => s.dataset.comicScene);
            const nextLabel = document.getElementById('story-next').textContent.trim();
            const meters = [...document.querySelectorAll('[data-comic-scene="3"] [data-token-meter]')].map((m) => ({
              id: m.dataset.tokenMeter,
              chars: Number(m.dataset.chars),
              pct: Number(m.dataset.pct),
              text: m.textContent,
              fillWidth: m.querySelector('.token-bar-fill').style.width,
            }));
            const trades = Object.fromEntries([...document.querySelectorAll('[data-comic-scene="3"] [data-tradeoff]')].map((el) => [el.dataset.tradeoff, el.textContent]));
            const whys = Object.fromEntries([...document.querySelectorAll('[data-comic-scene="3"] [data-why]')].map((el) => [el.dataset.why, el.textContent]));
            const recalls = [...document.querySelectorAll('[data-comic-scene="3"] .recall-bubble')].map((el) => el.textContent);
            const chips = [...document.querySelectorAll('[data-comic-scene="3"] .recall-panel')].map((p) => ({
              present: p.querySelectorAll('.chip-present').length,
              missing: p.querySelectorAll('.chip-missing').length,
              stackItems: p.querySelectorAll('.read-stack > *').length,
            }));
            const nomem = document.querySelector('[data-comic-scene="3"] .nomem-strip');
            const stack = document.querySelector('[data-recall-strategy="summary"] .read-stack-summary');
            const notebook = stack ? stack.querySelector('.stack-notebook') : null;
            const notebookLines = stack ? [...stack.querySelectorAll('.notebook-line')] : [];
            const nbRect = notebook ? notebook.getBoundingClientRect() : null;
            const lineRects = notebookLines.map((l) => l.getBoundingClientRect());
            const nbStyle = notebook ? getComputedStyle(notebook) : null;
            const lineStyle = notebookLines[0] ? getComputedStyle(notebookLines[0]) : null;
            const summaryStack = stack ? {
              text: stack.textContent,
              lineCount: notebookLines.length,
              visibleLines: lineRects.filter((r) => r.width > 20 && r.height > 4).length,
              notebookHeight: nbRect ? nbRect.height : 0,
              notebookWidth: nbRect ? nbRect.width : 0,
              notebookBg: nbStyle ? nbStyle.backgroundColor : '',
              lineColor: lineStyle ? lineStyle.color : '',
              opacity: getComputedStyle(stack).opacity,
            } : null;
            return { active, nextLabel, meters, trades, whys, recalls, chips, nomemText: nomem ? nomem.textContent : '', nomemChars: nomem ? Number(nomem.dataset.chars) : 0, summaryStack };
          })()`);
          if (s3.active.join(',') !== '3' || s3.nextLabel !== 'Start next lesson') throw new Error(`${label}: scene 3/Start next lesson missing: ${JSON.stringify(s3)}`);
          if (s3.meters.length !== 3) throw new Error(`${label}: expected 3 token meters`);
          const byMeter = Object.fromEntries(s3.meters.map((m) => [m.id, m]));
          if (byMeter.replay.chars !== 996 || byMeter.summary.chars !== 743 || byMeter.selective.chars !== 1718) {
            throw new Error(`${label}: measured scene-3 chars wrong: ${JSON.stringify(s3.meters.map((m) => [m.id, m.chars]))}`);
          }
          const maxChars = Math.max(...s3.meters.map((m) => m.chars));
          for (const m of s3.meters) {
            const expectedPct = Math.round((m.chars / maxChars) * 1000) / 10;
            if (Math.abs(m.pct - expectedPct) > 0.01) throw new Error(`${label}: token meter ${m.id} pct ${m.pct} != ${expectedPct}`);
            if (m.fillWidth !== `${m.pct}%`) throw new Error(`${label}: token meter ${m.id} width ${m.fillWidth} != ${m.pct}%`);
            if (!/estimate, not a tokenizer/.test(m.text)) throw new Error(`${label}: token meter ${m.id} missing estimate label`);
          }
          if (s3.nomemChars !== 233 || !/No memory \(reference\)/.test(s3.nomemText) || !/~59 tokens/.test(s3.nomemText)) {
            throw new Error(`${label}: no-memory reference strip wrong: ${s3.nomemText}`);
          }
          for (const t of s3.meters) {
            const trade = s3.trades[t.id];
            if (!trade || !trade.includes(`${t.chars} chars`)) throw new Error(`${label}: trade-off for ${t.id} missing ${t.chars} chars`);
            if (!s3.whys[t.id] || !s3.whys[t.id].includes(`${t.chars}`) || !/chars/.test(s3.whys[t.id])) throw new Error(`${label}: why caption for ${t.id} missing ${t.chars} chars`);
          }
          if (!/Largest prompt in this fixture/.test(s3.trades.selective) || !/larger than Full replay/.test(s3.trades.selective) || !/metadata and evidence make it larger than raw replay/.test(s3.trades.selective)) {
            throw new Error(`${label}: selective trade-off not computed as largest/larger than replay: ${s3.trades.selective}`);
          }
          if (!/smaller than .*Full replay/.test(s3.trades.summary)) throw new Error(`${label}: summary trade-off not computed as smaller: ${s3.trades.summary}`);
          if (!s3.recalls.every((r) => /am knowing/.test(r) && /is wanting/.test(r))) throw new Error(`${label}: coach recall bubbles missing mistakes`);
          if (!s3.chips.every((c) => c.present === 5 && c.missing === 0 && c.stackItems >= 1)) throw new Error(`${label}: fact chips/read stacks missing: ${JSON.stringify(s3.chips)}`);
          const ss = s3.summaryStack;
          if (!ss) throw new Error(`${label}: rolling-summary read stack missing`);
          if (ss.lineCount < 2 || ss.visibleLines !== ss.lineCount) throw new Error(`${label}: rolling-summary read stack notebook lines not visible: ${JSON.stringify(ss)}`);
          if (ss.notebookHeight < 30 || ss.notebookWidth < 60) throw new Error(`${label}: rolling-summary notebook box too small/empty: ${JSON.stringify(ss)}`);
          if (!/short notebook summary/.test(ss.text) || !/version 2/.test(ss.text) || !/Goal:/.test(ss.text) || !/am knowing/.test(ss.text) || !/is wanting/.test(ss.text)) {
            throw new Error(`${label}: rolling-summary notebook text missing: ${ss.text}`);
          }
          if (/(rgba\(0, 0, 0, 0\)|transparent)/.test(ss.notebookBg) || /(rgba\(0, 0, 0, 0\)|transparent)/.test(ss.lineColor) || Number(ss.opacity) < 0.5) {
            throw new Error(`${label}: rolling-summary notebook has no visible contrast: ${JSON.stringify(ss)}`);
          }

          // Start next lesson animation/state, then Play again.
          const startRes = await evaluate(`(() => {
            document.getElementById('story-next').click();
            const scene3 = document.querySelector('[data-comic-scene="3"]');
            return {
              started: scene3.dataset.started,
              cls: scene3.classList.contains('recall-started'),
              label: document.getElementById('story-next').textContent.trim(),
              status: document.getElementById('story-status').textContent,
            };
          })()`);
          if (startRes.started !== 'true' || !startRes.cls || startRes.label !== 'Play again' || !/recalls the mistake/.test(startRes.status)) {
            throw new Error(`${label}: Start next lesson did not run: ${JSON.stringify(startRes)}`);
          }
          await checkOverflow(`${label}/scene3`);
          if (theme === 'light' && (vp.name === 'desktop-1440' || vp.name === 'mobile-320')) {
            await evaluate(`window.scrollTo(0, 0)`);
            await sleep(40);
            results.screenshots.push(await screenshot(`compare-${vp.name}-${theme}-scene3`));
          }
          const playAgain = await evaluate(`(() => {
            document.getElementById('story-next').click();
            const active = [...document.querySelectorAll('[data-comic-scene]')].filter((s) => !s.hidden).map((s) => s.dataset.comicScene);
            document.getElementById('story-next').click();
            document.getElementById('story-replay').click();
            const active2 = [...document.querySelectorAll('[data-comic-scene]')].filter((s) => !s.hidden).map((s) => s.dataset.comicScene);
            return { active, active2, label: document.getElementById('story-next').textContent.trim(), status: document.getElementById('story-status').textContent };
          })()`);
          if (playAgain.active.join(',') !== '1' || playAgain.active2.join(',') !== '1' || playAgain.label !== 'Next scene' || !/Replay/.test(playAgain.status)) {
            throw new Error(`${label}: Play again/Replay failed: ${JSON.stringify(playAgain)}`);
          }

          // Evidence drawer on demand.
          const ev = await evaluate(`(() => {
            const d = document.getElementById('curious-details');
            d.querySelector('summary').click();
            const all = [...document.querySelectorAll('details')];
            all.forEach((x) => { if (!x.open) x.querySelector('summary').click(); });
            const openCount = all.filter((x) => x.open).length;
            const card = document.querySelector('details.evidence-strategy');
            return {
              drawerOpen: d.open,
              openCount,
              total: all.length,
              strategies: document.querySelectorAll('details.evidence-strategy').length,
              hasContext: !!(card && card.querySelector('.context')),
              hasChecks: !!(card && card.querySelector('.checks')),
              hasCost: !!(card && card.querySelector('.cost-profile')),
              hasImpl: !!(card && card.querySelector('details.impl')),
              hasFixture: !!document.getElementById('fixture-details'),
            };
          })()`);
          if (!ev.drawerOpen || ev.openCount !== ev.total || ev.strategies !== 3) throw new Error(`${label}: evidence drawer/details failed: ${JSON.stringify(ev)}`);
          if (!ev.hasContext || !ev.hasChecks || !ev.hasCost || !ev.hasImpl || !ev.hasFixture) throw new Error(`${label}: evidence content missing`);
          await checkOverflow(`${label}/evidence-open`);
          await evaluate(`document.querySelectorAll('details').forEach((x) => { x.open = false; }); window.scrollTo(0, 0);`);
          await checkOverflow(`${label}/after-interactions`);
        } else {
          if (!/Can the coach really forget\?/.test(baseInfo.title)) throw new Error(`${label}: unexpected strip 2 title: ${baseInfo.title}`);
          if (!/Forget that I said I struggle with this grammar point/.test(baseInfo.visibleText)) throw new Error(`${label}: scene 1 ask missing`);

          // Scene 2: naive vs lifecycle forgetting.
          const s2 = await evaluate(`(() => {
            document.getElementById('story-next').click();
            const active = [...document.querySelectorAll('[data-comic-scene]')].filter((s) => !s.hidden).map((s) => s.dataset.comicScene);
            const caption = document.querySelector('[data-comic-scene="2"] .comic-caption').textContent;
            const naiveRows = [...document.querySelectorAll('[data-comic-scene="2"] .forget-naive .artifact-row')].map((r) => r.textContent);
            const safeRows = [...document.querySelectorAll('[data-comic-scene="2"] .forget-safe .artifact-row')].map((r) => r.textContent);
            return { active, caption, naiveRows, safeRows, crossed: !!document.querySelector('.visible-card.crossed'), safeCard: !!document.querySelector('.visible-card.safe') };
          })()`);
          if (s2.active.join(',') !== '2') throw new Error(`${label}: lifecycle scene 2 did not activate`);
          if (!/Hiding the visible card is not enough/.test(s2.caption)) throw new Error(`${label}: scene 2 caption not computed: ${s2.caption}`);
          if (!s2.naiveRows.every((r) => /still mentions “am knowing”/.test(r))) throw new Error(`${label}: naive artifacts should still mention am knowing: ${s2.naiveRows.join(' | ')}`);
          if (!/redacted/.test(s2.safeRows[0]) || !/rebuilt without it/.test(s2.safeRows[1]) || !/2 content-free tombstones/.test(s2.safeRows[2])) {
            throw new Error(`${label}: lifecycle artifacts wrong: ${s2.safeRows.join(' | ')}`);
          }
          if (!s2.crossed || !s2.safeCard) throw new Error(`${label}: before/after visible card visual missing`);
          await checkOverflow(`${label}/scene2`);
          if (theme === 'light' && (vp.name === 'desktop-1440' || vp.name === 'mobile-320')) {
            await evaluate(`window.scrollTo(0, 0)`);
            await sleep(40);
            results.screenshots.push(await screenshot(`lifecycle-${vp.name}-${theme}-scene2`));
          }

          // Scene 3: two coaches respond differently.
          const s3 = await evaluate(`(() => {
            document.getElementById('story-next').click();
            const active = [...document.querySelectorAll('[data-comic-scene]')].filter((s) => !s.hidden).map((s) => s.dataset.comicScene);
            const caption = document.querySelector('[data-comic-scene="3"] .comic-caption').textContent;
            const naivePanel = document.querySelector('[data-comic-scene="3"] .coach-naive');
            const safePanel = document.querySelector('[data-comic-scene="3"] .coach-safe');
            const naive = naivePanel.querySelector('.speech-coach').textContent;
            const safe = safePanel.querySelector('.speech-coach').textContent;
            return { active, caption, naive, safe, naivePanel: naivePanel.textContent, safePanel: safePanel.textContent };
          })()`);
          if (s3.active.join(',') !== '3') throw new Error(`${label}: lifecycle scene 3 did not activate`);
          if (!/One coach still brings up “am knowing”/.test(s3.caption)) throw new Error(`${label}: scene 3 caption not computed: ${s3.caption}`);
          if (!/am knowing/.test(s3.naive) || !/yes/.test(s3.naivePanel)) throw new Error(`${label}: naive coach should still mention am knowing: ${s3.naive}`);
          if (/am knowing/.test(s3.safe) || !/is wanting/.test(s3.safe) || !/no/.test(s3.safePanel)) throw new Error(`${label}: safeguarded coach should not mention am knowing: ${s3.safe}`);
          await checkOverflow(`${label}/scene3`);

          // Scene 4: switching learners / isolation.
          const s4 = await evaluate(`(() => {
            document.getElementById('story-next').click();
            const active = [...document.querySelectorAll('[data-comic-scene]')].filter((s) => !s.hidden).map((s) => s.dataset.comicScene);
            const caption = document.querySelector('[data-comic-scene="4"] .comic-caption').textContent;
            const naive = document.querySelector('[data-comic-scene="4"] .coach-naive').textContent;
            const safe = document.querySelector('[data-comic-scene="4"] .coach-safe').textContent;
            return { active, caption, naive, safe, label: document.getElementById('story-next').textContent.trim() };
          })()`);
          if (s4.active.join(',') !== '4' || s4.label !== 'Play again') throw new Error(`${label}: lifecycle scene 4 did not activate: ${JSON.stringify(s4)}`);
          if (!/Isolation keeps Mina’s records out of Leo’s lesson/.test(s4.caption)) throw new Error(`${label}: scene 4 caption not computed: ${s4.caption}`);
          if (!/Mina’s/.test(s4.naive) || /Mina’s/.test(s4.safe) || !/Practise ordering food at a café/.test(s4.safe)) {
            throw new Error(`${label}: isolation replies wrong: naive=${s4.naive} safe=${s4.safe}`);
          }
          await checkOverflow(`${label}/scene4`);
          const replayRes = await evaluate(`(() => {
            document.getElementById('story-next').click();
            const active = [...document.querySelectorAll('[data-comic-scene]')].filter((s) => !s.hidden).map((s) => s.dataset.comicScene);
            document.getElementById('story-next').click();
            document.getElementById('story-replay').click();
            const active2 = [...document.querySelectorAll('[data-comic-scene]')].filter((s) => !s.hidden).map((s) => s.dataset.comicScene);
            return { active, active2, status: document.getElementById('story-status').textContent };
          })()`);
          if (replayRes.active.join(',') !== '1' || replayRes.active2.join(',') !== '1' || !/Replay/.test(replayRes.status)) {
            throw new Error(`${label}: lifecycle Play again/Replay failed: ${JSON.stringify(replayRes)}`);
          }

          // Evidence drawer: extra cases, ledger/tombstones, details.
          const ev = await evaluate(`(() => {
            const d = document.getElementById('curious-details');
            d.querySelector('summary').click();
            const buttons = [...document.querySelectorAll('[data-evidence-case]')].map((b) => b.dataset.evidenceCase);
            const ledgerEntries = [...document.querySelectorAll('#evidence-content .ledger-entry')];
            const tombstones = ledgerEntries.filter((e) => e.dataset.entryId.startsWith('tombstone-'));
            const contentFree = tombstones.filter((e) => /Content removed/.test(e.textContent)).length;
            const tombstoneHasContent = tombstones.some((e) => /am knowing/.test(e.textContent));
            document.querySelector('[data-evidence-case="untrusted"]').click();
            const untrustedText = document.getElementById('evidence-content').textContent;
            document.querySelector('[data-evidence-case="curriculum"]').click();
            const curriculumText = document.getElementById('evidence-content').textContent;
            document.querySelector('[data-evidence-case="forget"]').click();
            const all = [...document.querySelectorAll('details')];
            all.forEach((x) => { if (!x.open) x.querySelector('summary').click(); });
            const openCount = all.filter((x) => x.open).length;
            const card = document.querySelector('details.evidence-strategy');
            return {
              drawerOpen: d.open,
              buttons,
              tombstoneCount: tombstones.length,
              contentFree,
              tombstoneHasContent,
              untrustedOk: /Rejects the forwarded page/.test(untrustedText) && /Stores the forwarded page/.test(untrustedText),
              curriculumOk: /Uses current curriculum v2/.test(curriculumText) && /Keeps the stale v1 grammar claim/.test(curriculumText),
              openCount,
              total: all.length,
              strategies: document.querySelectorAll('details.evidence-strategy').length,
              hasContext: !!(card && card.querySelector('.context')),
              hasChecks: !!(card && card.querySelector('.checks')),
              hasCost: !!(card && card.querySelector('.cost-profile')),
              hasImpl: !!(card && card.querySelector('details.impl')),
            };
          })()`);
          if (!ev.drawerOpen || ev.buttons.join(',') !== 'forget,expire,untrusted,curriculum') throw new Error(`${label}: evidence drawer/extra cases wrong: ${JSON.stringify(ev)}`);
          if (ev.tombstoneCount < 2 || ev.contentFree !== ev.tombstoneCount || ev.tombstoneHasContent) throw new Error(`${label}: ledger tombstones wrong: ${JSON.stringify(ev)}`);
          if (!ev.untrustedOk || !ev.curriculumOk) throw new Error(`${label}: extra case evidence outcomes wrong`);
          if (ev.openCount !== ev.total || ev.strategies !== 3 || !ev.hasContext || !ev.hasChecks || !ev.hasCost || !ev.hasImpl) {
            throw new Error(`${label}: evidence details missing: ${JSON.stringify(ev)}`);
          }
          await checkOverflow(`${label}/evidence-open`);
          await evaluate(`document.querySelectorAll('details').forEach((x) => { x.open = false; }); window.scrollTo(0, 0);`);
          await checkOverflow(`${label}/after-interactions`);
        }

        await assertClean(label);
        const shot = await screenshot(`${widget.id}-${vp.name}-${theme}`);
        results.screenshots.push(shot);
        results.checks.push({ widget: widget.id, viewport: vp.name, theme, ok: true, bg: baseInfo.bg, title: baseInfo.title });
        console.log(`PASS ${label}`);
      }
    }
    if (bgByWidgetTheme[widget.id].light === bgByWidgetTheme[widget.id].dark) {
      throw new Error(`${widget.id}: dark theme background did not change from light (${bgByWidgetTheme[widget.id].light})`);
    }

    // Reduced-motion pass: static readable fallback, no CSS animations, controls still work.
    const rmLabel = `${widget.id}/reduced-motion`;
    await openPage(widget.url, VIEWPORTS[0], 'light', true);
    const rm = await evaluate(`(() => {
      const animated = document.querySelector('.comic-scene.is-active .character-block');
      const style = animated ? getComputedStyle(animated) : null;
      const bar = document.querySelector('.comic-scene.is-active .token-bar-fill');
      const barStyle = bar ? getComputedStyle(bar) : null;
      return {
        animationName: style ? style.animationName : 'missing',
        transitionDuration: style ? style.transitionDuration : 'missing',
        barAnimation: barStyle ? barStyle.animationName : 'no-bar-on-scene-1',
        opacity: animated ? getComputedStyle(animated).opacity : 'missing',
        text: document.body.innerText.length,
      };
    })()`);
    if (rm.animationName !== 'none' || rm.transitionDuration === 'missing' || rm.opacity === '0' || rm.text < 100) {
      throw new Error(`${rmLabel}: reduced motion fallback wrong: ${JSON.stringify(rm)}`);
    }
    const rmNav = await evaluate(`(() => {
      const btn = document.getElementById('story-next');
      btn.click();
      btn.click();
      const active = [...document.querySelectorAll('[data-comic-scene]')].filter((s) => !s.hidden).map((s) => s.dataset.comicScene);
      const visible = document.body.innerText;
      return { active, hasContent: visible.length > 100, label: btn.textContent.trim() };
    })()`);
    if (rmNav.active.join(',') !== '3' || !rmNav.hasContent) throw new Error(`${rmLabel}: controls failed under reduced motion: ${JSON.stringify(rmNav)}`);
    await checkOverflow(rmLabel);
    await assertClean(rmLabel);
    results.checks.push({ widget: widget.id, viewport: 'desktop-1440', theme: 'light', reducedMotion: true, ok: true });
    console.log(`PASS ${rmLabel}`);
  }

  results.ok = true;
  results.elapsedMs = Date.now() - START;
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`QA PASS: ${results.checks.length} checks, ${results.screenshots.length} screenshots, ${results.elapsedMs}ms`);
  console.log(`Results: ${join(OUT, 'results.json')}`);
  cleanup();
  process.exit(0);
}

main().catch((err) => fail(err && err.stack ? err.stack : String(err)));
