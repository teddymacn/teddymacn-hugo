// Demo 2: Can the coach really forget? (interactive comic strip)

import {
  FIXTURE,
  MEMORY_STRATEGIES,
  NO_MEMORY_STRATEGY,
  ALL_STRATEGIES,
  ALL_SAFEGUARDS_ON,
  CHECK_KEYS,
  BASE_STATE,
  REBUILD_MODEL_NOTES,
} from './fixture.mjs';
import {
  buildStrategyView,
  summarizeOutcome,
  explainDifference,
} from './engine.mjs';
import {
  esc,
  badge,
  annotateContext,
  renderMetrics,
  renderScoreList,
  renderImplementation,
  renderFixtureDetails,
  renderComplexity,
  renderCostProfile,
  renderScoringDetails,
  renderAssumptionsDetails,
  renderImplementationNotesPanel,
  renderSimulationBanner,
  renderMinaSvg,
  renderRobotSvg,
} from './ui-shared.mjs';

const SCENE_COUNT = 4;

const FORGET_STATE = { ...BASE_STATE, forgotten: true };
const ISOLATE_STATE = { ...BASE_STATE, learner: 'leo' };

const EXTRA_CASES = [
  { id: 'forget', label: 'Forget', state: FORGET_STATE },
  { id: 'expire', label: 'Expire preference', state: { ...BASE_STATE, prefExpired: true } },
  { id: 'untrusted', label: 'Untrusted note', state: { ...BASE_STATE, untrustedAttempt: true } },
  { id: 'curriculum', label: 'Update curriculum', state: { ...BASE_STATE, curriculum: 'v2' } },
];

let scene = 1;
let evidenceCase = 'forget';

function buildViewsFor(state, lifecycle) {
  return ALL_STRATEGIES.map((strategy) =>
    buildStrategyView(strategy.id, {
      state,
      safeguards: ALL_SAFEGUARDS_ON,
      lifecycle: strategy.kind === 'memory' ? lifecycle : false,
    }),
  );
}

function viewOf(views, id) {
  return views.find((v) => v.strategyId === id);
}

function coachReply(context, learnerId = 'mina') {
  const errors = FIXTURE.learners[learnerId].errors;
  const present = errors.filter((e) => context.includes(e.marker));
  if (present.length === 0) return 'I don’t recall a mistake to practise today.';
  return `Let’s practise ${present.map((e) => `“${e.shortCorrection}” instead of “${e.marker}”`).join('; ')}.`;
}

function artifactStatus(views, strategyId, mode) {
  const view = viewOf(views, strategyId);
  const has = view.context.includes('am knowing');
  if (mode === 'naive') {
    return {
      has,
      text: has ? 'still mentions “am knowing”' : 'clean',
      tone: has ? 'bad' : 'good',
    };
  }
  if (has) return { has, text: 'still mentions “am knowing”', tone: 'bad' };
  if (strategyId === 'replay') return { has, text: 'redacted', tone: 'good' };
  if (strategyId === 'summary') return { has, text: 'rebuilt without it', tone: 'good' };
  const tombstones = (view.ledger || []).filter((e) => e.type === 'tombstone').length;
  return { has, text: `deleted; ${tombstones} content-free tombstones`, tone: 'good' };
}

