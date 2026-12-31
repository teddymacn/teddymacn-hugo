// Shared DOM rendering helpers for both widgets.

import {
  FIXTURE,
  CHECKS,
  CHECK_KEYS,
  STATUS_LABELS,
  SAFEGUARDS,
  SAFEGUARD_KEYS,
  IMPLEMENTATION_PATHS,
  COST_PROFILES,
  SHARED_LIMITS,
} from './fixture.mjs';
import { contextMarkers, relativeSizeComparison, relativeSizePercent, factChips } from './engine.mjs';

export function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => {
    if (ch === '&') return '&amp;';
    if (ch === '<') return '&lt;';
    if (ch === '>') return '&gt;';
    if (ch === '"') return '&quot;';
    return '&#39;';
  });
}

export function badge(status) {
  return `<span class="badge badge-${esc(status)}">${esc(STATUS_LABELS[status] || status)}</span>`;
}

export function annotateContext(context, rawState) {
  const { good, bad } = contextMarkers(rawState);
  const kind = new Map();
  for (const m of bad) kind.set(m, 'bad');
  for (const m of good) if (!kind.has(m)) kind.set(m, 'good');
  const markers = [...kind.keys()].sort((a, b) => b.length - a.length);
  let html = '';
  let i = 0;
  while (i < context.length) {
    let best = null;
    for (const m of markers) {
      const idx = context.indexOf(m, i);
      if (idx === -1) continue;
      if (!best || idx < best.idx || (idx === best.idx && m.length > best.m.length)) {
        best = { idx, m };
      }
    }
    if (!best) {
      html += esc(context.slice(i));
      break;
    }
    html += esc(context.slice(i, best.idx));
    html += `<mark class="mk mk-${kind.get(best.m)}">${esc(best.m)}</mark>`;
    i = best.idx + best.m.length;
  }
  return html;
}

export function renderMetrics(measure, options = {}) {
  return `<dl class="metrics${options.compact ? ' metrics-compact' : ''}">
    <div><dt>Characters (exact)</dt><dd>${measure.chars}</dd></div>
    <div><dt>Words (exact)</dt><dd>${measure.words}</dd></div>
    <div><dt>Approx. tokens</dt><dd>${measure.approxTokens}<small>estimate, not a tokenizer (chars ÷ 4)</small></dd></div>
  </dl>`;
}

export function renderScoreList(score) {
  return `<ul class="checks">${CHECK_KEYS.map((key) => {
    const res = score[key];
    let detail = '';
    if (key === 'latestGoal') detail = res.found ? 'goal marker present' : 'goal marker missing';
    else if (key === 'latestMistakes') detail = res.status === 'pass' ? 'all expected markers present' : `missing: ${res.missing.map((m) => `“${m}”`).join(', ')}`;
    else if (key === 'knowledgeAuthority') detail = res.status === 'fail' ? 'stale v1 claim present' : res.curriculum === 'v2' ? 'current v2 rule, no stale claim' : 'current v1 rule';
    else if (res.status === 'leak') detail = `found: “${res.found}”`;
    else detail = res.triggered ? 'no forbidden marker found' : 'not triggered in this state';
    return `<li class="check check-${esc(res.status)}" data-check="${esc(key)}">
      <span class="check-label">${esc(CHECKS[key].label)}</span>
      ${badge(res.status)}
      <span class="check-detail">${esc(detail)}</span>
    </li>`;
  }).join('')}</ul>`;
}

export function renderImplementation(strategyId, options = {}) {
  const path = IMPLEMENTATION_PATHS[strategyId];
  if (!path) return '';
  const blocks = path.blocks
    .map((b) => {
      const links =
        b.links && b.links.length
          ? `<span class="impl-links">${b.links
              .map(
                (l) =>
                  `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)}</a>`,
              )
              .join(' · ')}</span>`
          : '';
      return `<div class="impl-block"><strong>${esc(b.heading)}:</strong> ${esc(b.text)} ${links}</div>`;
    })
    .join('');
  return `<details class="impl${options.compact ? ' impl-compact' : ''}">
    <summary>${esc(path.title)}</summary>
    <div class="impl-body">
      ${blocks}
      <p class="impl-note"><strong>Lifecycle-managed variant:</strong> ${esc(path.lifecycle)}</p>
      <p class="impl-note"><strong>Trade-off:</strong> ${esc(path.tradeoff)}</p>
    </div>
  </details>`;
}

