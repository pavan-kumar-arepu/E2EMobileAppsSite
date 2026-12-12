// charts.js — dependency-free SVG charts (bar + line).
// The project has no chart library; adding one for four small charts is not worth
// the bundle cost. These render crisp SVG at any size with zero dependencies.
import React from 'react';

const W = 560, H = 180, PAD = 28;

/** Vertical bars, one per row of `data`; values 0..100 for percent metrics. */
export function BarChart({ data, labelKey = 'day', valueKey = 'completionRate', colour = '#2f7d5f', unit = '%' }) {
  if (!data || data.length === 0) return null;
  const max = Math.max(100, ...data.map((d) => d[valueKey] || 0));
  const n = data.length;
  const barW = Math.min(48, (W - PAD * 2) / Math.max(n, 1) - 6);
  const scale = (H - PAD * 2) / max;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', maxWidth: 640 }}>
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
          <g key={d[labelKey]}>
            <rect x={x} y={H - PAD - h} width={barW} height={h} rx="3" fill={colour} />
            <text x={x + barW / 2} y={H - 8} fontSize="9" fill="#555" textAnchor="middle">
              {d[labelKey].slice(5)}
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

/** A simple polyline for any numeric series (dwell seconds, etc.). */
export function LineChart({ data, labelKey = 'day', valueKey, colour = '#1f5fa8', unit = 's' }) {
  if (!data || data.length < 2) return null;
  const vals = data.map((d) => d[valueKey] || 0);
  const max = Math.max(...vals, 1);
  const min = Math.min(...vals, 0);
  const scale = (v) => (H - PAD * 2) * ((v - min) / (max - min || 1));
  const stepX = (W - PAD * 2) / (data.length - 1);
  const points = vals.map((v, i) => `${PAD + i * stepX},${H - PAD - scale(v)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', maxWidth: 640 }}>
      <polyline points={points} fill="none" stroke={colour} strokeWidth="2.5" />
      {vals.map((v, i) => (
        <g key={i}>
          <circle cx={PAD + i * stepX} cy={H - PAD - scale(v)} r="3.5" fill={colour} />
          <text x={PAD + i * stepX} y={H - 8} fontSize="9" fill="#555" textAnchor="middle">
            {data[i][labelKey].slice(5)}
          </text>
          <text x={PAD + i * stepX} y={H - PAD - scale(v) - 6} fontSize="9" fill="#333" textAnchor="middle">
            {v}{unit}
          </text>
        </g>
      ))}
    </svg>
  );
}

/** Horizontal share bars for tile usage (communication profile). */
export function UsageBars({ rows }) {
  if (!rows || rows.length === 0) return null;
  return (
    <div style={{ width: '100%', maxWidth: 640 }}>
      {rows.map((r) => (
        <div key={r.tile} style={{ marginBottom: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 2 }}>
            <span>{r.tile}</span><span>{r.share}%</span>
          </div>
          <div style={{ background: '#e8e8e8', borderRadius: 4, height: 10 }}>
            <div style={{ width: `${r.share}%`, background: '#7a4ea8', borderRadius: 4, height: 10 }} />
          </div>
        </div>
      ))}
    </div>
  );
}
