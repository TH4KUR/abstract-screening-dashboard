/**
 * Parse a JSON array/object or CSV text exported from KRITI Supabase Studio
 * into normalized object rows suitable for `reconcileKritiRecords`.
 */
export function parseKritiImportText(rawText: string): Array<Record<string, unknown>> {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object');
    }
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.rows)) {
        return obj.rows.filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object');
      }
      return [obj];
    }
    throw new Error('JSON must be an array of submission objects or a single submission object.');
  }

  // RFC-4180 CSV parser (handles quoted multiline values and escaped double quotes)
  const records: string[][] = [];
  let currentField = '';
  let currentRow: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inQuotes) {
      if (ch === '"') {
        if (trimmed[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r') {
      if (trimmed[i + 1] === '\n') i++;
      currentRow.push(currentField);
      records.push(currentRow);
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField);
      records.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }
  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    records.push(currentRow);
  }

  if (records.length < 2) {
    throw new Error('CSV must include a header row and at least one submission row.');
  }

  const headers = records[0].map((h) => h.trim());
  const rows: Array<Record<string, unknown>> = [];
  for (let r = 1; r < records.length; r++) {
    const line = records[r];
    if (line.every((cell) => !cell.trim())) continue;
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = (line[idx] ?? '').trim();
    });
    rows.push(obj);
  }
  return rows;
}

