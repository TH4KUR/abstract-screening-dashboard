import JSZip from 'npm:jszip@3.10.1';

export type SupportedDocumentExtension =
  | '.doc'
  | '.docx'
  | '.ppt'
  | '.pptx'
  | '.pdf'
  | '.jpg'
  | '.jpeg'
  | '.png'
  | '.webp'
  | '.mp4'
  | '.mov'
  | '.webm'
  | '.mkv'
  | '.avi'
  | '.m4v';

export interface ValidatedDocumentInfo {
  extension: SupportedDocumentExtension;
  mimeType: string;
  sha256: string;
}

const OLE2_HEADER = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ZIP_HEADER = [0x50, 0x4b, 0x03, 0x04];
const JPEG_HEADER = [0xff, 0xd8, 0xff];
const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const RIFF_HEADER = [0x52, 0x49, 0x46, 0x46];
const WEBP_MARKER = [0x57, 0x45, 0x42, 0x50];
const AVI_MARKER = [0x41, 0x56, 0x49, 0x20];
const PDF_MARKER = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const FTYP_MARKER = [0x66, 0x74, 0x79, 0x70]; // ISO BMFF 'ftyp' at offset 4
const EBML_HEADER = [0x1a, 0x45, 0xdf, 0xa3]; // Matroska / WebM EBML header

const ALL_SUPPORTED_EXTENSIONS: SupportedDocumentExtension[] = [
  '.doc',
  '.docx',
  '.ppt',
  '.pptx',
  '.pdf',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.mp4',
  '.mov',
  '.webm',
  '.mkv',
  '.avi',
  '.m4v',
];

const VIDEO_CANONICAL_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.m4v': 'video/x-m4v',
};

const DOCUMENT_ALLOWED_MIMES: Record<string, string[]> = {
  '.doc': ['application/msword', 'application/vnd.ms-word', 'application/octet-stream', 'binary/octet-stream', ''],
  '.docx': [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/zip',
    'application/octet-stream',
    'binary/octet-stream',
    '',
  ],
  '.ppt': [
    'application/vnd.ms-powerpoint',
    'application/mspowerpoint',
    'application/powerpoint',
    'application/octet-stream',
    'binary/octet-stream',
    '',
  ],
  '.pptx': [
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/zip',
    'application/octet-stream',
    'binary/octet-stream',
    '',
  ],
  '.pdf': ['application/pdf', 'application/octet-stream', 'binary/octet-stream', ''],
  '.jpg': ['image/jpeg', 'image/jpg', 'image/pjpeg', 'application/octet-stream', 'binary/octet-stream', ''],
  '.jpeg': ['image/jpeg', 'image/jpg', 'image/pjpeg', 'application/octet-stream', 'binary/octet-stream', ''],
  '.png': ['image/png', 'application/octet-stream', 'binary/octet-stream', ''],
  '.webp': ['image/webp', 'application/octet-stream', 'binary/octet-stream', ''],
};

