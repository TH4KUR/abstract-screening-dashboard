import React from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <main
          id="main-content"
          tabIndex={-1}
          style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: '20px' }}
        >
          <div className="card" role="alert" style={{ maxWidth: 'min(100%, 480px)', width: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
              <AlertTriangle size={22} color="var(--error)" aria-hidden="true" />
              <h1 style={{ fontSize: '18px' }}>Unable to Load View</h1>
            </div>
            <p style={{ fontSize: '14px', color: 'var(--text-muted)', marginBottom: '16px' }}>
              {this.state.message ?? 'A temporary network or rendering error occurred.'}
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.location.reload()}
            >
              <RotateCw size={15} aria-hidden="true" />
              Reload Application
            </button>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}

