import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Pencil, X } from 'lucide-react';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { useEventContext } from '../../hooks/useEventContext';
import { fetchActiveRubric } from '../../services/eventService';
import {
  adminEditEvaluation,
  fetchTeamHeadQueue,
} from '../../services/evaluationService';
import { RubricVersion, SubmissionRound, TeamHeadSubmissionItem } from '../../types/domain';
import {
  computeWeightedTotal,
  CriterionDraftValue,
  validateRubricDraft,
} from '../../utils/scoring';

type EditableEvalRow = {
  submission: TeamHeadSubmissionItem;
  evaluation: TeamHeadSubmissionItem['evaluations'][number];
};

export function AdminScoreEditor() {
  const { events } = useEventContext();
  const [eventId, setEventId] = useState('');
  const [round, setRound] = useState<SubmissionRound>('prelims');
  const [rubric, setRubric] = useState<RubricVersion | null>(null);
  const [rows, setRows] = useState<EditableEvalRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const [editing, setEditing] = useState<EditableEvalRow | null>(null);
  const [drafts, setDrafts] = useState<Record<string, CriterionDraftValue>>({});
  const [overallComment, setOverallComment] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const editModalRef = useRef<HTMLDivElement>(null);

  useBodyScrollLock(Boolean(editing));
  useDialogA11y({
    open: Boolean(editing),
    onClose: () => setEditing(null),
    disabled: saving,
    dialogRef: editModalRef,
  });

  useEffect(() => {
    if (!eventId && events.length > 0) setEventId(events[0].id);
  }, [events, eventId]);

  const loadData = useCallback(async () => {
    if (!eventId) return;
    setLoading(true);
    setMsg(null);
    try {
      const [rv, subs] = await Promise.all([
        fetchActiveRubric(eventId, round),
        fetchTeamHeadQueue(eventId, round),
      ]);
      setRubric(rv);
      const flattened: EditableEvalRow[] = [];
      for (const s of subs) {
        for (const ev of s.evaluations) {
          flattened.push({ submission: s, evaluation: ev });
        }
      }
      setRows(flattened);
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Failed loading evaluations', type: 'error' });
    } finally {
      setLoading(false);
    }
  }, [eventId, round]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openEditor = (row: EditableEvalRow) => {
    const initial: Record<string, CriterionDraftValue> = {};
    for (const sc of row.evaluation.scores) {
      initial[sc.criterion_id] = {
        score_numeric: sc.score_numeric,
        score_label: sc.score_label,
        comment: sc.comment ?? '',
      };
    }
    setDrafts(initial);
    setOverallComment(row.evaluation.overall_comment ?? '');
    setReason('');
    setEditing(row);
  };

  const criteria = rubric?.judging_criteria ?? [];

  const handleSave = async () => {
    if (!editing) return;
    const validationErr = validateRubricDraft(criteria, drafts);
    if (validationErr) {
      setMsg({ text: validationErr, type: 'error' });
      return;
    }
    if (reason.trim().length < 5) {
      setMsg({
        text: 'Please provide an administrative edit reason (minimum 5 characters).',
        type: 'error',
      });
      return;
    }

    setSaving(true);
    setMsg(null);
    try {
      const res = await adminEditEvaluation({
        evaluationId: editing.evaluation.evaluation_id,
        drafts,
        overallComment,
        reason,
      });
      setEditing(null);
      setMsg({
        text: `Evaluation updated to v${res.version_number} (Total: ${res.total_weighted_score}) and logged in audit trail.`,
        type: 'success',
      });
      await loadData();
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Failed editing score', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card">
      <div className="section-header">
        <div>
          <h2 style={{ fontSize: '17px' }}>Edit Scores (Administrator Audited Override)</h2>
          <p style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 400 }}>
            Every score edit creates a new evaluation version and preserves the original judge score
            in audit history.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <select
            aria-label="Select event for score editing"
            className="select"
            style={{ width: 'auto', minWidth: 0, maxWidth: '100%' }}
            value={eventId}
            onChange={(e) => setEventId(e.target.value)}
          >
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Select round for score editing"
            className="select"
            style={{ width: 'auto', minWidth: 0, maxWidth: '100%' }}
            value={round}
            onChange={(e) => setRound(e.target.value as SubmissionRound)}
          >
            <option value="prelims">Prelims Round</option>
            <option value="finals">Finals Round</option>
          </select>
        </div>
      </div>

      {msg && (
        <div
          className={`alert ${msg.type}`}
          role={msg.type === 'error' ? 'alert' : 'status'}
          aria-live={msg.type === 'error' ? 'assertive' : 'polite'}
        >
          {msg.text}
        </div>
      )}

      {loading ? (
        <div>Loading active evaluations...</div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Blind Code</th>
                <th>Participant</th>
                <th>Department</th>
                <th>Abstract Title</th>
                <th>Judge</th>
                {criteria.map((c) => (
                  <th key={c.id}>{c.name}</th>
                ))}
                <th>Total</th>
                <th>Version</th>
                <th>Edit</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.evaluation.evaluation_id}>
                  <td>
                    <code>{row.submission.blind_code}</code>
                  </td>
                  <td>{row.submission.participant_name}</td>
                  <td>{row.submission.department ?? '—'}</td>
                  <td>{row.submission.title}</td>
                  <td>{row.evaluation.judge_name}</td>
                  {criteria.map((c) => {
                    const m = row.evaluation.scores.find((s) => s.criterion_id === c.id);
                    return <td key={c.id}>{m?.score_label ?? m?.score_numeric ?? '—'}</td>;
                  })}
                  <td>
                    <strong>{row.evaluation.total_weighted_score}</strong>
                  </td>
                  <td>v{row.evaluation.version_number}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-sm btn-warning"
                      onClick={() => openEditor(row)}
                    >
                      <Pencil size={13} /> Edit Score
                    </button>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={criteria.length + 8} style={{ textAlign: 'center', padding: '18px' }}>
                    No submitted evaluations found for this event round.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {editing &&
        createPortal(
          <div
            className="modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-eval-modal-title"
            onClick={(e) => {
              if (e.target === e.currentTarget && !saving) setEditing(null);
            }}
          >
            <div
              className="modal-card"
              ref={editModalRef}
              tabIndex={-1}
              style={{ maxWidth: 'min(100%, 620px)' }}
            >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '10px',
                marginBottom: '12px',
              }}
            >
              <div>
                <h3 id="edit-eval-modal-title" style={{ fontSize: '17px' }}>
                  Edit Evaluation — {editing.submission.blind_code} ({editing.submission.participant_name})
                </h3>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  Judge: {editing.evaluation.judge_name} • Current Version: v
                  {editing.evaluation.version_number} • New Total:{' '}
                  <strong>{computeWeightedTotal(criteria, drafts)}</strong>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                aria-label="Close score editor modal"
                disabled={saving}
                onClick={() => setEditing(null)}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '14px' }}>
              {criteria.map((c) => {
                const cur = drafts[c.id];
                const inputId = `admin-edit-crit-${c.id}`;
                return (
                  <div
                    key={c.id}
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: '6px',
                      padding: '10px',
                    }}
                  >
                    <label
                      className="field-label"
                      htmlFor={c.criterion_type !== 'binary_decision' ? inputId : undefined}
                    >
                      {c.name} (Weight ×{c.weight})
                    </label>
                    {c.criterion_type === 'binary_decision' ? (
                      <div className="score-buttons-binary" role="group" aria-label={c.name}>
                        {(['Accept', 'Reject'] as const).map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            aria-pressed={cur?.score_label === opt}
                            className={`score-btn ${cur?.score_label === opt ? 'active' : ''}`}
                            onClick={() =>
                              setDrafts((p) => ({
                                ...p,
                                [c.id]: { ...p[c.id], score_label: opt },
                              }))
                            }
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <input
                        id={inputId}
                        type="number"
                        className="input"
                        min={c.min_score}
                        max={c.max_score}
                        step="0.5"
                        value={cur?.score_numeric ?? ''}
                        onChange={(e) =>
                          setDrafts((p) => ({
                            ...p,
                            [c.id]: {
                              ...p[c.id],
                              score_numeric: e.target.value === '' ? null : Number(e.target.value),
                            },
                          }))
                        }
                      />
                    )}
                  </div>
                );
              })}

              <div>
                <label className="field-label" htmlFor="admin-edit-overall-feedback">
                  Overall Feedback
                </label>
                <textarea
                  id="admin-edit-overall-feedback"
                  className="textarea"
                  rows={2}
                  value={overallComment}
                  onChange={(e) => setOverallComment(e.target.value)}
                />
              </div>

              <div>
                <label className="field-label" htmlFor="admin-edit-reason">
                  Mandatory Administrative Edit Reason *
                </label>
                <textarea
                  id="admin-edit-reason"
                  className="textarea"
                  rows={2}
                  placeholder="Document why this evaluation score is being corrected..."
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap' }}>
              <button type="button" className="btn" onClick={() => setEditing(null)} disabled={saving}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-warning"
                disabled={saving}
                onClick={handleSave}
              >
                {saving ? 'Saving Version...' : 'Save Audited Score Edit'}
              </button>
            </div>
          </div>
        </div>,
          document.body,
        )}
    </div>
  );
}