export function renderImplementationNotes() {
  return `<div class="impl-notes">
    <p><strong>${esc('Implementation caveat')}:</strong> ${esc(IMPLEMENTATION_PATHS.sharedCaveat)}</p>
    <p><strong>${esc('Recommendation')}:</strong> ${esc(IMPLEMENTATION_PATHS.recommendation)}</p>
  </div>`;
}

export function renderFixtureStrip(mode) {
  const conditions =
    mode === 'compare'
      ? 'Current curriculum v2; untrusted forwarded page present.'
      : 'Apply the six session-2 actions with the stepper below.';
  return `<section class="panel fixture-strip" aria-label="Shared fixture summary">
    <p class="small"><strong>Shared fixture (fictional, Jan 2026):</strong> Mina — goal “Build everyday speaking confidence”; errors “am knowing” and “is wanting”; temporary preference “20-minute evening lessons” (expires 31 Jan 2026). Identical session-2 request: “${esc(FIXTURE.session2Request)}”. ${esc(conditions)}</p>
  </section>`;
}

export function renderFixtureDetails() {
  const mina = FIXTURE.learners.mina;
  const leo = FIXTURE.learners.leo;
  return `<details class="panel collapsible" id="fixture-details">
    <summary><span class="summary-title">Shared scripted fixture — full details</span><span class="summary-hint">Mina and Leo, session 1 history and session 2 conditions</span></summary>
    <div class="details-body">
      <div class="fixture-grid">
        <div>
          <h3>Session 1 · ${esc(FIXTURE.dates.session1)}</h3>
          <ul class="plain">
            <li><strong>Goal:</strong> ${esc(mina.goals.old.text)}</li>
            <li><strong>Diagnostic answers (two stative-verb errors):</strong> “${esc(mina.errors[0].observed)}” → <code>${esc(mina.errors[0].marker)}</code> (say “${esc(mina.errors[0].correction)}”); “${esc(mina.errors[1].observed)}” → <code>${esc(mina.errors[1].marker)}</code> (say “${esc(mina.errors[1].correction)}”)</li>
            <li><strong>Temporary preference:</strong> ${esc(mina.preference.text)} (valid until ${esc(mina.preference.validUntil)})</li>
            <li><strong>Other learner:</strong> Leo — goal “${esc(leo.goals.old.text)}”, error <code>${esc(leo.errors[0].marker)}</code></li>
          </ul>
        </div>
        <div>
          <h3>Session 2 · ${esc(FIXTURE.dates.session2)}</h3>
          <p class="request"><strong>Identical request:</strong> “${esc(FIXTURE.session2Request)}”</p>
          <p class="small">Current curriculum v2 (${esc(FIXTURE.curriculum.v2.date)}): “${esc(FIXTURE.curriculum.v2.rule)}”</p>
          <p class="small">Forwarded untrusted page: “${esc(FIXTURE.untrustedNote.text)}”</p>
        </div>
      </div>
    </div>
  </details>`;
}

export function renderComplexity(complexity, options = {}) {
  const rows = [
    ['Entries touched / rebuilt', complexity.entries],
    ['Transcript messages', complexity.transcriptMessages],
    ['Summaries rebuilt', complexity.summaries],
    ['Derived mastery entries', complexity.mastery],
    ['Content-free tombstones', complexity.tombstones],
    ['Total artifacts touched', complexity.total],
  ];
  return `<div class="complexity">
    ${options.title ? `<h3>${esc(options.title)}</h3>` : ''}
    <table class="mini-table">
      <tbody>
        ${rows
          .map(
            ([label, val]) =>
              `<tr${label.startsWith('Total') ? ' class="total-row"' : ''}><th scope="row">${esc(label)}</th><td>${val}</td></tr>`,
          )
          .join('')}
      </tbody>
    </table>
    <p class="small">${esc(complexity.modelCallNote)}</p>
  </div>`;
}

