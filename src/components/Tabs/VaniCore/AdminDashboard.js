// src/components/Tabs/VaniCore/AdminDashboard.js
import React, { useState } from 'react';
import { BUILDS } from './VaniCoreConfig';
import GestureThresholdViewer from './GestureThresholdViewer';

const exportCSV = (filename, rows) => {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const escape = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const csv = [headers.join(','), ...rows.map((r) => headers.map((h) => escape(r[h])).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
};

const SECTIONS = ['Overview', 'Patients', 'Thresholds', 'Registrations', 'Feedback'];
// Sections to show when AdminDashboard renders inside the unified Research Dashboard.
// Registration/Feedback are hidden for now (decided 2026-12-26); pass `visibleSections`
// to override.
const DEFAULT_VISIBLE_SECTIONS = ['Overview', 'Patients', 'Thresholds'];

const STATUS_BADGE = {
  active:   { cls: 'badge-green', label: 'Active' },
  inactive: { cls: 'badge-gray',  label: 'Inactive' },
  pending:  { cls: 'badge-blue',  label: 'Pending' },
};

const GESTURE_ICONS = {
  LEFT:        '👁️←',
  RIGHT:       '👁️→',
  BLINK:       '😑',
  DOUBLE_BLINK:'😤',
  WINK_LEFT:   '😉',
  WINK_RIGHT:  '🙃',
  MOUTH_OPEN:  '👄',
  HEAD_LEFT:   '↩️',
  HEAD_RIGHT:  '↪️',
};

const fmtTs = (ts) => {
  if (!ts) return '—';
  try {
    const d = ts?.toDate ? ts.toDate() : new Date(ts);
    return isNaN(d) ? String(ts) : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  } catch { return String(ts); }
};

const PatientRow = ({ pat, idx }) => {
  const [open, setOpen] = useState(false);
  const statusCfg = STATUS_BADGE[pat.status] || STATUS_BADGE.pending;
  return (
    <>
      <tr
        className={'vc-pat-row' + (open ? ' vc-pat-row-open' : '')}
        onClick={() => setOpen(o => !o)}
        title="Click to expand patient details"
        style={{ cursor: 'pointer' }}
      >
        <td><strong>#{idx + 1}</strong></td>
        <td>
          <div className="vc-pat-name">{pat.patient_name || '—'}
            {pat._hasSessions
              ? <span className="vc-badge badge-green" style={{ marginLeft: 6 }} title="Has gaze-board sessions (study patient)">📊 Study</span>
              : <span className="vc-badge badge-gray" style={{ marginLeft: 6 }} title="Registration only — no gaze-board sessions">legacy</span>}
          </div>
          <div className="vc-pat-id">{pat.patient_id || pat._fsId}</div>
        </td>
        <td>
          <span className={'vc-badge ' + statusCfg.cls}>{statusCfg.label}</span>
        </td>
        <td>{pat.device_id || '—'}</td>
        <td>{pat.current_stage || '—'}</td>
        <td>
          <span className={'vc-badge ' + (pat.device_pairing?.paired_devices?.qr_code_generated ? 'badge-green' : 'badge-gray')}>
            {pat.device_pairing?.paired_devices?.qr_code_generated ? '✅ Paired' : '⏳ Unpaired'}
          </span>
        </td>
        <td><strong>{pat._gestureCount ?? '—'}</strong></td>
        <td style={{ fontSize: '.78rem' }}>{fmtTs(pat.created_at)}</td>
        <td className="vc-pat-expand-btn">{open ? '▲' : '▼'}</td>
      </tr>
      {open && (
        <tr className="vc-pat-detail-row">
          <td colSpan={10}>
            <div className="vc-pat-detail">
              <div className="vc-pat-detail-col">
                <div className="vc-pat-detail-heading">🤚 Recent Gesture Events</div>
                {(pat._recentGestures || []).length === 0
                  ? <p className="vc-pat-detail-empty">No gesture data yet.</p>
                  : (pat._recentGestures || []).slice(0, 5).map((g, i) => (
                    <div key={i} className="vc-pat-gesture-row">
                      <span className="vc-pat-gesture-icon">{GESTURE_ICONS[g.gesture] || '🤖'}</span>
                      <span className="vc-pat-gesture-name">{g.gesture}</span>
                      <span className="vc-pat-gesture-conf">conf: {g.confidence ?? '—'}</span>
                      <span className="vc-pat-gesture-ts">{fmtTs(g.timestamp)}</span>
                    </div>
                  ))}
              </div>
              <div className="vc-pat-detail-col">
                <div className="vc-pat-detail-heading">📟 Device &amp; Stage Info</div>
                <div className="vc-pat-info-grid">
                  <div className="vc-pat-info-row"><span>Device ID</span><strong>{pat.device_id || '—'}</strong></div>
                  <div className="vc-pat-info-row"><span>Stage</span><strong>{pat.current_stage || '—'}</strong></div>
                  <div className="vc-pat-info-row"><span>QR Paired</span><strong>{pat.device_pairing?.paired_devices?.qr_code_generated ? 'Yes' : 'No'}</strong></div>
                  <div className="vc-pat-info-row"><span>Created</span><strong>{fmtTs(pat.created_at)}</strong></div>
                </div>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
};

const AdminDashboard = ({ feedback, downloads, patients = [], pilotRegistrations = [], onApproveFeedback, onDismissFeedback, visibleSections = DEFAULT_VISIBLE_SECTIONS, embedded = false }) => {
  const [section, setSection] = useState(visibleSections[0] || 'Overview');
  const [thresholdPatient, setThresholdPatient] = useState('');

  const totalDownloads =
    BUILDS.reduce((sum, b) => sum + b.baseDownloads, 0) +
    BUILDS.reduce((sum, b) => sum + (downloads[b.id] || 0), 0);

  const approvedFeedback = feedback.filter((f) => f.approved);
  const pendingFeedback = feedback.filter((f) => !f.approved);
  const activePatients = patients.filter(p => p.status === 'active');
  const pairedPatients = patients.filter(p => p.device_pairing?.paired_devices?.qr_code_generated);
  const studyPatients = patients.filter(p => p._hasSessions);
  const [patFilter, setPatFilter] = useState('study');   // study | all
  // 'Study' is the default view: the 60 patient docs include legacy registration-era
  // entries with no sessions; the cohort with gaze-board sessions is the real study set.
  const shownPatients = patFilter === 'study' ? studyPatients : patients;

  return (
    <section className={'vc-section vc-admin' + (embedded ? ' vc-admin-embedded' : '')}>
      <div className="vc-admin-header">
        <h2 className="vc-section-title">
          <span className="vc-title-icon">👥</span> {embedded ? 'Patients & Registrations' : 'Admin Dashboard'}
        </h2>
        <p className="vc-section-sub">
          {embedded
            ? 'Live patient & registration data (Firestore) — overview, patient list, gesture thresholds'
            : 'Live patient data · Community feedback'}
        </p>
      </div>

      <div className="vc-admin-nav">
        {SECTIONS.filter((s) => visibleSections.includes(s)).map((s) => (
          <button
            key={s}
            className={'vc-admin-nav-btn ' + (section === s ? 'active' : '')}
            onClick={() => setSection(s)}
          >
            {s}
            {s === 'Feedback' && pendingFeedback.length > 0 && (
              <span className="vc-badge-dot">{pendingFeedback.length}</span>
            )}
            {s === 'Patients' && patients.length > 0 && (
              <span className="vc-badge-dot vc-badge-dot-green" title={`${studyPatients.length} study / ${patients.length} total`}>{studyPatients.length}</span>
            )}
            {s === 'Thresholds' && patients.length > 0 && (
              <span className="vc-badge-dot vc-badge-dot-green">{patients.length}</span>
            )}
          </button>
        ))}
      </div>

      {/* Overview */}
      {section === 'Overview' && (
        <div className="vc-grid-3">
          <div className="vc-stat-card">
            <div className="vc-stat-num">{studyPatients.length}</div>
            <div className="vc-stat-label">Study Patients (gaze-board sessions)</div>
          </div>
          <div className="vc-stat-card">
            <div className="vc-stat-num">{patients.length}</div>
            <div className="vc-stat-label">Total Patients Registered</div>
          </div>
          <div className="vc-stat-card">
            <div className="vc-stat-num">{activePatients.length}</div>
            <div className="vc-stat-label">Active Patients</div>
          </div>
          <div className="vc-stat-card">
            <div className="vc-stat-num">{pairedPatients.length}</div>
            <div className="vc-stat-label">Devices Paired</div>
          </div>
          <div className="vc-stat-card">
            <div className="vc-stat-num">{totalDownloads}</div>
            <div className="vc-stat-label">Total Downloads</div>
          </div>
          {visibleSections.includes('Feedback') && (
            <div className="vc-stat-card vc-stat-pending">
              <div className="vc-stat-num">{pendingFeedback.length}</div>
              <div className="vc-stat-label">Feedback Pending Review</div>
            </div>
          )}
        </div>
      )}

      {/* Patients */}
      {section === 'Patients' && (
        <div>
          <div className="vc-admin-section-bar">
            <p className="vc-firebase-note">
              📡 Live — Firestore <code>patients</code> · <code>gestures/&#123;id&#125;/events</code> · <code>notifications/&#123;id&#125;/pending</code>. Click a row to expand.
            </p>
            {patients.length > 0 && (
              <div className="vc-pat-filter" style={{ display: 'flex', gap: 6, alignItems: 'center', marginLeft: 'auto' }}>
                <button
                  className={`vc-btn-sm ${patFilter === 'study' ? 'vc-btn-primary' : 'vc-btn-outline'}`}
                  onClick={() => setPatFilter('study')}
                >Study ({studyPatients.length})</button>
                <button
                  className={`vc-btn-sm ${patFilter === 'all' ? 'vc-btn-primary' : 'vc-btn-outline'}`}
                  onClick={() => setPatFilter('all')}
                >All ({patients.length})</button>
              </div>
            )}
            {patients.length > 0 && (
              <button
                className="vc-btn-outline vc-btn-sm"
                onClick={() => exportCSV('vani-patients.csv', shownPatients.map(p => ({
                  PatientID:    p.patient_id || p._fsId,
                  Name:         p.patient_name || '',
                  Status:       p.status || '',
                  StudyPatient: p._hasSessions ? 'Yes' : 'No',
                  DeviceID:     p.device_id || '',
                  Stage:        p.current_stage || '',
                  QRPaired:     p.device_pairing?.paired_devices?.qr_code_generated ? 'Yes' : 'No',
                  GestureCount: p._gestureCount || 0,
                  CreatedAt:    p.created_at ? String(p.created_at) : '',
                })))}
              >
                ⬇️ Export Patients CSV
              </button>
            )}
          </div>
          {patients.length === 0 ? (
            <div className="vc-empty">No patients found in Firestore yet.</div>
          ) : (
            <div className="vc-table-wrap">
              <table className="vc-table vc-pat-table">
                <thead>
                  <tr>
                    <th>#</th><th>Patient</th><th>Status</th><th>Device ID</th>
                    <th>Stage</th><th>Pairing</th><th>Gestures</th>
                    <th>Created</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {shownPatients.map((pat, i) => (
                    <PatientRow key={pat._fsId || i} pat={pat} idx={i} />
                  ))}
                  {shownPatients.length === 0 && (
                    <tr><td colSpan={9} className="vc-empty">
                      {patFilter === 'study' ? 'No study patients yet — try “All” to see legacy registrations.' : 'No patients found.'}
                    </td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Thresholds */}
      {section === 'Registrations' && (
        <div>
          <div className="vc-admin-section-bar">
            <p className="vc-firebase-note">
              📡 Live — Firestore <code>pilotRegistrations</code>. Review consent and registration details.
            </p>
            {pilotRegistrations.length > 0 && (
              <button
                className="vc-btn-outline vc-btn-sm"
                onClick={() => exportCSV('pilot-registrations.csv', pilotRegistrations.map((p) => ({
                  RegistrationID: p._fsId,
                  FullName: p.fullName || p.alias || '',
                  Email: p.email || '',
                  Country: p.country || '',
                  Relationship: p.relationshipToParticipant || '',
                  Condition: p.condition || '',
                  AgeGroup: p.ageGroup || '',
                  PilotGoals: p.pilotGoals || '',
                  Consent1: p.consent1 ? 'Yes' : 'No',
                  Consent2: p.consent2 ? 'Yes' : 'No',
                  Consent3: p.consent3 ? 'Yes' : 'No',
                  SubmittedAt: p.submittedAt ? String(p.submittedAt) : '',
                }))) }
              >
                ⬇️ Export Registrations CSV
              </button>
            )}
          </div>
          {pilotRegistrations.length === 0 ? (
            <div className="vc-empty">No pilot registrations found yet.</div>
          ) : (
            <div className="vc-table-wrap">
              <table className="vc-table vc-admin-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Full Name</th>
                    <th>Email</th>
                    <th>Country</th>
                    <th>Condition</th>
                    <th>Age Group</th>
                    <th>Consent 1</th>
                    <th>Consent 2</th>
                    <th>Consent 3</th>
                    <th>Submitted</th>
                  </tr>
                </thead>
                <tbody>
                  {pilotRegistrations.map((reg, idx) => (
                    <tr key={reg._fsId || idx}>
                      <td>{idx + 1}</td>
                      <td>{reg.fullName || reg.alias || '—'}</td>
                      <td>{reg.email || '—'}</td>
                      <td>{reg.country || '—'}</td>
                      <td>{reg.condition || '—'}</td>
                      <td>{reg.ageGroup || '—'}</td>
                      <td>{reg.consent1 ? '✅' : '❌'}</td>
                      <td>{reg.consent2 ? '✅' : '❌'}</td>
                      <td>{reg.consent3 ? '✅' : '❌'}</td>
                      <td>{fmtTs(reg.submittedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {section === 'Thresholds' && (
        <div>
          <div className="vc-wip-banner">
            <span className="vc-wip-icon">🚧</span>
            <div>
              <div className="vc-wip-title">Under Construction</div>
              <div className="vc-wip-sub">Soon all patients' calibrated thresholds will be visible here in one view — no patient selection needed.</div>
            </div>
          </div>
          <p className="vc-firebase-note">
            📡 Read-only gesture thresholds from Firestore <code>patients/&#123;id&#125;/thresholdValues/latest</code>
          </p>
          {patients.length === 0 ? (
            <div className="vc-empty">No patients found in Firestore yet.</div>
          ) : (
            <>
              <div style={{ marginBottom: 16 }}>
                <label className="vc-input-label" style={{ marginRight: 10 }}>Select Patient:</label>
                <select
                  className="vc-select"
                  value={thresholdPatient}
                  onChange={e => setThresholdPatient(e.target.value)}
                >
                  <option value="">— choose a patient —</option>
                  {patients.map(p => (
                    <option key={p._fsId} value={p.patient_id || p._fsId}>
                      {p.patient_name || p.patient_id || p._fsId}
                    </option>
                  ))}
                </select>
              </div>
              {thresholdPatient
                ? <GestureThresholdViewer patientId={thresholdPatient} />
                : <div className="vc-empty">Select a patient above to view their gesture thresholds.</div>
              }
            </>
          )}
        </div>
      )}

      {/* Feedback */}
      {section === 'Feedback' && (
        <div className="vc-feedback-admin">
          {pendingFeedback.length > 0 && (
            <div>
              <h3 className="vc-sub-heading">Pending Review ({pendingFeedback.length})</h3>
              <div className="vc-feedback-list">
                {pendingFeedback.map((f) => (
                  <div key={f.id} className="vc-feedback-card vc-feedback-pending">
                    <div className="vc-feedback-meta">
                      <strong>{f.alias || 'Anonymous'}</strong>
                      <span>{f.date}</span>
                      <span>{'★'.repeat(f.rating)}{'☆'.repeat(5 - f.rating)}</span>
                    </div>
                    <p>{f.message}</p>
                    <div className="vc-feedback-actions">
                      <button className="vc-btn-sm vc-btn-green" onClick={() => onApproveFeedback(f.id)}>Approve</button>
                      <button className="vc-btn-sm vc-btn-red" onClick={() => onDismissFeedback(f.id)}>Dismiss</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          <h3 className="vc-sub-heading">Approved Feedback ({approvedFeedback.length})</h3>
          {approvedFeedback.length === 0 ? (
            <div className="vc-empty">No approved feedback yet.</div>
          ) : (
            <>
              <div style={{ marginBottom: 12, textAlign: 'right' }}>
                <button
                  className="vc-btn-outline vc-btn-sm"
                  onClick={() => exportCSV('vani-feedback.csv', approvedFeedback.map(f => ({
                    Alias: f.alias || 'Anonymous', Rating: f.rating, Message: f.message, Date: f.date,
                  })))}
                >
                  ⬇️ Export Feedback CSV
                </button>
              </div>
              <div className="vc-feedback-list">
                {approvedFeedback.map((f) => (
                  <div key={f.id} className="vc-feedback-card">
                    <div className="vc-feedback-meta">
                      <strong>{f.alias || 'Anonymous'}</strong>
                      <span>{f.date}</span>
                      <span>{'★'.repeat(f.rating)}{'☆'.repeat(5 - f.rating)}</span>
                    </div>
                    <p>{f.message}</p>
                    <div className="vc-feedback-actions">
                      <button className="vc-btn-sm vc-btn-red" onClick={() => onDismissFeedback(f.id)}>Remove</button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
};

export default AdminDashboard;
