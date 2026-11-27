import JSZip from 'npm:jszip@3.10.1';
import {
  groupRawDocumentItems,
  ListBlockNode,
  ListType,
  parseWordNumberingXml,
} from './listGrouping.ts';

export interface ExtractedParagraphBlock {
  type: 'paragraph';
  index: number;
  text: string;
  style?: string;
}

export interface ExtractedImageDescriptor {
  type: 'image';
  index: number;
  mediaPath: string;
  filename: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  bytes: Uint8Array;
}

export interface DocxExtractionResult {
  blocks: Array<
    | ExtractedParagraphBlock
    | ListBlockNode
    | {
        type: 'image';
        index: number;
        filename: string;
        mimeType: string;
        width: number | null;
        height: number | null;
      }
  >;
  images: ExtractedImageDescriptor[];
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

function inferImageMime(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'application/octet-stream';
}

function parseImageDimensions(bytes: Uint8Array): { width: number | null; height: number | null } {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
  }
  if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      const len = view.getUint16(offset + 2, false);
      if (marker >= 0xc0 && marker <= 0xc3) {
        return {
          height: view.getUint16(offset + 5, false),
          width: view.getUint16(offset + 7, false),
        };
      }
      if (len < 2) break;
      offset += 2 + len;
    }
  }
  return { width: null, height: null };
}

const MAX_EXTRACTED_IMAGES = 25;
const MAX_TOTAL_UNCOMPRESSED_EXTRACT_BYTES = 25 * 1024 * 1024;
const MAX_SINGLE_MEDIA_BYTES = 8 * 1024 * 1024;

export async function extractDocxStructuredContent(docxBytes: Uint8Array): Promise<DocxExtractionResult> {
  const zip = await JSZip.loadAsync(docxBytes);
  let totalUncompressed = 0;
  for (const entry of Object.values(zip.files)) {
    const meta = (entry as unknown as { _data?: { uncompressedSize?: number } })._data;
    totalUncompressed += Number(meta?.uncompressedSize ?? 0);
    if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_EXTRACT_BYTES) {
      throw new Error('Document exceeds safe extraction archive budget (25 MB).');
    }
  }
  const docXml = await zip.file('word/document.xml')?.async('string');
  if (!docXml) {
    throw new Error('Cannot extract structured content: word/document.xml missing');
  }

  const relMap = new Map<string, string>();
  const relsXml = await zip.file('word/_rels/document.xml.rels')?.async('string');
  if (relsXml) {
    const relRegex = /<Relationship\b[^>]*>/g;
    for (const tag of relsXml.match(relRegex) ?? []) {
      const idMatch = tag.match(/\bId="([^"]+)"/);
      const targetMatch = tag.match(/\bTarget="([^"]+)"/);
      if (idMatch && targetMatch) {
        const cleanTarget = targetMatch[1].replace(/^\/+/, '');
        const fullTarget = cleanTarget.startsWith('word/') ? cleanTarget : `word/${cleanTarget}`;
        relMap.set(idMatch[1], fullTarget);
      }
    }
  }

  const numberingXml = await zip.file('word/numbering.xml')?.async('string');
  const numberingMap = parseWordNumberingXml(numberingXml);

  const rawItems: Array<
    | {
        kind: 'paragraph';
        text: string;
        style?: string;
        xmlListType?: ListType | null;
        xmlLevel?: number;
      }
    | {
        kind: 'image';
        image: {
          filename: string;
          mimeType: string;
          width: number | null;
          height: number | null;
        };
      }
  > = [];
  const images: ExtractedImageDescriptor[] = [];
  const seenMedia = new Set<string>();

  // Walk paragraphs in exact document order
  const pMatches = docXml.match(/<w:p\b[\s\S]*?<\/w:p>/g) ?? [];
  for (const pXml of pMatches) {
    const styleMatch = pXml.match(/<w:pStyle\b[^>]*w:val="([^"]+)"/);
    const style = styleMatch?.[1];
    const numIdMatch = pXml.match(/<w:numId\b[^>]*w:val="([^"]+)"/);
    const ilvlMatch = pXml.match(/<w:ilvl\b[^>]*w:val="(\d+)"/);

    let xmlListType: ListType | null = null;
    const xmlLevel = ilvlMatch ? Number(ilvlMatch[1]) : 0;
    if (numIdMatch && numIdMatch[1] !== '0') {
      const levelFormats = numberingMap.get(numIdMatch[1]);
      xmlListType = levelFormats?.get(xmlLevel) ?? levelFormats?.get(0) ?? 'bullet';
    } else if (style) {
      const lowerStyle = style.toLowerCase();
      if (lowerStyle.includes('listbullet')) xmlListType = 'bullet';
      else if (lowerStyle.includes('listnumber')) xmlListType = 'ordered';
    }

    // Extract clean paragraph text (joining runs, treating tabs as spaces, collapsing artificial breaks)
    const tokenRegex = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g;
    let textBuf = '';
    let match: RegExpExecArray | null;
    while ((match = tokenRegex.exec(pXml)) !== null) {
      if (match[1] !== undefined) {
        textBuf += decodeXmlEntities(match[1]);
      } else if (match[0].startsWith('<w:tab')) {
        textBuf += ' ';
      } else if (match[0].startsWith('<w:br')) {
        textBuf += '\n';
      }
    }

    const cleanText = textBuf.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (cleanText.length > 0) {
      rawItems.push({
        kind: 'paragraph',
        text: cleanText,
        style,
        xmlListType,
        xmlLevel,
      });
    }

    // Extract any embedded images referenced inside this paragraph
    const embedMatches = [...pXml.matchAll(/(?:r:embed|r:id)="([^"]+)"/g)];
    for (const em of embedMatches) {
      const relId = em[1];
      const targetPath = relMap.get(relId);
      if (!targetPath || !targetPath.includes('/media/')) continue;

      const mediaFile = zip.file(targetPath);
      if (!mediaFile) continue;

      if (images.length >= MAX_EXTRACTED_IMAGES && !seenMedia.has(targetPath)) {
        continue;
      }

      const bytes = await mediaFile.async('uint8array');
      if (bytes.length > MAX_SINGLE_MEDIA_BYTES) {
        continue;
      }
      const filename = targetPath.split('/').pop() ?? `image_${images.length + 1}.png`;
      const mimeType = inferImageMime(filename);
      const dims = parseImageDimensions(bytes);
      const imgIndex = images.length;

      if (!seenMedia.has(targetPath)) {
        seenMedia.add(targetPath);
        images.push({
          type: 'image',
          index: imgIndex,
          mediaPath: targetPath,
          filename,
          mimeType,
          width: dims.width,
          height: dims.height,
          bytes,
        });
      }

      rawItems.push({
        kind: 'image',
        image: {
          filename,
          mimeType,
          width: dims.width,
          height: dims.height,
        },
      });
    }
  }

  return { blocks: groupRawDocumentItems(rawItems), images };
}

