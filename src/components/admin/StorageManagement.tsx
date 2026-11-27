import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, ExternalLink, FolderKey, HardDrive, Lock, Pencil, Plus, RefreshCw, X } from 'lucide-react';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import {
  acknowledgeStorageAlert,
  activateStorageNode,
  deactivateStorageNode,
  fetchStorageOverview,
  refreshStorageUsage,
  registerStorageNode,
  syncDriveFolderPermissions,
  updateStorageNode,
  updateStorageNodePriority,
  updateStorageThresholds,
} from '../../services/storageAdminService';
import { StorageOverviewResponse } from '../../types/api';
import { StorageNode } from '../../types/domain';
import { buildDriveFolderUrl, parseDriveFolderIdClient } from '../../utils/driveUrl';
import { copyPlainText } from '../../utils/clipboard';
import { formatBytes } from '../../utils/fileValidation';
import { StatusBadge } from '../common/StatusBadge';

export function StorageManagement() {
  const [overview, setOverview] = useState<StorageOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [thresholds, setThresholds] = useState({
    info_threshold_pct: 70,
    warning_threshold_pct: 75,
    recommend_threshold_pct: 85,
    stop_threshold_pct: 90,
  });

  const [newNodeOpen, setNewNodeOpen] = useState(false);
  const [nodeForm, setNodeForm] = useState({
    node_key: 'node_c',
    provider_type: 'google_drive' as 'google_drive' | 'supabase',
    node_name: 'Google Drive Node C',
    project_identifier: 'storage-node-c@gmail.com',
    drive_input: '',
    capacity_gb: 15,
    priority: 3,
  });

  const [editingNode, setEditingNode] = useState<StorageNode | null>(null);
  const editNodeModalRef = useRef<HTMLDivElement>(null);
  useBodyScrollLock(Boolean(editingNode));
  useDialogA11y({
    open: Boolean(editingNode),
    onClose: () => setEditingNode(null),
    disabled: busy,
    dialogRef: editNodeModalRef,
  });
  const [editForm, setEditForm] = useState({
    node_name: '',
    provider_type: 'google_drive' as 'google_drive' | 'supabase',
    project_identifier: '',
    drive_input: '',
    capacity_gb: 15,
    priority: 1,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchStorageOverview();
      setOverview(data);
      if (data.config) {
        setThresholds({
          info_threshold_pct: Number(data.config.info_threshold_pct),
          warning_threshold_pct: Number(data.config.warning_threshold_pct),
          recommend_threshold_pct: Number(data.config.recommend_threshold_pct),
          stop_threshold_pct: Number(data.config.stop_threshold_pct),
        });
      }
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Failed loading storage overview', type: 'error' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const runAction = async (fn: () => Promise<void>, successText: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ text: successText, type: 'success' });
      await load();
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : 'Storage operation failed', type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const openEditModal = (node: StorageNode) => {
    if (node.is_active) return;
    setEditingNode(node);
    setEditForm({
      node_name: node.node_name,
      provider_type: node.provider_type,
      project_identifier: node.project_identifier,
      drive_input: node.bucket_or_folder_id,
      capacity_gb: Math.round((node.capacity_limit_bytes / (1024 * 1024 * 1024)) * 100) / 100,
      priority: node.priority,
    });
  };

  const handleSaveNodeEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingNode) return;
    const cleanTarget =
      editForm.provider_type === 'google_drive'
        ? parseDriveFolderIdClient(editForm.drive_input)
        : editForm.drive_input.trim();

    await runAction(async () => {
      await updateStorageNode({
        node_id: editingNode.id,
        provider_type: editForm.provider_type,
        node_name: editForm.node_name,
        project_identifier: editForm.project_identifier,
        bucket_or_folder_id: cleanTarget,
        capacity_limit_bytes: Math.round(editForm.capacity_gb * 1024 * 1024 * 1024),
        priority: editForm.priority,
      });
      setEditingNode(null);
    }, `Updated "${editForm.node_name}". You can now click Activate when Edge Function secrets are deployed.`);
  };

  const handleRegisterNode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTarget =
      nodeForm.provider_type === 'google_drive'
        ? parseDriveFolderIdClient(nodeForm.drive_input)
        : nodeForm.drive_input.trim();

    await runAction(async () => {
      await registerStorageNode({
        node_key: nodeForm.node_key,
        provider_type: nodeForm.provider_type,
        node_name: nodeForm.node_name,
        project_identifier: nodeForm.project_identifier,
        bucket_or_folder_id: cleanTarget,
        capacity_limit_bytes: Math.round(nodeForm.capacity_gb * 1024 * 1024 * 1024),
        priority: nodeForm.priority,
      });
      setNewNodeOpen(false);
    }, 'Storage node registered. Configure the Edge Function secrets shown below before activating.');
  };

  const buildSecretsCliCommand = (nodeKey: string, folderOrBucket: string, provider: 'google_drive' | 'supabase') => {
    const keyUpper = nodeKey.toUpperCase();
    if (provider === 'google_drive') {
      return [
        `supabase secrets set \\`,
        `  GOOGLE_OAUTH_CLIENT_ID="YOUR_GCP_OAUTH_CLIENT_ID" \\`,
        `  GOOGLE_OAUTH_CLIENT_SECRET="YOUR_GCP_OAUTH_CLIENT_SECRET" \\`,
        `  STORAGE_${keyUpper}_DRIVE_REFRESH_TOKEN="YOUR_${keyUpper}_GMAIL_REFRESH_TOKEN" \\`,
        `  STORAGE_${keyUpper}_DRIVE_FOLDER_ID="${folderOrBucket || 'YOUR_FOLDER_ID'}"`,
      ].join('\n');
    }
    return [
      `supabase secrets set \\`,
      `  STORAGE_${keyUpper}_URL="https://YOUR_PROJECT.supabase.co" \\`,
      `  STORAGE_${keyUpper}_SERVICE_ROLE_KEY="YOUR_SERVICE_ROLE_KEY"`,
    ].join('\n');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div className="card">
        <div className="section-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <HardDrive size={18} color="var(--primary)" />
              <h2 style={{ fontSize: '17px' }}>Multi-Node Storage Management</h2>
            </div>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 400 }}>
              Node settings and priorities are locked while active. <strong>Deactivate</strong> a
              node first to edit its Drive folder link, account label, capacity, or priority.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setMsg(null);
                try {
                  const res = await syncDriveFolderPermissions();
                  const warnSuffix =
                    res.warnings.length > 0 ? ` Warnings: ${res.warnings.join(' | ')}` : '';
                  setMsg({
                    text: `Synced Drive view access across ${res.rootFoldersSynced} root folder(s) (Admins) and ${res.eventFoldersSynced} event folder(s) (Team Heads): ${res.grantedCount} granted, ${res.revokedCount} revoked.${warnSuffix}`,
                    type: res.warnings.length > 0 ? 'error' : 'success',
                  });
                } catch (err) {
                  setMsg({
                    text: err instanceof Error ? err.message : 'Folder access sync failed',
                    type: 'error',
                  });
                } finally {
                  setBusy(false);
                }
              }}
            >
              <FolderKey size={14} /> Sync Folder Access
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => runAction(() => refreshStorageUsage(), 'Usage & node health refreshed.')}
            >
              <RefreshCw size={14} /> Refresh Usage
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => setNewNodeOpen((v) => !v)}
            >
              <Plus size={14} /> Add Storage Node
            </button>
          </div>
        </div>

        {msg && <div className={`alert ${msg.type}`}>{msg.text}</div>}

        {newNodeOpen && (
          <form
            onSubmit={handleRegisterNode}
            style={{
              padding: '14px',
              borderRadius: '8px',
              background: '#f8fafb',
              border: '1px solid var(--border)',
              marginBottom: '16px',
            }}
          >
            <div className="alert info">
              Paste either the <strong>full Google Drive folder URL</strong> or the raw{' '}
              <strong>Folder ID</strong>. OAuth Refresh Tokens are never stored in the database—deploy
              them using the generated CLI secrets snippet after registering.
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
                gap: '10px',
              }}
            >
              <div>
                <label className="field-label">Node Key *</label>
                <input
                  className="input"
                  required
                  value={nodeForm.node_key}
                  onChange={(e) => setNodeForm({ ...nodeForm, node_key: e.target.value })}
                />
              </div>
              <div>
                <label className="field-label">Provider</label>
                <select
                  className="select"
                  value={nodeForm.provider_type}
                  onChange={(e) =>
                    setNodeForm({
                      ...nodeForm,
                      provider_type: e.target.value as 'google_drive' | 'supabase',
                    })
                  }
                >
                  <option value="google_drive">Google Drive (Gmail OAuth Node)</option>
                  <option value="supabase">Supabase Storage Project</option>
                </select>
              </div>
              <div>
                <label className="field-label">Display Name *</label>
                <input
                  className="input"
                  required
                  value={nodeForm.node_name}
                  onChange={(e) => setNodeForm({ ...nodeForm, node_name: e.target.value })}
                />
              </div>
              <div>
                <label className="field-label">Gmail Account / Project Ref *</label>
                <input
                  className="input"
                  required
                  value={nodeForm.project_identifier}
                  onChange={(e) => setNodeForm({ ...nodeForm, project_identifier: e.target.value })}
                />
              </div>
              <div>
                <label className="field-label">
                  {nodeForm.provider_type === 'google_drive'
                    ? 'Google Drive Folder URL or Folder ID *'
                    : 'Private Bucket Name *'}
                </label>
                <input
                  className="input"
                  required
                  placeholder={
                    nodeForm.provider_type === 'google_drive'
                      ? 'https://drive.google.com/drive/folders/...'
                      : 'abstract-storage'
                  }
                  value={nodeForm.drive_input}
                  onChange={(e) => setNodeForm({ ...nodeForm, drive_input: e.target.value })}
                />
              </div>
              <div>
                <label className="field-label">Capacity (GB)</label>
                <input
                  type="number"
                  min={1}
                  className="input"
                  value={nodeForm.capacity_gb}
                  onChange={(e) =>
                    setNodeForm({ ...nodeForm, capacity_gb: Number(e.target.value) })
                  }
                />
              </div>
              <div>
                <label className="field-label">Routing Priority</label>
                <input
                  type="number"
                  min={1}
                  className="input"
                  value={nodeForm.priority}
                  onChange={(e) => setNodeForm({ ...nodeForm, priority: Number(e.target.value) })}
                />
              </div>
            </div>
            <div style={{ marginTop: '12px', display: 'flex', gap: '8px' }}>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                Register Node (Standby)
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setNewNodeOpen(false)}>
                Cancel
              </button>
            </div>
          </form>
        )}

        {loading || !overview ? (
          <div>Loading storage nodes...</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Node</th>
                  <th>Drive Folder / Target</th>
                  <th>Secrets Readiness</th>
                  <th>Status</th>
                  <th>Priority</th>
                  <th>Utilisation</th>
                  <th>Files</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {overview.nodes.map((node) => {
                  const pct = Math.min(
                    100,
                    (node.used_storage_bytes / node.capacity_limit_bytes) * 100,
                  );
                  const fileCount = overview.files.filter(
                    (f) => f.storage_node_id === node.id,
                  ).length;
                  const ready = overview.secretReadiness?.[node.id];
                  const isDrive = node.provider_type === 'google_drive';
                  const hasValidFolder =
                    Boolean(node.bucket_or_folder_id) &&
                    !node.bucket_or_folder_id.startsWith('CONFIGURE_');

                  return (
                    <tr key={node.id}>
                      <td>
                        <strong>{node.node_name}</strong>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                          Key: <code>{node.node_key}</code> • {node.project_identifier}
                        </div>
                      </td>
                      <td>
                        <div>
                          <code>{node.bucket_or_folder_id}</code>
                        </div>
                        {isDrive && hasValidFolder && (
                          <a
                            href={buildDriveFolderUrl(node.bucket_or_folder_id)}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ fontSize: '11px', color: 'var(--primary)', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                          >
                            Open Folder in Drive <ExternalLink size={11} />
                          </a>
                        )}
                      </td>
                      <td style={{ fontSize: '11px' }}>
                        {ready ? (
                          isDrive ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                              <span>OAuth Client: {ready.oauthClientConfigured ? '✓ Ready' : '✗ Missing'}</span>
                              <span>Refresh Token: {ready.refreshTokenConfigured ? '✓ Ready' : '✗ Missing'}</span>
                              <span>Folder ID: {ready.folderEnvConfigured ? '✓ Ready' : '✗ Missing'}</span>
                            </div>
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                              <span>URL: {ready.supabaseUrlConfigured ? '✓ Ready' : '✗ Missing'}</span>
                              <span>Service Key: {ready.supabaseKeyConfigured ? '✓ Ready' : '✗ Missing'}</span>
                            </div>
                          )
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>
                        <StatusBadge status={node.status} />
                      </td>
                      <td>
                        <input
                          type="number"
                          min={1}
                          className="input"
                          style={{ width: '68px', padding: '4px 6px' }}
                          disabled={node.is_active || busy}
                          title={
                            node.is_active
                              ? 'Deactivate node to change routing priority'
                              : 'Routing priority (lower = preferred)'
                          }
                          defaultValue={node.priority}
                          onBlur={(e) => {
                            const val = Number(e.target.value);
                            if (!node.is_active && val !== node.priority && val >= 1) {
                              runAction(
                                () => updateStorageNodePriority(node.id, val),
                                'Priority updated.',
                              );
                            }
                          }}
                        />
                      </td>
                      <td style={{ minWidth: '160px' }}>
                        <div style={{ fontSize: '12px', marginBottom: '4px' }}>
                          {formatBytes(node.used_storage_bytes)} /{' '}
                          {formatBytes(node.capacity_limit_bytes)} ({pct.toFixed(1)}%)
                        </div>
                        <div
                          style={{
                            height: '8px',
                            background: '#e6ecef',
                            borderRadius: '4px',
                            overflow: 'hidden',
                          }}
                        >
                          <div
                            style={{
                              width: `${pct}%`,
                              height: '100%',
                              background:
                                pct >= thresholds.stop_threshold_pct
                                  ? 'var(--error)'
                                  : pct >= thresholds.warning_threshold_pct
                                    ? 'var(--warning)'
                                    : 'var(--primary)',
                            }}
                          />
                        </div>
                      </td>
                      <td>{fileCount}</td>
                      <td>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={node.is_active || busy}
                            title={
                              node.is_active
                                ? 'Deactivate node first to edit settings'
                                : 'Edit node settings & env mapping'
                            }
                            onClick={() => openEditModal(node)}
                          >
                            {node.is_active ? <Lock size={13} /> : <Pencil size={13} />}
                            {node.is_active ? 'Locked' : 'Edit'}
                          </button>

                          {node.is_active ? (
                            <button
                              type="button"
                              className="btn btn-sm btn-secondary"
                              disabled={busy}
                              onClick={() =>
                                runAction(
                                  () => deactivateStorageNode(node.id),
                                  `${node.node_name} deactivated (existing files remain accessible). Settings unlocked for editing.`,
                                )
                              }
                            >
                              Deactivate
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              disabled={busy}
                              onClick={() =>
                                runAction(
                                  () => activateStorageNode(node.id),
                                  `${node.node_name} activated for new uploads.`,
                                )
                              }
                            >
                              Activate
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Edit Deactivated Node Modal (with Drive Folder Link Parser & Env CLI Helper) */}
      {editingNode &&
        createPortal(
          <div
            className="modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-node-modal-title"
            onClick={(e) => {
              if (e.target === e.currentTarget && !busy) setEditingNode(null);
            }}
          >
            <div
              className="modal-card"
              ref={editNodeModalRef}
              tabIndex={-1}
              style={{ maxWidth: 'min(100%, 640px)' }}
            >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '10px',
                marginBottom: '12px',
              }}
            >
              <div>
                <h3 id="edit-node-modal-title" style={{ fontSize: '17px' }}>
                  Edit Storage Node — <code>{editingNode.node_key}</code>
                </h3>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  Editable because node is deactivated/standby.
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                aria-label="Close edit storage node modal"
                disabled={busy}
                onClick={() => setEditingNode(null)}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSaveNodeEdit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))',
                  gap: '10px',
                }}
              >
                <div>
                  <label className="field-label">Display Name *</label>
                  <input
                    className="input"
                    required
                    value={editForm.node_name}
                    onChange={(e) => setEditForm({ ...editForm, node_name: e.target.value })}
                  />
                </div>
                <div>
                  <label className="field-label">Provider Type</label>
                  <select
                    className="select"
                    value={editForm.provider_type}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        provider_type: e.target.value as 'google_drive' | 'supabase',
                      })
                    }
                  >
                    <option value="google_drive">Google Drive (Gmail OAuth Node)</option>
                    <option value="supabase">Supabase Storage Project</option>
                  </select>
                </div>
                <div>
                  <label className="field-label">Gmail Account / Project Ref *</label>
                  <input
                    className="input"
                    required
                    value={editForm.project_identifier}
                    onChange={(e) =>
                      setEditForm({ ...editForm, project_identifier: e.target.value })
                    }
                  />
                </div>
                <div>
                  <label className="field-label">
                    {editForm.provider_type === 'google_drive'
                      ? 'Google Drive Folder URL or ID *'
                      : 'Private Bucket Name *'}
                  </label>
                  <input
                    className="input"
                    required
                    value={editForm.drive_input}
                    onChange={(e) => setEditForm({ ...editForm, drive_input: e.target.value })}
                  />
                  {editForm.provider_type === 'google_drive' && editForm.drive_input && (
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '3px' }}>
                      Parsed Folder ID: <code>{parseDriveFolderIdClient(editForm.drive_input)}</code>
                    </div>
                  )}
                </div>
                <div>
                  <label className="field-label">Capacity Limit (GB)</label>
                  <input
                    type="number"
                    min={1}
                    step="0.5"
                    className="input"
                    value={editForm.capacity_gb}
                    onChange={(e) =>
                      setEditForm({ ...editForm, capacity_gb: Number(e.target.value) })
                    }
                  />
                </div>
                <div>
                  <label className="field-label">Routing Priority (Lower = First)</label>
                  <input
                    type="number"
                    min={1}
                    className="input"
                    value={editForm.priority}
                    onChange={(e) =>
                      setEditForm({ ...editForm, priority: Number(e.target.value) })
                    }
                  />
                </div>
              </div>

              {/* Required Backend Edge Function Secrets Snippet */}
              <div
                style={{
                  background: '#f4f8f9',
                  border: '1px solid var(--border)',
                  borderRadius: '6px',
                  padding: '12px',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: '6px',
                  }}
                >
                  <strong style={{ fontSize: '12px' }}>
                    Required Backend Edge Function Secrets (Run in Supabase CLI — never stored in DB):
                  </strong>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      const folderId =
                        editForm.provider_type === 'google_drive'
                          ? parseDriveFolderIdClient(editForm.drive_input)
                          : editForm.drive_input.trim();
                      await copyPlainText(
                        buildSecretsCliCommand(
                          editingNode.node_key,
                          folderId,
                          editForm.provider_type,
                        ),
                      );
                      setCopiedKey(editingNode.id);
                      window.setTimeout(() => setCopiedKey(null), 1800);
                    }}
                  >
                    {copiedKey === editingNode.id ? <Check size={12} /> : <Copy size={12} />}
                    {copiedKey === editingNode.id ? 'Copied CLI' : 'Copy CLI Command'}
                  </button>
                </div>
                <pre
                  style={{
                    fontSize: '11px',
                    background: '#134252',
                    color: '#e8f6f8',
                    padding: '10px',
                    borderRadius: '4px',
                    overflowX: 'auto',
                  }}
                >
                  {buildSecretsCliCommand(
                    editingNode.node_key,
                    editForm.provider_type === 'google_drive'
                      ? parseDriveFolderIdClient(editForm.drive_input)
                      : editForm.drive_input.trim(),
                    editForm.provider_type,
                  )}
                </pre>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
                <button type="button" className="btn" onClick={() => setEditingNode(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  Save Node Settings
                </button>
              </div>
            </form>
          </div>
        </div>,
          document.body,
        )}

      {/* Configurable Capacity Thresholds */}
      <div className="card">
        <div className="section-header">
          <h3 style={{ fontSize: '15px' }}>Capacity Alert & Routing Thresholds (%)</h3>
        </div>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: '12px',
            alignItems: 'end',
          }}
        >
          <div>
            <label className="field-label">Info Notice (%)</label>
            <input
              type="number"
              className="input"
              value={thresholds.info_threshold_pct}
              onChange={(e) =>
                setThresholds({ ...thresholds, info_threshold_pct: Number(e.target.value) })
              }
            />
          </div>
          <div>
            <label className="field-label">Warning (%)</label>
            <input
              type="number"
              className="input"
              value={thresholds.warning_threshold_pct}
              onChange={(e) =>
                setThresholds({ ...thresholds, warning_threshold_pct: Number(e.target.value) })
              }
            />
          </div>
          <div>
            <label className="field-label">Recommend Standby (%)</label>
            <input
              type="number"
              className="input"
              value={thresholds.recommend_threshold_pct}
              onChange={(e) =>
                setThresholds({ ...thresholds, recommend_threshold_pct: Number(e.target.value) })
              }
            />
          </div>
          <div>
            <label className="field-label">Stop Routing (%)</label>
            <input
              type="number"
              className="input"
              value={thresholds.stop_threshold_pct}
              onChange={(e) =>
                setThresholds({ ...thresholds, stop_threshold_pct: Number(e.target.value) })
              }
            />
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() =>
              runAction(() => updateStorageThresholds(thresholds), 'Storage thresholds updated.')
            }
          >
            Save Thresholds
          </button>
        </div>
      </div>

      {/* Alerts & Routing History */}
      {overview && (
        <div className="grid-auto-charts">
          <div className="card">
            <div className="section-header">
              <h3 style={{ fontSize: '15px' }}>Storage Alerts</h3>
            </div>
            {overview.alerts.length === 0 ? (
              <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>No storage alerts.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {overview.alerts.map((al) => (
                  <div
                    key={al.id}
                    className={`alert ${al.severity === 'critical' ? 'error' : al.severity}`}
                    style={{ marginBottom: 0, display: 'flex', justifyContent: 'space-between', gap: '10px' }}
                  >
                    <div>
                      <div>{al.message}</div>
                      <div style={{ fontSize: '11px', opacity: 0.8 }}>
                        {new Date(al.created_at).toLocaleString()}
                      </div>
                    </div>
                    {!al.acknowledged && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          runAction(() => acknowledgeStorageAlert(al.id), 'Alert acknowledged.')
                        }
                      >
                        Ack
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card">
            <div className="section-header">
              <h3 style={{ fontSize: '15px' }}>Routing History</h3>
            </div>
            <div className="table-wrap" style={{ maxHeight: '280px' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Action</th>
                    <th>Delta</th>
                    <th>Util %</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.logs.map((lg) => (
                    <tr key={lg.id}>
                      <td>{lg.action}</td>
                      <td>{lg.bytes_delta ? formatBytes(lg.bytes_delta) : '—'}</td>
                      <td>{lg.utilization_pct !== null ? `${lg.utilization_pct}%` : '—'}</td>
                      <td style={{ fontSize: '11px' }}>
                        {new Date(lg.created_at).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
