import { useState } from 'react';
import { Eye, Lock, Upload } from 'lucide-react';
import { FINAL_SUBMISSION_CONFIRMATION_MSG, toParticipantFacingStatus } from '../../config/constants';
import { isVideoSubmissionType, resolveEventExtraUploadSlots } from '../../config/fileTypes';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import { ParticipantSubmissionView, uploadLateExtraFiles } from '../../services/submissionService';
import { EventRecord, ExtraUploadSlotConfig } from '../../types/domain';
import { validateDocumentFileClient } from '../../utils/fileValidation';
import { StatusBadge } from '../common/StatusBadge';
import { ExtraUploadSlotInput } from './ExtraUploadSlotInput';

interface SubmissionReceiptCardProps {
  event: EventRecord;
  submission: ParticipantSubmissionView;
  isShortlistPublished?: boolean;
  onOpenViewer: (submission: ParticipantSubmissionView, slotKey?: string) => void;
  onUploaded?: () => void;
}

export function SubmissionReceiptCard({
  event,
  submission,
  isShortlistPublished = false,
  onOpenViewer,
  onUploaded,
}: SubmissionReceiptCardProps) {
  const online = useNetworkStatus();
  const [lateFilesMap, setLateFilesMap] = useState<Record<string, File | null>>({});
  const [uploadingSlotId, setUploadingSlotId] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);

  const extraFiles =
    submission.submission_files?.filter((f) => f.file_slot === 'extra' && f.is_current) ?? [];
  const uploadedKeys = new Set(extraFiles.map((f) => f.file_slot_key).filter(Boolean));
  const uploadedHeadings = new Set(
    extraFiles
      .map((f) => f.slot_heading?.trim().toLowerCase())
      .filter((h): h is string => Boolean(h)),
  );

  const remainingSlots = resolveEventExtraUploadSlots(event, submission.submission_round).filter(
    (slot) => !uploadedKeys.has(slot.id) && !uploadedHeadings.has(slot.heading.toLowerCase()),
  );

  const roundDeadline =
    submission.submission_round === 'finals' ? event.finals_deadline : event.submission_deadline;
  const deadlinePassed = roundDeadline ? Date.now() > new Date(roundDeadline).getTime() : false;
  const canUploadRemaining =
    remainingSlots.length > 0 &&
    event.status === 'active' &&
    submission.status !== 'archived' &&
    !deadlinePassed;

  const handleLateFileChange = (slot: ExtraUploadSlotConfig, file: File | null) => {
    setLateFilesMap((prev) => ({ ...prev, [slot.id]: file }));
    setUploadError(null);
    setUploadNotice(null);
    if (file) {
      const check = validateDocumentFileClient(
        file,
        slot.accepted_extensions,
        slot.max_file_size_bytes,
      );
      if (!check.valid) {
        setUploadError(check.error ?? `Invalid file for "${slot.heading}"`);
      }
    }
  };

  const handleLateUpload = async (slot: ExtraUploadSlotConfig) => {
    const file = lateFilesMap[slot.id];
    if (!file) return;
    const check = validateDocumentFileClient(
      file,
      slot.accepted_extensions,
      slot.max_file_size_bytes,
    );
    if (!check.valid) {
      setUploadError(check.error ?? `Invalid file for "${slot.heading}"`);
      return;
    }

    setUploadingSlotId(slot.id);
    setUploadError(null);
    setUploadNotice(null);
    try {
      await uploadLateExtraFiles({
        submissionId: submission.id,
        extraFiles: [{ slotKey: slot.id, file }],
      });
      setLateFilesMap((prev) => ({ ...prev, [slot.id]: null }));
      setUploadNotice(`Uploaded "${slot.heading}" successfully.`);
      onUploaded?.();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : `Failed uploading "${slot.heading}"`);
    } finally {
      setUploadingSlotId(null);
    }
  };

  return (
    <div
      style={{
        marginTop: '14px',
        padding: '16px',
        borderRadius: '8px',
        background: 'var(--success-card-bg)',
        color: 'var(--text)',
        border: '1px solid var(--success-border)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px',
          marginBottom: '10px',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            fontWeight: 700,
            color: 'var(--success-text)',
          }}
        >
          <Lock size={16} />
          <span>FINAL SUBMISSION RECEIVED</span>
        </div>
        <StatusBadge
          status={toParticipantFacingStatus(submission.status, isShortlistPublished)}
        />
      </div>

      <p style={{ fontSize: '13px', color: 'var(--success-text)', marginBottom: '12px' }}>
        {FINAL_SUBMISSION_CONFIRMATION_MSG}
      </p>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: '10px',
          fontSize: '13px',
          marginBottom: '14px',
        }}
      >
        <div>
          <strong>Event:</strong> {event.name} ({submission.submission_round})
        </div>
        <div>
          <strong>Abstract Title:</strong> {submission.title}
        </div>
        {submission.department && (
          <div>
            <strong>Department:</strong> {submission.department}
          </div>
        )}
        <div>
          <strong>Submission Receipt:</strong>{' '}
          <code>REC-{submission.id.slice(0, 8).toUpperCase()}</code>
        </div>
        <div>
          <strong>Submitted At:</strong>{' '}
          {submission.submitted_at ? new Date(submission.submitted_at).toLocaleString() : '—'}
        </div>
      </div>

      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onOpenViewer(submission, 'primary')}
        >
          <Eye size={15} />
          {isVideoSubmissionType(
            submission.submission_round === 'finals'
              ? event.finals_submission_type
              : event.submission_type,
          )
            ? 'View Submitted Video (Read-Only)'
            : 'View Submitted Abstract (Read-Only)'}
        </button>
        {extraFiles.map((ef) => (
          <button
            key={ef.id}
            type="button"
            className="btn"
            onClick={() => onOpenViewer(submission, ef.file_slot_key ?? ef.id)}
          >
            <Eye size={15} />
            View {ef.slot_heading || 'Additional File'}
          </button>
        ))}
      </div>

      {canUploadRemaining && (
        <div
          style={{
            marginTop: '16px',
            paddingTop: '14px',
            borderTop: '1px solid var(--border)',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <div>
            <strong style={{ fontSize: '13.5px', color: 'var(--text)' }}>
              Remaining Additional Documents
            </strong>
            <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
              You can upload these remaining documents while submissions for this round remain open.
            </p>
          </div>

          {uploadNotice && <div className="alert success">{uploadNotice}</div>}
          {uploadError && (
            <div className="alert error" role="alert">
              {uploadError}
            </div>
          )}

          {remainingSlots.map((slot) => {
            const attached = lateFilesMap[slot.id] ?? null;
            const isSlotValid =
              attached !== null &&
              validateDocumentFileClient(
                attached,
                slot.accepted_extensions,
                slot.max_file_size_bytes,
              ).valid;
            const isBusy = uploadingSlotId === slot.id;

            return (
              <ExtraUploadSlotInput
                key={slot.id}
                inputId={`late-extra-${submission.id}-${slot.id}`}
                slot={slot}
                file={attached}
                disabled={uploadingSlotId !== null || !online}
                onFileChange={(file) => handleLateFileChange(slot, file)}
                actionButton={
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!isSlotValid || uploadingSlotId !== null || !online}
                    onClick={() => handleLateUpload(slot)}
                  >
                    <Upload size={13} aria-hidden="true" />
                    {isBusy ? 'Uploading...' : `Upload ${slot.heading}`}
                  </button>
                }
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
