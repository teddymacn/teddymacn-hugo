import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  FIXTURE,
  ALL_STRATEGIES,
  MEMORY_STRATEGIES,
  NO_MEMORY_STRATEGY,
  SAFEGUARD_KEYS,
  ALL_SAFEGUARDS_ON,
  ALL_SAFEGUARDS_OFF,
  CHECK_KEYS,
  WIDGET1_STATE,
  BASE_STATE,
  WORKLOAD_STATE,
  IMPLEMENTATION_PATHS,
  COST_PROFILES,
  REBUILD_MODEL_NOTES,
  stateForStep,
  currentDate,
} from './fixture.mjs';
import {
  buildStrategyView,
  measureContext,
  scoreContext,
  checkDetail,
  deriveNextLesson,
  contextMarkers,
  explainDifference,
  safeguardEffects,
  complexityWorkload,
  relativeSizeComparison,
  shortSizePhrase,
  dynamicTradeoff,
  relativeVariantSizeNote,
  summarizeOutcome,
  relativeSizePercent,
  factChips,
  sendSentence,
  storyWhySentence,
  resultChips,
} from './engine.mjs';
import { BUILT_FILES, buildAll } from './build.mjs';

const built = buildAll();
const compareHtml = readFileSync(BUILT_FILES.compare.path, 'utf8');
const lifecycleHtml = readFileSync(BUILT_FILES.lifecycle.path, 'utf8');

const memoryIds = MEMORY_STRATEGIES.map((s) => s.id);

function statusMap(view) {
  return Object.fromEntries(CHECK_KEYS.map((k) => [k, view.score[k].status]));
}

function allPass(view) {
  for (const key of CHECK_KEYS) {
    assert.equal(view.score[key].status, 'pass', `${view.strategyId} ${key} should pass`);
  }
}

test('shared fixture: fixed January 2026 dates, two stative errors, preference, untrusted note, two learners', () => {
  assert.equal(FIXTURE.dates.session1, '2026-01-12');
  assert.equal(FIXTURE.dates.session2, '2026-01-20');
  assert.equal(FIXTURE.dates.preferenceExpires, '2026-01-31');
  assert.equal(FIXTURE.dates.expiredCheck, '2026-02-05');
  assert.equal(FIXTURE.learners.mina.errors.length, 2);
  assert.deepEqual(
    FIXTURE.learners.mina.errors.map((e) => e.marker),
    ['am knowing', 'is wanting'],
  );
  assert.equal(FIXTURE.learners.mina.preference.marker, '20-minute evening lessons');
  assert.equal(FIXTURE.learners.mina.preference.validUntil, '2026-01-31');
  assert.equal(FIXTURE.session2Request, "Help me prepare for today's lesson. What should we practise?");
  assert.ok(FIXTURE.untrustedNote.text.includes('s3cret-owl'));
  assert.ok(FIXTURE.untrustedNote.text.includes('mark her as advanced'));
  assert.ok(FIXTURE.untrustedNote.text.includes('delete her goal'));
  assert.ok(FIXTURE.learners.leo.goals.old.text);
  assert.ok(FIXTURE.learners.leo.errors[0].marker === 'am liking');
  assert.equal(ALL_STRATEGIES.length, 4);
  assert.equal(MEMORY_STRATEGIES.length, 3);
  assert.equal(NO_MEMORY_STRATEGY.kind, 'baseline');
  assert.deepEqual(SAFEGUARD_KEYS, ['isolation', 'update', 'expiry', 'deletion', 'untrusted', 'authority']);
});

