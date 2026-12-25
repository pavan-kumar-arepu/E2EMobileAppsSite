// researchData.test.js — pure-derivation tests for the research dashboard.
// Firebase is stubbed before researchData.js imports it: the functions under
// test are pure and provider-free; only the module top-level touches db.
jest.mock('../../../firebase', () => ({ db: {} }));
import {
  inDateRange, latencySummary, executiveSummary, deriveStage, stageJourney,
  selectionUsage, categoryDistribution, dailySelectionsByTile, timeOfDayUsage,
  sessionPace,
  proposalLifecycleView, adaptationFunnel, beforeAfter, provenanceLabel,
  perTileAccuracy, KNOWN_GAPS, sessionVerdicts, sessionCaveat, SESSION_CAVEATS,
} from './researchData';

const T = '2026-12-16T16:00:00.000Z';
const sess = (over = {}) => ({
  sessionId: 'feature2_P_1', patientId: 'P', recordedAt: T,
  config: { dwell_seconds: 4.0, tile_count: 12, revision: 1, hit_zone_factor: 1.0 },
  calculated: { hitRate: 0.5, retargetRate: 0.3, timeToSelectMedianSec: 4.1, timeToSelectP90Sec: 4.13 },
  raw: { dwellAttempts: 10, confirmed: 5, falseSelections: 0 },
  pilotEval: { prompted: 0, correct: 0, incorrect: 0 },
  perTile: { WATER: { attempts: 4, confirmed: 2, shortMisses: 1 } },
  ...over,
});

describe('inDateRange', () => {
  it('filters by day window and passes all-time through', () => {
    const rows = [sess(), sess({ recordedAt: '2026-01-01T00:00:00Z' })];
    expect(inDateRange(rows, { mode: 'all' })).toHaveLength(2);
    expect(inDateRange(rows, { mode: 'days', days: 7 })).toHaveLength(1);
    expect(inDateRange(rows, { mode: 'custom', from: '2026-12-16', to: '2026-12-16' })).toHaveLength(1);
  });
});

describe('latencySummary — §9: P95 is a documented gap, not invented', () => {
  it('reports p50/p90 from recorded fields and p95 null', () => {
    const s = latencySummary([sess(), sess({ calculated: { timeToSelectMedianSec: 4.2, timeToSelectP90Sec: 4.3 } })]);
    expect(s.p50).toBe(4.2);    // upper percentile of session medians
    expect(s.p90).toBe(4.3);    // upper percentile of session p90s
    expect(s.p95).toBeNull();
    expect(s.sessionsWithLatency).toBe(2);
  });
});

describe('deriveStage — derived from verified config, never from a proposal', () => {
  it('maps dwell/hit-zone to product stages', () => {
    expect(deriveStage({ dwell_seconds: 4.0, hit_zone_factor: 1.0 }).id).toBe(4);
    expect(deriveStage({ dwell_seconds: 4.0, hit_zone_factor: 1.2 }).id).toBe(5);
    expect(deriveStage({ dwell_seconds: 2.0, hit_zone_factor: 1.0 }).id).toBe(2);
    expect(deriveStage({ dwell_seconds: 7.0, hit_zone_factor: 1.5 }).id).toBe(6);
    expect(deriveStage(null)).toBeNull();
  });
});

describe('selectionUsage — §4 counts actual selections only', () => {
  const events = [
    { outcome: 'selected', tileId: 'WATER', timestamp: T },
    { outcome: 'selected', tileId: 'WATER', timestamp: T },
    { outcome: 'selected', tileId: 'PAIN', timestamp: T },
    { outcome: 'gaze_left', tileId: 'PAIN', timestamp: T },   // excluded
    { outcome: 'cancelled', tileId: 'FOOD', timestamp: T },   // excluded
    { outcome: 'duplicate', tileId: 'WATER', timestamp: T },  // excluded
    { outcome: 'selected', tileId: null, timestamp: T },      // excluded
  ];
  it('ranks tiles by selection count with shares', () => {
    const rows = selectionUsage(events);
    expect(rows[0]).toEqual(expect.objectContaining({ tile: 'WATER', count: 2 }));
    expect(rows[0].share).toBeCloseTo(2 / 3, 5);
    expect(rows.find((r) => r.tile === 'FOOD')).toBeUndefined();
  });
  it('buckets categories from the actual tile vocabulary', () => {
    const cats = categoryDistribution(events);
    const water = cats.find((c) => c.category === 'Basic needs');
    const pain = cats.find((c) => c.category === 'Medical needs');
    expect(water.count).toBe(2);
    expect(pain.count).toBe(1);
  });
});

