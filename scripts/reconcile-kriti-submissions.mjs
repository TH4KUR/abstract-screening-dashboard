#!/usr/bin/env node
import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  diffKritiSubmissionsAgainstCentral,
  normalizeKritiCandidateRow,
} from '../supabase/functions/_shared/kritiReconcileCore.mjs';

if (typeof dns.setDefaultResultOrder === 'function') {
  dns.setDefaultResultOrder('ipv4first');
}

/**
 * Historical KRITI Submission Reconciliation Script (Zero Changes to kritikmc.com).
 *
 * Reads past KRITI submissions strictly read-only from:
 *   1) A local JSON export (`--file=kriti_submissions.json`), OR
 *   2) KRITI's Supabase project (`KRITI_SUPABASE_URL` + `KRITI_SUPABASE_SERVICE_ROLE_KEY`, auto-probing tables
 *      or reading `--table=<name>` and signing read-only download URLs from `--bucket=submissions`).
 *
 * Compares against Central Dashboard (`submissions`, `submission_files`, `events`), prints a per-row status table
 * (`synced`, `missing`, `partial_missing_extras`, `stuck_uploading`, `event_unmatched`), and with `--apply` replays
 * missing/stuck submissions directly through Central Dashboard's HMAC-authenticated `ingest-submission` endpoint.
 *
 * Usage:
 *   node scripts/reconcile-kriti-submissions.mjs                    # Safe dry-run diff preview
 *   node scripts/reconcile-kriti-submissions.mjs --apply            # Replay missing submissions to ingest-submission
 *   node scripts/reconcile-kriti-submissions.mjs --file=export.json --apply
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

function parseArgs(argv) {
  const opts = {
    apply: false,
    includePartial: true,
    table: '',
    bucket: 'submissions',
    file: '',
    filesDir: '',
    recoverStuckOnly: false,
  };
  for (const arg of argv) {
    if (arg === '--apply') opts.apply = true;
    else if (arg === '--dry-run') opts.apply = false;
    else if (arg === '--no-partial') opts.includePartial = false;
    else if (arg === '--recover-stuck-only') opts.recoverStuckOnly = true;
    else if (arg.startsWith('--table=')) opts.table = arg.slice('--table='.length).trim();
    else if (arg.startsWith('--bucket=')) opts.bucket = arg.slice('--bucket='.length).trim();
    else if (arg.startsWith('--file=')) opts.file = arg.slice('--file='.length).trim();
    else if (arg.startsWith('--files-dir=')) opts.filesDir = arg.slice('--files-dir='.length).trim();
  }
  return opts;
}

function createRestClient(supabaseUrl, serviceKey) {
  const baseUrl = supabaseUrl.replace(/\/+$/, '');
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };

  async function requestJson(urlPath, init = {}) {
    const resp = await fetch(`${baseUrl}${urlPath}`, {
      ...init,
      headers: { ...headers, ...(init.headers ?? {}) },
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw new Error(`HTTP ${resp.status} ${urlPath}: ${txt}`);
    }
    if (resp.status === 204) return null;
    return await resp.json();
  }

  async function probeKritiRows(explicitTable) {
    const candidates = explicitTable
      ? [explicitTable]
      : ['submissions', 'abstracts', 'event_submissions', 'kriti_submissions'];

    for (const tableName of candidates) {
      try {
        const rows = await requestJson(`/rest/v1/${encodeURIComponent(tableName)}?select=*&limit=1000`);
        if (Array.isArray(rows)) {
          return { tableName, rows };
        }
      } catch (err) {
        if (explicitTable) throw err;
      }
    }
    throw new Error(
      `Could not find a readable submission table on KRITI Supabase (tried: ${candidates.join(', ')}). Pass --table=<your_table>.`,
    );
  }

  async function signStorageObject(bucket, storagePath, expiresIn = 900) {
    const encodedPath = storagePath
      .replace(/^\/+/, '')
      .split('/')
      .map(encodeURIComponent)
      .join('/');
    const res = await requestJson(`/storage/v1/object/sign/${encodeURIComponent(bucket)}/${encodedPath}`, {
      method: 'POST',
      body: JSON.stringify({ expiresIn }),
    });
    const signedPath = res?.signedURL || res?.signedUrl || '';
    if (!signedPath) throw new Error(`No signedUrl returned for ${bucket}/${storagePath}`);
    return signedPath.startsWith('http')
      ? signedPath
      : `${baseUrl}${signedPath.startsWith('/storage/v1') ? '' : '/storage/v1'}${signedPath.startsWith('/') ? '' : '/'}${signedPath}`;
  }

  return { baseUrl, requestJson, probeKritiRows, signStorageObject };
}

function signHmacSha256(secret, timestamp, rawBody) {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

async function run() {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const rootDir = path.resolve(__dirname, '..');
  loadEnvFile(path.join(rootDir, '.env.local'));
  loadEnvFile(path.join(rootDir, '.env'));

  const opts = parseArgs(process.argv.slice(2));
  const centralUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
  const centralKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const ingestSecret = (process.env.KRITI_INGEST_SECRET || '').trim();

  if (!centralUrl || !centralKey) {
    console.error('Missing VITE_SUPABASE_URL/SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in env.');
    process.exit(1);
  }

  const central = createRestClient(centralUrl, centralKey);

  // 1. Inspect Central Dashboard current state (all events, rounds, and statuses including 'uploading')
  const [events, subs, profiles, files, registrations] = await Promise.all([
    central.requestJson('/rest/v1/events?select=id,name,slug,status,round_mode'),
    central.requestJson('/rest/v1/submissions?select=id,event_id,participant_id,submission_round,status,blind_code,external_ref,external_source,drive_file_id,submitted_at'),
    central.requestJson('/rest/v1/profiles?select=id,email,full_name,college'),
    central.requestJson('/rest/v1/submission_files?select=id,submission_id,is_current,file_slot,object_path_or_file_id,drive_preview_url'),
    central.requestJson('/rest/v1/event_registrations?select=event_id,profile_id,status,registration_source,team_name'),
  ]);

  const profileById = new Map(profiles.map((p) => [p.id, p]));
  const emailByProfile = new Map(profiles.map((p) => [p.id, String(p.email ?? '').toLowerCase()]));
  const eventById = new Map(events.map((e) => [e.id, e]));
  const currentFilesBySub = new Map();
  for (const f of files) {
    if (f.is_current) {
      const list = currentFilesBySub.get(f.submission_id) ?? [];
      list.push(f);
      currentFilesBySub.set(f.submission_id, list);
    }
  }

  console.log('\n=== Central Dashboard Current Database Summary ===');
  for (const ev of events) {
    const evSubs = subs.filter((s) => s.event_id === ev.id);
    const finalized = evSubs.filter((s) => s.status !== 'uploading' && s.status !== 'archived').length;
    const uploading = evSubs.filter((s) => s.status === 'uploading').length;
    console.log(`- ${ev.name} (${ev.slug}) [${ev.status}]: ${finalized} active, ${uploading} uploading`);
  }

  const submittedByEventProfile = new Set(
    subs
      .filter((s) => s.status !== 'archived' && s.status !== 'uploading')
      .map((s) => `${s.event_id}::${s.participant_id}`),
  );
  const missingDelegates = registrations
    .filter((r) => r.status === 'active' && !submittedByEventProfile.has(`${r.event_id}::${r.profile_id}`))
    .map((r) => ({
      event: eventById.get(r.event_id),
      profile: profileById.get(r.profile_id),
      source: r.registration_source,
      team_name: r.team_name,
    }))
    .filter((m) => m.event && m.profile);

  console.log(`\n=== Registered Delegates Without Finalized Submissions (${missingDelegates.length}) ===`);
  for (const m of missingDelegates) {
    console.log(
      `- [${m.source}] ${m.profile.full_name} <${m.profile.email}> (${m.profile.college || 'College unset'}) -> ${m.event.name} (${m.event.slug})`,
    );
  }

  if (opts.filesDir) {
    const absDir = path.resolve(process.cwd(), opts.filesDir);
    if (!fs.existsSync(absDir)) {
      console.error(`\n--files-dir not found: ${absDir}`);
      process.exit(1);
    }
    const localFiles = fs.readdirSync(absDir).filter((n) => !n.startsWith('.'));
    console.log(`\n=== Matching Local Files in ${absDir} (${localFiles.length} file(s)) ===`);
    for (const fname of localFiles) {
      const lower = fname.toLowerCase();
      const matched = missingDelegates.find((m) => {
        const emailLocal = String(m.profile.email ?? '').split('@')[0].toLowerCase();
        const cleanName = String(m.profile.full_name ?? '').toLowerCase();
        return (
          lower.includes(String(m.profile.email ?? '').toLowerCase()) ||
          (emailLocal.length >= 3 && lower.includes(emailLocal)) ||
          (cleanName.length >= 3 && lower.includes(cleanName))
        );
      });
      console.log(
        matched
          ? `  [MATCH] ${fname} -> ${matched.profile.full_name} <${matched.profile.email}> (${matched.event.slug})`
          : `  [UNMATCHED] ${fname} (upload via Admin → Submissions → KRITI Bridge → 1-Click Recovery Upload)`,
      );
    }
  }

  const recoverableStuck = subs.filter(
    (s) => s.status === 'uploading' && (currentFilesBySub.get(s.id)?.length ?? 0) > 0,
  );
  if (recoverableStuck.length > 0) {
    console.log(`\nFound ${recoverableStuck.length} stuck 'uploading' submission(s) with uploaded files.`);
    if (opts.apply) {
      for (const s of recoverableStuck) {
        const subFiles = currentFilesBySub.get(s.id) ?? [];
        const primary = subFiles.find((f) => f.file_slot === 'primary') ?? subFiles[0];
        await central.requestJson(`/rest/v1/submissions?id=eq.${encodeURIComponent(s.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: 'final',
            is_locked: true,
            upload_started_at: null,
            drive_file_id: s.drive_file_id ?? primary?.object_path_or_file_id ?? null,
            drive_url: primary?.drive_preview_url ?? null,
          }),
        });
        console.log(`  Recovered stuck submission ${s.id} (blind_code: ${s.blind_code})`);
      }
    }
  }

  if (opts.recoverStuckOnly) return;

  // 2. Load KRITI source rows (either local JSON export OR read-only KRITI Supabase query)
  let rawKritiRows = [];
  let kritiClient = null;

  if (opts.file) {
    const absPath = path.resolve(process.cwd(), opts.file);
    const parsed = JSON.parse(fs.readFileSync(absPath, 'utf8'));
    rawKritiRows = Array.isArray(parsed) ? parsed : Array.isArray(parsed.rows) ? parsed.rows : [];
    console.log(`\nLoaded ${rawKritiRows.length} row(s) from ${absPath}`);
  } else {
    const kritiUrl = (process.env.KRITI_SUPABASE_URL || '').trim();
    const kritiKey = (
      process.env.KRITI_SUPABASE_SERVICE_ROLE_KEY ||
      process.env.KRITI_SUPABASE_KEY ||
      ''
    ).trim();
    if (!kritiUrl || !kritiKey) {
      console.log('\nSkipping external KRITI pull: set KRITI_SUPABASE_URL & KRITI_SUPABASE_SERVICE_ROLE_KEY, or pass --file=<export.json>.');
      return;
    }
    kritiClient = createRestClient(kritiUrl, kritiKey);
    const probed = await kritiClient.probeKritiRows(opts.table);
    rawKritiRows = probed.rows;
    console.log(`\nRead ${rawKritiRows.length} row(s) from KRITI table "${probed.tableName}" (read-only).`);
  }

  const normalized = rawKritiRows.map((row) =>
    normalizeKritiCandidateRow(row, { defaultBucket: opts.bucket }),
  );
  const centralComparable = subs.map((s) => ({
    ...s,
    participant_email: emailByProfile.get(s.participant_id) ?? '',
    current_file_count: (currentFilesBySub.get(s.id) ?? []).length,
  }));

  const diffs = diffKritiSubmissionsAgainstCentral(normalized, centralComparable, events);
  console.log('\n=== KRITI Reconciliation Diff ===');
  for (const d of diffs) {
    console.log(
      `[${d.status.toUpperCase()}] ref=${d.candidate.externalRef || '-'} | event=${d.candidate.eventKey || '-'} (${d.candidate.round}) | delegate=${d.candidate.participant.email || '-'} | files=${d.candidate.files.length + d.candidate.storageObjectRefs.length}`,
    );
  }

  const targets = diffs.filter(
    (d) =>
      d.status === 'missing' ||
      d.status === 'stuck_uploading' ||
      (opts.includePartial && d.status === 'partial_missing_extras'),
  );

  if (targets.length === 0) {
    console.log('\nEverything eligible is already reconciled on Central Dashboard.');
    return;
  }

  if (!opts.apply) {
    console.log(`\nDry-run complete. Re-run with --apply to replay ${targets.length} pending submission(s).`);
    return;
  }

  if (!ingestSecret) {
    console.error('\nMissing KRITI_INGEST_SECRET in env (needed to sign replay requests to ingest-submission).');
    process.exit(1);
  }

  console.log(`\nReplaying ${targets.length} submission(s) to ${central.baseUrl}/functions/v1/ingest-submission...`);
  for (const item of targets) {
    const c = item.candidate;
    const filesForPayload = [...c.files];

    let signFailed = false;
    for (const ref of c.storageObjectRefs) {
      if (!kritiClient) {
        console.error(`  [FAIL] ${c.externalRef}: storage_path "${ref.storage_path}" requires KRITI_SUPABASE_URL & KRITI_SUPABASE_SERVICE_ROLE_KEY to generate signed download URL.`);
        signFailed = true;
        break;
      }
      try {
        const signedUrl = await kritiClient.signStorageObject(ref.bucket, ref.storage_path, 900);
        filesForPayload.push({
          item_key: ref.item_key,
          filename: ref.filename,
          mime: ref.mime,
          bytes: ref.bytes,
          sha256: ref.sha256,
          url: signedUrl,
        });
      } catch (err) {
        console.error(`  [FAIL] ${c.externalRef} signing ${ref.storage_path}:`, err instanceof Error ? err.message : err);
        signFailed = true;
        break;
      }
    }
    if (signFailed) continue;

    const payload = {
      external_ref: c.externalRef,
      external_source: 'kriti',
      event_key: item.matchedEvent?.slug ?? c.eventKey,
      round: c.round,
      action: c.action,
      submitted_at: c.submittedAt,
      title: c.title,
      participant: c.participant,
      team: c.team,
      texts: c.texts,
      files: filesForPayload,
    };

    const rawBody = JSON.stringify(payload);
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = signHmacSha256(ingestSecret, ts, rawBody);

    const resp = await fetch(`${central.baseUrl}/functions/v1/ingest-submission`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-kriti-timestamp': ts,
        'x-kriti-signature': sig,
      },
      body: rawBody,
    });
    const out = await resp.json().catch(() => ({}));
    if (resp.ok && out.ok) {
      console.log(`  [OK] ${c.externalRef} -> submission=${out.submission_id} blind_code=${out.blind_code}`);
    } else {
      console.error(`  [ERR ${resp.status}] ${c.externalRef}: ${out.code || ''} ${out.error || 'Unknown error'}`);
    }
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  run().catch((err) => {
    console.error('[reconcile-kriti-submissions] fatal:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}

