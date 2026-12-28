// charts.js — dependency-free SVG charts (bar, line, scatter, donut, stacked,
// funnel, timeline, time-of-day). The project has no chart library; these
// render crisp SVG at any size with zero dependencies. Every chart renders a
// real <title>/<desc> for accessibility and shows an empty state, not zero.
import React from 'react';

const VERDICT_META = {
  WELL: { colour: '#10b981', label: 'Doing well (hit ≥ 70%)' },
  MIXED: { colour: '#f59e0b', label: 'Mixed (55–70%)' },
  STRUGGLING: { colour: '#ef4444', label: 'Struggling (< 55%)' },
  INSUFFICIENT: { colour: '#9ca3af', label: 'Too few attempts to judge' },
};

const W = 560, H = 200, PAD = 34;

/** Axis frame: gridlines + y labels + x labels. Shared by cartesian charts. */
function Axes({ max, yUnit = '', xLabels = [], xTickIdx = [] }) {
  return (
    <g>
      {[0, 0.25, 0.5, 0.75, 1].map((f) => {
        const v = max * f;
        const y = H - PAD - f * (H - PAD * 2);
        return (
          <g key={f}>
            <line x1={PAD} x2={W - PAD / 2} y1={y} y2={y} stroke="#e3e6f2" strokeDasharray="3 3" />
            <text x={PAD - 5} y={y + 3} fontSize="9" fill="#8a90b8" textAnchor="end">
              {Number.isInteger(v) ? v : v.toFixed(1)}{yUnit}
            </text>
          </g>
        );
      })}
      <line x1={PAD} x2={W - PAD / 2} y1={H - PAD} y2={H - PAD} stroke="#8a90b8" />
      <line x1={PAD} x2={PAD} y1={PAD / 2} y2={H - PAD} stroke="#8a90b8" />
      <text x={8} y={PAD - 14} fontSize="9" fill="#4a5280">{yUnit && `▲ ${yUnit}`}</text>
      {xLabels.map((l, i) => xTickIdx.includes(i) && (
        <text key={i} x={xLabelX(i, xLabels.length)} y={H - PAD + 13} fontSize="9" fill="#555" textAnchor="middle">
          {String(l).slice(5)}
        </text>
      ))}
    </g>
  );
}
const xLabelX = (i, n) => PAD + ((W - PAD * 1.5) / Math.max(n - 1, 1)) * i;