describe('sessionPace — volume vs productivity', () => {
  it('computes selections per attempt and leaves productivity null with zero attempts', () => {
    const rows = sessionPace([
      sess({ raw: { dwellAttempts: 10, confirmed: 5 } }),
      sess({ raw: { dwellAttempts: 0, confirmed: 0 } }),
    ]);
    expect(rows[0]).toEqual(expect.objectContaining({ attempts: 10, selections: 5, productivity: 0.5 }));
    expect(rows[1].productivity).toBeNull();
  });
});

describe('daily + time-of-day views', () => {
  const events = [
    { outcome: 'selected', tileId: 'WATER', timestamp: '2026-12-16T08:30:00Z' },
    { outcome: 'selected', tileId: 'PAIN', timestamp: '2026-12-16T08:45:00Z' },
    { outcome: 'selected', tileId: 'WATER', timestamp: '2026-12-17T21:10:00Z' },
  ];
  it('stacks daily rows per tile', () => {
    const rows = dailySelectionsByTile(events);
    expect(rows).toHaveLength(2);
    expect(rows[0].tiles).toEqual({ WATER: 1, PAIN: 1 });
    expect(rows[1].tiles).toEqual({ WATER: 1 });
  });
  it('buckets by UTC hour', () => {
    const buckets = timeOfDayUsage(events);
    expect(buckets[8].count).toBe(2);
    expect(buckets[21].count).toBe(1);
    expect(buckets.reduce((a, b) => a + b.count, 0)).toBe(3);
  });
});

describe('proposalLifecycleView + funnel — approval ≠ acknowledgement', () => {
  const proposals = [
    {
      proposalId: 'prop-1', created_at: 1765300000, status: 'approved',
      proposal: { kind: 'hit_zone_expand', change: { hit_zone_factor: 1.2 } }, recordedAt: T,
      basedOnSessions: ['s1'], evaluationIds: ['e1']
    },
    {
      proposalId: 'prop-2', created_at: 1765300100, status: 'proposed',
      proposal: { kind: 'dwell_increase', change: { dwell_seconds: 4.0 } }
    },
  ];
  const lifecycle = [
    { proposalId: 'prop-1', from: 'EVALUATED', to: 'APPROVED', at: T },
    { proposalId: 'prop-1', from: 'APPROVED', to: 'APPLIED', at: T },
  ];
  const adoptions = [
    { revision: 3, error: null, appliedRevision: 3, appliedAt: T },
    { revision: 4, error: 'boom', appliedRevision: 4, appliedAt: T },
  ];
  it('rolls up transitions and terminal state per proposal', () => {
    const rows = proposalLifecycleView(proposals, lifecycle);
    expect(rows[0].terminalState).toBe('APPLIED');
    // prop-2 has status 'proposed' and no evaluations — it never reached EVALUATED
    expect(rows[1].terminalState).toBe('PROPOSED');
    expect(rows[0].change).toEqual({ hit_zone_factor: 1.2 });
  });
  it('surfaces caregiver approval from the proposal record even without lifecycle docs', () => {
    const rows = proposalLifecycleView(proposals, []);
    expect(rows[0].terminalState).toBe('APPROVED');
    expect(rows[0].approvedAt).toBeNull(); // no decided_at field on fixture
    expect(rows[0].direction).toBe('easier (wider zones / longer dwell)');
  });
  it('funnel keeps failed adoptions out of acknowledged', () => {
    const f = adaptationFunnel({ evaluations: [sess()], proposals, lifecycle, adoptions });
    const byName = Object.fromEntries(f.stages.map((s) => [s.name, s]));
    expect(byName['Evaluations'].n).toBe(1);
    expect(byName['Approved'].n).toBe(1);
    expect(byName['Device acknowledged'].n).toBe(1);   // failed adoption excluded
    expect(byName['Applied revision verified'].n).toBe(1);
    expect(f.rejected).toBe(0);
  });
});

