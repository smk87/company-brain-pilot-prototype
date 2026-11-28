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

export const resolveDriveFileUrl = (entry: DriveFileEntry): string =>
  entry.webViewLink?.trim() ??
  `https://drive.google.com/file/d/${encodeURIComponent(entry.id)}/view`;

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

const isMarkdownEntry = (entry: DriveFileEntry): boolean =>
  entry.mimeType !== DRIVE_FOLDER_MIME_TYPE &&
  (entry.name.toLowerCase().endsWith('.md') || entry.mimeType === DRIVE_DOC_MIME_TYPE);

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

export const loadCorpusFromDrive = async (
  client: DriveClient,
  folderId: string,
  rootEntries: DriveFileEntry[],
): Promise<{ documents: DocumentRecord[]; warnings: string[] }> => {
  const documents: DocumentRecord[] = [];
  const warnings: string[] = [];

  const manifestEntry = findNamedFile(rootEntries, 'manifest.csv', 'manifest');
  const docsFolderEntry = rootEntries.find(
    (entry) =>
      entry.mimeType === DRIVE_FOLDER_MIME_TYPE &&
      entry.name.toLowerCase() === 'documents',
  );

  const [manifestCsv, documentEntries] = await Promise.all([
    manifestEntry ? client.readFileText(manifestEntry) : Promise.resolve(null),
    docsFolderEntry
      ? client.listFolderFiles(docsFolderEntry.id)
      : Promise.resolve<DriveFileEntry[]>([]),
  ]);

  if (!docsFolderEntry) {
    warnings.push(`documents subfolder not found in Google Drive folder "${folderId}".`);
  }

  const seenEntryIds = new Set<string>();

  if (manifestCsv !== null) {
    const pendingManifestDocs: {
      row: Record<string, string>;
      fileName: string;
      entry: DriveFileEntry;
    }[] = [];

    for (const row of parseCsvRecords(manifestCsv)) {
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

    const downloadedManifest = await Promise.all(
      pendingManifestDocs.map(async (item) => ({
        ...item,
        content: await client.readFileText(item.entry),
      })),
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

  const unindexedEntries = documentEntries
    .filter((entry) => !seenEntryIds.has(entry.id) && isMarkdownEntry(entry))
    .sort((a, b) => a.name.localeCompare(b.name));

  const downloadedUnindexed = await Promise.all(
    unindexedEntries.map(async (entry) => ({
      entry,
      content: await client.readFileText(entry),
    })),
  );

  for (const { entry, content } of downloadedUnindexed) {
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
