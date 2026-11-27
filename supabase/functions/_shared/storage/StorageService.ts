import { SupabaseClient } from 'npm:@supabase/supabase-js@2.49.1';
import { GoogleDriveStorageProvider } from './GoogleDriveStorageProvider.ts';
import { StorageNodeRecord, StorageProvider } from './StorageProvider.ts';
import { SupabaseStorageProvider } from './SupabaseStorageProvider.ts';

export interface StorageThresholds {
  info_threshold_pct: number;
  warning_threshold_pct: number;
  recommend_threshold_pct: number;
  stop_threshold_pct: number;
}

export function createProviderForNode(node: StorageNodeRecord): StorageProvider {
  if (node.provider_type === 'google_drive') {
    return new GoogleDriveStorageProvider(node);
  }
  return new SupabaseStorageProvider(node);
}

export async function getStorageThresholds(adminClient: SupabaseClient): Promise<StorageThresholds> {
  const { data } = await adminClient.from('storage_config').select('*').eq('id', 1).maybeSingle();
  return {
    info_threshold_pct: Number(data?.info_threshold_pct ?? 70),
    warning_threshold_pct: Number(data?.warning_threshold_pct ?? 75),
    recommend_threshold_pct: Number(data?.recommend_threshold_pct ?? 85),
    stop_threshold_pct: Number(data?.stop_threshold_pct ?? 90),
  };
}

export async function selectRoutableStorageNode(
  adminClient: SupabaseClient,
  incomingBytes: number,
): Promise<{ node: StorageNodeRecord; provider: StorageProvider; thresholds: StorageThresholds }> {
  const thresholds = await getStorageThresholds(adminClient);
  const { data: nodes, error } = await adminClient
    .from('storage_nodes')
    .select('*')
    .eq('is_active', true)
    .eq('status', 'active')
    .order('priority', { ascending: true });

  if (error) {
    throw new Error(`Failed to query storage nodes: ${error.message}`);
  }

  if (!nodes || nodes.length === 0) {
    throw new Error(
      'No active storage nodes are configured. Ask an administrator to configure and activate Storage Node A.',
    );
  }

  for (const rawNode of nodes as StorageNodeRecord[]) {
    const projectedPct =
      ((rawNode.used_storage_bytes + incomingBytes) / rawNode.capacity_limit_bytes) * 100;
    if (projectedPct >= thresholds.stop_threshold_pct) {
      await adminClient.from('storage_alerts').insert({
        storage_node_id: rawNode.id,
        severity: 'critical',
        threshold_pct: thresholds.stop_threshold_pct,
        message: `Node "${rawNode.node_name}" reached ${projectedPct.toFixed(1)}% capacity (>= ${thresholds.stop_threshold_pct}% stop threshold). Routing skipped.`,
      });
      continue;
    }

    try {
      const provider = createProviderForNode(rawNode);
      return { node: rawNode, provider, thresholds };
    } catch (err) {
      await adminClient.from('storage_routing_logs').insert({
        storage_node_id: rawNode.id,
        action: 'node_init_failed',
        details: { error: err instanceof Error ? err.message : 'Unknown error' },
      });
    }
  }

  throw new Error(
    'All active storage nodes are either full or unavailable. Please contact an administrator to activate a standby storage node.',
  );
}

export async function recordUploadUsageAndThresholds(
  adminClient: SupabaseClient,
  node: StorageNodeRecord,
  submissionId: string,
  bytesAdded: number,
  thresholds: StorageThresholds,
): Promise<void> {
  const newUsed = node.used_storage_bytes + bytesAdded;
  const pct = (newUsed / node.capacity_limit_bytes) * 100;
  const prevPct = (node.used_storage_bytes / node.capacity_limit_bytes) * 100;

  await adminClient
    .from('storage_nodes')
    .update({
      used_storage_bytes: newUsed,
      status: pct >= thresholds.stop_threshold_pct ? 'full' : 'active',
    })
    .eq('id', node.id);

  await adminClient.from('storage_routing_logs').insert({
    storage_node_id: node.id,
    submission_id: submissionId,
    action: 'upload_routed',
    bytes_delta: bytesAdded,
    utilization_pct: Number(pct.toFixed(2)),
    details: { node_key: node.node_key },
  });

  const checks: Array<{ pct: number; severity: 'info' | 'warning' | 'critical'; label: string }> = [
    {
      pct: thresholds.stop_threshold_pct,
      severity: 'critical',
      label: `Stop threshold (${thresholds.stop_threshold_pct}%) reached on ${node.node_name}. Routing will halt unless another active node has capacity.`,
    },
    {
      pct: thresholds.recommend_threshold_pct,
      severity: 'critical',
      label: `High capacity (${thresholds.recommend_threshold_pct}%) on ${node.node_name}. Recommend activating a standby storage node.`,
    },
    {
      pct: thresholds.warning_threshold_pct,
      severity: 'warning',
      label: `Storage warning (${thresholds.warning_threshold_pct}%) reached on ${node.node_name}.`,
    },
    {
      pct: thresholds.info_threshold_pct,
      severity: 'info',
      label: `Storage notice (${thresholds.info_threshold_pct}%) reached on ${node.node_name}.`,
    },
  ];

  for (const chk of checks) {
    if (prevPct < chk.pct && pct >= chk.pct) {
      await adminClient.from('storage_alerts').insert({
        storage_node_id: node.id,
        severity: chk.severity,
        threshold_pct: chk.pct,
        message: chk.label,
      });
      break;
    }
  }
}

