export interface FileValidationResult {
  valid: boolean;
  error?: string;
}

export function validateDocumentFileClient(
  file: File,
  acceptedExtensions: string[],
  maxBytes: number,
): FileValidationResult {
  const lower = file.name.toLowerCase().trim();
  const normalizedAccepted = acceptedExtensions.map((e) => {
    const clean = e.toLowerCase().trim();
    return clean.startsWith('.') ? clean : `.${clean}`;
  });
  const matchedExt = normalizedAccepted.find((ext) => lower.endsWith(ext));

  if (!matchedExt) {
    return {
      valid: false,
      error: `Invalid file format. Accepted formats: ${normalizedAccepted.join(', ')}`,
    };
  }

  if (file.size === 0) {
    return { valid: false, error: 'Selected file is empty (0 bytes).' };
  }

  if (file.size > maxBytes) {
    const limitMb = (maxBytes / (1024 * 1024)).toFixed(2);
    const actualMb = (file.size / (1024 * 1024)).toFixed(2);
    return {
      valid: false,
      error: `File size (${actualMb} MB) exceeds maximum allowed limit of ${limitMb} MB.`,
    };
  }

  return { valid: true };
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, idx)).toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`;
}

