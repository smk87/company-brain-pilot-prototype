import path from 'node:path';
import type {
  DocumentRecord,
  DocumentStatus,
  UserProfile,
  UserRole,
} from '@company-brain/shared';

import {
  DRIVE_DOC_MIME_TYPE,
  DRIVE_FOLDER_MIME_TYPE,
  DRIVE_SHEET_MIME_TYPE,
  type DriveClient,
  type DriveFileEntry,
} from '../services/driveClient.js';

/** Maps lowercased manifest status values to canonical `DocumentStatus` labels. */
const VALID_STATUS_MAP = new Map<string, DocumentStatus>([
  ['approved', 'Approved'],
  ['draft', 'Draft'],
  ['outdated', 'Outdated'],
  ['reference', 'Reference'],
  ['unknown', 'Unknown'],
]);

/**
 * Parses raw CSV text into a 2D array of string cells.
 *
 * Handles UTF-8 BOM headers, quoted fields with escaped double-quotes (`""`),
 * embedded commas/newlines inside quotes, and both CRLF and LF line endings.
 * Completely blank rows are omitted.
 */
export const parseCsvRows = (rawText: string): string[][] => {
  // Strip UTF-8 BOM if the CSV was exported from Excel or Google Sheets.
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        // RFC 4180 escapes a literal quote inside a quoted cell as `""`.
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
      // Collapse CRLF (`\r\n`) into a single row boundary.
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

  // Flush the trailing row when the file does not end with a newline.
  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    if (currentRow.some((cell) => cell.trim().length > 0)) {
      rows.push(currentRow);
    }
  }

  return rows;
};

/**
 * Parses CSV text into an array of objects keyed by lowercased column header.
 * Cell values are trimmed, and columns with blank headers are ignored.
 */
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

/**
 * Normalizes a manifest document status string into a known `DocumentStatus`.
 * Blank or unrecognized values fall back to `'Unknown'` and append a diagnostic warning.
 */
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

/** Maps a raw user role value to `'Admin'` or defaults to `'Member'`. */
export const normalizeRole = (rawRole: string | undefined): UserRole =>
  (rawRole ?? '').trim().toLowerCase() === 'admin' ? 'Admin' : 'Member';

/** Trims, deduplicates, and drops empty entries from a user's access group list. */
export const normalizeAccessGroups = (groups: string[]): string[] =>
  Array.from(
    new Set(groups.map((group) => group.trim()).filter((group) => group.length > 0)),
  );

/** Returns the trimmed `value` when non-empty; otherwise returns `fallback`. */
export const nonEmptyOr = (value: string | undefined, fallback: string): string => {
  const trimmed = (value ?? '').trim();
  return trimmed.length > 0 ? trimmed : fallback;
};

/**
 * Derives a human-readable document title from the first Markdown `# Heading`,
 * falling back to the filename stem with underscores/hyphens replaced by spaces.
 */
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

/** Returns a shallow clone of a `UserProfile` with a copied `access_groups` array. */
export const cloneUser = (user: UserProfile): UserProfile => ({
  ...user,
  access_groups: [...user.access_groups],
});

/** Returns a shallow clone of a `DocumentRecord` so callers cannot mutate cached state. */
export const cloneDocument = (doc: DocumentRecord): DocumentRecord => ({
  ...doc,
});

/** Builds the canonical Google Drive web URL for a file entry, preferring `webViewLink`. */
export const resolveDriveFileUrl = (entry: DriveFileEntry): string =>
  entry.webViewLink?.trim() ??
  `https://drive.google.com/file/d/${encodeURIComponent(entry.id)}/view`;

/**
 * Finds a non-folder file in `entries` by exact case-insensitive name, or falls
 * back to a native Google Sheet matching `sheetAlias` (e.g. `"users"` for `users.csv`).
 */
export const findNamedFile = (
  entries: DriveFileEntry[],
  exactName: string,
  sheetAlias?: string,
): DriveFileEntry | undefined => {
  const lowerExact = exactName.toLowerCase();
  const exact = entries.find(
    (entry) =>
      entry.mimeType !== DRIVE_FOLDER_MIME_TYPE &&
      entry.name.toLowerCase() === lowerExact,
  );
  if (exact) {
    return exact;
  }

  if (!sheetAlias) {
    return undefined;
  }

  const lowerAlias = sheetAlias.toLowerCase();
  return entries.find(
    (entry) =>
      entry.mimeType === DRIVE_SHEET_MIME_TYPE && entry.name.toLowerCase() === lowerAlias,
  );
};

/** Returns true for Markdown `.md` files or native Google Docs (which export as Markdown). */
const isMarkdownEntry = (entry: DriveFileEntry): boolean =>
  entry.mimeType !== DRIVE_FOLDER_MIME_TYPE &&
  (entry.name.toLowerCase().endsWith('.md') || entry.mimeType === DRIVE_DOC_MIME_TYPE);

