// researchData.js — research-dashboard data layer (unified persistence + §9).
//
// Reads the evidence collections written by VaniCore's adaptation_evidence.py:
//   patients/{pid}/sessions, adaptationEvaluations, adaptationProposals,
//   adaptationLifecycle, adaptationAdoptions
// plus interactionEvents/{pid}/events (per-dwell telemetry, telemetry.py).
// Falls back gracefully when a collection is empty — missing data is
// "no data yet", never zero.
//
// METRIC SEPARATION POLICY (do not merge):
// - accuracyVsTarget = prompted known-target (PilotEvalMode)
// - hitRate          = free-mode selection success
// - retargetRate     = correction behaviour
// Each is displayed in its own section and never averaged with another.
//
// §9 DATA-INTEGRITY POLICY:
// - Every number is an aggregation of actual recorded fields.
// - null measurement ≠ zero: nulls are shown as "no data", never averaged in.
// - Approval ≠ acknowledgement ≠ applied: lifecycle stages stay separate.
// - Historical records are read-only here; nothing is rewritten.
import { db } from '../../../firebase';
import {
  collection, getDocs, onSnapshot, query, orderBy, limit,
} from 'firebase/firestore';

// ── fetchers ─────────────────────────────────────────────────────────────────

export async function fetchSessions(patientId, max = 200) {
  try {
    const q = query(collection(db, 'patients', patientId, 'sessions'),
      orderBy('recordedAt', 'desc'), limit(max));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() })).reverse();
  } catch { return []; }
}

export async function fetchEvaluations(patientId, max = 200) {
  try {
    const q = query(collection(db, 'patients', patientId, 'adaptationEvaluations'),
      orderBy('recordedAt', 'desc'), limit(max));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data()).reverse();
  } catch { return []; }
}

export async function fetchProposals(patientId, max = 100) {
  try {
    const snap = await getDocs(collection(db, 'patients', patientId, 'adaptationProposals'));
    return snap.docs.map((d) => d.data())
      .sort((a, b) => (a.created_at || 0) - (b.created_at || 0));
  } catch { return []; }
}

export async function fetchAdoptionRecords(patientId) {
  try {
    const snap = await getDocs(collection(db, 'patients', patientId, 'adaptationAdoptions'));
    return snap.docs.map((d) => d.data())
      .sort((a, b) => String(a.appliedAt || '').localeCompare(String(b.appliedAt || '')));
  } catch { return []; }
}

export async function fetchLifecycle(patientId, max = 300) {
  try {
    const snap = await getDocs(collection(db, 'patients', patientId, 'adaptationLifecycle'));
    return snap.docs.map((d) => d.data());
  } catch { return []; }
}

/** Per-dwell interaction telemetry (telemetry.py): tile, latency, outcome. */
export async function fetchInteractionEvents(patientId, max = 500) {
  try {
    const q = query(collection(db, 'interactionEvents', patientId, 'events'),
      orderBy('timestamp', 'desc'), limit(max));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data()).reverse();
  } catch { return []; }   // no telemetry yet — empty state, never zero
}

/** Realtime: subscription with status for the dashboard header. Returns a cancel fn. */
export function subscribeSessions(patientId, onData, onStatus) {
  if (!patientId) return () => {};
  try {
    const q = query(collection(db, 'patients', patientId, 'sessions'),
      orderBy('recordedAt', 'desc'), limit(50));
    const unsub = onSnapshot(q, (snap) => {
      onStatus('CONNECTED');
      onData(snap.docs.map((d) => ({ id: d.id, ...d.data() })).reverse());
    }, () => onStatus('POLLING'));
    return unsub;
  } catch { onStatus('POLLING'); return () => {}; }
}

// ── filters (§1) ─────────────────────────────────────────────────────────────

