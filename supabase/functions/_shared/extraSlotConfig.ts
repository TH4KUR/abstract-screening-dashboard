export interface ServerExtraUploadSlotConfig {
  id: string;
  heading: string;
  required: boolean;
  judges_can_view: boolean;
  include_in_prelims: boolean;
  include_in_finals: boolean;
  accepted_extensions: string[];
  max_file_size_bytes: number;
}

export const DEFAULT_EXTRA_EXTENSIONS = [
  '.doc',
  '.docx',
  '.ppt',
  '.pptx',
  '.pdf',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
];

const SENSITIVE_EXTRA_SLOT_PATTERN =
  /(\battestation\b|\bconsent\b|\bdeclaration\b|\bnoc\b|\bbonafide\b|\bid[_ -]?card\b|\bidentity\b|\breceipt\b|\bpayment\b|\bcertificate\b|\bundertaking\b|\baffidavit\b)/i;

export function resolveServerExtraUploadSlots(
  event: Record<string, unknown>,
  round?: 'prelims' | 'finals',
): ServerExtraUploadSlotConfig[] {
  const rawSlots = event.extra_upload_slots;
  const normalizedSlots: ServerExtraUploadSlotConfig[] =
    Array.isArray(rawSlots) && rawSlots.length > 0
      ? rawSlots.map((raw, idx) => {
          const slot = raw as Record<string, unknown>;
          const exts =
            Array.isArray(slot.accepted_extensions) && slot.accepted_extensions.length > 0
              ? slot.accepted_extensions.map((e) => String(e))
              : DEFAULT_EXTRA_EXTENSIONS;
          return {
            id: String(slot.id ?? `slot-${idx + 1}`).trim() || `slot-${idx + 1}`,
            heading: String(slot.heading ?? '').trim() || `Additional File ${idx + 1}`,
            required: Boolean(slot.required),
            judges_can_view: slot.judges_can_view !== false,
            include_in_prelims: slot.include_in_prelims !== false,
            include_in_finals: slot.include_in_finals !== false,
            accepted_extensions: exts,
            max_file_size_bytes: Number(slot.max_file_size_bytes || 10 * 1024 * 1024),
          };
        })
      : event.extra_upload_enabled
        ? [
            {
              id: 'slot-1',
              heading: String(event.extra_upload_heading ?? '').trim() || 'Additional Files',
              required: Boolean(event.extra_upload_required),
              judges_can_view: true,
              include_in_prelims: true,
              include_in_finals: true,
              accepted_extensions:
                Array.isArray(event.extra_upload_accepted_extensions) &&
                event.extra_upload_accepted_extensions.length > 0
                  ? event.extra_upload_accepted_extensions.map((e) => String(e))
                  : DEFAULT_EXTRA_EXTENSIONS,
              max_file_size_bytes: Number(
                event.extra_upload_max_file_size_bytes || 10 * 1024 * 1024,
              ),
            },
          ]
        : [];

  if (!round) return normalizedSlots;
  return normalizedSlots.filter((slot) =>
    round === 'finals' ? slot.include_in_finals : slot.include_in_prelims,
  );
}

export function normalizeExtraSlotId(rawKey: string): string {
  const normalized = String(rawKey ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return normalized || 'extra_file';
}

export function humanizeExtraSlotHeading(rawKey: string): string {
  const cleaned = String(rawKey ?? '')
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
  if (!cleaned) return 'Additional File';
  if (cleaned.toLowerCase() === 'id card') return 'ID Card';
  if (cleaned.toLowerCase() === 'noc') return 'NOC';
  return cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function isSensitiveComplianceSlot(rawKeyOrHeading: string): boolean {
  const spaced = String(rawKeyOrHeading ?? '')
    .trim()
    .replace(/[_-]+/g, ' ');
  return SENSITIVE_EXTRA_SLOT_PATTERN.test(spaced);
}

export function mergeKritiExtraSlotsIntoEventConfig(params: {
  existingSlots: unknown;
  existingExtraEnabled: boolean;
  existingFinalsExtraEnabled: boolean;
  round: 'prelims' | 'finals';
  incomingExtras: Array<{
    slotId: string;
    heading: string;
    extension?: string;
    maxBytes?: number;
  }>;
}): {
  updatedSlots: ServerExtraUploadSlotConfig[];
  addedKeys: string[];
  needsUpdate: boolean;
  extraUploadEnabled: boolean;
  extraUploadFinalsEnabled: boolean;
} {
  const existing = resolveServerExtraUploadSlots({
    extra_upload_slots: params.existingSlots,
    extra_upload_enabled: false,
  });
  const byId = new Map(existing.map((s) => [s.id.trim().toLowerCase(), s]));
  const updatedSlots = [...existing];
  const addedKeys: string[] = [];
  let needsUpdate = false;
  let extraUploadEnabled = params.existingExtraEnabled;
  let extraUploadFinalsEnabled = params.existingFinalsExtraEnabled;

  for (const extra of params.incomingExtras) {
    const cleanId = normalizeExtraSlotId(extra.slotId);
    const keyLower = cleanId.toLowerCase();
    const matched = byId.get(keyLower);

    if (matched) {
      if (params.round === 'prelims' && !matched.include_in_prelims) {
        matched.include_in_prelims = true;
        needsUpdate = true;
      }
      if (params.round === 'finals' && !matched.include_in_finals) {
        matched.include_in_finals = true;
        needsUpdate = true;
      }
      if (
        extra.extension &&
        !matched.accepted_extensions.map((e) => e.toLowerCase()).includes(extra.extension.toLowerCase())
      ) {
        matched.accepted_extensions = [...matched.accepted_extensions, extra.extension.toLowerCase()];
        needsUpdate = true;
      }
    } else {
      const heading = extra.heading.trim() || humanizeExtraSlotHeading(cleanId);
      const extSet = new Set([
        ...DEFAULT_EXTRA_EXTENSIONS,
        ...(extra.extension ? [extra.extension.toLowerCase()] : []),
      ]);
      const created: ServerExtraUploadSlotConfig = {
        id: cleanId,
        heading,
        required: false,
        judges_can_view: !isSensitiveComplianceSlot(`${cleanId} ${heading}`),
        include_in_prelims: true,
        include_in_finals: true,
        accepted_extensions: Array.from(extSet),
        max_file_size_bytes: Math.max(10 * 1024 * 1024, Number(extra.maxBytes ?? 0)),
      };
      byId.set(keyLower, created);
      updatedSlots.push(created);
      addedKeys.push(cleanId);
      needsUpdate = true;
    }
  }

  if (params.incomingExtras.length > 0) {
    if (params.round === 'finals' && !extraUploadFinalsEnabled) {
      extraUploadFinalsEnabled = true;
      needsUpdate = true;
    }
    if (params.round === 'prelims' && !extraUploadEnabled) {
      extraUploadEnabled = true;
      needsUpdate = true;
    }
    if (!extraUploadEnabled) {
      extraUploadEnabled = true;
      needsUpdate = true;
    }
  }

  return {
    updatedSlots,
    addedKeys,
    needsUpdate,
    extraUploadEnabled,
    extraUploadFinalsEnabled,
  };
}

