import { isLocalSandboxActive, localSandbox } from '../testing/localSandbox';
import { DriveFolderPermissionSyncResponse, StorageOverviewResponse } from '../types/api';
import { invokeEdgeFunction } from './supabaseClient';

export async function fetchStorageOverview(): Promise<StorageOverviewResponse> {
  if (isLocalSandboxActive()) return localSandbox.getStorageOverview();
  return await invokeEdgeFunction<StorageOverviewResponse>('storage-admin', {
    action: 'list_overview',
  });
}

export async function activateStorageNode(nodeId: string): Promise<void> {
  if (isLocalSandboxActive()) {
    localSandbox.activateStorageNode(nodeId);
    return;
  }
  await invokeEdgeFunction('storage-admin', { action: 'activate_node', node_id: nodeId });
}

export async function deactivateStorageNode(nodeId: string): Promise<void> {
  if (isLocalSandboxActive()) {
    localSandbox.deactivateStorageNode(nodeId);
    return;
  }
  await invokeEdgeFunction('storage-admin', { action: 'deactivate_node', node_id: nodeId });
}

export async function updateStorageNodePriority(nodeId: string, priority: number): Promise<void> {
  if (isLocalSandboxActive()) {
    localSandbox.updateStorageNodePriority(nodeId, priority);
    return;
  }
  await invokeEdgeFunction('storage-admin', {
    action: 'update_priority',
    node_id: nodeId,
    priority,
  });
}

export async function updateStorageNode(params: {
  node_id: string;
  provider_type: 'google_drive' | 'supabase';
  node_name: string;
  project_identifier: string;
  bucket_or_folder_id: string;
  capacity_limit_bytes: number;
  priority: number;
}): Promise<void> {
  if (isLocalSandboxActive()) {
    localSandbox.updateStorageNode(params);
    return;
  }
  await invokeEdgeFunction('storage-admin', {
    action: 'update_node',
    ...params,
  });
}

export async function refreshStorageUsage(nodeId?: string): Promise<void> {
  if (isLocalSandboxActive()) {
    localSandbox.refreshStorageUsage();
    return;
  }
  await invokeEdgeFunction('storage-admin', { action: 'refresh_usage', node_id: nodeId });
}

export async function updateStorageThresholds(thresholds: {
  info_threshold_pct: number;
  warning_threshold_pct: number;
  recommend_threshold_pct: number;
  stop_threshold_pct: number;
}): Promise<void> {
  if (isLocalSandboxActive()) {
    localSandbox.updateStorageThresholds(thresholds);
    return;
  }
  await invokeEdgeFunction('storage-admin', {
    action: 'update_thresholds',
    ...thresholds,
  });
}

export async function registerStorageNode(node: {
  node_key: string;
  provider_type: 'google_drive' | 'supabase';
  node_name: string;
  project_identifier: string;
  bucket_or_folder_id: string;
  capacity_limit_bytes: number;
  priority: number;
}): Promise<void> {
  if (isLocalSandboxActive()) {
    localSandbox.registerStorageNode(node);
    return;
  }
  await invokeEdgeFunction('storage-admin', {
    action: 'register_node',
    ...node,
  });
}

export async function deleteStorageNode(nodeId: string): Promise<void> {
  if (isLocalSandboxActive()) {
    localSandbox.deleteStorageNode(nodeId);
    return;
  }
  await invokeEdgeFunction('storage-admin', { action: 'delete_node', node_id: nodeId });
}

export async function acknowledgeStorageAlert(alertId: string): Promise<void> {
  if (isLocalSandboxActive()) {
    localSandbox.acknowledgeStorageAlert(alertId);
    return;
  }
  await invokeEdgeFunction('storage-admin', { action: 'acknowledge_alert', alert_id: alertId });
}

export async function syncDriveFolderPermissions(
  nodeId?: string,
): Promise<DriveFolderPermissionSyncResponse> {
  if (isLocalSandboxActive()) {
    return localSandbox.syncDriveFolderPermissions();
  }
  return await invokeEdgeFunction<DriveFolderPermissionSyncResponse>('storage-admin', {
    action: 'sync_folder_permissions',
    node_id: nodeId,
  });
}