export function inDateRange(rows, range, dayKey = 'recordedAt') {
  if (range?.mode === 'all') return rows;
  let from, to;
  if (range.mode === 'custom') {
    from = range.from ? new Date(range.from + 'T00:00:00').getTime() : 0;
    to = range.to ? new Date(range.to + 'T23:59:59').getTime() : Infinity;
  } else {
    from = Date.now() - range.days * 86400000;
    to = Infinity;
  }
  return rows.filter((r) => {
    const t = new Date(r[dayKey] || 0).getTime();
    return t >= from && t <= to;
  });
}

// ── derived views (pure functions — unit-testable, provider-free) ────────────

/** PilotEvalMode results per session — its OWN section, never merged with hitRate. */
export function pilotEvalTrend(sessions) {
  return sessions
    .filter((s) => s.pilotEval && s.pilotEval.prompted > 0)
    .map((s) => ({
      sessionId: s.sessionId || s.id,
      day: (s.recordedAt || '').slice(0, 10),
      prompted: s.pilotEval.prompted,
      correct: s.pilotEval.correct,
      incorrect: s.pilotEval.incorrect,
      accuracy: s.pilotEval.accuracyVsTarget,
    }));
}

/** Free-mode analytics — separate from pilot accuracy. */
export function freeModeTrend(sessions) {
  return sessions.map((s) => ({
    sessionId: s.sessionId || s.id,
    day: (s.recordedAt || '').slice(0, 10),
    hitRate: s.calculated?.hitRate,
    retargetRate: s.calculated?.retargetRate,
    medianTts: s.calculated?.timeToSelectMedianSec,
    p90Tts: s.calculated?.timeToSelectP90Sec,
    attempts: s.raw?.dwellAttempts,
    dwell: s.config?.dwell_seconds,
    revision: s.config?.revision ?? null,
  }));
}

/**
 * Session volume & pace: selections and dwell attempts per session, plus the
 * share of attempts that ended in a real selection. Answers "is the patient
 * getting more productive per session?" — volume alone can grow from noise.
 * Only recorded values are used; productivity is null when no attempts ran.
 */
export function sessionPace(sessions) {
  return sessions.map((s) => {
    const attempts = s.raw?.dwellAttempts || 0;
    const confirmed = s.raw?.confirmed || 0;
    return {
      sessionId: s.sessionId || s.id,
      day: (s.recordedAt || '').slice(0, 10),
      attempts,
      selections: confirmed,
      productivity: attempts > 0 ? confirmed / attempts : null,
      dwell: s.config?.dwell_seconds ?? null,
      revision: s.config?.revision ?? null,
    };
  });
}

// ── §2 executive summary ─────────────────────────────────────────────────────

const num = (v) => (typeof v === 'number' ? v : null);
const mean = (vals) => (vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null);

function percentile(sorted, q) {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[i];
}

/**
 * Latency percentiles. P50/P90 come from the session's own recorded fields
 * (the device computes them over valid selections only). P95 is NOT recorded
 * by the device — it is reported as null ("not captured"), never invented from
 * other numbers (§9: distinguish unavailable data from a derived value).
 */
export function latencySummary(sessions) {
  const p50s = sessions.map((s) => num(s.calculated?.timeToSelectMedianSec)).filter((v) => v !== null);
  const p90s = sessions.map((s) => num(s.calculated?.timeToSelectP90Sec)).filter((v) => v !== null);
  return {
    p50: percentile([...p50s].sort((a, b) => a - b), 0.5),
    p90: percentile([...p90s].sort((a, b) => a - b), 0.9),
    // §9 gap: the device records P50 and P90 per session; P95 is not captured.
    p95: null,
    sessionsWithLatency: p50s.length,
    totalAttempts: sessions.reduce((a, s) => a + (s.raw?.dwellAttempts || 0), 0),
  };
}

