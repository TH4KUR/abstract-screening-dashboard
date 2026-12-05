import React from 'react';
import { Paperclip } from 'lucide-react';
import { buildAcceptAttribute } from '../../config/fileTypes';
import { ExtraUploadSlotConfig } from '../../types/domain';
import { formatBytes } from '../../utils/fileValidation';

interface ExtraUploadSlotInputProps {
  inputId: string;
  slot: ExtraUploadSlotConfig;
  file: File | null;
  disabled?: boolean;
  showClear?: boolean;
  onFileChange: (file: File | null) => void;
  actionButton?: React.ReactNode;
}

/**
 * Shared additional-upload card reused across initial submission and post-submission
 * late upload of unsubmitted document slots.
 */
export function ExtraUploadSlotInput({
  inputId,
  slot,
  file,
  disabled = false,
  showClear = true,
  onFileChange,
  actionButton,
}: ExtraUploadSlotInputProps) {
  return (
    <div
      style={{
        padding: '12px 14px',
        borderRadius: '6px',
        border: '1px solid var(--border)',
        background: 'var(--surface-subtle)',
      }}
    >
      <label className="field-label" htmlFor={inputId}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <Paperclip size={15} />
          <span>{slot.heading}</span>
          {slot.required && <span>*</span>}
        </span>
      </label>
      {slot.description && (
        <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', marginBottom: '8px' }}>
          {slot.description}
        </p>
      )}
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
        <input
          id={inputId}
          className="input"
          type="file"
          style={{ flex: '1 1 220px' }}
          accept={buildAcceptAttribute(slot.accepted_extensions)}
          onChange={(e) => onFileChange(e.target.files?.[0] ?? null)}
          disabled={disabled}
        />
        {file && showClear && !slot.required && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={disabled}
            onClick={() => onFileChange(null)}
          >
            Clear
          </button>
        )}
        {actionButton}
      </div>
      <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
        Accepted formats: {slot.accepted_extensions.join(', ')} • Max size:{' '}
        {formatBytes(slot.max_file_size_bytes)}
      </div>
    </div>
  );
}

