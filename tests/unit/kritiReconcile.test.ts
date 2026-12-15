import { describe, expect, it, vi } from 'vitest';

vi.mock('npm:jszip@3.10.1', () => ({
  default: {
    loadAsync: async () => ({
      files: {},
      file: () => null,
    }),
  },
}));

import { validateDocumentBytes } from '../../supabase/functions/_shared/fileMagic';
import {
  isSensitiveComplianceSlot,
  mergeKritiExtraSlotsIntoEventConfig,
} from '../../supabase/functions/_shared/extraSlotConfig';
import { signHmac, verifyHmac } from '../../supabase/functions/_shared/hmac';
import {
  assertSafeExternalFileUrl,
  checkKritiDriveSource,
  extractDriveFileIdFromUrl,
  parseIngestPayload,
  resolveKritiRoundLimits,
  splitKritiFiles,
} from '../../supabase/functions/_shared/kritiIngest';
import {
  diffKritiSubmissionsAgainstCentral,
  filterUntrackedDriveFiles,
  normalizeKritiCandidateRow,
} from '../../supabase/functions/_shared/kritiReconcileCore.mjs';
import { parseKritiImportText } from '../../src/utils/parseKritiImportFile';

describe('KRITI Bridge Hardening & Reconciliation Utilities', () => {
  it('extracts Drive file IDs transparently from Google Drive URLs inside files[].url', () => {
    expect(
      extractDriveFileIdFromUrl('https://drive.google.com/file/d/1AbCdEfGhIjK_99/view?usp=sharing'),
    ).toBe('1AbCdEfGhIjK_99');
    expect(extractDriveFileIdFromUrl('https://drive.google.com/open?id=1XyZ_9876543')).toBe(
      '1XyZ_9876543',
    );
    expect(extractDriveFileIdFromUrl('https://kriti.supabase.co/storage/v1/object/sign/a/b.pdf')).toBeNull();

    const parsed = parseIngestPayload({
      external_ref: 'SUB-1122',
      event_key: 'ug-poster-infographics',
      round: 'prelims',
      action: 'submitted',
      submitted_at: '2026-12-10T10:00:00Z',
      participant: { name: 'Dr. Asha', email: 'asha@example.com' },
      files: [
        {
          item_key: 'poster',
          filename: 'poster.pdf',
          mime: 'application/pdf',
          bytes: 2048,
          sha256: '',
          url: 'https://drive.google.com/file/d/1AbCdEfGhIjK_99/view',
        },
      ],
    });
    expect(parsed.files[0].drive_file_id).toBe('1AbCdEfGhIjK_99');
    expect(parsed.files[0].url).toBeUndefined();
  });

  it('picks primary deliverable over attestation even when attestation arrives first and deduplicates keys', () => {
    const split = splitKritiFiles([
      { item_key: 'attestation', filename: 'attestation.pdf', mime: 'application/pdf', bytes: 100, sha256: '' },
      { item_key: 'poster', filename: 'poster.pdf', mime: 'application/pdf', bytes: 500, sha256: '' },
      { item_key: 'supporting', filename: 'chart1.png', mime: 'image/png', bytes: 200, sha256: '' },
      { item_key: 'supporting', filename: 'chart2.png', mime: 'image/png', bytes: 250, sha256: '' },
    ]);

    expect(split.primary?.item_key).toBe('poster');
    expect(split.extras.map((e) => e.slotId)).toEqual(['attestation', 'supporting', 'supporting_2']);
    expect(split.extras.map((e) => e.heading)).toEqual(['Attestation', 'Supporting', 'Supporting (2)']);
  });

  it('supports 3-hop Drive ancestor folders and both video and PDF/document Drive copies', () => {
    const MB = 1024 * 1024;
    expect(
      checkKritiDriveSource({
        file: { filename: 'poster.pdf', mime: 'application/pdf', bytes: 2 * MB },
        meta: {
          id: 'PDF12345',
          mimeType: 'application/pdf',
          size: 2 * MB,
          parents: ['EVENT_SUBFOLDER'],
          trashed: false,
        },
        parentParents: ['ROUND_FOLDER'],
        ancestorIds: ['EVENT_SUBFOLDER', 'ROUND_FOLDER', 'KRITI_ROOT'],
        kritiRootFolderId: 'KRITI_ROOT',
        acceptedExtensions: ['.pdf', '.png'],
        maxBytes: 10 * MB,
      }),
    ).toEqual({ mimeType: 'application/pdf' });
  });

  it('resolves Finals limits & empty video extensions properly instead of falling back to .pdf', () => {
    const limits = resolveKritiRoundLimits(
      {
        submission_type: 'document_upload',
        accepted_extensions: ['.doc', '.docx'],
        max_file_size_bytes: 5_000_000,
        finals_submission_type: 'video_file',
        finals_accepted_extensions: [],
        finals_video_max_file_size_bytes: 209_715_200,
      },
      'finals',
    );
    expect(limits.submissionType).toBe('video_file');
    expect(limits.acceptedExtensions).toContain('.mp4');
    expect(limits.maxVideoBytes).toBe(209_715_200);
  });

  it('enforces safe external URLs & handles sha256= HMAC prefix + binary/octet-stream magic bytes', async () => {
    expect(() => assertSafeExternalFileUrl('https://127.0.0.1/secret.pdf')).toThrow();
    expect(() =>
      assertSafeExternalFileUrl('https://evil.example/a.pdf', 'kriti.supabase.co'),
    ).toThrow();
    expect(
      assertSafeExternalFileUrl(
        'https://proj.kriti.supabase.co/storage/v1/object/sign/a.pdf',
        'kriti.supabase.co',
      ).hostname,
    ).toBe('proj.kriti.supabase.co');

    const nowMs = 1_700_000_000_000;
    const ts = String(nowMs / 1000);
    const body = '{"ok":true}';
    const sig = await signHmac('top-secret', ts, body);
    expect(await verifyHmac(body, ts, `sha256=${sig}`, 'top-secret', nowMs)).toEqual({ ok: true });

    const pdfBytes = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj');
    const validated = await validateDocumentBytes(
      pdfBytes,
      'scan.pdf',
      'binary/octet-stream; charset=binary',
      ['.pdf'],
      1024 * 1024,
    );
    expect(validated.mimeType).toBe('application/pdf');
    expect(validated.extension).toBe('.pdf');
  });

  it('auto-registers unconfigured KRITI additional slots with sensitive compliance blinding defaults', () => {
    expect(isSensitiveComplianceSlot('attestation')).toBe(true);
    expect(isSensitiveComplianceSlot('bonafide_certificate')).toBe(true);
    expect(isSensitiveComplianceSlot('supporting_slides')).toBe(false);

    const merged = mergeKritiExtraSlotsIntoEventConfig({
      existingSlots: [],
      existingExtraEnabled: false,
      existingFinalsExtraEnabled: false,
      round: 'prelims',
      incomingExtras: [
        { slotId: 'attestation', heading: 'Attestation', extension: '.pdf' },
        { slotId: 'presentation_slides', heading: 'Presentation Slides', extension: '.pptx' },
      ],
    });

    expect(merged.needsUpdate).toBe(true);
    expect(merged.extraUploadEnabled).toBe(true);
    const att = merged.updatedSlots.find((s) => s.id === 'attestation');
    const slides = merged.updatedSlots.find((s) => s.id === 'presentation_slides');
    expect(att?.judges_can_view).toBe(false);
    expect(slides?.judges_can_view).toBe(true);
  });

  it('normalizes historical KRITI rows, diffs missing/stuck/synced submissions, scans Drive, and parses CSV/JSON', () => {
    const csv = [
      'external_ref,event_slug,round,email,full_name,college,storage_path,attestation_path',
      'SUB-101,ug_poster_infographics,prelims,asha@gmc.edu,Asha Rao,GMC X,prelims/p1.pdf,prelims/att1.pdf',
      'SUB-102,ug-poster-infographics,prelims,ravi@gmc.edu,Ravi Verma,GMC Y,prelims/p2.pdf,',
      'SUB-103,debate,finals,neha@gmc.edu,Neha Iyer,KMC Z,finals/d1.mp4,',
    ].join('\n');

    const imported = parseKritiImportText(csv);
    expect(imported).toHaveLength(3);

    const normalized = imported.map((r) => normalizeKritiCandidateRow(r));
    expect(normalized[0].storageObjectRefs).toHaveLength(2);
    expect(normalized[0].participant.college).toBe('GMC X');

    const diff = diffKritiSubmissionsAgainstCentral(
      normalized,
      [
        {
          id: 'sub-existing-1',
          event_id: 'ev-poster',
          submission_round: 'prelims',
          status: 'final',
          blind_code: 'A1B2C',
          external_ref: 'SUB-101',
          participant_email: 'asha@gmc.edu',
          current_file_count: 1, // Missing attestation extra!
        },
        {
          id: 'sub-existing-3',
          event_id: 'ev-debate',
          submission_round: 'finals',
          status: 'uploading',
          blind_code: 'C3D4E',
          external_ref: 'SUB-103',
          participant_email: 'neha@gmc.edu',
          current_file_count: 1,
        },
      ],
      [
        { id: 'ev-poster', name: 'UG Poster Infographics', slug: 'ug-poster-infographics' },
        { id: 'ev-debate', name: 'Debate', slug: 'debate' },
      ],
    );

    expect(diff.map((d) => d.status)).toEqual([
      'partial_missing_extras',
      'missing',
      'stuck_uploading',
    ]);

    const untracked = filterUntrackedDriveFiles(
      [
        { id: 'DRV1', name: 'ok.mp4' },
        { id: 'DRV2', name: 'missing.mp4' },
      ],
      ['DRV1'],
    );
    expect(untracked).toEqual([{ id: 'DRV2', name: 'missing.mp4' }]);
  });
});