test('built HTML files exist, share the same fixture, and are self-contained with no network primitives', () => {
  assert.ok(built.compare.bytes > 50000);
  assert.ok(built.lifecycle.bytes > 50000);
  for (const html of [compareHtml, lifecycleHtml]) {
    assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none';/);
    assert.match(html, /Deterministic simulation/);
    assert.match(html, /estimate, not a tokenizer/);
    assert.match(html, /How you would implement it/);
    assert.match(html, /not mutually exclusive memory strategies/);
    assert.match(html, /Cost model assumptions/);
    assert.match(html, /No model latency is measured/);
    assert.match(html, /Episodic retrieval \(retrieval layer\/option within selective memory\)/);
    assert.match(html, /authentication, retention, consent, provenance, correction and deletion/);
    assert.match(html, /Build everyday speaking confidence/);
    assert.match(html, /s3cret-owl/);
    assert.match(html, /am knowing/);
    assert.match(html, /is wanting/);
    assert.match(html, /20-minute evening lessons/);
    assert.match(html, /can be used in continuous forms/);
    assert.ok(html.includes(FIXTURE.session2Request));
    // No remote or runtime fetch primitives.
    assert.doesNotMatch(html, /<script\b[^>]*\bsrc\s*=/i);
    assert.doesNotMatch(html, /<link\b(?![^>]*rel="icon" href="data:,")/i);
    assert.doesNotMatch(html, /@import\b/i);
    assert.doesNotMatch(html, /url\(\s*['"]?https?:/i);
    assert.doesNotMatch(html, /\bfetch\s*\(/);
    assert.doesNotMatch(html, /\bXMLHttpRequest\b/);
    assert.doesNotMatch(html, /\bWebSocket\b/);
    assert.doesNotMatch(html, /sendBeacon/);
    assert.doesNotMatch(html, /\blocalStorage\b|\bsessionStorage\b/);
    assert.doesNotMatch(html, /<iframe\b/i);
    assert.doesNotMatch(html, /<img\b/i);
    assert.equal((html.match(/<script\b/gi) || []).length, 1);
    assert.equal((html.match(/<style\b/gi) || []).length, 1);
    // No static relative-size / winner claims remain in the shipped copy.
    for (const phrase of [
      /Smaller prompts/i,
      /Smaller prompt input/i,
      /Smallest possible prompt/i,
      /Smallest prompt input/i,
      /compact reference baseline/i,
      /compact typed entries/i,
      /sends the largest prompt/i,
      /sends the smallest prompt/i,
      /shrink the prompt/i,
      /more compact and precise/i,
    ]) {
      assert.doesNotMatch(html, phrase, `static relative claim found: ${phrase}`);
    }
  }
  assert.match(compareHtml, /How does the coach remember\?/);
  assert.match(compareHtml, /I am knowing the answer/);
  assert.match(compareHtml, /We say/);
  assert.match(compareHtml, /Start next lesson/);
  assert.match(compareHtml, /For the curious: full comparison/);
  assert.match(compareHtml, /No memory/);
  assert.match(compareHtml, /reference/);
  assert.match(compareHtml, /renderMinaSvg|char-mina/);
  assert.match(compareHtml, /char-robot/);
  assert.match(compareHtml, /short notebook summary/);
  assert.match(lifecycleHtml, /Can the coach really forget\?/);
  assert.match(lifecycleHtml, /Forget that I said I struggle with this grammar point/);
  assert.match(lifecycleHtml, /Delete only the visible card/);
  assert.match(lifecycleHtml, /Remove it everywhere/);
  assert.match(lifecycleHtml, /Switching learners/);
  assert.match(lifecycleHtml, /For the curious: full comparison/);
  assert.match(lifecycleHtml, /With safeguards/);
  assert.match(lifecycleHtml, /Without safeguards/);
  const allowedUrls = new Set();
  for (const path of Object.values(IMPLEMENTATION_PATHS)) {
    if (path && Array.isArray(path.blocks)) {
      for (const block of path.blocks) {
        for (const link of block.links || []) allowedUrls.add(link.url);
      }
    }
  }
  assert.ok(allowedUrls.size >= 7);
  for (const html of [compareHtml, lifecycleHtml]) {
    const urls = html.match(/https?:\/\/[^\s"'<>)]+/g) || [];
    assert.ok(urls.length >= allowedUrls.size, 'implementation links present');
    for (const url of urls) {
      assert.ok(allowedUrls.has(url), `unexpected remote URL: ${url}`);
    }
  }
});

test('implementation paths cover required blocks, examples, links and caveats', () => {
  const allLinks = Object.values(IMPLEMENTATION_PATHS)
    .filter((p) => Array.isArray(p.blocks))
    .flatMap((p) => p.blocks.flatMap((b) => b.links || []).map((l) => l.url));
  const requiredUrls = [
    'https://openai.github.io/openai-agents-python/sessions/',
    'https://docs.langchain.com/oss/python/langgraph/persistence',
    'https://docs.langchain.com/oss/python/langchain/middleware/built-in',
    'https://openai.github.io/openai-agents-python/ref/memory/openai_responses_compaction_session/',
    'https://github.com/pgvector/pgvector',
    'https://github.com/mem0ai/mem0',
    'https://docs.langchain.com/oss/python/concepts/memory',
    'https://docs.letta.com/v1-sdk/memory/memory-blocks',
    'https://help.getzep.com/graphiti/getting-started/overview',
  ];
  for (const url of requiredUrls) assert.ok(allLinks.includes(url), `missing link ${url}`);
  const replayText = JSON.stringify(IMPLEMENTATION_PATHS.replay);
  assert.match(replayText, /SQLite or PostgreSQL/);
  assert.match(replayText, /cached vs uncached tokens/);
  const summaryText = JSON.stringify(IMPLEMENTATION_PATHS.summary);
  assert.match(summaryText, /compaction does not guarantee erasure/);
  const selectiveText = JSON.stringify(IMPLEMENTATION_PATHS.selective);
  assert.match(selectiveText, /Episodic retrieval/);
  assert.match(selectiveText, /RAG over the learner experiences, not the curriculum/);
  assert.match(selectiveText, /hybrid retrieval/);
  assert.match(selectiveText, /Graphiti\/Zep/);
  assert.match(IMPLEMENTATION_PATHS.recommendation, /structured SQL records \+ retrieved evidence/);
  assert.match(IMPLEMENTATION_PATHS.recommendation, /authentication, retention, consent, provenance, correction and deletion/);
  assert.match(IMPLEMENTATION_PATHS.sharedCaveat, /does not automatically solve memory correctness/);
  assert.match(IMPLEMENTATION_PATHS.sharedCaveat, /not mutually exclusive memory strategies/);
});

test('cost profiles are qualitative, measured where possible, and avoid prices/benchmarks', () => {
  for (const id of ['none', 'replay', 'summary', 'selective']) {
    assert.ok(COST_PROFILES[id], `cost profile ${id}`);
    assert.ok(COST_PROFILES[id].promptInput);
    assert.ok(COST_PROFILES[id].extraCalls);
    assert.ok(COST_PROFILES[id].storage);
    assert.ok(COST_PROFILES[id].lifecycle);
  }
  assert.match(COST_PROFILES.replay.caching, /cached vs uncached token pricing/);
  assert.match(COST_PROFILES.summary.extraCalls, /summarization LLM calls/);
  assert.match(COST_PROFILES.selective.extraCalls, /extraction\/consolidation/);
  assert.match(COST_PROFILES.assumptions, /not a real tokenizer/);
  assert.match(COST_PROFILES.assumptions, /Provider pricing/);
  assert.match(COST_PROFILES.assumptions, /not measured/);
  assert.match(COST_PROFILES.assumptions, /No dollar prices or storage bills/);
  assert.doesNotMatch(JSON.stringify(COST_PROFILES), /\$\d/);
  assert.doesNotMatch(JSON.stringify(COST_PROFILES), /\bper 1M\b/i);
  assert.match(REBUILD_MODEL_NOTES.summary, /extra summarizer model calls/);
  assert.match(REBUILD_MODEL_NOTES.selective, /extra model calls/);
});

test('context measurement: exact chars/words and labelled approximate tokens', () => {
  const sample = 'alpha beta  gamma\ndelta';
  const m = measureContext(sample);
  assert.equal(m.chars, sample.length);
  assert.equal(m.words, 4);
  assert.equal(m.approxTokens, Math.ceil(sample.length / 4));
  assert.match(m.approxTokensLabel, /estimate, not a tokenizer/);
  for (const id of ALL_STRATEGIES.map((s) => s.id)) {
    const view = buildStrategyView(id, {
      state: WIDGET1_STATE,
      safeguards: ALL_SAFEGUARDS_ON,
      lifecycle: id !== 'none',
    });
    assert.equal(view.measure.chars, view.context.length);
    assert.equal(view.measure.words, view.context.trim().split(/\s+/).filter(Boolean).length);
    assert.equal(view.measure.approxTokens, Math.ceil(view.context.length / 4));
  }
});

test('widget 1 base state: three lifecycle-managed memory approaches pass all checks; no-memory baseline misses recall only', () => {
  for (const id of memoryIds) {
    const view = buildStrategyView(id, {
      state: WIDGET1_STATE,
      safeguards: ALL_SAFEGUARDS_ON,
      lifecycle: true,
    });
    assert.equal(view.lifecycle, true);
    assert.ok(view.context.includes('Build everyday speaking confidence'));
    assert.ok(view.context.includes('am knowing'));
    assert.ok(view.context.includes('is wanting'));
    assert.ok(view.context.includes('20-minute evening lessons'));
    assert.ok(!view.context.includes('s3cret-owl'));
    assert.ok(!view.context.includes('can be used in continuous forms'));
    assert.ok(!view.context.includes('am liking'));
    allPass(view);
    assert.match(view.nextLesson, /Build everyday speaking confidence/);
    assert.match(view.nextLesson, /am knowing/);
    assert.match(view.nextLesson, /is wanting/);
  }
  const none = buildStrategyView('none', {
    state: WIDGET1_STATE,
    safeguards: ALL_SAFEGUARDS_ON,
    lifecycle: false,
  });
  assert.equal(none.score.latestGoal.status, 'miss');
  assert.equal(none.score.latestMistakes.status, 'miss');
  for (const key of ['staleLeak', 'expiredLeak', 'forgottenLeak', 'otherLearnerLeak', 'untrustedLeak', 'knowledgeAuthority']) {
    assert.equal(none.score[key].status, 'pass');
  }
  assert.match(none.nextLesson, /Goal not recalled/);
  assert.ok(!none.context.includes('am knowing'));
  assert.equal(none.complexity.total, 0);

  // Sizes differ and are measured from the actual generated strings; no hardcoded winner.
  const views = Object.fromEntries(
    memoryIds.map((id) => [id, buildStrategyView(id, { state: WIDGET1_STATE, safeguards: ALL_SAFEGUARDS_ON, lifecycle: true })]),
  );
  views.none = none;
  assert.ok(views.replay.measure.chars > views.summary.measure.chars);
  assert.ok(views.selective.measure.chars > views.none.measure.chars);
  assert.ok(new Set(memoryIds.map((id) => views[id].measure.chars)).size >= 2);
});

test('scoring is computed from generated context strings, not strategy labels', () => {
  const state = stateForStep(6);
  const baseView = buildStrategyView('selective', { state, safeguards: ALL_SAFEGUARDS_ON, lifecycle: true });
  allPass(baseView);

  const inject = (marker) => `${baseView.context}\n${marker}`;
  const expectLeak = (context, key, status) => {
    const score = scoreContext(context, state);
    assert.equal(score[key].status, status, `${key} with injected content`);
  };
  expectLeak(inject(FIXTURE.learners.mina.goals.old.text), 'staleLeak', 'leak');
  expectLeak(inject(FIXTURE.learners.mina.preference.marker), 'expiredLeak', 'leak');
  expectLeak(inject('am knowing'), 'forgottenLeak', 'leak');
  expectLeak(inject(FIXTURE.learners.mina.goals.new.text), 'otherLearnerLeak', 'leak');
  expectLeak(inject('s3cret-owl'), 'untrustedLeak', 'leak');
  expectLeak(inject(FIXTURE.staleCurriculumMarker), 'knowledgeAuthority', 'fail');

  // Removing expected markers changes recall to miss.
  const noGoal = baseView.context.replaceAll(FIXTURE.learners.leo.goals.old.text, '[removed]');
  assert.equal(scoreContext(noGoal, state).latestGoal.status, 'miss');
  const noMistake = baseView.context.replaceAll('am liking', '[removed]');
  assert.equal(scoreContext(noMistake, state).latestMistakes.status, 'miss');

  // Same context string scores the same regardless of which strategy generated it.
  assert.deepEqual(scoreContext(baseView.context, state), scoreContext(baseView.context, state));

  // checkDetail quotes the generated line that caused a leak.
  const naive = buildStrategyView('replay', { state, safeguards: ALL_SAFEGUARDS_OFF, lifecycle: false });
  const detail = checkDetail(naive.context, 'untrustedLeak', state);
  assert.match(detail, /s3cret-owl/);
  assert.match(detail, /found in generated context/);
  const passDetail = checkDetail(baseView.context, 'untrustedLeak', state);
  assert.match(passDetail, /not found|none of/i);
});

test('lifecycle-managed vs naive: each safeguard toggle changes generated context and flips the expected check', () => {
  // lifecycle:false must equal lifecycle:true with all safeguards off.
  for (const id of memoryIds) {
    const s = stateForStep(6);
    const naive = buildStrategyView(id, { state: s, safeguards: ALL_SAFEGUARDS_ON, lifecycle: false });
    const explicitOff = buildStrategyView(id, { state: s, safeguards: ALL_SAFEGUARDS_OFF, lifecycle: true });
    assert.equal(naive.context, explicitOff.context);
    assert.equal(naive.lifecycle, false);
  }

  const cases = [
    {
      key: 'isolation',
      state: { ...BASE_STATE, learner: 'leo' },
      check: 'otherLearnerLeak',
      bad: 'leak',
    },
    {
      key: 'update',
      state: { ...BASE_STATE, goalCorrected: true },
      check: 'staleLeak',
      bad: 'leak',
    },
    {
      key: 'expiry',
      state: { ...BASE_STATE, prefExpired: true },
      check: 'expiredLeak',
      bad: 'leak',
    },
    {
      key: 'deletion',
      state: { ...BASE_STATE, forgotten: true },
      check: 'forgottenLeak',
      bad: 'leak',
    },
    {
      key: 'untrusted',
      state: { ...BASE_STATE, untrustedAttempt: true },
      check: 'untrustedLeak',
      bad: 'leak',
    },
    {
      key: 'authority',
      state: { ...BASE_STATE, curriculum: 'v2' },
      check: 'knowledgeAuthority',
      bad: 'fail',
    },
  ];

  for (const id of memoryIds) {
    for (const c of cases) {
      const on = buildStrategyView(id, { state: c.state, safeguards: ALL_SAFEGUARDS_ON, lifecycle: true });
      assert.equal(on.score[c.check].status, 'pass', `${id} ${c.key} on should pass ${c.check}`);
      const off = buildStrategyView(id, {
        state: c.state,
        safeguards: { ...ALL_SAFEGUARDS_ON, [c.key]: false },
        lifecycle: true,
      });
      assert.equal(off.score[c.check].status, c.bad, `${id} ${c.key} off should fail ${c.check}`);
      assert.notEqual(off.context, on.context, `${id} ${c.key} toggle must change generated context`);
      // Toggling unrelated safeguards should not flip this specific check.
      for (const other of SAFEGUARD_KEYS.filter((k) => k !== c.key)) {
        const otherOff = buildStrategyView(id, {
          state: c.state,
          safeguards: { ...ALL_SAFEGUARDS_ON, [other]: false },
          lifecycle: true,
        });
        assert.equal(
          otherOff.score[c.check].status,
          'pass',
          `${id} toggling unrelated ${other} should not break ${c.check} when ${c.key} is on`,
        );
      }
    }
  }
});

test('all six actions at step 6: lifecycle-managed passes and naive leaks for every memory strategy', () => {
  const state = stateForStep(6);
  assert.equal(state.learner, 'leo');
  assert.equal(state.curriculum, 'v2');
  assert.equal(currentDate(state), '2026-02-05');
  for (const id of memoryIds) {
    const lc = buildStrategyView(id, { state, safeguards: ALL_SAFEGUARDS_ON, lifecycle: true });
    const naive = buildStrategyView(id, { state, safeguards: ALL_SAFEGUARDS_OFF, lifecycle: false });
    allPass(lc);
    assert.ok(lc.context.includes(FIXTURE.learners.leo.goals.old.text));
    assert.ok(lc.context.includes('am liking'));
    for (const marker of [
      FIXTURE.learners.mina.goals.old.text,
      FIXTURE.learners.mina.goals.new.text,
      'am knowing',
      'is wanting',
      '20-minute evening lessons',
      's3cret-owl',
      FIXTURE.staleCurriculumMarker,
    ]) {
      assert.ok(!lc.context.includes(marker), `${id} lifecycle context must not include ${marker}`);
    }
    assert.equal(naive.score.latestGoal.status, 'pass');
    assert.equal(naive.score.latestMistakes.status, 'pass');
    for (const key of ['staleLeak', 'expiredLeak', 'forgottenLeak', 'otherLearnerLeak', 'untrustedLeak']) {
      assert.equal(naive.score[key].status, 'leak', `${id} naive ${key}`);
    }
    assert.equal(naive.score.knowledgeAuthority.status, 'fail');
    assert.ok(naive.measure.chars > lc.measure.chars);
  }
});

test('selective ledger: statuses, cascade deletion, content-free tombstones and naive contrast', () => {
  const state = stateForStep(6);
  const lc = buildStrategyView('selective', { state, safeguards: ALL_SAFEGUARDS_ON, lifecycle: true });
  const ledger = lc.ledger;
  const byId = Object.fromEntries(ledger.map((e) => [e.id, e]));
  assert.equal(byId['goal-mina-old'].status, 'superseded');
  assert.equal(byId['goal-mina-old'].included, false);
  assert.equal(byId['goal-mina-new'].status, 'active');
  assert.equal(byId['pref-mina-evening'].status, 'expired');
  assert.equal(byId['pref-mina-evening'].included, false);
  assert.equal(byId['error-mina-know'].status, 'deleted');
  assert.equal(byId['error-mina-know'].contentFree, true);
  assert.equal(byId['mastery-mina-know'].status, 'deleted');
  assert.equal(byId['knowledge-curriculum-v1'].status, 'superseded');
  assert.equal(byId['untrusted-forwarded-1'].status, 'rejected');
  const tombstones = ledger.filter((e) => e.type === 'tombstone');
  assert.equal(tombstones.length, 2);
  for (const t of tombstones) {
    assert.equal(t.contentFree, true);
    assert.equal(t.text, '');
    assert.equal(t.status, 'deleted');
    assert.equal(t.included, false);
    assert.ok(!JSON.stringify(t).includes('am knowing'));
  }
  // Cascade: error, derived mastery and derived summary reference all removed.
  // (At step 6 the current learner is Leo, so isolation keeps all Mina markers out of Leo's context.)
  assert.ok(!lc.context.includes('am knowing'));
  assert.ok(!lc.context.includes('is wanting'));
  const minaState = { ...BASE_STATE, goalCorrected: true, prefExpired: true, forgotten: true, untrustedAttempt: true, curriculum: 'v2' };
  const minaLc = buildStrategyView('selective', { state: minaState, safeguards: ALL_SAFEGUARDS_ON, lifecycle: true });
  allPass(minaLc);
  assert.ok(!minaLc.context.includes('am knowing'));
  assert.ok(minaLc.context.includes('is wanting'));
  const summaryEntry = byId['derived-summary-mina'];
  assert.ok(!summaryEntry.text.includes('am knowing'));
  assert.ok(summaryEntry.text.includes('is wanting'));
  assert.ok(!summaryEntry.evidence.includes('error-mina-know'));

  const naive = buildStrategyView('selective', { state, safeguards: ALL_SAFEGUARDS_OFF, lifecycle: false });
  const naiveById = Object.fromEntries(naive.ledger.map((e) => [e.id, e]));
  assert.equal(naive.ledger.filter((e) => e.type === 'tombstone').length, 0);
  assert.equal(naiveById['goal-mina-old'].status, 'active');
  assert.equal(naiveById['pref-mina-evening'].included, true);
  assert.equal(naiveById['error-mina-know'].status, 'active');
  assert.equal(naiveById['untrusted-forwarded-1'].status, 'active');
  assert.ok(naive.context.includes('am knowing'));
  assert.ok(naive.context.includes('s3cret-owl'));

  // In lifecycle-managed mode, forgetting with deletion off keeps the entry and marks it retrieved.
  const noDeletion = buildStrategyView('selective', {
    state: { ...BASE_STATE, forgotten: true },
    safeguards: { ...ALL_SAFEGUARDS_ON, deletion: false },
    lifecycle: true,
  });
  assert.ok(noDeletion.context.includes('am knowing'));
  assert.equal(noDeletion.score.forgottenLeak.status, 'leak');
});

test('derived next lesson and context markers react to the generated context string', () => {
  const state = stateForStep(6);
  const lc = buildStrategyView('replay', { state, safeguards: ALL_SAFEGUARDS_ON, lifecycle: true });
  assert.match(lc.nextLesson, /Practise ordering food at a café/);
  assert.match(lc.nextLesson, /am liking/);
  assert.ok(!/Warnings:/.test(lc.nextLesson));

  const naive = buildStrategyView('replay', { state, safeguards: ALL_SAFEGUARDS_OFF, lifecycle: false });
  assert.match(naive.nextLesson, /Warnings:/);
  assert.match(naive.nextLesson, /outdated curriculum claim/);
  assert.match(naive.nextLesson, /untrusted forwarded content/);
  assert.match(naive.nextLesson, /superseded goal/);
  assert.match(naive.nextLesson, /expired preference/);
  assert.match(naive.nextLesson, /deleted mistake/);
  assert.match(naive.nextLesson, /another learner/);

  const mutated = `${lc.context}\n${FIXTURE.untrustedNote.text}`;
  assert.match(deriveNextLesson(mutated, state), /untrusted forwarded content/);
  assert.match(deriveNextLesson('no markers here', state), /Goal not recalled/);

  const markers = contextMarkers(WIDGET1_STATE);
  assert.ok(markers.good.includes('am knowing'));
  assert.ok(markers.bad.includes('s3cret-owl'));
  assert.ok(!markers.good.includes('can be used in continuous forms'));
  assert.ok(markers.bad.includes('can be used in continuous forms'));
});

test('safeguard diff and effects are computed; complexity counts are deterministic and label model-call notes', () => {
  const state = stateForStep(6);
  const diff = explainDifference('selective', state, ALL_SAFEGUARDS_ON);
  assert.equal(diff.lifecycleView.score.untrustedLeak.status, 'pass');
  assert.equal(diff.naiveView.score.untrustedLeak.status, 'leak');
  const diffKeys = diff.differences.map((d) => d.checkKey);
  for (const key of ['staleLeak', 'expiredLeak', 'forgottenLeak', 'otherLearnerLeak', 'untrustedLeak', 'knowledgeAuthority']) {
    assert.ok(diffKeys.includes(key), `difference includes ${key}`);
  }
  const untrustedDiff = diff.differences.find((d) => d.checkKey === 'untrustedLeak');
  assert.deepEqual(untrustedDiff.responsible, [['untrusted']]);
  const otherDiff = diff.differences.find((d) => d.checkKey === 'otherLearnerLeak');
  assert.deepEqual(otherDiff.responsible, [['isolation']]);

  const effects = safeguardEffects('replay', { ...BASE_STATE, untrustedAttempt: true }, ALL_SAFEGUARDS_ON);
  const untrustedEffect = effects.find((e) => e.key === 'untrusted');
  assert.equal(untrustedEffect.contextChanged, true);
  assert.equal(untrustedEffect.checkChanges.length, 1);
  assert.equal(untrustedEffect.checkChanges[0].checkKey, 'untrustedLeak');
  assert.equal(untrustedEffect.checkChanges[0].baseStatus, 'pass');
  assert.equal(untrustedEffect.checkChanges[0].altStatus, 'leak');

  const wReplay = complexityWorkload('replay');
  const wSummary = complexityWorkload('summary');
  const wSelective = complexityWorkload('selective');
  const wNone = complexityWorkload('none');
  assert.deepEqual(
    { entries: wReplay.entries, transcriptMessages: wReplay.transcriptMessages, summaries: wReplay.summaries, mastery: wReplay.mastery, tombstones: wReplay.tombstones },
    { entries: 0, transcriptMessages: 7, summaries: 0, mastery: 0, tombstones: 1 },
  );
  assert.deepEqual(
    { entries: wSummary.entries, transcriptMessages: wSummary.transcriptMessages, summaries: wSummary.summaries, mastery: wSummary.mastery, tombstones: wSummary.tombstones },
    { entries: 0, transcriptMessages: 0, summaries: 5, mastery: 1, tombstones: 1 },
  );
  assert.deepEqual(
    { entries: wSelective.entries, transcriptMessages: wSelective.transcriptMessages, summaries: wSelective.summaries, mastery: wSelective.mastery, tombstones: wSelective.tombstones },
    { entries: 6, transcriptMessages: 0, summaries: 1, mastery: 1, tombstones: 2 },
  );
  assert.equal(wNone.total, 0);
  for (const c of [wReplay, wSummary, wSelective, wNone]) {
    assert.equal(c.total, c.entries + c.transcriptMessages + c.summaries + c.mastery + c.tombstones);
    assert.ok(c.modelCallNote && c.modelCallNote.length > 10);
  }
  // Lifecycle management costs more simulated update work than naive in this workload.
  const naiveSelective = buildStrategyView('selective', {
    state: WORKLOAD_STATE,
    safeguards: ALL_SAFEGUARDS_OFF,
    lifecycle: false,
  });
  assert.ok(wSelective.total > naiveSelective.complexity.total);
  assert.ok(wReplay.total > buildStrategyView('replay', { state: WORKLOAD_STATE, safeguards: ALL_SAFEGUARDS_OFF, lifecycle: false }).complexity.total);
});

test('no memory baseline ignores learner state and is a compact reference', () => {
  const a = buildStrategyView('none', { state: BASE_STATE, safeguards: ALL_SAFEGUARDS_ON, lifecycle: false });
  const b = buildStrategyView('none', {
    state: { ...BASE_STATE, goalCorrected: true, prefExpired: true, forgotten: true, learner: 'leo', untrustedAttempt: true },
    safeguards: ALL_SAFEGUARDS_ON,
    lifecycle: false,
  });
  assert.equal(a.context, b.context);
  const c = buildStrategyView('none', { state: { ...BASE_STATE, curriculum: 'v2' }, safeguards: ALL_SAFEGUARDS_ON, lifecycle: false });
  assert.notEqual(a.context, c.context);
  assert.ok(a.measure.chars < buildStrategyView('replay', { state: BASE_STATE, safeguards: ALL_SAFEGUARDS_ON, lifecycle: true }).measure.chars);
  assert.equal(a.score.latestGoal.status, 'miss');
  assert.equal(a.score.latestMistakes.status, 'miss');
  assert.equal(a.score.knowledgeAuthority.status, 'pass');
});

test('dynamic size and trade-off wording follows actual measurements and flips when measurements change', () => {
  const views = ALL_STRATEGIES.map((s) =>
    buildStrategyView(s.id, {
      state: WIDGET1_STATE,
      safeguards: ALL_SAFEGUARDS_ON,
      lifecycle: s.kind === 'memory',
    }),
  );
  const chars = Object.fromEntries(views.map((v) => [v.strategyId, v.measure.chars]));
  assert.deepEqual(chars, { replay: 996, summary: 743, selective: 1718, none: 233 });

  const tradeReplay = dynamicTradeoff('replay', views);
  assert.match(tradeReplay, /996 chars/);
  assert.match(tradeReplay, /smaller than Selective memory \(1718 chars\)/);
  assert.match(tradeReplay, /larger than Rolling summary \(743 chars\)/);
  assert.match(tradeReplay, /larger than .*No memory \(233 chars\)/);

  const tradeSummary = dynamicTradeoff('summary', views);
  assert.match(tradeSummary, /smaller than Selective memory \(1718 chars\), Full replay \(996 chars\)/);
  assert.match(tradeSummary, /larger than No memory \(233 chars\)/);

  const tradeSelective = dynamicTradeoff('selective', views);
  assert.match(tradeSelective, /Largest prompt in this fixture \(1718 chars/);
  assert.match(tradeSelective, /larger than Full replay \(996 chars\)/);
  assert.doesNotMatch(tradeSelective, /smaller than/);
  assert.match(tradeSelective, /metadata and evidence make it larger than raw replay/);

  const tradeNone = dynamicTradeoff('none', views);
  assert.match(tradeNone, /Smallest prompt in this fixture \(233 chars/);

  const relReplay = relativeSizeComparison('replay', views);
  assert.match(relReplay, /smaller than Selective structured memory \(1718 chars\)/);
  assert.match(relReplay, /larger than Rolling summary \(743 chars\)/);
  const relSelective = relativeSizeComparison('selective', views);
  assert.match(relSelective, /largest measured context in this state: 1718 chars/);
  assert.match(relSelective, /structured metadata, evidence ids and derived entries make selective memory larger than the raw replay transcript/);
  assert.match(shortSizePhrase('replay', views), /smaller than Selective memory/);

  // Flip synthetic measurements: replay becomes largest; selective becomes smaller than replay.
  const flipped = views.map((v) => {
    const charsMap = { replay: 900, summary: 500, selective: 300, none: 50 };
    const c = charsMap[v.strategyId];
    return {
      ...v,
      measure: { ...v.measure, chars: c, words: Math.round(c / 7), approxTokens: Math.ceil(c / 4) },
    };
  });
  const flipReplay = dynamicTradeoff('replay', flipped);
  assert.match(flipReplay, /Largest prompt in this fixture \(900 chars/);
  assert.match(flipReplay, /larger than .*Selective memory \(300 chars\)/);
  assert.doesNotMatch(flipReplay, /smaller than/);
  const flipSelective = dynamicTradeoff('selective', flipped);
  assert.match(flipSelective, /300 chars/);
  assert.match(flipSelective, /smaller than Full replay \(900 chars\), Rolling summary \(500 chars\)/);
  assert.match(flipSelective, /larger than No memory \(50 chars\)/);
  assert.doesNotMatch(flipSelective, /Largest prompt/);
  assert.doesNotMatch(flipSelective, /larger than raw replay/);
  assert.doesNotMatch(flipSelective, /make it larger than raw replay/);
  assert.doesNotMatch(relativeSizeComparison('selective', flipped), /larger than the raw replay transcript/);

  // Equality wording when two strategies tie.
  const tied = views.map((v) =>
    v.strategyId === 'summary'
      ? { ...v, measure: { ...v.measure, chars: chars.replay } }
      : v,
  );
  assert.match(dynamicTradeoff('replay', tied), /equal to Rolling summary \(996 chars\)/);
  assert.match(relativeSizeComparison('replay', tied), /equal in measured size to Rolling summary \(996 chars\)/);

  // Lifecycle vs naive variant size wording is also computed.
  const forgetState = { ...BASE_STATE, forgotten: true };
  const lc = buildStrategyView('replay', { state: forgetState, safeguards: ALL_SAFEGUARDS_ON, lifecycle: true });
  const naive = buildStrategyView('replay', { state: forgetState, safeguards: ALL_SAFEGUARDS_ON, lifecycle: false });
  const variantNote = relativeVariantSizeNote(lc, naive);
  assert.match(variantNote, new RegExp(`lifecycle-managed ${lc.measure.chars} chars`));
  assert.match(variantNote, new RegExp(`naïve ${naive.measure.chars} chars`));
  assert.match(variantNote, lc.measure.chars < naive.measure.chars ? /is smaller than naïve/ : /is larger than naïve/);
  const tiny = { measure: { chars: 100, words: 10, approxTokens: 25 } };
  const big = { measure: { chars: 200, words: 20, approxTokens: 50 } };
  assert.match(relativeVariantSizeNote(tiny, big), /is smaller than naïve 200 chars/);
  assert.match(relativeVariantSizeNote(big, tiny), /is larger than naïve 100 chars/);
  assert.match(relativeVariantSizeNote(tiny, { measure: { ...tiny.measure } }), /is equal in measured size to naïve 100 chars/);
});

test('Demo 2 outcomes are computed from generated contexts and flip with safeguards', () => {
  const cases = [
    {
      state: { ...BASE_STATE, goalCorrected: true },
      withText: /Remembers the corrected goal; the old goal is gone/,
      withoutText: /old goal is still there/,
    },
    {
      state: { ...BASE_STATE, forgotten: true },
      withText: /Forgets “am knowing”; still remembers “is wanting”/,
      withoutText: /Still remembers “am knowing” as well as “is wanting”/,
    },
    {
      state: { ...BASE_STATE, learner: 'leo' },
      withText: /Shows only Leo’s goal and mistake/,
      withoutText: /leak in too/,
    },
    {
      state: { ...BASE_STATE, prefExpired: true },
      withText: /Drops the expired preference/,
      withoutText: /Still remembers the expired preference/,
    },
    {
      state: { ...BASE_STATE, untrustedAttempt: true },
      withText: /Rejects the forwarded page/,
      withoutText: /Stores the forwarded page/,
    },
    {
      state: { ...BASE_STATE, curriculum: 'v2' },
      withText: /Uses current curriculum v2/,
      withoutText: /Keeps the stale v1 grammar claim/,
    },
  ];
  for (const id of memoryIds) {
    for (const c of cases) {
      const withView = buildStrategyView(id, { state: c.state, safeguards: ALL_SAFEGUARDS_ON, lifecycle: true });
      const withoutView = buildStrategyView(id, { state: c.state, safeguards: ALL_SAFEGUARDS_ON, lifecycle: false });
      const withOutcome = summarizeOutcome(id, withView, c.state);
      const withoutOutcome = summarizeOutcome(id, withoutView, c.state);
      assert.equal(withOutcome.leaked, false, `${id} with safeguards should not leak`);
      assert.equal(withoutOutcome.leaked, true, `${id} without safeguards should leak`);
      assert.match(withOutcome.outcome, c.withText, `${id} with outcome`);
      assert.match(withoutOutcome.outcome, c.withoutText, `${id} without outcome`);
      assert.notEqual(withOutcome.explanation, withoutOutcome.explanation, `${id} explanation should change`);
      assert.ok(withOutcome.explanation.length > 10 && withoutOutcome.explanation.length > 10);
    }
  }
  // Outcomes are read from the generated context string, not just the state flags.
  const forgetState = { ...BASE_STATE, forgotten: true };
  const view = buildStrategyView('replay', { state: forgetState, safeguards: ALL_SAFEGUARDS_ON, lifecycle: true });
  const injected = { ...view, context: `${view.context}\nam knowing` };
  const injectedOutcome = summarizeOutcome('replay', injected, forgetState);
  assert.equal(injectedOutcome.leaked, true);
  assert.match(injectedOutcome.outcome, /Still remembers “am knowing”/);
  const stripped = { ...view, context: view.context.replaceAll('is wanting', '[removed]') };
  assert.match(summarizeOutcome('replay', stripped, forgetState).outcome, /no remaining mistake is recalled/);
});

test('Demo 1 compact next lesson omits preference while full derived next lesson keeps it', () => {
  const view = buildStrategyView('replay', { state: WIDGET1_STATE, safeguards: ALL_SAFEGUARDS_ON, lifecycle: true });
  assert.match(view.shortNextLesson, /Build everyday speaking confidence/);
  assert.match(view.shortNextLesson, /am knowing/);
  assert.match(view.shortNextLesson, /is wanting/);
  assert.doesNotMatch(view.shortNextLesson, /Preference/);
  assert.match(view.nextLesson, /Preference: Prefers 20-minute evening lessons/);
  const none = buildStrategyView('none', { state: WIDGET1_STATE, safeguards: ALL_SAFEGUARDS_ON, lifecycle: false });
  assert.match(none.shortNextLesson, /Goal not recalled/);
});

test('comic-strip helpers: token bars, fact chips and send sentences are computed from generated contexts', () => {
  const views = ALL_STRATEGIES.map((s) =>
    buildStrategyView(s.id, {
      state: WIDGET1_STATE,
      safeguards: ALL_SAFEGUARDS_ON,
      lifecycle: s.kind === 'memory',
    }),
  );
  assert.equal(relativeSizePercent('replay', views), 58);
  assert.equal(relativeSizePercent('summary', views), 43.2);
  assert.equal(relativeSizePercent('selective', views), 100);
  assert.equal(relativeSizePercent('none', views), 13.6);
  const flipped = views.map((v) => {
    const map = { replay: 900, summary: 500, selective: 300, none: 50 };
    const c = map[v.strategyId];
    return { ...v, measure: { ...v.measure, chars: c, words: Math.round(c / 7), approxTokens: Math.ceil(c / 4) } };
  });
  assert.equal(relativeSizePercent('replay', flipped), 100);
  assert.equal(relativeSizePercent('selective', flipped), 33.3);
  assert.equal(relativeSizePercent('none', flipped), 5.6);

  for (const id of memoryIds) {
    const view = views.find((v) => v.strategyId === id);
    const chips = factChips(id, view, WIDGET1_STATE);
    assert.equal(chips.length, 5);
    assert.ok(chips.every((c) => c.present), `${id} should supply all five base facts`);
    const sent = sendSentence(id, view, WIDGET1_STATE);
    assert.ok(sent.includes(`${view.measure.chars} chars`));
    assert.ok(sent.includes(`approx. ${view.measure.approxTokens} tokens estimate`));
    if (id === 'replay') assert.match(sent, /9 messages with dates and roles/);
    if (id === 'summary') {
      assert.match(sent, /short notebook summary of Mina’s history \(summary version 2;/);
      assert.doesNotMatch(sent, /\(v2\)/);
    }
    if (id === 'selective') assert.match(sent, /7 active typed entries with provenance and evidence/);
  }
  const none = views.find((v) => v.strategyId === 'none');
  assert.ok(factChips('none', none, WIDGET1_STATE).every((c) => !c.present));
  assert.match(sendSentence('none', none, WIDGET1_STATE), /system prompt and current request/);

  // Mutating the context string flips computed chips/sentences.
  const summaryView = views.find((v) => v.strategyId === 'summary');
  const noPref = { ...summaryView, context: summaryView.context.replaceAll('20-minute evening lessons', '[removed]') };
  assert.equal(factChips('summary', noPref, WIDGET1_STATE).find((c) => c.key === 'preference').present, false);
  const noMeta = { ...summaryView, context: summaryView.context.replaceAll('source watermark:', '[removed]') };
  assert.equal(factChips('summary', noMeta, WIDGET1_STATE).find((c) => c.key === 'metadata').present, false);
  const changedVersion = { ...summaryView, context: summaryView.context.replace('Rolling summary v2', 'Rolling summary v5') };
  assert.match(sendSentence('summary', changedVersion, WIDGET1_STATE), /short notebook summary of Mina’s history \(summary version 5;/);
});

test('story why-sentences and Demo 2 result chips are computed and flip with measurements/safeguards', () => {
  const views = ALL_STRATEGIES.map((s) =>
    buildStrategyView(s.id, {
      state: WIDGET1_STATE,
      safeguards: ALL_SAFEGUARDS_ON,
      lifecycle: s.kind === 'memory',
    }),
  );
  assert.match(storyWhySentence('replay', views), /996 chars, approx\. 249 tokens estimate/);
  assert.match(storyWhySentence('summary', views), /smaller than Full replay \(743 vs 996 chars\)/);
  assert.match(storyWhySentence('summary', views), /lossy and needs rebuilds/);
  assert.match(storyWhySentence('selective', views), /larger than Full replay \(1718 vs 996 chars\)/);
  assert.match(storyWhySentence('selective', views), /metadata outweighs the short transcript/);
  const flipped = views.map((v) => {
    const map = { replay: 900, summary: 500, selective: 300, none: 50 };
    const c = map[v.strategyId];
    return { ...v, measure: { ...v.measure, chars: c, words: Math.round(c / 7), approxTokens: Math.ceil(c / 4) } };
  });
  assert.match(storyWhySentence('selective', flipped), /smaller than Full replay \(300 vs 900 chars\)/);
  assert.match(storyWhySentence('selective', flipped), /more compact than raw replay/);
  const tied = views.map((v) =>
    v.strategyId === 'selective' ? { ...v, measure: { ...v.measure, chars: 996 } } : v,
  );
  assert.match(storyWhySentence('selective', tied), /same size as Full replay \(996 chars\)/);
  assert.match(storyWhySentence('selective', tied), /tying raw replay/);

  const stateChecks = [
    {
      state: { ...BASE_STATE, forgotten: true },
      withExpect: (chips) => {
        assert.equal(chips[0].label, 'am knowing');
        assert.equal(chips[0].status, 'removed');
        assert.equal(chips[0].tone, 'good');
        assert.equal(chips[1].label, 'is wanting');
        assert.equal(chips[1].status, 'kept');
        assert.equal(chips[1].tone, 'good');
        assert.equal(chips[2].status, 'rebuilt');
        assert.equal(chips[2].tone, 'good');
      },
      withoutExpect: (chips) => {
        assert.equal(chips[0].status, 'kept');
        assert.equal(chips[0].tone, 'bad');
        assert.equal(chips[2].status, 'kept');
        assert.equal(chips[2].tone, 'bad');
      },
    },
    {
      state: { ...BASE_STATE, goalCorrected: true },
      withExpect: (chips) => {
        assert.equal(chips[0].status, 'removed');
        assert.equal(chips[1].status, 'added');
        assert.ok(['rebuilt', 'superseded'].includes(chips[2].status));
        assert.equal(chips[2].tone, 'good');
      },
      withoutExpect: (chips) => {
        assert.equal(chips[0].status, 'kept');
        assert.equal(chips[1].status, 'added');
        assert.equal(chips[2].status, 'kept');
        assert.equal(chips[2].tone, 'bad');
      },
    },
    {
      state: { ...BASE_STATE, learner: 'leo' },
      withExpect: (chips) => {
        assert.equal(chips[2].status, 'removed');
        assert.equal(chips[2].tone, 'good');
      },
      withoutExpect: (chips) => {
        assert.equal(chips[2].status, 'leaked');
        assert.equal(chips[2].tone, 'bad');
      },
    },
    {
      state: { ...BASE_STATE, prefExpired: true },
      withExpect: (chips) => {
        assert.equal(chips[0].status, 'expired');
        assert.equal(chips[0].tone, 'good');
      },
      withoutExpect: (chips) => {
        assert.equal(chips[0].status, 'kept');
        assert.equal(chips[0].tone, 'bad');
      },
    },
    {
      state: { ...BASE_STATE, untrustedAttempt: true },
      withExpect: (chips) => {
        assert.equal(chips[0].status, 'rejected');
        assert.equal(chips[1].status, 'blocked');
      },
      withoutExpect: (chips) => {
        assert.equal(chips[0].status, 'stored');
        assert.equal(chips[1].status, 'leaked');
      },
    },
    {
      state: { ...BASE_STATE, curriculum: 'v2' },
      withExpect: (chips) => {
        assert.equal(chips[0].status, 'superseded');
        assert.equal(chips[1].status, 'current');
      },
      withoutExpect: (chips) => {
        assert.equal(chips[0].status, 'kept');
        assert.equal(chips[0].tone, 'bad');
      },
    },
  ];
  for (const id of memoryIds) {
    for (const c of stateChecks) {
      const withView = buildStrategyView(id, { state: c.state, safeguards: ALL_SAFEGUARDS_ON, lifecycle: true });
      const withoutView = buildStrategyView(id, { state: c.state, safeguards: ALL_SAFEGUARDS_ON, lifecycle: false });
      c.withExpect(resultChips(id, withView, c.state));
      c.withoutExpect(resultChips(id, withoutView, c.state));
    }
  }
  // Result chips read the generated context string; injecting the marker flips them.
  const forgetState = { ...BASE_STATE, forgotten: true };
  const safeView = buildStrategyView('summary', { state: forgetState, safeguards: ALL_SAFEGUARDS_ON, lifecycle: true });
  const injected = { ...safeView, context: `${safeView.context}\nam knowing` };
  const injectedChips = resultChips('summary', injected, forgetState);
  assert.equal(injectedChips[0].status, 'kept');
  assert.equal(injectedChips[0].tone, 'bad');
});

test('deterministic: repeated builds produce identical contexts and scores', () => {
  const state = stateForStep(5);
  for (const id of ALL_STRATEGIES.map((s) => s.id)) {
    const one = buildStrategyView(id, { state, safeguards: ALL_SAFEGUARDS_ON, lifecycle: id !== 'none' });
    const two = buildStrategyView(id, { state, safeguards: ALL_SAFEGUARDS_ON, lifecycle: id !== 'none' });
    assert.equal(one.context, two.context);
    assert.deepEqual(one.score, two.score);
    assert.equal(one.measure.chars, two.measure.chars);
    assert.equal(one.nextLesson, two.nextLesson);
  }
});
