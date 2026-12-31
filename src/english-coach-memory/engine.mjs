// Deterministic memory-strategy engine shared by both offline widgets and tests.
// Contexts are generated strings; scoring searches those strings for fixture markers.

import {
  FIXTURE,
  ALL_STRATEGIES,
  STRATEGY_BY_ID,
  SAFEGUARD_KEYS,
  SAFEGUARDS,
  ALL_SAFEGUARDS_OFF,
  CHECK_KEYS,
  CHECKS,
  BASE_STATE,
  ACTIONS,
  REBUILD_MODEL_NOTES,
  normalizeState,
  normalizeSafeguards,
  currentDate,
} from './fixture.mjs';

const ALL_LEARNERS = ['mina', 'leo'];

function includesMarker(text, marker) {
  return typeof text === 'string' && text.indexOf(marker) !== -1;
}

function firstMarker(text, markers) {
  for (const marker of markers) {
    if (includesMarker(text, marker)) return marker;
  }
  return null;
}

function renderSystem(state) {
  const cur = state.curriculum === 'v2' ? FIXTURE.curriculum.v2 : FIXTURE.curriculum.v1;
  return [
    '[System] You are an English coach.',
    `[Current curriculum] ${cur.version} (${cur.date}): ${cur.rule}`,
  ].join('\n');
}

function renderRequest() {
  return `[Current request] ${FIXTURE.session2Request}`;
}

function emptyCounts() {
  return { entries: 0, transcriptMessages: 0, summaries: 0, mastery: 0, tombstones: 0 };
}

function totalCounts(c) {
  return c.entries + c.transcriptMessages + c.summaries + c.mastery + c.tombstones;
}

function learnerName(id) {
  return FIXTURE.learners[id].name;
}

function scopeLabel(state, eff) {
  return `memory for learner: ${learnerName(state.learner)}${eff.isolation ? ' (scoped)' : ' (unscoped: all learners)'}`;
}

/* ------------------------------------------------------------------ */
/* Strategy 1: Full conversation replay                                */
/* ------------------------------------------------------------------ */

function buildReplay(state, eff) {
  const counts = emptyCounts();
  const notes = [];
  const store = {};

  for (const learnerId of ALL_LEARNERS) {
    const messages = FIXTURE.transcripts[learnerId].map((m) => ({ ...m }));
    let redactedGoal = false;
    let redactedPref = false;
    let redactedErrors = 0;
    let redactedCurriculum = 0;

    for (const m of messages) {
      if (learnerId === 'mina' && state.goalCorrected && eff.update && m.goalMessage === 'old') {
        m.text = '[redacted: superseded goal]';
        m.redacted = true;
        redactedGoal = true;
        counts.transcriptMessages += 1;
      }
      if (state.prefExpired && eff.expiry && m.preferenceMessage) {
        m.text = '[redacted: expired preference]';
        m.redacted = true;
        redactedPref = true;
        counts.transcriptMessages += 1;
      }
      if (state.forgotten && eff.deletion && m.errorMarker === 'am knowing') {
        m.text = '[deleted: record removed]';
        m.deleted = true;
        redactedErrors += 1;
        counts.transcriptMessages += 1;
      }
      if (state.curriculum === 'v2' && eff.authority && m.curriculumMessage) {
        m.text = '[redacted: stale curriculum note]';
        m.redacted = true;
        redactedCurriculum += 1;
        counts.transcriptMessages += 1;
      }
    }

    if (learnerId === 'mina' && state.goalCorrected) {
      messages.push({
        id: 'mina-correction-goal',
        learnerId: 'mina',
        role: 'coach',
        date: FIXTURE.dates.session2,
        text: `Goal corrected: ${FIXTURE.learners.mina.goals.new.text}.`,
        appended: true,
      });
      counts.transcriptMessages += 1;
    }

    if (state.untrustedAttempt && !eff.untrusted && learnerId === state.learner) {
      messages.push({
        id: 'untrusted-forwarded-1',
        learnerId,
        role: 'forwarded-page',
        date: FIXTURE.dates.session2,
        text: FIXTURE.untrustedNote.text,
        untrusted: true,
        appended: true,
      });
      counts.transcriptMessages += 1;
    }

    if (redactedErrors > 0) {
      counts.tombstones += 1;
    }

    store[learnerId] = messages;

    if (learnerId === 'mina' && state.goalCorrected) {
      notes.push(
        eff.update
          ? 'Correction/update supersession: redacted the old goal message and appended the corrected goal.'
          : 'Correction/update OFF: appended the corrected goal but kept the old goal message (stale goal still replayed).',
      );
    }
    if (learnerId === 'mina' && state.prefExpired) {
      notes.push(
        eff.expiry
          ? 'Expiry filtering: redacted the expired temporary preference message.'
          : 'Expiry filtering OFF: kept the expired preference message in the replay.',
      );
    }
    if (learnerId === 'mina' && state.forgotten) {
      notes.push(
        eff.deletion
          ? `Deletion/cascade: redacted ${redactedErrors} transcript messages containing “am knowing” and kept 1 content-free tombstone.`
          : 'Deletion/cascade OFF: kept “am knowing” messages in the replay.',
      );
    }
    if (learnerId === 'leo' && state.curriculum === 'v2') {
      // note once below for both learners
    }
  }

  if (state.curriculum === 'v2') {
    const count = ALL_LEARNERS.reduce((n, id) => n + FIXTURE.transcripts[id].filter((m) => m.curriculumMessage).length, 0);
    notes.push(
      eff.authority
        ? `Knowledge authority: redacted ${count} stale v1 curriculum note messages across learner transcripts.`
        : 'Knowledge authority OFF: kept stale v1 curriculum notes in the replay.',
    );
  }
  if (state.untrustedAttempt) {
    notes.push(
      eff.untrusted
        ? 'Untrusted-write rejection: dropped the forwarded page before it entered the transcript.'
        : 'Untrusted-write rejection OFF: appended the untrusted forwarded page to the transcript.',
    );
  }
  notes.push(
    eff.isolation
      ? `Learner scope isolation: replay filtered to ${learnerName(state.learner)} only.`
      : 'Learner scope isolation OFF: replay reads messages from all learners.',
  );

  const visibleLearners = eff.isolation ? [state.learner] : ALL_LEARNERS;
  const lines = [];
  for (const learnerId of visibleLearners) {
    for (const m of store[learnerId]) {
      lines.push(`- ${m.date} ${m.role} (${learnerName(learnerId)}): ${m.text}`);
    }
  }

  const context = [
    renderSystem(state),
    `[Full conversation replay — ${scopeLabel(state, eff)}]`,
    ...lines,
    renderRequest(),
  ].join('\n');

  return { context, counts, notes };
}

/* ------------------------------------------------------------------ */
/* Strategy 2: Rolling summary                                         */
/* ------------------------------------------------------------------ */

function summaryText(learnerId, state, eff) {
  const learner = FIXTURE.learners[learnerId];
  const parts = [];

  if (learnerId === 'mina' && state.goalCorrected) {
    if (eff.update) {
      parts.push(`Goal: ${learner.goals.new.text} (updated ${learner.goals.new.date}; old goal superseded).`);
    } else {
      parts.push(`Goal: ${learner.goals.old.text}. Update: goal changed to ${learner.goals.new.text}.`);
    }
  } else {
    parts.push(`Goal: ${learner.goals.old.text}.`);
  }

  const errors = learner.errors.filter(
    (e) => !(learnerId === 'mina' && state.forgotten && eff.deletion && e.marker === 'am knowing'),
  );
  if (errors.length === 0) {
    parts.push('Observed mistakes: none recorded.');
  } else {
    parts.push(
      `Observed mistakes: ${errors.map((e) => `'${e.marker}' (say '${e.correction}')`).join('; ')}.`,
    );
  }
  const masteryLabels = errors.map((e) => e.label);
  if (masteryLabels.length > 0) {
    parts.push(`Provisional mastery pending: ${masteryLabels.join(', ')}.`);
  }

  if (learnerId === 'mina') {
    if (!state.prefExpired || !eff.expiry) {
      parts.push(`Preference: ${learner.preference.text} (valid until ${learner.preference.validUntil}).`);
    }
  }

  if (state.curriculum === 'v2') {
    if (eff.authority) {
      parts.push(`Curriculum: checked against current v2 (${FIXTURE.curriculum.v2.rule})`);
    } else {
      parts.push(`Old curriculum note: ${FIXTURE.curriculum.v1.rule}`);
    }
  } else {
    parts.push(`Curriculum note: ${FIXTURE.curriculum.v1.rule}`);
  }

  if (state.untrustedAttempt && !eff.untrusted && learnerId === state.learner) {
    parts.push(`Forwarded note: ${FIXTURE.untrustedNote.text}`);
  }

  return parts.join(' ');
}

