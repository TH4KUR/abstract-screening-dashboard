import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { isSupabaseConfigured } from '../../config/env';
import { signInWithGoogleOAuth } from '../../services/authService';
import { isLocalSandboxActive } from '../../testing/localSandbox';

export function LoginPage() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      </div>
    </div>
  );
}

