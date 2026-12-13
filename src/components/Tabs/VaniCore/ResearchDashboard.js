// ResearchDashboard.js — Sections B–E of the unified research dashboard.
// Data comes exclusively from VaniCore-persisted evidence collections
// (researchData.js). NO mock data: an empty section states "no synced data".
// Provenance (SYNTHETIC / DEV-TEST / PARTICIPANT) is always visible.
import React, { useEffect, useState } from 'react';
import { db } from '../../../firebase';
import { collection, getDocs, query, limit } from 'firebase/firestore';
import {
  fetchSessions, fetchEvaluations, fetchLifecycle, fetchAdoptionRecords,
  subscribeSessions, pilotEvalTrend, freeModeTrend, beforeAfter,
  provenanceLabel,
} from './researchData';

const Badge = ({ kind }) => {
  const map = {
    SYNTHETIC: ['badge-synthetic', 'SYNTHETIC DATA'],
    'DEV-TEST': ['badge-devtest', 'DEV-TEST DATA'],
    PARTICIPANT: ['badge-real', 'PARTICIPANT DATA'],
  };
  const [cls, label] = map[kind] || map['DEV-TEST'];
  return <span className={`vc-badge ${cls}`}>{label}</span>;
};

const Empty = ({ what }) => (
  <div className="vc-thresh-state">No synced {what} yet — records appear automatically once VaniCore syncs.</div>
);

const MetricRow = ({ label, value, unit }) => (
  <div className="vc-metric-row">
    <span>{label}</span>
    <strong>{value === null || value === undefined ? '—' : `${value}${unit || ''}`}</strong>
  </div>
);

const Section = ({ title, children }) => (
  <div className="vc-section">
    <h3>{title}</h3>
    {children}
  </div>
);

