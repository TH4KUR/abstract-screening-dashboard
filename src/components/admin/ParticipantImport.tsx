import { useCallback, useEffect, useMemo, useState } from 'react';
import { Database, Download, Eye, PlusCircle, RefreshCw, Trash2, Upload, Users } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useEventContext } from '../../hooks/useEventContext';
import { upsertEvent } from '../../services/eventService';
import {
  deleteExternalDelegateSource,
  fetchEventRegistrationsWithProfiles,
  listExternalDelegateSources,
  previewExternalDelegateSource,
  runParticipantImport,
  saveExternalDelegateSource,
  syncExternalDelegateSource,
} from '../../services/importExportService';
import { fetchTeamHeadQueue } from '../../services/evaluationService';
import { reopenFinalSubmission } from '../../services/submissionService';
import { ExternalSourcePreviewResponse } from '../../types/api';
import { ExternalDelegateSource, SubmissionType, TeamHeadSubmissionItem } from '../../types/domain';
import { downloadCsv } from '../../utils/exportCsv';
import { parseDelegatePasteInput } from '../../utils/importParser';
import { ConfirmModal } from '../common/ConfirmModal';
import { StatusBadge } from '../common/StatusBadge';

interface GroupedDelegateRow {
  profileKey: string;
  fullName: string;
  email: string;
  college: string;
  department: string;
  phone: string;
  events: Array<{
    registrationId: string;
    eventId: string;
    eventName: string;
    isFinalist: boolean;
    teamName?: string | null;
    teamMembersCount?: number;
  }>;
}

type FinalistRosterFilter = 'all' | 'finalist' | 'regular';

