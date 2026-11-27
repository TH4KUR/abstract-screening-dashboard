export type ListType = 'bullet' | 'ordered';

export interface ListItemNode {
  text: string;
  level?: number;
}

export interface ParagraphBlockInput {
  type: 'paragraph';
  index: number;
  text: string;
  style?: string;
}

export interface ListBlockNode {
  type: 'list';
  index: number;
  listType: ListType;
  items: ListItemNode[];
}

export interface RawDocumentItem {
  kind: 'paragraph' | 'image';
  text?: string;
  style?: string;
  xmlListType?: ListType | null;
  xmlLevel?: number;
  image?: {
    filename: string;
    mimeType: string;
    width: number | null;
    height: number | null;
    driveFileId?: string | null;
    viewUrl?: string | null;
  };
}

const BULLET_PREFIX_REGEX = /^[\-\*\u2022\u25E6\u25AA\u2023\u2043\u2219]\s+(.+)$/;
const NUMERIC_ORDERED_REGEX = /^\(?\d{1,3}[.)]\s+(.+)$/;
const LOWER_ALPHA_ORDERED_REGEX = /^\(?[a-z][.)]\s+(.+)$/;
const UPPER_ALPHA_ORDERED_REGEX = /^\(?[A-Z][.)]\s+(.+)$/;

type OrderedKind = 'numeric' | 'lower_alpha' | 'upper_alpha';

/**
 * Parse Word `word/numbering.xml` into a lookup map from `<w:numId>` to `'bullet' | 'ordered'`
 * (per indentation level, plus a default format for that `numId`).
 */
export function parseWordNumberingXml(
  numberingXml: string | undefined,
): Map<string, Map<number, ListType>> {
  const numIdToLevels = new Map<string, Map<number, ListType>>();
  if (!numberingXml) return numIdToLevels;

  const abstractFormats = new Map<string, Map<number, ListType>>();
  const abstractRegex = /<w:abstractNum\b[^>]*w:abstractNumId="([^"]+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g;
  let absMatch: RegExpExecArray | null;
  while ((absMatch = abstractRegex.exec(numberingXml)) !== null) {
    const absId = absMatch[1];
    const absBody = absMatch[2];
    const lvlMap = new Map<number, ListType>();
    const lvlRegex = /<w:lvl\b[^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g;
    let lvlMatch: RegExpExecArray | null;
    while ((lvlMatch = lvlRegex.exec(absBody)) !== null) {
      const ilvl = Number(lvlMatch[1]);
      const fmtMatch = lvlMatch[2].match(/<w:numFmt\b[^>]*w:val="([^"]+)"/);
      const numFmt = (fmtMatch?.[1] ?? 'bullet').toLowerCase();
      lvlMap.set(ilvl, numFmt === 'bullet' || numFmt === 'none' ? 'bullet' : 'ordered');
    }
    abstractFormats.set(absId, lvlMap);
  }

  const numRegex = /<w:num\b[^>]*w:numId="([^"]+)"[^>]*>([\s\S]*?)<\/w:num>/g;
  let numMatch: RegExpExecArray | null;
  while ((numMatch = numRegex.exec(numberingXml)) !== null) {
    const numId = numMatch[1];
    const absRef = numMatch[2].match(/<w:abstractNumId\b[^>]*w:val="([^"]+)"/);
    if (absRef && abstractFormats.has(absRef[1])) {
      numIdToLevels.set(numId, abstractFormats.get(absRef[1])!);
    }
  }

  return numIdToLevels;
}

/**
 * Detect whether a text string starts with an explicit bullet or ordered prefix
 * (used both when Word authors typed `- item` / `1. item` directly without `<w:numPr>`
 * and to clean literal markers before pasting into Canva lists).
 */
export function detectTextListPrefix(rawText: string): {
  listType: ListType;
  orderedKind?: OrderedKind;
  cleanText: string;
} | null {
  const trimmed = rawText.trim();
  const bulletMatch = trimmed.match(BULLET_PREFIX_REGEX);
  if (bulletMatch && bulletMatch[1].trim().length > 0) {
    return { listType: 'bullet', cleanText: bulletMatch[1].trim() };
  }
  const numMatch = trimmed.match(NUMERIC_ORDERED_REGEX);
  if (numMatch && numMatch[1].trim().length > 0) {
    return { listType: 'ordered', orderedKind: 'numeric', cleanText: numMatch[1].trim() };
  }
  const lowerMatch = trimmed.match(LOWER_ALPHA_ORDERED_REGEX);
  if (lowerMatch && lowerMatch[1].trim().length > 0) {
    return { listType: 'ordered', orderedKind: 'lower_alpha', cleanText: lowerMatch[1].trim() };
  }
  const upperMatch = trimmed.match(UPPER_ALPHA_ORDERED_REGEX);
  if (upperMatch && upperMatch[1].trim().length > 0) {
    return { listType: 'ordered', orderedKind: 'upper_alpha', cleanText: upperMatch[1].trim() };
  }
  return null;
}