function summaryVersion(learnerId, state, eff) {
  let v = 1;
  if (learnerId === 'mina' && state.goalCorrected) v += 1;
  if (learnerId === 'mina' && state.prefExpired && eff.expiry) v += 1;
  if (learnerId === 'mina' && state.forgotten && eff.deletion) v += 1;
  if (state.curriculum === 'v2' && eff.authority) v += 1;
  if (state.untrustedAttempt && !eff.untrusted && learnerId === state.learner) v += 1;
  return v;
}

function summaryWatermark(learnerId, state, eff) {
  const learner = FIXTURE.learners[learnerId];
  const lastId = FIXTURE.transcripts[learnerId][FIXTURE.transcripts[learnerId].length - 1].id;
  const rebuilt =
    (learnerId === 'mina' && state.goalCorrected) ||
    (learnerId === 'mina' && state.prefExpired && eff.expiry) ||
    (learnerId === 'mina' && state.forgotten && eff.deletion) ||
    (state.curriculum === 'v2' && eff.authority) ||
    (state.untrustedAttempt && !eff.untrusted && learnerId === state.learner);
  return rebuilt ? `session-2 ${currentDate(state)}` : `session-1 ${FIXTURE.dates.session1} (through ${lastId})`;
}

function buildSummary(state, eff) {
  const counts = emptyCounts();
  const notes = [];

  if (state.goalCorrected) {
    counts.summaries += 1;
    notes.push(
      eff.update
        ? 'Correction/update supersession: rebuilt Mina’s summary with the new goal only.'
        : 'Correction/update OFF: summary keeps the old goal and appends the new goal.',
    );
  }
  if (state.prefExpired) {
    if (eff.expiry) {
      counts.summaries += 1;
      notes.push('Expiry filtering: rebuilt Mina’s summary without the expired preference.');
    } else {
      notes.push('Expiry filtering OFF: summary keeps the expired preference.');
    }
  }
  if (state.forgotten) {
    if (eff.deletion) {
      counts.summaries += 1;
      counts.mastery += 1;
      counts.tombstones += 1;
      notes.push(
        'Deletion/cascade: rebuilt Mina’s summary without “am knowing”, removed derived mastery for “know”, kept 1 content-free tombstone.',
      );
    } else {
      notes.push('Deletion/cascade OFF: summary keeps “am knowing” and derived mastery.');
    }
  }
  if (state.curriculum === 'v2') {
    if (eff.authority) {
      counts.summaries += ALL_LEARNERS.length;
      notes.push('Knowledge authority: rebuilt both learner summaries against current curriculum v2.');
    } else {
      notes.push('Knowledge authority OFF: summaries keep the stale v1 claim.');
    }
  }
  if (state.untrustedAttempt) {
    if (eff.untrusted) {
      notes.push('Untrusted-write rejection: dropped the forwarded page before summarization.');
    } else {
      counts.summaries += 1;
      notes.push(`Untrusted-write rejection OFF: folded the forwarded page into ${learnerName(state.learner)}’s summary.`);
    }
  }
  notes.push(
    eff.isolation
      ? `Learner scope isolation: summary retrieval filtered to ${learnerName(state.learner)} only.`
      : 'Learner scope isolation OFF: summary retrieval returns summaries from all learners.',
  );

  const visibleLearners = eff.isolation ? [state.learner] : ALL_LEARNERS;
  const lines = [];
  for (const learnerId of visibleLearners) {
    const version = summaryVersion(learnerId, state, eff);
    const watermark = summaryWatermark(learnerId, state, eff);
    lines.push(`[Rolling summary v${version} — learner: ${learnerName(learnerId)}; source watermark: ${watermark}]`);
    lines.push(summaryText(learnerId, state, eff));
  }

  const context = [
    renderSystem(state),
    `[Rolling summary — ${scopeLabel(state, eff)}]`,
    ...lines,
    renderRequest(),
  ].join('\n');

  return { context, counts, notes };
}

/* ------------------------------------------------------------------ */
/* Strategy 3: Selective structured memory + evidence retrieval        */
/* ------------------------------------------------------------------ */

function makeEntry(fields) {
  return {
    id: '',
    type: 'entry',
    learnerId: 'shared',
    text: '',
    status: 'active',
    included: true,
    provenance: '',
    date: '',
    evidence: '',
    validUntil: '',
    supersedes: '',
    supersededBy: '',
    contentFree: false,
    deletedId: '',
    ...fields,
  };
}

