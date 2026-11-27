import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';

export function AccessDeniedPage() {
  const { authError, signOut } = useAuth();

  return (
    <div
      style={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        padding: 'clamp(14px, 3vw, 24px)',
        background: 'var(--background)',
      }}
    >
      <div
        className="card"
        style={{
          maxWidth: 'min(100%, 480px)',
          width: '100%',
          textAlign: 'center',
          padding: 'clamp(18px, 4vw, 32px)',
        }}
      >
        <div
          aria-hidden="true"
          style={{
            width: '56px',
            height: '56px',
            borderRadius: '50%',
            background: 'var(--error-bg)',
            color: 'var(--error-text)',
            display: 'grid',
            placeItems: 'center',
            margin: '0 auto 16px',
          }}
        >
          <ShieldAlert size={28} />
        </div>
        <h1 style={{ fontSize: 'clamp(1.1rem, 1rem + 0.5vw, 1.3rem)', marginBottom: '10px' }}>
          Authorisation Required
        </h1>
        <p role="alert" style={{ fontSize: '14px', color: 'var(--text-muted)', marginBottom: '20px' }}>
          {authError ??
            'Your Google account is not on the participant whitelist or staff assignment list.'}
        </p>
        <button type="button" className="btn btn-primary" onClick={signOut}>
          Sign out and try another Google account
        </button>
      </div>
    </div>
  );
}

