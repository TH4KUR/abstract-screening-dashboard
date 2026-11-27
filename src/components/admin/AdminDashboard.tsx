import { lazy, Suspense, useState } from 'react';
import { BarChart3, CalendarRange, HardDrive, Pencil, Upload, Users } from 'lucide-react';
import { EventManager } from './EventManager';

const ParticipantImport = lazy(() =>
  import('./ParticipantImport').then((m) => ({ default: m.ParticipantImport })),
);
const RoleManager = lazy(() => import('./RoleManager').then((m) => ({ default: m.RoleManager })));
const AdminScoreEditor = lazy(() =>
  import('./AdminScoreEditor').then((m) => ({ default: m.AdminScoreEditor })),
);
const StorageManagement = lazy(() =>
  import('./StorageManagement').then((m) => ({ default: m.StorageManagement })),
);
const AnalyticsDashboard = lazy(() =>
  import('./AnalyticsDashboard').then((m) => ({ default: m.AnalyticsDashboard })),
);

type AdminTab = 'events' | 'participants' | 'roles' | 'edit_scores' | 'storage' | 'analytics';

function AdminTabSkeleton() {
  return (
    <div className="card page-skeleton" role="status" aria-live="polite" style={{ minHeight: '360px' }}>
      <div className="page-skeleton-bar" style={{ height: '24px', width: '35%' }} />
      <div className="page-skeleton-bar" style={{ height: '240px', width: '100%' }} />
      <span className="sr-only">Loading admin module...</span>
    </div>
  );
}

export function AdminDashboard() {
  const [tab, setTab] = useState<AdminTab>('events');

  const tabs: Array<{ id: AdminTab; label: string; icon: typeof CalendarRange }> = [
    { id: 'events', label: 'Events & Rubrics', icon: CalendarRange },
    { id: 'participants', label: 'Import & Submissions', icon: Upload },
    { id: 'roles', label: 'Roles & Judges', icon: Users },
    { id: 'edit_scores', label: 'Edit Scores', icon: Pencil },
    { id: 'storage', label: 'Storage Nodes', icon: HardDrive },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div className="card admin-tabs-bar" role="tablist" aria-label="Admin Management Sections">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
              onClick={() => setTab(t.id)}
            >
              <Icon size={15} aria-hidden="true" />
              {t.label}
            </button>
          );
        })}
      </div>

      <Suspense fallback={<AdminTabSkeleton />}>
        {tab === 'events' && <EventManager />}
        {tab === 'participants' && <ParticipantImport />}
        {tab === 'roles' && <RoleManager />}
        {tab === 'edit_scores' && <AdminScoreEditor />}
        {tab === 'storage' && <StorageManagement />}
        {tab === 'analytics' && <AnalyticsDashboard />}
      </Suspense>
    </div>
  );
}

