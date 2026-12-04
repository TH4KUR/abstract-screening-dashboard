import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, FileText, Video } from 'lucide-react';
import {
  FINAL_SUBMISSION_ACK_TEXT,
  FINAL_SUBMISSION_WARNING,
  FINALS_ROUND_SUBMISSION_ACK_TEXT,
  FINALS_ROUND_SUBMISSION_WARNING,
} from '../../config/constants';
import {
  buildAcceptAttribute,
  DEFAULT_VIDEO_EXTENSIONS,
  resolveEventExtraUploadSlots,
} from '../../config/fileTypes';
import {
  CANONICAL_DEPARTMENTS,
  DEPARTMENT_CATEGORIES,
  normalizeDepartment,
} from '../../config/departments';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import {
  submitDebateVideo,
  submitDirectVideoFile,
  submitFinalAbstract,
} from '../../services/submissionService';
import { EventRecord, SubmissionRound } from '../../types/domain';
import { parseDriveFileIdClient } from '../../utils/driveUrl';
import { formatBytes, validateDocumentFileClient } from '../../utils/fileValidation';
import { ConfirmModal } from '../common/ConfirmModal';
import { ExtraUploadSlotInput } from './ExtraUploadSlotInput';

interface FinalSubmissionWizardProps {
  event: EventRecord;
  submissionRound: SubmissionRound;
  defaultDepartment?: string | null;
  reopenedNotice?: string | null;
  onSuccess: () => void;
}