export function executiveSummary({ sessions, evaluations, adoptions, proposals, lifecycle }) {
  const free = sessions.filter((s) => s.calculated?.hitRate != null);
  const piloted = sessions.filter((s) => s.pilotEval && s.pilotEval.prompted > 0);
  const last = free[free.length - 1] || null;
  const lastPilot = piloted[piloted.length - 1] || null;
  const latestAdoption = adoptions.filter((a) => !a.error).slice(-1)[0] || null;
  const openProposals = proposals.filter((p) => p.status === 'proposed' || !p.status);
  const falseSel = free.reduce((a, s) => a + (s.raw?.falseSelections || 0), 0);
  const attempts = free.reduce((a, s) => a + (s.raw?.dwellAttempts || 0), 0);
  // Prompted accuracy: first and best COMPARABLE (research-board) sessions.
  // The paged-board rev-6 session (sessionCaveat) is shown but never becomes the
  // “best” or the comparison anchor.
  const pilotRows = piloted.map((s) => ({
    sessionId: s.sessionId || s.id,
    at: s.recordedAt || null,
    accuracy: num(s.pilotEval.accuracyVsTarget),
    correct: s.pilotEval.correct,
    prompted: s.pilotEval.prompted,
    revision: s.config?.revision ?? null,
    hitZone: s.config?.hit_zone_factor ?? null,
    comparable: !sessionCaveat(s.sessionId || s.id),
  }));
  const comparableRows = pilotRows.filter((r) => r.comparable && r.accuracy != null);
  const firstComparable = comparableRows[0] || null;
  const bestComparable = comparableRows.reduce((b, r) => (!b || r.accuracy > b.accuracy ? r : b), null);
  const latestComparable = comparableRows[comparableRows.length - 1] || null;
  return {
    totalSessions: sessions.length,
    totalSelections: free.reduce((a, s) => a + (s.raw?.confirmed || 0), 0),
    totalInteractions: attempts,
    latestHitRate: last ? num(last.calculated?.hitRate) : null,
    latestPilotAccuracy: lastPilot ? num(lastPilot.pilotEval.accuracyVsTarget) : null,
    latestPilotSession: lastPilot ? (lastPilot.sessionId || lastPilot.id) : null,
    latestPilotComparable: lastPilot ? !sessionCaveat(lastPilot.sessionId || lastPilot.id) : null,
    pilotRows,
    firstComparablePilot: firstComparable,
    bestComparablePilot: bestComparable,
    latestComparablePilot: latestComparable,
    ...latencySummary(free),
    latestRetargetRate: last ? num(last.calculated?.retargetRate) : null,
    falseActivationRate: attempts > 0 ? falseSel / attempts : null,
    falseActivationsMeasured: attempts > 0,
    currentConfig: {
      dwell: last?.config?.dwell_seconds ?? null,
      tiles: last?.config?.tile_count ?? null,
      hitZone: last?.config?.hit_zone_factor ?? null,
      revision: latestAdoption?.revision ?? null,
    },
    stage: deriveStage(last?.config),
    lastAcknowledgement: latestAdoption
      ? { at: latestAdoption.appliedAt, device: latestAdoption.deviceId, revision: latestAdoption.revision }
      : null,
    openDifficulties: openProposals.length,
  };
}

// ── §5 stage model (device config → product-facing stage) ────────────────────

/**
 * The current stage is DERIVED from the latest VERIFIED APPLIED device
 * configuration (§5: never from a mere proposal). Stage 1 (1 s dwell) is
 * experimental/deferred and cannot be derived yet — a config at 1.5 s reports
 * "below validated floor" rather than a fabricated Stage 1.
 */
export function deriveStage(config) {
  if (!config) return null;
  const dwell = num(config.dwell_seconds);
  const hz = num(config.hit_zone_factor) ?? 1.0;
  if (dwell === null) return null;
  if (dwell <= 1.9) return { id: 0, label: 'Below validated floor (no Stage 1 yet)' };
  if (dwell <= 2.4) return { id: 2, label: 'Stage 2 — 2 s dwell' };
  if (dwell <= 3.4) return { id: 3, label: 'Stage 3 — 3 s dwell' };
  if (dwell <= 4.4 && hz <= 1.0) return { id: 4, label: 'Stage 4 — 4 s dwell' };
  if (dwell <= 4.4 && hz > 1.0) return { id: 5, label: `Stage 5 — 4 s dwell, widened zones (×${hz})` };
  return { id: 6, label: 'Custom configuration' };
}

