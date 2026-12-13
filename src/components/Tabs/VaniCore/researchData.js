// researchData.js — research-dashboard data layer (milestone: unified persistence).
//
// Reads the NEW evidence collections written by VaniCore's
// adaptation_evidence.py (patients/{pid}/sessions, adaptationEvaluations,
// adaptationProposals, adaptationLifecycle, adaptationAdoptions) plus the
// existing interactionEvents. Falls back gracefully when a collection is
// empty — missing data is "no data yet", never zero.
//
// METRIC SEPARATION POLICY (do not merge):
// - accuracyVsTarget = prompted known-target (PilotEvalMode)
// - hitRate          = free-mode selection success
// - retargetRate     = correction behaviour
// Each is displayed in its own section and never averaged with another.
import { db } from '../../../firebase';
import {
  collection, getDocs, onSnapshot, query, orderBy, limit, doc, getDoc,
} from 'firebase/firestore';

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

export async function fetchAdoptionRecords(patientId) {
  try {
    const snap = await getDocs(collection(db, 'patients', patientId, 'adaptationAdoptions'));
    return snap.docs.map((d) => d.data());
  } catch { return []; }
}

export async function fetchLifecycle(patientId) {
  try {
    const snap = await getDocs(collection(db, 'patients', patientId, 'adaptationLifecycle'));
    return snap.docs.map((d) => d.data());
  } catch { return []; }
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
  }));
}

/** Before/after around one adopted revision: configRevision N-1 vs >= N. */
export function beforeAfter(sessions, adoptedRevision) {
  if (!adoptedRevision) return null;
  const cfg = (s) => s.config?.revision ?? null;
  const pre = sessions.filter((s) => cfg(s) !== null && cfg(s) < adoptedRevision);
  const post = sessions.filter((s) => cfg(s) !== null && cfg(s) >= adoptedRevision);
  const avg = (rows, key) => {
    const vals = rows.map((r) => r.calculated?.[key]).filter((v) => typeof v === 'number');
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  };
  return {
    revision: adoptedRevision,
    nPre: pre.length, nPost: post.length,
    before: { hitRate: avg(pre, 'hitRate'), medianTts: avg(pre, 'timeToSelectMedianSec') },
    after: { hitRate: avg(post, 'hitRate'), medianTts: avg(post, 'timeToSelectMedianSec') },
  };
}

/** Lifecycle roll-up per proposal: APPROVED ≠ APPLIED — both are shown. */
export function proposalLifecycleView(proposals, lifecycle) {
  const byId = new Map();
  for (const t of lifecycle || []) {
    if (!byId.has(t.proposalId)) byId.set(t.proposalId, []);
    byId.get(t.proposalId).push(t);
  }
  return (proposals || []).map((p) => ({
    proposalId: p.proposalId,
    kind: p.proposal?.kind,
    createdAt: p.createdAt,
    evidence: { sessions: p.basedOnSessions, evaluations: p.evaluationIds },
    transitions: byId.get(p.proposalId) || [],
    terminalState: (byId.get(p.proposalId) || []).slice(-1)[0]?.to || 'EVALUATED',
  }));
}

/** Data provenance label — synthetic/dev/real. Reads the session's own tag. */
export function provenanceLabel(session) {
  const pid = String(session.patientId || '');
  if (pid.includes('SYNTHETIC')) return 'SYNTHETIC';
  if (pid.includes('DEV') || pid.includes('TEST')) return 'DEV-TEST';
  return 'PARTICIPANT';
}
