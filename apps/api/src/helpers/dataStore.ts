import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  DocumentRecord,
  DocumentStatus,
  UserProfile,
  UserRole,
} from '@company-brain/shared';

const VALID_STATUS_MAP = new Map<string, DocumentStatus>([
  ['approved', 'Approved'],
  ['draft', 'Draft'],
  ['outdated', 'Outdated'],
  ['reference', 'Reference'],
  ['unknown', 'Unknown'],
]);

export const parseCsvRows = (rawText: string): string[][] => {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') {
        i += 1;
      }
      currentRow.push(currentField);
      if (currentRow.some((cell) => cell.trim().length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField);
      if (currentRow.some((cell) => cell.trim().length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    if (currentRow.some((cell) => cell.trim().length > 0)) {
      rows.push(currentRow);
    }
  }

  return rows;
};

export const parseCsvRecords = (rawText: string): Record<string, string>[] => {
  const rows = parseCsvRows(rawText);
  const headerRow = rows[0];
  if (!headerRow) {
    return [];
  }

  const headers = headerRow.map((header) => header.trim().toLowerCase());
  const records: Record<string, string>[] = [];

  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    if (!row) {
      continue;
    }

    const record: Record<string, string> = {};
    for (let colIndex = 0; colIndex < headers.length; colIndex += 1) {
      const key = headers[colIndex];
      if (!key) {
        continue;
      }
      record[key] = (row[colIndex] ?? '').trim();
    }
    records.push(record);
  }

  return records;
};

export const normalizeStatus = (
  rawStatus: string | undefined,
  fileName: string,
  warnings: string[],
): DocumentStatus => {
  const trimmed = (rawStatus ?? '').trim();
  if (!trimmed) {
    warnings.push(
      `Blank status in manifest.csv for "${fileName}"; classified as Unknown.`,
    );
    return 'Unknown';
  }

  const mapped = VALID_STATUS_MAP.get(trimmed.toLowerCase());
  if (!mapped) {
    warnings.push(
      `Unrecognized status "${trimmed}" in manifest.csv for "${fileName}"; classified as Unknown.`,
    );
    return 'Unknown';
  }

  return mapped;
};

export const normalizeRole = (rawRole: string | undefined): UserRole =>
  (rawRole ?? '').trim().toLowerCase() === 'admin' ? 'Admin' : 'Member';

export const normalizeAccessGroups = (groups: string[]): string[] =>
  Array.from(
    new Set(groups.map((group) => group.trim()).filter((group) => group.length > 0)),
  );

export const nonEmptyOr = (value: string | undefined, fallback: string): string => {
  const trimmed = (value ?? '').trim();
  return trimmed.length > 0 ? trimmed : fallback;
};

export const deriveTitleFromMarkdownOrFile = (
  content: string,
  fileName: string,
): string => {
  const headingMatch = /^#\s+(.+)$/m.exec(content);
  if (headingMatch?.[1]) {
    return headingMatch[1].trim();
  }

  const stem = path.basename(fileName, path.extname(fileName));
  return stem.replaceAll(/[_-]+/g, ' ').trim();
};

export const cloneUser = (user: UserProfile): UserProfile => ({
  ...user,
  access_groups: [...user.access_groups],
});

export const cloneDocument = (doc: DocumentRecord): DocumentRecord => ({
  ...doc,
});

export const readOptionalFile = async (filePath: string): Promise<string | null> => {
  try {
    return await readFile(filePath, 'utf8');
  } catch (err) {
    const nodeErr = err as NodeJS.ErrnoException;
    if (nodeErr.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
};