export function FinalSubmissionWizard({
  event,
  submissionRound,
  defaultDepartment,
  reopenedNotice,
  onSuccess,
}: FinalSubmissionWizardProps) {
  const online = useNetworkStatus();
  const isFinals = submissionRound === 'finals';
  const subType = isFinals ? event.finals_submission_type : event.submission_type;
  const rawAcceptedExts = isFinals ? event.finals_accepted_extensions : event.accepted_extensions;
  const acceptedExts =
    rawAcceptedExts.length > 0
      ? rawAcceptedExts
      : subType === 'video_file'
        ? DEFAULT_VIDEO_EXTENSIONS
        : [];
  const maxBytes =
    subType === 'video_file'
      ? isFinals
        ? (event.finals_video_max_file_size_bytes ?? 100 * 1024 * 1024)
        : (event.video_max_file_size_bytes ?? 100 * 1024 * 1024)
      : isFinals
        ? event.finals_max_file_size_bytes
        : event.max_file_size_bytes;
  const deadline = isFinals ? event.finals_deadline : event.submission_deadline;
  const requiresDept = event.requires_department !== false;

  const [abstractTitle, setAbstractTitle] = useState('');
  const [department, setDepartment] = useState<string>(
    () => normalizeDepartment(defaultDepartment) ?? '',
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [extraFilesMap, setExtraFilesMap] = useState<Record<string, File | null>>({});
  const [driveUrl, setDriveUrl] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgressPct, setUploadProgressPct] = useState<number | null>(null);

  const extraSlots = resolveEventExtraUploadSlots(event, submissionRound);

  const deadlinePassed = deadline ? Date.now() > new Date(deadline).getTime() : false;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setSelectedFile(file);
    setValidationError(null);
    if (file) {
      const check = validateDocumentFileClient(file, acceptedExts, maxBytes);
      if (!check.valid) {
        setValidationError(check.error ?? 'Invalid file');
      }
    }
  };

  const handleExtraFileChange = (
    slotId: string,
    slotExts: string[],
    slotMaxBytes: number,
    file: File | null,
  ) => {
    setExtraFilesMap((prev) => ({ ...prev, [slotId]: file }));
    setValidationError(null);
    if (file) {
      const check = validateDocumentFileClient(file, slotExts, slotMaxBytes);
      if (!check.valid) {
        setValidationError(check.error ?? 'Invalid additional file');
      }
    }
  };

  const isTitleValid = !event.requires_abstract_title || abstractTitle.trim().length >= 3;
  const isDepartmentValid = !requiresDept || normalizeDepartment(department) !== null;
  const isDocValid =
    subType === 'document' &&
    selectedFile !== null &&
    validateDocumentFileClient(selectedFile, acceptedExts, maxBytes).valid;
  const isVideoFileValid =
    subType === 'video_file' &&
    selectedFile !== null &&
    validateDocumentFileClient(selectedFile, acceptedExts, maxBytes).valid;
  const isVideoValid = subType === 'video_link' && parseDriveFileIdClient(driveUrl) !== null;
  const isExtraValid = extraSlots.every((slot) => {
    const attached = extraFilesMap[slot.id] ?? null;
    if (!attached) return !slot.required;
    return validateDocumentFileClient(attached, slot.accepted_extensions, slot.max_file_size_bytes)
      .valid;
  });

  const canInitiateSubmit =
    online &&
    event.status === 'active' &&
    !deadlinePassed &&
    isTitleValid &&
    isDepartmentValid &&
    (subType === 'document'
      ? isDocValid
      : subType === 'video_file'
        ? isVideoFileValid
        : isVideoValid) &&
    isExtraValid &&
    acknowledged &&
    !submitting;

  const handleConfirmSubmit = async () => {
    setSubmitting(true);
    setValidationError(null);
    const canonicalDepartment = normalizeDepartment(department);
    const extraFilesPayload = extraSlots
      .map((slot) => {
        const file = extraFilesMap[slot.id];
        return file ? { slotKey: slot.id, file } : null;
      })
      .filter((entry): entry is { slotKey: string; file: File } => entry !== null);

    try {
      if (subType === 'document') {
        if (!selectedFile) return;
        await submitFinalAbstract({
          eventId: event.id,
          submissionRound,
          abstractTitle,
          department: canonicalDepartment,
          file: selectedFile,
          extraFiles: extraFilesPayload,
          acknowledged,
        });
      } else if (subType === 'video_file') {
        if (!selectedFile) return;
        setUploadProgressPct(0);
        await submitDirectVideoFile({
          eventId: event.id,
          submissionRound,
          abstractTitle,
          department: canonicalDepartment,
          file: selectedFile,
          extraFiles: extraFilesPayload,
          acknowledged,
          onProgress: (pct) => setUploadProgressPct(pct),
        });
      } else {
        await submitDebateVideo({
          eventId: event.id,
          submissionRound,
          abstractTitle,
          department: canonicalDepartment,
          driveUrl,
          extraFiles: extraFilesPayload,
          acknowledged,
        });
      }
      setConfirmOpen(false);
      onSuccess();
    } catch (err) {
      setConfirmOpen(false);
      setValidationError(err instanceof Error ? err.message : 'Submission failed');
    } finally {
      setSubmitting(false);
      setUploadProgressPct(null);
    }
  };

  return (
    <div style={{ marginTop: '14px' }}>
      {reopenedNotice && (
        <div className="alert info">
          <strong>Reopened by Administrator:</strong> {reopenedNotice}
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: '10px',
          padding: '12px',
          background: 'var(--surface-subtle)',
          borderRadius: '6px',
          border: '1px solid var(--border)',
          marginBottom: '14px',
          fontSize: '13px',
        }}
      >
        <div>
          <strong>Submission Type:</strong>{' '}
          {subType === 'document'
            ? `Document (${acceptedExts.join(', ')})`
            : subType === 'video_file'
              ? `Video File Upload (${acceptedExts.join(', ')})`
              : 'Google Drive Video Link'}
        </div>
        {(subType === 'document' || subType === 'video_file') && (
          <div>
            <strong>Max File Size:</strong> {formatBytes(maxBytes)}
          </div>
        )}
        <div>
          <strong>Deadline:</strong>{' '}
          {deadline ? new Date(deadline).toLocaleString() : 'No deadline set'}
        </div>
      </div>

      {deadlinePassed && (
        <div className="alert error">
          The submission deadline for this round has passed. New submissions are closed.
        </div>
      )}

      <div className="alert warning" style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
        <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
        <div>{isFinals ? FINALS_ROUND_SUBMISSION_WARNING : FINAL_SUBMISSION_WARNING}</div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <div>
          <label className="field-label" htmlFor={`title-${event.id}-${submissionRound}`}>
            {subType === 'document' ? 'Abstract Title' : 'Submission Title'} *
          </label>
          <input
            id={`title-${event.id}-${submissionRound}`}
            className="input"
            type="text"
            maxLength={240}
            aria-invalid={abstractTitle.length > 0 && abstractTitle.trim().length < 3}
            aria-describedby={
              abstractTitle.length > 0 && abstractTitle.trim().length < 3
                ? `title-err-${event.id}-${submissionRound}`
                : undefined
            }
            placeholder="Enter the exact title of your abstract or submission"
            value={abstractTitle}
            onChange={(e) => setAbstractTitle(e.target.value)}
            disabled={deadlinePassed || submitting}
          />
          {abstractTitle.length > 0 && abstractTitle.trim().length < 3 && (
            <div
              id={`title-err-${event.id}-${submissionRound}`}
              role="alert"
              style={{ color: 'var(--error)', fontSize: '12px', marginTop: '4px' }}
            >
              Title must be at least 3 characters.
            </div>
          )}
        </div>

        <div>
          <label className="field-label" htmlFor={`dept-${event.id}-${submissionRound}`}>
            Medical College / Hospital Department{requiresDept ? ' *' : ''}
          </label>
          <select
            id={`dept-${event.id}-${submissionRound}`}
            className="select"
            value={department}
            onChange={(e) => {
              setDepartment(e.target.value);
              setValidationError(null);
            }}
            disabled={deadlinePassed || submitting}
          >
            <option value="">-- Select Canonical Department --</option>
            {DEPARTMENT_CATEGORIES.map((category) => (
              <optgroup key={category} label={category}>
                {CANONICAL_DEPARTMENTS.filter((d) => d.category === category).map((dept) => (
                  <option key={dept.canonical} value={dept.canonical}>
                    {dept.canonical}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
            {isFinals
              ? 'Standardized canonical department name stored with your Finals submission.'
              : 'Standardized canonical department name stored in the database and displayed to Judges with your Blind ID (personal details remain blinded).'}
          </div>
        </div>

        {subType === 'document' ? (
          <div>
            <label className="field-label" htmlFor={`file-${event.id}-${submissionRound}`}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <FileText size={15} /> Upload Final Document ({acceptedExts.join(', ')}) *
              </span>
            </label>
            <input
              id={`file-${event.id}-${submissionRound}`}
              className="input"
              type="file"
              accept={buildAcceptAttribute(acceptedExts)}
              onChange={handleFileChange}
              disabled={deadlinePassed || submitting}
            />
            <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
              {isFinals
                ? `Accepted formats: ${acceptedExts.join(', ')} • Max size: ${formatBytes(maxBytes)}. Participant and team details may be included in your Finals submission.`
                : 'For blinded judging, avoid including your name, email, or institution inside the document body.'}
            </div>
          </div>
        ) : subType === 'video_file' ? (
          <div>
            <label className="field-label" htmlFor={`video-file-${event.id}-${submissionRound}`}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <Video size={15} /> Upload Video File ({acceptedExts.join(', ')}) *
              </span>
            </label>
            <input
              id={`video-file-${event.id}-${submissionRound}`}
              className="input"
              type="file"
              accept={buildAcceptAttribute(acceptedExts)}
              onChange={handleFileChange}
              disabled={deadlinePassed || submitting}
            />
            <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
              Accepted formats: {acceptedExts.join(', ')} • Max size: {formatBytes(maxBytes)}.{' '}
              {isFinals
                ? 'Your video is uploaded directly to the event Drive folder.'
                : 'Your video is uploaded directly to the event Drive folder with blinded access.'}
            </div>
            {submitting && uploadProgressPct !== null && (
              <div style={{ marginTop: '8px' }}>
                <div
                  style={{
                    height: '8px',
                    width: '100%',
                    borderRadius: '999px',
                    background: 'var(--track-bg)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      height: '100%',
                      width: `${uploadProgressPct}%`,
                      background: 'var(--primary)',
                      transition: 'width 150ms ease',
                    }}
                  />
                </div>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                  Uploading video: {uploadProgressPct}%
                </div>
              </div>
            )}
          </div>
        ) : (
          <div>
            <label className="field-label" htmlFor={`drive-${event.id}-${submissionRound}`}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <Video size={15} /> Google Drive Video Link *
              </span>
            </label>
            <input
              id={`drive-${event.id}-${submissionRound}`}
              className="input"
              type="url"
              placeholder="https://drive.google.com/file/d/..."
              value={driveUrl}
              onChange={(e) => {
                setDriveUrl(e.target.value);
                setValidationError(null);
              }}
              disabled={deadlinePassed || submitting}
            />
            <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
              Upload your video to Google Drive and set sharing to{' '}
              <strong>Anyone with the link – Viewer</strong> before submitting. Our server verifies
              permissions automatically.
            </div>
          </div>
        )}

        {extraSlots.map((slot) => (
          <ExtraUploadSlotInput
            key={slot.id}
            inputId={`extra-file-${event.id}-${submissionRound}-${slot.id}`}
            slot={slot}
            file={extraFilesMap[slot.id] ?? null}
            disabled={deadlinePassed || submitting}
            onFileChange={(file) =>
              handleExtraFileChange(
                slot.id,
                slot.accepted_extensions,
                slot.max_file_size_bytes,
                file,
              )
            }
          />
        ))}

        <label
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '10px',
            padding: '12px',
            background: 'var(--surface-subtle)',
            borderRadius: '6px',
            border: '1px solid var(--border)',
            cursor: 'pointer',
            fontSize: '13px',
          }}
        >
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
            disabled={deadlinePassed || submitting}
            style={{ marginTop: '3px' }}
          />
          <span>{isFinals ? FINALS_ROUND_SUBMISSION_ACK_TEXT : FINAL_SUBMISSION_ACK_TEXT}</span>
        </label>

        {validationError && (
          <div className="alert error" role="alert">
            {validationError}
          </div>
        )}

        <button
          type="button"
          className="btn btn-primary"
          disabled={!canInitiateSubmit}
          onClick={() => setConfirmOpen(true)}
        >
          <CheckCircle2 size={16} />
          {submitting
            ? uploadProgressPct !== null
              ? `Uploading Video (${uploadProgressPct}%)...`
              : 'Uploading & Locking Submission...'
            : subType === 'document'
              ? 'Submit Final Abstract'
              : subType === 'video_file'
                ? 'Upload & Submit Final Video'
                : 'Verify & Submit Final Video'}
        </button>
      </div>

      <ConfirmModal
        open={confirmOpen}
        title="Confirm Final Submission"
        description={
          isFinals
            ? `You are about to submit "${abstractTitle.trim() || 'your Finals entry'}" for ${event.name} (Finals). Once submitted, this entry is permanently locked and cannot be edited, replaced, or changed.`
            : `You are about to submit "${abstractTitle.trim() || 'your entry'}" for ${event.name} (Prelims). Once submitted, this document is permanently locked and cannot be replaced or edited. By confirming, you also declare that the abstract contains no personally identifying information about any delegate.`
        }
        confirmLabel={submitting ? 'Submitting...' : 'Yes, Submit Final Entry'}
        variant="primary"
        busy={submitting}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleConfirmSubmit}
      />
    </div>
  );
}