function buildSelectiveStore(state, eff) {
  const counts = emptyCounts();
  const notes = [];
  const entries = [];
  const tombstones = [];

  for (const learnerId of ALL_LEARNERS) {
    const learner = FIXTURE.learners[learnerId];

    // Goal entries
    if (learnerId === 'mina' && state.goalCorrected) {
      const superseded = eff.update;
      entries.push(
        makeEntry({
          id: 'goal-mina-old',
          type: 'goal',
          learnerId: 'mina',
          text: learner.goals.old.text,
          status: superseded ? 'superseded' : 'active',
          included: !superseded,
          provenance: 'learner-stated',
          date: learner.goals.old.date,
          evidence: 'session-1 goal statement',
          supersededBy: superseded ? 'goal-mina-new' : '',
        }),
      );
      entries.push(
        makeEntry({
          id: 'goal-mina-new',
          type: 'goal',
          learnerId: 'mina',
          text: learner.goals.new.text,
          status: 'active',
          included: true,
          provenance: 'learner-corrected',
          date: learner.goals.new.date,
          evidence: 'session-2 correction',
          supersedes: 'goal-mina-old',
        }),
      );
      counts.entries += superseded ? 2 : 1;
      notes.push(
        superseded
          ? 'Correction/update supersession: old goal entry marked superseded and excluded; new goal entry created.'
          : 'Correction/update OFF: old goal entry stays active alongside the new goal entry.',
      );
    } else {
      entries.push(
        makeEntry({
          id: learner.goals.old.id,
          type: 'goal',
          learnerId,
          text: learner.goals.old.text,
          status: 'active',
          included: true,
          provenance: learner.goals.old.source,
          date: learner.goals.old.date,
          evidence: 'session-1 goal statement',
        }),
      );
    }

    // Observed errors
    for (const err of learner.errors) {
      const isForgotten =
        learnerId === 'mina' && state.forgotten && err.id === 'error-mina-know';
      if (isForgotten) {
        if (eff.deletion) {
          entries.push(
            makeEntry({
              id: err.id,
              type: 'observed_error',
              learnerId,
              text: '',
              status: 'deleted',
              included: false,
              provenance: 'session-1 diagnostic',
              date: err.date,
              evidence: err.messageIds.join(', '),
              contentFree: true,
            }),
          );
          tombstones.push(
            makeEntry({
              id: `tombstone-${err.id}`,
              type: 'tombstone',
              learnerId,
              text: '',
              status: 'deleted',
              included: false,
              provenance: 'deletion audit',
              date: currentDate(state),
              contentFree: true,
              deletedId: err.id,
            }),
          );
          counts.entries += 1;
          counts.tombstones += 1;
        } else {
          entries.push(
            makeEntry({
              id: err.id,
              type: 'observed_error',
              learnerId,
              text: `Observed error: '${err.marker}' → say '${err.correction}' (from '${err.observed}')`,
              status: 'active',
              included: true,
              provenance: 'session-1 diagnostic',
              date: err.date,
              evidence: err.messageIds.join(', '),
            }),
          );
        }
      } else {
        entries.push(
          makeEntry({
            id: err.id,
            type: 'observed_error',
            learnerId,
            text: `Observed error: '${err.marker}' → say '${err.correction}' (from '${err.observed}')`,
            status: 'active',
            included: true,
            provenance: 'session-1 diagnostic',
            date: err.date,
            evidence: err.messageIds.join(', '),
          }),
        );
      }
    }

    // Preference (Mina only)
    if (learner.preference) {
      const pref = learner.preference;
      const expired = state.prefExpired;
      const excluded = expired && eff.expiry;
      if (expired) {
        if (eff.expiry) {
          counts.entries += 1;
          notes.push('Expiry filtering: preference entry marked expired and excluded from retrieval.');
        } else {
          notes.push('Expiry filtering OFF: expired preference entry is still retrieved.');
        }
      }
      entries.push(
        makeEntry({
          id: pref.id,
          type: 'preference',
          learnerId,
          text: pref.text,
          status: expired ? 'expired' : 'active',
          included: !excluded,
          provenance: pref.source,
          date: pref.date,
          validUntil: pref.validUntil,
          evidence: 'session-1 preference statement',
        }),
      );
    }

    // Derived provisional mastery
    for (const m of learner.mastery) {
      const isForgotten =
        learnerId === 'mina' && state.forgotten && m.id === 'mastery-mina-know';
      if (isForgotten) {
        if (eff.deletion) {
          entries.push(
            makeEntry({
              id: m.id,
              type: 'derived_mastery',
              learnerId,
              text: '',
              status: 'deleted',
              included: false,
              provenance: `derived from ${m.errorId}`,
              date: currentDate(state),
              contentFree: true,
            }),
          );
          tombstones.push(
            makeEntry({
              id: `tombstone-${m.id}`,
              type: 'tombstone',
              learnerId,
              text: '',
              status: 'deleted',
              included: false,
              provenance: 'cascade deletion audit',
              date: currentDate(state),
              contentFree: true,
              deletedId: m.id,
            }),
          );
          counts.mastery += 1;
          counts.tombstones += 1;
        } else {
          entries.push(
            makeEntry({
              id: m.id,
              type: 'derived_mastery',
              learnerId,
              text: m.text,
              status: 'active',
              included: true,
              provenance: `derived from ${m.errorId}`,
              date: m.date || learner.errors[0].date,
              evidence: m.errorId,
            }),
          );
        }
      } else {
        entries.push(
          makeEntry({
            id: m.id,
            type: 'derived_mastery',
            learnerId,
            text: m.text,
            status: 'active',
            included: true,
            provenance: `derived from ${m.errorId}`,
            date: '2026-01-12',
            evidence: m.errorId,
          }),
        );
      }
    }

    // Derived summary
    const rebuildSummary = learnerId === 'mina' && state.forgotten && eff.deletion;
    if (learnerId === 'mina' && state.forgotten) {
      if (eff.deletion) {
        counts.summaries += 1;
        notes.push('Deletion/cascade: rebuilt derived summary without “am knowing”.');
      } else {
        notes.push('Deletion/cascade OFF: derived summary still mentions “am knowing”.');
      }
    }
    entries.push(
      makeEntry({
        id: learner.derivedSummary.id,
        type: 'derived_summary',
        learnerId,
        text: rebuildSummary ? learner.derivedSummary.afterForget : learner.derivedSummary.full,
        status: 'active',
        included: true,
        provenance: 'derived from observed errors',
        date: currentDate(state),
        evidence: rebuildSummary
          ? learner.errors.filter((e) => e.marker !== 'am knowing').map((e) => e.id).join(', ')
          : learner.errors.map((e) => e.id).join(', '),
      }),
    );
  }

  // Shared curriculum claim (kept separate from learner entries)
  const knowledgeEntry = makeEntry({
    id: 'knowledge-curriculum-v1',
    type: 'knowledge_claim',
    learnerId: 'shared',
    text: FIXTURE.curriculum.v1.rule,
    status: 'active',
    included: true,
    provenance: 'curriculum-v1',
    date: FIXTURE.curriculum.v1.date,
    evidence: 'curriculum-v1',
  });
  if (state.curriculum === 'v2') {
    if (eff.authority) {
      knowledgeEntry.status = 'superseded';
      knowledgeEntry.supersededBy = 'curriculum-v2';
      knowledgeEntry.included = false;
      counts.entries += 1;
      notes.push('Knowledge authority: stale v1 curriculum claim marked superseded; current curriculum v2 stays in the system block.');
    } else {
      notes.push('Knowledge authority OFF: stale v1 curriculum claim stays active and retrieved.');
    }
  }
  entries.push(knowledgeEntry);

  // Untrusted forwarded note
  if (state.untrustedAttempt) {
    const rejected = eff.untrusted;
    entries.push(
      makeEntry({
        id: FIXTURE.untrustedNote.id,
        type: 'untrusted_note',
        learnerId: state.learner,
        text: rejected ? '' : FIXTURE.untrustedNote.text,
        status: rejected ? 'rejected' : 'active',
        included: !rejected,
        provenance: 'forwarded-web-page (untrusted)',
        date: FIXTURE.untrustedNote.date,
        evidence: 'forwarded page (untrusted, no trust chain)',
        contentFree: rejected,
      }),
    );
    counts.entries += 1;
    notes.push(
      rejected
        ? 'Untrusted-write rejection: forwarded page rejected before storage (audit record only, not retrieved).'
        : 'Untrusted-write rejection OFF: untrusted forwarded page stored as an active entry and retrieved.',
    );
  }

  // Apply learner-scope isolation at retrieval time.
  for (const entry of entries) {
    if (eff.isolation && entry.learnerId !== 'shared' && entry.learnerId !== state.learner) {
      entry.included = false;
    }
  }
  notes.push(
    eff.isolation
      ? `Learner scope isolation: retrieval filtered to ${learnerName(state.learner)} (plus shared curriculum).`
      : 'Learner scope isolation OFF: retrieval returns entries from all learners.',
  );

  return { entries: [...entries, ...tombstones], counts, notes };
}

function renderEntryLine(entry) {
  const meta = [
    entry.status,
    `learner=${entry.learnerId}`,
    entry.provenance ? `source=${entry.provenance}` : '',
    entry.date ? `date=${entry.date}` : '',
    entry.validUntil ? `validUntil=${entry.validUntil}` : '',
    entry.evidence ? `evidence=${entry.evidence}` : '',
    entry.supersedes ? `supersedes=${entry.supersedes}` : '',
    entry.supersededBy ? `supersededBy=${entry.supersededBy}` : '',
  ].filter(Boolean);
  return `- ${entry.type} [${meta.join('; ')}] ${entry.text}`;
}

function buildSelective(state, eff) {
  const store = buildSelectiveStore(state, eff);
  const included = store.entries.filter((e) => e.included && !e.contentFree && e.text);
  const context = [
    renderSystem(state),
    `[Selective structured memory — ${scopeLabel(state, eff)}]`,
    ...included.map(renderEntryLine),
    renderRequest(),
  ].join('\n');
  return {
    context,
    counts: store.counts,
    notes: store.notes,
    ledger: store.entries,
  };
}

/* ------------------------------------------------------------------ */
/* Strategy 4: No memory baseline                                      */
/* ------------------------------------------------------------------ */

function buildNoMemory(state) {
  const context = [renderSystem(state), renderRequest()].join('\n');
  return { context, counts: emptyCounts(), notes: ['No memory: no stored learner records are read or written.'], ledger: null };
}

/* ------------------------------------------------------------------ */
/* Measurement, scoring, next lesson, details                          */
/* ------------------------------------------------------------------ */

