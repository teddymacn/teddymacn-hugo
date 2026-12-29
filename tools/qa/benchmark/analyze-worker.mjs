#!/usr/bin/env node
// Read-only worker timing analyzer for Orca + OpenCode SQLite stores.
// Usage:
//   node tools/qa/benchmark/analyze-worker.mjs --dispatch ctx_xxx [--out file.json]
//   node tools/qa/benchmark/analyze-worker.mjs --session ses_xxx [--out file.json]
//   node tools/qa/benchmark/analyze-worker.mjs --title "Task title" [--out file.json]
// Reads only; never writes to Orca or OpenCode databases.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

function arg(name, fallback) {
  const eq = process.argv.find(a => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1];
  return fallback;
}
const userData = process.env.ORCA_USER_DATA_PATH || join(homedir(), 'Library', 'Application Support', 'orca');
const orcaDb = arg('orca-db', join(userData, 'orchestration.db'));
const opencodeDb = arg('opencode-db', join(homedir(), '.local', 'share', 'opencode', 'opencode.db'));
const dispatchId = arg('dispatch');
const sessionArg = arg('session');
const titleArg = arg('title');
const outFile = arg('out');
if (!dispatchId && !sessionArg && !titleArg) {
  console.error('Pass --dispatch <id>, --session <id>, or --title <exact title>');
  process.exit(2);
}
if (!existsSync(orcaDb) || !existsSync(opencodeDb)) {
  console.error(`Missing database: orca=${existsSync(orcaDb)} opencode=${existsSync(opencodeDb)}`);
  process.exit(2);
}

const orca = new DatabaseSync(orcaDb, { readOnly: true });
const oc = new DatabaseSync(opencodeDb, { readOnly: true });

function parseMs(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v > 1e12 ? v : v * 1000;
  const s = String(v).trim();
  if (/^\d+$/.test(s)) { const n = Number(s); return n > 1e12 ? n : n * 1000; }
  const t = Date.parse(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
  return Number.isFinite(t) ? t : null;
}
function percentile(arr, p) {
  if (!arr.length) return null;
  const a = [...arr].sort((x, y) => x - y);
  const idx = Math.min(a.length - 1, Math.max(0, Math.ceil((p / 100) * a.length) - 1));
  return a[idx];
}
function median(arr) { return percentile(arr, 50); }
function mergeIntervals(intervals) {
  const sorted = intervals.filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [s, e] of sorted) {
    if (!merged.length || s > merged[merged.length - 1][1]) merged.push([s, e]);
    else merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], e);
  }
  return merged;
}
function sumIntervals(intervals) { return mergeIntervals(intervals).reduce((a, [s, e]) => a + (e - s), 0); }

let dispatch = null;
let dispatchContext = null;
let task = null;
let sessionId = sessionArg || null;
if (dispatchId) {
  dispatch = orca.prepare('select * from worker_dispatches where dispatch_id = ?').get(dispatchId) || null;
  dispatchContext = orca.prepare('select * from dispatch_contexts where id = ?').get(dispatchId) || null;
  if (dispatchContext && dispatchContext.task_id) task = orca.prepare('select * from tasks where id = ?').get(dispatchContext.task_id) || null;
  if (!sessionId && dispatchContext && dispatchContext.assignee_orca_session_id) sessionId = dispatchContext.assignee_orca_session_id;
}
let session = null;
if (sessionId) {
  const raw = sessionId.replace(/^orca_session_id:/, '');
  session = oc.prepare('select * from session_v2 where id = ?').get('ses_' + raw) || oc.prepare('select * from session_v2 where id = ?').get(raw) || null;
  if (session) sessionId = session.id;
}
// Orca's assignee session id is not always the OpenCode session id: fall back to the OpenCode
// session created around dispatch time in the worker's worktree (or closest in time).
if (!session && dispatch) {
  const dispatchMs = parseMs(dispatch.created_at);
  const worktreePath = String(dispatch.worktree_id || '').includes('::') ? String(dispatch.worktree_id).split('::').slice(1).join('::') : null;
  const candidates = oc.prepare('select * from session_v2 where time_created between ? and ? order by time_created').all(dispatchMs - 15000, dispatchMs + 120000);
  const inWorktree = worktreePath ? candidates.filter(c => c.directory === worktreePath) : [];
  const pool = inWorktree.length ? inWorktree : candidates;
  if (pool.length) {
    pool.sort((a, b) => Math.abs(a.time_created - dispatchMs) - Math.abs(b.time_created - dispatchMs));
    session = pool[0];
    sessionId = session.id;
  }
}
if (!session && titleArg) {
  const rows = oc.prepare('select * from session_v2 where title = ? order by time_created desc').all(titleArg);
  if (rows.length) { session = rows[0]; sessionId = session.id; }
}
if (!session && !dispatch) {
  console.error('Could not resolve dispatch or OpenCode session.');
  process.exit(1);
}