/**
 * Locates a document entry referenced by `manifest.csv` inside the `documents/` folder.
 * Prefers exact filename matches, then falls back to case-insensitive matches or a
 * native Google Doc whose title matches the filename stem without extension.
 */
const findDocumentEntry = (
  entries: DriveFileEntry[],
  fileName: string,
): DriveFileEntry | undefined => {
  const exact = entries.find(
    (entry) => entry.mimeType !== DRIVE_FOLDER_MIME_TYPE && entry.name === fileName,
  );
  if (exact) {
    return exact;
  }

  const lowerTarget = fileName.toLowerCase();
  const stemTarget = path.basename(lowerTarget, path.extname(lowerTarget));
  return entries.find((entry) => {
    if (entry.mimeType === DRIVE_FOLDER_MIME_TYPE) {
      return false;
    }
    const lowerName = entry.name.toLowerCase();
    return (
      lowerName === lowerTarget ||
      (entry.mimeType === DRIVE_DOC_MIME_TYPE && lowerName === stemTarget)
    );
  });
};

/**
 * Parses `users.csv` text into `UserProfile` records and ingestion warnings.
 * Rows missing `user_id` are skipped; `access_groups` are `;`-delimited.
 */
export const parseUsersCsv = (
  usersCsv: string | null,
  folderId: string,
): { users: UserProfile[]; warnings: string[] } => {
  if (usersCsv === null) {
    return {
      users: [],
      warnings: [
        `users.csv not found in Google Drive folder "${folderId}"; loaded 0 users.`,
      ],
    };
  }

  const users: UserProfile[] = [];
  const warnings: string[] = [];

  for (const row of parseCsvRecords(usersCsv)) {
    const userId = row.user_id ?? '';
    if (!userId) {
      warnings.push('Skipped row in users.csv with missing user_id.');
      continue;
    }

    users.push({
      user_id: userId,
      name: nonEmptyOr(row.name, userId),
      title: nonEmptyOr(row.title, ''),
      role: normalizeRole(row.role),
      email: nonEmptyOr(row.email, ''),
      access_groups: normalizeAccessGroups((row.access_groups ?? '').split(';')),
    });
  }

  return { users, warnings };
};

/** Maximum simultaneous Drive file downloads to avoid burst rate-limiting. */
const DRIVE_DOWNLOAD_CONCURRENCY = 3;

/**
 * Runs an async `mapper` across `items` with at most `concurrency` in-flight promises,
 * preserving the original input order in the returned array.
 */