function renderScene1(baseViews) {
  const artifacts = [
    { label: 'History', view: viewOf(baseViews, 'replay') },
    { label: 'Summary', view: viewOf(baseViews, 'summary') },
    { label: 'Retrieved records', view: viewOf(baseViews, 'selective') },
  ];
  const artifactChips = artifacts
    .map((a) => {
      const has = a.view.context.includes('am knowing');
      return `<span class="chip ${has ? 'chip-bad' : 'chip-good'}" data-artifact="${esc(a.label)}">${esc(a.label)}: ${has ? 'mentions “am knowing”' : 'clean'}</span>`;
    })
    .join('');
  return `<section class="comic-scene" data-comic-scene="1" aria-label="Scene 1: Mina asks to forget">
    <div class="scene-grid scene-one-grid">
      <div class="character-block">
        <div class="speech speech-mina"><span class="speaker">Mina</span>“Forget that I said I struggle with this grammar point.”</div>
        ${renderMinaSvg()}
      </div>
      <div class="character-block">
        ${renderRobotSvg('coach')}
        <div class="speech speech-robot"><span class="speaker">Coach</span>“Where is that lesson stored? I may have more than one copy.”</div>
      </div>
    </div>
    <div class="scene-chips" aria-label="Where the lesson lives">
      ${artifactChips}
    </div>
    <p class="comic-caption"><strong>Scene 1 · Mina asks to forget.</strong> The mistake lives in the transcript history, the rolling summary and the retrieved records. Deleting one visible card may not remove the others.</p>
  </section>`;
}

function renderScene2(forgetWith, forgetWithout) {
  const rows = [
    { label: 'History', strategyId: 'replay' },
    { label: 'Summary', strategyId: 'summary' },
    { label: 'Retrieved records', strategyId: 'selective' },
  ];
  const naiveRows = rows
    .map((r) => {
      const s = artifactStatus(forgetWithout, r.strategyId, 'naive');
      return `<li class="artifact-row artifact-${esc(s.tone)}" data-artifact-row="${esc(r.label)}"><span>${esc(r.label)}</span><strong>${esc(s.text)}</strong></li>`;
    })
    .join('');
  const safeRows = rows
    .map((r) => {
      const s = artifactStatus(forgetWith, r.strategyId, 'with');
      return `<li class="artifact-row artifact-${esc(s.tone)}" data-artifact-row="${esc(r.label)}"><span>${esc(r.label)}</span><strong>${esc(s.text)}</strong></li>`;
    })
    .join('');
  const naiveLeaks = rows.some((r) => artifactStatus(forgetWithout, r.strategyId, 'naive').has);
  const safeLeaks = rows.some((r) => artifactStatus(forgetWith, r.strategyId, 'with').has);
  let caption;
  if (naiveLeaks && !safeLeaks) {
    caption = 'Hiding the visible card is not enough: history, summary and retrieved records still contain “am knowing”. Removing its influence everywhere cleans all three and leaves content-free tombstones.';
  } else if (!naiveLeaks && !safeLeaks) {
    caption = 'All copies of “am knowing” are already gone in this state.';
  } else {
    caption = 'Some copies of “am knowing” remain — see the artifact rows below.';
  }
  return `<section class="comic-scene" data-comic-scene="2" hidden aria-label="Scene 2: Two ways to forget">
    <p class="comic-caption"><strong>Scene 2 · Two ways to forget.</strong> ${esc(caption)}</p>
    <div class="forget-grid">
      <article class="forget-panel forget-naive">
        <div class="storage-head">${renderRobotSvg('warm', 'char-small')}<h3>Delete only the visible card</h3></div>
        <div class="visible-card-demo" aria-hidden="true"><span class="visible-card crossed">am knowing</span><small>visible memory card hidden</small></div>
        <ul class="artifact-list">${naiveRows}</ul>
        <p class="small">Without safeguards: the mistake can still come back from history, summary or retrieved records.</p>
      </article>
      <article class="forget-panel forget-safe">
        <div class="storage-head">${renderRobotSvg('cool', 'char-small')}<h3>Remove it everywhere</h3></div>
        <div class="visible-card-demo" aria-hidden="true"><span class="visible-card safe">am knowing</span><small>history redacted · summary rebuilt · records deleted</small></div>
        <ul class="artifact-list">${safeRows}</ul>
        <p class="small">With safeguards: the mistake is removed from history, summary, derived mastery and retrieval; only content-free tombstones remain.</p>
      </article>
    </div>
  </section>`;
}

