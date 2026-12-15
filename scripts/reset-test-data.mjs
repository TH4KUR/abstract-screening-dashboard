#!/usr/bin/env node
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Avoid Node 20 Happy-Eyeballs / IPv6 timeout issues on dual-stack networks
if (typeof dns.setDefaultResultOrder === 'function') {
  dns.setDefaultResultOrder('ipv4first');
}

/**
 * Surgical pre-launch cleanup script.
 * Removes ONLY:
 *   - Scoring metadata & assignments (evaluation_scores, evaluations, judge_assignments, ranking_judge_exclusions)
 *   - Submissions, file metadata & logs (submission_files, submissions, storage_routing_logs, storage_alerts, audit_logs)
 *   - Google Drive test files / Prelims & Finals folders inside Storage Nodes
 *   - Delegates (event_registrations) & current Judges (event_roles where role = 'judge')
 *   - Delegate/judge-only profiles & their orphaned Supabase Auth users
 *
 * Preserves:
 *   - events, rubric_versions, judging_criteria, storage_nodes (config), storage_config,
 *     departments, external_delegate_sources
 *   - Platform Admins, Chronicles Team, and Team Heads
 *
 * Usage:
 *   node scripts/reset-test-data.mjs                  # Dry-run preview (default)
 *   node scripts/reset-test-data.mjs --confirm-reset  # Execute cleanup
 */

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

export function partitionProfilesForCleanup(profiles, remainingRoles) {
  const staffProfileIds = new Set(
    (remainingRoles ?? []).map((r) => String(r.profile_id ?? '')).filter(Boolean),
  );

  const preserved = [];
  const removable = [];

  for (const p of profiles ?? []) {
    const keep =
      Boolean(p.is_platform_admin) ||
      Boolean(p.is_chronicles_team) ||
      staffProfileIds.has(String(p.id));
    if (keep) preserved.push(p);
    else removable.push(p);
  }

  return { preserved, removable };
}

function createSupabaseClient(supabaseUrl, serviceKey) {
  const baseUrl = supabaseUrl.replace(/\/+$/, '');
  const commonHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };

  async function requestJson(urlPath, options = {}) {
    const resp = await fetch(`${baseUrl}${urlPath}`, {
      ...options,
      headers: { ...commonHeaders, ...(options.headers ?? {}) },
    });
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      throw new Error(`Supabase API ${options.method ?? 'GET'} ${urlPath} failed (${resp.status}): ${text}`);
    }
    if (resp.status === 204) return null;
    const text = await resp.text();
    return text ? JSON.parse(text) : null;
  }

  async function countRows(table) {
    const resp = await fetch(`${baseUrl}/rest/v1/${table}?select=*&limit=1`, {
      method: 'HEAD',
      headers: { ...commonHeaders, Prefer: 'count=exact' },
    });
    if (!resp.ok) {
      throw new Error(`Count failed for ${table} (${resp.status})`);
    }
    const range = resp.headers.get('content-range') ?? '';
    const slash = range.indexOf('/');
    const total = slash >= 0 ? Number(range.slice(slash + 1)) : 0;
    return Number.isFinite(total) ? total : 0;
  }

  return {
    countRows,
    selectAll: (table, select = '*') =>
      requestJson(`/rest/v1/${table}?select=${encodeURIComponent(select)}`),
    deleteWhere: (table, filterQuery) =>
      requestJson(`/rest/v1/${table}?${filterQuery}`, {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' },
      }),
    patchWhere: (table, filterQuery, body) =>
      requestJson(`/rest/v1/${table}?${filterQuery}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify(body),
      }),
    deleteAuthUser: (authUserId) =>
      requestJson(`/auth/v1/admin/users/${encodeURIComponent(authUserId)}`, {
        method: 'DELETE',
      }),
  };
}

async function getDriveAccessToken(clientId, clientSecret, refreshToken) {
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  if (!resp.ok) {
    throw new Error(`Google OAuth refresh failed (${resp.status}): ${await resp.text()}`);
  }
  const json = await resp.json();
  if (!json.access_token) throw new Error('Google OAuth returned empty access_token');
  return String(json.access_token);
}

async function findChildRoundFolders(accessToken, rootFolderId) {
  const q = encodeURIComponent(
    `'${rootFolderId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false and (name='Prelims' or name='Finals')`,
  );
  const resp = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!resp.ok) {
    throw new Error(`Drive folder list failed (${resp.status}): ${await resp.text()}`);
  }
  const json = await resp.json();
  return Array.isArray(json.files) ? json.files : [];
}