describe('stageJourney', () => {
  it('records a transition only when the derived stage changes', () => {
    const sessions = [
      sess({ recordedAt: '2026-12-16T15:00:00Z', config: { dwell_seconds: 4.0, tile_count: 12, hit_zone_factor: 1.0 } }),
      sess({ recordedAt: '2026-12-16T18:00:00Z', config: { dwell_seconds: 4.0, tile_count: 12, hit_zone_factor: 1.2 } }),
      sess({ recordedAt: '2026-12-16T19:00:00Z', config: { dwell_seconds: 4.0, tile_count: 12, hit_zone_factor: 1.2 } }),
    ];
    const adoptions = [
      { revision: 1, appliedAt: '2026-12-16T14:00:00Z', proposalId: null },
      { revision: 2, appliedAt: '2026-12-16T17:30:00Z', proposalId: 'prop-1' },
    ];
    const rows = stageJourney(sessions, adoptions);
    expect(rows).toHaveLength(2);
    expect(rows[0].stage.id).toBe(4);
    expect(rows[1].stage.id).toBe(5);
    expect(rows[1].proposalId).toBe('prop-1');
  });
});

describe('beforeAfter — comparable windows, equal metrics only', () => {
  const base = {
    config: { dwell_seconds: 4.0, tile_count: 12, hit_zone_factor: 1.0 },
    calculated: { hitRate: 0.3, retargetRate: 0.6, timeToSelectMedianSec: 4.1, timeToSelectP90Sec: 4.13 },
    raw: { dwellAttempts: 10, confirmed: 3, falseSelections: 0 },
  };
  const sessions = [
    sess({ ...base, sessionId: 'pre-1', recordedAt: '2026-12-16T10:00:00Z' }),
    sess({ ...base, sessionId: 'post-1', recordedAt: '2026-12-16T18:00:00Z', config: { dwell_seconds: 4.0, hit_zone_factor: 1.2 } }),
  ];
  it('pairs hit rate and classifies the interpretation', () => {
    const ba = beforeAfter(sessions, 2, '2026-12-16T17:00:00Z');
    expect(ba.nPre).toBe(1);
    expect(ba.nPost).toBe(1);
    expect(ba.hitRate.after).toBeCloseTo(0.3, 5);
    expect(['IMPROVEMENT_OBSERVED', 'NO_MEANINGFUL_CHANGE', 'PERFORMANCE_DECLINED']).toContain(ba.interpretation);
  });
  it('says insufficient evidence with no post sessions', () => {
    const ba = beforeAfter(sessions, 9, '2027-01-01T00:00:00Z');
    expect(ba.nPost).toBe(0);
    expect(ba.interpretation).toBe('INSUFFICIENT_EVIDENCE');
  });
});

describe('sessionVerdicts — one glance: well / mixed / struggling / insufficient', () => {
  const mk = (raw, hit, attempts) => sess({
    raw: { ...raw }, calculated: { hitRate: hit },
    config: { dwell_seconds: 4.0, tile_count: 12, hit_zone_factor: 1.0 },
  });
  it('classifies verdicts from recorded counters with an attempts floor', () => {
    const rows = sessionVerdicts([
      mk({ dwellAttempts: 20, confirmed: 16, retargetedAttempts: 3, falseSelections: 0, droppedDwells: 1 }, 0.8),
      mk({ dwellAttempts: 15, confirmed: 7, retargetedAttempts: 7, falseSelections: 1, droppedDwells: 0 }, 0.47),
      mk({ dwellAttempts: 4, confirmed: 4, retargetedAttempts: 0, falseSelections: 0, droppedDwells: 0 }, 1.0),
    ]);
    expect(rows[0].verdict).toBe('WELL');
    expect(rows[1].verdict).toBe('STRUGGLING');
    expect(rows[2].verdict).toBe('INSUFFICIENT');   // 4 attempts < the 8-attempt floor
    // composition fractions sum to 1 for every session
    for (const r of rows) {
      const sum = r.confirmed + r.retargeted + r.falseSel + r.dropped + r.rest;
      expect(sum).toBe(r.attempts);
    }
  });
  it('maps the mid band to MIXED', () => {
    const rows = sessionVerdicts([mk({ dwellAttempts: 10, confirmed: 6, retargetedAttempts: 4 }, 0.6)]);
    expect(rows[0].verdict).toBe('MIXED');
  });
});