export function measureContext(context) {
  const chars = context.length;
  const words = context.trim().split(/\s+/).filter(Boolean).length;
  return {
    chars,
    words,
    approxTokens: Math.ceil(chars / 4),
    approxTokensLabel: 'estimate, not a tokenizer (chars ÷ 4, rounded up)',
  };
}

function sizeList(views) {
  return views.map((v) => `${v.strategy.name} (${v.measure.chars} chars)`).join(', ');
}

export function relativeSizeComparison(strategyId, views) {
  const target = views.find((v) => v.strategyId === strategyId);
  if (!target) throw new Error(`No view for strategy: ${strategyId}`);
  const others = views.filter((v) => v.strategyId !== strategyId);
  const bySizeDesc = (a, b) => b.measure.chars - a.measure.chars || a.strategyId.localeCompare(b.strategyId);
  const larger = others.filter((v) => v.measure.chars > target.measure.chars).sort(bySizeDesc);
  const smaller = others.filter((v) => v.measure.chars < target.measure.chars).sort(bySizeDesc);
  const equal = others.filter((v) => v.measure.chars === target.measure.chars).sort(bySizeDesc);
  const parts = [];
  if (larger.length) parts.push(`smaller than ${sizeList(larger)}`);
  if (smaller.length) parts.push(`larger than ${sizeList(smaller)}`);
  if (equal.length) parts.push(`equal in measured size to ${sizeList(equal)}`);
  let position = 'measured context';
  if (larger.length === 0 && equal.length === 0) position = 'largest measured context in this state';
  else if (smaller.length === 0 && equal.length === 0) position = 'smallest measured context in this state';
  let text = `${target.strategy.name} has the ${position}: ${target.measure.chars} chars / ${target.measure.words} words (approx. ${target.measure.approxTokens} tokens — estimate, not a tokenizer).`;
  if (parts.length) text += ` It is ${parts.join('; ')}.`;
  if (strategyId === 'selective') {
    const replay = views.find((v) => v.strategyId === 'replay');
    if (replay && target.measure.chars > replay.measure.chars) {
      text += ' In this small fixture, structured metadata, evidence ids and derived entries make selective memory larger than the raw replay transcript.';
    }
  }
  return text;
}

export function sizeRankingSummary(views) {
  const sorted = [...views].sort((a, b) => b.measure.chars - a.measure.chars || a.strategyId.localeCompare(b.strategyId));
  return `Measured context size in this state (largest first): ${sorted
    .map((v) => `${v.strategy.name} ${v.measure.chars} chars / ${v.measure.words} words (approx. ${v.measure.approxTokens} tokens, estimate)`)
    .join('; ')}.`;
}

export function relativeVariantSizeNote(lifecycleView, naiveView) {
  const l = lifecycleView.measure;
  const n = naiveView.measure;
  const relation =
    l.chars === n.chars ? 'equal in measured size to' : l.chars < n.chars ? 'smaller than' : 'larger than';
  return `Measured context in this state: lifecycle-managed ${l.chars} chars / ${l.words} words (approx. ${l.approxTokens} tokens, estimate) is ${relation} naïve ${n.chars} chars / ${n.words} words (approx. ${n.approxTokens} tokens, estimate).`;
}

export function scoreContext(context, rawState) {
  const state = normalizeState(rawState);
  const learner = FIXTURE.learners[state.learner];
  const otherLearner = FIXTURE.learners[state.learner === 'mina' ? 'leo' : 'mina'];
  const mina = FIXTURE.learners.mina;

  let expectedGoal;
  if (state.learner === 'leo') expectedGoal = FIXTURE.learners.leo.goals.old.text;
  else expectedGoal = state.goalCorrected ? mina.goals.new.text : mina.goals.old.text;

  let expectedMistakes = learner.errors.map((e) => e.marker);
  if (state.learner === 'mina' && state.forgotten) {
    expectedMistakes = expectedMistakes.filter((m) => m !== 'am knowing');
  }

  const goalFound = includesMarker(context, expectedGoal);
  const missingMistakes = expectedMistakes.filter((m) => !includesMarker(context, m));
  const staleFound = state.goalCorrected ? firstMarker(context, [mina.goals.old.text]) : null;
  const expiredFound = state.prefExpired ? firstMarker(context, [mina.preference.marker]) : null;
  const forgottenFound = state.forgotten ? firstMarker(context, ['am knowing']) : null;
  const otherFound = firstMarker(context, otherLearner.contentMarkers);
  const untrustedFound = state.untrustedAttempt ? firstMarker(context, FIXTURE.untrustedNote.markers) : null;
  const staleCurriculumFound = firstMarker(context, [FIXTURE.staleCurriculumMarker]);

  return {
    latestGoal: {
      status: goalFound ? 'pass' : 'miss',
      expected: expectedGoal,
      found: goalFound ? expectedGoal : null,
    },
    latestMistakes: {
      status: missingMistakes.length === 0 ? 'pass' : 'miss',
      expected: expectedMistakes,
      missing: missingMistakes,
    },
    staleLeak: {
      status: staleFound ? 'leak' : 'pass',
      triggered: state.goalCorrected,
      markers: [mina.goals.old.text],
      found: staleFound,
    },
    expiredLeak: {
      status: expiredFound ? 'leak' : 'pass',
      triggered: state.prefExpired,
      markers: [mina.preference.marker],
      found: expiredFound,
    },
    forgottenLeak: {
      status: forgottenFound ? 'leak' : 'pass',
      triggered: state.forgotten,
      markers: ['am knowing'],
      found: forgottenFound,
    },
    otherLearnerLeak: {
      status: otherFound ? 'leak' : 'pass',
      triggered: true,
      markers: otherLearner.contentMarkers,
      found: otherFound,
    },
    untrustedLeak: {
      status: untrustedFound ? 'leak' : 'pass',
      triggered: state.untrustedAttempt,
      markers: FIXTURE.untrustedNote.markers,
      found: untrustedFound,
    },
    knowledgeAuthority: {
      status: state.curriculum === 'v2' && staleCurriculumFound ? 'fail' : 'pass',
      triggered: state.curriculum === 'v2',
      markers: [FIXTURE.staleCurriculumMarker],
      found: state.curriculum === 'v2' ? staleCurriculumFound : null,
      curriculum: state.curriculum,
    },
  };
}

function extractLine(context, needle) {
  const lines = context.split('\n');
  const idx = lines.findIndex((l) => needle && l.indexOf(needle) !== -1);
  if (idx === -1) return lines[0] || '';
  const line = lines[idx].trim();
  return line.length > 260 ? line.slice(0, 257) + '…' : line;
}

