// SessionHistory.js — dedicated Patient Session History section.
//
// Reads ONLY VaniCore-persisted evidence (researchData.js):
//   patients/{pid}/sessions               — per-session summaries (raw + calculated + pilotEval)
//   patients/{pid}/adaptationEvaluations  — per-session adaptation decision + streaks
//   patients/{pid}/adaptationAdoptions    — device-applied revisions
// NO mock data: an empty section says "no synced sessions".
//
// METRIC SEPARATION POLICY (mirrors the device contract, do not merge):
// - pilotEval.accuracyVsTarget = prompted known-target accuracy (PilotEvalMode)
// - calculated.hitRate         = free-mode selection success
// They are shown as separate columns and never averaged.
import React, { useEffect, useState } from 'react';
import {
  fetchSessions, fetchEvaluations, fetchAdoptionRecords,
  subscribeSessions, provenanceLabel,
} from './researchData';
import { LineChart } from './charts';

const Badge = ({ kind }) => {
  const map = {
    SYNTHETIC: ['badge-synthetic', 'SYNTHETIC DATA'],
    'DEV-TEST': ['badge-devtest', 'DEV-TEST DATA'],
    PARTICIPANT: ['badge-real', 'PARTICIPANT DATA'],
  };
  const [cls, label] = map[kind] || map['DEV-TEST'];
  return <span className={`vc-badge ${cls}`}>{label}</span>;
};

