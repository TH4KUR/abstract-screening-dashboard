import { describe, expect, it, vi } from 'vitest';
import {
  buildAcceptAttribute,
  FILE_TYPE_OPTIONS,
  toggleFileTypeOption,
} from '../../src/config/fileTypes';
import { validateDocumentFileClient } from '../../src/utils/fileValidation';

const { MOCK_ZIP_ENTRIES } = vi.hoisted(() => ({
  MOCK_ZIP_ENTRIES: new Set<string>(['[Content_Types].xml', 'ppt/presentation.xml']),
}));

vi.mock('npm:jszip@3.10.1', () => ({
  default: {
    loadAsync: async () => ({
      files: Array.from(MOCK_ZIP_ENTRIES).reduce<Record<string, { _data: { uncompressedSize: number } }>>(
        (acc, name) => {
          acc[name] = { _data: { uncompressedSize: 1024 } };
          return acc;
        },
        {},
      ),
      file: (name: string) => (MOCK_ZIP_ENTRIES.has(name) ? { name } : null),
    }),
  },
}));

import { validateDocumentBytes } from '../../supabase/functions/_shared/fileMagic';

describe('Extended File Format Config & Client Validation', () => {
  it('toggles PPT, PDF, and image formats cleanly in canonical order and builds accept string', () => {
    let selected = ['.doc', '.docx'];
    const pptxOpt = FILE_TYPE_OPTIONS.find((o) => o.id === 'pptx')!;
    const pdfOpt = FILE_TYPE_OPTIONS.find((o) => o.id === 'pdf')!;
    const jpgOpt = FILE_TYPE_OPTIONS.find((o) => o.id === 'jpg')!;

    selected = toggleFileTypeOption(selected, pptxOpt, true);
    selected = toggleFileTypeOption(selected, pdfOpt, true);
    selected = toggleFileTypeOption(selected, jpgOpt, true);

    expect(selected).toEqual(['.doc', '.docx', '.pptx', '.pdf', '.jpg', '.jpeg']);
    const acceptAttr = buildAcceptAttribute(selected);
    expect(acceptAttr).toContain('.pptx');
    expect(acceptAttr).toContain('.pdf');
    expect(acceptAttr).toContain('.jpeg');
    expect(acceptAttr).toContain('image/jpeg');
  });

  it('validates client uploads across ppt, pdf, jpg, png, webp', () => {
    const allowed = ['.ppt', '.pptx', '.pdf', '.jpg', '.jpeg', '.png', '.webp'];
    const maxBytes = 10 * 1024 * 1024;

    expect(
      validateDocumentFileClient(new File(['deck'], 'slides.pptx'), allowed, maxBytes),
    ).toEqual({ valid: true });
    expect(
      validateDocumentFileClient(new File(['pdf'], 'poster.pdf'), allowed, maxBytes),
    ).toEqual({ valid: true });
    expect(
      validateDocumentFileClient(new File(['img'], 'photo.jpeg'), allowed, maxBytes),
    ).toEqual({ valid: true });
    expect(
      validateDocumentFileClient(new File(['img'], 'diagram.webp'), allowed, maxBytes),
    ).toEqual({ valid: true });
    expect(
      validateDocumentFileClient(new File(['bad'], 'archive.zip'), allowed, maxBytes).valid,
    ).toBe(false);
  });
});

describe('Server Magic-Byte Validation (fileMagic.ts)', () => {
  const allAllowed = ['.doc', '.docx', '.ppt', '.pptx', '.pdf', '.jpg', '.jpeg', '.png', '.webp'];
  const maxBytes = 10 * 1024 * 1024;

  it('accepts valid PDF, JPEG, PNG, WebP, PPT, and PPTX signatures', async () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]); // %PDF-1.7
    const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const webpBytes = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    const pptBytes = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const pptxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);

    const rPdf = await validateDocumentBytes(pdfBytes, 'poster.pdf', 'application/pdf', allAllowed, maxBytes);
    expect(rPdf.extension).toBe('.pdf');
    expect(rPdf.mimeType).toBe('application/pdf');

    const rJpg = await validateDocumentBytes(jpgBytes, 'scan.jpg', 'image/jpeg', allAllowed, maxBytes);
    expect(rJpg.extension).toBe('.jpg');
    expect(rJpg.mimeType).toBe('image/jpeg');

    const rPng = await validateDocumentBytes(pngBytes, 'chart.png', 'image/png', allAllowed, maxBytes);
    expect(rPng.extension).toBe('.png');
    expect(rPng.mimeType).toBe('image/png');

    const rWebp = await validateDocumentBytes(webpBytes, 'img.webp', 'image/webp', allAllowed, maxBytes);
    expect(rWebp.extension).toBe('.webp');
    expect(rWebp.mimeType).toBe('image/webp');

    const rPpt = await validateDocumentBytes(
      pptBytes,
      'deck.ppt',
      'application/vnd.ms-powerpoint',
      allAllowed,
      maxBytes,
    );
    expect(rPpt.extension).toBe('.ppt');

    MOCK_ZIP_ENTRIES.clear();
    MOCK_ZIP_ENTRIES.add('[Content_Types].xml');
    MOCK_ZIP_ENTRIES.add('ppt/presentation.xml');
    const rPptx = await validateDocumentBytes(
      pptxBytes,
      'deck.pptx',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      allAllowed,
      maxBytes,
    );
    expect(rPptx.extension).toBe('.pptx');
  });

  it('rejects spoofed signatures and unaccepted extensions', async () => {
    const fakePdf = new Uint8Array([0x74, 0x65, 0x78, 0x74]); // "text"
    await expect(
      validateDocumentBytes(fakePdf, 'spoof.pdf', 'application/pdf', allAllowed, maxBytes),
    ).rejects.toThrow(/Invalid .pdf file signature/i);

    const validPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await expect(
      validateDocumentBytes(validPng, 'image.png', 'image/png', ['.pdf'], maxBytes),
    ).rejects.toThrow(/not accepted/i);
  });
});

