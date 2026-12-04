import { describe, expect, it } from 'vitest';
import {
  canReplaceSubmission,
  exportStatusFor,
  KritiHttpError,
  parseIngestPayload,
  structuredContentFor,
  titleFor,
} from '../../supabase/functions/_shared/kritiIngest';

const base = {
  external_ref: 'SUB-AB12CD',
  external_source: 'kriti',
  event_key: 'ug-poster-infographics',
  round: 'prelims',
  action: 'submitted',
  submitted_at: '2026-12-10T09:30:00.000Z',
  title: 'A rare case',
  participant: { name: 'Asha Rao', email: 'asha@example.invalid', college: 'GMC X' },
  texts: [{ key: 'abstract', label: 'Abstract', text: 'First paragraph.\n\nSecond paragraph.' }],
  files: [{ item_key: 'poster', filename: 'poster.pdf', mime: 'application/pdf', bytes: 1200, sha256: 'a'.repeat(64), url: 'https://example.invalid/x.pdf' }],
};

describe('parseIngestPayload', () => {
  it('accepts a full payload and keeps only the contract fields', () => {
    const p = parseIngestPayload(base);
    expect(p.external_ref).toBe('SUB-AB12CD');
    expect(p.files).toHaveLength(1);
    expect(p.texts[0].key).toBe('abstract');
  });

  it('defaults external_source to kriti and round to prelims', () => {
    const { external_source, round, ...rest } = base;
    const p = parseIngestPayload({ ...rest, action: 'submitted' });
    expect(p.external_source).toBe('kriti');
    expect(p.round).toBe('prelims');
  });

  it('refuses missing required fields, a bad email, a bad round or action', () => {
    const cases = [
      { external_ref: '' },
      { event_key: '' },
      { participant: { name: 'A', email: 'not-an-email' } },
      { round: 'semifinal' },
      { action: 'deleted' },
      { submitted_at: 'yesterday' },
    ];
    for (const patch of cases) {
      expect(() => parseIngestPayload({ ...base, ...patch })).toThrow(KritiHttpError);
    }
  });

  it('drops files that are not https links', () => {
    const p = parseIngestPayload({ ...base, files: [...base.files, { ...base.files[0], url: 'http://insecure.invalid/x.pdf' }] });
    expect(p.files).toHaveLength(1);
  });
});

describe('structuredContentFor', () => {
  it('turns a text answer into paragraph blocks the reader understands', () => {
    const c = structuredContentFor([{ key: 'abstract', label: 'Abstract', text: 'One.\n\nTwo.' }]);
    expect(c.blocks).toEqual([
      { type: 'paragraph', index: 0, text: 'Abstract' },
      { type: 'paragraph', index: 1, text: 'One.' },
      { type: 'paragraph', index: 2, text: 'Two.' },
    ]);
  });

  it('is empty for no texts', () => {
    expect(structuredContentFor([])).toEqual({ blocks: [] });
  });
});

describe('titleFor', () => {
  it('uses the given title, else the blind code', () => {
    expect(titleFor({ title: 'A rare case' })).toBe('A rare case');
    expect(titleFor({ title: '   ' }, 'K7Q2M')).toBe('Submission K7Q2M');
  });
});

describe('canReplaceSubmission', () => {
  it('allows a resend only for a final or archived row, never while judging', () => {
    expect(canReplaceSubmission('final')).toBe(true);
    expect(canReplaceSubmission('archived')).toBe(true);
    for (const s of ['under_evaluation', 'evaluation_completed', 'uploading', 'draft', 'administratively_reopened']) {
      expect(canReplaceSubmission(s)).toBe(false);
    }
  });
});

describe('exportStatusFor', () => {
  it('maps the shortlist truth, never evaluation_completed alone', () => {
    expect(exportStatusFor({ isFinalist: true, publishedAt: '2026-12-20T00:00:00Z', submissionStatus: 'final', round: 'prelims' })).toBe('shortlisted');
    expect(exportStatusFor({ isFinalist: false, publishedAt: '2026-12-20T00:00:00Z', submissionStatus: 'final', round: 'prelims' })).toBe('not_selected');
    expect(exportStatusFor({ isFinalist: false, publishedAt: null, submissionStatus: 'evaluation_completed', round: 'prelims' })).toBe('under_review');
    expect(exportStatusFor({ isFinalist: true, publishedAt: null, submissionStatus: 'final', round: 'finals' })).toBe('under_review');
  });
});