const allMessages = sessionId ? oc.prepare("select * from session_message where session_id = ? and type = 'assistant' order by seq").all(sessionId) : [];
const allParts = sessionId ? oc.prepare("select * from session_part where session_id = ? order by message_id, ordinal").all(sessionId) : [];
const parsedAllMessages = allMessages.map(m => { try { return { ...m, data: JSON.parse(m.data) }; } catch { return { ...m, data: {} }; } });
const parsedAllParts = allParts.map(p => { try { return { ...p, data: JSON.parse(p.data) }; } catch { return { ...p, data: {} }; } });

const dispatchCreated = dispatch ? parseMs(dispatch.created_at) : null;
const taskCreated = task ? parseMs(task.created_at) : null;
const taskCompleted = task ? parseMs(task.completed_at) : null;
const ctxDispatched = dispatchContext ? parseMs(dispatchContext.dispatched_at) : null;
const ctxCompleted = dispatchContext ? parseMs(dispatchContext.completed_at) : null;
const dispatchUpdated = dispatch ? parseMs(dispatch.updated_at) : null;
const wallStart = Math.min(...[taskCreated, dispatchCreated, ctxDispatched].filter(x => x != null));
const wallEnd = Math.max(...[taskCompleted, ctxCompleted, dispatchUpdated].filter(x => x != null));
const hasWindow = dispatch && wallStart != null && wallEnd != null;
const windowStart = hasWindow ? wallStart : null;
const windowEnd = hasWindow ? wallEnd : null;

const inWindow = (ms) => !hasWindow || (ms >= windowStart - 1000 && ms <= windowEnd + 1000);
const parsedMessages = parsedAllMessages.filter(m => m.data.time && inWindow(m.data.time.created));
const msgTimes = parsedMessages.map(m => m.data.time).filter(t => t.created);
const firstModelMs = msgTimes.length ? Math.min(...msgTimes.map(t => t.created)) : null;
const lastModelMs = msgTimes.length ? Math.max(...msgTimes.map(t => t.streamed || t.completed || t.created)) : null;

const toolParts = parsedAllParts.filter(p => p.type === 'tool' && (!hasWindow || inWindow((p.data.time && p.data.time.created) || p.time_created)));
const toolIntervals = toolParts.map(p => {
  const t = p.data.time || {};
  const start = t.created || t.start || p.time_created;
  const end = t.completed || t.end || t.ran || p.time_updated || start;
  const s = hasWindow ? Math.max(start, windowStart) : start;
  const e = hasWindow ? Math.min(end, windowEnd) : end;
  return [s, e];
});
const toolMs = sumIntervals(toolIntervals);
// Model inference per turn = request start -> finished streaming (excludes tool execution time).
const modelDurations = msgTimes.filter(t => t.created && (t.streamed || t.completed)).map(t => (t.streamed || t.completed) - t.created);
const modelMs = modelDurations.reduce((a, b) => a + b, 0);
const ttfts = msgTimes.filter(t => t.firstToken && t.created).map(t => t.firstToken - t.created);