/** Stage journey: one entry per applied revision that changed the stage. */
export function stageJourney(sessions, adoptions) {
  const rows = [];
  for (const a of adoptions) {
    // the session config that first ran at/after this adoption
    const at = new Date(a.appliedAt || 0).getTime();
    const after = sessions.filter((s) => new Date(s.recordedAt || 0).getTime() >= at);
    const first = after[0];
    const stage = deriveStage(first?.config || {});
    const prev = rows[rows.length - 1];
    if (stage && (!prev || prev.stage?.id !== stage.id)) {
      rows.push({
        revision: a.revision, at: a.appliedAt, proposalId: a.proposalId || null,
        stage, config: {
          dwell: first?.config?.dwell_seconds ?? null,
          tiles: first?.config?.tile_count ?? null,
          hitZone: first?.config?.hit_zone_factor ?? null,
        },
      });
    }
  }
  return rows;
}

/**
 * Sessions grouped by calendar day (local time) for the Section-D day drill-down.
 * Every session of the day is kept — including short/invalid ones, flagged so
 * the chart can dim them instead of silently dropping evidence.
 */
export function daySessionRows(sessions, adoptions = [], proposals = []) {
  const days = new Map();
  for (const s of sessions) {
    const at = s.recordedAt ? new Date(s.recordedAt) : null;
    if (!at || Number.isNaN(at.getTime())) continue;
    const day = at.toLocaleDateString('en-CA');           // YYYY-MM-DD, local
    if (!days.has(day)) days.set(day, { day, sessions: [], adoptions: [] });
    const hit = s.calculated?.hitRate;
    const attempts = s.raw?.dwellAttempts ?? s.raw?.confirmed ?? 0;
    const c = s.config || {};
    const hz = c.hit_zone_factor ?? 1;
    const dwell = c.dwell_seconds;
    const stage = deriveStage(c);
    days.get(day).sessions.push({
      sessionId: s.sessionId,
      at: s.recordedAt,
      time: at.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
      hitRate: hit != null ? hit * 100 : null,
      attempts,
      revision: c.revision ?? null,
      dwell: dwell ?? null,
      hitZone: hz,
      stage: stage?.label || null,
      stageId: stage?.id ?? null,
      short: attempts < 5,
    });
  }
  for (const a of adoptions) {
    const at = a.appliedAt ? new Date(a.appliedAt) : null;
    if (!at || Number.isNaN(at.getTime())) continue;
    const day = at.toLocaleDateString('en-CA');
    if (!days.has(day)) days.set(day, { day, sessions: [], adoptions: [] });
    days.get(day).adoptions.push({ revision: a.revision, at: a.appliedAt, proposalId: a.proposalId || null });
  }
  // Generated proposals (proposal ≠ approval ≠ adoption) get their own marker so
  // the journey chart shows when the engine SPOKE, not only when it changed.
  for (const p of proposals) {
    const at = p.recordedAt ? new Date(p.recordedAt) : null;
    if (!at || Number.isNaN(at.getTime())) continue;
    const day = at.toLocaleDateString('en-CA');
    if (!days.has(day)) days.set(day, { day, sessions: [], adoptions: [], proposals: [] });
    if (!days.get(day).proposals) days.get(day).proposals = [];
    days.get(day).proposals.push({
      proposalId: p.proposalId || null, at: p.recordedAt,
      direction: p.direction || null,
      change: p.change || p.proposedChange || null,
    });
  }
  return [...days.values()]
    .sort((a, b) => b.day.localeCompare(a.day))              // newest day first
    .map((d) => ({ ...d, sessions: d.sessions.sort((x, y) => x.at.localeCompare(y.at)) }));
}

// ── §4 communication patterns (interaction telemetry) ────────────────────────