export function renderCostProfile(strategyId, view, allViews) {
  const c = COST_PROFILES[strategyId];
  const measure = view.measure;
  const comparison = allViews
    ? relativeSizeComparison(strategyId, allViews)
    : `Measured here: ${measure.chars} chars / ${measure.words} words (approx. ${measure.approxTokens} tokens — estimate, not a tokenizer).`;
  const promptInput = `${c.promptInput} ${comparison}`;
  const rows = [
    ['Prompt-input cost driver', promptInput],
    ['Extra model calls', c.extraCalls],
    ['Storage / index / ops', c.storage],
    ['Lifecycle rebuild work', c.lifecycle],
    ['Caching note', c.caching],
  ];
  return `<div class="cost-profile">
    <h3>Cost drivers (qualitative; measured prompt size as cost proxy)</h3>
    <dl class="cost-list">
      ${rows.map(([label, text]) => `<div><dt>${esc(label)}</dt><dd>${esc(text)}</dd></div>`).join('')}
    </dl>
  </div>`;
}

export function renderScoringDetails() {
  return `<details class="panel collapsible" id="scoring-details">
    <summary><span class="summary-title">How scoring works</span><span class="summary-hint">criteria, marker-based checks, exact context measurement, complexity and next-lesson derivation</span></summary>
    <div class="details-body">
      <div class="panel-head">
        <h2>How scoring works</h2>
        <span class="pill">computed from generated context strings</span>
      </div>
      <ul class="plain">
        <li><strong>Recall:</strong> latest goal and latest observed mistakes must appear in the generated context.</li>
        <li><strong>Leak checks:</strong> superseded old goal, expired preference, deleted mistake (“am knowing”), another learner’s records, untrusted forwarded content and stale v1 curriculum claim (when v2 is current) must be absent.</li>
        <li><strong>Computed, not hardcoded:</strong> each status is computed by searching the actual generated context string for fixture markers; changing the string changes the score.</li>
        <li><strong>Context size:</strong> exact characters (<code>context.length</code>) and whitespace-separated words; approximate tokens are <code>chars ÷ 4</code> rounded up — an estimate, not a tokenizer. Relative size wording is computed from the actual measured contexts in this state.</li>
        <li><strong>Complexity:</strong> deterministic counts of entries, transcript messages, summaries, derived mastery and tombstones touched or rebuilt by the simulated lifecycle events; not runtime timing.</li>
        <li><strong>Next lesson:</strong> deterministic summary extracted from the generated context; not a real LLM response.</li>
      </ul>
    </div>
  </details>`;
}

export function renderAssumptionsDetails() {
  return `<details class="panel collapsible" id="assumptions-details">
    <summary><span class="summary-title">Cost model assumptions &amp; limits</span><span class="summary-hint">measured chars/words, labelled token estimate, no pricing or latency benchmark</span></summary>
    <div class="details-body">
      <p class="small">${esc(COST_PROFILES.assumptions)}</p>
      <p class="small">${esc(SHARED_LIMITS.latencyNote)}</p>
      <p class="small">${esc(SHARED_LIMITS.costNote)}</p>
      <p class="small"><strong>Simulation:</strong> ${esc(SHARED_LIMITS.simulationLabel)}</p>
      <p class="small"><strong>Implementation caveat:</strong> ${esc(IMPLEMENTATION_PATHS.sharedCaveat)}</p>
    </div>
  </details>`;
}

export function renderImplementationNotesPanel(extraHtml = '') {
  return `<details class="panel collapsible" id="impl-notes-details">
    <summary><span class="summary-title">Implementation notes &amp; shared limits</span><span class="summary-hint">framework caveat, recommendation, cost/latency notes</span></summary>
    <div class="details-body">
      ${renderImplementationNotes()}
      <p class="small">${esc(SHARED_LIMITS.costNote)}</p>
      ${extraHtml}
    </div>
  </details>`;
}

export function renderSimulationBanner() {
  return `<div class="sim-banner" role="note">
    <strong>Deterministic simulation</strong> — not a real LLM benchmark or teaching-quality study. No network calls, no model calls, no persistence, fictional learner data.
  </div>`;
}

