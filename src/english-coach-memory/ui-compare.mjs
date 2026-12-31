// Demo 1: How does the coach remember? (interactive comic strip)

import {
  FIXTURE,
  MEMORY_STRATEGIES,
  ALL_STRATEGIES,
  WIDGET1_STATE,
  ALL_SAFEGUARDS_ON,
} from './fixture.mjs';
import {
  buildStrategyView,
  complexityWorkload,
  dynamicTradeoff,
  sendSentence,
  storyWhySentence,
} from './engine.mjs';
import {
  esc,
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
  renderTokenMeter,
  renderFactChips,
} from './ui-shared.mjs';

const SCENE_COUNT = 3;
let scene = 1;
let recallStarted = false;

function buildViews() {
  return ALL_STRATEGIES.map((strategy) =>
    buildStrategyView(strategy.id, {
      state: WIDGET1_STATE,
      safeguards: ALL_SAFEGUARDS_ON,
      lifecycle: strategy.kind === 'memory',
    }),
  );
}

function summaryNotebookDetails(view) {
  const text = view.context;
  const match = /Rolling summary v(\d+)/.exec(text);
  const version = match ? match[1] : '1';
  const mina = FIXTURE.learners.mina;
  const goal = text.includes(mina.goals.old.text)
    ? mina.goals.old.text
    : text.includes(mina.goals.new.text)
      ? mina.goals.new.text
      : '';
  const mistakes = mina.errors.filter((e) => text.includes(e.marker)).map((e) => e.marker);
  const pref = text.includes(mina.preference.marker);
  return { version, goal, mistakes, pref };
}

function renderReadStack(strategyId, view) {
  const lines = view.context.split('\n').filter((l) => l.startsWith('- ')).length;
  if (strategyId === 'replay') {
    const count = Math.max(1, lines);
    return `<div class="read-stack read-stack-replay" aria-hidden="true">${Array.from({ length: count }, (_, i) => `<span class="stack-bubble" style="--i:${i}"></span>`).join('')}</div>`;
  }
  if (strategyId === 'summary') {
    const details = summaryNotebookDetails(view);
    const notebookLines = [
      details.goal ? `Goal: ${details.goal}` : '',
      details.mistakes.length ? `Mistakes: ${details.mistakes.join(', ')}` : '',
      details.pref ? `Preference: ${FIXTURE.learners.mina.preference.marker}` : '',
    ].filter(Boolean);
    return `<div class="read-stack read-stack-summary" data-read-stack="summary">
      <span class="stack-notebook">
        ${notebookLines.map((line) => `<span class="notebook-line">${esc(line)}</span>`).join('')}
      </span>
      <span class="stack-caption">short notebook summary · version ${esc(details.version)}</span>
    </div>`;
  }
  const count = Math.max(1, lines);
  return `<div class="read-stack read-stack-selective" aria-hidden="true">${Array.from({ length: count }, (_, i) => `<span class="stack-card" style="--i:${i}"></span>`).join('')}</div>`;
}

function renderScene1() {
  const mina = FIXTURE.learners.mina;
  return `<section class="comic-scene" data-comic-scene="1" aria-label="Scene 1: Session 1">
    <div class="scene-grid scene-one-grid">
      <div class="character-block">
        <div class="speech speech-mina"><span class="speaker">Mina</span>“I am knowing the answer.”</div>
        ${renderMinaSvg()}
      </div>
      <div class="character-block">
        ${renderRobotSvg('coach')}
        <div class="speech speech-robot"><span class="speaker">Coach</span>“We say <strong>I know the answer</strong>.”</div>
      </div>
    </div>
    <div class="scene-chips" aria-label="Lesson facts from session 1">
      <span class="fact-chip"><small>Goal</small>${esc(mina.goals.old.text)}</span>
      <span class="fact-chip fact-error"><small>Error 1</small>“${esc(mina.errors[0].observed)}”</span>
      <span class="fact-chip fact-error"><small>Error 2</small>“${esc(mina.errors[1].observed)}”</span>
      <span class="fact-chip"><small>Preference</small>${esc(mina.preference.text)} <small>(until 31 Jan)</small></span>
    </div>
    <p class="comic-caption"><strong>Scene 1 · Session 1.</strong> Mina sets a goal, makes two stative-verb mistakes and mentions a temporary preference. The coach corrects the first mistake.</p>
  </section>`;
}