const DOCUMENT_CANONICAL_MIME: Record<string, string> = {
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

export const DEFAULT_VIDEO_EXTENSIONS = ['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v'];

function normalizeMime(rawMime: string): string {
  return String(rawMime ?? '')
    .toLowerCase()
    .trim()
    .split(';')[0]
    .trim();
}

export function resolveVideoUploadSpec(
  originalFilename: string,
  declaredMime: string,
  acceptedExtensions: string[],
): { extension: SupportedDocumentExtension; mimeType: string } {
  const ext = resolveExtension(originalFilename);
  if (!ext || !VIDEO_CANONICAL_MIME[ext]) {
    throw new Error(
      'Unsupported video extension. Supported Drive video formats: .mp4, .mov, .webm, .mkv, .avi, .m4v.',
    );
  }
  const normalizedAccepted = acceptedExtensions.map((e) => {
    const clean = e.toLowerCase().trim();
    return clean.startsWith('.') ? clean : `.${clean}`;
  });
  if (!normalizedAccepted.includes(ext)) {
    throw new Error(`Video format ${ext} is not accepted for this event.`);
  }
  const normalizedMime = normalizeMime(declaredMime);
  if (
    normalizedMime &&
    normalizedMime !== 'application/octet-stream' &&
    normalizedMime !== 'binary/octet-stream' &&
    !normalizedMime.startsWith('video/')
  ) {
    throw new Error(`Unexpected MIME type "${declaredMime}" for ${ext} video.`);
  }
  return {
    extension: ext,
    mimeType: VIDEO_CANONICAL_MIME[ext],
  };
}

/** Resolve either a video or document/poster/image format hosted on Google Drive by extension and Drive MIME. */
export function resolveDriveItemSpec(
  originalFilename: string,
  declaredMime: string,
  acceptedExtensions: string[],
): { extension: SupportedDocumentExtension; mimeType: string; isVideo: boolean } {
  const ext = resolveExtension(originalFilename);
  if (!ext) {
    throw new Error('Unsupported file extension for Drive file.');
  }
  if (VIDEO_CANONICAL_MIME[ext]) {
    const spec = resolveVideoUploadSpec(originalFilename, declaredMime, acceptedExtensions);
    return { ...spec, isVideo: true };
  }
  const normalizedAccepted = acceptedExtensions.map((e) => {
    const clean = e.toLowerCase().trim();
    return clean.startsWith('.') ? clean : `.${clean}`;
  });
  if (!normalizedAccepted.includes(ext)) {
    throw new Error(`Extension ${ext} is not accepted for this event.`);
  }
  const allowedMimes = DOCUMENT_ALLOWED_MIMES[ext];
  if (!allowedMimes) {
    throw new Error(`Unsupported format ${ext} for Drive copy.`);
  }
  assertAllowedMime(declaredMime, allowedMimes, ext);
  return {
    extension: ext,
    mimeType: DOCUMENT_CANONICAL_MIME[ext],
    isVideo: false,
  };
}

function matchesHeader(bytes: Uint8Array, expected: number[], offset = 0): boolean {
  if (bytes.length < offset + expected.length) return false;
  return expected.every((val, idx) => bytes[offset + idx] === val);
}

function findSignatureInPrefix(bytes: Uint8Array, marker: number[], maxScan = 1024): boolean {
  const limit = Math.min(bytes.length - marker.length, maxScan);
  for (let i = 0; i <= limit; i++) {
    if (matchesHeader(bytes, marker, i)) return true;
  }
  return false;
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

const MAX_OOXML_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
const MAX_OOXML_ENTRIES = 1000;

function resolveExtension(filename: string): SupportedDocumentExtension | null {
  const lower = filename.toLowerCase().trim();
  const sorted = [...ALL_SUPPORTED_EXTENSIONS].sort((a, b) => b.length - a.length);
  return sorted.find((ext) => lower.endsWith(ext)) ?? null;
}

function assertAllowedMime(declaredMime: string, allowed: string[], ext: string): void {
  const normalized = normalizeMime(declaredMime);
  if (
    !allowed.includes(normalized) &&
    normalized !== 'application/octet-stream' &&
    normalized !== 'binary/octet-stream'
  ) {
    throw new Error(`Unexpected MIME type "${declaredMime}" for ${ext} file.`);
  }
}

async function validateOoxmlArchive(
  bytes: Uint8Array,
  ext: '.docx' | '.pptx',
  requiredEntry: string,
): Promise<void> {
  if (!matchesHeader(bytes, ZIP_HEADER)) {
    throw new Error(`Invalid ${ext} file signature (expected OOXML ZIP archive).`);
  }
  try {
    const zip = await JSZip.loadAsync(bytes);
    const entries = Object.values(zip.files);
    if (entries.length > MAX_OOXML_ENTRIES) {
      throw new Error(`Invalid ${ext} archive: too many embedded entries.`);
    }
    let uncompressedTotal = 0;
    for (const entry of entries) {
      const meta = (entry as unknown as { _data?: { uncompressedSize?: number } })._data;
      uncompressedTotal += Number(meta?.uncompressedSize ?? 0);
      if (uncompressedTotal > MAX_OOXML_UNCOMPRESSED_BYTES) {
        throw new Error('Archive exceeds maximum safe uncompressed size limit (100 MB).');
      }
    }
    const hasContentTypes = Boolean(zip.file('[Content_Types].xml'));
    const hasRequired = Boolean(zip.file(requiredEntry));
    if (!hasContentTypes || !hasRequired) {
      throw new Error(`Invalid ${ext} structure: missing ${requiredEntry} or [Content_Types].xml.`);
    }
  } catch (err) {
    throw new Error(
      err instanceof Error ? err.message : `Unable to parse ${ext} archive`,
    );
  }
}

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

  const ext = resolveExtension(originalFilename);
  if (!ext) {
    throw new Error(
      'Unsupported file extension. Supported extensions: .doc, .docx, .ppt, .pptx, .pdf, .jpg, .jpeg, .png, .webp.',
    );
  }

  const normalizedAccepted = acceptedExtensions.map((e) => {
    const clean = e.toLowerCase().trim();
    return clean.startsWith('.') ? clean : `.${clean}`;
  });
  if (!normalizedAccepted.includes(ext)) {
    throw new Error(`Extension ${ext} is not accepted for this event.`);
  }

  let canonicalMime = 'application/octet-stream';

  switch (ext) {
    case '.doc':
      if (!matchesHeader(bytes, OLE2_HEADER)) {
        throw new Error('Invalid .doc file signature (expected OLE2 compound binary document).');
      }
      assertAllowedMime(
        declaredMime,
        ['application/msword', 'application/octet-stream', 'application/vnd.ms-word', ''],
        ext,
      );
      canonicalMime = 'application/msword';
      break;

    case '.docx':
      await validateOoxmlArchive(bytes, '.docx', 'word/document.xml');
      canonicalMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      break;

    case '.ppt':
      if (!matchesHeader(bytes, OLE2_HEADER)) {
        throw new Error('Invalid .ppt file signature (expected OLE2 PowerPoint presentation).');
      }
      assertAllowedMime(
        declaredMime,
        [
          'application/vnd.ms-powerpoint',
          'application/mspowerpoint',
          'application/powerpoint',
          'application/octet-stream',
          '',
        ],
        ext,
      );
      canonicalMime = 'application/vnd.ms-powerpoint';
      break;

    case '.pptx':
      await validateOoxmlArchive(bytes, '.pptx', 'ppt/presentation.xml');
      canonicalMime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
      break;

    case '.pdf':
      if (!findSignatureInPrefix(bytes, PDF_MARKER)) {
        throw new Error('Invalid .pdf file signature (expected %PDF- header).');
      }
      assertAllowedMime(declaredMime, ['application/pdf', 'application/octet-stream', ''], ext);
      canonicalMime = 'application/pdf';
      break;

    case '.jpg':
    case '.jpeg':
      if (!matchesHeader(bytes, JPEG_HEADER)) {
        throw new Error(`Invalid ${ext} file signature (expected JPEG SOI bytes).`);
      }
      assertAllowedMime(
        declaredMime,
        ['image/jpeg', 'image/jpg', 'image/pjpeg', 'application/octet-stream', ''],
        ext,
      );
      canonicalMime = 'image/jpeg';
      break;

    case '.png':
      if (!matchesHeader(bytes, PNG_HEADER)) {
        throw new Error('Invalid .png file signature (expected PNG header).');
      }
      assertAllowedMime(declaredMime, ['image/png', 'application/octet-stream', ''], ext);
      canonicalMime = 'image/png';
      break;

    case '.webp':
      if (!matchesHeader(bytes, RIFF_HEADER, 0) || !matchesHeader(bytes, WEBP_MARKER, 8)) {
        throw new Error('Invalid .webp file signature (expected RIFF WEBP header).');
      }
      assertAllowedMime(declaredMime, ['image/webp', 'application/octet-stream', ''], ext);
      canonicalMime = 'image/webp';
      break;

    case '.mp4':
    case '.m4v':
      if (!matchesHeader(bytes, FTYP_MARKER, 4)) {
        throw new Error(`Invalid ${ext} file signature (expected ISO BMFF ftyp box).`);
      }
      assertAllowedMime(
        declaredMime,
        ['video/mp4', 'video/x-m4v', 'application/octet-stream', ''],
        ext,
      );
      canonicalMime = VIDEO_CANONICAL_MIME[ext];
      break;

    case '.mov': {
      const movBox =
        matchesHeader(bytes, FTYP_MARKER, 4) ||
        matchesHeader(bytes, [0x6d, 0x6f, 0x6f, 0x76], 4) || // moov
        matchesHeader(bytes, [0x6d, 0x64, 0x61, 0x74], 4) || // mdat
        matchesHeader(bytes, [0x77, 0x69, 0x64, 0x65], 4) || // wide
        matchesHeader(bytes, [0x66, 0x72, 0x65, 0x65], 4); // free
      if (!movBox) {
        throw new Error('Invalid .mov file signature (expected QuickTime atom).');
      }
      assertAllowedMime(
        declaredMime,
        ['video/quicktime', 'video/mp4', 'application/octet-stream', ''],
        ext,
      );
      canonicalMime = 'video/quicktime';
      break;
    }

    case '.webm':
    case '.mkv':
      if (!matchesHeader(bytes, EBML_HEADER, 0)) {
        throw new Error(`Invalid ${ext} file signature (expected EBML header).`);
      }
      assertAllowedMime(
        declaredMime,
        ['video/webm', 'video/x-matroska', 'application/octet-stream', ''],
        ext,
      );
      canonicalMime = VIDEO_CANONICAL_MIME[ext];
      break;

    case '.avi':
      if (!matchesHeader(bytes, RIFF_HEADER, 0) || !matchesHeader(bytes, AVI_MARKER, 8)) {
        throw new Error('Invalid .avi file signature (expected RIFF AVI header).');
      }
      assertAllowedMime(
        declaredMime,
        ['video/x-msvideo', 'video/avi', 'video/msvideo', 'application/octet-stream', ''],
        ext,
      );
      canonicalMime = 'video/x-msvideo';
      break;
  }

  const sha256 = await computeSha256Hex(bytes);
  return {
    extension: ext,
    mimeType: canonicalMime,
    sha256,
  };
}
