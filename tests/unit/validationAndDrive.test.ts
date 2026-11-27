import { describe, expect, it } from 'vitest';
import { DEFAULT_MAX_FILE_BYTES } from '../../src/config/constants';
import {
  buildDrivePreviewUrl,
  parseDriveFileIdClient,
  parseDriveFolderIdClient,
} from '../../src/utils/driveUrl';
import { validateDocumentFileClient } from '../../src/utils/fileValidation';

describe('validateDocumentFileClient', () => {
  it('accepts .doc and .docx within 5 MB limit', () => {
    const docFile = new File(['hello'], 'abstract.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    expect(validateDocumentFileClient(docFile, ['.doc', '.docx'], DEFAULT_MAX_FILE_BYTES)).toEqual({
      valid: true,
    });
  });

  it('rejects PDF and oversized files', () => {
    const pdf = new File(['%PDF-1.4'], 'paper.pdf', { type: 'application/pdf' });
    const res1 = validateDocumentFileClient(pdf, ['.doc', '.docx'], DEFAULT_MAX_FILE_BYTES);
    expect(res1.valid).toBe(false);

    const big = new File([new Uint8Array(DEFAULT_MAX_FILE_BYTES + 10)], 'huge.docx');
    const res2 = validateDocumentFileClient(big, ['.doc', '.docx'], DEFAULT_MAX_FILE_BYTES);
    expect(res2.valid).toBe(false);
    expect(res2.error).toMatch(/exceeds maximum/);
  });
});

describe('driveUrl utilities', () => {
  it('extracts Drive file IDs from supported formats and rejects non-Drive or folder URLs', () => {
    expect(
      parseDriveFileIdClient('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWx/view?usp=sharing'),
    ).toBe('1AbCdEfGhIjKlMnOpQrStUvWx');
    expect(
      parseDriveFileIdClient('https://drive.google.com/file/u/0/d/1AbCdEfGhIjKlMnOpQrStUvWx/view'),
    ).toBe('1AbCdEfGhIjKlMnOpQrStUvWx');
    expect(
      parseDriveFileIdClient('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWx'),
    ).toBe('1AbCdEfGhIjKlMnOpQrStUvWx');
    expect(
      parseDriveFileIdClient('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWx'),
    ).toBeNull();
    expect(parseDriveFileIdClient('https://evil.example.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWx')).toBeNull();
    expect(buildDrivePreviewUrl('ABC123456789')).toBe(
      'https://drive.google.com/file/d/ABC123456789/preview',
    );
    expect(
      parseDriveFolderIdClient('https://drive.google.com/drive/folders/1FolderIdAbCdEfGh?usp=sharing'),
    ).toBe('1FolderIdAbCdEfGh');
    expect(parseDriveFolderIdClient('1RawFolderIdOnly')).toBe('1RawFolderIdOnly');
  });
});

