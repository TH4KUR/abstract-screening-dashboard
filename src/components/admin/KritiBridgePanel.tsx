import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FolderSearch,
  Link2,
  RefreshCw,
  Upload,
  UserPlus,
  Wrench,
} from 'lucide-react';
import {
  adminUploadMissingSubmission,
  attachDriveInboxFile,
  reconcileKritiRecords,
  recoverStuckSubmissions,
  scanKritiDriveInbox,
} from '../../services/storageAdminService';
import {
  KritiBridgeReadinessResponse,
  KritiDriveInboxScanResponse,
  KritiReconcileResponse,
} from '../../types/api';
import { parseKritiImportText } from '../../utils/parseKritiImportFile';

interface KritiBridgePanelProps {
  readiness: KritiBridgeReadinessResponse | null;
  loading: boolean;
  onRefreshReadiness: () => Promise<void>;
  onSelectEventAndRound: (eventId: string, round: 'prelims' | 'finals') => void;
  onReconciled: (message: string) => Promise<void>;
  onError: (msg: string) => void;
}

export function KritiBridgePanel({
  readiness,
  loading,
  onRefreshReadiness,
  onSelectEventAndRound,
  onReconciled,
  onError,
}: KritiBridgePanelProps) {
  const [busy, setBusy] = useState(false);
  const [driveScan, setDriveScan] = useState<KritiDriveInboxScanResponse | null>(null);
  const [rawImportText, setRawImportText] = useState('');
  const [parsedRows, setParsedRows] = useState<Array<Record<string, unknown>> | null>(null);
  const [diffResult, setDiffResult] = useState<KritiReconcileResponse | null>(null);

  // Zero-Key Manual / Drive Attach Recovery State
  const [recEventId, setRecEventId] = useState<string>(readiness?.events[0]?.id ?? '');
  const [recRound, setRecRound] = useState<'prelims' | 'finals'>('prelims');
  const [recName, setRecName] = useState('');
  const [recEmail, setRecEmail] = useState('');
  const [recCollege, setRecCollege] = useState('');
  const [recTitle, setRecTitle] = useState('');
  const [recPrimaryFile, setRecPrimaryFile] = useState<File | null>(null);
  const [recExtraFile, setRecExtraFile] = useState<File | null>(null);
  const [recExtraHeading, setRecExtraHeading] = useState('Attestation');
  const [recDriveAttach, setRecDriveAttach] = useState<{
    id: string;
    name: string;
    mimeType: string;
    source_node_id?: string;
  } | null>(null);

  const totalRecoverable =
    readiness?.events.reduce((sum, ev) => sum + ev.counts.recoverableUploading, 0) ?? 0;
  const missingDelegates = readiness?.missing_delegate_registrations ?? [];

  const handleRecoverStuck = async () => {
    setBusy(true);
    try {
      const res = await recoverStuckSubmissions();
      await onReconciled(
        `Recovered ${res.recovered_count} stuck uploading submission(s)${
          res.skipped_empty_count > 0 ? ` (${res.skipped_empty_count} empty session(s) skipped)` : ''
        }.`,
      );
      await onRefreshReadiness();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed recovering stuck submissions');
    } finally {
      setBusy(false);
    }
  };

  const handleScanDriveInbox = async () => {
    setBusy(true);
    try {
      const res = await scanKritiDriveInbox();
      setDriveScan(res);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Drive inbox scan failed');
    } finally {
      setBusy(false);
    }
  };

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      setRawImportText(text);
      const rows = parseKritiImportText(text);
      setParsedRows(rows);
      setDiffResult(null);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to parse uploaded CSV/JSON file');
    }
  };

  const handlePreviewReconcile = async () => {
    setBusy(true);
    try {
      let rows = parsedRows ?? undefined;
      if (!rows && rawImportText.trim()) {
        rows = parseKritiImportText(rawImportText);
        setParsedRows(rows);
      }
      const res = await reconcileKritiRecords({ dry_run: true, rows });
      setDiffResult(res);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Reconciliation preview failed');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyReconcile = async () => {
    setBusy(true);
    try {
      const rows =
        parsedRows ?? (rawImportText.trim() ? parseKritiImportText(rawImportText) : undefined);
      const res = await reconcileKritiRecords({ dry_run: false, rows });
      setDiffResult(res);
      await onReconciled(
        `Reconciled ${res.succeeded ?? 0} KRITI submission(s)${
          (res.failed ?? 0) > 0 ? ` (${res.failed} failed — see details below)` : ''
        }.`,
      );
      await onRefreshReadiness();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Reconciliation replay failed');
    } finally {
      setBusy(false);
    }
  };

  const handleManualRecoverySubmit = async () => {
    const targetEventId = recEventId || readiness?.events[0]?.id || '';
    if (!targetEventId || !recEmail.trim()) {
      onError('Select an event and enter the delegate email to recover this submission.');
      return;
    }
    if (!recDriveAttach && !recPrimaryFile) {
      onError('Attach either an untracked Drive file or upload a primary file from your device.');
      return;
    }

    setBusy(true);
    try {
      if (recDriveAttach) {
        const out = await attachDriveInboxFile({
          event_id: targetEventId,
          round: recRound,
          participant_email: recEmail.trim().toLowerCase(),
          participant_name: recName.trim() || recEmail.trim().split('@')[0],
          college: recCollege.trim() || undefined,
          title: recTitle.trim() || undefined,
          drive_file_id: recDriveAttach.id,
          source_node_id: recDriveAttach.source_node_id,
          filename: recDriveAttach.name,
          mime_type: recDriveAttach.mimeType,
        });
        await onReconciled(
          `Attached Drive file cleanly to node ${out.node_key} (Blind Code: ${out.blind_code}).`,
        );
      } else if (recPrimaryFile) {
        const fd = new FormData();
        fd.set('action', 'admin_upload_missing_submission');
        fd.set('event_id', targetEventId);
        fd.set('round', recRound);
        fd.set('participant_email', recEmail.trim().toLowerCase());
        fd.set('participant_name', recName.trim() || recEmail.trim().split('@')[0]);
        if (recCollege.trim()) fd.set('college', recCollege.trim());
        if (recTitle.trim()) fd.set('title', recTitle.trim());
        fd.set('primary_file', recPrimaryFile);
        if (recExtraFile) {
          fd.set('extra_file', recExtraFile);
          fd.set('extra_heading', recExtraHeading.trim() || 'Attestation');
        }
        const out = await adminUploadMissingSubmission(fd);
        await onReconciled(
          `Recovered submission uploaded to ${out.node_key} (Blind Code: ${out.blind_code}).`,
        );
      }

      setRecName('');
      setRecEmail('');
      setRecCollege('');
      setRecTitle('');
      setRecPrimaryFile(null);
      setRecExtraFile(null);
      setRecDriveAttach(null);
      await onRefreshReadiness();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Recovery submission upload failed');
    } finally {
      setBusy(false);
    }
  };

  const canPullExternal = Boolean(
    readiness?.secrets.kriti_supabase_url && readiness?.secrets.kriti_supabase_key,
  );

  return (
    <div
      className="card"
      style={{
        border: '1px solid var(--border-strong)',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
      }}
    >
      <div className="section-header" style={{ marginBottom: 0 }}>
        <div>
          <h3 style={{ fontSize: '15px', margin: 0 }}>KRITI Bridge Diagnostics &amp; Reconciliation</h3>
          <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '2px 0 0' }}>
            Inspect webhook readiness, view per-event counts across rounds, find registered delegates
            missing files, scan all Drive nodes (Node A–C), and recover entries without KRITI DB keys.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {totalRecoverable > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-warning"
              disabled={busy || loading}
              onClick={handleRecoverStuck}
            >
              <Wrench size={13} aria-hidden="true" /> Recover Stuck ({totalRecoverable})
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || loading}
            onClick={handleScanDriveInbox}
          >
            <FolderSearch size={13} aria-hidden="true" /> Scan Drive Inbox
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || loading}
            onClick={onRefreshReadiness}
          >
            <RefreshCw size={13} aria-hidden="true" /> Reload Bridge
          </button>
        </div>
      </div>

      {readiness && (
        <>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <span
              className={`status-badge ${readiness.secrets.kriti_ingest_secret ? 'success' : 'error'}`}
            >
              KRITI_INGEST_SECRET:{' '}
              {readiness.secrets.kriti_ingest_secret ? 'Configured' : 'Missing'}
            </span>
            <span
              className={`status-badge ${readiness.secrets.kriti_drive_folder_id ? 'success' : 'warning'}`}
            >
              KRITI_DRIVE_FOLDER_ID:{' '}
              {readiness.secrets.kriti_drive_folder_id ? 'Configured' : 'Not Set'}
            </span>
            <span className={`status-badge ${canPullExternal ? 'success' : 'neutral'}`}>
              External DB Pull: {canPullExternal ? 'Configured' : 'Confidential / Not Needed'}
            </span>
            <span className="status-badge neutral">
              KRITI Source Node Key: {readiness.secrets.kriti_drive_node_key || 'node_a'}
            </span>
          </div>

          <div className="plasma-table-shell">
            <table className="plasma-table plasma-table-compact">
              <thead>
                <tr>
                  <th>Event (Slug)</th>
                  <th>Status</th>
                  <th>Prelims</th>
                  <th>Finals</th>
                  <th>KRITI Source</th>
                  <th>Uploading</th>
                  <th>Open</th>
                </tr>
              </thead>
              <tbody>
                {readiness.events.map((ev) => (
                  <tr key={ev.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{ev.name}</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{ev.slug}</div>
                    </td>
                    <td>
                      <span className={`status-badge ${ev.status === 'active' ? 'success' : 'neutral'}`}>
                        {ev.status}
                      </span>
                    </td>
                    <td>{ev.counts.prelims}</td>
                    <td>{ev.counts.finals}</td>
                    <td>{ev.counts.kriti}</td>
                    <td>{ev.counts.uploading}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '4px' }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => onSelectEventAndRound(ev.id, 'prelims')}
                        >
                          Prelims
                        </button>
                        {ev.round_mode === 'prelims_and_finals' && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => onSelectEventAndRound(ev.id, 'finals')}
                          >
                            Finals
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Missing Submission Delegates Gap Finder */}
      {missingDelegates.length > 0 && (
        <div
          style={{
            padding: '10px 12px',
            borderRadius: '8px',
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border)',
          }}
        >
          <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>
            Registered Delegates Missing Submissions ({missingDelegates.length})
          </div>
          <p style={{ fontSize: '11.5px', color: 'var(--text-muted)', margin: '0 0 8px' }}>
            Failed KRITI webhooks upserted delegate registrations before file checks failed. Click{' '}
            <strong>Recover</strong> on any delegate below to attach or upload their file directly.
          </p>
          <div className="plasma-table-shell">
            <table className="plasma-table plasma-table-compact">
              <thead>
                <tr>
                  <th>Delegate</th>
                  <th>Event</th>
                  <th>College</th>
                  <th>Source</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {missingDelegates.slice(0, 20).map((md) => (
                  <tr key={`${md.event_id}-${md.profile_id}`}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{md.full_name}</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{md.email}</div>
                    </td>
                    <td>{md.event_name}</td>
                    <td>{md.college ?? '—'}</td>
                    <td>
                      <span className="status-badge neutral">{md.registration_source}</span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setRecEventId(md.event_id);
                          setRecName(md.full_name);
                          setRecEmail(md.email);
                          setRecCollege(md.college ?? '');
                        }}
                      >
                        <UserPlus size={12} aria-hidden="true" /> Recover
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Drive Inbox Scan Result */}
      {driveScan && (
        <div
          style={{
            padding: '10px 12px',
            borderRadius: '8px',
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border)',
          }}
        >
          <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>
            KRITI Drive Inbox Scan ({driveScan.node_key ?? 'nodes'}) — Total:{' '}
            {driveScan.total_files}, Tracked: {driveScan.tracked_count ?? 0}, Untracked:{' '}
            {driveScan.untracked_files.length}
          </div>
          {driveScan.untracked_files.length === 0 ? (
            <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              All files inside scanned Drive nodes are already matched in Central Dashboard.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {driveScan.untracked_files.slice(0, 25).map((f) => (
                <div
                  key={f.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '8px',
                    flexWrap: 'wrap',
                    fontSize: '12px',
                  }}
                >
                  <span>
                    <a href={f.previewUrl} target="_blank" rel="noopener noreferrer">
                      {f.folderPath}/{f.name}
                    </a>{' '}
                    <span style={{ color: 'var(--text-muted)' }}>
                      ({(f.size / (1024 * 1024)).toFixed(2)} MB)
                    </span>
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      setRecDriveAttach({
                        id: f.id,
                        name: f.name,
                        mimeType: f.mimeType,
                        source_node_id: f.source_node_id,
                      })
                    }
                  >
                    <Link2 size={12} aria-hidden="true" /> Attach to Delegate
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Manual / Direct File Recovery Upload Card (Zero Confidential Keys Needed) */}
      <div
        style={{
          padding: '12px',
          borderRadius: '8px',
          background: 'var(--bg-subtle)',
          border: '1px solid var(--border)',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
        }}
      >
        <div>
          <strong style={{ fontSize: '13px' }}>
            1-Click Recovery Upload / Attach (No KRITI Database Keys Needed)
          </strong>
          <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
            Recover any missing submission using files from Drive Inbox Scan or files saved locally
            from organizer emails / exports. Stored as <code>Delegate Name - College Name</code> on the
            active storage node.
          </div>
        </div>

        {recDriveAttach && (
          <div className="alert info" style={{ marginBottom: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>
              Attaching Drive file: <strong>{recDriveAttach.name}</strong>
            </span>
            <button type="button" className="btn btn-sm" onClick={() => setRecDriveAttach(null)}>
              Clear
            </button>
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '8px' }}>
          <select
            aria-label="Recovery Event"
            className="select"
            value={recEventId || readiness?.events[0]?.id || ''}
            onChange={(e) => setRecEventId(e.target.value)}
          >
            {(readiness?.events ?? []).map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Recovery Round"
            className="select"
            value={recRound}
            onChange={(e) => setRecRound(e.target.value as 'prelims' | 'finals')}
          >
            <option value="prelims">Prelims</option>
            <option value="finals">Finals</option>
          </select>
          <input
            type="text"
            className="input"
            placeholder="Delegate Name *"
            value={recName}
            onChange={(e) => setRecName(e.target.value)}
          />
          <input
            type="email"
            className="input"
            placeholder="Delegate Email *"
            value={recEmail}
            onChange={(e) => setRecEmail(e.target.value)}
          />
          <input
            type="text"
            className="input"
            placeholder="College Name"
            value={recCollege}
            onChange={(e) => setRecCollege(e.target.value)}
          />
          <input
            type="text"
            className="input"
            placeholder="Optional Title (Blinded)"
            value={recTitle}
            onChange={(e) => setRecTitle(e.target.value)}
          />
        </div>

        {!recDriveAttach && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '8px' }}>
            <div>
              <label style={{ fontSize: '11.5px', display: 'block', marginBottom: '4px' }}>
                Primary Submission File *
              </label>
              <input
                type="file"
                aria-label="Primary recovery file"
                onChange={(e) => setRecPrimaryFile(e.target.files?.[0] ?? null)}
              />
            </div>
            <div>
              <label style={{ fontSize: '11.5px', display: 'block', marginBottom: '4px' }}>
                Optional Additional File (e.g. Attestation)
              </label>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                <input
                  type="text"
                  className="input"
                  style={{ width: '130px' }}
                  value={recExtraHeading}
                  onChange={(e) => setRecExtraHeading(e.target.value)}
                  placeholder="Slot heading"
                />
                <input
                  type="file"
                  aria-label="Additional recovery file"
                  onChange={(e) => setRecExtraFile(e.target.files?.[0] ?? null)}
                />
              </div>
            </div>
          </div>
        )}

        <div>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={busy || !recEmail.trim() || (!recDriveAttach && !recPrimaryFile)}
            onClick={handleManualRecoverySubmit}
          >
            {recDriveAttach ? 'Attach Drive File & Finalize' : 'Upload & Recover Submission'}
          </button>
        </div>
      </div>

      {/* Reconcile Export CSV/JSON Batch (Zero Secret Keys Required) */}
      <div
        style={{
          padding: '12px',
          borderRadius: '8px',
          background: 'var(--bg-subtle)',
          border: '1px solid var(--border)',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
          <div>
            <strong style={{ fontSize: '13px' }}>Reconcile From Organizer CSV/JSON Export</strong>
            <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
              {canPullExternal
                ? 'Pull missing submissions directly from configured external KRITI Supabase secrets or paste/upload a CSV/JSON export below.'
                : 'No KRITI DB secrets required: paste or upload a CSV/JSON export shared by KRITI organizers.'}
            </div>
          </div>
          <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
            <Upload size={13} aria-hidden="true" /> Load CSV/JSON
            <input
              type="file"
              accept=".json,.csv,application/json,text/csv"
              style={{ display: 'none' }}
              onChange={(e) => handleFileUpload(e.target.files?.[0])}
            />
          </label>
        </div>

        <textarea
          className="textarea"
          rows={3}
          aria-label="Paste KRITI submission JSON or CSV export"
          placeholder="Optional: paste JSON array or CSV rows exported by organizers..."
          value={rawImportText}
          onChange={(e) => {
            setRawImportText(e.target.value);
            setParsedRows(null);
            setDiffResult(null);
          }}
        />

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || (!canPullExternal && !rawImportText.trim())}
            onClick={handlePreviewReconcile}
          >
            Preview Diff
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={busy || (!canPullExternal && !rawImportText.trim())}
            onClick={handleApplyReconcile}
          >
            Reconcile Missing Submissions
          </button>
          {parsedRows && (
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              Loaded {parsedRows.length} row(s) ready to diff.
            </span>
          )}
        </div>

        {diffResult?.dry_run && diffResult.summary && (
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', fontSize: '12px' }}>
            <span className="status-badge success">Synced: {diffResult.summary.synced}</span>
            <span className="status-badge warning">Missing: {diffResult.summary.missing}</span>
            <span className="status-badge warning">
              Missing Extras: {diffResult.summary.partial_missing_extras}
            </span>
            <span className="status-badge neutral">Stuck: {diffResult.summary.stuck_uploading}</span>
            <span className="status-badge error">
              Unmatched Event: {diffResult.summary.event_unmatched}
            </span>
          </div>
        )}

        {diffResult && !diffResult.dry_run && diffResult.results && (
          <div style={{ fontSize: '12px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {diffResult.results.map((r) => (
              <div key={r.external_ref} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                {r.ok ? (
                  <CheckCircle2 size={13} color="var(--success)" aria-hidden="true" />
                ) : (
                  <AlertTriangle size={13} color="var(--danger)" aria-hidden="true" />
                )}
                <span>
                  <strong>{r.external_ref}</strong>:{' '}
                  {r.ok ? `Synced (Blind Code ${r.blind_code ?? '—'})` : r.error}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recent KRITI Audit Trail */}
      {readiness && readiness.recent_logs.length > 0 && (
        <div>
          <div style={{ fontSize: '12.5px', fontWeight: 600, marginBottom: '6px' }}>
            Recent KRITI Webhook Activity ({readiness.recent_logs.length})
          </div>
          <div className="plasma-table-shell">
            <table className="plasma-table plasma-table-compact">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Outcome</th>
                  <th>Ref / Event</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {readiness.recent_logs.slice(0, 15).map((log) => {
                  const meta = log.metadata ?? {};
                  const isError = log.action === 'kriti_ingest_error';
                  return (
                    <tr key={log.id}>
                      <td style={{ whiteSpace: 'nowrap', fontSize: '11.5px' }}>
                        {new Date(log.created_at).toLocaleString()}
                      </td>
                      <td>
                        <span className={`status-badge ${isError ? 'error' : 'success'}`}>
                          {isError ? String(meta.code ?? 'ERROR') : log.action.toUpperCase()}
                        </span>
                      </td>
                      <td style={{ fontSize: '11.5px' }}>
                        <code>{String(meta.external_ref ?? '—')}</code> •{' '}
                        {String(meta.event_key ?? '—')}
                      </td>
                      <td style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                        {isError
                          ? String(meta.message ?? 'Rejected webhook')
                          : `Blind ${String(meta.blind_code ?? '—')} (v${String(meta.version ?? 1)})`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
