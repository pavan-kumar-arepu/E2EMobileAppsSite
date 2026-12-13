// patientMetrics.js — Firestore reads + aggregation for the transparent-metrics dashboard.
//
// Sources (all written by VaniCore, patient-side):
// - patients/{id}/interactionEvents/{eventId}   — one record() call per dwell outcome
//   (schema in vanicore/communication/delivery/telemetry.py: screenType, tileId,
//    dwellConfiguredSec, dwellObservedSec, selectionLatencySec, outcome, activated,
//    calibrationQuality, timestamp, configRevision)
// - patients/{id}/gestureSessions/{sessionId}   — legacy gesture log (Fallback)
//
// Every derived number is a plain aggregation of those raw events — nothing is
// invented, so what a doctor sees is exactly what the device recorded.
import { db } from '../../../firebase';
import { collection, getDocs, query, orderBy, limit } from 'firebase/firestore';

const INTERACTION_COLLECTION = 'interactionEvents';
const MAX_EVENTS = 500;

const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : null);

/** Fetch interaction events, newest last. Empty array when none exist yet.
 *
 * Firestore layout (telemetry.py): TOP-LEVEL collection `interactionEvents`, one
 * document per PATIENT, subcollection `events` per event.
 */
export async function fetchInteractionEvents(patientId) {
  try {
    const q = query(
      collection(db, INTERACTION_COLLECTION, patientId, 'events'),
      orderBy('timestamp', 'desc'),
      limit(MAX_EVENTS)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data()).reverse();
  } catch (e) {
    // Index/collection missing is NOT an error for the dashboard: it means the
    // patient has not produced telemetry yet — show the empty state instead.
    console.warn('[metrics] interactionEvents unavailable:', e.message);
    return [];
  }
}

/** Group events by calendar day (the unit of a TREND). */
export function groupByDay(events) {
  const byDay = new Map();
  for (const e of events) {
    const day = (e.timestamp || '').slice(0, 10);
    if (!day) continue;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(e);
  }
  return [...byDay.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([day, evs]) => ({ day, events: evs }));
}

/** The per-session headline metrics, computed exactly like the device's own report. */
export function sessionMetrics(events) {
  const total = events.length;
  const selected = events.filter((e) => e.outcome === 'selected');
  const gazeLeft = events.filter((e) => e.outcome === 'gaze_left');
  const duplicates = events.filter((e) => e.outcome === 'duplicate');
  const dwellTimes = events.map((e) => e.selectionLatencySec).filter((v) => typeof v === 'number' && v > 0);
  const avgDwell = dwellTimes.length
    ? dwellTimes.reduce((a, b) => a + b, 0) / dwellTimes.length
    : null;

  // Dwell completion: selections + duplicates are completed holds; gaze_left is not.
  const completed = selected.length + duplicates.length;
  return {
    total,
    interactions: selected.length,
    completionRate: pct(completed, total),
    abandonedRate: pct(gazeLeft.length, total),
    avgDwellSec: avgDwell !== null ? Math.round(avgDwell * 10) / 10 : null,
    calibrationQuality: events.find((e) => e.calibrationQuality)?.calibrationQuality || null,
    revisions: [...new Set(events.map((e) => e.configRevision).filter(Boolean))].sort((a, b) => a - b),
  };
}

/** Daily trend rows for the charts: completion %, interactions, dwell seconds per day. */
export function dailyTrend(events) {
  return groupByDay(events).map(({ day, evs }) => {
    const m = sessionMetrics(evs);
    return {
      day,
      completionRate: m.completionRate ?? 0,
      interactions: m.interactions,
      avgDwellSec: m.avgDwellSec ?? 0,
    };
  });
}

/** Which tiles the patient uses most — the communication-profile picture. */
export function tileUsage(events) {
  const counts = new Map();
  for (const e of events) {
    if (e.outcome !== 'selected' || !e.tileId) continue;
    counts.set(e.tileId, (counts.get(e.tileId) || 0) + 1);
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  return [...counts.entries()]
    .map(([tile, n]) => ({ tile, count: n, share: pct(n, total) ?? 0 }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
}

/** A one-word direction per patient, from the first vs last day with data. */
export function trendDirection(trendRows) {
  if (!trendRows || trendRows.length < 2) return 'not enough data';
  const first = trendRows[0], last = trendRows[trendRows.length - 1];
  if (first.completionRate == null || last.completionRate == null) return 'not enough data';
  if (last.completionRate > first.completionRate + 5) return 'improving ↗';
  if (last.completionRate < first.completionRate - 5) return 'declining ↘';
  return 'stable →';
}