export function ParticipantImport() {
  const { revalidate } = useAuth();
  const { events, selectedEvent, selectedRound, refreshEvents } = useEventContext();

  const [rawText, setRawText] = useState('');
  const [mode, setMode] = useState<'append_update' | 'synchronise'>('append_update');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [quickEventType, setQuickEventType] = useState<SubmissionType>('document');
  const [creatingEventName, setCreatingEventName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [registrations, setRegistrations] = useState<Array<Record<string, unknown>>>([]);
  const [rosterEventFilter, setRosterEventFilter] = useState<string>('all');
  const [rosterFinalistFilter, setRosterFinalistFilter] = useState<FinalistRosterFilter>('all');
  const [rosterSearch, setRosterSearch] = useState('');
  const [submissions, setSubmissions] = useState<TeamHeadSubmissionItem[]>([]);
  const [search, setSearch] = useState('');

  // Reopen final submission modal state
  const [reopenTarget, setReopenTarget] = useState<TeamHeadSubmissionItem | null>(null);
  const [reopenReason, setReopenReason] = useState('');

  // External Supabase / same-DB delegate connector state
  const [externalSources, setExternalSources] = useState<ExternalDelegateSource[]>([]);
  const [secretReadiness, setSecretReadiness] = useState<Record<string, boolean>>({});
  const [extEditingId, setExtEditingId] = useState<string | null>(null);
  const [extSourceName, setExtSourceName] = useState('');
  const [extMode, setExtMode] = useState<'same_db_table' | 'external_supabase'>('same_db_table');
  const [extUrl, setExtUrl] = useState('');
  const [extSecretEnvKey, setExtSecretEnvKey] = useState('EXTERNAL_DELEGATES_SUPABASE_SERVICE_KEY');
  const [extTable, setExtTable] = useState('delegate_registrations');
  const [extColName, setExtColName] = useState('full_name');
  const [extColEmail, setExtColEmail] = useState('email');
  const [extColEvents, setExtColEvents] = useState('registered_events');
  const [extColPhone, setExtColPhone] = useState('phone');
  const [extColCollege, setExtColCollege] = useState('college');
  const [extColDepartment, setExtColDepartment] = useState('department');
  const [extColTeamName, setExtColTeamName] = useState('');
  const [extColTeamId, setExtColTeamId] = useState('');
  const [extColTeamMembers, setExtColTeamMembers] = useState('');
  const [extTeamTable, setExtTeamTable] = useState('');
  const [extTeamMembersTable, setExtTeamMembersTable] = useState('');
  const [extFilterCol, setExtFilterCol] = useState('');
  const [extFilterVal, setExtFilterVal] = useState('');
  const [extDefaultEventId, setExtDefaultEventId] = useState('');
  const [extSyncMode, setExtSyncMode] = useState<'append_update' | 'synchronise'>('append_update');
  const [extBusy, setExtBusy] = useState(false);
  const [extPreview, setExtPreview] = useState<ExternalSourcePreviewResponse | null>(null);
  const [extPreviewSourceName, setExtPreviewSourceName] = useState<string | null>(null);
  const [extMessage, setExtMessage] = useState<string | null>(null);
  const [extError, setExtError] = useState<string | null>(null);

  const parsed = useMemo(() => parseDelegatePasteInput(rawText, events), [rawText, events]);

  const loadExternalSources = useCallback(async () => {
    try {
      const res = await listExternalDelegateSources();
      setExternalSources(res.sources);
      setSecretReadiness(res.secretReadiness);
    } catch {
      // ignore initial load failures until configured
    }
  }, []);

  const loadRoster = useCallback(async () => {
    try {
      const [regs, subs] = await Promise.all([
        fetchEventRegistrationsWithProfiles(),
        selectedEvent ? fetchTeamHeadQueue(selectedEvent.id, selectedRound) : Promise.resolve([]),
      ]);
      setRegistrations(regs as Array<Record<string, unknown>>);
      setSubmissions(subs);
    } catch {
      // ignore if empty
    }
  }, [selectedEvent, selectedRound]);

  useEffect(() => {
    loadRoster();
    loadExternalSources();
  }, [loadRoster, loadExternalSources]);

  const resetExternalForm = () => {
    setExtEditingId(null);
    setExtSourceName('');
    setExtMode('same_db_table');
    setExtUrl('');
    setExtSecretEnvKey('EXTERNAL_DELEGATES_SUPABASE_SERVICE_KEY');
    setExtTable('delegate_registrations');
    setExtColName('full_name');
    setExtColEmail('email');
    setExtColEvents('registered_events');
    setExtColPhone('phone');
    setExtColCollege('college');
    setExtColDepartment('department');
    setExtColTeamName('');
    setExtColTeamId('');
    setExtColTeamMembers('');
    setExtTeamTable('');
    setExtTeamMembersTable('');
    setExtFilterCol('');
    setExtFilterVal('');
    setExtDefaultEventId('');
    setExtSyncMode('append_update');
  };

  const handleSaveExternalSource = async () => {
    if (!extSourceName.trim() || !extTable.trim() || !extColName.trim() || !extColEmail.trim()) {
      setExtError('Source Name, Source Table, Full Name column, and Email column are required.');
      return;
    }
    setExtBusy(true);
    setExtError(null);
    setExtMessage(null);
    try {
      await saveExternalDelegateSource({
        ...(extEditingId ? { id: extEditingId } : {}),
        source_name: extSourceName.trim(),
        connection_mode: extMode,
        external_supabase_url: extMode === 'external_supabase' ? extUrl.trim() || null : null,
        secret_env_key:
          extMode === 'external_supabase'
            ? extSecretEnvKey.trim() || 'EXTERNAL_DELEGATES_SUPABASE_SERVICE_KEY'
            : null,
        source_table: extTable.trim(),
        col_full_name: extColName.trim(),
        col_email: extColEmail.trim(),
        col_events: extColEvents.trim() || null,
        col_phone: extColPhone.trim() || null,
        col_college: extColCollege.trim() || null,
        col_department: extColDepartment.trim() || null,
        col_team_name: extColTeamName.trim() || null,
        col_team_id: extColTeamId.trim() || null,
        col_team_members: extColTeamMembers.trim() || null,
        team_table: extTeamTable.trim() || null,
        team_members_table: extTeamMembersTable.trim() || null,
        filter_column: extFilterCol.trim() || null,
        filter_value: extFilterVal.trim() || null,
        default_event_id: extDefaultEventId || null,
        sync_mode: extSyncMode,
      });
      setExtMessage(extEditingId ? 'Updated delegate database connector.' : 'Saved delegate database connector.');
      resetExternalForm();
      await loadExternalSources();
    } catch (err) {
      setExtError(err instanceof Error ? err.message : 'Failed to save delegate source.');
    } finally {
      setExtBusy(false);
    }
  };

  const handleEditExternalSource = (src: ExternalDelegateSource) => {
    setExtEditingId(src.id);
    setExtSourceName(src.source_name);
    setExtMode(src.connection_mode);
    setExtUrl(src.external_supabase_url ?? '');
    setExtSecretEnvKey(src.secret_env_key ?? 'EXTERNAL_DELEGATES_SUPABASE_SERVICE_KEY');
    setExtTable(src.source_table);
    setExtColName(src.col_full_name);
    setExtColEmail(src.col_email);
    setExtColEvents(src.col_events ?? '');
    setExtColPhone(src.col_phone ?? '');
    setExtColCollege(src.col_college ?? '');
    setExtColDepartment(src.col_department ?? '');
    setExtColTeamName(src.col_team_name ?? '');
    setExtColTeamId(src.col_team_id ?? '');
    setExtColTeamMembers(src.col_team_members ?? '');
    setExtTeamTable(src.team_table ?? '');
    setExtTeamMembersTable(src.team_members_table ?? '');
    setExtFilterCol(src.filter_column ?? '');
    setExtFilterVal(src.filter_value ?? '');
    setExtDefaultEventId(src.default_event_id ?? '');
    setExtSyncMode(src.sync_mode);
    setExtError(null);
    setExtMessage(null);
  };

  const handleDeleteExternalSource = async (src: ExternalDelegateSource) => {
    setExtBusy(true);
    setExtError(null);
    setExtMessage(null);
    try {
      await deleteExternalDelegateSource(src.id);
      if (extPreviewSourceName === src.source_name) {
        setExtPreview(null);
        setExtPreviewSourceName(null);
      }
      setExtMessage(`Removed connector "${src.source_name}".`);
      await loadExternalSources();
    } catch (err) {
      setExtError(err instanceof Error ? err.message : 'Failed to remove source.');
    } finally {
      setExtBusy(false);
    }
  };

  const handlePreviewExternalSource = async (src: ExternalDelegateSource) => {
    setExtBusy(true);
    setExtError(null);
    setExtMessage(null);
    try {
      const res = await previewExternalDelegateSource(src.id);
      setExtPreview(res);
      setExtPreviewSourceName(src.source_name);
    } catch (err) {
      setExtError(err instanceof Error ? err.message : 'Failed to preview delegate table rows.');
    } finally {
      setExtBusy(false);
    }
  };

  const handleSyncExternalSource = async (src: ExternalDelegateSource) => {
    setExtBusy(true);
    setExtError(null);
    setExtMessage(null);
    try {
      const res = await syncExternalDelegateSource(src.id);
      setExtMessage(
        `Synced "${res.sourceName}": ${res.profilesUpserted} profiles upserted, ${res.registrationsActivated} active registrations${res.registrationsRemoved ? `, ${res.registrationsRemoved} removed` : ''}.`,
      );
      await Promise.all([loadExternalSources(), loadRoster(), revalidate()]);
    } catch (err) {
      setExtError(err instanceof Error ? err.message : 'Failed to sync delegate table.');
    } finally {
      setExtBusy(false);
    }
  };

  const handleQuickCreateEvent = async (eventName: string) => {
    setCreatingEventName(eventName);
    setError(null);
    try {
      const slug = eventName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      await upsertEvent({
        name: eventName.trim(),
        slug: slug || `event-${Date.now()}`,
        submission_type: quickEventType,
        accepted_extensions:
          quickEventType === 'document'
            ? ['.doc', '.docx']
            : quickEventType === 'video_file'
              ? ['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v']
              : [],
        max_file_size_bytes: 5 * 1024 * 1024,
        video_max_file_size_bytes: 100 * 1024 * 1024,
        submission_deadline: new Date(Date.now() + 14 * 86_400_000).toISOString(),
        status: 'active',
        round_mode: 'single_round',
        preview_mode: 'drive_preview',
        requires_abstract_title: true,
        requires_department: true,
        allow_reevaluation: true,
        allow_cross_judge_scores: false,
      });
      await refreshEvents();
      setSummary(
        `Created event "${eventName}" (${quickEventType}). Pasted rows referencing it are now re-validated automatically.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed creating event "${eventName}"`);
    } finally {
      setCreatingEventName(null);
    }
  };

  const handleConfirmImport = async () => {
    setBusy(true);
    setError(null);
    setSummary(null);
    try {
      const touchedEventIds = Array.from(
        new Set(parsed.validRows.flatMap((r) => r.matchedEventIds)),
      );
      const res = await runParticipantImport({
        mode,
        syncEventIds: mode === 'synchronise' ? touchedEventIds : undefined,
        rows: parsed.validRows,
      });
      setConfirmOpen(false);
      setRawText('');
      setSummary(
        `Import complete (${res.mode}): ${res.profilesUpserted} profiles processed, ${res.registrationsActivated} registrations active, ${res.registrationsRemoved} registrations removed.`,
      );
      await loadRoster();
      await revalidate();
    } catch (err) {
      setConfirmOpen(false);
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  };

  const handleReopenSubmit = async () => {
    if (!reopenTarget || reopenReason.trim().length < 5) return;
    setBusy(true);
    setError(null);
    try {
      await reopenFinalSubmission(reopenTarget.submission_id, reopenReason);
      setReopenTarget(null);
      setReopenReason('');
      setSummary(`Submission ${reopenTarget.blind_code} reopened and logged in audit trail.`);
      await loadRoster();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reopen failed');
    } finally {
      setBusy(false);
    }
  };

  const handleExportParticipants = () => {
    const headers = ['Delegate Name', 'Email', 'Event', 'Phone', 'College', 'Department', 'Finalist'];
    const rows = registrations
      .filter((r) => rosterEventFilter === 'all' || String(r.event_id ?? '') === rosterEventFilter)
      .map((r) => {
        const p = r.profiles as Record<string, unknown> | undefined;
        const ev = r.events as Record<string, unknown> | undefined;
        return [
          p?.full_name ?? '',
          p?.email ?? '',
          ev?.name ?? '',
          p?.phone ?? '',
          p?.college ?? '',
          p?.department ?? '',
          r.is_finalist ? 'Yes' : 'No',
        ];
      });
    downloadCsv('delegate_registrations.csv', headers, rows);
  };

  // Group multi-event registrations cleanly into one row per unique delegate
  const groupedDelegates = useMemo<GroupedDelegateRow[]>(() => {
    const byProfile = new Map<string, GroupedDelegateRow>();
    for (const r of registrations) {
      const p = r.profiles as Record<string, unknown> | undefined;
      const ev = r.events as Record<string, unknown> | undefined;
      const profileKey = String(r.profile_id ?? p?.id ?? p?.email ?? r.id);
      const eventId = String(r.event_id ?? ev?.id ?? '');
      const eventName = String(ev?.name ?? eventId);
      const isFinalist = Boolean(r.is_finalist);
      const teamName = typeof r.team_name === 'string' && r.team_name.trim() ? r.team_name.trim() : null;
      const teamMembersCount = Array.isArray(r.team_members) ? r.team_members.length : 0;

      const existing = byProfile.get(profileKey);
      if (existing) {
        if (!existing.events.some((item) => item.eventId === eventId)) {
          existing.events.push({
            registrationId: String(r.id),
            eventId,
            eventName,
            isFinalist,
            teamName,
            teamMembersCount,
          });
        }
      } else {
        byProfile.set(profileKey, {
          profileKey,
          fullName: String(p?.full_name ?? '—'),
          email: String(p?.email ?? '—'),
          college: String(p?.college ?? ''),
          department: String(p?.department ?? ''),
          phone: String(p?.phone ?? ''),
          events: [
            {
              registrationId: String(r.id),
              eventId,
              eventName,
              isFinalist,
              teamName,
              teamMembersCount,
            },
          ],
        });
      }
    }
    return Array.from(byProfile.values()).sort((a, b) =>
      a.fullName.localeCompare(b.fullName),
    );
  }, [registrations]);

  const filteredDelegates = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    return groupedDelegates.filter((d) => {
      const matchingEvents =
        rosterEventFilter === 'all'
          ? d.events
          : d.events.filter((ev) => ev.eventId === rosterEventFilter);

      if (matchingEvents.length === 0) return false;

      if (rosterFinalistFilter === 'finalist' && !matchingEvents.some((ev) => ev.isFinalist)) {
        return false;
      }
      if (rosterFinalistFilter === 'regular' && !matchingEvents.some((ev) => !ev.isFinalist)) {
        return false;
      }

      if (!q) return true;
      const evNames = d.events.map((ev) => ev.eventName).join(' ').toLowerCase();
      return (
        d.fullName.toLowerCase().includes(q) ||
        d.email.toLowerCase().includes(q) ||
        d.college.toLowerCase().includes(q) ||
        d.department.toLowerCase().includes(q) ||
        evNames.includes(q)
      );
    });
  }, [groupedDelegates, rosterEventFilter, rosterFinalistFilter, rosterSearch]);

  const filteredSubs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return submissions;
    return submissions.filter(
      (s) =>
        s.participant_name.toLowerCase().includes(q) ||
        s.participant_email.toLowerCase().includes(q) ||
        (s.blind_code ?? '').toLowerCase().includes(q) ||
        s.title.toLowerCase().includes(q),
    );
  }, [submissions, search]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div className="card">
        <div className="section-header">
          <div>
            <h2 style={{ fontSize: '17px' }}>Delegate Registration Import (Excel Paste / CSV)</h2>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 400 }}>
              Paste rows directly from Excel (Tab-separated) or CSV with columns:{' '}
              <code>Delegate Name</code>, <code>Email</code>, <code>Events</code> (event name or
              slug, comma-separated inside quotes if multiple).
            </p>
          </div>
          <button type="button" className="btn btn-sm" onClick={handleExportParticipants}>
            <Download size={14} /> Export Participants CSV
          </button>
        </div>

        {summary && (
          <div className="alert success" role="status" aria-live="polite">
            {summary}
          </div>
        )}
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}

        <textarea
          aria-label="Delegate registration paste input (Excel or CSV)"
          className="textarea"
          rows={6}
          placeholder={`Delegate Name\tEmail\tEvents\nPerson A\ta@example.com\tKRITI 2027, Debate`}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
        />

        <div
          style={{
            display: 'flex',
            gap: '14px',
            alignItems: 'center',
            flexWrap: 'wrap',
            marginTop: '12px',
          }}
        >
          <label style={{ fontSize: '13px', fontWeight: 600 }}>Import Mode:</label>
          <select
            className="select"
            style={{ width: 'auto' }}
            value={mode}
            onChange={(e) => setMode(e.target.value as 'append_update' | 'synchronise')}
          >
            <option value="append_update">Append / Update (Preserve existing registrations)</option>
            <option value="synchronise">
              Synchronise (Add/Remove registrations for imported events)
            </option>
          </select>
          <button
            type="button"
            className="btn btn-primary"
            disabled={parsed.validRows.length === 0 || busy}
            onClick={() => setConfirmOpen(true)}
          >
            <Upload size={15} /> Preview & Import ({parsed.validRows.length} Valid Rows)
          </button>
        </div>

        {rawText.trim().length > 0 && (
          <div style={{ marginTop: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div className="alert info" style={{ marginBottom: 0 }}>
              Detected <strong>{parsed.format.toUpperCase()}</strong> • Header:{' '}
              <strong>{parsed.headerDetected ? 'Yes' : 'No'}</strong> • Valid unique delegates:{' '}
              <strong>{parsed.validRows.length}</strong> • Invalid rows:{' '}
              <strong>{parsed.invalidRows.length}</strong> • Duplicate emails merged:{' '}
              <strong>{parsed.duplicates.length}</strong>
            </div>

            {parsed.unknownEventNames.length > 0 && (
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: '8px',
                  background: 'var(--warning-bg)',
                  border: '1px solid var(--warning-border)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                  <strong style={{ fontSize: '13px', color: 'var(--warning-text)' }}>
                    Unidentified Events Found ({parsed.unknownEventNames.length}) — Create directly
                    from here:
                  </strong>
                  <label style={{ fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    Default Type:
                    <select
                      className="select"
                      style={{ width: 'auto', padding: '4px 8px', fontSize: '12px' }}
                      value={quickEventType}
                      onChange={(e) => setQuickEventType(e.target.value as SubmissionType)}
                    >
                      <option value="document">Document (.doc/.docx)</option>
                      <option value="video_link">Google Drive Video</option>
                      <option value="video_file">Video File Upload</option>
                    </select>
                  </label>
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {parsed.unknownEventNames.map((evName) => (
                    <button
                      key={evName}
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={creatingEventName !== null}
                      onClick={() => handleQuickCreateEvent(evName)}
                    >
                      <PlusCircle size={13} />
                      {creatingEventName === evName
                        ? `Creating "${evName}"...`
                        : `Create Event "${evName}"`}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {parsed.invalidRows.length > 0 && (
              <div>
                <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--error-text)', marginBottom: '6px' }}>
                  Invalid Rows ({parsed.invalidRows.length})
                </div>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Row #</th>
                        <th>Delegate Name</th>
                        <th>Email</th>
                        <th>Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {parsed.invalidRows.map((inv) => (
                        <tr key={inv.rowNumber}>
                          <td>{inv.rowNumber}</td>
                          <td>{inv.fullName || '—'}</td>
                          <td>{inv.email || '—'}</td>
                          <td style={{ color: 'var(--error-text)' }}>{inv.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {parsed.validRows.length > 0 && (
              <div>
                <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--success-text)', marginBottom: '6px' }}>
                  Valid Rows Ready to Import ({parsed.validRows.length})
                </div>
                <div className="table-wrap" style={{ maxHeight: '240px' }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Delegate Name</th>
                        <th>Email</th>
                        <th>Matched Events</th>
                        <th>College / Dept</th>
                      </tr>
                    </thead>
                    <tbody>
                      {parsed.validRows.slice(0, 50).map((vr) => (
                        <tr key={vr.email}>
                          <td>
                            <strong>{vr.fullName}</strong>
                          </td>
                          <td>{vr.email}</td>
                          <td>{vr.matchedEventNames.join(', ')}</td>
                          <td style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                            {[vr.college, vr.department].filter(Boolean).join(' • ') || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Grouped Registered Delegates Roster (1 row per unique delegate with event chips & filters) */}
      <div className="card">
        <div className="section-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Users size={18} color="var(--primary)" />
            <h2 style={{ fontSize: '17px' }}>
              Registered Delegates ({filteredDelegates.length})
            </h2>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <select
              aria-label="Filter Roster by Event"
              className="select"
              style={{ width: 'auto' }}
              value={rosterEventFilter}
              onChange={(e) => setRosterEventFilter(e.target.value)}
            >
              <option value="all">All Events</option>
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter Roster by Finalist Status"
              className="select"
              style={{ width: 'auto' }}
              value={rosterFinalistFilter}
              onChange={(e) => setRosterFinalistFilter(e.target.value as FinalistRosterFilter)}
            >
              <option value="all">All Delegates</option>
              <option value="finalist">Shortlisted Finalists</option>
              <option value="regular">Non-Finalist Delegates</option>
            </select>
            <input
              aria-label="Search registered delegates"
              className="input"
              style={{ width: 'min(100%, 230px)', flex: '1 1 min(100%, 190px)' }}
              placeholder="Search name, email, event..."
              value={rosterSearch}
              onChange={(e) => setRosterSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="table-wrap" style={{ maxHeight: '360px' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Delegate</th>
                <th>Registered Events</th>
                <th>Events Count</th>
              </tr>
            </thead>
            <tbody>
              {filteredDelegates.map((d) => {
                const visibleEvents =
                  rosterEventFilter === 'all'
                    ? d.events
                    : d.events.filter((ev) => ev.eventId === rosterEventFilter);
                return (
                  <tr key={d.profileKey}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{d.fullName}</div>
                      <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{d.email}</div>
                      {(d.college || d.department) && (
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                          {[d.college, d.department].filter(Boolean).join(' • ')}
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        {visibleEvents.map((ev) => (
                          <span
                            key={ev.registrationId}
                            className={`status-badge ${ev.isFinalist ? 'completed' : 'info'}`}
                          >
                            {ev.eventName}: {ev.isFinalist ? 'Finalist' : 'Active'}
                            {ev.teamName
                              ? ` • Team ${ev.teamName}${ev.teamMembersCount ? ` (${ev.teamMembersCount})` : ''}`
                              : ''}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td>
                      <span className="status-badge neutral">
                        {d.events.length} Event{d.events.length === 1 ? '' : 's'}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {filteredDelegates.length === 0 && (
                <tr>
                  <td colSpan={3} style={{ textAlign: 'center', padding: '18px' }}>
                    No registered delegates match this filter yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Connect Existing Supabase Delegate Table */}
      <div className="card">
        <div className="section-header">
          <div>
            <h2 style={{ fontSize: '17px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Database size={18} /> Connect Existing Supabase Delegate Table
            </h2>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 400 }}>
              Sync delegate records directly from another table in this Supabase project or from an
              external Supabase project (credentials stay in Supabase Edge Function secrets, never
              stored in the database).
            </p>
          </div>
        </div>

        {extMessage && (
          <div className="alert success" role="status" aria-live="polite">
            {extMessage}
          </div>
        )}
        {extError && (
          <div className="alert error" role="alert">
            {extError}
          </div>
        )}

        <div className="form-grid" style={{ marginBottom: '14px' }}>
          <div>
            <label className="field-label" htmlFor="ext-source-name">
              Source Name *
            </label>
            <input
              id="ext-source-name"
              className="input"
              placeholder="e.g. Kriti Website Registrations"
              value={extSourceName}
              onChange={(e) => setExtSourceName(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="ext-connection-mode">
              Connection Mode
            </label>
            <select
              id="ext-connection-mode"
              className="select"
              value={extMode}
              onChange={(e) =>
                setExtMode(e.target.value as 'same_db_table' | 'external_supabase')
              }
            >
              <option value="same_db_table">Same DB Table (Current Supabase Project)</option>
              <option value="external_supabase">External Supabase Project (HTTPS + Edge Secret)</option>
            </select>
          </div>

          {extMode === 'external_supabase' && (
            <>
              <div>
                <label className="field-label" htmlFor="ext-supabase-url">
                  External Supabase Project URL *
                </label>
                <input
                  id="ext-supabase-url"
                  className="input"
                  placeholder="https://your-project-ref.supabase.co"
                  value={extUrl}
                  onChange={(e) => setExtUrl(e.target.value)}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="ext-secret-env">
                  Edge Function Secret Name *
                </label>
                <input
                  id="ext-secret-env"
                  className="input"
                  placeholder="EXTERNAL_DELEGATES_SUPABASE_SERVICE_KEY"
                  value={extSecretEnvKey}
                  onChange={(e) => setExtSecretEnvKey(e.target.value)}
                />
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                  Configure via CLI: <code>supabase secrets set {extSecretEnvKey || 'EXTERNAL_DELEGATES_SUPABASE_SERVICE_KEY'}=...</code>
                </div>
              </div>
            </>
          )}

          <div>
            <label className="field-label" htmlFor="ext-source-table">
              Source Table Name *
            </label>
            <input
              id="ext-source-table"
              className="input"
              placeholder="delegate_registrations"
              value={extTable}
              onChange={(e) => setExtTable(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="ext-sync-mode">
              Sync Mode
            </label>
            <select
              id="ext-sync-mode"
              className="select"
              value={extSyncMode}
              onChange={(e) => setExtSyncMode(e.target.value as 'append_update' | 'synchronise')}
            >
              <option value="append_update">Append / Update (Keep existing registrations)</option>
              <option value="synchronise">Synchronise (Add/Remove matched event registrations)</option>
            </select>
          </div>

          <div>
            <label className="field-label" htmlFor="ext-col-name">
              Full Name Column *
            </label>
            <input
              id="ext-col-name"
              className="input"
              value={extColName}
              onChange={(e) => setExtColName(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="ext-col-email">
              Email Column *
            </label>
            <input
              id="ext-col-email"
              className="input"
              value={extColEmail}
              onChange={(e) => setExtColEmail(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="ext-col-events">
              Events Column (Optional)
            </label>
            <input
              id="ext-col-events"
              className="input"
              placeholder="registered_events"
              value={extColEvents}
              onChange={(e) => setExtColEvents(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="ext-default-event">
              Default Fallback Event (Optional)
            </label>
            <select
              id="ext-default-event"
              className="select"
              value={extDefaultEventId}
              onChange={(e) => setExtDefaultEventId(e.target.value)}
            >
              <option value="">None (Require Events Column Match)</option>
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="field-label" htmlFor="ext-col-phone">
              Phone Column (Optional)
            </label>
            <input
              id="ext-col-phone"
              className="input"
              value={extColPhone}
              onChange={(e) => setExtColPhone(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="ext-col-college">
              College Column (Optional)
            </label>
            <input
              id="ext-col-college"
              className="input"
              value={extColCollege}
              onChange={(e) => setExtColCollege(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="ext-col-department">
              Department Column (Optional)
            </label>
            <input
              id="ext-col-department"
              className="input"
              value={extColDepartment}
              onChange={(e) => setExtColDepartment(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="ext-col-team-name">
              Team Name Column (Optional)
            </label>
            <input
              id="ext-col-team-name"
              className="input"
              placeholder="team_name"
              value={extColTeamName}
              onChange={(e) => setExtColTeamName(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="ext-col-team-id">
              Team ID Column (Optional)
            </label>
            <input
              id="ext-col-team-id"
              className="input"
              placeholder="team_id"
              value={extColTeamId}
              onChange={(e) => setExtColTeamId(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="ext-col-team-members">
              Team Members Column (Optional)
            </label>
            <input
              id="ext-col-team-members"
              className="input"
              placeholder="team_members"
              value={extColTeamMembers}
              onChange={(e) => setExtColTeamMembers(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="ext-team-table">
              Companion Teams Table (Optional)
            </label>
            <input
              id="ext-team-table"
              className="input"
              placeholder="teams"
              value={extTeamTable}
              onChange={(e) => setExtTeamTable(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="ext-team-members-table">
              Companion Team Members Table (Optional)
            </label>
            <input
              id="ext-team-members-table"
              className="input"
              placeholder="team_members"
              value={extTeamMembersTable}
              onChange={(e) => setExtTeamMembersTable(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="ext-filter-col">
              Filter Column = Value (Optional)
            </label>
            <div style={{ display: 'flex', gap: '6px' }}>
              <input
                id="ext-filter-col"
                className="input"
                placeholder="status"
                aria-label="Filter column name"
                value={extFilterCol}
                onChange={(e) => setExtFilterCol(e.target.value)}
              />
              <input
                className="input"
                placeholder="confirmed"
                aria-label="Filter column value"
                value={extFilterVal}
                onChange={(e) => setExtFilterVal(e.target.value)}
              />
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '16px' }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={extBusy}
            onClick={handleSaveExternalSource}
          >
            <Database size={14} />{' '}
            {extEditingId ? 'Update Source Configuration' : 'Save Source Configuration'}
          </button>
          {extEditingId && (
            <button type="button" className="btn" disabled={extBusy} onClick={resetExternalForm}>
              Cancel Edit
            </button>
          )}
        </div>

        <h3 style={{ fontSize: '14px', fontWeight: 700, marginBottom: '10px' }}>
          Saved Delegate Table Connectors ({externalSources.length})
        </h3>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Connector</th>
                <th>Table & Mode</th>
                <th>Key Status</th>
                <th>Last Sync</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {externalSources.map((src) => {
                const keyReady =
                  src.connection_mode === 'same_db_table' || Boolean(secretReadiness[src.id]);
                return (
                  <tr key={src.id}>
                    <td>
                      <strong>{src.source_name}</strong>
                      {src.external_supabase_url && (
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                          {src.external_supabase_url}
                        </div>
                      )}
                    </td>
                    <td>
                      <code>{src.source_table}</code>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                        {src.connection_mode === 'same_db_table'
                          ? 'Same DB'
                          : 'External Supabase'}{' '}
                        • {src.sync_mode}
                      </div>
                    </td>
                    <td>
                      <span className={`status-badge ${keyReady ? 'completed' : 'warning'}`}>
                        {src.connection_mode === 'same_db_table'
                          ? 'Direct DB'
                          : keyReady
                            ? 'Secret Ready'
                            : 'Secret Missing'}
                      </span>
                    </td>
                    <td style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                      {src.last_synced_at
                        ? new Date(src.last_synced_at).toLocaleString()
                        : 'Never synced'}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={extBusy}
                          onClick={() => handlePreviewExternalSource(src)}
                        >
                          <Eye size={13} /> Preview Rows
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={extBusy}
                          onClick={() => handleSyncExternalSource(src)}
                        >
                          <RefreshCw size={13} /> Sync Now
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={extBusy}
                          onClick={() => handleEditExternalSource(src)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          disabled={extBusy}
                          aria-label={`Delete connector ${src.source_name}`}
                          onClick={() => handleDeleteExternalSource(src)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {externalSources.length === 0 && (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', padding: '16px' }}>
                    No delegate table connectors configured yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {extPreview && (
          <div style={{ marginTop: '14px' }}>
            <div className="alert info">
              Preview for <strong>{extPreviewSourceName}</strong>: fetched{' '}
              <strong>{extPreview.rawCount}</strong> row(s) • invalid:{' '}
              <strong>{extPreview.invalidRows.length}</strong>
              {extPreview.unknownEventNames.length > 0 && (
                <span>
                  {' '}
                  • Unknown events: {extPreview.unknownEventNames.join(', ')}
                </span>
              )}
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Delegate Name</th>
                    <th>Email</th>
                    <th>Matched Events</th>
                    <th>Team</th>
                    <th>College / Dept</th>
                  </tr>
                </thead>
                <tbody>
                  {extPreview.sampleRows.map((r) => (
                    <tr key={`${r.email}-${r.fullName}`}>
                      <td>{r.fullName}</td>
                      <td>{r.email}</td>
                      <td>{r.matchedEventNames.join(', ') || 'None'}</td>
                      <td style={{ fontSize: '12px' }}>
                        {r.teamName || r.teamId ? (
                          <div>
                            <strong>{r.teamName || r.teamId}</strong>
                            {r.teamRole ? ` (${r.teamRole})` : ''}
                            {r.teamMembersSummary && (
                              <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                                {r.teamMembersSummary}
                              </div>
                            )}
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>{[r.college, r.department].filter(Boolean).join(' • ') || '—'}</td>
                    </tr>
                  ))}
                  {extPreview.sampleRows.length === 0 && (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', padding: '12px' }}>
                        No valid delegate rows matched the column mapping.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Submissions & Audited Administrative Reopening */}
      {selectedEvent && (
        <div className="card">
          <div className="section-header">
            <h2 style={{ fontSize: '17px' }}>
              Submissions & Audited Reopening — {selectedEvent.name} ({selectedRound})
            </h2>
            <input
              aria-label="Search submissions by delegate, blind code, or title"
              className="input"
              style={{ width: 'min(100%, 280px)' }}
              placeholder="Search delegate, blind code, title..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Blind Code</th>
                  <th>Delegate</th>
                  <th>Abstract Title</th>
                  <th>Version</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredSubs.map((s) => (
                  <tr key={s.submission_id}>
                    <td>
                      <code>{s.blind_code}</code>
                    </td>
                    <td>
                      <strong>{s.participant_name}</strong>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                        {s.participant_email}
                      </div>
                      {s.team_name && (
                        <div style={{ fontSize: '11px', color: 'var(--primary)', fontWeight: 600 }}>
                          Team: {s.team_name}
                          {s.team_members && s.team_members.length > 0
                            ? ` (${s.team_members.map((m) => m.full_name).filter(Boolean).join(', ')})`
                            : ''}
                        </div>
                      )}
                    </td>
                    <td>{s.title}</td>
                    <td>v{s.submission_version}</td>
                    <td>
                      <StatusBadge status={s.status} />
                    </td>
                    <td>
                      {s.is_locked && (
                        <button
                          type="button"
                          className="btn btn-sm btn-warning"
                          onClick={() => setReopenTarget(s)}
                        >
                          <RefreshCw size={13} /> Reopen Submission
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {filteredSubs.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: '18px' }}>
                      No submissions found for this event round.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmModal
        open={confirmOpen}
        title="Confirm Delegate Import"
        description={`Proceed with ${mode === 'synchronise' ? 'SYNCHRONISE' : 'APPEND / UPDATE'} import for ${parsed.validRows.length} unique delegate(s)? ${mode === 'synchronise' ? 'Active registrations in the matched events not present in this batch will be marked removed.' : ''}`}
        confirmLabel="Run Import"
        variant={mode === 'synchronise' ? 'warning' : 'primary'}
        busy={busy}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleConfirmImport}
      />

      <ConfirmModal
        open={reopenTarget !== null}
        title="Reopen Final Submission (Audited)"
        description={`Reopening submission ${reopenTarget?.blind_code} for ${reopenTarget?.participant_name} unlocks a new submission version while preserving all previous file versions and audit logs.`}
        confirmLabel="Confirm Reopen"
        variant="warning"
        busy={busy}
        onCancel={() => {
          setReopenTarget(null);
          setReopenReason('');
        }}
        onConfirm={handleReopenSubmit}
      >
        <label className="field-label">Mandatory Administrative Reason *</label>
        <textarea
          className="textarea"
          rows={3}
          placeholder="Explain why this final submission is being reopened..."
          value={reopenReason}
          onChange={(e) => setReopenReason(e.target.value)}
        />
      </ConfirmModal>
    </div>
  );
}