function renderScene2(views) {
  const summaryView = views.find((v) => v.strategyId === 'summary');
  const versionMatch = /Rolling summary v(\d+)/.exec(summaryView.context);
  const summaryVersion = versionMatch ? versionMatch[1] : '1';
  return `<section class="comic-scene" data-comic-scene="2" hidden aria-label="Scene 2: A week passes">
    <p class="comic-caption"><strong>Scene 2 · A week passes.</strong> The coach can store the same lesson in three different ways.</p>
    <div class="storage-grid">
      <article class="storage-panel">
        <div class="storage-head">${renderRobotSvg('coach', 'char-small')}<h3>Full replay</h3></div>
        <div class="stack-bubbles" aria-label="A stack of chat bubbles">
          <span class="bubble-mini">Hi, I’m Mina…</span>
          <span class="bubble-mini">Goal: Build everyday speaking confidence</span>
          <span class="bubble-mini">I am knowing the answer.</span>
          <span class="bubble-mini">We say I know the answer.</span>
          <span class="bubble-mini">20-minute evening lessons…</span>
        </div>
        <p class="small">A stack of chat bubbles: the raw lesson is kept.</p>
      </article>
      <article class="storage-panel">
        <div class="storage-head">${renderRobotSvg('coach', 'char-small')}<h3>Rolling summary</h3></div>
        <div class="notebook" aria-label="A short notebook summary">
          <span>Goal: Build everyday speaking confidence</span>
          <span>Mistakes: “am knowing”, “is wanting”</span>
          <span>Preference: 20-minute evening lessons</span>
          <span class="notebook-meta">summary version ${esc(summaryVersion)} · source watermark</span>
        </div>
        <p class="small">A short notebook summary: compressed and rebuilt.</p>
      </article>
      <article class="storage-panel">
        <div class="storage-head">${renderRobotSvg('coach', 'char-small')}<h3>Selective memory</h3></div>
        <div class="memory-cards-visual" aria-label="Individual memory cards with evidence">
          <span class="memory-card-mini"><strong>goal</strong> active · learner-stated</span>
          <span class="memory-card-mini"><strong>error</strong> am knowing · evidence m3, m4</span>
          <span class="memory-card-mini"><strong>preference</strong> valid until 31 Jan</span>
          <span class="memory-card-mini"><strong>derived</strong> mastery + progress summary</span>
        </div>
        <p class="small">Individual memory cards: typed entries with evidence and status.</p>
      </article>
    </div>
  </section>`;
}

function renderScene3(views) {
  const noneView = views.find((v) => v.strategyId === 'none');
  const panels = MEMORY_STRATEGIES.map((strategy) => {
    const view = views.find((v) => v.strategyId === strategy.id);
    return `<article class="recall-panel" data-recall-strategy="${esc(strategy.id)}">
      <div class="recall-head">${renderRobotSvg('coach', 'char-small')}<h3>${esc(strategy.name)}</h3></div>
      <div class="recall-read">
        <p class="small"><strong>What this coach had to read:</strong> ${esc(sendSentence(strategy.id, view, WIDGET1_STATE))}</p>
        ${renderTokenMeter(strategy.id, view, views)}
        ${renderReadStack(strategy.id, view)}
        ${renderFactChips(strategy.id, view, WIDGET1_STATE, { compact: true })}
      </div>
      <div class="speech speech-coach recall-bubble">
        <span class="speaker">Coach says</span>
        “${esc(view.shortNextLesson)}”
      </div>
      <p class="small tradeoff-caption" data-tradeoff="${esc(strategy.id)}">${esc(dynamicTradeoff(strategy.id, views))}</p>
      <p class="small why-caption" data-why="${esc(strategy.id)}">${esc(storyWhySentence(strategy.id, views))}</p>
    </article>`;
  }).join('');

  return `<section class="comic-scene" data-comic-scene="3" hidden aria-label="Scene 3: Mina returns">
    <p class="comic-caption"><strong>Scene 3 · Mina returns.</strong> Each coach reads its own memory packet, recalls the same mistake and suggests practice.</p>
    <div class="recall-grid">${panels}</div>
    <section class="nomem-strip" aria-label="No memory reference" data-chars="${noneView.measure.chars}">
      <strong>No memory (reference):</strong>
      <span>${esc(noneView.shortNextLesson)}</span>
      <span class="nomem-size">~${noneView.measure.approxTokens} tokens (estimate, not a tokenizer)</span>
    </section>
  </section>`;
}

