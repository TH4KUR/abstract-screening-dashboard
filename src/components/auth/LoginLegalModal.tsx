import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { FileCheck2, Shield, X } from 'lucide-react';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import { useDialogA11y } from '../../hooks/useDialogA11y';

export type LoginLegalModalType = 'privacy' | 'disclosure';

interface LoginLegalModalProps {
  openType: LoginLegalModalType | null;
  onClose: () => void;
}

const LINKEDIN_URL = 'https://www.linkedin.com/in/deekshithvodela/';

export function LoginLegalModal({ openType, onClose }: LoginLegalModalProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const open = openType !== null;

  useBodyScrollLock(open);
  useDialogA11y({ open, onClose, dialogRef: cardRef });

  if (!openType) return null;

  const isPrivacy = openType === 'privacy';
  const titleId = `login-legal-title-${openType}`;

  return createPortal(
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card" ref={cardRef} tabIndex={-1}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px',
            borderBottom: '1px solid var(--border)',
            paddingBottom: '12px',
            marginBottom: '14px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
            {isPrivacy ? (
              <Shield size={18} color="var(--primary)" aria-hidden="true" style={{ flexShrink: 0 }} />
            ) : (
              <FileCheck2 size={18} color="var(--primary)" aria-hidden="true" style={{ flexShrink: 0 }} />
            )}
            <h2 id={titleId} style={{ fontSize: '17px', fontWeight: 700, margin: 0 }}>
              {isPrivacy ? 'Privacy Policy' : 'Platform & Legal Disclosure'}
            </h2>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            style={{ flexShrink: 0 }}
            aria-label={`Close ${isPrivacy ? 'Privacy Policy' : 'Disclosure'} dialog`}
            onClick={onClose}
          >
            <X size={14} /> Close
          </button>
        </div>

        {isPrivacy ? (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              fontSize: '13.5px',
              lineHeight: 1.6,
              color: 'var(--text)',
            }}
          >
            <p style={{ margin: 0 }}>
              This platform handles academic conference abstract submissions, screening, and
              judging exclusively for authorised delegates and event staff.
            </p>
            <div>
              <strong>1. Google Sign-In Scope</strong>
              <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
                Authentication uses Google OAuth via Supabase Auth strictly to verify your
                authorised email address and profile name. The application never reads your
                personal Gmail inbox or your personal Google Drive files.
              </p>
            </div>
            <div>
              <strong>2. Abstract Files &amp; Registration Data</strong>
              <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
                Only pre-registered delegates and assigned staff can access dashboards. Uploaded
                documents (<code>.doc</code>/<code>.docx</code>), abstract titles, departments, team memberships, and
                evaluation records are stored in access-controlled Supabase PostgreSQL tables and
                designated event Google Drive storage folders.
              </p>
            </div>
            <div>
              <strong>3. Strictly Blinded Judging</strong>
              <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
                Assigned reviewers/judges receive only a randomized 5-character Blind ID, abstract
                title, specialty department, and blinded document preview. Personal identifiers
                (name, email, phone, college, and team roster) are withheld from judges at the
                database layer.
              </p>
            </div>
            <div>
              <strong>4. Session Storage &amp; Zero Trackers</strong>
              <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
                Browser storage is limited to essential authentication session tokens and optional
                judge resume state. No third-party advertising trackers are used, and sensitive
                documents or scores are excluded from offline PWA caching.
              </p>
            </div>
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              fontSize: '13.5px',
              lineHeight: 1.6,
              color: 'var(--text)',
            }}
          >
            <div>
              <strong>1. Authorship &amp; License</strong>
              <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
                Developed by{' '}
                <a
                  href={LINKEDIN_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: 'var(--primary)', fontWeight: 600 }}
                >
                  Deekshith Vodela
                </a>{' '}
                (&copy; 2026) and distributed under the open-source MIT License.
              </p>
            </div>
            <div>
              <strong>2. Event Stewardship &amp; Editorial Access</strong>
              <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
                Platform Administrators, assigned event Team Heads (for their own assigned event
                abstracts), and authorised Kakatiya Chronicles editorial members (for shortlisted
                entries on enabled events) have oversight visibility required for event
                coordination, ranking, and publication workflows.
              </p>
            </div>
            <div>
              <strong>3. Permanent Lock &amp; Audit Logging</strong>
              <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
                Confirmed final submissions are permanently locked to preserve evaluation fairness
                unless explicitly reopened by an Administrator with a logged administrative reason.
                Administrative score adjustments, imports, and shortlisting actions are recorded in
                system audit logs.
              </p>
            </div>
            <div>
              <strong>4. Third-Party Infrastructure</strong>
              <p style={{ margin: '4px 0 0', color: 'var(--text-muted)' }}>
                Identity, database enforcement, and serverless Edge Functions run on Supabase, and
                uploaded files are routed to administrator-provisioned Google Drive storage folders.
              </p>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '18px' }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
            Understood
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