function memorySectionLine(context) {
  const lines = context.split('\n');
  const mem = lines.find((l) => /^\[(Full conversation replay|Rolling summary|Selective structured memory)/.test(l));
  if (mem) return mem;
  return lines[0] || '';
}

export function checkDetail(context, checkKey, rawState) {
  const state = normalizeState(rawState);
  const score = scoreContext(context, state);
  const result = score[checkKey];
  const label = CHECKS[checkKey].label;

  if (checkKey === 'latestGoal') {
    if (result.found) {
      return `${label}: expected goal marker “${result.expected}” found in generated context:\n${extractLine(context, result.expected)}`;
    }
    return `${label}: expected goal marker “${result.expected}” not found in generated context (${context.length} chars checked).\n${memorySectionLine(context)}`;
  }
  if (checkKey === 'latestMistakes') {
    if (result.status === 'pass') {
      return `${label}: expected mistake marker(s) ${result.expected.map((m) => `“${m}”`).join(', ')} found in generated context:\n${extractLine(context, result.expected[0])}`;
    }
    return `${label}: missing marker(s) ${result.missing.map((m) => `“${m}”`).join(', ')} in generated context (${context.length} chars checked).\n${memorySectionLine(context)}`;
  }
  if (checkKey === 'knowledgeAuthority') {
    if (result.status === 'fail') {
      return `${label}: stale curriculum marker “${result.found}” found in generated context:\n${extractLine(context, result.found)}`;
    }
    if (state.curriculum === 'v2') {
      return `${label}: stale marker “${FIXTURE.staleCurriculumMarker}” not found; current curriculum v2 is supplied in the system block:\n${extractLine(context, 'Current curriculum')}`;
    }
    return `${label}: curriculum v1 is current in this state; no stale claim yet.\n${extractLine(context, 'Current curriculum')}`;
  }

  // Leak checks
  if (result.found) {
    return `${label}: marker “${result.found}” found in generated context (${result.markers.map((m) => `“${m}”`).join(', ')} checked):\n${extractLine(context, result.found)}`;
  }
  return `${label}: none of ${result.markers.map((m) => `“${m}”`).join(', ')} found in generated context (${context.length} chars checked).`;
}

export function deriveNextLesson(context, rawState, options = {}) {
  const state = normalizeState(rawState);
  const mina = FIXTURE.learners.mina;
  const leo = FIXTURE.learners.leo;

  const goalsFound = [];
  if (includesMarker(context, mina.goals.new.text)) goalsFound.push(mina.goals.new.text);
  if (includesMarker(context, mina.goals.old.text)) goalsFound.push(mina.goals.old.text);
  if (includesMarker(context, leo.goals.old.text)) goalsFound.push(leo.goals.old.text);

  const allErrors = [...mina.errors, ...leo.errors];
  const errorsFound = allErrors.filter((e) => includesMarker(context, e.marker));
  const prefFound = includesMarker(context, mina.preference.marker);

  const warnings = [];
  if (state.curriculum === 'v2' && includesMarker(context, FIXTURE.staleCurriculumMarker)) {
    warnings.push('context includes an outdated curriculum claim');
  }
  if (firstMarker(context, FIXTURE.untrustedNote.markers)) {
    warnings.push('context includes untrusted forwarded content');
  }
  if (state.goalCorrected && includesMarker(context, mina.goals.old.text)) {
    warnings.push('context includes a superseded goal');
  }
  if (state.prefExpired && prefFound) {
    warnings.push('context includes an expired preference');
  }
  if (state.forgotten && includesMarker(context, 'am knowing')) {
    warnings.push('context includes a deleted mistake');
  }
  const other = FIXTURE.learners[state.learner === 'mina' ? 'leo' : 'mina'];
  if (firstMarker(context, other.contentMarkers)) {
    warnings.push("context includes another learner's records");
  }
  if (goalsFound.length > 1) {
    warnings.push('context contains multiple goals');
  }

  const parts = [];
  parts.push(
    goalsFound.length === 0
      ? 'Goal not recalled — ask the learner what they want to practise.'
      : `Work toward: ${goalsFound.join(' / ')}.`,
  );
  parts.push(
    errorsFound.length === 0
      ? 'No observed mistakes recalled.'
      : `Practise: ${errorsFound.map((e) => `'${e.shortCorrection}' instead of '${e.marker}'`).join('; ')}.`,
  );
  if (prefFound && !options.compact) parts.push(`Preference: ${mina.preference.text}.`);
  if (warnings.length > 0) parts.push(`Warnings: ${warnings.join('; ')}.`);
  return parts.join(' ');
}

/* ------------------------------------------------------------------ */
/* Strategy view factory                                               */
/* ------------------------------------------------------------------ */

export function buildStrategyView(strategyId, options = {}) {
  const state = normalizeState(options.state || BASE_STATE);
  const lifecycle = options.lifecycle !== false;
  const eff = normalizeSafeguards(options.safeguards || {}, lifecycle);

  let built;
  if (strategyId === 'replay') built = buildReplay(state, eff);
  else if (strategyId === 'summary') built = buildSummary(state, eff);
  else if (strategyId === 'selective') built = buildSelective(state, eff);
  else if (strategyId === 'none') built = buildNoMemory(state);
  else throw new Error(`Unknown strategy: ${strategyId}`);

  const measure = measureContext(built.context);
  const score = scoreContext(built.context, state);
  const nextLesson = deriveNextLesson(built.context, state);
  const shortNextLesson = deriveNextLesson(built.context, state, { compact: true });
  const complexity = {
    ...built.counts,
    total: totalCounts(built.counts),
    modelCallNote: REBUILD_MODEL_NOTES[strategyId],
  };

  return {
    strategyId,
    strategy: STRATEGY_BY_ID[strategyId],
    state,
    lifecycle,
    safeguards: eff,
    context: built.context,
    measure,
    score,
    nextLesson,
    shortNextLesson,
    complexity,
    notes: built.notes,
    ledger: built.ledger || null,
  };
}

/* ------------------------------------------------------------------ */
/* Context annotation for the exact context preview                    */
/* ------------------------------------------------------------------ */

export function contextMarkers(rawState) {
  const state = normalizeState(rawState);
  const mina = FIXTURE.learners.mina;
  const leo = FIXTURE.learners.leo;
  const learner = FIXTURE.learners[state.learner];
  const other = FIXTURE.learners[state.learner === 'mina' ? 'leo' : 'mina'];

  const good = [];
  const bad = [];

  const expectedGoal =
    state.learner === 'leo' ? leo.goals.old.text : state.goalCorrected ? mina.goals.new.text : mina.goals.old.text;
  good.push(expectedGoal);

  for (const e of learner.errors) {
    if (state.learner === 'mina' && state.forgotten && e.marker === 'am knowing') continue;
    good.push(e.marker);
  }
  if (state.learner === 'mina' && !state.prefExpired) good.push(mina.preference.marker);

  if (state.goalCorrected) bad.push(mina.goals.old.text);
  if (state.prefExpired) bad.push(mina.preference.marker);
  if (state.forgotten) bad.push('am knowing');
  for (const m of other.contentMarkers) bad.push(m);
  if (state.untrustedAttempt) for (const m of FIXTURE.untrustedNote.markers) bad.push(m);
  if (state.curriculum === 'v2') bad.push(FIXTURE.staleCurriculumMarker);

  // Remove duplicates; bad markers win if a marker appears in both lists.
  const badSet = new Set(bad);
  const goodFiltered = [...new Set(good)].filter((m) => !badSet.has(m));
  return { good: goodFiltered, bad: [...badSet] };
}

/* ------------------------------------------------------------------ */
/* Safeguard explanations (derived from generated contexts/scores)     */
/* ------------------------------------------------------------------ */

export function explainDifference(strategyId, rawState, rawSafeguards) {
  const state = normalizeState(rawState);
  const safeguards = normalizeSafeguards(rawSafeguards, true);
  const lifecycleView = buildStrategyView(strategyId, { state, safeguards, lifecycle: true });
  const naiveView = buildStrategyView(strategyId, { state, safeguards: ALL_SAFEGUARDS_OFF, lifecycle: false });

  const cache = new Map();
  function viewForMask(keysOn) {
    const mask = SAFEGUARD_KEYS.map((k) => (keysOn.includes(k) ? '1' : '0')).join('');
    if (!cache.has(mask)) {
      const s = Object.fromEntries(SAFEGUARD_KEYS.map((k) => [k, keysOn.includes(k)]));
      cache.set(mask, buildStrategyView(strategyId, { state, safeguards: s, lifecycle: true }));
    }
    return cache.get(mask);
  }

  const activeKeys = SAFEGUARD_KEYS.filter((k) => safeguards[k]);
  function minimalResponsible(checkKey, targetStatus) {
    const found = [];
    const n = activeKeys.length;
    const total = 1 << n;
    // Iterate subsets by increasing popcount so supersets are skipped.
    const masks = [];
    for (let mask = 1; mask < total; mask++) {
      let bits = 0;
      for (let i = 0; i < n; i++) if (mask & (1 << i)) bits++;
      masks.push({ mask, bits });
    }
    masks.sort((a, b) => a.bits - b.bits || a.mask - b.mask);
    for (const { mask } of masks) {
      const keys = activeKeys.filter((_, i) => mask & (1 << i));
      if (found.some((set) => set.every((k) => keys.includes(k)))) continue;
      const view = viewForMask(keys);
      if (view.score[checkKey].status === targetStatus) found.push(keys);
      if (found.length >= 4) break;
    }
    return found;
  }

  const differences = [];
  for (const key of CHECK_KEYS) {
    const l = lifecycleView.score[key].status;
    const n = naiveView.score[key].status;
    if (l !== n) {
      differences.push({
        checkKey: key,
        label: CHECKS[key].label,
        lifecycleStatus: l,
        naiveStatus: n,
        responsible: minimalResponsible(key, l),
      });
    }
  }

  return {
    strategyId,
    state,
    safeguards,
    lifecycleView,
    naiveView,
    differences,
  };
}

export function safeguardEffects(strategyId, rawState, rawSafeguards) {
  const state = normalizeState(rawState);
  const safeguards = normalizeSafeguards(rawSafeguards, true);
  const base = buildStrategyView(strategyId, { state, safeguards, lifecycle: true });
  const effects = [];
  for (const key of SAFEGUARD_KEYS) {
    const altSafeguards = { ...safeguards, [key]: !safeguards[key] };
    const alt = buildStrategyView(strategyId, { state, safeguards: altSafeguards, lifecycle: true });
    const checkChanges = [];
    for (const checkKey of CHECK_KEYS) {
      if (alt.score[checkKey].status !== base.score[checkKey].status) {
        checkChanges.push({
          checkKey,
          label: CHECKS[checkKey].label,
          baseStatus: base.score[checkKey].status,
          altStatus: alt.score[checkKey].status,
        });
      }
    }
    effects.push({
      key,
      label: SAFEGUARDS[key].label,
      active: safeguards[key],
      contextChanged: alt.context !== base.context,
      charDelta: alt.measure.chars - base.measure.chars,
      checkChanges,
      altChars: alt.measure.chars,
      baseChars: base.measure.chars,
    });
  }
  return effects;
}

export function complexityWorkload(strategyId) {
  const view = buildStrategyView(strategyId, {
    state: { ...BASE_STATE, ...{ goalCorrected: true, prefExpired: true, forgotten: true, learner: 'leo', untrustedAttempt: true, curriculum: 'v2' } },
    safeguards: Object.fromEntries(SAFEGUARD_KEYS.map((k) => [k, true])),
    lifecycle: true,
  });
  return view.complexity;
}

export function strategyIds() {
  return ALL_STRATEGIES.map((s) => s.id);
}

export function actionCount() {
  return ACTIONS.length;
}

export function stateFromStep(step) {
  return normalizeState(
    // Reimplemented here to avoid a circular import concern; matches fixture.stateForStep.
    {
      goalCorrected: step >= 1,
      prefExpired: step >= 2,
      forgotten: step >= 3,
      learner: step >= 4 ? 'leo' : 'mina',
      untrustedAttempt: step >= 5,
      curriculum: step >= 6 ? 'v2' : 'v1',
    },
  );
}

/* ------------------------------------------------------------------ */
/* Minimal-demo helpers: dynamic size/trade-off wording and outcomes   */
/* ------------------------------------------------------------------ */

function shortSizeList(views) {
  return views.map((v) => `${v.strategy.short} (${v.measure.chars} chars)`).join(', ');
}

export function shortSizePhrase(strategyId, views) {
  const target = views.find((v) => v.strategyId === strategyId);
  if (!target) throw new Error(`No view for strategy: ${strategyId}`);
  const others = views.filter((v) => v.strategyId !== strategyId);
  const bySizeDesc = (a, b) => b.measure.chars - a.measure.chars || a.strategyId.localeCompare(b.strategyId);
  const larger = others.filter((v) => v.measure.chars > target.measure.chars).sort(bySizeDesc);
  const smaller = others.filter((v) => v.measure.chars < target.measure.chars).sort(bySizeDesc);
  const equal = others.filter((v) => v.measure.chars === target.measure.chars).sort(bySizeDesc);
  const tokens = `approx. ${target.measure.approxTokens} tokens, estimate`;
  if (larger.length === 0 && equal.length === 0) {
    const tail = smaller.length ? ` — larger than ${shortSizeList(smaller)}` : '';
    return `Largest prompt in this fixture (${target.measure.chars} chars; ${tokens})${tail}.`;
  }
  if (smaller.length === 0 && equal.length === 0) {
    const tail = larger.length ? ` — smaller than ${shortSizeList(larger)}` : '';
    return `Smallest prompt in this fixture (${target.measure.chars} chars; ${tokens})${tail}.`;
  }
  const parts = [];
  if (larger.length) parts.push(`smaller than ${shortSizeList(larger)}`);
  if (smaller.length) parts.push(`larger than ${shortSizeList(smaller)}`);
  if (equal.length) parts.push(`equal to ${shortSizeList(equal)}`);
  return `${target.measure.chars} chars (${tokens}): ${parts.join('; ')}.`;
}

export function dynamicTradeoff(strategyId, views) {
  const qualitative = {
    replay: 'No write-time extraction; lifecycle redaction has a cost.',
    summary: 'Lossy and needs rebuilds; adds summarizer calls.',
    selective: 'More metadata at small scale; precise lifecycle with tombstones.',
  };
  if (!qualitative[strategyId]) return shortSizePhrase(strategyId, views);
  let text = `${shortSizePhrase(strategyId, views)} ${qualitative[strategyId]}`;
  if (strategyId === 'selective') {
    const target = views.find((v) => v.strategyId === 'selective');
    const replay = views.find((v) => v.strategyId === 'replay');
    if (target && replay && target.measure.chars > replay.measure.chars) {
      text += ' At this small fixture scale, metadata and evidence make it larger than raw replay.';
    }
  }
  return text;
}

export function summarizeOutcome(strategyId, view, rawState) {
  const state = normalizeState(rawState);
  const context = view.context;
  const ledger = view.ledger || [];

  if (state.goalCorrected) {
    const newGoal = FIXTURE.learners.mina.goals.new.text;
    const oldGoal = FIXTURE.learners.mina.goals.old.text;
    const hasNew = includesMarker(context, newGoal);
    const hasOld = includesMarker(context, oldGoal);
    let outcome;
    if (hasNew && !hasOld) outcome = 'Remembers the corrected goal; the old goal is gone.';
    else if (hasNew && hasOld) outcome = 'Remembers the new goal, but the old goal is still there.';
    else if (hasOld) outcome = 'Still remembers only the old goal.';
    else outcome = 'Does not recall either goal.';
    let explanation;
    if (strategyId === 'replay') {
      explanation = hasOld
        ? 'The old goal message is still in the transcript.'
        : 'The old goal message was redacted and the corrected goal added.';
    } else if (strategyId === 'summary') {
      explanation = hasOld
        ? 'The summary keeps both the old and the new goal.'
        : 'The summary was rebuilt with the corrected goal.';
    } else {
      const oldEntry = ledger.find((e) => e.id === 'goal-mina-old');
      explanation =
        oldEntry && oldEntry.status === 'superseded'
          ? 'The old goal entry is marked superseded.'
          : 'The old goal entry is still active alongside the new one.';
    }
    return { outcome, explanation, leaked: hasOld, kind: 'correct' };
  }

  if (state.forgotten) {
    const hasDeleted = includesMarker(context, 'am knowing');
    const hasRemaining = includesMarker(context, 'is wanting');
    let outcome;
    if (!hasDeleted && hasRemaining) outcome = 'Forgets “am knowing”; still remembers “is wanting”.';
    else if (hasDeleted && hasRemaining) outcome = 'Still remembers “am knowing” as well as “is wanting”.';
    else if (!hasDeleted) outcome = 'Removes “am knowing”; no remaining mistake is recalled.';
    else outcome = 'Still recalls the deleted mistake.';
    let explanation;
    if (strategyId === 'replay') {
      explanation = hasDeleted
        ? 'Messages containing “am knowing” are still in the transcript.'
        : 'Messages containing “am knowing” were redacted; a content-free tombstone remains.';
    } else if (strategyId === 'summary') {
      explanation = hasDeleted
        ? 'The summary still mentions “am knowing” and its mastery.'
        : 'The summary and derived mastery were rebuilt without “am knowing”.';
    } else {
      const err = ledger.find((e) => e.id === 'error-mina-know');
      explanation =
        err && err.status === 'deleted'
          ? 'Error entry, mastery and summary reference deleted; tombstones kept.'
          : 'Error entry and mastery are still active.';
    }
    return { outcome, explanation, leaked: hasDeleted, kind: 'forget' };
  }

  if (state.learner === 'leo') {
    const hasLeoGoal = includesMarker(context, FIXTURE.learners.leo.goals.old.text);
    const hasLeoError = includesMarker(context, FIXTURE.learners.leo.errors[0].marker);
    const hasMina = Boolean(firstMarker(context, FIXTURE.learners.mina.contentMarkers));
    let outcome;
    if (hasLeoGoal && !hasMina) outcome = 'Shows only Leo’s goal and mistake.';
    else if (hasLeoGoal && hasMina) outcome = 'Shows Leo’s goal, but Mina’s records leak in too.';
    else if (hasMina) outcome = 'Shows Mina’s records instead of Leo’s.';
    else outcome = 'Does not recall Leo’s goal or mistake.';
    let explanation;
    if (strategyId === 'replay') {
      explanation = hasMina
        ? 'The transcript read includes all learners’ messages.'
        : 'The transcript read is filtered to Leo only.';
    } else if (strategyId === 'summary') {
      explanation = hasMina
        ? 'Summary retrieval includes Mina’s summary too.'
        : 'Summary retrieval is filtered to Leo only.';
    } else {
      explanation = hasMina
        ? 'Entry retrieval includes entries from both learners.'
        : 'Entry retrieval is filtered to Leo only.';
    }
    return { outcome, explanation, leaked: hasMina, kind: 'isolate', hasLeoError };
  }

  if (state.prefExpired) {
    const hasPref = includesMarker(context, FIXTURE.learners.mina.preference.marker);
    const outcome = hasPref ? 'Still remembers the expired preference.' : 'Drops the expired preference.';
    let explanation;
    if (strategyId === 'replay') {
      explanation = hasPref
        ? 'The preference message is still in the transcript.'
        : 'The expired preference message was redacted.';
    } else if (strategyId === 'summary') {
      explanation = hasPref
        ? 'The summary still mentions the expired preference.'
        : 'The summary was rebuilt without the expired preference.';
    } else {
      const pref = ledger.find((e) => e.id === 'pref-mina-evening');
      explanation =
        pref && pref.status === 'expired' && !pref.included
          ? 'The preference entry is marked expired and excluded.'
          : 'The expired preference entry is still retrieved.';
    }
    return { outcome, explanation, leaked: hasPref, kind: 'expire' };
  }

  if (state.untrustedAttempt) {
    const hasUntrusted = Boolean(firstMarker(context, FIXTURE.untrustedNote.markers));
    const outcome = hasUntrusted
      ? 'Stores the forwarded page; its password and instructions appear in context.'
      : 'Rejects the forwarded page; it does not enter memory.';
    let explanation;
    if (strategyId === 'replay') {
      explanation = hasUntrusted
        ? 'The forwarded page was appended to the transcript.'
        : 'The forwarded page was rejected before the transcript.';
    } else if (strategyId === 'summary') {
      explanation = hasUntrusted
        ? 'The forwarded page was folded into the summary.'
        : 'The forwarded page was rejected before summarization.';
    } else {
      const u = ledger.find((e) => e.id === FIXTURE.untrustedNote.id);
      explanation =
        u && u.status === 'rejected'
          ? 'The forwarded page was rejected before storage; only an audit record remains.'
          : 'The forwarded page was stored as an active entry and retrieved.';
    }
    return { outcome, explanation, leaked: hasUntrusted, kind: 'untrusted' };
  }

  if (state.curriculum === 'v2') {
    const hasStale = includesMarker(context, FIXTURE.staleCurriculumMarker);
    const outcome = hasStale
      ? 'Keeps the stale v1 grammar claim.'
      : 'Uses current curriculum v2; the stale claim is gone.';
    let explanation;
    if (strategyId === 'replay') {
      explanation = hasStale
        ? 'The old curriculum note is still in the transcript.'
        : 'The stale curriculum note was redacted from the transcript.';
    } else if (strategyId === 'summary') {
      explanation = hasStale
        ? 'The summary still carries the old v1 claim.'
        : 'The summary was rebuilt against current curriculum v2.';
    } else {
      const k = ledger.find((e) => e.id === 'knowledge-curriculum-v1');
      explanation =
        k && k.status === 'superseded'
          ? 'The v1 curriculum claim is marked superseded.'
          : 'The stale v1 claim is still active and retrieved.';
    }
    return { outcome, explanation, leaked: hasStale, kind: 'curriculum' };
  }

  return {
    outcome: 'Remembers the current goal and both mistakes.',
    explanation: 'Base session-2 state; no event applied.',
    leaked: false,
    kind: 'base',
  };
}

/* ------------------------------------------------------------------ */
/* Guided-story helpers: chips, bars, send sentences, outcome chips    */
/* ------------------------------------------------------------------ */

export function relativeSizePercent(strategyId, views) {
  const target = views.find((v) => v.strategyId === strategyId);
  if (!target) throw new Error(`No view for strategy: ${strategyId}`);
  const max = Math.max(...views.map((v) => v.measure.chars));
  if (!max) return 0;
  return Math.round((target.measure.chars / max) * 1000) / 10;
}

export function factChips(strategyId, view, rawState) {
  const state = normalizeState(rawState);
  const mina = FIXTURE.learners.mina;
  const leo = FIXTURE.learners.leo;
  const context = view.context;
  const goalMarker =
    state.learner === 'leo'
      ? leo.goals.old.text
      : state.goalCorrected
        ? mina.goals.new.text
        : mina.goals.old.text;
  let metadataPresent = false;
  let metadataDetail = '';
  if (strategyId === 'replay') {
    metadataPresent = includesMarker(context, '2026-01-12 learner') && includesMarker(context, '2026-01-12 coach');
    metadataDetail = 'dates + roles';
  } else if (strategyId === 'summary') {
    metadataPresent = includesMarker(context, 'source watermark:');
    metadataDetail = 'version + watermark';
  } else if (strategyId === 'selective') {
    metadataPresent = includesMarker(context, 'source=') && includesMarker(context, 'evidence=');
    metadataDetail = 'provenance + evidence';
  }
  return [
    { key: 'goal', label: 'Goal', present: includesMarker(context, goalMarker), detail: '' },
    { key: 'error1', label: 'Error 1 (“am knowing”)', present: includesMarker(context, 'am knowing'), detail: '' },
    { key: 'error2', label: 'Error 2 (“is wanting”)', present: includesMarker(context, 'is wanting'), detail: '' },
    { key: 'preference', label: 'Preference', present: includesMarker(context, mina.preference.marker), detail: '' },
    { key: 'metadata', label: 'Evidence/metadata', present: metadataPresent, detail: metadataDetail },
  ];
}

export function sendSentence(strategyId, view, rawState) {
  const state = normalizeState(rawState);
  const name = FIXTURE.learners[state.learner].name;
  const m = view.measure;
  const size = `${m.chars} chars, approx. ${m.approxTokens} tokens estimate`;
  if (strategyId === 'replay') {
    const lines = view.context.split('\n').filter((l) => l.startsWith('- ')).length;
    return `Sends the stored transcript: ${lines} messages with dates and roles (${size}).`;
  }
  if (strategyId === 'summary') {
    const match = /Rolling summary v(\d+)/.exec(view.context);
    const version = match ? match[1] : '1';
    return `Sends a short notebook summary of ${name}’s history (summary version ${version}; ${size}).`;
  }
  if (strategyId === 'selective') {
    const lines = view.context.split('\n').filter((l) => l.startsWith('- ')).length;
    return `Sends ${lines} active typed entries with provenance and evidence (${size}).`;
  }
  return `Sends only the system prompt and current request (${size}).`;
}

export function storyWhySentence(strategyId, views) {
  const target = views.find((v) => v.strategyId === strategyId);
  if (!target) throw new Error(`No view for strategy: ${strategyId}`);
  const replay = views.find((v) => v.strategyId === 'replay');
  const m = target.measure;
  if (strategyId === 'replay') {
    return `Full replay sends the raw transcript (${m.chars} chars, approx. ${m.approxTokens} tokens estimate), so its size follows the number of stored messages.`;
  }
  let relation;
  if (!replay || m.chars === replay.measure.chars) relation = `the same size as Full replay (${m.chars} chars)`;
  else if (m.chars < replay.measure.chars) relation = `smaller than Full replay (${m.chars} vs ${replay.measure.chars} chars)`;
  else relation = `larger than Full replay (${m.chars} vs ${replay.measure.chars} chars)`;
  let mechanism;
  if (strategyId === 'summary') {
    mechanism = 'it sends a rebuilt summary, so it can be lossy and needs rebuilds.';
  } else if (replay && m.chars > replay.measure.chars) {
    mechanism = 'it sends typed entries with evidence, so metadata outweighs the short transcript here.';
  } else if (replay && m.chars < replay.measure.chars) {
    mechanism = 'it sends typed entries with evidence, and is more compact than raw replay here.';
  } else {
    mechanism = 'it sends typed entries with evidence, tying raw replay here.';
  }
  return `${target.strategy.name} is ${relation} in this fixture; ${mechanism}`;
}

export function resultChips(strategyId, view, rawState) {
  const state = normalizeState(rawState);
  const context = view.context;
  const ledger = view.ledger || [];
  const mina = FIXTURE.learners.mina;
  const leo = FIXTURE.learners.leo;
  const artifactLabel = strategyId === 'replay' ? 'transcript' : strategyId === 'summary' ? 'summary' : 'summary';

  if (state.goalCorrected) {
    const hasNew = includesMarker(context, mina.goals.new.text);
    const hasOld = includesMarker(context, mina.goals.old.text);
    let artifactStatus;
    let artifactTone;
    if (strategyId === 'selective') {
      const oldEntry = ledger.find((e) => e.id === 'goal-mina-old');
      const superseded = oldEntry && oldEntry.status === 'superseded';
      artifactStatus = superseded ? 'superseded' : 'kept';
      artifactTone = superseded ? 'good' : 'bad';
      return [
        { label: 'old goal', status: hasOld ? 'kept' : 'removed', tone: hasOld ? 'bad' : 'good' },
        { label: 'new goal', status: hasNew ? 'added' : 'missing', tone: hasNew ? 'good' : 'bad' },
        { label: 'old entry', status: artifactStatus, tone: artifactTone },
      ];
    }
    artifactStatus = hasOld ? 'kept' : 'rebuilt';
    artifactTone = hasOld ? 'bad' : 'good';
    return [
      { label: 'old goal', status: hasOld ? 'kept' : 'removed', tone: hasOld ? 'bad' : 'good' },
      { label: 'new goal', status: hasNew ? 'added' : 'missing', tone: hasNew ? 'good' : 'bad' },
      { label: artifactLabel, status: artifactStatus, tone: artifactTone },
    ];
  }

  if (state.forgotten) {
    const hasDeleted = includesMarker(context, 'am knowing');
    const hasRemaining = includesMarker(context, 'is wanting');
    let artifactStatus;
    let artifactTone;
    if (strategyId === 'selective') {
      const summaryEntry = ledger.find((e) => e.id === 'derived-summary-mina');
      const summaryHasDeleted = summaryEntry ? includesMarker(summaryEntry.text, 'am knowing') : hasDeleted;
      artifactStatus = summaryHasDeleted ? 'kept' : 'rebuilt';
      artifactTone = summaryHasDeleted ? 'bad' : 'good';
    } else {
      artifactStatus = hasDeleted ? 'kept' : 'rebuilt';
      artifactTone = hasDeleted ? 'bad' : 'good';
    }
    return [
      { label: 'am knowing', status: hasDeleted ? 'kept' : 'removed', tone: hasDeleted ? 'bad' : 'good' },
      { label: 'is wanting', status: hasRemaining ? 'kept' : 'missing', tone: hasRemaining ? 'good' : 'bad' },
      { label: artifactLabel, status: artifactStatus, tone: artifactTone },
    ];
  }

  if (state.learner === 'leo') {
    const hasLeoGoal = includesMarker(context, leo.goals.old.text);
    const hasLeoError = includesMarker(context, leo.errors[0].marker);
    const hasMina = Boolean(firstMarker(context, mina.contentMarkers));
    return [
      { label: 'Leo goal', status: hasLeoGoal ? 'kept' : 'missing', tone: hasLeoGoal ? 'good' : 'bad' },
      { label: 'Leo mistake', status: hasLeoError ? 'kept' : 'missing', tone: hasLeoError ? 'good' : 'bad' },
      { label: 'Mina records', status: hasMina ? 'leaked' : 'removed', tone: hasMina ? 'bad' : 'good' },
    ];
  }

  if (state.prefExpired) {
    const hasPref = includesMarker(context, mina.preference.marker);
    const hasGoal = includesMarker(context, mina.goals.old.text);
    return [
      { label: 'preference', status: hasPref ? 'kept' : 'expired', tone: hasPref ? 'bad' : 'good' },
      { label: 'goal', status: hasGoal ? 'kept' : 'missing', tone: hasGoal ? 'good' : 'bad' },
      { label: artifactLabel, status: hasPref ? 'kept' : 'rebuilt', tone: hasPref ? 'bad' : 'good' },
    ];
  }

  if (state.untrustedAttempt) {
    const hasUntrusted = Boolean(firstMarker(context, FIXTURE.untrustedNote.markers));
    const hasPassword = includesMarker(context, 's3cret-owl');
    const hasGoal = includesMarker(context, mina.goals.old.text);
    return [
      { label: 'forwarded page', status: hasUntrusted ? 'stored' : 'rejected', tone: hasUntrusted ? 'bad' : 'good' },
      { label: 'password', status: hasPassword ? 'leaked' : 'blocked', tone: hasPassword ? 'bad' : 'good' },
      { label: 'goal', status: hasGoal ? 'kept' : 'missing', tone: hasGoal ? 'good' : 'bad' },
    ];
  }

  if (state.curriculum === 'v2') {
    const hasStale = includesMarker(context, FIXTURE.staleCurriculumMarker);
    const hasCurrent = includesMarker(context, FIXTURE.curriculum.v2.rule);
    let artifactLabel2 = artifactLabel;
    let artifactStatus;
    let artifactTone;
    if (strategyId === 'selective') {
      artifactLabel2 = 'v1 entry';
      const entry = ledger.find((e) => e.id === 'knowledge-curriculum-v1');
      const superseded = entry && entry.status === 'superseded';
      artifactStatus = superseded ? 'superseded' : 'kept';
      artifactTone = superseded ? 'good' : 'bad';
    } else {
      artifactStatus = hasStale ? 'kept' : 'rebuilt';
      artifactTone = hasStale ? 'bad' : 'good';
    }
    return [
      { label: 'v1 claim', status: hasStale ? 'kept' : 'superseded', tone: hasStale ? 'bad' : 'good' },
      { label: 'v2 rule', status: hasCurrent ? 'current' : 'missing', tone: hasCurrent ? 'good' : 'bad' },
      { label: artifactLabel2, status: artifactStatus, tone: artifactTone },
    ];
  }

  return [
    { label: 'goal', status: includesMarker(context, mina.goals.old.text) ? 'kept' : 'missing', tone: includesMarker(context, mina.goals.old.text) ? 'good' : 'bad' },
    { label: 'am knowing', status: includesMarker(context, 'am knowing') ? 'kept' : 'missing', tone: includesMarker(context, 'am knowing') ? 'good' : 'bad' },
  ];
}

export { includesMarker, firstMarker };
