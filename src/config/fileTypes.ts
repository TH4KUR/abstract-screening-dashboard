export interface FileTypeOption {
  id: string;
  label: string;
  category: 'document' | 'presentation' | 'pdf' | 'image';
  extensions: string[];
  acceptTokens: string[];
}

export const FILE_TYPE_OPTIONS: FileTypeOption[] = [
  {
    id: 'doc',
    label: 'Word Legacy (.doc)',
    category: 'document',
    extensions: ['.doc'],
    acceptTokens: ['.doc', 'application/msword'],
  },
  {
    id: 'docx',
    label: 'Word Document (.docx)',
    category: 'document',
    extensions: ['.docx'],
    acceptTokens: [
      '.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
  },
  {
    id: 'ppt',
    label: 'PowerPoint Legacy (.ppt)',
    category: 'presentation',
    extensions: ['.ppt'],
    acceptTokens: ['.ppt', 'application/vnd.ms-powerpoint'],
  },
  {
    id: 'pptx',
    label: 'PowerPoint Slides (.pptx)',
    category: 'presentation',
    extensions: ['.pptx'],
    acceptTokens: [
      '.pptx',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ],
  },
  {
    id: 'pdf',
    label: 'PDF Document (.pdf)',
    category: 'pdf',
    extensions: ['.pdf'],
    acceptTokens: ['.pdf', 'application/pdf'],
  },
  {
    id: 'jpg',
    label: 'JPEG Image (.jpg, .jpeg)',
    category: 'image',
    extensions: ['.jpg', '.jpeg'],
    acceptTokens: ['.jpg', '.jpeg', 'image/jpeg'],
  },
  {
    id: 'png',
    label: 'PNG Image (.png)',
    category: 'image',
    extensions: ['.png'],
    acceptTokens: ['.png', 'image/png'],
  },
  {
    id: 'webp',
    label: 'WebP Image (.webp)',
    category: 'image',
    extensions: ['.webp'],
    acceptTokens: ['.webp', 'image/webp'],
  },
];

export const DEFAULT_DOCUMENT_EXTENSIONS = ['.doc', '.docx'];

export const ALL_EXTENDED_FILE_EXTENSIONS = FILE_TYPE_OPTIONS.flatMap((o) => o.extensions);

export function normalizeExtensions(extensions: string[] | null | undefined): string[] {
  const seen = new Set<string>();
  for (const raw of extensions ?? []) {
    const clean = raw.toLowerCase().trim();
    if (!clean) continue;
    seen.add(clean.startsWith('.') ? clean : `.${clean}`);
  }
  return Array.from(seen);
}

export function buildAcceptAttribute(extensions: string[] | null | undefined): string {
  const normalized = normalizeExtensions(extensions);
  if (normalized.length === 0) return '';
  const tokens = new Set<string>(normalized);
  for (const opt of FILE_TYPE_OPTIONS) {
    if (opt.extensions.some((ext) => normalized.includes(ext))) {
      for (const tok of opt.acceptTokens) tokens.add(tok);
    }
  }
  return Array.from(tokens).join(',');
}

export function isOptionChecked(
  selectedExtensions: string[] | null | undefined,
  option: FileTypeOption,
): boolean {
  const normalized = normalizeExtensions(selectedExtensions);
  return option.extensions.some((ext) => normalized.includes(ext));
}

export function toggleFileTypeOption(
  currentExtensions: string[] | null | undefined,
  option: FileTypeOption,
  checked: boolean,
): string[] {
  const next = new Set(normalizeExtensions(currentExtensions));
  for (const ext of option.extensions) {
    if (checked) next.add(ext);
    else next.delete(ext);
  }
  // Canonicalize ordering cleanly to FILE_TYPE_OPTIONS declaration order
  return FILE_TYPE_OPTIONS.flatMap((opt) =>
    opt.extensions.filter((ext) => next.has(ext)),
  );
}