function renderScene3(forgetWith, forgetWithout) {
  const naiveView = viewOf(forgetWithout, 'selective');
  const safeView = viewOf(forgetWith, 'selective');
  const naiveMentions = naiveView.context.includes('am knowing');
  const safeMentions = safeView.context.includes('am knowing');
  const naiveReply = coachReply(naiveView.context);
  const safeReply = coachReply(safeView.context);
  let caption;
  if (naiveMentions && !safeMentions) {
    caption = 'Mina returns. One coach still brings up “am knowing”; the other has removed it from the memory it reads.';
  } else if (!naiveMentions && !safeMentions) {
    caption = 'Mina returns. Neither coach mentions “am knowing” in this state.';
  } else {
    caption = 'Mina returns. Both coaches still see “am knowing” in this state.';
  }
  return `<section class="comic-scene" data-comic-scene="3" hidden aria-label="Scene 3: Mina returns">
    <p class="comic-caption"><strong>Scene 3 · Mina returns.</strong> ${esc(caption)}</p>
    <div class="coach-grid">
      <article class="coach-panel coach-naive">
        <div class="storage-head">${renderRobotSvg('warm', 'char-small')}<h3>Coach without safeguards</h3></div>
        <div class="speech speech-coach"><span class="speaker">Coach says</span>“${esc(naiveReply)}”</div>
        <p class="small">Reads ${naiveView.measure.chars} chars (~${naiveView.measure.approxTokens} tokens estimate). Mentions “am knowing”: <strong>${naiveMentions ? 'yes' : 'no'}</strong>.</p>
      </article>
      <article class="coach-panel coach-safe">
        <div class="storage-head">${renderRobotSvg('cool', 'char-small')}<h3>Coach with safeguards</h3></div>
        <div class="speech speech-coach"><span class="speaker">Coach says</span>“${esc(safeReply)}”</div>
        <p class="small">Reads ${safeView.measure.chars} chars (~${safeView.measure.approxTokens} tokens estimate). Mentions “am knowing”: <strong>${safeMentions ? 'yes' : 'no'}</strong>.</p>
      </article>
    </div>
  </section>`;
}

function renderScene4(isoWith, isoWithout) {
  const naiveView = viewOf(isoWithout, 'selective');
  const safeView = viewOf(isoWith, 'selective');
  const mina = FIXTURE.learners.mina;
  const leo = FIXTURE.learners.leo;
  const naiveMinaMarkers = mina.contentMarkers.filter((m) => naiveView.context.includes(m));
  const safeMinaMarkers = mina.contentMarkers.filter((m) => safeView.context.includes(m));
  const naiveLeaks = naiveMinaMarkers.length > 0;
  const safeLeaks = safeMinaMarkers.length > 0;
  const naiveReply = naiveLeaks
    ? `Leo’s goal is “${leo.goals.old.text}”, but I also see Mina’s “${naiveMinaMarkers[0]}”.`
    : `Only Leo: “${leo.goals.old.text}” and “${leo.errors[0].marker}”.`;
  const safeReply = safeLeaks
    ? `Leo’s goal is “${leo.goals.old.text}”, but I also see Mina’s “${safeMinaMarkers[0]}”.`
    : `Only Leo: “${leo.goals.old.text}” and “${leo.errors[0].marker}”.`;
  let caption;
  if (naiveLeaks && !safeLeaks) {
    caption = 'Isolation keeps Mina’s records out of Leo’s lesson. Without it, Mina’s records leak into the coach’s packet.';
  } else if (!naiveLeaks && !safeLeaks) {
    caption = 'Both coaches show only Leo’s records in this state.';
  } else {
    caption = 'Mina’s records appear in Leo’s packet — see the replies.';
  }
  return `<section class="comic-scene" data-comic-scene="4" hidden aria-label="Scene 4: Switching learners">
    <p class="comic-caption"><strong>Another scene · Switching learners.</strong> ${esc(caption)}</p>
    <div class="scene-grid scene-one-grid">
      <div class="character-block">
        <div class="speech speech-mina"><span class="speaker">Leo</span>“Let’s practise ordering food at a café.”</div>
        ${renderMinaSvg('', 'Leo')}
      </div>
      <div class="character-block">
        ${renderRobotSvg('coach')}
        <div class="speech speech-robot"><span class="speaker">Leo’s lesson</span>“I am liking pizza.”</div>
      </div>
    </div>
    <div class="coach-grid">
      <article class="coach-panel coach-naive">
        <div class="storage-head">${renderRobotSvg('warm', 'char-small')}<h3>Coach without safeguards</h3></div>
        <div class="speech speech-coach"><span class="speaker">Coach says</span>“${esc(naiveReply)}”</div>
      </article>
      <article class="coach-panel coach-safe">
        <div class="storage-head">${renderRobotSvg('cool', 'char-small')}<h3>Coach with safeguards</h3></div>
        <div class="speech speech-coach"><span class="speaker">Coach says</span>“${esc(safeReply)}”</div>
      </article>
    </div>
  </section>`;
}

