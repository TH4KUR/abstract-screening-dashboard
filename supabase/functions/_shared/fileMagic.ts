import JSZip from 'npm:jszip@3.10.1';

export interface ValidatedDocumentInfo {
  extension: '.doc' | '.docx';
  mimeType: string;
  sha256: string;
}

const OLE2_HEADER = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ZIP_HEADER = [0x50, 0x4b, 0x03, 0x04];

function matchesHeader(bytes: Uint8Array, expected: number[]): boolean {
  if (bytes.length < expected.length) return false;
  return expected.every((val, idx) => bytes[idx] === val);
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

const MAX_DOCX_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;
const MAX_DOCX_ENTRIES = 500;

export async function validateDocumentBytes(
  bytes: Uint8Array,
  originalFilename: string,
  declaredMime: string,
  acceptedExtensions: string[],
  maxBytes: number,
): Promise<ValidatedDocumentInfo> {
  if (bytes.length === 0) {
    throw new Error('Uploaded file is empty');
  }
  if (bytes.length > maxBytes) {
    const limitMb = (maxBytes / (1024 * 1024)).toFixed(2);
    throw new Error(`File exceeds maximum allowed size of ${limitMb} MB`);
  }

  const lower = originalFilename.toLowerCase().trim();
  const ext = lower.endsWith('.docx') ? '.docx' : lower.endsWith('.doc') ? '.doc' : null;
  if (!ext) {
    throw new Error('Unsupported file extension. Only .doc and .docx files are accepted.');
  }

  const normalizedAccepted = acceptedExtensions.map((e) => e.toLowerCase().trim());
  if (!normalizedAccepted.includes(ext)) {
    throw new Error(`Extension ${ext} is not accepted for this event.`);
  }

  if (ext === '.doc') {
    if (!matchesHeader(bytes, OLE2_HEADER)) {
      throw new Error('Invalid .doc file signature (expected OLE2 compound binary document).');
    }
    const allowedMimes = [
      'application/msword',
      'application/octet-stream',
      'application/vnd.ms-word',
      '',
    ];
    if (!allowedMimes.includes(declaredMime.toLowerCase())) {
      throw new Error(`Unexpected MIME type "${declaredMime}" for .doc file.`);
    }
  } else {
    if (!matchesHeader(bytes, ZIP_HEADER)) {
      throw new Error('Invalid .docx file signature (expected OOXML ZIP archive).');
    }
    try {
      const zip = await JSZip.loadAsync(bytes);
      const entries = Object.values(zip.files);
      if (entries.length > MAX_DOCX_ENTRIES) {
        throw new Error('Invalid .docx archive: too many embedded entries.');
      }
      let uncompressedTotal = 0;
      for (const entry of entries) {
        const meta = (entry as unknown as { _data?: { uncompressedSize?: number } })._data;
        uncompressedTotal += Number(meta?.uncompressedSize ?? 0);
        if (uncompressedTotal > MAX_DOCX_UNCOMPRESSED_BYTES) {
          throw new Error('Archive exceeds maximum safe uncompressed size limit (25 MB).');
        }
      }
      const hasContentTypes = Boolean(zip.file('[Content_Types].xml'));
      const hasWordDoc = Boolean(zip.file('word/document.xml'));
      if (!hasContentTypes || !hasWordDoc) {
        throw new Error('Invalid .docx structure: missing word/document.xml or [Content_Types].xml.');
      }
    } catch (err) {
      throw new Error(
        err instanceof Error ? err.message : 'Unable to parse .docx archive',
      );
    }
  }

  const sha256 = await computeSha256Hex(bytes);
  return {
    extension: ext,
    mimeType:
      ext === '.docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/msword',
    sha256,
  };
}