async function deleteDriveItem(accessToken, fileId) {
  const resp = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!resp.ok && resp.status !== 404) {
    throw new Error(`Drive delete failed for ${fileId} (${resp.status}): ${await resp.text()}`);
  }
}

async function main() {
  const confirmReset = process.argv.includes('--confirm-reset');

  loadEnvFile(path.resolve(process.cwd(), '.env'));
  loadEnvFile(path.resolve(process.cwd(), '.env.local'));

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceKey) {
    console.error(
      'Missing SUPABASE_URL (or VITE_SUPABASE_URL) and/or SUPABASE_SERVICE_ROLE_KEY in environment.',
    );
    process.exit(1);
  }

  if (
    supabaseUrl.includes('dummy-local-test') ||
    supabaseUrl.includes('your-project')
  ) {
    console.error(
      `\nResolved placeholder Supabase URL: ${supabaseUrl}\n` +
        'Pass your real Project URL from Supabase Dashboard -> Project Settings -> API:\n' +
        '  SUPABASE_URL="https://<YOUR_PROJECT_REF>.supabase.co" SUPABASE_SERVICE_ROLE_KEY="..." node scripts/reset-test-data.mjs\n',
    );
    process.exit(1);
  }

  console.log(`Connecting to Supabase: ${supabaseUrl}`);

  const db = createSupabaseClient(supabaseUrl, serviceKey);

  const [
    evalScoresCount,
    evalsCount,
    assignmentsCount,
    exclusionsCount,
    subFilesCount,
    subsCount,
    routingLogsCount,
    alertsCount,
    auditLogsCount,
    registrationsCount,
    allRoles,
    allProfiles,
    storageNodes,
  ] = await Promise.all([
    db.countRows('evaluation_scores'),
    db.countRows('evaluations'),
    db.countRows('judge_assignments'),
    db.countRows('ranking_judge_exclusions'),
    db.countRows('submission_files'),
    db.countRows('submissions'),
    db.countRows('storage_routing_logs'),
    db.countRows('storage_alerts'),
    db.countRows('audit_logs'),
    db.countRows('event_registrations'),
    db.selectAll('event_roles', 'id,event_id,profile_id,role'),
    db.selectAll('profiles', 'id,auth_user_id,email,full_name,is_platform_admin,is_chronicles_team'),
    db.selectAll('storage_nodes', 'id,node_key,node_name,provider_type,bucket_or_folder_id,used_storage_bytes'),
  ]);

  const judgeRoles = (allRoles ?? []).filter((r) => r.role === 'judge');
  const remainingRoles = (allRoles ?? []).filter((r) => r.role !== 'judge');
  const { preserved, removable } = partitionProfilesForCleanup(allProfiles, remainingRoles);

  console.log('\n=== Surgical Pre-Launch Cleanup Summary ===');
  console.log(`Mode: ${confirmReset ? 'EXECUTE (--confirm-reset)' : 'DRY RUN (no changes will be made)'}`);
  console.log('\n[Will REMOVE]');
  console.log(`  - evaluation_scores:          ${evalScoresCount}`);
  console.log(`  - evaluations:                ${evalsCount}`);
  console.log(`  - judge_assignments:          ${assignmentsCount}`);
  console.log(`  - ranking_judge_exclusions:   ${exclusionsCount}`);
  console.log(`  - submission_files:           ${subFilesCount}`);
  console.log(`  - submissions:                ${subsCount}`);
  console.log(`  - storage_routing_logs:       ${routingLogsCount}`);
  console.log(`  - storage_alerts:             ${alertsCount}`);
  console.log(`  - audit_logs:                 ${auditLogsCount}`);
  console.log(`  - event_registrations:        ${registrationsCount}`);
  console.log(`  - event_roles (judge only):   ${judgeRoles.length}`);
  console.log(`  - delegate/judge profiles:    ${removable.length}`);
  for (const p of removable) {
    console.log(`      • ${p.full_name} <${p.email}>`);
  }

  console.log('\n[Will PRESERVE]');
  console.log(`  - events, rubrics, criteria, storage_nodes config, storage_config, departments, external_delegate_sources`);
  console.log(`  - non-judge event_roles (e.g. team_head): ${remainingRoles.length}`);
  console.log(`  - Admin / Chronicles / Team Head profiles (${preserved.length}):`);
  for (const p of preserved) {
    const tags = [
      p.is_platform_admin ? 'Admin' : '',
      p.is_chronicles_team ? 'Chronicles' : '',
      remainingRoles.some((r) => r.profile_id === p.id) ? 'TeamHead' : '',
    ]
      .filter(Boolean)
      .join(', ');
    console.log(`      • ${p.full_name} <${p.email}> [${tags}]`);
  }

  const oauthClientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const oauthClientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const driveTargets = [];

  for (const node of storageNodes ?? []) {
    if (node.provider_type !== 'google_drive') continue;
    const keyUpper = String(node.node_key ?? '').toUpperCase();
    const refreshToken = process.env[`STORAGE_${keyUpper}_DRIVE_REFRESH_TOKEN`];
    const folderId =
      process.env[`STORAGE_${keyUpper}_DRIVE_FOLDER_ID`] || node.bucket_or_folder_id;
    if (!oauthClientId || !oauthClientSecret || !refreshToken || !folderId || folderId.startsWith('CONFIGURE_')) {
      console.log(
        `\n[Drive Node "${node.node_name}"] Missing Drive OAuth env vars (GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET / STORAGE_${keyUpper}_DRIVE_REFRESH_TOKEN) — will skip remote Drive file deletion.`,
      );
      continue;
    }
    const token = await getDriveAccessToken(oauthClientId, oauthClientSecret, refreshToken);
    const folders = await findChildRoundFolders(token, folderId);
    driveTargets.push({ node, token, folders });
    console.log(`\n[Drive Node "${node.node_name}"] Round folders to remove: ${folders.map((f) => f.name).join(', ') || '(none)'}`);
  }

  if (!confirmReset) {
    console.log('\nDry run complete. Re-run with --confirm-reset to perform these deletions.\n');
    return;
  }

  console.log('\nExecuting cleanup...');

  // 1. Delete Drive round folders (Prelims / Finals) if configured
  for (const target of driveTargets) {
    for (const folder of target.folders) {
      await deleteDriveItem(target.token, folder.id);
      console.log(`  ✓ Deleted Drive folder "${folder.name}" (${folder.id}) on ${target.node.node_name}`);
    }
  }

  // 2. Delete scoring, submission, log, registration, and judge role rows in FK order
  await db.deleteWhere('evaluation_scores', 'id=not.is.null');
  await db.deleteWhere('evaluations', 'id=not.is.null');
  await db.deleteWhere('judge_assignments', 'id=not.is.null');
  await db.deleteWhere('ranking_judge_exclusions', 'event_id=not.is.null');
  await db.deleteWhere('submission_files', 'id=not.is.null');
  await db.deleteWhere('submissions', 'id=not.is.null');
  await db.deleteWhere('storage_routing_logs', 'id=not.is.null');
  await db.deleteWhere('storage_alerts', 'id=not.is.null');
  await db.deleteWhere('audit_logs', 'id=not.is.null');
  await db.deleteWhere('event_registrations', 'id=not.is.null');
  await db.deleteWhere('event_roles', 'role=eq.judge');

  // 3. Delete removable delegate/judge profiles + their Supabase Auth accounts
  for (const p of removable) {
    await db.deleteWhere('profiles', `id=eq.${encodeURIComponent(p.id)}`);
    if (p.auth_user_id) {
      await db.deleteAuthUser(p.auth_user_id).catch((err) => {
        console.warn(`  ! Warning: could not remove auth user ${p.auth_user_id}: ${err.message}`);
      });
    }
  }

  // 4. Reset storage node usage counters
  await db.patchWhere('storage_nodes', 'id=not.is.null', {
    used_storage_bytes: 0,
    last_usage_check: null,
  });

  console.log('\nCleanup complete! Preserved all events, rubrics, storage node configs, departments, and Admin/Team Head/Chronicles accounts.\n');
}

const isDirectCli =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectCli) {
  main().catch((err) => {
    const cause = err && typeof err === 'object' && 'cause' in err ? err.cause : null;
    const detail =
      cause && typeof cause === 'object'
        ? ` (${cause.code ?? ''} ${cause.message ?? ''})`.trim()
        : '';
    console.error('\nCleanup failed:', err instanceof Error ? err.message : err, detail);
    process.exit(1);
  });
}