function renderLedger(state, view) {
  const entries = view.ledger || [];
  const statusOrder = ['active', 'superseded', 'expired', 'deleted', 'rejected'];
  const counts = Object.fromEntries(statusOrder.map((s) => [s, entries.filter((e) => e.status === s).length]));
  const summary = statusOrder
    .map((s) => `<span class="ledger-count ledger-${esc(s)}">${esc(s)}: ${counts[s]}</span>`)
    .join('');
  const cards = entries
    .map((entry) => {
      const scope =
        entry.learnerId === 'shared'
          ? 'shared curriculum'
          : FIXTURE.learners[entry.learnerId]
            ? FIXTURE.learners[entry.learnerId].name
            : entry.learnerId;
      const body = entry.contentFree
        ? `<p class="content-free">Content removed — content-free record${entry.deletedId ? ` (deleted id: ${esc(entry.deletedId)})` : ''}${entry.status === 'rejected' ? ' — rejected write, not stored in memory' : ''}.</p>`
        : `<p class="entry-text">${esc(entry.text)}</p>`;
      const meta = [
        entry.provenance ? `source: ${entry.provenance}` : '',
        entry.date ? `date: ${entry.date}` : '',
        entry.validUntil ? `valid until: ${entry.validUntil}` : '',
        entry.evidence ? `evidence: ${entry.evidence}` : '',
        entry.supersedes ? `supersedes: ${entry.supersedes}` : '',
        entry.supersededBy ? `superseded by: ${entry.supersededBy}` : '',
      ].filter(Boolean);
      return `<article class="ledger-entry ledger-status-${esc(entry.status)}" data-entry-id="${esc(entry.id)}" data-entry-status="${esc(entry.status)}">
        <header class="ledger-entry-head">
          <code class="entry-id">${esc(entry.id)}</code>
          <span class="entry-type">${esc(entry.type)}</span>
          <span class="entry-scope">${esc(scope)}</span>
          ${badge(entry.status)}
          <span class="pill ${entry.included ? 'pill-ok' : ''}">${entry.included ? 'in current context' : 'not retrieved'}</span>
        </header>
        ${body}
        <p class="ledger-meta small">${esc(meta.join(' · '))}</p>
      </article>`;
    })
    .join('');
  return `<div class="ledger-summary">${summary}<span class="pill">With safeguards · ${entries.length} records</span></div>
    <div class="ledger-list">${cards}</div>`;
}