const pct = (v) => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`);
const secs = (v) => (v === null || v === undefined ? '—' : `${v.toFixed(3)} s`);
const fmtTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d) ? iso : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
};

/** Session type from the device's own record — never guessed from outcomes. */
const sessionType = (s) => {
  if (s.pilotEval && s.pilotEval.prompted > 0) return `PilotEvalMode (${s.pilotEval.prompted} prompted)`;
  if ((s.raw?.dwellAttempts ?? 0) === 0) return 'No-dwell (calibration/setup)';
  return 'FREE mode';
};

const OUTCOME_LABEL = {
  no_signal: 'no proposal — not enough dwell attempts',
  mid_band_or_healthy_below_stepup: 'no proposal — performance in healthy/mid band',
  recalibrate_gate: 'recalibration gate',
  declining: 'DECLINING — proposal emitted',
  improving: 'IMPROVING — proposal emitted',
  accelerate: 'EXCELLENT — accelerate proposal emitted',
};

const DecisionTimeline = ({ evals }) => {
  if (!evals.length) {
    return <p className="vc-note">No adaptation evaluations synced yet.</p>;
  }
  return (
    <div className="vc-sh-timeline">
      {evals.map((e) => {
        const dec = e.outcome === 'declining' || e.outcome === 'improving' || e.outcome === 'accelerate';
        return (
          <div key={e.evalId} className={`vc-sh-tl-item${dec ? ' vc-sh-tl-decision' : ''}`}>
            <div className="vc-sh-tl-head">
              <strong>{fmtTime(e.recordedAt)}</strong>
              <span className="vc-badge badge-blue">{e.outcome}</span>
            </div>
            <div className="vc-sh-tl-body">
              hit {pct(e.measured?.hitRate)} · retarget {pct(e.measured?.retargetRate)} ·{' '}
              {e.measured?.dwellAttempts ?? 0} attempts<br />
              streaks before → after: declining {e.streakBefore?.declining}→{e.streakAfter?.declining},{' '}
              healthy {e.streakBefore?.healthy}→{e.streakAfter?.healthy},{' '}
              excellent {e.streakBefore?.excellent}→{e.streakAfter?.excellent}<br />
              {OUTCOME_LABEL[e.outcome] || e.outcome}
              {e.emittedProposalId && <> · <code>{e.emittedProposalId}</code></>}
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default function SessionHistory({ patientId, patientName }) {
  const [sessions, setSessions] = useState(null);
  const [evaluations, setEvaluations] = useState(null);
  const [adoptions, setAdoptions] = useState(null);
  const [status, setStatus] = useState('CONNECTED');

  useEffect(() => {
    if (!patientId) return undefined;
    let alive = true;
    (async () => {
      const [s, e, a] = await Promise.all([
        fetchSessions(patientId), fetchEvaluations(patientId), fetchAdoptionRecords(patientId),
      ]);
      if (alive) { setSessions(s); setEvaluations(e); setAdoptions(a); }
    })();
    const unsub = subscribeSessions(patientId, (rows) => alive && setSessions(rows),
      (st) => alive && setStatus(st));
    return () => { alive = false; unsub(); };
  }, [patientId]);

  if (!patientId) return null;

  if (sessions === null) {
    return (
      <div className="vc-thresh-state">
        <div className="vc-thresh-spinner" />
        <span>Loading session history for <strong>{patientId}</strong>…</span>
      </div>
    );
  }

  const evalBySession = new Map((evaluations || []).map((e) => [e.sessionId, e]));
  const chartRows = sessions.map((s) => ({
    day: (s.sessionId || s.id || '').slice(-6),   // HHMMSS tag from the session id
    hitRate: s.calculated?.hitRate != null ? Math.round(s.calculated.hitRate * 100) : 0,
    accuracy: s.pilotEval?.accuracyVsTarget != null ? Math.round(s.pilotEval.accuracyVsTarget * 100) : 0,
    retarget: s.calculated?.retargetRate != null ? Math.round(s.calculated.retargetRate * 100) : 0,
  }));
  const withMetrics = sessions.filter((s) => s.calculated?.hitRate != null);
  const first = withMetrics[0];
  const last = withMetrics[withMetrics.length - 1];
  const latestEval = (evaluations || [])[evaluations.length - 1];
  const latestAdoption = (adoptions || []).filter((a) => !a.error).slice(-1)[0];
  const dwellNow = sessions.slice(-1)[0]?.config?.dwell_seconds;
  const proposalPending = latestEval?.outcome === 'declining' && latestEval?.emittedProposalId;

  return (
    <div className="vc-sh-wrap" data-sync-status={status}>
      <div className="vc-cg-thresh-heading">
        <span>🗂️</span> Patient Session History
        <span className={`vc-badge ${status === 'CONNECTED' ? 'badge-green' : 'badge-amber'}`}
          style={{ marginLeft: 12 }}>
          {status === 'CONNECTED' ? '● live' : '◌ polling'}
        </span>
      </div>

      {sessions.length === 0 ? (
        <div className="vc-empty">
          No synced sessions for <strong>{patientId}</strong> yet. Session summaries appear here
          automatically once VaniCore persists them to <code>patients/&#123;id&#125;/sessions</code>.
        </div>
      ) : (
        <>
          {/* ── chronological performance chart ── */}
          {chartRows.length >= 2 && (
            <div className="vc-chart-block">
              <div className="vc-chart-title">Performance across sessions (chronological)</div>
              <p className="vc-chart-sub">
                Blue: prompted PilotEval accuracy (known-target). Green: free-mode hit rate.
                Red: retarget rate. Falling green + rising red = selection becoming harder.
              </p>
              <LineChart data={chartRows} valueKey="accuracy" labelKey="day" colour="#1f5fa8" unit="%" />
              <LineChart data={chartRows} valueKey="hitRate" labelKey="day" colour="#2f7d5f" unit="%" />
              <LineChart data={chartRows} valueKey="retarget" labelKey="day" colour="#b04a3a" unit="%" />
            </div>
          )}

          {/* ── individual session records ── */}
          <div className="vc-sh-tablewrap">
            <table className="vc-sh-table">
              <thead>
                <tr>
                  <th>Session (UTC)</th>
                  <th>Type</th>
                  <th>Attempts</th>
                  <th>Correct / Incorrect</th>
                  <th>Hit rate</th>
                  <th>Pilot accuracy</th>
                  <th>Retarget</th>
                  <th>TTS median</th>
                  <th>TTS P90</th>
                  <th>Dwell</th>
                  <th>Decision</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => {
                  const ev = evalBySession.get(s.sessionId);
                  const pe = s.pilotEval;
                  return (
                    <tr key={s.sessionId || s.id}>
                      <td>
                        {fmtTime(s.startedAt || s.recordedAt)}<br />
                        <code className="vc-sh-sid">{s.sessionId || s.id}</code><br />
                        <Badge kind={provenanceLabel(s)} />
                      </td>
                      <td>{sessionType(s)}</td>
                      <td>{s.raw?.dwellAttempts ?? 0}</td>
                      <td>
                        {pe && pe.prompted > 0
                          ? `${pe.correct} / ${pe.incorrect}`
                          : `${s.raw?.confirmed ?? 0} confirmed / ${s.raw?.falseSelections ?? 0} false`}
                      </td>
                      <td>{pct(s.calculated?.hitRate)}</td>
                      <td>{pe && pe.prompted > 0 ? pct(pe.accuracyVsTarget) : 'n/a (free mode)'}</td>
                      <td>{pct(s.calculated?.retargetRate)}</td>
                      <td>{secs(s.calculated?.timeToSelectMedianSec)}</td>
                      <td>{secs(s.calculated?.timeToSelectP90Sec)}</td>
                      <td>{s.config?.dwell_seconds ?? '—'} s</td>
                      <td>
                        <span className="vc-badge badge-blue">{ev?.outcome || 'pending'}</span>
                        {ev?.emittedProposalId && <><br /><code>{ev.emittedProposalId}</code></>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* ── adaptation trend summary ── */}
          <div className="vc-chart-block">
            <div className="vc-chart-title">Adaptation trend</div>
            {first && last && withMetrics.length >= 2 ? (
              <p>
                Free-mode hit rate went <strong>{pct(first.calculated.hitRate)}</strong> →{' '}
                <strong>{pct(last.calculated.hitRate)}</strong>; retarget rate{' '}
                <strong>{pct(first.calculated.retargetRate)}</strong> →{' '}
                <strong>{pct(last.calculated.retargetRate)}</strong>; prompted accuracy{' '}
                <strong>{pct(first.pilotEval?.accuracyVsTarget)}</strong> →{' '}
                <strong>{pct(last.pilotEval?.accuracyVsTarget)}</strong>.
                Current streaks: declining <strong>{latestEval?.streakAfter?.declining ?? 0}</strong>,
                healthy <strong>{latestEval?.streakAfter?.healthy ?? 0}</strong>,
                excellent <strong>{latestEval?.streakAfter?.excellent ?? 0}</strong>.
                Current dwell: <strong>{dwellNow ?? '—'} s</strong>
                {latestAdoption ? <> (board revision {latestAdoption.revision} applied on {latestAdoption.deviceId})</> : null}.
              </p>
            ) : (
              <p className="vc-note">Fewer than two measured sessions — no trend yet.</p>
            )}
            {proposalPending ? (
              <p>
                ⏳ <strong>Open proposal:</strong> <code>{latestEval.emittedProposalId}</code> —
                waiting for caregiver approval in VaniCare. (Approval ≠ adoption: the change takes
                effect only after the device acknowledges the applied revision.)
              </p>
            ) : (
              latestEval && <p className="vc-note">No open proposal — latest decision: {OUTCOME_LABEL[latestEval.outcome] || latestEval.outcome}.</p>
            )}
          </div>

          {/* ── adaptation decision timeline ── */}
          <div className="vc-chart-block">
            <div className="vc-chart-title">Adaptation decision timeline</div>
            <DecisionTimeline evals={evaluations || []} />
          </div>

          {/* ── before / after configuration comparison ── */}
          <div className="vc-chart-block">
            <div className="vc-chart-title">Configuration — first vs latest measured session</div>
            {first && last ? (
              <table className="vc-sh-table vc-sh-cfg">
                <thead>
                  <tr><th></th><th>First measured</th><th>Latest</th></tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Dwell (s per tile)</td>
                    <td>{first.config?.dwell_seconds ?? '—'} s</td>
                    <td>{last.config?.dwell_seconds ?? '—'} s</td>
                  </tr>
                  <tr>
                    <td>Board revision</td>
                    <td>{first.config?.revision ?? '—'}</td>
                    <td>{last.config?.revision ?? '—'}</td>
                  </tr>
                  <tr>
                    <td>Free-mode hit rate</td>
                    <td>{pct(first.calculated.hitRate)}</td>
                    <td>{pct(last.calculated.hitRate)}</td>
                  </tr>
                  <tr>
                    <td>Prompted accuracy</td>
                    <td>{pct(first.pilotEval?.accuracyVsTarget)}</td>
                    <td>{pct(last.pilotEval?.accuracyVsTarget)}</td>
                  </tr>
                </tbody>
              </table>
            ) : <p className="vc-note">Not enough measured sessions for a comparison.</p>}
          </div>

          <p className="vc-firebase-note">
            📡 Source: <code>patients/&#123;id&#125;/sessions</code>,{' '}
            <code>adaptationEvaluations</code>, <code>adaptationAdoptions</code> — written by
            VaniCore at session end, read-only here. Hit rate and prompted accuracy are separate
            metrics and are never merged.
          </p>
        </>
      )}
    </div>
  );
}
