import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { LoginPage } from './components/auth/LoginPage';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { LocalTestBanner } from './components/common/LocalTestBanner';
import { OfflineBanner } from './components/common/OfflineBanner';
import { TopNav } from './components/common/TopNav';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { EventProvider } from './hooks/useEventContext';
import { ThemeProvider } from './hooks/useTheme';

const AccessDeniedPage = lazy(() =>
  import('./components/auth/AccessDeniedPage').then((m) => ({ default: m.AccessDeniedPage })),
);
const AdminDashboard = lazy(() =>
  import('./components/admin/AdminDashboard').then((m) => ({ default: m.AdminDashboard })),
);
const RankingDashboard = lazy(() =>
  import('./components/admin/RankingDashboard').then((m) => ({ default: m.RankingDashboard })),
);
const KakatiyaChroniclesPage = lazy(() =>
  import('./components/chronicles/KakatiyaChroniclesPage').then((m) => ({
    default: m.KakatiyaChroniclesPage,
  })),
);
const ParticipantDashboard = lazy(() =>
  import('./components/participant/ParticipantDashboard').then((m) => ({
    default: m.ParticipantDashboard,
  })),
);
const ViewScoresTable = lazy(() =>
  import('./components/scores/ViewScoresTable').then((m) => ({ default: m.ViewScoresTable })),
);
const ScreeningWorkspace = lazy(() =>
  import('./components/screening/ScreeningWorkspace').then((m) => ({
    default: m.ScreeningWorkspace,
  })),
);

function RouteSkeleton() {
  return (
    <div className="card page-skeleton" role="status" aria-live="polite" aria-label="Loading workspace">
      <div className="page-skeleton-bar" style={{ height: '28px', width: '42%' }} />
      <div className="page-skeleton-bar" style={{ height: '120px', width: '100%' }} />
      <div className="page-skeleton-bar" style={{ height: '280px', width: '100%' }} />
      <span className="sr-only">Loading workspace view...</span>
    </div>
  );
}

function AppRoutes() {
  const { loading, authenticated, authorised, profile, eventRoles, registrations } = useAuth();

  if (loading) {
    return (
      <main
        id="main-content"
        tabIndex={-1}
        style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: '16px' }}
      >
        <div
          role="status"
          aria-live="polite"
          style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}
        >
          <div className="spinner" aria-hidden="true" />
          <p style={{ fontSize: '14px', color: 'var(--text-muted)' }}>
            Verifying account permissions...
          </p>
        </div>
      </main>
    );
  }

  if (!authenticated) {
    return (
      <main id="main-content" tabIndex={-1}>
        <LoginPage />
      </main>
    );
  }

  if (!authorised || !profile) {
    return (
      <main id="main-content" tabIndex={-1}>
        <Suspense fallback={<RouteSkeleton />}>
          <AccessDeniedPage />
        </Suspense>
      </main>
    );
  }

  const isAdmin = profile.is_platform_admin;
  const isChroniclesTeam = isAdmin || Boolean(profile.is_chronicles_team);
  const isStaff = isAdmin || eventRoles.some((r) => r.is_active);
  const isTeamHeadOrAdmin =
    isAdmin || eventRoles.some((r) => r.is_active && r.role === 'team_head');

  const hasRegistrations = registrations.length > 0;
  const defaultHome = hasRegistrations ? (
    <ParticipantDashboard />
  ) : isAdmin ? (
    <Navigate to="/admin" replace />
  ) : isStaff ? (
    <Navigate to="/screening" replace />
  ) : isChroniclesTeam ? (
    <Navigate to="/chronicles" replace />
  ) : (
    <AccessDeniedPage />
  );

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <OfflineBanner />
      <TopNav />
      <main id="main-content" className="app-main" tabIndex={-1}>
        <Suspense fallback={<RouteSkeleton />}>
          <Routes>
            <Route path="/" element={defaultHome} />
            <Route
              path="/screening"
              element={isStaff ? <ScreeningWorkspace /> : <Navigate to="/" replace />}
            />
            <Route
              path="/scores"
              element={isStaff ? <ViewScoresTable /> : <Navigate to="/" replace />}
            />
            <Route
              path="/rankings"
              element={isTeamHeadOrAdmin ? <RankingDashboard /> : <Navigate to="/" replace />}
            />
            <Route
              path="/chronicles"
              element={isChroniclesTeam ? <KakatiyaChroniclesPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/admin"
              element={isAdmin ? <AdminDashboard /> : <Navigate to="/" replace />}
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <BrowserRouter>
          <AuthProvider>
            <EventProvider>
              <div className="app-root">
                <LocalTestBanner />
                <AppRoutes />
              </div>
            </EventProvider>
          </AuthProvider>
        </BrowserRouter>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;

