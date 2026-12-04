import { EventRecord, ExtraUploadSlotConfig, SubmissionRound } from '../types/domain';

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

export const VIDEO_FILE_TYPE_OPTIONS: FileTypeOption[] = [
  {
    id: 'mp4',
    label: 'MP4 Video (.mp4)',
    category: 'document',
    extensions: ['.mp4'],
    acceptTokens: ['.mp4', 'video/mp4'],
  },
  {
    id: 'mov',
    label: 'QuickTime Video (.mov)',
    category: 'document',
    extensions: ['.mov'],
    acceptTokens: ['.mov', 'video/quicktime'],
  },
  {
    id: 'webm',
    label: 'WebM Video (.webm)',
    category: 'document',
    extensions: ['.webm'],
    acceptTokens: ['.webm', 'video/webm'],
  },
  {
    id: 'mkv',
    label: 'Matroska Video (.mkv)',
    category: 'document',
    extensions: ['.mkv'],
    acceptTokens: ['.mkv', 'video/x-matroska'],
  },
  {
    id: 'avi',
    label: 'AVI Video (.avi)',
    category: 'document',
    extensions: ['.avi'],
    acceptTokens: ['.avi', 'video/x-msvideo'],
  },
  {
    id: 'm4v',
    label: 'M4V Video (.m4v)',
    category: 'document',
    extensions: ['.m4v'],
    acceptTokens: ['.m4v', 'video/x-m4v'],
  },
];

export const DEFAULT_VIDEO_EXTENSIONS = ['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v'];

export const VIDEO_MAX_SIZE_PRESETS_MB = [25, 50, 100, 200, 500] as const;

export function isVideoSubmissionType(type?: string | null): boolean {
  return type === 'video_link' || type === 'video_file';
}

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
  for (const opt of [...FILE_TYPE_OPTIONS, ...VIDEO_FILE_TYPE_OPTIONS]) {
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
  catalog: FileTypeOption[] = FILE_TYPE_OPTIONS,
): string[] {
  const next = new Set(normalizeExtensions(currentExtensions));
  for (const ext of option.extensions) {
    if (checked) next.add(ext);
    else next.delete(ext);
  }
  // Canonicalize ordering cleanly to catalog declaration order
  return catalog.flatMap((opt) =>
    opt.extensions.filter((ext) => next.has(ext)),
  );
}

export function resolveEventExtraUploadSlots(
  event?: Pick<
    EventRecord,
    | 'round_mode'
    | 'extra_upload_slots'
    | 'extra_upload_enabled'
    | 'extra_upload_required'
    | 'extra_upload_heading'
    | 'extra_upload_description'
    | 'extra_upload_accepted_extensions'
    | 'extra_upload_max_file_size_bytes'
  > | null,
  round?: SubmissionRound,
): ExtraUploadSlotConfig[] {
  if (!event) return [];
  const normalizedSlots: ExtraUploadSlotConfig[] =
    Array.isArray(event.extra_upload_slots) && event.extra_upload_slots.length > 0
      ? event.extra_upload_slots.map((slot, idx) => ({
          id: slot.id?.trim() || `slot-${idx + 1}`,
          heading: slot.heading?.trim() || `Additional File ${idx + 1}`,
          description: slot.description?.trim() || null,
          required: Boolean(slot.required),
          judges_can_view: slot.judges_can_view !== false,
          include_in_prelims: slot.include_in_prelims !== false,
          include_in_finals: slot.include_in_finals !== false,
          accepted_extensions:
            Array.isArray(slot.accepted_extensions) && slot.accepted_extensions.length > 0
              ? slot.accepted_extensions
              : ALL_EXTENDED_FILE_EXTENSIONS,
          max_file_size_bytes: Number(slot.max_file_size_bytes || 10 * 1024 * 1024),
        }))
      : event.extra_upload_enabled
        ? [
            {
              id: 'slot-1',
              heading: event.extra_upload_heading?.trim() || 'Additional Files',
              description: event.extra_upload_description?.trim() || null,
              required: Boolean(event.extra_upload_required),
              judges_can_view: true,
              include_in_prelims: true,
              include_in_finals: true,
              accepted_extensions:
                Array.isArray(event.extra_upload_accepted_extensions) &&
                event.extra_upload_accepted_extensions.length > 0
                  ? event.extra_upload_accepted_extensions
                  : ALL_EXTENDED_FILE_EXTENSIONS,
              max_file_size_bytes: Number(event.extra_upload_max_file_size_bytes || 10 * 1024 * 1024),
            },
          ]
        : [];

  if (!round) return normalizedSlots;
  return normalizedSlots.filter((slot) =>
    round === 'finals' ? slot.include_in_finals !== false : slot.include_in_prelims !== false,
  );
}

