// ResearchDashboard.js — Patient Interaction & Adaptive Intelligence Dashboard.
//
// Sections (spec 2026-12-17):
//   §1 global filters (date range incl. custom, participant, session, mode)
//   §2 executive patient interaction summary
//   §3 Patient Interaction Performance (latency P50/P90/P95, hit rate,
//      prompted accuracy, retargeting, accuracy-vs-latency)
//   §4 Patient Communication Patterns (top tiles, category donut, daily
//      stacked activity, time-of-day, per-tile difficulty)
//   §5 Adaptive Intelligence & Configuration Journey (event timeline, funnel,
//      stage journey)
//   §6 Did the Adaptation Actually Help? (before/after)
//   §7 Patient Experience & Usability Evidence (KNOWN_GAPS shown honestly)
//
// Data: ONLY VaniCore-persisted evidence (researchData.js). NO mock data; an
// empty section states "no synced data" and gaps are documented, not filled.
// Prompted accuracy (PilotEvalMode) and free-mode hit rate are NEVER merged.
import React, { useEffect, useMemo, useState } from 'react';
import { db } from '../../../firebase';
import { collection, getDocs, query, limit } from 'firebase/firestore';
import {
  fetchSessions, fetchEvaluations, fetchLifecycle, fetchAdoptionRecords,
  fetchProposals, fetchInteractionEvents, subscribeSessions, inDateRange,
  pilotEvalTrend, freeModeTrend, sessionPace, executiveSummary,
  selectionUsage, categoryDistribution,
  timeOfDayUsage, perTileAccuracy, proposalLifecycleView, adaptationFunnel,
  stageJourney, beforeAfter, provenanceLabel, KNOWN_GAPS, sessionVerdicts,
  sessionCaveat,
  daySessionRows,
} from './researchData';
import {
  MultiLineChart, UsageBars, DonutChart, TimeOfDayChart,
  ScatterChart, FunnelChart, AdaptationTimeline, VerdictChart, DaySessionChart,
} from './charts';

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

/**
 * Per-chart interpretation guide (the "more is good/bad" statement):
 * direction — UP is good or BAD; ideal — the target band; read — what the
 * judge should look at first. Rendered as a consistent annotation strip.
 */
const Guide = ({ direction, ideal, read }) => (
  <div className="vc-guide">
    <span className="vc-guide-tag" data-dir={direction}>
      {direction === 'up' ? '↑ higher = better'
        : direction === 'down' ? '↓ lower = better'
        : direction === 'band' ? '◆ watch the band'
        : 'ℹ context, not good/bad'}
    </span>
    {ideal && <span className="vc-guide-ideal"><strong>Ideal:</strong> {ideal}</span>}
    {read && <span className="vc-guide-read"><strong>Read it:</strong> {read}</span>}
  </div>
);