/**
 * Group consecutive list paragraphs of the same type into single `list` blocks,
 * stripping raw marker prefixes and assigning sequential block indices.
 */
export function groupRawDocumentItems<
  TImg extends {
    filename: string;
    mimeType: string;
    width: number | null;
    height: number | null;
    driveFileId?: string | null;
    viewUrl?: string | null;
  },
>(
  items: Array<
    | {
        kind: 'paragraph';
        text: string;
        style?: string;
        xmlListType?: ListType | null;
        xmlLevel?: number;
      }
    | { kind: 'image'; image: TImg }
  >,
): Array<
  | ParagraphBlockInput
  | ListBlockNode
  | (TImg & { type: 'image'; index: number })
> {
  // Classify each paragraph item; non-XML ordered prefixes require >= 2 adjacent items
  // sharing the same marker style (e.g. `1.` + `2.`, never merging `A. Smith` after `2.`).
  const classifications: Array<{
    listType: ListType;
    orderedKind?: OrderedKind;
    cleanText: string;
    level: number;
    explicit: boolean;
  } | null> = items.map((item) => {
    if (item.kind === 'image') return null;
    const prefix = detectTextListPrefix(item.text);
    if (item.xmlListType) {
      return {
        listType: item.xmlListType,
        orderedKind: prefix?.orderedKind,
        cleanText:
          prefix && prefix.listType === item.xmlListType ? prefix.cleanText : item.text.trim(),
        level: Math.max(0, Math.min(3, item.xmlLevel ?? 0)),
        explicit: true,
      };
    }
    if (prefix) {
      return {
        listType: prefix.listType,
        orderedKind: prefix.orderedKind,
        cleanText: prefix.cleanText,
        level: 0,
        explicit: prefix.listType === 'bullet',
      };
    }
    return null;
  });

  // Validate adjacent non-explicit ordered items (must appear in runs >= 2 with same orderedKind)
  for (let i = 0; i < classifications.length; i++) {
    const cls = classifications[i];
    if (cls && !cls.explicit && cls.listType === 'ordered') {
      const prev = i > 0 ? classifications[i - 1] : null;
      const next = i + 1 < classifications.length ? classifications[i + 1] : null;
      const prevSame =
        prev !== null &&
        prev.listType === 'ordered' &&
        (prev.explicit || prev.orderedKind === cls.orderedKind);
      const nextSame =
        next !== null &&
        next.listType === 'ordered' &&
        (next.explicit || next.orderedKind === cls.orderedKind);
      if (!prevSame && !nextSame) {
        classifications[i] = null;
      }
    }
  }

  const result: Array<ParagraphBlockInput | ListBlockNode | (TImg & { type: 'image'; index: number })> = [];
  let blockIndex = 0;
  let activeList: ListBlockNode | null = null;

  const flushList = () => {
    if (activeList && activeList.items.length > 0) {
      result.push(activeList);
    }
    activeList = null;
  };

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind === 'image') {
      flushList();
      result.push({
        type: 'image',
        index: blockIndex++,
        ...item.image,
      });
      continue;
    }

    const cls = classifications[i];
    if (cls) {
      if (!activeList || activeList.listType !== cls.listType) {
        flushList();
        activeList = {
          type: 'list',
          index: blockIndex++,
          listType: cls.listType,
          items: [],
        };
      }
      activeList.items.push({
        text: cls.cleanText,
        ...(cls.level > 0 ? { level: cls.level } : {}),
      });
    } else {
      flushList();
      result.push({
        type: 'paragraph',
        index: blockIndex++,
        text: item.text,
        ...(item.style ? { style: item.style } : {}),
      });
    }
  }

  flushList();
  return result;
}

/**
 * Normalize already-extracted StructuredContentBlock arrays so legacy extractions
 * containing consecutive `- item` / `1. item` paragraphs render and copy as grouped lists.
 */
export function normalizeStructuredBlocks<
  T extends
    | ParagraphBlockInput
    | ListBlockNode
    | {
        type: 'image';
        index: number;
        filename: string;
        mimeType: string;
        width: number | null;
        height: number | null;
        driveFileId: string | null;
        viewUrl: string | null;
      },
>(blocks: T[] | null | undefined): T[] {
  if (!blocks || blocks.length === 0) return [];
  // If the block array contains a pre-built list block, keep existing list blocks intact
  // while still grouping any adjacent text-prefix paragraph runs around them.
  const hasOnlyLegacyOrTextRuns = blocks.every((b) => b.type === 'paragraph' || b.type === 'image');
  if (hasOnlyLegacyOrTextRuns) {
    return groupRawDocumentItems(
      blocks.map((b) =>
        b.type === 'image'
          ? {
              kind: 'image' as const,
              image: {
                filename: b.filename,
                mimeType: b.mimeType,
                width: b.width,
                height: b.height,
                driveFileId: b.driveFileId,
                viewUrl: b.viewUrl,
              },
            }
          : { kind: 'paragraph' as const, text: (b as ParagraphBlockInput).text, style: (b as ParagraphBlockInput).style },
      ),
    ) as unknown as T[];
  }
  return blocks;
}
