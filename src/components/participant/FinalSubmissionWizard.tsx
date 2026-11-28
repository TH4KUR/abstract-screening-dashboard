import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, FileText, Paperclip, Video } from 'lucide-react';
import {
  FINAL_SUBMISSION_ACK_TEXT,
  FINAL_SUBMISSION_WARNING,
} from '../../config/constants';
import { buildAcceptAttribute, resolveEventExtraUploadSlots } from '../../config/fileTypes';
import {
  CANONICAL_DEPARTMENTS,
  DEPARTMENT_CATEGORIES,
  normalizeDepartment,
} from '../../config/departments';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import { submitDebateVideo, submitFinalAbstract } from '../../services/submissionService';
import { EventRecord, SubmissionRound } from '../../types/domain';
import { parseDriveFileIdClient } from '../../utils/driveUrl';
import { formatBytes, validateDocumentFileClient } from '../../utils/fileValidation';
import { ConfirmModal } from '../common/ConfirmModal';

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
  const acceptedExts = isFinals ? event.finals_accepted_extensions : event.accepted_extensions;
  const maxBytes = isFinals ? event.finals_max_file_size_bytes : event.max_file_size_bytes;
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

  const extraSlots = resolveEventExtraUploadSlots(event);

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
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0] ?? null;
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
    (subType === 'document' ? isDocValid : isVideoValid) &&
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
          background: '#f8fafb',
          borderRadius: '6px',
          border: '1px solid var(--border)',
          marginBottom: '14px',
          fontSize: '13px',
        }}
      >
        <div>
          <strong>Submission Type:</strong>{' '}
          {subType === 'document' ? `Document (${acceptedExts.join(', ')})` : 'Google Drive Video Link'}
        </div>
        {subType === 'document' && (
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
        <div>{FINAL_SUBMISSION_WARNING}</div>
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
            Medical College / Hospital Department {requiresDept ? '*' : '(Optional)'}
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
            Standardized canonical department name stored in the database and displayed to Judges
            with your Blind ID (personal details remain blinded).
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
              For blinded judging, avoid including your name, email, or institution inside the
              document body.
            </div>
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

        {extraSlots.map((slot) => {
          const attached = extraFilesMap[slot.id] ?? null;
          return (
            <div
              key={slot.id}
              style={{
                padding: '12px 14px',
                borderRadius: '6px',
                border: '1px solid var(--border)',
                background: '#fafcfd',
              }}
            >
              <label
                className="field-label"
                htmlFor={`extra-file-${event.id}-${submissionRound}-${slot.id}`}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  <Paperclip size={15} />
                  <span>{slot.heading}</span>
                  <span>{slot.required ? '*' : '(Optional)'}</span>
                </span>
              </label>
              {slot.description && (
                <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', marginBottom: '8px' }}>
                  {slot.description}
                </p>
              )}
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                <input
                  id={`extra-file-${event.id}-${submissionRound}-${slot.id}`}
                  className="input"
                  type="file"
                  style={{ flex: '1 1 220px' }}
                  accept={buildAcceptAttribute(slot.accepted_extensions)}
                  onChange={(e) =>
                    handleExtraFileChange(
                      slot.id,
                      slot.accepted_extensions,
                      slot.max_file_size_bytes,
                      e,
                    )
                  }
                  disabled={deadlinePassed || submitting}
                />
                {attached && !slot.required && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setExtraFilesMap((prev) => ({ ...prev, [slot.id]: null }));
                      setValidationError(null);
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                Accepted formats: {slot.accepted_extensions.join(', ')} • Max size:{' '}
                {formatBytes(slot.max_file_size_bytes)}
              </div>
            </div>
          );
        })}

        <label
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '10px',
            padding: '12px',
            background: '#f8fafb',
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
          <span>{FINAL_SUBMISSION_ACK_TEXT}</span>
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
            ? 'Uploading & Locking Submission...'
            : subType === 'document'
              ? 'Submit Final Abstract'
              : 'Verify & Submit Final Video'}
        </button>
      </div>

      <ConfirmModal
        open={confirmOpen}
        title="Confirm Final Submission"
        description={`You are about to submit "${abstractTitle.trim()}" for ${event.name} (${isFinals ? 'Finals' : 'Prelims'}). Once submitted, this document is permanently locked and cannot be replaced or edited. By confirming, you also declare that the abstract contains no personally identifying information about any delegate.`}
        confirmLabel={submitting ? 'Submitting...' : 'Yes, Submit Final Entry'}
        variant="primary"
        busy={submitting}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleConfirmSubmit}
      />
    </div>
  );
}