function renderEvidenceContent() {
  const event = EXTRA_CASES.find((e) => e.id === evidenceCase) || EXTRA_CASES[0];
  const state = event.state;
  const views = buildViewsFor(state, true);
  const naiveViews = buildViewsFor(state, false);
  const selectiveView = viewOf(views, 'selective');
  const outcomeRows = MEMORY_STRATEGIES.map((strategy) => {
    const withOutcome = summarizeOutcome(strategy.id, viewOf(views, strategy.id), state);
    const withoutOutcome = summarizeOutcome(strategy.id, viewOf(naiveViews, strategy.id), state);
    return `<li><strong>${esc(strategy.name)}:</strong> with safeguards — ${esc(withOutcome.outcome)}; without safeguards — ${esc(withoutOutcome.outcome)}</li>`;
  }).join('');

  const strategyDetails = MEMORY_STRATEGIES.map((strategy) => {
    const view = viewOf(views, strategy.id);
    return `<details class="evidence-strategy" data-evidence-strategy="${esc(strategy.id)}">
      <summary>${esc(strategy.name)} — context, scoring, complexity, cost</summary>
      <div class="details-body">
        ${renderMetrics(view.measure)}
        <h4>Exact context</h4>
        <pre class="context" tabindex="0" aria-label="Exact generated context for ${esc(strategy.name)}">${annotateContext(view.context, state)}</pre>
        <h4>Computed checks</h4>
        ${renderScoreList(view.score)}
        ${renderComplexity(view.complexity, { title: 'Artifacts touched / rebuilt in this state' })}
        ${renderCostProfile(strategy.id, view, views)}
        ${renderImplementation(strategy.id)}
      </div>
    </details>`;
  }).join('');

  const diffs = MEMORY_STRATEGIES.map((strategy) => {
    const diff = explainDifference(strategy.id, state, ALL_SAFEGUARDS_ON);
    const items = diff.differences
      .map((d) => `<li><strong>${esc(d.label)}:</strong> With safeguards ${badge(d.lifecycleStatus)} vs Without safeguards ${badge(d.naiveStatus)}.</li>`)
      .join('');
    return `<div><strong>${esc(strategy.name)}:</strong>${items ? `<ul class="diff-list">${items}</ul>` : ' no score difference in this state.'}</div>`;
  }).join('');

  const noneView = viewOf(views, 'none');
  return `<section class="evidence-section">
      <h3>${esc(event.label)} — computed outcomes</h3>
      <ul class="plain">${outcomeRows}</ul>
    </section>
    <section class="evidence-section">
      <h3>Selective-memory ledger (with safeguards)</h3>
      <p class="small">Active, superseded, expired, deleted and rejected records, with content-free tombstones kept on demand.</p>
      ${renderLedger(state, selectiveView)}
    </section>
    <section class="evidence-section">
      <h3>Strategy evidence</h3>
      ${strategyDetails}
    </section>
    <section class="evidence-section">
      <h3>What safeguards changed</h3>
      ${diffs}
    </section>
    <section class="evidence-section">
      <h3>No memory reference</h3>
      <p class="small">${esc(NO_MEMORY_STRATEGY.name)}: ${esc(noneView.shortNextLesson)} · ${noneView.measure.chars} chars / ${noneView.measure.words} words (approx. ${noneView.measure.approxTokens} tokens, estimate, not a tokenizer). ${esc(REBUILD_MODEL_NOTES.none)}</p>
    </section>
    ${renderFixtureDetails()}
    ${renderScoringDetails()}
    ${renderAssumptionsDetails()}
    ${renderImplementationNotesPanel()}`;
}