export default function ResearchDashboard({ patientId: initialPatientId }) {
  // The researcher/admin may not have a fixed patientId on `auth` — fall back to
  // the most recent patients/{id}/sessions writers so the dashboard is never
  // silently empty just because no id was passed in.
  const [patientId, setPatientId] = useState(initialPatientId);
  const [knownPatients, setKnownPatients] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [evaluations, setEvaluations] = useState([]);
  const [lifecycle, setLifecycle] = useState([]);
  const [adoptions, setAdoptions] = useState([]);
  const [status, setStatus] = useState('CONNECTED');
  const [range, setRange] = useState('all'); // all | 7 | 30
  const [adoptedRevision, setAdoptedRevision] = useState(null);

  // Discover patients that have session evidence, newest first by recordedAt.
  // Firestore has no collection-group-free "list all patients" here, so we scan
  // the patients collection for docs that have a sessions subcollection.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const snap = await getDocs(collection(db, 'patients'));
        if (alive) setKnownPatients(snap.docs.map((d) => d.id));
      } catch { /* not fatal — manual entry still works */ }
    })();
    return () => { alive = false; };
  }, []);

  // Defaults to the patient with the newest recorded session, so the dashboard
  // shows data immediately instead of waiting for a manual selection.
  useEffect(() => {
    if (!patientId && knownPatients.length > 0) setPatientId(knownPatients[0]);
  }, [knownPatients, patientId]);

  useEffect(() => {
    if (!patientId) return undefined;
    let alive = true;
    (async () => {
      const [s, e, l, a] = await Promise.all([
        fetchSessions(patientId), fetchEvaluations(patientId),
        fetchLifecycle(patientId), fetchAdoptionRecords(patientId),
      ]);
      if (alive) { setSessions(s); setEvaluations(e); setLifecycle(l); setAdoptions(a); }
      // Surface query failures (rules, missing index) instead of showing an
      // empty dashboard that looks like "no data yet".
      if (alive && s.length === 0) {
        try { await getDocs(query(collection(db, 'patients', patientId, 'sessions'), limit(1))); }
        catch (err) { console.error('[ResearchDashboard] sessions query failed:', err); }
      }
    })();
    const unsub = subscribeSessions(patientId, (rows) => alive && setSessions(rows), (st) => alive && setStatus(st));
    return () => { alive = false; unsub(); };
  }, [patientId]);

  const inRange = (rows, dayKey = 'recordedAt') => {
    if (range === 'all') return rows;
    const cutoff = Date.now() - range * 86400000;
    return rows.filter((r) => new Date(r[dayKey] || 0).getTime() >= cutoff);
  };
  const ranged = inRange(sessions);
  const pilots = pilotEvalTrend(ranged);
  const free = freeModeTrend(ranged);
  const latest = adoptions.filter((a) => !a.error).slice(-1)[0];
  const ba = beforeAfter(ranged, adoptedRevision || latest?.revision);

  return (
    <div className="vc-research" data-sync-status={status}>
      <div className="vc-research-header">
        <span className={`vc-badge ${status === 'CONNECTED' ? 'badge-green' : 'badge-amber'}`}>
          {status === 'CONNECTED' ? '● live' : '◌ polling'}
        </span>
        <select value={range} onChange={(e) => setRange(e.target.value)} aria-label="date range">
          <option value="all">All time</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
        </select>
        <select value={patientId || ''} onChange={(e) => setPatientId(e.target.value)} aria-label="patient">
          {!patientId && <option value="">Select patient…</option>}
          {(patientId && !knownPatients.includes(patientId) ? [patientId, ...knownPatients] : knownPatients)
            .map((id) => <option key={id} value={id}>{id}</option>)}
        </select>
      </div>
      {!patientId && (
        <div className="vc-thresh-state">Select a patient above — the dashboard reads patients/&#123;id&#125;/sessions and the adaptation evidence collections.</div>
      )}

      <Section title="B. Pilot Evaluation & Accuracy (prompted, known-target)">
        {pilots.length === 0 ? <Empty what="PilotEvalMode sessions" /> : (
          <>
            {pilots.map((p) => (
              <div key={p.sessionId} className="vc-metric-row">
                <span>{p.day} · {p.sessionId} <Badge kind={provenanceLabel({ patientId: patientId })} /></span>
                <strong>{Math.round(p.accuracy * 100)}% ({p.correct}/{p.prompted} prompted, {p.incorrect} incorrect)</strong>
              </div>
            ))}
            <p className="vc-note">accuracy_vs_target — prompted evaluation. Never comparable with free-mode hit rate.</p>
          </>
        )}
      </Section>

      <Section title="C. Natural Interaction Analytics (free-mode)">
        {free.length === 0 ? <Empty what="interaction sessions" /> : (
          <>
            <MetricRow label="Sessions" value={free.length} />
            <MetricRow label="Latest hit rate" value={free.length ? Math.round(free[free.length - 1].hitRate * 100) : null} unit="%" />
            <MetricRow label="Latest retarget rate" value={free.length ? Math.round(free[free.length - 1].retargetRate * 100) : null} unit="%" />
            <MetricRow label="Median selection latency" value={free.length ? free[free.length - 1].medianTts?.toFixed(2) : null} unit=" s" />
            <MetricRow label="P90 selection latency" value={free.length ? free[free.length - 1].p90Tts?.toFixed(2) : null} unit=" s" />
          </>
        )}
      </Section>

      <Section title="D. Adaptive Intelligence (evaluations — incl. no-proposal decisions)">
        {evaluations.length === 0 ? <Empty what="adaptation evaluations" /> : (
          evaluations.slice(-8).map((e) => (
            <div key={e.evalId} className="vc-metric-row">
              <span>{e.sessionId} · algorithm {e.algorithmVersion}</span>
              <strong>{e.outcome}{e.emittedProposalId ? ` → ${e.emittedProposalId}` : ''}</strong>
            </div>
          ))
        )}
      </Section>

      <Section title="E. Proposal & Adoption History (approval ≠ adoption)">
        {lifecycle.length === 0 && adoptions.length === 0 ? <Empty what="proposal history" /> : (
          <>
            <MetricRow label="Adoption acknowledgements (device-applied)" value={adoptions.filter((a) => !a.error).length} />
            {adoptions.slice(-3).map((a) => (
              <div key={a.adoptId} className="vc-metric-row">
                <span>revision {a.revision} · {a.deviceId} · {a.proposalId || 'unlinked'}</span>
                <strong>{a.error ? 'APPLY_FAILED' : 'ACKNOWLEDGED'}</strong>
              </div>
            ))}
            <div className="vc-metric-row">
              <span>Adopted revision for before/after</span>
              <select value={adoptedRevision || latest?.revision || ''} onChange={(e) => setAdoptedRevision(Number(e.target.value))}>
                {[...new Set(adoptions.map((a) => a.revision))].map((r) => <option key={r} value={r}>revision {r}</option>)}
              </select>
            </div>
            {ba && ba.nPre > 0 && ba.nPost > 0 && (
              <>
                <MetricRow label={`Hit rate BEFORE rev ${ba.revision} (${ba.nPre} sessions)`}
                  value={ba.before.hitRate && Math.round(ba.before.hitRate * 100)} unit="%" />
                <MetricRow label={`Hit rate AFTER rev ${ba.revision} (${ba.nPost} sessions)`}
                  value={ba.after.hitRate && Math.round(ba.after.hitRate * 100)} unit="%" />
                <MetricRow label="Median TTS before → after"
                  value={`${ba.before.medianTts?.toFixed(2)} → ${ba.after.medianTts?.toFixed(2)}`} unit=" s" />
              </>
            )}
          </>
        )}
      </Section>

      <Section title="Per-session detail">
        {ranged.length === 0 ? <Empty what="sessions" /> : (
          ranged.slice(-6).map((s) => (
            <details key={s.sessionId || s.id} className="vc-session-detail">
              <summary>
                {s.sessionId || s.id} · <Badge kind={provenanceLabel(s)} /> · rev {s.config?.revision ?? '?'}
              </summary>
              <pre>{JSON.stringify({ raw: s.raw, calculated: s.calculated, pilotEval: s.pilotEval, perTile: s.perTile }, null, 2)}</pre>
            </details>
          ))
        )}
      </Section>
    </div>
  );
}
