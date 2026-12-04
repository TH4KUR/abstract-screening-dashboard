import { HttpError, requireAuthorisedProfile } from '../_shared/auth.ts';
import { errorResponse, getCorsHeaders, jsonResponse } from '../_shared/cors.ts';
import { syncDriveFolderPermissions } from '../_shared/drive/DriveFolderPermissions.ts';
import { createProviderForNode } from '../_shared/storage/StorageService.ts';
import { StorageNodeRecord } from '../_shared/storage/StorageProvider.ts';

type StorageAdminAction =
  | { action: 'list_overview' }
  | { action: 'activate_node'; node_id: string }
  | { action: 'deactivate_node'; node_id: string }
  | { action: 'update_priority'; node_id: string; priority: number }
  | {
      action: 'update_node';
      node_id: string;
      provider_type: 'google_drive' | 'supabase';
      node_name: string;
      project_identifier: string;
      bucket_or_folder_id: string;
      capacity_limit_bytes: number;
      priority: number;
    }
  | { action: 'refresh_usage'; node_id?: string }
  | {
      action: 'update_thresholds';
      info_threshold_pct: number;
      warning_threshold_pct: number;
      recommend_threshold_pct: number;
      stop_threshold_pct: number;
    }
  | {
      action: 'register_node';
      node_key: string;
      provider_type: 'google_drive' | 'supabase';
      node_name: string;
      project_identifier: string;
      bucket_or_folder_id: string;
      capacity_limit_bytes: number;
      priority: number;
    }
  | { action: 'acknowledge_alert'; alert_id: string }
  | { action: 'sync_folder_permissions'; node_id?: string }
  | { action: 'delete_node'; node_id: string };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: getCorsHeaders(req) });
  }

  try {
    const { adminClient, profile } = await requireAuthorisedProfile(req);
    if (!profile.is_platform_admin) {
      throw new HttpError('Forbidden: Administrator required', 403, 'FORBIDDEN');
    }

    const body = (await req.json()) as StorageAdminAction;

    switch (body.action) {
      case 'list_overview': {
        const [{ data: nodes }, { data: config }, { data: alerts }, { data: logs }, { data: files }] =
          await Promise.all([
            adminClient.from('storage_nodes').select('*').order('priority', { ascending: true }),
            adminClient.from('storage_config').select('*').eq('id', 1).maybeSingle(),
            adminClient
              .from('storage_alerts')
              .select('*')
              .order('created_at', { ascending: false })
              .limit(30),
            adminClient
              .from('storage_routing_logs')
              .select('*')
              .order('created_at', { ascending: false })
              .limit(40),
            adminClient
              .from('submission_files')
              .select('id, storage_node_id, original_filename, file_size_bytes, uploaded_at, submission_id')
              .order('uploaded_at', { ascending: false })
              .limit(100),
          ]);

        const secretReadiness: Record<
          string,
          {
            oauthClientConfigured: boolean;
            refreshTokenConfigured: boolean;
            folderEnvConfigured: boolean;
            supabaseUrlConfigured: boolean;
            supabaseKeyConfigured: boolean;
          }
        > = {};

        for (const n of (nodes ?? []) as StorageNodeRecord[]) {
          const keyUpper = n.node_key.toUpperCase();
          secretReadiness[n.id] = {
            oauthClientConfigured: Boolean(
              Deno.env.get('GOOGLE_OAUTH_CLIENT_ID') && Deno.env.get('GOOGLE_OAUTH_CLIENT_SECRET'),
            ),
            refreshTokenConfigured: Boolean(Deno.env.get(`STORAGE_${keyUpper}_DRIVE_REFRESH_TOKEN`)),
            folderEnvConfigured: Boolean(
              Deno.env.get(`STORAGE_${keyUpper}_DRIVE_FOLDER_ID`) ||
                (n.bucket_or_folder_id && !n.bucket_or_folder_id.startsWith('CONFIGURE_')),
            ),
            supabaseUrlConfigured: Boolean(Deno.env.get(`STORAGE_${keyUpper}_URL`)),
            supabaseKeyConfigured: Boolean(Deno.env.get(`STORAGE_${keyUpper}_SERVICE_ROLE_KEY`)),
          };
        }

        return jsonResponse({
          nodes: nodes ?? [],
          config,
          alerts: alerts ?? [],
          logs: logs ?? [],
          files: files ?? [],
          secretReadiness,
        });
      }

      case 'activate_node': {
        const { data: node } = await adminClient
          .from('storage_nodes')
          .select('*')
          .eq('id', body.node_id)
          .single();
        if (!node) throw new HttpError('Storage node not found', 404, 'NOT_FOUND');

        const provider = createProviderForNode(node as StorageNodeRecord);
        const health = await provider.checkHealthAndUsage();
        if (!health.healthy) {
          throw new HttpError(
            `Cannot activate node "${node.node_name}": ${health.error ?? 'credentials/health check failed'}`,
            400,
            'NODE_UNHEALTHY',
          );
        }

        await adminClient
          .from('storage_nodes')
          .update({
            is_active: true,
            status: 'active',
            last_usage_check: new Date().toISOString(),
            ...(health.reportedUsedBytes !== undefined
              ? { used_storage_bytes: health.reportedUsedBytes }
              : {}),
          })
          .eq('id', body.node_id);

        await adminClient.from('storage_routing_logs').insert({
          storage_node_id: body.node_id,
          action: 'node_activated',
          details: { actor_id: profile.id },
        });
        await syncDriveFolderPermissions(adminClient, { nodeId: body.node_id }).catch((syncErr) =>
          console.warn('[storage-admin] activate_node folder sync warning:', syncErr),
        );
        return jsonResponse({ success: true }, 200, req);
      }

      case 'deactivate_node': {
        await adminClient
          .from('storage_nodes')
          .update({ is_active: false, status: 'standby' })
          .eq('id', body.node_id);
        await adminClient.from('storage_routing_logs').insert({
          storage_node_id: body.node_id,
          action: 'node_deactivated',
          details: { actor_id: profile.id },
        });
        return jsonResponse({ success: true });
      }

      case 'update_priority': {
        const { data: existing } = await adminClient
          .from('storage_nodes')
          .select('is_active')
          .eq('id', body.node_id)
          .maybeSingle();
        if (existing?.is_active) {
          throw new HttpError('Deactivate the storage node before editing priority.', 409, 'NODE_ACTIVE');
        }
        await adminClient
          .from('storage_nodes')
          .update({ priority: body.priority })
          .eq('id', body.node_id);
        return jsonResponse({ success: true });
      }

      case 'update_node': {
        const { data: existing } = await adminClient
          .from('storage_nodes')
          .select('*')
          .eq('id', body.node_id)
          .maybeSingle();
        if (!existing) throw new HttpError('Storage node not found', 404, 'NOT_FOUND');
        if (existing.is_active) {
          throw new HttpError(
            'Cannot edit an active storage node. Deactivate it first before changing settings.',
            409,
            'NODE_ACTIVE',
          );
        }

        const { error: upErr } = await adminClient
          .from('storage_nodes')
          .update({
            provider_type: body.provider_type,
            node_name: body.node_name.trim(),
            project_identifier: body.project_identifier.trim(),
            bucket_or_folder_id: body.bucket_or_folder_id.trim(),
            capacity_limit_bytes: body.capacity_limit_bytes,
            priority: body.priority,
          })
          .eq('id', body.node_id);
        if (upErr) throw new Error(upErr.message);

        await adminClient.from('storage_routing_logs').insert({
          storage_node_id: body.node_id,
          action: 'node_updated',
          details: { actor_id: profile.id, bucket_or_folder_id: body.bucket_or_folder_id.trim() },
        });
        return jsonResponse({ success: true });
      }

      case 'refresh_usage': {
        const query = adminClient.from('storage_nodes').select('*');
        const [{ data: targetNodes }, { data: totalsData }] = await Promise.all([
          body.node_id ? query.eq('id', body.node_id) : query,
          adminClient.rpc('get_storage_node_byte_totals'),
        ]);

        const trackedByNode = new Map<string, number>();
        if (Array.isArray(totalsData)) {
          for (const row of totalsData as Array<{ storage_node_id: string; total_bytes: number }>) {
            trackedByNode.set(row.storage_node_id, Number(row.total_bytes ?? 0));
          }
        }

        const results = [];
        for (const node of (targetNodes ?? []) as StorageNodeRecord[]) {
          let trackedSum = trackedByNode.get(node.id);
          if (trackedSum === undefined) {
            const { data: trackedFiles } = await adminClient
              .from('submission_files')
              .select('file_size_bytes')
              .eq('storage_node_id', node.id);
            trackedSum = (trackedFiles ?? []).reduce(
              (sum, f) => sum + Number(f.file_size_bytes ?? 0),
              0,
            );
          }

          let health: { healthy: boolean; reportedUsedBytes?: number; error?: string } = {
            healthy: false,
          };
          try {
            const provider = createProviderForNode(node);
            health = await provider.checkHealthAndUsage();
          } catch (err) {
            health = { healthy: false, error: err instanceof Error ? err.message : 'Init failed' };
          }

          const finalUsed = health.reportedUsedBytes ?? trackedSum;
          await adminClient
            .from('storage_nodes')
            .update({
              used_storage_bytes: finalUsed,
              last_usage_check: new Date().toISOString(),
              status: health.healthy ? (node.is_active ? 'active' : 'standby') : 'unavailable',
            })
            .eq('id', node.id);

          results.push({
            node_id: node.id,
            healthy: health.healthy,
            trackedBytes: trackedSum,
            reportedBytes: health.reportedUsedBytes ?? null,
            error: health.error ?? null,
          });
        }
        return jsonResponse({ success: true, results });
      }

      case 'update_thresholds': {
        const { info_threshold_pct, warning_threshold_pct, recommend_threshold_pct, stop_threshold_pct } =
          body;
        if (
          info_threshold_pct >= warning_threshold_pct ||
          warning_threshold_pct >= recommend_threshold_pct ||
          recommend_threshold_pct >= stop_threshold_pct ||
          stop_threshold_pct > 100
        ) {
          throw new HttpError('Thresholds must be strictly increasing and <= 100%', 400, 'INVALID_THRESHOLDS');
        }
        await adminClient
          .from('storage_config')
          .update({
            info_threshold_pct,
            warning_threshold_pct,
            recommend_threshold_pct,
            stop_threshold_pct,
            updated_by: profile.id,
            updated_at: new Date().toISOString(),
          })
          .eq('id', 1);
        return jsonResponse({ success: true });
      }

      case 'register_node': {
        const cleanKey = body.node_key.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
        const { data: created, error } = await adminClient
          .from('storage_nodes')
          .insert({
            node_key: cleanKey,
            provider_type: body.provider_type,
            node_name: body.node_name.trim(),
            project_identifier: body.project_identifier.trim(),
            bucket_or_folder_id: body.bucket_or_folder_id.trim(),
            capacity_limit_bytes: body.capacity_limit_bytes,
            priority: body.priority,
            status: 'standby',
            is_active: false,
          })
          .select('*')
          .single();

        if (error) throw new Error(error.message);
        await adminClient.from('storage_routing_logs').insert({
          storage_node_id: created.id,
          action: 'node_registered',
          details: { node_key: cleanKey, actor_id: profile.id },
        });
        return jsonResponse({ success: true, node: created });
      }

      case 'acknowledge_alert': {
        await adminClient
          .from('storage_alerts')
          .update({
            acknowledged: true,
            acknowledged_by: profile.id,
            acknowledged_at: new Date().toISOString(),
          })
          .eq('id', body.alert_id);
        return jsonResponse({ success: true });
      }

      case 'sync_folder_permissions': {
        const summary = await syncDriveFolderPermissions(adminClient, {
          nodeId: body.node_id,
        });
        return jsonResponse(summary, 200, req);
      }

      case 'delete_node': {
        if (!body.node_id) {
          throw new HttpError('Missing node_id', 400, 'BAD_REQUEST');
        }
        const { data: node, error: fetchErr } = await adminClient
          .from('storage_nodes')
          .select('*')
          .eq('id', body.node_id)
          .maybeSingle();
        if (fetchErr) throw new Error(fetchErr.message);
        if (!node) {
          throw new HttpError('Storage node not found', 404, 'NOT_FOUND');
        }
        if (node.is_active) {
          throw new HttpError(
            'Deactivate this storage node before removing it.',
            400,
            'NODE_ACTIVE',
          );
        }

        const { count: fileCount, error: countErr } = await adminClient
          .from('submission_files')
          .select('id', { count: 'exact', head: true })
          .eq('storage_node_id', body.node_id);
        if (countErr) throw new Error(countErr.message);
        if ((fileCount ?? 0) > 0) {
          throw new HttpError(
            `Cannot remove "${node.node_name}" because ${fileCount} stored submission file(s) still reference it.`,
            409,
            'NODE_HAS_FILES',
          );
        }

        const { error: delErr } = await adminClient
          .from('storage_nodes')
          .delete()
          .eq('id', body.node_id);
        if (delErr) throw new Error(delErr.message);

        await adminClient.from('storage_routing_logs').insert({
          storage_node_id: null,
          action: 'node_deleted',
          details: {
            deleted_node_id: body.node_id,
            node_key: node.node_key,
            node_name: node.node_name,
            actor_id: profile.id,
          },
        });
        return jsonResponse({ success: true }, 200, req);
      }

      default:
        throw new HttpError('Unsupported action', 400, 'UNSUPPORTED_ACTION');
    }
  } catch (err) {
    if (err instanceof HttpError) {
      return errorResponse(err.message, err.status, err.code, req);
    }
    return errorResponse(
      err instanceof Error ? err.message : 'Storage admin error',
      500,
      'INTERNAL_ERROR',
      req,
    );
  }
});