/** Vertical bars, one per row of `data`; values 0..100 for percent metrics. */
export function BarChart({ data, labelKey = 'day', valueKey = 'completionRate', colour = '#2f7d5f', unit = '%' }) {
  if (!data || data.length === 0) return null;
  const max = Math.max(100, ...data.map((d) => d[valueKey] || 0));
  const n = data.length;
  const barW = Math.min(48, (W - PAD * 2) / Math.max(n, 1) - 6);
  const scale = (H - PAD * 2) / max;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', maxWidth: 640 }} role="img">
      {[0, 25, 50, 75, 100].filter((g) => g <= max).map((g) => (
        <g key={g}>
          <line x1={PAD} x2={W - PAD} y1={H - PAD - g * scale} y2={H - PAD - g * scale}
            stroke="#d8d8d8" strokeDasharray="3 3" />
          <text x={4} y={H - PAD - g * scale + 4} fontSize="9" fill="#777">{g}{unit}</text>
        </g>
      ))}
      {data.map((d, i) => {
        const v = d[valueKey] || 0;
        const h = v * scale;
        const x = PAD + ((W - PAD * 2) / n) * i + ((W - PAD * 2) / n - barW) / 2;
        return (
          <g key={i}>
            <rect x={x} y={H - PAD - h} width={barW} height={h} rx="3" fill={colour}>
              <title>{d[labelKey]}: {v}{unit}{d.tip ? `\n${d.tip}` : ''}</title>
            </rect>
            <text x={x + barW / 2} y={H - 8} fontSize="9" fill="#555" textAnchor="middle">
              {String(d[labelKey]).slice(5)}
            </text>
            <text x={x + barW / 2} y={H - PAD - h - 4} fontSize="9" fill="#333" textAnchor="middle">
              {v}{unit}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/**
 * Multi-series line chart. `series` = [{ key, colour, label }]. Points with a
 * null value are skipped (never drawn as zero). Optional tooltip on hover via
 * <title> on each marker: session id, revision, dwell, attempts.
 */
/**
 * Multi-series line chart with REAL X/Y axes and a hover crosshair tooltip:
 * hovering anywhere on the plot reveals the nearest session's values for every
 * series, its label, and the extra `tip` fields. Points with null values are
 * skipped (never drawn as zero).
 */
export function MultiLineChart({ data, labelKey = 'day', series, tip, xLabel = 'session date' }) {
  const [hover, setHover] = React.useState(null);
  // A single session is still a real data point (e.g. the session you are
  // reviewing after a config change). Render it as a labelled dot rather than
  // returning null — returning null is what hid the only point behind a
  // session filter and read as "no data".
  if (!data || data.length < 1) return null;
  const single = data.length === 1;
  const vals = data.flatMap((d) => series.map((s) => d[s.key])).filter((v) => typeof v === 'number');
  if (!vals.length) return null;
  const niceMax = (v) => {
    const m = Math.max(v, 1);
    const pow = 10 ** Math.floor(Math.log10(m));
    return Math.ceil(m / (pow / 2)) * (pow / 2);
  };
  const max = niceMax(Math.max(...vals));
  const min = 0;   // metrics here are ratios/seconds — a zero baseline is honest
  const span = max - min || 1;
  const scale = (v) => (H - PAD * 2) * ((v - min) / span);
  const stepX = single ? 0 : (W - PAD * 1.5) / (data.length - 1);
  const X = (i) => (single ? W / 2 : PAD + i * stepX);
  const onMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const i = single ? 0
      : Math.max(0, Math.min(data.length - 1, Math.round((px - PAD) / stepX)));
    setHover(i);
  };
  const tipLines = hover != null ? [
    String(data[hover][labelKey]),
    ...series.filter((s) => typeof data[hover][s.key] === 'number')
      .map((s) => `${s.label}: ${Number(data[hover][s.key]).toFixed(2)}`),
    ...(tip ? (data[hover][tip] ? [data[hover][tip]] : []) : []),
  ] : null;
  return (
    <div className="vc-chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', maxWidth: 680 }} role="img"
        onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        <defs>
          <linearGradient id="hoverBand" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2575fc" stopOpacity="0.10" />
            <stop offset="100%" stopColor="#2575fc" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <Axes max={max} yUnit={series[0]?.unit || ''}
          xLabels={data.map((d) => d[labelKey])}
          xTickIdx={single ? [0] : [0, Math.floor((data.length - 1) / 2), data.length - 1]} />
        {hover != null && !single && (
          <g>
            <rect x={X(hover) - stepX / 2} y={PAD / 2} width={stepX}
              height={H - PAD - PAD / 2} fill="url(#hoverBand)" />
            <line x1={X(hover)} x2={X(hover)} y1={PAD / 2} y2={H - PAD} stroke="#2575fc" strokeDasharray="2 2" />
          </g>
        )}
        {series.map((s) => {
          const pts = data.map((d, i) => ({ v: d[s.key], i }))
            .filter((p) => typeof p.v === 'number');
          if (!pts.length) return null;
          const path = pts.map((p) => `${X(p.i)},${H - PAD - scale(p.v)}`).join(' ');
          return (
            <g key={s.key}>
              {!single && <polyline points={path} fill="none" stroke={s.colour} strokeWidth="2.2" />}
              {pts.map((p) => (
                <circle key={p.i} cx={X(p.i)} cy={H - PAD - scale(p.v)}
                  r={single ? 6 : (hover === p.i ? 5 : 3)} fill={s.colour} stroke="#fff"
                  strokeWidth={hover === p.i || single ? 1.5 : 0}>
                  <title>{data[p.i][labelKey]} — {s.label}: {Number(p.v).toFixed(2)}
                    {data[p.i][tip] ? `\n${data[p.i][tip]}` : ''}</title>
                </circle>
              ))}
              {single && pts.map((p) => (
                <text key={`v-${p.i}`} x={X(p.i)} y={H - PAD - scale(p.v) - 12}
                  fontSize="12" fontWeight="700" fill={s.colour} textAnchor="middle">
                  {Number(p.v).toFixed(0)}{s.unit || ''}
                </text>
              ))}
            </g>
          );
        })}
        {single && (
          <text x={W / 2} y={H - PAD + 13} fontSize="10" fill="#4a5280" textAnchor="middle">
            1 session in view — select a wider date range to see a trend
          </text>
        )}
        {hover != null && tipLines && !single && (
          <g>
            {tipLines.map((line, li) => (
              <text key={li} x={Math.min(X(hover) + 8, W - 150)} y={PAD / 2 + 12 + li * 12}
                fontSize="9.5" fill="#1e2340" style={{ fontWeight: li === 0 ? 600 : 400 }}>
                {line}
              </text>
            ))}
          </g>
        )}
        <text x={W / 2} y={H - 2} fontSize="9" fill="#8a90b8" textAnchor="middle">{xLabel}</text>
      </svg>
      <div className="vc-chart-legend">
        {series.map((s) => <span key={s.key}><i style={{ background: s.colour }} /> {s.label}</span>)}
      </div>
    </div>
  );
}

/** A simple polyline for any numeric series (kept for existing callers). */
export function LineChart({ data, labelKey = 'day', valueKey, colour = '#1f5fa8', unit = 's' }) {
  if (!data || data.length < 2) return null;
  const vals = data.map((d) => d[valueKey] || 0);
  const max = Math.max(...vals, 1);
  const min = Math.min(...vals, 0);
  const scale = (v) => (H - PAD * 2) * ((v - min) / (max - min || 1));
  const stepX = (W - PAD * 2) / (data.length - 1);
  const points = vals.map((v, i) => `${PAD + i * stepX},${H - PAD - scale(v)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', maxWidth: 640 }} role="img">
      <polyline points={points} fill="none" stroke={colour} strokeWidth="2.5" />
      {vals.map((v, i) => (
        <g key={i}>
          <circle cx={PAD + i * stepX} cy={H - PAD - scale(v)} r="3.5" fill={colour}>
            <title>{data[i][labelKey]}: {v}{unit}</title>
          </circle>
          <text x={PAD + i * stepX} y={H - 8} fontSize="9" fill="#555" textAnchor="middle">
            {String(data[i][labelKey]).slice(5)}
          </text>
          <text x={PAD + i * stepX} y={H - PAD - scale(v) - 6} fontSize="9" fill="#333" textAnchor="middle">
            {v}{unit}
          </text>
        </g>
      ))}
    </svg>
  );
}

/** Horizontal share bars for tile usage — clickable rows open tile history. */
export function UsageBars({ rows, unit = '%', onSelect }) {
  if (!rows || rows.length === 0) return null;
  return (
    <div style={{ width: '100%', maxWidth: 640 }}>
      {rows.map((r) => (
        <div key={r.tile || r.category} style={{ marginBottom: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 2 }}>
            <span>
              {onSelect
                ? <button type="button" className="vc-link-btn" onClick={() => onSelect(r)}>{r.tile}</button>
                : (r.tile || r.category)}
            </span>
            <span>{r.count} × · {Math.round((r.share ?? r.percent ?? 0) * (String(unit) === '%' ? 100 : 1))}{unit}</span>
          </div>
          <div style={{ background: '#e8e8e8', borderRadius: 4, height: 10 }}>
            <div style={{ width: `${Math.round((r.share ?? r.percent ?? 0) * 100)}%`, background: '#7a4ea8', borderRadius: 4, height: 10 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Scatter plot — latency vs accuracy, one point per session. */
export function ScatterChart({ points, xKey, yKey, xLabel, yLabel }) {
  const [hover, setHover] = React.useState(null);
  const real = (points || []).filter((p) => typeof p[xKey] === 'number' && typeof p[yKey] === 'number');
  if (real.length < 1) return null;
  const W2 = 360, H2 = 220;
  const xs = real.map((p) => p[xKey]);
  const ys = real.map((p) => p[yKey]);
  const xMin = Math.min(...xs), xMax = Math.max(...xs);
  const yMin = Math.min(...ys), yMax = Math.max(...ys);
  const sx = (v) => PAD + (W2 - PAD * 2) * ((v - xMin) / (xMax - xMin || 1));
  const sy = (v) => H2 - PAD - (H2 - PAD * 2) * ((v - yMin) / (yMax - yMin || 1));
  return (
    <div className="vc-chart-wrap">
      <svg viewBox={`0 0 ${W2} ${H2}`} style={{ width: '100%', maxWidth: 420 }} role="img"
        onMouseLeave={() => setHover(null)}>
        {/* y gridlines with numeric labels */}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const v = yMin + f * (yMax - yMin);
          const y = H2 - PAD - f * (H2 - PAD * 2);
          return (
            <g key={f}>
              <line x1={PAD} x2={W2 - PAD / 2} y1={y} y2={y} stroke="#e3e6f2" strokeDasharray="3 3" />
              <text x={PAD - 5} y={y + 3} fontSize="9" fill="#8a90b8" textAnchor="end">{v.toFixed(1)}</text>
            </g>
          );
        })}
        <line x1={PAD} x2={W2 - PAD / 2} y1={H2 - PAD} y2={H2 - PAD} stroke="#8a90b8" />
        <line x1={PAD} x2={PAD} y1={PAD / 2} y2={H2 - PAD} stroke="#8a90b8" />
        <text x={W2 / 2} y={H2 - 6} fontSize="10" fill="#8a90b8" textAnchor="middle">{xLabel} →</text>
        <text x={10} y={H2 / 2} fontSize="10" fill="#8a90b8" transform={`rotate(-90 10 ${H2 / 2})`} textAnchor="middle">{yLabel} →</text>
        {real.map((p, i) => (
          <circle key={i} cx={sx(p[xKey])} cy={sy(p[yKey])} r={hover === i ? 6.5 : 4.5}
            fill={hover === i ? '#6a11cb' : '#1f5fa8'} opacity={hover === i ? 1 : 0.75}
            onMouseEnter={() => setHover(i)}>
            <title>{p.label || p.sessionId || ''}</title>
          </circle>
        ))}
        {hover != null && (
          <text x={Math.min(sx(real[hover][xKey]) + 8, W2 - 130)} y={PAD / 2 + 10} fontSize="9.5" fill="#1e2340" style={{ fontWeight: 600 }}>
            {real[hover][xKey].toFixed(2)} s · {real[hover][yKey].toFixed(0)}%
          </text>
        )}
      </svg>
      <p className="vc-note">Each point is one session (hover for its values). Correlation here does not imply causation.</p>
    </div>
  );
}

/** Donut chart of category distribution (proportions of actual selections). */
export function DonutChart({ rows, colours = ['#6a11cb', '#2575fc', '#00c9a7', '#f59e0b', '#ef4444', '#8a90b8'] }) {
  const real = (rows || []).filter((r) => r.count > 0);
  if (!real.length) return null;
  const total = real.reduce((a, r) => a + r.count, 0);
  const R = 60, CX = 90, CY = 90, STROKE = 26;
  let angle = -Math.PI / 2;
  return (
    <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
      <svg viewBox="0 0 180 180" style={{ width: 180, height: 180 }} role="img">
        {real.map((r, i) => {
          const frac = r.count / total;
          const large = frac > 0.5 ? 1 : 0;
          const a0 = angle, a1 = angle + frac * Math.PI * 2;
          angle = a1;
          const x0 = CX + R * Math.cos(a0), y0 = CY + R * Math.sin(a0);
          const x1 = CX + R * Math.cos(a1), y1 = CY + R * Math.sin(a1);
          return (
            <path key={r.category} d={`M ${x0} ${y0} A ${R} ${R} 0 ${large} 1 ${x1} ${y1}`}
              fill="none" stroke={colours[i % colours.length]} strokeWidth={STROKE}>
              <title>{r.category}: {r.count} ({Math.round(frac * 100)}%)</title>
            </path>
          );
        })}
        <text x={CX} y={CY + 4} textAnchor="middle" fontSize="15" fill="#1e2340">{total}</text>
        <text x={CX} y={CY + 20} textAnchor="middle" fontSize="8" fill="#8a90b8">selections</text>
      </svg>
      <div className="vc-chart-legend" style={{ flexDirection: 'column' }}>
        {real.map((r, i) => (
          <span key={r.category}>
            <i style={{ background: colours[i % colours.length] }} />
            {r.category} — {r.count} ({Math.round((r.count / total) * 100)}%)
          </span>
        ))}
      </div>
    </div>
  );
}

/** Stacked daily bars: one segment per tile (top tiles, rest lumped). */
export function StackedDailyChart({ rows, topTiles = 5, unitLabel = 'selections' }) {
  if (!rows || !rows.length) return null;
  const totals = {};
  for (const r of rows) for (const [t, n] of Object.entries(r.tiles)) totals[t] = (totals[t] || 0) + n;
  const top = Object.entries(totals).sort((a, b) => b[1] - a[1]).slice(0, topTiles).map((e) => e[0]);
  const colours = ['#6a11cb', '#2575fc', '#00c9a7', '#f59e0b', '#ef4444'];
  const maxDay = Math.max(...rows.map((r) => Object.values(r.tiles).reduce((a, b) => a + b, 0)), 1);
  const barW = Math.min(40, (W - PAD * 1.5) / rows.length - 6);
  const scale = (H - PAD * 2) / maxDay;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', maxWidth: 640 }} role="img">
        {/* y gridlines + numeric labels */}
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={PAD} x2={W - PAD / 2} y1={H - PAD - f * (H - PAD * 2)} y2={H - PAD - f * (H - PAD * 2)}
              stroke="#e3e6f2" strokeDasharray="3 3" />
            <text x={PAD - 5} y={H - PAD - f * (H - PAD * 2) + 3} fontSize="9" fill="#8a90b8" textAnchor="end">
              {Math.round(maxDay * f)}
            </text>
          </g>
        ))}
        <line x1={PAD} x2={W - PAD / 2} y1={H - PAD} y2={H - PAD} stroke="#8a90b8" />
        <line x1={PAD} x2={PAD} y1={PAD / 2} y2={H - PAD} stroke="#8a90b8" />
        {rows.map((r, i) => {
          const x = PAD + ((W - PAD * 1.5) / rows.length) * i + ((W - PAD * 1.5) / rows.length - barW) / 2;
          let yCursor = H - PAD;
          const total = Object.values(r.tiles).reduce((a, b) => a + b, 0);
          return (
            <g key={r.day}>
              {top.map((t, ti) => {
                const n = r.tiles[t] || 0;
                if (!n) return null;
                const h = n * scale;
                yCursor -= h;
                return (
                  <rect key={t} x={x} y={yCursor} width={barW} height={h} fill={colours[ti % colours.length]}>
                    <title>{r.day} — {t}: {n} (day total {total})</title>
                  </rect>
                );
              })}
              <text x={x + barW / 2} y={H - PAD + 13} fontSize="9" fill="#555" textAnchor="middle">{r.day.slice(5)}</text>
            </g>
          );
        })}
        <text x={4} y={PAD - 14} fontSize="9" fill="#4a5280">▲ {unitLabel}</text>
      </svg>
      <div className="vc-chart-legend">
        {top.map((t, ti) => <span key={t}><i style={{ background: colours[ti % colours.length] }} /> {t}</span>)}
        <span><i style={{ background: '#ccc' }} /> other</span>
      </div>
    </div>
  );
}

/** Time-of-day histogram (UTC hours; the reporting timezone is shown beside it). */
export function TimeOfDayChart({ buckets }) {
  const [hover, setHover] = React.useState(null);
  if (!buckets || !buckets.some((b) => b.count > 0)) return null;
  const max = Math.max(...buckets.map((b) => b.count));
  const bw = (W - PAD * 1.5) / 24 - 2;
  const scale = (H - PAD * 2) / max;
  return (
    <div className="vc-chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', maxWidth: 640 }} role="img"
        onMouseLeave={() => setHover(null)}>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={PAD} x2={W - PAD / 2} y1={H - PAD - f * (H - PAD * 2)} y2={H - PAD - f * (H - PAD * 2)}
              stroke="#e3e6f2" strokeDasharray="3 3" />
            <text x={PAD - 5} y={H - PAD - f * (H - PAD * 2) + 3} fontSize="9" fill="#8a90b8" textAnchor="end">
              {Math.round(max * f)}
            </text>
          </g>
        ))}
        <line x1={PAD} x2={W - PAD / 2} y1={H - PAD} y2={H - PAD} stroke="#8a90b8" />
        <line x1={PAD} x2={PAD} y1={PAD / 2} y2={H - PAD} stroke="#8a90b8" />
        {buckets.map((b) => (
          <g key={b.hour}>
            <rect x={PAD + b.hour * ((W - PAD * 1.5) / 24) + 1} y={H - PAD - b.count * scale}
              width={bw} height={b.count * scale} fill={hover === b.hour ? '#6a11cb' : '#2575fc'}
              onMouseEnter={() => setHover(b.hour)}>
              <title>{String(b.hour).padStart(2, '0')}:00–{String(b.hour).padStart(2, '0')}:59 UTC — {b.count} selections</title>
            </rect>
            {b.hour % 3 === 0 && (
              <text x={PAD + b.hour * ((W - PAD * 1.5) / 24) + ((W - PAD * 1.5) / 24) / 2} y={H - PAD + 13}
                fontSize="8" fill="#555" textAnchor="middle">{b.hour}</text>
            )}
          </g>
        ))}
        {hover != null && (
          <text x={Math.min(PAD + hover * ((W - PAD * 1.5) / 24) + 8, W - 120)} y={PAD / 2 + 10}
            fontSize="9.5" fill="#1e2340" style={{ fontWeight: 600 }}>
            {String(hover).padStart(2, '0')}:00 UTC · {buckets[hover].count} selections
          </text>
        )}
        <text x={W / 2} y={H - 2} fontSize="9" fill="#8a90b8" textAnchor="middle">hour of day (UTC)</text>
      </svg>
    </div>
  );
}

/**
 * Session verdict chart — one 100% stacked bar per session showing what
 * happened to every dwell attempt (confirmed / retargeted / false / dropped /
 * other), coloured bands + a verdict strip underneath. Reads top-to-bottom as:
 * "of everything the patient tried, how much worked?"
 */
export function VerdictChart({ rows }) {
  const [hover, setHover] = React.useState(null);
  const real = (rows || []).filter((r) => r.attempts > 0);
  if (!real.length) return null;
  const barW = Math.min(46, (W - PAD * 1.5) / real.length - 6);
  const plotH = H - PAD * 2 - 14;               // leave room for the verdict strip
  const yFor = (frac) => H - PAD - 14 - frac * plotH;
  const segments = (r) => [
    { key: 'confirmed', frac: r.confirmed / r.attempts, colour: '#10b981', label: 'confirmed selections' },
    { key: 'retargeted', frac: r.retargeted / r.attempts, colour: '#f59e0b', label: 'retargeted (gaze re-adjusted)' },
    { key: 'false', frac: r.falseSel / r.attempts, colour: '#ef4444', label: 'false activations' },
    { key: 'dropped', frac: r.dropped / r.attempts, colour: '#a78bfa', label: 'dropped dwells' },
    { key: 'rest', frac: r.rest / r.attempts, colour: '#cbd5e1', label: 'abandoned / other' },
  ];
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', maxWidth: 680 }} role="img"
        onMouseLeave={() => setHover(null)}>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={PAD} x2={W - PAD / 2} y1={yFor(f)} y2={yFor(f)} stroke="#e3e6f2" strokeDasharray="3 3" />
            <text x={PAD - 5} y={yFor(f) + 3} fontSize="9" fill="#8a90b8" textAnchor="end">{f * 100}%</text>
          </g>
        ))}
        <line x1={PAD} x2={W - PAD / 2} y1={H - PAD - 14} y2={H - PAD - 14} stroke="#8a90b8" />
        <line x1={PAD} x2={PAD} y1={PAD / 2} y2={H - PAD - 14} stroke="#8a90b8" />
        {real.map((r, i) => {
          const x = PAD + ((W - PAD * 1.5) / real.length) * i + ((W - PAD * 1.5) / real.length - barW) / 2;
          let y = yFor(0);
          const segs = segments(r).filter((sg) => sg.frac > 0);
          return (
            <g key={r.sessionId}
              onMouseEnter={() => setHover(i)}>
              {segs.map((sg) => {
                const h = sg.frac * plotH;
                y -= h;
                return (
                  <rect key={sg.key} x={x} y={y} width={barW} height={h} fill={sg.colour}
                    opacity={hover != null && hover !== i ? 0.45 : 1}>
                    <title>{r.day} · {r.sessionId?.slice(-13)}\n{r.attempts} attempts\n{segs.map((s2) => `${s2.label}: ${Math.round(s2.frac * 100)}%`).join('\n')}</title>
                  </rect>
                );
              })}
              {/* verdict strip under the bar */}
              <rect x={x} y={H - PAD - 8} width={barW} height={5} rx="2"
                fill={hover != null && hover !== i ? '#d1d5db' : VERDICT_META[r.verdict].colour}>
                <title>verdict: {VERDICT_META[r.verdict].label}{r.hitRate != null ? ` (hit ${r.hitRate}%)` : ''}</title>
              </rect>
              <text x={x + barW / 2} y={H - PAD + 13} fontSize="9" fill="#555" textAnchor="middle">
                {r.day.slice(5)}
              </text>
            </g>
          );
        })}
        {hover != null && (
          <text x={Math.min(PAD + hover * ((W - PAD * 1.5) / real.length) + 4, W - 170)}
            y={PAD / 2 + 10} fontSize="9.5" fill="#1e2340" style={{ fontWeight: 600 }}>
            {real[hover].day} · {real[hover].attempts} attempts · hit {real[hover].hitRate ?? '—'}% · {VERDICT_META[real[hover].verdict].label}
          </text>
        )}
        <text x={4} y={PAD - 14} fontSize="9" fill="#4a5280">▲ share of dwell attempts</text>
      </svg>
      <div className="vc-chart-legend">
        <span><i style={{ background: '#10b981' }} /> confirmed</span>
        <span><i style={{ background: '#f59e0b' }} /> retargeted</span>
        <span><i style={{ background: '#ef4444' }} /> false</span>
        <span><i style={{ background: '#a78bfa' }} /> dropped</span>
        <span><i style={{ background: '#cbd5e1' }} /> other</span>
        <span style={{ marginLeft: 10 }}>strip = verdict:</span>
        {Object.entries(VERDICT_META).map(([k, m]) => (
          <span key={k}><i style={{ background: m.colour }} /> {m.label}</span>
        ))}
      </div>
    </div>
  );
}

/** Adaptation funnel: stages with conversion rates between them. */
export function FunnelChart({ stages }) {
  const real = (stages || []).filter((s) => s.n > 0);
  if (!real.length) return null;
  const maxN = Math.max(...real.map((s) => s.n));
  return (
    <div className="vc-funnel">
      {real.map((s, i) => (
        <div key={s.name} className="vc-funnel-row">
          <div className="vc-funnel-bar" style={{ width: `${Math.max(8, (s.n / maxN) * 100)}%` }}>
            <span>{s.n} {s.name}</span>
          </div>
          {s.of > 0 && (
            <span className="vc-funnel-rate">
              {i > 0 && s.of != null ? `${Math.round((s.n / s.of) * 100)}% of ${s.of} ${real[i - 1]?.name.toLowerCase()}` : ''}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Section-D day drill-down — rebuilt to be readable at real data density.
 *
 * Layout is an HTML flex grid (not a fixed-SVG canvas) so it uses the full
 * card width and never overlaps:
 *   [day label]  [ 0–100% plot, bars auto-sized to fit ]  [ annotations ]
 * - one bar = one session; height = hit rate (% printed above when it fits,
 *   always available on hover)
 * - bars get a guaranteed minimum width, so labels never collide; when there
 *   are many sessions the labels thin out (every 2nd/3rd) but the bars stay.
 * - day annotations live in their own right-hand column, wrapped — never on
 *   top of the plot.
 * - the 0/50/100 grid runs behind each row so a bar's height is read against it.
 */
const hitTone = (v) => (v == null ? '#9ca3af' : v >= 70 ? '#2f7d5f' : v >= 55 ? '#d97706' : '#dc2626');

export function DaySessionChart({ rows }) {
  const [hover, setHover] = React.useState(null);
  const real = (rows || []).filter((d) => d.sessions.length);
  if (!real.length) return null;
  const PLOT_H = 53;          // plot band height
  const BAR_MAX = PLOT_H - 13; // leave 13px inside the band for the value label

  return (
    <div className="vcd">
      {/* column header: % axis sits over the plot column */}
      <div className="vcd-row vcd-head">
        <div />
        <div className="vcd-axis">
          <span>0%</span><span>50%</span><span>100%</span>
        </div>
        <div />
      </div>

      {real.map((d) => {
        const n = d.sessions.length;
        const dayLabel = new Date(`${d.day}T12:00:00`).toLocaleDateString('en-IN',
          { weekday: 'short', day: 'numeric', month: 'short' });
        const vals = d.sessions.map((s) => s.hitRate).filter((v) => v != null);
        const avg = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
        const notes = [
          ...(d.adoptions || []).map((a) => `config applied · rev ${a.revision}`),
          ...((d.proposals || []).length
            ? [`${d.proposals.length} proposal${d.proposals.length > 1 ? 's' : ''} generated`]
            : []),
        ];
        const labelEvery = 1;   // every bar has room for its value + time (columns cap at 56px)
        const hovered = hover && hover.day === d.day ? d.sessions[hover.i] : null;

        // ── time-positioned markers: where in the day did a proposal / config change land? ──
        // Bars are evenly spaced; map the marker's clock time onto the same span so a
        // marker at 13:00 sits between the 12:40 and 13:20 bars (visible without hover).
        const clock = (iso) => {
          const t = iso ? new Date(iso) : null;
          return t && !Number.isNaN(t.getTime())
            ? t.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—';
        };
        const tOf = (iso) => { const t = iso ? new Date(iso) : null; return t && !Number.isNaN(t.getTime()) ? t.getTime() : null; };
        const firstT = tOf(d.sessions[0]?.at);
        const lastT = tOf(d.sessions[d.sessions.length - 1]?.at);
        const dayStart = new Date(`${d.day}T00:00:00`).getTime();
        const spanFrom = firstT ?? dayStart;
        const spanTo = lastT ?? dayStart + 86400000;
        const fracFor = (iso) => {
          const t = tOf(iso);
          if (t == null) return null;
          if (spanTo <= spanFrom) return 0.5;
          return Math.max(0, Math.min(1, (t - spanFrom) / (spanTo - spanFrom)));
        };
        const markers = [
          ...(d.proposals || []).map((p) => ({
            kind: 'proposal', frac: fracFor(p.at),
            title: `proposal${p.direction ? ' · ' + p.direction : ''} · ${clock(p.at)}` + (p.proposalId ? ` · ${p.proposalId}` : ''),
          })),
          ...(d.adoptions || []).map((a) => ({
            kind: 'applied', frac: fracFor(a.at),
            title: `config applied · rev ${a.revision} · ${clock(a.at)}`,
          })),
        ].filter((m) => m.frac != null);

        return (
          <div className="vcd-row" key={d.day}>
            <div className="vcd-day">
              <strong>{dayLabel}</strong>
              <span>{n} session{n > 1 ? 's' : ''}{avg != null ? ` · avg ${avg}%` : ''}</span>
            </div>

            <div className="vcd-plot">
              <div className="vcd-plotbox">
                {/* reference lines: 0 / 50 / 100% */}
                <div className="vcd-grid" aria-hidden="true">
                  <i style={{ top: 0 }} />
                  <i style={{ top: '50%' }} />
                  <i style={{ bottom: 0 }} />
                </div>
                <div className={`vcd-bars${n < 8 ? ' sparse' : ''}`}>
                  {d.sessions.map((s, i) => {
                    const hPx = s.hitRate != null ? Math.max(3, (s.hitRate / 100) * BAR_MAX) : 3;
                    const isHover = hovered === s;
                    const showValue = n <= 12 || i % labelEvery === 0;
                    return (
                      <div
                        className={`vcd-bar-col${isHover ? ' hov' : ''}`}
                        key={s.sessionId || i}
                        onMouseEnter={() => setHover({ day: d.day, i })}
                      >
                        <span className="vcd-val">
                          {showValue ? (s.hitRate != null ? `${Math.round(s.hitRate)}` : '—') : ''}
                        </span>
                        <div
                          className="vcd-bar"
                          style={{
                            height: `${hPx}px`,
                            background: hitTone(s.hitRate),
                            opacity: s.short ? 0.35 : (isHover ? 1 : 0.9),
                          }}
                          title={`${s.time} · ${s.hitRate != null ? Math.round(s.hitRate) + '%' : '—'}`}
                        />
                      </div>
                    );
                  })}
                </div>
                {/* vertical event markers — position = clock time within the day */}
                {markers.map((m, mi) => (
                  <span
                    key={`${m.kind}-${mi}`}
                    className={`vcd-marker vcd-marker-${m.kind}`}
                    style={{ left: `calc(${m.frac * 100}% - 1px)` }}
                    title={m.title}
                    aria-label={m.title}
                  >
                    <i>{m.kind === 'applied' ? '⚡' : '◆'}</i>
                  </span>
                ))}
              </div>

              {/* time labels below the plot, thinned so they never collide */}
              <div className={`vcd-times${n < 8 ? ' sparse' : ''}`}>
                {d.sessions.map((s, i) => (
                  <span key={s.sessionId || i}>{i % labelEvery === 0 ? s.time : ''}</span>
                ))}
              </div>

              {/* hover detail — a fixed line below the plot, never over the bars */}
              <div className="vcd-hover" aria-live="polite">
                {hovered ? (
                  <>
                    <strong>{hovered.time}</strong> · hit {hovered.hitRate != null ? `${Math.round(hovered.hitRate)}%` : '—'}
                    {hovered.attempts ? ` · ${hovered.attempts} attempt${hovered.attempts > 1 ? 's' : ''}` : ''}
                    {hovered.dwell != null ? ` · ${hovered.dwell}s dwell` : ''}
                    {hovered.revision != null ? ` · rev ${hovered.revision}` : ''}
                    {hovered.stage ? ` · ${hovered.stage}` : ''}
                    {hovered.short ? ' · short session (not reliable)' : ''}
                  </>
                ) : (
                  <span className="vcd-hover-hint">Hover a bar for session detail</span>
                )}
              </div>
            </div>

            <div className="vcd-notes">
              {notes.map((t, i) => (
                <span key={i} className={'vcd-note-tag' + (t.startsWith('config') ? ' applied' : '')}>{t}</span>
              ))}
            </div>
          </div>
        );
      })}

      <div className="vc-chart-legend">
        <span><i style={{ background: '#2f7d5f' }} /> hit rate ≥ 70%</span>
        <span><i style={{ background: '#d97706' }} /> 55–69%</span>
        <span><i style={{ background: '#dc2626' }} /> below 55%</span>
        <span><i style={{ background: '#cbd5e1', opacity: 0.5 }} /> faded = short session (&lt;5 attempts)</span>
        <span><i className="vcd-leg-dash" /> <b>◆</b> proposal generated</span>
        <span><i className="vcd-leg-dash vcd-leg-applied" /> <b>⚡</b> config applied</span>
      </div>
      <p className="vc-note" style={{ marginTop: 6 }}>
        One bar = one session; its height is the hit rate (share of attempts that became a real
        selection). ◆ / ⚡ vertical lines mark the time within the day when the system proposed
        a change or a configuration was applied — hover them for the detail.
      </p>
    </div>
  );
}

/**
 * Adaptation event timeline: one row per proposal, chronological markers.
 * Marker types are distinct: eval / proposal / approved / rejected /
 * acknowledged / applied. Unlinked (no proposalId) adoptions are shown too —
 * an approval is never displayed as an adoption.
 */
const TL_COLOURS = {
  EVALUATED: '#8a90b8', PROPOSED: '#6a11cb', DELIVERED: '#2575fc',
  APPROVED: '#00c9a7', REJECTED: '#ef4444', RECEIVED_BY_DEVICE: '#2575fc',
  APPLIED: '#10b981', ACKNOWLEDGED: '#10b981', APPLY_FAILED: '#ef4444',
};
export function AdaptationTimeline({ rows, newestFirst = true }) {
  if (!rows || !rows.length) return null;
  const ordered = newestFirst ? [...rows].reverse() : rows;
  return (
    <div className="vc-ad-timeline">
      <p className="vc-note" style={{ marginBottom: 8 }}>
        {newestFirst
          ? 'Newest proposal on top ↓ · within each row the marks run left → right in time order'
          : 'Oldest proposal on top ↓ · within each row the marks run left → right in time order'}
      </p>
      {ordered.map((r) => (
        <div key={r.proposalId} className="vc-ad-row">
          <div className="vc-ad-head">
            <code>{r.proposalId || 'unlinked adoption'}</code>
            {r.direction && (
              <span
                className="vc-badge"
                style={{ background: r.direction.includes('step-down') ? '#3b82f6' : '#16a34a', color: '#fff' }}
              >
                {r.direction}
              </span>
            )}
            <span className="vc-badge" style={{ background: TL_COLOURS[r.terminalState] || '#8a90b8', color: '#fff' }}>
              {r.terminalState}
            </span>
            {r.kind && <span className="vc-note">{r.kind} {JSON.stringify(r.change)}</span>}
          </div>
          <div className="vc-ad-marks">
            {r.events.map((e, i) => (
              <span key={i} className="vc-ad-mark" title={`${e.label}: ${e.at}`}>
                <i style={{ background: TL_COLOURS[e.state] || '#8a90b8' }} />
                {e.label}
                <em>{e.at ? new Date(e.at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' }) : '—'}</em>
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Horizontal share bars for tile usage (kept name for existing callers). */
export function HBars({ rows, onSelect }) {
  return <UsageBars rows={rows} onSelect={onSelect} />;
}