function renderEvidence(views) {
  const noneView = views.find((v) => v.strategyId === 'none');
  const strategyDetails = MEMORY_STRATEGIES.map((strategy) => {
    const view = views.find((v) => v.strategyId === strategy.id);
    const complexity = complexityWorkload(strategy.id);
    return `<details class="evidence-strategy" data-evidence-strategy="${esc(strategy.id)}">
      <summary>${esc(strategy.name)} — context, scoring, complexity, cost</summary>
      <div class="details-body">
        ${renderMetrics(view.measure)}
        <h4>Exact context</h4>
        <p class="legend"><span class="legend-good">current fact</span> <span class="legend-bad">stale / leaked / untrusted</span></p>
        <pre class="context" tabindex="0" aria-label="Exact generated context for ${esc(strategy.name)}">${annotateContext(view.context, WIDGET1_STATE)}</pre>
        <h4>Computed checks</h4>
        ${renderScoreList(view.score)}
        ${renderComplexity(complexity, { title: 'Update / deletion complexity — simulated lifecycle workload (all six events applied)' })}
        ${renderCostProfile(strategy.id, view, views)}
        ${renderImplementation(strategy.id)}
      </div>
    </details>`;
  }).join('');

  return `${strategyDetails}
    <section class="evidence-section">
      <h3>No memory reference</h3>
      <p class="small">${esc(noneView.shortNextLesson)} · ${noneView.measure.chars} chars / ${noneView.measure.words} words (approx. ${noneView.measure.approxTokens} tokens, estimate, not a tokenizer).</p>
    </section>
    ${renderFixtureDetails()}
    ${renderScoringDetails()}
    ${renderAssumptionsDetails()}
    ${renderImplementationNotesPanel()}`;
}

function renderApp() {
  const views = buildViews();
  const dots = Array.from({ length: SCENE_COUNT }, (_, i) => `<span class="story-dot${i === 0 ? ' active' : ''}" data-story-dot="${i + 1}" aria-hidden="true"></span>`).join('');

  document.getElementById('app').innerHTML = `
    <main class="shell">
      <header class="hero">
        <p class="eyebrow">Interactive comic strip · simulated example</p>
        <h1>How does the coach remember?</h1>
        <p class="deck">Mina is a fictional English learner. Follow one lesson as three robot coaches store it in different ways, then see what each one remembers when Mina returns.</p>
        ${renderSimulationBanner()}
      </header>

      <div class="body">
        <section class="comic-strip panel" id="comic-strip" aria-label="Comic strip: How does the coach remember?">
          <div class="strip-head">
            <div class="story-progress"><span id="scene-counter">Scene 1 of ${SCENE_COUNT}</span><span class="story-dots" aria-hidden="true">${dots}</span></div>
            <p class="small" id="story-status" role="status" aria-live="polite">Use Next scene to follow Mina’s lesson.</p>
          </div>
          <div class="story-controls">
            <button type="button" class="btn btn-secondary" id="story-replay" data-focus-id="story-replay">Replay</button>
            <button type="button" class="btn btn-primary btn-large" id="story-next" data-focus-id="story-next">Next scene</button>
          </div>
          ${renderScene1()}
          ${renderScene2(views)}
          ${renderScene3(views)}
        </section>

        <details class="panel collapsible" id="curious-details">
          <summary><span class="summary-title">For the curious: full comparison &amp; evidence</span><span class="summary-hint">exact contexts, scoring, complexity, cost, implementation and full fixture</span></summary>
          <div class="details-body">${renderEvidence(views)}</div>
        </details>
      </div>
    </main>`;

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
      if (n === 3) {
        el.classList.toggle('recall-started', recallStarted);
        el.dataset.started = String(recallStarted);
      }
      if (!active) el.classList.remove('recall-started');
    });
    root.querySelectorAll('[data-story-dot]').forEach((dot) => {
      dot.classList.toggle('active', Number(dot.dataset.storyDot) === scene);
    });
    counter.textContent = `Scene ${scene} of ${SCENE_COUNT}`;
    if (scene < SCENE_COUNT) {
      nextBtn.textContent = 'Next scene';
      nextBtn.dataset.action = 'next';
    } else if (!recallStarted) {
      nextBtn.textContent = 'Start next lesson';
      nextBtn.dataset.action = 'start-lesson';
    } else {
      nextBtn.textContent = 'Play again';
      nextBtn.dataset.action = 'play-again';
    }
  }

  root.addEventListener('click', (event) => {
    if (event.target.closest('#story-next')) {
      if (scene < SCENE_COUNT) {
        scene += 1;
        recallStarted = false;
        updateStory();
        status.textContent = `Scene ${scene} of ${SCENE_COUNT}.`;
      } else if (!recallStarted) {
        recallStarted = true;
        updateStory();
        status.textContent = 'Start next lesson: each coach recalls the mistake from its own memory packet.';
      } else {
        scene = 1;
        recallStarted = false;
        updateStory();
        status.textContent = 'Play again: back to scene 1.';
      }
      return;
    }
    if (event.target.closest('#story-replay')) {
      scene = 1;
      recallStarted = false;
      updateStory();
      status.textContent = 'Replay: back to scene 1.';
    }
  });

  updateStory();
  document.documentElement.dataset.widgetReady = '1';
}

renderApp();
