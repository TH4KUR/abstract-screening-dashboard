import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../../src/components/common/ErrorBoundary';
import { parseDriveFileIdClient, parseDriveFolderIdClient } from '../../src/utils/driveUrl';
import { validateDocumentFileClient } from '../../src/utils/fileValidation';
import { parseDelegatePasteInput } from '../../src/utils/importParser';

function BrokenComponent(): React.ReactElement {
  throw new Error('ChunkLoadError: Loading chunk analytics failed.');
}

describe('Production Security & Resilience Checks', () => {
  it('catches rendering/chunk errors cleanly inside ErrorBoundary', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <ErrorBoundary>
        <BrokenComponent />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(/Unable to Load View/i);
    expect(screen.getByRole('button', { name: /Reload Application/i })).toBeInTheDocument();
    spy.mockRestore();
  });

  it('rejects non-Drive / SSRF-like URLs and folder URLs in Drive file ID extraction', () => {
    expect(parseDriveFileIdClient('http://127.0.0.1:8080/file/d/123456789012/view')).toBeNull();
    expect(parseDriveFileIdClient('https://evil-drive.com/file/d/123456789012/view')).toBeNull();
    expect(
      parseDriveFileIdClient('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr'),
    ).toBeNull();
    expect(
      parseDriveFileIdClient('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view?usp=sharing'),
    ).toBe('1AbCdEfGhIjKlMnOpQr');
    expect(
      parseDriveFolderIdClient('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr?usp=drive_link'),
    ).toBe('1AbCdEfGhIjKlMnOpQr');
  });

  it('enforces client-side extension, empty-file, and max-byte validation boundaries', () => {
    const badFile = new File(['<script>alert(1)</script>'], 'payload.html', {
      type: 'text/html',
    });
    expect(validateDocumentFileClient(badFile, ['.doc', '.docx'], 5_242_880).valid).toBe(false);

    const emptyDocx = new File([], 'empty.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    expect(validateDocumentFileClient(emptyDocx, ['.doc', '.docx'], 5_242_880).valid).toBe(false);

    const validDocx = new File([new Uint8Array(1024)], 'abstract.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    expect(validateDocumentFileClient(validDocx, ['.doc', '.docx'], 5_242_880).valid).toBe(true);
  });

  it('parses multi-event quoted CSV and merges duplicate emails safely', () => {
    const events = [
      { id: 'ev-1', name: 'KRITI 2027', slug: 'kriti-2027' },
      { id: 'ev-2', name: 'Debate', slug: 'debate' },
    ];
    const parsed = parseDelegatePasteInput(
      [
        'Delegate Name,Email,Events',
        'Dr. One,ONE@EXAMPLE.COM,"KRITI 2027"',
        'Dr. One,one@example.com,"Debate"',
        'Bad User,not-an-email,"KRITI 2027"',
      ].join('\n'),
      events,
    );

    expect(parsed.validRows).toHaveLength(1);
    expect(parsed.validRows[0].email).toBe('one@example.com');
    expect(parsed.validRows[0].matchedEventIds).toEqual(['ev-1', 'ev-2']);
    expect(parsed.invalidRows).toHaveLength(1);
  });
});
