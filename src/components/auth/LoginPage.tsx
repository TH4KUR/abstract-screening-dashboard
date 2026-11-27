import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { isSupabaseConfigured } from '../../config/env';
import { signInWithGoogleOAuth } from '../../services/authService';
import { isLocalSandboxActive } from '../../testing/localSandbox';
import { LoginLegalModal, LoginLegalModalType } from './LoginLegalModal';

export function LoginPage() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [legalModal, setLegalModal] = useState<LoginLegalModalType | null>(null);

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setError(null);
    try {
      await signInWithGoogleOAuth();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Google sign-in');
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        padding: 'clamp(14px, 3vw, 24px)',
        background: 'linear-gradient(135deg, #f5f5f5 0%, #e6f3f5 100%)',
      }}
    >
      <div
        className="card"
        style={{ maxWidth: 'min(100%, 440px)', width: '100%', padding: 'clamp(18px, 4vw, 32px)' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '18px' }}>
          <div
            aria-hidden="true"
            style={{
              width: '44px',
              height: '44px',
              flexShrink: 0,
              borderRadius: '10px',
              background: 'var(--primary)',
              color: '#fff',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            <ShieldCheck size={24} />
          </div>
          <div>
            <h1 style={{ fontSize: 'clamp(1.1rem, 1rem + 0.5vw, 1.3rem)', fontWeight: 700 }}>
              Central Submission &amp; Judging
            </h1>
            <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
              KRITI 2027 &amp; Multi-Event Academic Platform
            </p>
          </div>
        </div>

        <div className="alert info" style={{ marginBottom: '20px' }}>
          Access is restricted to pre-registered delegates, assigned judges, team heads, and
          administrators. Please sign in with your authorised Google account.
        </div>

        {!isSupabaseConfigured() && (
          <div className="alert warning" role="status">
            Environment variables <code>VITE_SUPABASE_URL</code> and{' '}
            <code>VITE_SUPABASE_ANON_KEY</code> are not set yet. Configure <code>.env</code> to
            enable authentication.
          </div>
        )}

        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}

        <button
          type="button"
          className="btn btn-primary"
          style={{ width: '100%', padding: '12px 16px' }}
          onClick={handleGoogleSignIn}
          disabled={busy || (!isSupabaseConfigured() && !isLocalSandboxActive())}
        >
          {busy
            ? 'Redirecting to Google...'
            : isLocalSandboxActive()
              ? 'Enter Local Test Sandbox (Simulated Google Sign-In)'
              : 'Sign in with Google'}
        </button>

        <div
          aria-label="Copyright and legal notices"
          style={{
            marginTop: '18px',
            paddingTop: '14px',
            borderTop: '1px solid var(--border)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '8px',
            textAlign: 'center',
            fontSize: '12px',
            color: 'var(--text-muted)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: '4px' }}>
            <span>&copy; 2026</span>
            <a
              href="https://www.linkedin.com/in/deekshithvodela/"
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                minHeight: '32px',
                padding: '4px 4px',
                color: 'var(--primary)',
                fontWeight: 600,
                textDecoration: 'underline',
              }}
            >
              Deekshith Vodela
            </a>
            <span>• MIT License</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px', flexWrap: 'wrap' }}>
            {(['privacy', 'disclosure'] as const).map((modalType, idx) => (
              <span key={modalType} style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
                {idx > 0 ? (
                  <span aria-hidden="true" style={{ color: 'var(--border-strong, #cbd5e1)' }}>
                    •
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={() => setLegalModal(modalType)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    minHeight: '36px',
                    background: 'none',
                    border: 'none',
                    padding: '6px 10px',
                    cursor: 'pointer',
                    color: 'var(--primary)',
                    fontSize: '12px',
                    fontWeight: 600,
                    textDecoration: 'underline',
                  }}
                >
                  {modalType === 'privacy' ? 'Privacy Policy' : 'Disclosure'}
                </button>
              </span>
            ))}
          </div>
        </div>
      </div>

      <LoginLegalModal openType={legalModal} onClose={() => setLegalModal(null)} />
    </div>
  );
}

