import { Eye, Lock } from 'lucide-react';
import { FINAL_SUBMISSION_CONFIRMATION_MSG, toParticipantFacingStatus } from '../../config/constants';
import { ParticipantSubmissionView } from '../../services/submissionService';
import { EventRecord } from '../../types/domain';
import { StatusBadge } from '../common/StatusBadge';

interface SubmissionReceiptCardProps {
  event: EventRecord;
  submission: ParticipantSubmissionView;
  isShortlistPublished?: boolean;
  onOpenViewer: (submission: ParticipantSubmissionView, slot?: 'primary' | 'extra') => void;
}

export function SubmissionReceiptCard({
  event,
  submission,
  isShortlistPublished = false,
  onOpenViewer,
}: SubmissionReceiptCardProps) {
  const extraFile = submission.submission_files?.find(
    (f) => f.file_slot === 'extra' && f.is_current,
  );
  const extraHeading =
    extraFile?.slot_heading || event.extra_upload_heading?.trim() || 'Additional File';
  return (
    <div
      style={{
        marginTop: '14px',
        padding: '16px',
        borderRadius: '8px',
        background: '#f7fbf9',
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
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, color: 'var(--success-text)' }}>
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
          <strong>Submission Reference:</strong>{' '}
          <code>{submission.blind_code ?? submission.id.slice(0, 8)}</code>
        </div>
        <div>
          <strong>Submitted At:</strong>{' '}
          {submission.submitted_at ? new Date(submission.submitted_at).toLocaleString() : '—'}
        </div>
      </div>

      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-primary" onClick={() => onOpenViewer(submission, 'primary')}>
          <Eye size={15} />
          View Submitted Abstract (Read-Only)
        </button>
        {extraFile && (
          <button type="button" className="btn" onClick={() => onOpenViewer(submission, 'extra')}>
            <Eye size={15} />
            View {extraHeading}
          </button>
        )}
      </div>
    </div>
  );
}