const wallMs = hasWindow ? wallEnd - wallStart : null;
const sessionActiveMs = firstModelMs && lastModelMs ? lastModelMs - firstModelMs : null;
const basisMs = wallMs != null ? wallMs : sessionActiveMs;
const modelPct = basisMs ? +(100 * modelMs / basisMs).toFixed(1) : null;
const toolPct = basisMs ? +(100 * toolMs / basisMs).toFixed(1) : null;
const residualMs = basisMs != null ? Math.max(0, basisMs - modelMs - toolMs) : null;

let tokens = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
for (const m of parsedMessages) {
  const t = m.data.tokens || {};
  tokens.input += t.input || 0;
  tokens.output += t.output || 0;
  tokens.reasoning += t.reasoning || 0;
  if (t.cache) { tokens.cacheRead += t.cache.read || 0; tokens.cacheWrite += t.cache.write || 0; }
}
const toolNames = {};
for (const p of toolParts) toolNames[p.data.name || 'unknown'] = (toolNames[p.data.name || 'unknown'] || 0) + 1;
const toolText = (p) => { try { return JSON.stringify(p.data.state || {}).slice(0, 4000); } catch { return ''; } };
const timeouts = toolParts.filter(p => {
  const meta = p.data.state && p.data.state.metadata || {};
  if (meta.exit === 124 || meta.exitCode === 124) return true;
  const txt = toolText(p);
  return /(command timed out|timed out after|timeout waiting|ETIMEDOUT|exited with (code|status) 124|exit code 124)/i.test(txt);
}).length;
const toolErrors = toolParts.filter(p => p.data.state && p.data.state.status && p.data.state.status !== 'completed').length;
const retries = toolParts.filter(p => /retry|retrying|attempt \d+\/\d+/i.test(toolText(p))).length;

const result = {
  measuredAt: new Date().toISOString(),
  dispatchId: dispatchId || null,
  sessionId: sessionId || null,
  title: session?.title || task?.task_title || null,
  model: session?.model ? JSON.parse(session.model) : null,
  state: dispatch?.state || dispatchContext?.status || null,
  timestamps: {
    taskCreated: taskCreated ? new Date(taskCreated).toISOString() : null,
    taskCompleted: taskCompleted ? new Date(taskCompleted).toISOString() : null,
    dispatchCreated: dispatchCreated ? new Date(dispatchCreated).toISOString() : null,
    dispatchDispatched: ctxDispatched ? new Date(ctxDispatched).toISOString() : null,
    firstModelTurn: firstModelMs ? new Date(firstModelMs).toISOString() : null,
    lastModelTurn: lastModelMs ? new Date(lastModelMs).toISOString() : null,
  },
  timingMs: {
    wallMs,
    sessionActiveMs,
    startDelayFromTaskMs: firstModelMs && taskCreated ? firstModelMs - taskCreated : null,
    startDelayFromDispatchMs: firstModelMs && dispatchCreated ? firstModelMs - dispatchCreated : null,
    modelMs,
    toolMs,
    residualMs,
    modelPct,
    toolPct,
    queueOrApprovalMs: taskCreated && dispatchCreated ? Math.max(0, dispatchCreated - taskCreated) : null,
  },
  modelStats: {
    turns: parsedMessages.length,
    ttftMs: { median: median(ttfts), p95: percentile(ttfts, 95), max: ttfts.length ? Math.max(...ttfts) : null, samples: ttfts.length },
    tokens,
    sessionPeakPromptTokens: parsedMessages.reduce((mx, m) => { const t = m.data.tokens || {}; return Math.max(mx, (t.input || 0) + ((t.cache && t.cache.read) || 0)); }, 0) || null,
    sessionCostEstimate: session?.cost ?? null,
    compactionEvents: session?.time_compacting ? 1 : 0,
    resumeAttempts: session?.resume_attempts ?? null,
  },
  tools: { calls: toolParts.length, byName: toolNames, errors: toolErrors, timeouts, retries },
};
if (outFile) writeFileSync(outFile, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