const pct = (v) => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`);
const secs = (v) => (v === null || v === undefined ? '—' : `${Number(v).toFixed(2)} s`);
// Session x-axis label: 'YYYYMMDD_HHMMSS' suffix -> 'MM-DD HH:MM'. The dashboard
// plots one point per SESSION, not per day — several sessions share a date
// (17 prompted sessions over 2 days), so a date-only label collapsed them onto
// the same x tick and made the latest (100%) point indistinguishable.
const shortSession = (sid) => {
  const m = String(sid || '').match(/(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})/);
  return m ? `${m[2]}-${m[3]} ${m[4]}:${m[5]}` : String(sid || '').slice(-13);
};
const fmtTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d) ? iso : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
};

const MetricRow = ({ label, value, unit, hint }) => (
  <div className="vc-metric-row" title={hint || undefined}>
    <span>{label}</span>
    <strong>{value === null || value === undefined ? '—' : `${value}${unit || ''}`}</strong>
  </div>
);

const GapNote = () => (
  <details className="vc-gap-note">
    <summary>⚠ Known data gaps & instrumentation needed (§9)</summary>
    <ul>
      {KNOWN_GAPS.map((g) => <li key={g}>{g}</li>)}
    </ul>
  </details>
);

const Section = ({ title, sub, children, collapsible, defaultOpen = true }) => {
  const [open, setOpen] = useState(defaultOpen);
  if (!collapsible) {
    return (
      <div className="vc-section">
        <h3>{title}</h3>
        {sub && <p className="vc-note">{sub}</p>}
        {children}
      </div>
    );
  }
  return (
    <div className="vc-section vc-section-collapsible">
      <button type="button" className="vc-section-toggle" onClick={() => setOpen(!open)}
        aria-expanded={open}>
        <span className="vc-section-caret" style={{ transform: open ? 'rotate(90deg)' : 'none' }}>▸</span>
        <h3 style={{ margin: 0 }}>{title}</h3>
        {!open && sub && <span className="vc-note" style={{ marginLeft: 10 }}>{sub}</span>}
      </button>
      {open && (
        <>
          {sub && <p className="vc-note">{sub}</p>}
          {children}
        </>
      )}
    </div>
  );
};

const RANGES = [
  { id: '7', label: 'Last 7 days' },
  { id: '30', label: 'Last 30 days' },
  { id: '90', label: 'Last 90 days' },
  { id: 'all', label: 'All time' },
  { id: 'custom', label: 'Custom range' },
];

export default function ResearchDashboard({ patientId: initialPatientId }) {
  const [patientId, setPatientId] = useState(initialPatientId);
  const [knownPatients, setKnownPatients] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [evaluations, setEvaluations] = useState([]);
  const [proposals, setProposals] = useState([]);
  const [lifecycle, setLifecycle] = useState([]);
  const [adoptions, setAdoptions] = useState([]);
  const [events, setEvents] = useState(null);   // null = not fetched / unsupported
  const [status, setStatus] = useState('CONNECTED');
  const [range, setRange] = useState({ mode: 'all' });
  const [modeFilter, setModeFilter] = useState('all');       // all | pilot | free
  const [sessionFilter, setSessionFilter] = useState('all');  // 'all' | sessionId
  const [adoptedRevision, setAdoptedRevision] = useState(null);
  const [tab, setTab] = useState('trends');   // §3: trends | accuracy | scatter

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const snap = await getDocs(collection(db, 'patients'));
        if (alive) {
          // Newest first: PAT ids embed their creation timestamp, so a
          // descending id sort puts the latest patient at the top of the
          // dropdown (no scrolling to the bottom). Ids without the PAT-
          // prefix keep their document order at the end.
          const ids = snap.docs.map((d) => d.id);
          const pat = ids.filter((id) => id.startsWith('PAT-'))
            .sort((a, b) => b.localeCompare(a));
          const rest = ids.filter((id) => !id.startsWith('PAT-'));
          setKnownPatients([...pat, ...rest]);
        }
      } catch { /* not fatal — manual entry still works */ }
    })();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!patientId && knownPatients.length > 0) setPatientId(knownPatients[0]);
  }, [knownPatients, patientId]);

  useEffect(() => {
    if (!patientId) return undefined;
    let alive = true;
    setEvents(null);
    (async () => {
      const [s, e, p, l, a, ev] = await Promise.all([
        fetchSessions(patientId), fetchEvaluations(patientId),
        fetchProposals(patientId), fetchLifecycle(patientId),
        fetchAdoptionRecords(patientId), fetchInteractionEvents(patientId),
      ]);
      if (alive) {
        setSessions(s); setEvaluations(e); setProposals(p);
        setLifecycle(l); setAdoptions(a); setEvents(ev);
      }
      if (alive && s.length === 0) {
        try { await getDocs(query(collection(db, 'patients', patientId, 'sessions'), limit(1))); }
        catch (err) { console.error('[ResearchDashboard] sessions query failed:', err); }
      }
    })();
    const unsub = subscribeSessions(patientId, (rows) => alive && setSessions(rows), (st) => alive && setStatus(st));
    return () => { alive = false; unsub(); };
  }, [patientId]);

  // ── §1 filtering ─────────────────────────────────────────────────────────
  const ranged = useMemo(() => inDateRange(sessions, range), [sessions, range]);
  const filtered = useMemo(() => ranged.filter((s) => {
    if (sessionFilter !== 'all' && (s.sessionId || s.id) !== sessionFilter) return false;
    if (modeFilter === 'pilot' && !(s.pilotEval?.prompted > 0)) return false;
    if (modeFilter === 'free' && s.calculated?.hitRate == null) return false;
    return true;
  }), [ranged, sessionFilter, modeFilter]);

  const filteredEvents = useMemo(
    () => inDateRange(events || [], range, 'timestamp'),
    [events, range]);
  const filteredEvals = useMemo(
    () => inDateRange(evaluations, range), [evaluations, range]);
  const filteredProposals = useMemo(() => {
    const rows = proposals.map((p) => ({
      ...p, recordedAt: p.recordedAt || (p.created_at ? new Date(p.created_at * 1000).toISOString() : null),
    }));
    return inDateRange(rows, range);
  }, [proposals, range]);
  const filteredAdoptions = useMemo(
    () => inDateRange(adoptions, range, 'appliedAt'), [adoptions, range]);
  const filteredLifecycle = useMemo(() => {
    const rows = lifecycle.map((t) => ({ ...t, recordedAt: t.at }));
    return inDateRange(rows, range);
  }, [lifecycle, range]);

  // ── derived views ────────────────────────────────────────────────────────
  const pilots = pilotEvalTrend(filtered);
  const free = freeModeTrend(filtered);
  const pace = sessionPace(filtered);
  const summary = executiveSummary({
    sessions: filtered, evaluations: filteredEvals, adoptions: filteredAdoptions,
    proposals: filteredProposals, lifecycle: filteredLifecycle,
  });
  const usage = selectionUsage(filteredEvents);
  const categories = categoryDistribution(filteredEvents);
  const tod = timeOfDayUsage(filteredEvents);
  const tileAcc = perTileAccuracy(filtered);
  const scatterRows = filtered.filter((s) =>
    s.calculated?.timeToSelectMedianSec != null && s.calculated?.hitRate != null)
    .map((s) => ({
      sessionId: s.sessionId || s.id,
      latency: s.calculated.timeToSelectMedianSec,
      hit: s.calculated.hitRate,
      label: `${(s.sessionId || s.id).slice(-15)} · dwell ${s.config?.dwell_seconds ?? '?'} s`,
    }));
  const lastAdoption = filteredAdoptions.filter((a) => !a.error).slice(-1)[0];
  const revisionForBA = adoptedRevision || lastAdoption?.revision;
  const ba = beforeAfter(filtered, revisionForBA, lastAdoption?.appliedAt);
  const fun = adaptationFunnel({
    evaluations: filteredEvals, proposals: filteredProposals,
    lifecycle: filteredLifecycle, adoptions: filteredAdoptions,
  });
  const dayRows = daySessionRows(filtered, filteredAdoptions, filteredProposals);
  const tlRows = proposalLifecycleView(filteredProposals, filteredLifecycle)
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
    .map((v) => {
      const evals = filteredEvals.filter((e) =>
        v.evidence?.evaluationIds?.includes?.(e.evaluationId) || e.proposalId === v.proposalId);
      const evalAt = evals.map((e) => e.recordedAt).filter(Boolean).sort()[0] || null;
      const rawEvents = [
        ...(evals.length || v.evidence?.evaluations?.length
          ? [{ state: 'EVALUATED', label: 'evaluated', at: evalAt }] : []),
        { state: 'PROPOSED', label: 'proposed', at: v.createdAt },
        ...(v.approvedAt ? [{ state: 'APPROVED', label: 'approved', at: v.approvedAt }] : []),
        ...v.transitions
          .filter((t) => t.to !== 'APPROVED' && t.to !== 'REJECTED')
          .map((t) => ({ state: t.to, label: t.to.toLowerCase().replace(/_/g, ' '), at: t.at })),
      ]
        .filter((e, i, arr) => e.state && arr.findIndex((x) => x.state === e.state) === i)
        // chronological: earliest mark on the left, latest on the right.
        // Marks without a time (rare) keep their logical position at the start.
        .map((e, i) => ({ ...e, _i: i }))
        .sort((a, b) => {
          const ta = a.at ? new Date(a.at).getTime() : -Infinity;
          const tb = b.at ? new Date(b.at).getTime() : -Infinity;
          if (ta === tb) return a._i - b._i;
          return ta - tb;
        });
      return {
        ...v,
        events: rawEvents,
        terminalState: v.status === 'rejected' && v.terminalState !== 'REJECTED' ? 'REJECTED' : v.terminalState,
      };
    });
  // unlinked adoptions still deserve a row (approval ≠ adoption visibility)
  const linkedIds = new Set(filteredProposals.map((p) => p.proposalId));
  const unlinked = filteredAdoptions.filter((a) => !a.proposalId || !linkedIds.has(a.proposalId));
  const journey = stageJourney(filtered, filteredAdoptions);
  const verdicts = sessionVerdicts(filtered);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'local';
  const sessionId = (s) => s.sessionId || s.id;

  return (
    <div className="vc-research" data-sync-status={status}>
      <div className="vc-research-header">
        <span className={`vc-badge ${status === 'CONNECTED' ? 'badge-green' : 'badge-amber'}`}>
          {status === 'CONNECTED' ? '● live' : '◌ polling'}
        </span>
        <span className="vc-note" title={`Reporting timezone: ${tz}`}>TZ: {tz} (UTC timestamps)</span>
        <select value={range.mode === 'custom' ? 'custom' : range.mode === 'days' ? String(range.days) : 'all'}
          onChange={(e) => {
            const v = e.target.value;
            setRange(v === 'custom' ? { mode: 'custom', from: '', to: '' }
              : v === 'all' ? { mode: 'all' } : { mode: 'days', days: Number(v) });
          }} aria-label="date range">
          {RANGES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
        {range.mode === 'custom' && (
          <span className="vc-custom-range">
            <input type="date" aria-label="from" value={range.from || ''}
              onChange={(e) => setRange({ ...range, from: e.target.value })} />
            <input type="date" aria-label="to" value={range.to || ''}
              onChange={(e) => setRange({ ...range, to: e.target.value })} />
          </span>
        )}
        <select value={modeFilter} onChange={(e) => setModeFilter(e.target.value)} aria-label="interaction mode">
          <option value="all">All modes</option>
          <option value="free">Free mode</option>
          <option value="pilot">PilotEvalMode</option>
        </select>
        <select value={sessionFilter} onChange={(e) => setSessionFilter(e.target.value)} aria-label="session">
          <option value="all">All sessions</option>
          {ranged.map((s) => <option key={sessionId(s)} value={sessionId(s)}>{sessionId(s)?.slice(-13)}</option>)}
        </select>
        <select value={patientId || ''} onChange={(e) => setPatientId(e.target.value)} aria-label="participant">
          {!patientId && <option value="">Select participant…</option>}
          {(patientId && !knownPatients.includes(patientId) ? [patientId, ...knownPatients] : knownPatients)
            .map((id) => <option key={id} value={id}>{id}</option>)}
        </select>
      </div>
      <p className="vc-note" style={{ textAlign: 'right', marginTop: -6 }}>
        {filtered.length} session(s), {filtered.reduce((a, s) => a + (s.raw?.dwellAttempts || 0), 0)} recorded interactions
        {events !== null && `, ${filteredEvents.length} dwell events`} in view
        <Badge kind={provenanceLabel({ patientId })} />
      </p>
      {!patientId && (
        <div className="vc-thresh-state">Select a participant above — the dashboard reads patients/&#123;id&#125;/sessions and the adaptation evidence collections.</div>
      )}

      {/* ── §2 Executive summary: ACCURACY PROGRESSION + THREE CARDS + expandable detail ── */}
      <div className="vc-acc-hero">
        <div className="vc-acc-hero-head">
          <span className="vc-acc-hero-title">Prompted accuracy — {summary.pilotRows.length} prompted session(s) in view</span>
          <span className="vc-note">known-target (PilotEvalMode) · never merged with free-mode hit rate</span>
        </div>
        {summary.pilotRows.length === 0 ? (
          <div className="vc-thresh-state">No prompted sessions in the selected range.</div>
        ) : (
          <div className="vc-acc-strip">
            {summary.pilotRows.map((r, i) => {
              const show = r.accuracy == null ? '—' : `${Math.round(r.accuracy * 100)}%`;
              return (
                <React.Fragment key={r.sessionId || i}>
                  {i > 0 && <span className="vc-acc-arrow" aria-hidden="true">→</span>}
                  <div className={`vc-acc-chip${r.comparable ? '' : ' vc-acc-chip-warn'}`}
                    title={r.comparable ? `${r.sessionId} · rev ${r.revision ?? '—'} · ${r.correct}/${r.prompted}`
                      : `${r.sessionId} · rev ${r.revision ?? '—'} · PAGED BOARD — not comparable`}>
                    <span className="vc-acc-chip-val" data-tone={r.accuracy >= 0.9 ? 'good' : r.accuracy < 0.55 ? 'bad' : 'mid'}>{show}</span>
                    <span className="vc-acc-chip-meta">{r.correct}/{r.prompted} · rev {r.revision ?? '—'}{r.hitZone && r.hitZone > 1 ? ` · ×${r.hitZone}` : ''}</span>
                    <span className="vc-acc-chip-time">{r.at ? fmtTime(r.at).split(', ')[0] : '—'}</span>
                    {!r.comparable && <span className="vc-acc-chip-flag">PAGED · n/c</span>}
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        )}
        {summary.firstComparablePilot && summary.bestComparablePilot && (
          <div className="vc-acc-hero-foot">
            <span>
              <strong>Baseline</strong> {Math.round(summary.firstComparablePilot.accuracy * 100)}%
              {summary.bestComparablePilot !== summary.firstComparablePilot && (
                <> → best comparable <strong>{Math.round(summary.bestComparablePilot.accuracy * 100)}%</strong>
                  {' '}(rev {summary.bestComparablePilot.revision ?? '—'}{summary.bestComparablePilot.hitZone > 1 ? `, ×${summary.bestComparablePilot.hitZone}` : ''})</>
              )}
              {summary.latestComparablePilot && summary.latestComparablePilot !== summary.bestComparablePilot && (
                <> → latest comparable <strong>{Math.round(summary.latestComparablePilot.accuracy * 100)}%</strong></>
              )}
            </span>
            <span className="vc-note">PAGED · n/c = paged-board session, excluded from comparison</span>
          </div>
        )}
      </div>
      <div className="vc-sum-cards">
        <div className="vc-sum-card">
          <div className="vc-sum-card-title">Communication</div>
          <div className="vc-sum-big" data-tone={summary.latestHitRate >= 0.7 ? 'good' : summary.latestHitRate < 0.55 ? 'bad' : 'mid'}>
            {summary.latestHitRate != null ? `${Math.round(summary.latestHitRate * 100)}%` : '—'}
          </div>
          <div className="vc-sum-label">hit rate (free mode)</div>
          <div className="vc-sum-sub">
            prompted accuracy {summary.latestPilotAccuracy != null ? `${Math.round(summary.latestPilotAccuracy * 100)}%` : '—'} (separate metric)
          </div>
        </div>
        <div className="vc-sum-card">
          <div className="vc-sum-card-title">Speed</div>
          <div className="vc-sum-big">{summary.p50 != null ? `${summary.p50.toFixed(1)}s` : '—'}</div>
          <div className="vc-sum-label">median selection (P50)</div>
          <div className="vc-sum-sub">
            P90 {summary.p90 != null ? `${summary.p90.toFixed(1)}s` : '—'} · retarget {summary.latestRetargetRate != null ? `${Math.round(summary.latestRetargetRate * 100)}%` : '—'}
          </div>
        </div>
        <div className="vc-sum-card">
          <div className="vc-sum-card-title">Adaptation</div>
          <div className="vc-sum-stage">{summary.stage?.label ?? '—'}</div>
          <div className="vc-sum-label">current verified stage</div>
          <div className="vc-sum-sub">
            {summary.currentConfig.dwell != null ? `${summary.currentConfig.dwell}s dwell` : '—'}
            {summary.currentConfig.tiles != null ? ` · ${summary.currentConfig.tiles} tiles` : ''}
            {summary.currentConfig.hitZone != null ? ` · ×${summary.currentConfig.hitZone} zones` : ''}
          </div>
        </div>
      </div>
      <Section title="A. Executive Patient Interaction Summary"
        sub="Full metric detail — grouped: volumes, accuracy (prompted and free-mode kept separate), speed, safety, configuration."
        collapsible defaultOpen={false}>
        <div className="vc-metric-group">
          <div className="vc-metric-group-title">Volumes (all sessions in view)</div>
          <div className="vc-metric-grid">
            <MetricRow label="Sessions" value={summary.totalSessions} />
            <MetricRow label="Successful selections (free mode)" value={summary.totalSelections} hint="confirmed dwell selections" />
            <MetricRow label="Recorded interactions" value={summary.totalInteractions} hint="dwell attempts" />
          </div>
        </div>
        <div className="vc-metric-group">
          <div className="vc-metric-group-title">Accuracy — two separate metrics, never merged</div>
          <div className="vc-metric-grid">
            <MetricRow label="Latest hit rate (free mode)" value={summary.latestHitRate != null ? Math.round(summary.latestHitRate * 100) : null} unit="%" />
            <MetricRow label="Latest prompted accuracy (PilotEvalMode)" value={summary.latestPilotAccuracy != null ? Math.round(summary.latestPilotAccuracy * 100) : null} unit="%" hint="known-target" />
          </div>
        </div>
        <div className="vc-metric-group">
          <div className="vc-metric-group-title">Speed</div>
          <div className="vc-metric-grid">
            <MetricRow label="Median latency (P50)" value={secs(summary.p50)} />
            <MetricRow label="P90 latency" value={secs(summary.p90)} />
            <MetricRow label="P95 latency" value={summary.p95 == null ? 'not captured' : secs(summary.p95)} hint="device records P50/P90 only" />
            <MetricRow label="Retarget rate (latest)" value={summary.latestRetargetRate != null ? Math.round(summary.latestRetargetRate * 100) : null} unit="%" />
          </div>
        </div>
        <div className="vc-metric-group">
          <div className="vc-metric-group-title">Safety</div>
          <div className="vc-metric-grid">
            <MetricRow label="False activation rate"
              value={summary.falseActivationsMeasured ? `${Math.round(summary.falseActivationRate * 100)}%` : 'not measured'}
              hint="false selections / dwell attempts" />
          </div>
        </div>
        <div className="vc-metric-group">
          <div className="vc-metric-group-title">Configuration (latest verified applied)</div>
          <div className="vc-metric-grid">
            <MetricRow label="Applied dwell" value={summary.currentConfig.dwell != null ? `${summary.currentConfig.dwell} s` : null} />
            <MetricRow label="Tiles / hit-zone" value={summary.currentConfig.tiles != null
              ? `${summary.currentConfig.tiles} tiles${summary.currentConfig.hitZone ? `, ×${summary.currentConfig.hitZone}` : ''}` : null} />
            <MetricRow label="Last device acknowledgement"
              value={summary.lastAcknowledgement ? `rev ${summary.lastAcknowledgement.revision} · ${fmtTime(summary.lastAcknowledgement.at)}` : null} />
            <MetricRow label="Open proposals" value={summary.openDifficulties} />
          </div>
        </div>
      </Section>

      {/* ── §3 Patient Interaction Performance — TABS: one chart on screen at a time ── */}
      <Section title="B. Patient Interaction Performance" sub="Chronological, per session. Hover any chart for the per-session detail (id, revision, dwell, attempts).">
        {free.length < 1 ? <Empty what="measured sessions (no sessions in the selected range)" /> : (
          <>
            {/* Always-visible: the at-a-glance verdict */}
            <div className="vc-chart-block">
              <div className="vc-chart-title">Session verdict — is the patient doing well or struggling?</div>
              <Guide direction="band" ideal="green strips with a shrinking amber band across sessions"
                read="a session is judged only from ≥ 8 attempts — grey strips are inconclusive, not good" />
              <VerdictChart rows={verdicts} />
            </div>
            <div className="vc-tabs">
              {[['trends', 'Trends'], ['accuracy', 'Accuracy'], ['scatter', 'Speed vs accuracy']].map(([id, label]) => (
                <button key={id} type="button"
                  className={`vc-tab${tab === id ? ' vc-tab-active' : ''}`}
                  onClick={() => setTab(id)}>{label}</button>
              ))}
            </div>
            {tab === 'trends' && (
              <>
                <div className="vc-chart-block">
                  <div className="vc-chart-title">Hit rate trend (free mode)</div>
                  <Guide direction="up" ideal="≥ 70% sustained; below 55% for 2 sessions triggers an adaptation proposal"
                    read="falling line = selection getting harder — check §D for the system's response" />
                  <MultiLineChart
                    data={free.map((f) => ({
                      day: shortSession(f.sessionId), hit: f.hitRate != null ? Math.round(f.hitRate * 100) : null,
                      tooltip: `${f.attempts ?? '?'} attempts · ${f.day}`,
                    }))}
                    labelKey="day" tip="tooltip" xLabel="session (time)"
                    series={[{ key: 'hit', colour: '#2f7d5f', label: 'Hit rate', unit: '%' }]} />
                </div>
                <div className="vc-chart-block">
                  <div className="vc-chart-title">Session volume & pace</div>
                  <Guide direction="up" ideal="selections rising together with attempts — productivity stays near the top of its band; volume alone means nothing"
                    read="bars = attempts behind each session; line = share of attempts that became a real selection" />
                  {pace.every((p) => !p.attempts) ? <Empty what="sessions with recorded dwell attempts" /> : (
                    <MultiLineChart
                      data={pace.map((p) => ({
                        day: shortSession(p.sessionId),
                        attempts: p.attempts,
                        sel: p.selections,
                        prod: p.productivity != null ? Math.round(p.productivity * 100) : null,
                        tooltip: `${p.selections} selections / ${p.attempts} attempts · dwell ${p.dwell ?? '—'} s · rev ${p.revision ?? '—'} · ${p.day}`,
                      }))}
                      labelKey="day" tip="tooltip" xLabel="session (time)"
                      series={[
                        { key: 'attempts', colour: '#8a93b5', label: 'Dwell attempts', unit: '' },
                        { key: 'sel', colour: '#2f7d5f', label: 'Selections', unit: '' },
                        { key: 'prod', colour: '#b07d2a', label: 'Productivity', unit: '%' },
                      ]} />
                  )}
                </div>
                <div className="vc-chart-block">
                  <div className="vc-chart-title">Retargeting trend</div>
                  <Guide direction="down" ideal="low and flat; sustained > 50% means tiles or zones don't fit the gaze"
                    read="amber bars in the verdict chart are this metric's effort behind each landing" />
                  <MultiLineChart
                    data={free.map((f) => ({
                      day: shortSession(f.sessionId), rt: f.retargetRate != null ? Math.round(f.retargetRate * 100) : null,
                      tooltip: `${f.attempts ?? '?'} attempts · ${f.day}`,
                    }))}
                    labelKey="day" tip="tooltip" xLabel="session (time)"
                    series={[{ key: 'rt', colour: '#b04a3a', label: 'Retarget rate', unit: '%' }]} />
                </div>
              </>
            )}
            {tab === 'accuracy' && (
              <>
                <div className="vc-chart-block">
                  <div className="vc-chart-title">Prompted accuracy (PilotEvalMode)</div>
                  {pilots.length > 0 && (() => {
                    const last = pilots[pilots.length - 1];
                    const caveat = sessionCaveat(last.sessionId);
                    return (
                      <div className="vc-metric-row" style={{ marginBottom: 6 }}>
                        <span>Latest prompted accuracy · {last.sessionId.slice(-13)}</span>
                        <strong style={{ fontSize: 18 }}>
                          {last.accuracy != null ? `${Math.round(last.accuracy * 100)}%` : '—'}
                          {' '}({last.correct}/{last.prompted})
                          {caveat ? <span style={{ color: '#b07d2a' }}> — {caveat.label}</span> : null}
                        </strong>
                      </div>
                    );
                  })()}
                  {pilots.length < 1 ? <Empty what="prompted sessions in the selected range" /> : (
                    <>
                      <Guide direction="up" ideal="as close to 100% as trials allow — the calibration-health signal"
                        read="falling prompted accuracy with stable free-mode = calibration drift, not decline" />
                      <MultiLineChart
                        data={pilots.map((p) => ({
                          day: shortSession(p.sessionId), acc: p.accuracy != null ? Math.round(p.accuracy * 100) : null,
                          tooltip: `${p.correct} correct / ${p.incorrect} incorrect of ${p.prompted} prompted · ${p.day}` +
                            (sessionCaveat(p.sessionId) ? ` · ${sessionCaveat(p.sessionId).label}` : ''),
                        }))}
                        labelKey="day" tip="tooltip" xLabel="session (time)"
                        series={[{ key: 'acc', colour: '#1f5fa8', label: 'Accuracy vs target', unit: '%' }]} />
                      {pilots.some((p) => sessionCaveat(p.sessionId)) && (
                        <p className="vc-note" style={{ borderLeft: '3px solid #b07d2a', paddingLeft: 8 }}>
                          <strong>⚠ Non-comparable session in view:</strong>{' '}
                          {pilots.filter((p) => sessionCaveat(p.sessionId)).map((p) => (
                            <span key={p.sessionId}>
                              {p.sessionId} — {sessionCaveat(p.sessionId).label}. {sessionCaveat(p.sessionId).text}
                            </span>
                          ))}
                        </p>
                      )}
                    </>
                  )}
                  <p className="vc-note">Separate metric class from free-mode hit rate — never merged.</p>
                </div>
              </>
            )}
            {tab === 'scatter' && (
              <div className="vc-chart-block">
                <div className="vc-chart-title">Speed vs accuracy</div>
                <Guide direction="band" ideal="top-left cluster: fast AND accurate. Bottom-right = slow and missing — adapt"
                  read="drift right over time = selections getting slower. Correlation ≠ causation" />
                {scatterRows.length === 0 ? <Empty what="sessions with both latency and hit rate" /> : (
                  <ScatterChart points={scatterRows.map((p) => ({ ...p, latency: p.latency, acc: p.hit * 100 }))}
                    xKey="latency" yKey="acc" xLabel="median latency (s)" yLabel="hit rate (%)" />
                )}
              </div>
            )}
          </>
        )}
      </Section>

      {/* ── §4 Communication patterns ────────────────────────────────────── */}
      <Section title="C. Patient Communication Patterns" sub="Actual recorded selections only (outcome = selected). Cancelled / previewed / unconfirmed dwells are excluded.">
        {events === null ? <Empty what="interaction telemetry" /> : filteredEvents.filter((e) => e.outcome === 'selected').length === 0 ? (
          <Empty what="recorded selections" />
        ) : (
          <>
            <div className="vc-chart-block">
              <div className="vc-chart-title">Graph A — Most selected options</div>
              <Guide direction="context" ideal="no ideal — a healthy vocabulary shows the patient's real priorities, however distributed"
                read="a sudden spike in Pain/Help may flag discomfort or a usability problem — cross-check §F when it syncs" />
              <UsageBars rows={usage} onSelect={(r) => {
                const rows = filteredEvents.filter((e) => e.tileId === r.tile && e.outcome === 'selected');
                // eslint-disable-next-line no-alert
                alert(`${r.tile} — ${r.count} selection(s)\nLast: ${fmtTime(r.lastAt)}\n\n` +
                  rows.slice(-10).map((e) => `${fmtTime(e.timestamp)} · rev ${e.configRevision} · latency ${e.selectionLatencySec ?? '—'} s`).join('\n'));
              }} />
              <p className="vc-note">Click an option for its interaction history.</p>
            </div>
            <div className="vc-chart-block">
              <div className="vc-chart-title">Graph B — Selection distribution (configured tile categories)</div>
              <Guide direction="context" ideal="no ideal — diversity is informative, not good or bad"
                read="one category crowding out everything else suggests either strong need or a board that's hard to aim elsewhere" />
              <DonutChart rows={categories} />
            </div>
            <div className="vc-chart-block">
              <div className="vc-chart-title">Graph C — Time-of-day usage</div>
              <Guide direction="context" ideal="no ideal — sessions cluster around care routines; empty hours are expected"
                read="compare peaks against the care schedule before reading anything into quiet hours (times are UTC)" />
              <TimeOfDayChart buckets={tod} />
            </div>
            <div className="vc-chart-block">
              <div className="vc-chart-title">Graph D — Selection difficulty by tile (attempts vs confirmed)</div>
              <Guide direction="up" ideal="≥ 70% on EVERY frequently-used tile; the worst tile is the real ceiling"
                read="judge the board by its weakest well-used tile, not the average — that's where adaptation should aim" />
              {tileAcc.length === 0 ? <Empty what="per-tile session data" /> : (
                <table className="vc-sh-table">
                  <thead><tr><th>Tile</th><th>Attempts</th><th>Confirmed</th><th>Short misses</th><th>Per-tile hit rate</th></tr></thead>
                  <tbody>
                    {tileAcc.map((r) => (
                      <tr key={r.tile}>
                        <td>{r.tile}</td><td>{r.attempts}</td><td>{r.confirmed}</td><td>{r.shortMisses}</td>
                        <td>{r.hitRate != null ? pct(r.hitRate) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="vc-note">A low per-tile hit rate with many short misses marks a selection difficulty — link this to §7 events.</p>
            </div>
          </>
        )}
      </Section>

      {/* ── §5 Adaptive Intelligence lifecycle ───────────────────────────── */}
      <Section title="D. Adaptive Intelligence & Configuration Journey"
        sub="Approval ≠ acknowledgement ≠ applied. Each stage is shown from its own record.">
        <div className="vc-chart-block">
          <div className="vc-chart-title">Graph A — Adaptation event timeline</div>
          <Guide direction="context"
            ideal="a complete chain per proposal: proposed → approved → applied within a day; rows stopping at 'proposed' are waiting on a decision"
            read="an 'applied' marker is the only proof the device changed; approval alone changed nothing yet" />
          {(tlRows.length === 0 && unlinked.length === 0) ? <Empty what="adaptation lifecycle records" /> : (
            <AdaptationTimeline rows={[
              ...tlRows,
              ...unlinked.map((a) => ({
                proposalId: null,
                kind: 'device config change (no matching proposal on record)', change: {},
                events: [{ state: a.error ? 'APPLY_FAILED' : 'APPLIED', label: a.error ? 'apply failed' : 'applied', at: a.appliedAt }],
                terminalState: a.error ? 'APPLY_FAILED' : 'APPLIED',
              })),
            ]} />
          )}
          {tlRows.some((r) => r.proposalId && !r.events.some((e) => e.state === 'APPROVED')) && (
            <p className="vc-note">Some proposals show no caregiver decision yet — pending in VaniCare.</p>
          )}
        </div>
        <div className="vc-chart-block">
          <div className="vc-chart-title">Graph B — Proposal-to-adoption funnel</div>
          <Guide direction="band" ideal="minimal drop-off between approved → acknowledged → applied; big drops localize where adaptations stall"
            read="the weakest conversion is the process bottleneck — a proposal stuck at 'approved' is a device-side problem" />
          <FunnelChart stages={fun.stages} />
          {fun.rejected > 0 && <p className="vc-note">{fun.rejected} proposal(s) rejected by the caregiver.</p>}
        </div>
        <div className="vc-chart-block">
          <div className="vc-chart-title">Graph C — Adaptation stage journey</div>
          <Guide direction="context" ideal="moves DOWN a stage when struggling and BACK UP when recovering — both directions are healthy"
            read="each row is a VERIFIED device change; long stretches without movement mean the current stage is serving the patient"
          />
          {journey.length === 0 ? <Empty what="verified configuration changes" /> : (
            <table className="vc-sh-table">
              <thead><tr><th>From</th><th>To</th><th>At (revision)</th><th>Config after</th><th>Proposal</th></tr></thead>
              <tbody>
                {journey.map((j, i) => (
                  <tr key={`${j.revision}-${i}`}>
                    <td>{journey[i - 1]?.stage.label ?? '— (initial)'}</td>
                    <td>{j.stage.label}</td>
                    <td>rev {j.revision} · {fmtTime(j.at)}</td>
                    <td>{j.config.dwell ?? '—'} s · {j.config.tiles ?? '—'} tiles{j.config.hitZone ? ` · ×${j.config.hitZone}` : ''}</td>
                    <td>{j.proposalId ? <code>{j.proposalId}</code> : 'no proposal on record'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="vc-note">Transitions are derived from VERIFIED applied device configurations, never from a generated proposal alone.</p>
        </div>
        <div className="vc-chart-block">
          <div className="vc-chart-title">Graph D — Sessions day by day</div>
          <Guide direction="up" ideal="bars stay tall and green (≥ 70%) — each bar is one session"
            read="one row per day; bar height = hit rate (share of attempts that became a real selection). Faded bars are short sessions. When a config change or proposal happened that day, it is written at the right of the row"
          />
          {dayRows.length === 0 ? <Empty what="sessions in the selected range" /> : <DaySessionChart rows={dayRows} />}
        </div>
      </Section>

      {/* ── §6 Before/after ─────────────────────────────────────────────── */}
      <Section title="E. Did the Adaptation Actually Help?" sub="Comparable windows (up to 4 sessions each side of the adoption). Equal metrics only; prompted and free-mode stay separate.">
        <div className="vc-metric-row">
          <span>Adopted revision for comparison</span>
          <select value={revisionForBA || ''} onChange={(e) => setAdoptedRevision(Number(e.target.value))}>
            {[...new Set(filteredAdoptions.map((a) => a.revision))].map((r) => <option key={r} value={r}>revision {r}</option>)}
          </select>
        </div>
        {!ba || ba.nPre === 0 || ba.nPost === 0 ? (
          <Guide direction="up" ideal="hit rate and prompted accuracy rise, latency and retarget fall after the change"
            read="only comparable windows count — a 'change' under ±5 pp is noise, not adaptation effect" />
        ) : (
          <>
            <table className="vc-sh-table">
              <thead><tr><th>Metric</th><th>Before ({ba.nPre} sessions)</th><th>After ({ba.nPost} sessions)</th><th>Change</th></tr></thead>
              <tbody>
                <tr><td>Free-mode hit rate</td><td>{pct(ba.hitRate.before)}</td><td>{pct(ba.hitRate.after)}</td>
                  <td>{ba.hitRate.change != null ? `${ba.hitRate.change > 0 ? '+' : ''}${Math.round(ba.hitRate.change * 100)} pp` : '—'}</td></tr>
                <tr><td>Retarget rate</td><td>{pct(ba.retargetRate.before)}</td><td>{pct(ba.retargetRate.after)}</td>
                  <td>{ba.retargetRate.change != null ? `${ba.retargetRate.change > 0 ? '+' : ''}${Math.round(ba.retargetRate.change * 100)} pp` : '—'}</td></tr>
                <tr><td>Median latency (P50)</td><td>{secs(ba.p50.before)}</td><td>{secs(ba.p50.after)}</td>
                  <td>{ba.p50.change != null ? `${ba.p50.change > 0 ? '+' : ''}${ba.p50.change.toFixed(2)} s` : '—'}</td></tr>
                <tr><td>P90 latency</td><td>{secs(ba.p90.before)}</td><td>{secs(ba.p90.after)}</td>
                  <td>{ba.p90.change != null ? `${ba.p90.change > 0 ? '+' : ''}${ba.p90.change.toFixed(2)} s` : '—'}</td></tr>
                <tr><td>Prompted accuracy</td><td>{pct(ba.pilotAccuracy.before)}</td><td>{pct(ba.pilotAccuracy.after)}</td>
                  <td>{ba.pilotAccuracy.change != null ? `${ba.pilotAccuracy.change > 0 ? '+' : ''}${Math.round(ba.pilotAccuracy.change * 100)} pp` : '—'}</td></tr>
                <tr><td>False activation rate</td><td>{ba.falseActivationRate.before != null ? pct(ba.falseActivationRate.before) : 'not measured'}</td>
                  <td>{ba.falseActivationRate.after != null ? pct(ba.falseActivationRate.after) : 'not measured'}</td>
                  <td>{ba.falseActivationRate.change != null ? `${ba.falseActivationRate.change > 0 ? '+' : ''}${Math.round(ba.falseActivationRate.change * 100)} pp` : '—'}</td></tr>
              </tbody>
            </table>
            <p className="vc-note">
              Interpretation (research, not clinical):{' '}
              <strong>{{
                IMPROVEMENT_OBSERVED: '✅ improvement observed',
                NO_MEANINGFUL_CHANGE: '→ no meaningful change observed',
                PERFORMANCE_DECLINED: '⚠ performance declined',
                INSUFFICIENT_EVIDENCE: 'insufficient evidence',
              }[ba.interpretation]}</strong>. Sessions compared:{' '}
              {ba.preSessionIds.slice(-2).map((s) => s.slice(-13)).join(', ')} → {ba.postSessionIds.slice(0, 2).map((s) => s.slice(-13)).join(', ')}
            </p>
          </>
        )}
      </Section>

      {/* ── §7 Usability evidence — collapsible; honest gap, no fabricated data ── */}
      <Section title="F. Patient Experience & Usability Evidence"
        sub="Device-captured usability events are not yet cloud-synced — see the required instrumentation."
        collapsible defaultOpen={false}>
        <div className="vc-gap-note">
          <strong>Not yet available in this cloud dashboard.</strong> Usability events
          (device / patient / caregiver reports — tile difficulty, edge & corner
          problems, calibration suspicion, fatigue) are captured on the device in{' '}
          <code>&#123;patientId&#125;_usability.ndjson</code> but have no Firestore sync yet.
          Showing them here would require fabricating data, which this dashboard does not do.
        </div>
        <p className="vc-note" style={{ marginTop: 8 }}>
          <strong>Required instrumentation (one change in VaniCore):</strong> in{' '}
          <code>adaptation_evidence.py</code>, mirror <code>read_usability_events()</code>{' '}
          records to <code>patients/&#123;id&#125;/usabilityEvents</code> alongside the other
          evidence collections — this section then renders the event timeline
          (category, source, tile, config at the time, resolution status) with no
          dashboard change.
        </p>
        <GapNote />
      </Section>

      {/* ── per-session detail ───────────────────────────────────────────── */}
      <Section title="Per-session detail (traceability)">
        {filtered.length === 0 ? <Empty what="sessions" /> : (
          filtered.slice(-6).map((s) => (
            <details key={sessionId(s)} className="vc-session-detail">
              <summary>
                {sessionId(s)} · <Badge kind={provenanceLabel(s)} /> · rev {s.config?.revision ?? '?'}
                {s.config?.dwell_seconds != null && ` · ${s.config.dwell_seconds} s dwell`}
                {s.config?.hit_zone_factor != null && ` · ×${s.config.hit_zone_factor} zones`}
              </summary>
              <pre>{JSON.stringify({ raw: s.raw, calculated: s.calculated, pilotEval: s.pilotEval, perTile: s.perTile, config: s.config }, null, 2)}</pre>
            </details>
          ))
        )}
      </Section>
    </div>
  );
}
