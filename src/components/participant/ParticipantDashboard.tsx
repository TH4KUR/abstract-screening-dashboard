import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Award, Calendar, X } from 'lucide-react';
import { toParticipantFacingStatus } from '../../config/constants';
import { isVideoSubmissionType } from '../../config/fileTypes';
import { useAuth } from '../../hooks/useAuth';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { useEventContext } from '../../hooks/useEventContext';
import { fetchMySubmissions, ParticipantSubmissionView } from '../../services/submissionService';
import { EventRegistration, EventRecord } from '../../types/domain';
import { StatusBadge } from '../common/StatusBadge';
import { DriveEmbedViewer } from '../screening/DriveEmbedViewer';
import { FinalSubmissionWizard } from './FinalSubmissionWizard';
import { SubmissionReceiptCard } from './SubmissionReceiptCard';

export function ParticipantDashboard() {
  const { profile, registrations } = useAuth();
  const { events } = useEventContext();
  const [submissions, setSubmissions] = useState<ParticipantSubmissionView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewingSubmission, setViewingSubmission] = useState<ParticipantSubmissionView | null>(null);
  const [viewingSlot, setViewingSlot] = useState<string>('primary');
  const viewerModalRef = useRef<HTMLDivElement>(null);

  const openSubmissionViewer = (
    sub: ParticipantSubmissionView,
    slotKey = 'primary',
  ) => {
    setViewingSubmission(sub);
    setViewingSlot(slotKey);
  };

  useBodyScrollLock(Boolean(viewingSubmission));
  useDialogA11y({
    open: Boolean(viewingSubmission),
    onClose: () => setViewingSubmission(null),
    dialogRef: viewerModalRef,
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchMySubmissions();
      setSubmissions(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load submissions');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const eventMap = new Map<string, EventRecord>(events.map((e) => [e.id, e]));

  const findRoundSubmission = (eventId: string, round: 'prelims' | 'finals') =>
    submissions.find((s) => s.event_id === eventId && s.submission_round === round);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div className="card">
        <div className="section-header">
          <div>
            <h1 style={{ fontSize: 'clamp(1.1rem, 1rem + 0.45vw, 1.28rem)' }}>Delegate Dashboard</h1>
            <p style={{ fontSize: '13px', color: 'var(--text-muted)', fontWeight: 400 }}>
              Welcome, <strong>{profile?.full_name}</strong> ({profile?.email})
            </p>
          </div>
          <span className="status-badge info">
            {registrations.length} Registered Event{registrations.length === 1 ? '' : 's'}
          </span>
        </div>

        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        {loading ? (
          <div
            style={{
              minHeight: '240px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '10px',
              color: 'var(--text-muted)',
            }}
          >
            <div className="spinner" style={{ width: '22px', height: '22px' }} />
            <span>Loading your registered events and submission statuses...</span>
          </div>
        ) : registrations.length === 0 ? (
          <div className="alert info">
            You do not have active delegate event registrations under this account. Use the top
            navigation if you are signed in as a Judge, Team Head, or Administrator.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            {registrations
              .map((reg: EventRegistration) => ({
                reg,
                ev: eventMap.get(reg.event_id) ?? reg.events,
              }))
              .filter(
                (item): item is { reg: EventRegistration; ev: EventRecord } => Boolean(item.ev),
              )
              .map(({ reg, ev }, evIdx) => {
                const prelimSub = findRoundSubmission(ev.id, 'prelims');
                const prelimLocked =
                  prelimSub &&
                  ['final', 'under_evaluation', 'evaluation_completed', 'archived'].includes(
                    prelimSub.status,
                  );
                const prelimShortlistPublished = Boolean(reg.is_finalist && reg.finalist_published);
                const finalsSub = findRoundSubmission(ev.id, 'finals');
                const finalsLocked =
                  finalsSub &&
                  ['final', 'under_evaluation', 'evaluation_completed', 'archived'].includes(
                    finalsSub.status,
                  );

                return (
                  <div
                    key={reg.id}
                    className={
                      evIdx % 2 === 1
                        ? 'participant-event-card is-alt'
                        : 'participant-event-card'
                    }
                  >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      flexWrap: 'wrap',
                      gap: '10px',
                      borderBottom: '1px solid var(--border)',
                      paddingBottom: '12px',
                    }}
                  >
                    <div>
                      <h2 style={{ fontSize: '18px', fontWeight: 700 }}>{ev.name}</h2>
                      {ev.description && (
                        <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '4px' }}>
                          {ev.description}
                        </p>
                      )}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '12px',
                          fontSize: '12px',
                          color: 'var(--text-muted)',
                          marginTop: '6px',
                          flexWrap: 'wrap',
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <Calendar size={13} />
                          Deadline: {new Date(ev.submission_deadline).toLocaleString()}
                        </span>
                        {ev.round_mode === 'prelims_and_finals' && prelimShortlistPublished && (
                          <span className="status-badge completed">
                            <Award size={12} /> Shortlisted Finalist
                          </span>
                        )}
                        {reg.team_name && (
                          <span className="status-badge info">
                            Team: {reg.team_name}
                            {reg.team_members && reg.team_members.length > 0
                              ? ` (${reg.team_members.map((m) => m.full_name).filter(Boolean).join(', ')})`
                              : ''}
                          </span>
                        )}
                      </div>
                    </div>

                    <StatusBadge
                      status={toParticipantFacingStatus(
                        prelimSub?.status ?? 'not_submitted',
                        prelimShortlistPublished,
                      )}
                    />
                  </div>

                  {/* Prelims / Main Round */}
                  {prelimLocked && prelimSub ? (
                    <SubmissionReceiptCard
                      event={ev}
                      submission={prelimSub}
                      isShortlistPublished={prelimShortlistPublished}
                      onOpenViewer={openSubmissionViewer}
                      onUploaded={loadData}
                    />
                  ) : (
                    <FinalSubmissionWizard
                      event={ev}
                      submissionRound="prelims"
                      defaultDepartment={prelimSub?.department ?? profile?.department}
                      reopenedNotice={
                        prelimSub?.status === 'administratively_reopened'
                          ? prelimSub.reopen_reason
                          : null
                      }
                      onSuccess={loadData}
                    />
                  )}

                  {/* Finals Round (Only unlocked once Admin publishes Shortlist!) */}
                  {ev.round_mode === 'prelims_and_finals' && (
                    <div
                      style={{
                        marginTop: '18px',
                        paddingTop: '16px',
                        borderTop: '2px dashed var(--border)',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: '8px',
                        }}
                      >
                        <h3 style={{ fontSize: '15px', fontWeight: 700 }}>
                          Finals Round Submission
                        </h3>
                        {prelimShortlistPublished ? (
                          <StatusBadge
                            status={toParticipantFacingStatus(finalsSub?.status ?? 'not_submitted', false)}
                          />
                        ) : (
                          <span className="status-badge neutral">Finalists Only</span>
                        )}
                      </div>

                      {!prelimShortlistPublished ? (
                        <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '8px' }}>
                          Finals submission is unlocked exclusively for participants shortlisted after
                          preliminary judging.
                        </p>
                      ) : !ev.finals_submission_open ? (
                        <div className="alert info" style={{ marginTop: '10px' }}>
                          Congratulations on being shortlisted as a finalist! The Finals submission
                          window is not open yet—check back when the organizers open Finals.
                        </div>
                      ) : finalsLocked && finalsSub ? (
                        <SubmissionReceiptCard
                          event={ev}
                          submission={finalsSub}
                          isShortlistPublished={false}
                          onOpenViewer={openSubmissionViewer}
                          onUploaded={loadData}
                        />
                      ) : (
                        <FinalSubmissionWizard
                          event={ev}
                          submissionRound="finals"
                          defaultDepartment={finalsSub?.department ?? prelimSub?.department ?? profile?.department}
                          reopenedNotice={
                            finalsSub?.status === 'administratively_reopened'
                              ? finalsSub.reopen_reason
                              : null
                          }
                          onSuccess={loadData}
                        />
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Read-Only Submitted Document / Video Viewer Modal */}
      {viewingSubmission &&
        createPortal(
          <div
            className="modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="participant-preview-title"
            onClick={(e) => {
              if (e.target === e.currentTarget) setViewingSubmission(null);
            }}
          >
            <div className="modal-card" ref={viewerModalRef} tabIndex={-1} style={{ maxWidth: 'min(100%, 920px)' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '10px',
                  flexWrap: 'wrap',
                  marginBottom: '12px',
                }}
              >
                <div>
                  <h3 id="participant-preview-title" style={{ fontSize: '17px' }}>
                    {viewingSubmission.title}
                  </h3>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                    Read-Only Submission Preview • Receipt:{' '}
                    <code>REC-{viewingSubmission.id.slice(0, 8).toUpperCase()}</code>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label="Close submission preview"
                  onClick={() => setViewingSubmission(null)}
                >
                  <X size={16} aria-hidden="true" /> Close
                </button>
              </div>
              {(() => {
                const primaryFile = viewingSubmission.submission_files?.find(
                  (f) => f.is_current && f.file_slot !== 'extra',
                );
                const extraFiles =
                  viewingSubmission.submission_files?.filter(
                    (f) => f.is_current && f.file_slot === 'extra',
                  ) ?? [];
                const viewingEv = eventMap.get(viewingSubmission.event_id);
                const primaryIsVideo = isVideoSubmissionType(
                  viewingSubmission.submission_round === 'finals'
                    ? viewingEv?.finals_submission_type
                    : viewingEv?.submission_type,
                );
                const activeExtra = extraFiles.find(
                  (f) => (f.file_slot_key ?? f.id) === viewingSlot,
                );
                const activeExtraHeading = activeExtra?.slot_heading || 'Additional File';

                return (
                  <>
                    {extraFiles.length > 0 && (
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' }}>
                        <button
                          type="button"
                          className={`btn btn-sm ${!activeExtra ? 'btn-primary' : ''}`}
                          onClick={() => setViewingSlot('primary')}
                        >
                          Primary Submission
                        </button>
                        {extraFiles.map((ef) => {
                          const key = ef.file_slot_key ?? ef.id;
                          return (
                            <button
                              key={ef.id}
                              type="button"
                              className={`btn btn-sm ${viewingSlot === key ? 'btn-primary' : ''}`}
                              onClick={() => setViewingSlot(key)}
                            >
                              {ef.slot_heading || 'Additional File'}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <DriveEmbedViewer
                      previewUrl={
                        activeExtra
                          ? activeExtra.drive_preview_url ?? null
                          : viewingSubmission.drive_url ?? primaryFile?.drive_preview_url ?? null
                      }
                      fileId={activeExtra ? null : viewingSubmission.drive_file_id}
                      title={
                        activeExtra
                          ? `${viewingSubmission.title} — ${activeExtraHeading}`
                          : viewingSubmission.title
                      }
                      isVideo={!activeExtra && primaryIsVideo}
                    />
                  </>
                );
              })()}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