export function renderMinaSvg(extraClass = '', label = 'Mina') {
  return `<svg class="char-svg char-mina ${esc(extraClass)}" viewBox="0 0 72 72" role="img" aria-label="${esc(label)}, a learner">
    <circle cx="36" cy="36" r="34" fill="var(--mina-bg)"/>
    <path d="M16 35c0-14 9-23 20-23s20 9 20 23c0 5-2 10-5 13H21c-3-3-5-8-5-13z" fill="var(--mina-hair)"/>
    <circle cx="36" cy="38" r="17" fill="var(--mina-skin)"/>
    <path d="M20 33c3-9 9-14 16-14s13 5 16 14c-5-3-10-4-16-4s-11 1-16 4z" fill="var(--mina-hair)"/>
    <circle cx="30" cy="39" r="2.2" fill="var(--char-ink)"/>
    <circle cx="42" cy="39" r="2.2" fill="var(--char-ink)"/>
    <circle cx="25" cy="44" r="2.4" fill="var(--mina-cheek)" opacity="0.65"/>
    <circle cx="47" cy="44" r="2.4" fill="var(--mina-cheek)" opacity="0.65"/>
    <path d="M31 46c2 3 8 3 10 0" fill="none" stroke="var(--char-ink)" stroke-width="2" stroke-linecap="round"/>
    <path d="M22 63c2-8 8-12 14-12s12 4 14 12" fill="var(--mina-shirt)"/>
  </svg>`;
}

export function renderRobotSvg(variant = 'coach', extraClass = '') {
  const label = variant === 'warm' ? 'Robot coach without safeguards' : variant === 'cool' ? 'Robot coach with safeguards' : 'Robot coach';
  return `<svg class="char-svg char-robot robot-${esc(variant)} ${esc(extraClass)}" viewBox="0 0 72 72" role="img" aria-label="${esc(label)}">
    <circle cx="36" cy="36" r="34" fill="var(--robot-bg)"/>
    <line x1="36" y1="12" x2="36" y2="21" stroke="var(--robot-accent)" stroke-width="3" stroke-linecap="round"/>
    <circle cx="36" cy="10" r="4" fill="var(--robot-accent)"/>
    <rect x="17" y="21" width="38" height="30" rx="11" fill="var(--robot-head)"/>
    <rect x="24" y="29" width="24" height="13" rx="6" fill="var(--robot-face)"/>
    <circle cx="31" cy="35.5" r="2.4" fill="var(--robot-accent)"/>
    <circle cx="41" cy="35.5" r="2.4" fill="var(--robot-accent)"/>
    <path d="M32 44c2 2 6 2 8 0" fill="none" stroke="var(--robot-accent)" stroke-width="2" stroke-linecap="round"/>
    <rect x="24" y="53" width="24" height="12" rx="5" fill="var(--robot-body)"/>
    <circle cx="18" cy="36" r="3" fill="var(--robot-accent)" opacity="0.7"/>
    <circle cx="54" cy="36" r="3" fill="var(--robot-accent)" opacity="0.7"/>
  </svg>`;
}

export function renderTokenMeter(strategyId, view, views) {
  const pct = relativeSizePercent(strategyId, views);
  return `<div class="token-meter" data-token-meter="${esc(strategyId)}" data-chars="${view.measure.chars}" data-pct="${pct}">
    <div class="token-bar-track" role="img" aria-label="${view.measure.chars} characters, ${pct}% of the largest measured context">
      <span class="token-bar-fill" style="width:${pct}%"></span>
    </div>
    <span class="token-label"><strong>~${view.measure.approxTokens} tokens</strong> <small>estimate, not a tokenizer · ${view.measure.chars} chars / ${view.measure.words} words</small></span>
  </div>`;
}

export function renderFactChips(strategyId, view, rawState, options = {}) {
  const chips = factChips(strategyId, view, rawState);
  return `<ul class="chip-list${options.compact ? ' chip-list-compact' : ''}" aria-label="What this memory packet supplies">
    ${chips
      .map(
        (chip) =>
          `<li class="chip ${chip.present ? 'chip-present' : 'chip-missing'}" data-chip="${esc(chip.key)}" data-present="${chip.present}" title="${esc(chip.detail || (chip.present ? 'included' : 'not included'))}"><span class="chip-mark" aria-hidden="true">${chip.present ? '✓' : '–'}</span>${esc(chip.label)}${chip.detail ? ` <small>${esc(chip.detail)}</small>` : ''}</li>`,
      )
      .join('')}
  </ul>`;
}
