// PatientMetricsViewer.js — the transparent, proof-driven patient picture.
//
// For one patient: headline metric cards, a daily completion-rate TREND,
// interaction counts, dwell-time trend, and the tile-usage profile. Every value
// is aggregated from the device's own interactionEvents — the same events the
// accuracy report uses — so what a doctor sees is what the device recorded.
import React, { useEffect, useState } from 'react';
import {
  fetchInteractionEvents, sessionMetrics, dailyTrend, tileUsage, trendDirection,
} from './patientMetrics';
import { BarChart, LineChart, UsageBars } from './charts';

const MetricCard = ({ icon, label, value, sub }) => (
  <div className="vc-metric-card">
    <div className="vc-metric-icon">{icon}</div>
    <div className="vc-metric-value">{value}</div>
    <div className="vc-metric-label">{label}</div>
    {sub && <div className="vc-metric-sub">{sub}</div>}
  </div>
);

const PatientMetricsViewer = ({ patientId, patientName }) => {
  const [events, setEvents] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!patientId) return;
    setLoading(true);
    fetchInteractionEvents(patientId)
      .then((evs) => { setEvents(evs); setLoading(false); })
      .catch(() => { setEvents([]); setLoading(false); });
  }, [patientId]);

  if (loading) {
    return (
      <div className="vc-thresh-state">
        <div className="vc-thresh-spinner" />
        <span>Loading performance metrics for <strong>{patientId}</strong>…</span>
      </div>
    );
  }

  if (!events || events.length === 0) {
    return (
      <div className="vc-empty vc-mt-20">
        No interaction telemetry yet for this patient. Metrics appear automatically
        after VaniCore sessions run — dwell completions, selections, dwell times and
        their TREND, straight from the device's own measurements.
      </div>
    );
  }

  const m = sessionMetrics(events);
  const trend = dailyTrend(events);
  const usage = tileUsage(events);
  const direction = trendDirection(trend);
  const dirColour = direction.startsWith('improving') ? 'badge-green'
    : direction.startsWith('declining') ? 'badge-red' : 'badge-blue';

  return (
    <div className="vc-metrics-wrap">
      <div className="vc-cg-thresh-heading">
        <span>📈</span> Performance Metrics <span style={{ fontWeight: 400 }}>(device-recorded, transparent)</span>
        <span className={`vc-badge ${dirColour}`} style={{ marginLeft: 12 }}>TREND: {direction}</span>
      </div>

      {/* ── headline cards ── */}
      <div className="vc-metric-row">
        <MetricCard icon="⚡" label="Interactions" value={m.interactions}
          sub={`${m.total} dwell events recorded`} />
        <MetricCard icon="✅" label="Completion Rate" value={m.completionRate != null ? `${m.completionRate}%` : '—'}
          sub="dwell holds completed" />
        <MetricCard icon="⏱️" label="Avg Selection Time" value={m.avgDwellSec != null ? `${m.avgDwellSec}s` : '—'}
          sub="median-free mean of confirmed holds" />
        <MetricCard icon="🎯" label="Calibration"
          value={m.calibrationQuality || 'ungraded'}
          sub={`board revisions: ${m.revisions.length || '—'}`} />
      </div>

      {/* ── the TREND: completion rate per day ── */}
      <div className="vc-chart-block">
        <div className="vc-chart-title">Trend — Dwell Completion Rate per Day</div>
        <p className="vc-chart-sub">
          How often a started gaze-hold ended in a selection. Rising = the patient is
          getting more reliable at communicating.
        </p>
        <BarChart data={trend} valueKey="completionRate" unit="%" />
      </div>

      {/* ── interactions per day ── */}
      <div className="vc-chart-block">
        <div className="vc-chart-title">Interactions per Day</div>
        <BarChart data={trend} valueKey="interactions" colour="#1f5fa8" unit="" />
      </div>

      {/* ── dwell time trend ── */}
      {m.avgDwellSec != null && trend.some((r) => r.avgDwellSec > 0) && (
        <div className="vc-chart-block">
          <div className="vc-chart-title">Average Selection Time per Day</div>
          <p className="vc-chart-sub">
            Falling selection time with a stable completion rate = the patient is getting faster, not sloppier.
          </p>
          <LineChart data={trend} valueKey="avgDwellSec" unit="s" />
        </div>
      )}

      {/* ── communication profile ── */}
      {usage.length > 0 && (
        <div className="vc-chart-block">
          <div className="vc-chart-title">Communication Profile — most-used tiles</div>
          <UsageBars rows={usage} />
        </div>
      )}

      <p className="vc-firebase-note">
        📡 Source: <code>/patients/&#123;id&#125;/interactionEvents</code> — raw device telemetry,
        aggregated read-only. Every number above traces to a recorded dwell event.
      </p>
    </div>
  );
};

export default PatientMetricsViewer;