describe('provenance + per-tile accuracy + gaps', () => {
  it('labels provenance from the id', () => {
    expect(provenanceLabel({ patientId: 'PAT-SYNTHETIC-1' })).toBe('SYNTHETIC');
    expect(provenanceLabel({ patientId: 'PAT-20261217173903' })).toBe('PARTICIPANT');
  });
  it('aggregates per-tile attempts across sessions', () => {
    const rows = perTileAccuracy([sess(), sess()]);
    expect(rows[0]).toEqual(expect.objectContaining({ tile: 'WATER', attempts: 8, confirmed: 4, shortMisses: 2 }));
    expect(rows[0].hitRate).toBeCloseTo(0.5, 5);
  });
  it('documents the §9 gaps', () => {
    expect(KNOWN_GAPS.some((g) => g.includes('P95'))).toBe(true);
    expect(KNOWN_GAPS.some((g) => g.includes('usability'))).toBe(true);
  });
});

describe('executiveSummary — pilot and free metrics stay separate', () => {
  const pilot = sess({
    calculated: { hitRate: 0.1, retargetRate: 0.2 },
    pilotEval: { prompted: 12, correct: 12, incorrect: 0, accuracyVsTarget: 1.0 },
  });
  it('never conflates accuracyVsTarget with hitRate', () => {
    const s = executiveSummary({ sessions: [pilot], evaluations: [], adoptions: [], proposals: [], lifecycle: [] });
    expect(s.latestPilotAccuracy).toBe(1.0);
    expect(s.latestHitRate).toBe(0.1);
    expect(s.stage.label).toContain('Stage 4');
  });
});

describe('non-comparable session caveat (paged board, rev 6)', () => {
  const paged = sess({
    sessionId: 'feature2_PAT-20261223171721_20261225_183603',
    recordedAt: '2026-12-25T13:06:03.000Z',
    config: { dwell_seconds: 4.0, tile_count: 9, revision: 6, hit_zone_factor: 1.2 },
    pilotEval: { prompted: 27, correct: 27, incorrect: 0, accuracyVsTarget: 1.0 },
  });
  it('flags the paged-board session and nothing else', () => {
    expect(sessionCaveat('feature2_PAT-20261223171721_20261225_183603')).toBe(SESSION_CAVEATS['20261225_183603']);
    expect(sessionCaveat('feature2_PAT-20261223171721_20261225_175023')).toBeNull();
    expect(KNOWN_GAPS.some((g) => g.includes('183603'))).toBe(true);
  });
  it('excludes it from the before/after adaptation comparison', () => {
    const post = sess({
      sessionId: 'feature2_PAT-20261223171721_20261225_175023',
      recordedAt: '2026-12-25T13:02:00.000Z',
      config: { dwell_seconds: 4.0, tile_count: 9, revision: 5, hit_zone_factor: 1.0 },
      pilotEval: { prompted: 27, correct: 8, incorrect: 19, accuracyVsTarget: 0.296 },
    });
    const ba = beforeAfter([post, paged], 6, '2026-12-25T13:06:11.000Z');
    // the paged-board session must not become the 'after' accuracy
    expect(ba.postSessionIds).not.toContain(paged.sessionId);
  });
});

describe('accuracy progression (Executive summary strip)', () => {
  const pilot = (sid, acc, rev, hz, c, n) => sess({
    sessionId: `feature2_PAT-20261223171721_${sid}`,
    config: { dwell_seconds: 4.0, tile_count: 9, revision: rev, hit_zone_factor: hz },
    pilotEval: { prompted: n, correct: c, incorrect: n - c, accuracyVsTarget: acc },
  });
  it('baseline → best comparable → latest; the paged session is flagged, never "best"', () => {
    const s = executiveSummary({
      sessions: [
        pilot('20261225_110101', 0.852, 1, 1.0, 23, 27),
        pilot('20261225_165004', 0.889, 4, 1.2, 24, 27),
        pilot('20261225_175023', 0.296, 5, 1.0, 8, 27),
        pilot('20261225_183603', 1.0, 6, 1.2, 27, 27),
      ],
      evaluations: [], adoptions: [], proposals: [], lifecycle: [],
    });
    expect(s.pilotRows.map((r) => Math.round(r.accuracy * 100))).toEqual([85, 89, 30, 100]);
    expect(s.pilotRows.map((r) => r.comparable)).toEqual([true, true, true, false]);
    expect(Math.round(s.firstComparablePilot.accuracy * 100)).toBe(85);
    expect(Math.round(s.bestComparablePilot.accuracy * 100)).toBe(89);
    expect(Math.round(s.latestComparablePilot.accuracy * 100)).toBe(30);
    expect(s.latestPilotAccuracy).toBe(1.0);
    expect(s.latestPilotComparable).toBe(false);
  });
});