export const mapWithConcurrency = async <T, R>(
  items: readonly T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> => {
  if (items.length === 0) {
    return [];
  }

  const workerCount = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const worker = async () => {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      const item = items[currentIndex];
      if (item !== undefined) {
        results[currentIndex] = await mapper(item);
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
};

/** Cached file body keyed by Drive file ID and its `modifiedTime` version stamp. */
export interface CachedDriveText {
  modifiedTime: string;
  content: string;
}

/**
 * Loads `manifest.csv` and all Markdown/Google Doc files from the `documents/` subfolder.
 *
 * - Manifest-listed files receive their declared metadata (`doc_id`, `status`, `access_group`).
 * - Blank `access_group` values and any unindexed `.md`/Google Doc files in `documents/`
 *   default to `Ops` (never `Everyone`) so unlisted files stay restricted to operations staff.
 * - When `textCache` is provided, files whose Drive `modifiedTime` matches the cached entry
 *   reuse the cached text instead of re-downloading.
 */
export const loadCorpusFromDrive = async (
  client: DriveClient,
  folderId: string,
  rootEntries: DriveFileEntry[],
  textCache?: Map<string, CachedDriveText>,
): Promise<{ documents: DocumentRecord[]; warnings: string[] }> => {
  const documents: DocumentRecord[] = [];
  const warnings: string[] = [];

  // Skip re-downloading files whose Drive modifiedTime matches our in-memory cache.
  const readEntryWithCache = async (entry: DriveFileEntry): Promise<string> => {
    if (textCache && entry.modifiedTime) {
      const cached = textCache.get(entry.id);
      if (cached?.modifiedTime === entry.modifiedTime) {
        return cached.content;
      }
    }

    const content = await client.readFileText(entry);
    if (textCache && entry.modifiedTime) {
      textCache.set(entry.id, { modifiedTime: entry.modifiedTime, content });
    }
    return content;
  };

  const manifestEntry = findNamedFile(rootEntries, 'manifest.csv', 'manifest');
  const docsFolderEntry = rootEntries.find(
    (entry) =>
      entry.mimeType === DRIVE_FOLDER_MIME_TYPE &&
      entry.name.toLowerCase() === 'documents',
  );

  // Fetch manifest.csv and the documents/ folder listing concurrently.
  const [manifestCsv, documentEntries] = await Promise.all([
    manifestEntry ? readEntryWithCache(manifestEntry) : Promise.resolve(null),
    docsFolderEntry
      ? client.listFolderFiles(docsFolderEntry.id)
      : Promise.resolve<DriveFileEntry[]>([]),
  ]);

  if (!docsFolderEntry) {
    warnings.push(`documents subfolder not found in Google Drive folder "${folderId}".`);
  }

  // Track Drive file IDs matched by manifest.csv so remaining files are ingested as unindexed.
  const seenEntryIds = new Set<string>();

  if (manifestCsv !== null) {
    const pendingManifestDocs: {
      row: Record<string, string>;
      fileName: string;
      entry: DriveFileEntry;
    }[] = [];

    for (const row of parseCsvRecords(manifestCsv)) {
      // Strip any path prefix so manifest references resolve safely inside documents/.
      const fileName = path.basename(row.file_name ?? '');
      if (!fileName) {
        warnings.push(
          `Skipped row in manifest.csv (${nonEmptyOr(row.doc_id, 'no doc_id')}) with blank file_name.`,
        );
        continue;
      }

      const matchingEntry = findDocumentEntry(documentEntries, fileName);
      if (!matchingEntry) {
        warnings.push(
          `Missing document file "${fileName}" referenced in manifest.csv; skipped.`,
        );
        continue;
      }

      seenEntryIds.add(matchingEntry.id);
      pendingManifestDocs.push({ row, fileName, entry: matchingEntry });
    }

    const downloadedManifest = await mapWithConcurrency(
      pendingManifestDocs,
      DRIVE_DOWNLOAD_CONCURRENCY,
      async (item) => ({
        ...item,
        content: await readEntryWithCache(item.entry),
      }),
    );

    for (const { row, fileName, entry, content } of downloadedManifest) {
      const status = normalizeStatus(row.status, fileName, warnings);
      const rawAccessGroup = (row.access_group ?? '').trim();
      const accessGroup = rawAccessGroup || 'Ops';
      if (!rawAccessGroup) {
        warnings.push(
          `Blank access_group in manifest.csv for "${fileName}"; defaulted to "Ops".`,
        );
      }

      documents.push({
        doc_id: nonEmptyOr(row.doc_id, `DOC-${fileName}`),
        file_name: fileName,
        drive_url: resolveDriveFileUrl(entry),
        title: nonEmptyOr(row.title, deriveTitleFromMarkdownOrFile(content, fileName)),
        owner: nonEmptyOr(row.owner, 'Unknown'),
        status,
        last_modified: nonEmptyOr(row.last_modified, ''),
        last_reviewed: nonEmptyOr(row.last_reviewed, ''),
        access_group: accessGroup,
        content,
        unindexed: false,
      });
    }
  } else {
    warnings.push(
      `manifest.csv not found in Google Drive folder "${folderId}"; checking documents folder for unindexed files.`,
    );
  }

  // Ingest any remaining Markdown/Google Doc files in documents/ that were absent from manifest.csv.
  const unindexedEntries = documentEntries
    .filter((entry) => !seenEntryIds.has(entry.id) && isMarkdownEntry(entry))
    .sort((a, b) => a.name.localeCompare(b.name));

  const downloadedUnindexed = await mapWithConcurrency(
    unindexedEntries,
    DRIVE_DOWNLOAD_CONCURRENCY,
    async (entry) => ({
      entry,
      content: await readEntryWithCache(entry),
    }),
  );

  for (const { entry, content } of downloadedUnindexed) {
    // Native Google Docs may lack a `.md` suffix, so normalize the stored file_name.
    const normalizedFileName = entry.name.toLowerCase().endsWith('.md')
      ? entry.name
      : `${entry.name}.md`;
    const stem = path.basename(normalizedFileName, path.extname(normalizedFileName));

    warnings.push(
      `Unindexed Markdown file "${normalizedFileName}" ingested with status "Unknown" and access_group "Ops".`,
    );

    documents.push({
      doc_id: `UNINDEXED-${stem}`,
      file_name: normalizedFileName,
      drive_url: resolveDriveFileUrl(entry),
      title: deriveTitleFromMarkdownOrFile(content, normalizedFileName),
      owner: 'Unknown',
      status: 'Unknown',
      last_modified: entry.modifiedTime ? entry.modifiedTime.slice(0, 10) : '',
      last_reviewed: '',
      access_group: 'Ops',
      content,
      unindexed: true,
    });
  }

  return { documents, warnings };
};
