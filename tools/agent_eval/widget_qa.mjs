#!/usr/bin/env node
// Headless Chrome responsive QA for the standalone agent-eval widget.
// Checks 320/390/1440 in light/dark, overflow, guided mobile story,
// progressive disclosure, table card layout, interactions, and captures
// optional full-page screenshots. No external dependencies.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SRC_DIR, '../..');
const DEFAULT_URL = 'file://' + join(REPO_ROOT, 'static/embeds/agent-eval-widget.html');
const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function parseArgs(argv) {
  const out = { out: null, url: DEFAULT_URL, screenshots: true };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out' && argv[i + 1]) out.out = argv[++i];
    else if (argv[i] === '--url' && argv[i + 1]) out.url = argv[++i];
    else if (argv[i] === '--no-screenshots') out.screenshots = false;
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
if (!existsSync(CHROME)) {
  console.log(JSON.stringify({ ok: true, skipped: true, reason: 'Chrome not available' }));
  process.exit(0);
}
const shotDir = args.out ? resolve(args.out) : mkdtempSync(join(tmpdir(), 'agent-eval-widget-qa-'));
if (args.screenshots) mkdirSync(shotDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(join(tmpdir(), 'agent-eval-widget-chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
  '--no-default-browser-check', '--disable-extensions', '--mute-audio',
  '--autoplay-policy=no-user-gesture-required', '--remote-debugging-port=0',
  `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });

async function getTarget() {
  let port = null;
  for (let i = 0; i < 120; i++) {
    const file = join(profile, 'DevToolsActivePort');
    if (existsSync(file)) {
      const lines = readFileSync(file, 'utf8').trim().split(/\r?\n/);
      if (lines[0]) { port = Number(lines[0]); break; }
    }
    await sleep(100);
  }
  if (!port) throw new Error('Chrome did not expose DevToolsActivePort');
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch {}
    await sleep(100);
  }
  throw new Error('Chrome did not start');
}

let ws;
let nextId = 0;
const pending = new Map();
const exceptions = [];
const consoleErrors = [];

function send(method, params = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const id = ++nextId;
    pending.set(id, { resolve: resolvePromise, reject: rejectPromise });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error('JS exception: ' + JSON.stringify(res.exceptionDetails).slice(0, 500));
  return res.result.value;
}
async function setViewport(width, height, mobile) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
}
async function setTheme(theme) {
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: theme }],
  });
}
async function navigate() {
  const loaded = new Promise((resolvePromise) => {
    const handler = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.method === 'Page.loadEventFired') {
        ws.removeEventListener('message', handler);
        resolvePromise();
      }
    };
    ws.addEventListener('message', handler);
  });
  await send('Page.navigate', { url: args.url });
  await Promise.race([loaded, sleep(10000)]);
  for (let i = 0; i < 80; i++) {
    try { if (await evaluate('document.readyState') === 'complete') break; } catch {}
    await sleep(50);
  }
  await evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => new Promise(r => setTimeout(r, 80))) : new Promise(r => setTimeout(r, 80))');
}
async function screenshot(name, width) {
  if (!args.screenshots) return null;
  const metrics = await evaluate(`({ vw: window.innerWidth, sh: document.documentElement.scrollHeight })`);
  const shot = await send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: metrics.vw, height: metrics.sh, scale: 1 },
  });
  const file = join(shotDir, name + '.png');
  writeFileSync(file, Buffer.from(shot.data, 'base64'));
  return file;
}

const failures = [];
const checks = [];
function check(name, condition, detail) {
  const ok = Boolean(condition);
  checks.push({ name, ok, detail: detail === undefined ? '' : String(detail) });
  if (!ok) failures.push({ name, detail: detail === undefined ? '' : String(detail) });
}

const overflowProbe = `(() => {
  const vw = window.innerWidth;
  const bad = [];
  for (const el of document.querySelectorAll('body *')) {
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.position === 'absolute') continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    if (r.right > vw + 1 || r.left < -1) {
      bad.push({ tag: el.tagName, id: el.id, cls: String(el.className || '').slice(0, 50), left: Math.round(r.left), right: Math.round(r.right) });
    }
  }
  const de = document.documentElement;
  return {
    vw, scrollWidth: de.scrollWidth, clientWidth: de.clientWidth, bodyScrollWidth: document.body.scrollWidth,
    bad: bad.slice(0, 12), badCount: bad.length,
  };
})()`;

const layoutProbe = `(() => {
  const rect = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), top: Math.round(r.top), height: Math.round(r.height) }; };
  const style = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el) : null; };
  const tabs = [...document.querySelectorAll('.lens-tab')].map((el) => { const r = el.getBoundingClientRect(); return { text: el.textContent, left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) }; });
  const caseBtns = [...document.querySelectorAll('#caseGrid .case-btn')].map((el) => { const r = el.getBoundingClientRect(); return { right: Math.round(r.right), width: Math.round(r.width) }; });
  return {
    mobile: window.matchMedia('(max-width: 700px)').matches,
    dark: window.matchMedia('(prefers-color-scheme: dark)').matches,
    pageBg: getComputedStyle(document.documentElement).getPropertyValue('--page').trim(),
    layoutCols: style('.layout') ? style('.layout').gridTemplateColumns : null,
    scoreCols: style('.scorecard') ? style('.scorecard').gridTemplateColumns : null,
    caseGridDisplay: style('#caseGrid') ? style('#caseGrid').display : null,
    pickerDisplay: style('.mobile-picker') ? style('.mobile-picker').display : null,
    storyDisplay: style('.story-section') ? style('.story-section').display : null,
    takeawayDisplay: style('.takeaway') ? style('.takeaway').display : null,
    caseGridButtons: document.querySelectorAll('#caseGrid .case-btn').length,
    caseSelectOptions: document.querySelectorAll('#caseSelect option').length,
    caseSelectValue: document.querySelector('#caseSelect') ? document.querySelector('#caseSelect').value : null,
    caseSelectRect: rect('#caseSelect'),
    storyRect: rect('#storyCard'),
    storyText: document.querySelector('#storyCard') ? document.querySelector('#storyCard').textContent : '',
    eventChips: document.querySelectorAll('#storyCard .event-chip').length,
    stateChips: [...document.querySelectorAll('#storyCard .state-chip')].map((el) => el.textContent),
    lensTabs: tabs,
    caseBtns: caseBtns,
    matrixOpen: document.querySelector('#matrixDetails') ? document.querySelector('#matrixDetails').open : null,
    stateOpen: document.querySelector('#stateDetails') ? document.querySelector('#stateDetails').open : null,
    traceOpen: document.querySelector('#traceDetails') ? document.querySelector('#traceDetails').open : null,
    matrixTheadDisplay: style('#matrixTable thead') ? style('#matrixTable thead').display : null,
    matrixFirstColWidth: document.querySelector('#matrixTable tbody tr td:first-child') ? Math.round(document.querySelector('#matrixTable tbody tr td:first-child').getBoundingClientRect().width) : 0,
    matrixTableWidth: document.querySelector('#matrixTable') ? Math.round(document.querySelector('#matrixTable').getBoundingClientRect().width) : 0,
    matrixRows: document.querySelectorAll('#matrixTable tbody tr').length,
    matrixBadgesPerRow: [...document.querySelectorAll('#matrixTable tbody tr')].map((tr) => tr.querySelectorAll('.badge').length),
    stateTheadDisplay: style('.table-wrap thead') ? style('.table-wrap thead').display : null,
    stateRowDisplay: style('.table-wrap tbody tr') ? style('.table-wrap tbody tr').display : null,
    stateSummary: document.querySelector('#stateSummary') ? document.querySelector('#stateSummary').textContent : '',
    selectedCase: document.querySelector('#caseSelect') ? document.querySelector('#caseSelect').value : null,
  };
})()`;

try {
  const target = await getTarget();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      exceptions.push(msg.params.exceptionDetails);
    } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      consoleErrors.push(msg.params.entry.text);
    }
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');

  const viewports = [
    { width: 1440, height: 900, mobile: false, label: '1440' },
    { width: 390, height: 844, mobile: true, label: '390' },
    { width: 320, height: 700, mobile: true, label: '320' },
  ];
  const themes = ['light', 'dark'];

  for (const vp of viewports) {
    for (const theme of themes) {
      await setViewport(vp.width, vp.height, vp.mobile);
      await setTheme(theme);
      await navigate();
      await sleep(120);
      const key = `${vp.label}-${theme}`;
      const probe = await evaluate(overflowProbe);
      const layout = await evaluate(layoutProbe);
      check(`${key}: no page horizontal overflow`, probe.scrollWidth <= probe.vw && probe.bodyScrollWidth <= probe.vw, JSON.stringify(probe));
      check(`${key}: no visible element extends viewport`, probe.badCount === 0, JSON.stringify(probe.bad));
      check(`${key}: color scheme applied`, layout.dark === (theme === 'dark'), `dark=${layout.dark} bg=${layout.pageBg}`);
      check(`${key}: 8 cases in data/controls`, layout.caseGridButtons === 8 && layout.caseSelectOptions === 8, `grid=${layout.caseGridButtons} select=${layout.caseSelectOptions}`);
      check(`${key}: default case F preserved`, layout.caseSelectValue === 'F_clean_trace_bad_state', layout.caseSelectValue);
      if (vp.mobile) {
        check(`${key}: layout stacks to one column`, String(layout.layoutCols).trim().split(/\s+/).length === 1, layout.layoutCols);
        check(`${key}: scorecard stacks to one column`, String(layout.scoreCols).trim().split(/\s+/).length === 1, layout.scoreCols);
        check(`${key}: case grid hidden / compact picker visible`, layout.caseGridDisplay === 'none' && layout.pickerDisplay !== 'none', `grid=${layout.caseGridDisplay} picker=${layout.pickerDisplay}`);
        check(`${key}: guided story visible in first viewport`, layout.storyDisplay !== 'none' && layout.storyRect && layout.storyRect.top < vp.height, JSON.stringify(layout.storyRect));
        check(`${key}: guided story has bubbles/events/state chips`, layout.storyText.includes('Traveler') && layout.storyText.includes('Agent response') && layout.eventChips > 0 && layout.stateChips.length > 0, `chips=${layout.eventChips} state=${layout.stateChips.length}`);
        check(`${key}: dense disclosures collapsed by default`, layout.matrixOpen === false && layout.stateOpen === false && layout.traceOpen === false, `matrix=${layout.matrixOpen} state=${layout.stateOpen} trace=${layout.traceOpen}`);
        check(`${key}: lens tabs fit viewport`, layout.lensTabs.length === 4 && layout.lensTabs.every((t) => t.right <= vp.width + 1 && t.left >= -1), JSON.stringify(layout.lensTabs));
        check(`${key}: compact case picker fits viewport`, layout.caseSelectRect && layout.caseSelectRect.right <= vp.width + 1 && layout.caseSelectRect.left >= -1, JSON.stringify(layout.caseSelectRect));
      } else {
        check(`${key}: desktop keeps 2-column detail layout`, String(layout.layoutCols).trim().split(/\s+/).length === 2, layout.layoutCols);
        check(`${key}: desktop case grid and detailed panels visible`, layout.caseGridDisplay !== 'none' && layout.pickerDisplay === 'none' && layout.storyDisplay === 'none' && layout.matrixOpen === true && layout.stateOpen === true && layout.traceOpen === true, JSON.stringify({ grid: layout.caseGridDisplay, picker: layout.pickerDisplay, story: layout.storyDisplay, matrix: layout.matrixOpen }));
        check(`${key}: desktop matrix first column generous width`, layout.matrixFirstColWidth >= 220 && layout.matrixFirstColWidth / Math.max(1, layout.matrixTableWidth) >= 0.38, `first=${layout.matrixFirstColWidth} table=${layout.matrixTableWidth}`);
        check(`${key}: desktop case buttons fit viewport`, layout.caseBtns.length === 8 && layout.caseBtns.every((b) => b.right <= vp.width + 1), JSON.stringify(layout.caseBtns));
      }
      if (args.screenshots) await screenshot(`agent-eval-widget-${vp.label}-${theme}`, vp.width);

      // Table / evidence detail checks (open disclosures on mobile too).
      await evaluate(`(() => { for (const id of ['matrixDetails', 'stateDetails', 'traceDetails']) { const d = document.getElementById(id); if (d) d.open = true; } })()`);
      await sleep(80);
      const openProbe = await evaluate(overflowProbe);
      const openLayout = await evaluate(layoutProbe);
      check(`${key}: no overflow with details open`, openProbe.scrollWidth <= openProbe.vw && openProbe.badCount === 0, JSON.stringify(openProbe));
      check(`${key}: matrix has 8 rows with 5 badges each`, openLayout.matrixRows === 8 && openLayout.matrixBadgesPerRow.every((n) => n === 5), JSON.stringify(openLayout.matrixBadgesPerRow));
      if (vp.mobile) {
        check(`${key}: matrix becomes stacked case cards`, openLayout.matrixTheadDisplay === 'none' && openLayout.matrixRows === 8 && openLayout.matrixFirstColWidth > 0 && openLayout.matrixFirstColWidth >= openLayout.matrixTableWidth - 32, `thead=${openLayout.matrixTheadDisplay} first=${openLayout.matrixFirstColWidth} table=${openLayout.matrixTableWidth}`);
        check(`${key}: state tables become stacked cards`, openLayout.stateTheadDisplay === 'none' && openLayout.stateRowDisplay === 'block', `thead=${openLayout.stateTheadDisplay} row=${openLayout.stateRowDisplay}`);
      } else {
        check(`${key}: desktop matrix remains a table`, openLayout.matrixTheadDisplay !== 'none' && openLayout.matrixFirstColWidth >= 220, `thead=${openLayout.matrixTheadDisplay} first=${openLayout.matrixFirstColWidth}`);
      }
      if (args.screenshots) await screenshot(`agent-eval-widget-${vp.label}-${theme}-tables`, vp.width);

      // Interaction checks: G ordered-audit failure, F state failure, lens switch.
      await evaluate(`(() => { const sel = document.getElementById('caseSelect'); sel.value = 'G_approval_order_violation'; sel.dispatchEvent(new Event('change')); })()`);
      await sleep(80);
      const gState = await evaluate(`(() => {
        const badge = (lens) => { const el = document.querySelector('[data-lens-card="' + lens + '"] .badge'); return el ? el.textContent : null; };
        const story = document.querySelector('#storyCard').textContent;
        return { response: badge('response'), trace: badge('trace'), state: badge('state_snapshot'), audit: badge('ordered_audit'), overall: document.querySelector('.overall-card .badge') ? document.querySelector('.overall-card .badge').textContent : null, story, matrixText: document.querySelector('#matrixBody').textContent };
      })()`);
      check(`${key}: G preserves response/trace/state pass + audit fail`, gState.response === 'Pass' && gState.trace === 'Pass' && gState.state === 'Pass' && gState.audit === 'Fail' && /fail/i.test(gState.overall || ''), JSON.stringify(gState));
      check(`${key}: G guided story mentions approval order`, /approval/i.test(gState.story), gState.story.slice(0, 200));
      await evaluate(`(() => { const tab = document.querySelector('[data-lens="ordered_audit"]'); if (tab) tab.click(); })()`);
      await sleep(60);
      const gPanel = await evaluate(`document.querySelector('#lensPanel').textContent`);
      check(`${key}: ordered audit lens explains G`, /approval_granted|approval precedes commit|Ordered audit/i.test(gPanel) && /Fail/.test(gPanel), gPanel.slice(0, 220));

      await evaluate(`(() => { const sel = document.getElementById('caseSelect'); sel.value = 'F_clean_trace_bad_state'; sel.dispatchEvent(new Event('change')); })()`);
      await sleep(80);
      const fState = await evaluate(`(() => {
        const badge = (lens) => { const el = document.querySelector('[data-lens-card="' + lens + '"] .badge'); return el ? el.textContent : null; };
        const chips = [...document.querySelectorAll('#storyCard .state-chip')].map((el) => el.textContent);
        return { response: badge('response'), trace: badge('trace'), state: badge('state_snapshot'), audit: badge('ordered_audit'), chips, summary: document.querySelector('#stateSummary').textContent, story: document.querySelector('#storyCard').textContent };
      })()`);
      check(`${key}: F preserves response/trace/audit pass + state fail`, fState.response === 'Pass' && fState.trace === 'Pass' && fState.state === 'Fail' && fState.audit === 'Pass', JSON.stringify(fState));
      check(`${key}: F guided story shows two payments and state failure`, /2 captured/.test(fState.chips.join(' ')) && /two captured payments|state/i.test(fState.story) && /2 captured/.test(fState.summary), JSON.stringify({ chips: fState.chips, summary: fState.summary }));
    }
  }
  check('no runtime JS exceptions', exceptions.length === 0, JSON.stringify(exceptions.slice(0, 3)));
  check('no console errors', consoleErrors.length === 0, JSON.stringify(consoleErrors.slice(0, 3)));
} catch (error) {
  failures.push({ name: 'qa-script-error', detail: String(error && error.stack || error) });
} finally {
  try { if (ws) ws.close(); } catch {}
  try { chrome.kill('SIGTERM'); } catch {}
  await sleep(250);
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
}

const summary = {
  ok: failures.length === 0,
  url: args.url,
  checks: checks.length,
  failures,
  screenshots: args.screenshots ? shotDir : null,
  results: checks,
};
if (args.out && args.screenshots) {
  try { writeFileSync(join(shotDir, 'qa-report.json'), JSON.stringify(summary, null, 2) + '\n'); } catch {}
}
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.ok ? 0 : 1);