/**
 * §4: count ACTUAL selections only (outcome === 'selected'); cancelled,
 * gaze_left, timeout and duplicates are excluded. "activated" distinguishes
 * a selection from a caregiver message actually delivered.
 */
const TILE_CATEGORY = {
  WATER: 'Basic needs', FOOD: 'Basic needs',
  MEDICINES: 'Medical needs', PAIN: 'Medical needs', REST: 'Medical needs',
  BATHROOM: 'Basic needs',
  HELP: 'Emergency / assistance',
  'CHANGE POSITION': 'Basic needs', HYGIENE: 'Basic needs',
  'TEMPERATURE': 'Basic needs', 'TV / MUSIC': 'Comfort / other', FAMILY: 'Comfort / other',
};
export function tileCategory(tile) {
  return TILE_CATEGORY[String(tile || '').toUpperCase()] || 'Comfort / other';
}

export function selectionUsage(events) {
  const selected = events.filter((e) => e.outcome === 'selected' && e.tileId);
  const counts = new Map();
  const lastAt = new Map();
  for (const e of selected) {
    counts.set(e.tileId, (counts.get(e.tileId) || 0) + 1);
    lastAt.set(e.tileId, e.timestamp);
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  return [...counts.entries()]
    .map(([tile, n]) => ({
      tile, count: n,
      share: total ? n / total : 0,
      lastAt: lastAt.get(tile) || null,
    }))
    .sort((a, b) => b.count - a.count);
}

export function categoryDistribution(events) {
  const byCat = new Map();
  for (const e of events.filter((e) => e.outcome === 'selected' && e.tileId)) {
    const cat = tileCategory(e.tileId);
    byCat.set(cat, (byCat.get(cat) || 0) + 1);
  }
  const total = [...byCat.values()].reduce((a, b) => a + b, 0);
  return [...byCat.entries()].map(([category, n]) => ({
    category, count: n, share: total ? n / total : 0,
  })).sort((a, b) => b.count - a.count);
}

/** Stacked daily activity: one row per day, one count per tile that day. */
export function dailySelectionsByTile(events) {
  const byDay = new Map();
  for (const e of events.filter((e) => e.outcome === 'selected' && e.tileId)) {
    const day = (e.timestamp || '').slice(0, 10);
    if (!day) continue;
    if (!byDay.has(day)) byDay.set(day, {});
    const row = byDay.get(day);
    row[e.tileId] = (row[e.tileId] || 0) + 1;
  }
  return [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([day, tiles]) => ({ day, tiles }));
}

/** Time-of-day histogram over actual selections (device-local UTC timestamp). */
export function timeOfDayUsage(events) {
  const buckets = Array.from({ length: 24 }, (_, h) => ({ hour: h, count: 0 }));
  for (const e of events.filter((e) => e.outcome === 'selected' && e.timestamp)) {
    const h = new Date(e.timestamp).getUTCHours();
    if (h >= 0 && h < 24) buckets[h].count += 1;
  }
  return buckets;
}

/** Per-tile accuracy: attempts vs confirmed selections, from session perTile. */
export function perTileAccuracy(sessions) {
  const agg = new Map();
  for (const s of sessions) {
    for (const [tile, t] of Object.entries(s.perTile || {})) {
      const row = agg.get(tile) || { tile, attempts: 0, confirmed: 0, shortMisses: 0 };
      row.attempts += t.attempts || 0;
      row.confirmed += t.confirmed || 0;
      row.shortMisses += t.shortMisses || 0;
      agg.set(tile, row);
    }
  }
  return [...agg.values()].map((r) => ({
    ...r, hitRate: r.attempts ? r.confirmed / r.attempts : null,
  })).sort((a, b) => b.attempts - a.attempts);
}

// ── §5 adaptation lifecycle ──────────────────────────────────────────────────

/** decided_at/decidedAt may be an ISO string or epoch seconds — normalise to ISO. */
const parseDecisionAt = (p) => {
  const raw = p.decided_at || p.decidedAt || p.decided_at_local;
  if (!raw) return null;
  const d = typeof raw === 'number' ? new Date(raw * 1000) : new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/**
 * Lifecycle roll-up per proposal: APPROVED ≠ APPLIED — both are shown.
 * The proposal's own `status` is authoritative for the caregiver decision:
 * lifecycle transition docs may be sparse, but an approval recorded on the
 * proposal itself must still surface as APPROVED in the timeline.
 */
export function proposalLifecycleView(proposals, lifecycle) {
  const byId = new Map();
  for (const t of lifecycle || []) {
    if (!byId.has(t.proposalId)) byId.set(t.proposalId, []);
    byId.get(t.proposalId).push(t);
  }
  const directionOf = (kind, change) => {
    const d = change?.dwell_seconds;
    if (d != null) return d > 0 ? 'easier (dwell up)' : 'step-down (dwell down)';
    if (kind?.includes('shrink')) return 'step-down (full board restored)';
    if (kind?.includes('expand') || kind?.includes('relax') || kind?.includes('ease')) return 'easier (wider zones / longer dwell)';
    if (kind?.includes('improve') || kind?.includes('bidirectional')) return 'improvement';
    return null;
  };
  return (proposals || []).map((p) => {
    const transitions = byId.get(p.proposalId) || [];
    const last = transitions.slice(-1)[0];
    return {
      proposalId: p.proposalId,
      kind: p.proposal?.kind,
      direction: directionOf(p.proposal?.kind, p.proposal?.change),
      createdAt: p.created_at ? new Date(p.created_at * 1000).toISOString() : null,
      change: p.proposal?.change || {},
      status: p.status || null,
      evidence: { sessions: p.basedOnSessions, evaluations: p.evaluationIds },
      transitions,
      // caregiver decision from the proposal record itself, not only lifecycle
      approvedAt: parseDecisionAt(p),
      terminalState: last?.to
        || (p.status === 'approved' ? 'APPROVED' : p.status === 'rejected' ? 'REJECTED' : 'PROPOSED'),
    };
  });
}

/**
 * §5 Graph B — funnel. Denominators are the previous stage's count; stages
 * with no upstream denominator (0) show no percentage. Approval is read from
 * the proposals' own decided status; acknowledgement from adoption records
 * (error-free); "verified" = an adoption whose appliedRevision is recorded.
 */
export function adaptationFunnel({ evaluations, proposals, lifecycle, adoptions }) {
  const nEval = evaluations.length;
  const nProp = proposals.length;
  const delivered = proposals.filter((p) => p.recordedAt).length;
  const approved = proposals.filter((p) => p.status === 'approved').length;
  const rejected = proposals.filter((p) => p.status === 'rejected').length;
  const acked = adoptions.filter((a) => !a.error).length;
  const applied = adoptions.filter((a) => !a.error && a.appliedRevision != null).length;
  const pctOf = (n, of) => (of > 0 ? n / of : null);
  return {
    stages: [
      { name: 'Evaluations', n: nEval, of: null },
      { name: 'Proposals generated', n: nProp, of: nEval },
      { name: 'Delivered to caregiver', n: delivered, of: nProp },
      { name: 'Approved', n: approved, of: nProp },
      { name: 'Device acknowledged', n: acked, of: approved },
      { name: 'Applied revision verified', n: applied, of: acked },
    ].map((s) => ({ ...s, rate: pctOf(s.n, s.of) })),
    rejected,
  };
}

// ── §6 before/after ──────────────────────────────────────────────────────────

/**
 * Before/after around one adopted revision. Windows are taken as the sessions
 * immediately before and after the adoption timestamp (comparable windows of
 * up to `windowSessions` each), and only comparable metrics are paired.
 */
export function beforeAfter(sessions, adoptedRevision, adoptionAt, windowSessions = 4) {
  if (!adoptedRevision && !adoptionAt) return null;
  const cut = adoptionAt ? new Date(adoptionAt).getTime() : null;
  const cfgRev = (s) => (s.config?.revision ?? null);
  // A caveated session (e.g. the paged-board 183603) is NOT comparable — keeping
  // it in the "after" window would report a 100% post-adoption accuracy that is
  // an artefact of a different board geometry. Exclude it from the comparison.
  const comparable = sessions.filter((s) => !sessionCaveat(s.sessionId || s.id));
  const pre = comparable.filter((s) => (cut ? new Date(s.recordedAt || 0).getTime() < cut
    : (cfgRev(s) !== null && cfgRev(s) < adoptedRevision))).slice(-windowSessions);
  const post = comparable.filter((s) => (cut ? new Date(s.recordedAt || 0).getTime() >= cut
    : (cfgRev(s) !== null && cfgRev(s) >= adoptedRevision))).slice(0, windowSessions);
  const pair = (key) => {
    const b = mean(pre.map((s) => num(s.calculated?.[key])).filter((v) => v !== null));
    const a = mean(post.map((s) => num(s.calculated?.[key])).filter((v) => v !== null));
    return { before: b, after: a, change: b !== null && a !== null ? a - b : null };
  };
  const falseRate = (rows) => {
    const att = rows.reduce((a, s) => a + (s.raw?.dwellAttempts || 0), 0);
    const f = rows.reduce((a, s) => a + (s.raw?.falseSelections || 0), 0);
    return att > 0 ? f / att : null;
  };
  const pilotAcc = (rows) => {
    const vals = rows.filter((s) => s.pilotEval?.prompted > 0)
      .map((s) => num(s.pilotEval.accuracyVsTarget)).filter((v) => v !== null);
    return mean(vals);
  };
  const before = {
    hitRate: pair('hitRate'), retargetRate: pair('retargetRate'),
    p50: pair('timeToSelectMedianSec'), p90: pair('timeToSelectP90Sec'),
  };
  const pilot = {
    before: pilotAcc(pre), after: pilotAcc(post),
    change: pilotAcc(pre) !== null && pilotAcc(post) !== null ? pilotAcc(post) - pilotAcc(pre) : null,
  };
  const fr = {
    before: falseRate(pre), after: falseRate(post),
    change: falseRate(pre) !== null && falseRate(post) !== null ? falseRate(post) - falseRate(pre) : null,
  };
  const interpretation = (() => {
    if (!pre.length || !post.length) return 'INSUFFICIENT_EVIDENCE';
    if (before.hitRate.before === null || before.hitRate.after === null) return 'INSUFFICIENT_EVIDENCE';
    const d = before.hitRate.change;
    if (d === null) return 'INSUFFICIENT_EVIDENCE';
    if (d > 0.05) return 'IMPROVEMENT_OBSERVED';
    if (d < -0.05) return 'PERFORMANCE_DECLINED';
    return 'NO_MEANINGFUL_CHANGE';
  })();
  return {
    revision: adoptedRevision, nPre: pre.length, nPost: post.length,
    hitRate: before.hitRate, retargetRate: before.retargetRate,
    p50: before.p50, p90: before.p90,
    pilotAccuracy: pilot, falseActivationRate: fr,
    interpretation,
    preSessionIds: pre.map((s) => s.sessionId || s.id),
    postSessionIds: post.map((s) => s.sessionId || s.id),
  };
}

// ── §3 combined session verdict ──────────────────────────────────────────────

/**
 * One row per session that answers "is this session good or struggling" in a
 * single bar: stacked composition of dwell ATTEMPT OUTCOMES plus a verdict
 * colour. Every input is a raw recorded counter — nothing derived beyond
 * ratios of those counters, so the chart cannot show a number the device
 * never measured.
 *
 *   confirmed / attempts  → selections that landed (the good part)
 *   retargeted / attempts → gaze had to re-adjust before landing
 *   dropped+false / rest  → lost progress or wrong activation
 *
 * verdict bands (on hit rate, with an attempts floor so tiny sessions cannot
 * masquerade as verdicts):
 *   ≥ 70%  DOING WELL        (green)
 *   55–70% MIXED             (amber)
 *   < 55%  STRUGGLING        (red)
 *   attempts < 8  INSUFFICIENT EVIDENCE (grey — mirrors the device's own
 *                 MIN_ATTEMPTS_PER_SESSION signal gate)
 */
export function sessionVerdicts(sessions) {
  const rows = [];
  for (const s of sessions) {
    const attempts = s.raw?.dwellAttempts || 0;
    if (attempts === 0) continue;
    const confirmed = s.raw?.confirmed || 0;
    const retargeted = s.raw?.retargetedAttempts || 0;
    const falseSel = s.raw?.falseSelections || 0;
    const dropped = s.raw?.droppedDwells || 0;
    const rest = Math.max(0, attempts - confirmed - retargeted - falseSel - dropped);
    const hitRate = s.calculated?.hitRate;
    const verdict = attempts < 8 || hitRate == null
      ? 'INSUFFICIENT'
      : hitRate >= 0.70 ? 'WELL'
      : hitRate >= 0.55 ? 'MIXED'
      : 'STRUGGLING';
    rows.push({
      sessionId: s.sessionId || s.id,
      day: (s.recordedAt || '').slice(0, 10),
      attempts, confirmed, retargeted, falseSel, dropped, rest,
      hitRate: hitRate != null ? Math.round(hitRate * 100) : null,
      verdict,
    });
  }
  return rows;
}

export const VERDICT_META = {
  WELL: { colour: '#10b981', label: 'Doing well (hit ≥ 70%)' },
  MIXED: { colour: '#f59e0b', label: 'Mixed (55–70%)' },
  STRUGGLING: { colour: '#ef4444', label: 'Struggling (< 55%)' },
  INSUFFICIENT: { colour: '#9ca3af', label: 'Too few attempts to judge' },
};

// ── data provenance ──────────────────────────────────────────────────────────

export function provenanceLabel(session) {
  const pid = String(session.patientId || '');
  if (pid.includes('SYNTHETIC')) return 'SYNTHETIC';
  if (pid.includes('DEV') || pid.includes('TEST')) return 'DEV-TEST';
  return 'PARTICIPANT';
}

/** §9: what this dashboard cannot show yet — recorded gaps, not fabricated data. */
export const KNOWN_GAPS = [
  'P95 selection latency is not recorded by the device (only P50/P90 per session).',
  'Usability events live in the device-local *_usability.ndjson and are not yet synced to Firestore — the Patient Experience section shows the gap until device-side sync ships.',
  'Session summaries do not carry deviceId; the Device filter applies to adoption records and telemetry only.',
  'Caregiver message DELIVERY (post-selection notification) is not recorded — selections and deliveries must not be conflated.',
  'Session 20261225_183603 (rev 6, 27/27) ran on a PAGED board (3 tiles/page + control strip), not the 3×3 research board — its prompted accuracy is NOT comparable to the research-board baseline (85.2%) or Experiment 4 (88.9%). It is excluded from trend comparisons until a clean rev-6 research-board session exists.',
];

/**
 * Per-session comparability caveats (documented, not inferred).
 * Keyed on the session-id suffix so it works with the Firestore sessionId
 * (…_20261225_183603). These sessions are SHOWN (the evidence is real) but
 * must not be read as a like-for-like research-board result.
 */
export const SESSION_CAVEATS = {
  '20261225_183603': {
    label: 'PAGED BOARD — not comparable',
    text: 'After revision 6 was applied mid-session the board rebuilt as a paged ' +
      'board (3 tiles/page, NEXT/PREV/PAUSE controls; 33 control events in this ' +
      'recording), not the 3×3 research board. Prompted accuracy here measures a ' +
      'different interface and is excluded from the adaptation comparison.',
  },
};

export function sessionCaveat(sessionId) {
  const id = String(sessionId || '');
  const key = Object.keys(SESSION_CAVEATS).find((k) => id.endsWith(k));
  return key ? SESSION_CAVEATS[key] : null;
}