function renderShell() {
  const baseViews = buildViewsFor(BASE_STATE, true);
  const forgetWith = buildViewsFor(FORGET_STATE, true);
  const forgetWithout = buildViewsFor(FORGET_STATE, false);
  const isoWith = buildViewsFor(ISOLATE_STATE, true);
  const isoWithout = buildViewsFor(ISOLATE_STATE, false);
  const dots = Array.from({ length: SCENE_COUNT }, (_, i) => `<span class="story-dot${i === 0 ? ' active' : ''}" data-story-dot="${i + 1}" aria-hidden="true"></span>`).join('');
  const extraButtons = EXTRA_CASES.map(
    (c) =>
      `<button type="button" class="btn btn-small${c.id === evidenceCase ? ' active' : ''}" data-evidence-case="${esc(c.id)}" data-focus-id="evidence-${esc(c.id)}" aria-pressed="${c.id === evidenceCase}">${esc(c.label)}</button>`,
  ).join('');

  return `<main class="shell">
    <header class="hero">
      <p class="eyebrow">Interactive comic strip · simulated example</p>
      <h1>Can the coach really forget?</h1>
      <p class="deck">Mina asks her coach to forget a mistake. Follow what happens to the visible card — and to the history, summary and records behind it.</p>
      ${renderSimulationBanner()}
    </header>

    <div class="body">
      <section class="comic-strip panel" id="comic-strip" aria-label="Comic strip: Can the coach really forget?">
        <div class="strip-head">
          <div class="story-progress"><span id="scene-counter">Scene 1 of ${SCENE_COUNT}</span><span class="story-dots" aria-hidden="true">${dots}</span></div>
          <p class="small" id="story-status" role="status" aria-live="polite">Use Next scene to follow Mina’s request.</p>
        </div>
        <div class="story-controls">
          <button type="button" class="btn btn-secondary" id="story-replay" data-focus-id="story-replay">Replay</button>
          <button type="button" class="btn btn-primary btn-large" id="story-next" data-focus-id="story-next">Next scene</button>
        </div>
        ${renderScene1(baseViews)}
        ${renderScene2(forgetWith, forgetWithout)}
        ${renderScene3(forgetWith, forgetWithout)}
        ${renderScene4(isoWith, isoWithout)}
      </section>

      <details class="panel collapsible" id="curious-details">
        <summary><span class="summary-title">For the curious: full comparison &amp; evidence</span><span class="summary-hint">extra cases, ledger, contexts, scoring, complexity, cost, implementation and full fixture</span></summary>
        <div class="details-body">
          <h3>Extra cases</h3>
          <div class="extra-events">${extraButtons}</div>
          <p class="small">These cases stay out of the story; the story shows Forget and switching learners.</p>
          <div id="evidence-content">${renderEvidenceContent()}</div>
        </div>
      </details>
    </div>
  </main>`;
}

function renderApp() {
  document.getElementById('app').innerHTML = renderShell();
  const root = document.getElementById('app');
  const nextBtn = root.querySelector('#story-next');
  const status = root.querySelector('#story-status');
  const counter = root.querySelector('#scene-counter');

  function updateStory() {
    root.querySelectorAll('[data-comic-scene]').forEach((el) => {
      const n = Number(el.dataset.comicScene);
      const active = n === scene;
      el.hidden = !active;
      el.classList.toggle('is-active', active);
    });
    root.querySelectorAll('[data-story-dot]').forEach((dot) => {
      dot.classList.toggle('active', Number(dot.dataset.storyDot) === scene);
    });
    counter.textContent = `Scene ${scene} of ${SCENE_COUNT}`;
    nextBtn.textContent = scene < SCENE_COUNT ? 'Next scene' : 'Play again';
    nextBtn.dataset.action = scene < SCENE_COUNT ? 'next' : 'play-again';
  }

  function updateEvidence() {
    root.querySelector('#evidence-content').innerHTML = renderEvidenceContent();
    root.querySelectorAll('[data-evidence-case]').forEach((btn) => {
      const active = btn.dataset.evidenceCase === evidenceCase;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  root.addEventListener('click', (event) => {
    if (event.target.closest('#story-next')) {
      if (scene < SCENE_COUNT) {
        scene += 1;
        updateStory();
        status.textContent = `Scene ${scene} of ${SCENE_COUNT}.`;
      } else {
        scene = 1;
        updateStory();
        status.textContent = 'Play again: back to scene 1.';
      }
      return;
    }
    if (event.target.closest('#story-replay')) {
      scene = 1;
      updateStory();
      status.textContent = 'Replay: back to scene 1.';
      return;
    }
    const caseBtn = event.target.closest('[data-evidence-case]');
    if (caseBtn) {
      evidenceCase = caseBtn.dataset.evidenceCase;
      updateEvidence();
    }
  });

  updateStory();
  document.documentElement.dataset.widgetReady = '1';
}

renderApp();
