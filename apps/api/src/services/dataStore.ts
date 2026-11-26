import { readdir, readFile, stat } from 'node:fs/promises';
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

export class DataStoreError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'DataStoreError';
    this.statusCode = statusCode;
  }
}

export interface UpdateAccessGroupsInput {
  actorUserId: string;
  targetUserId: string;
  accessGroups: string[];
}

const parseCsvRows = (rawText: string): string[][] => {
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

const parseCsvRecords = (rawText: string): Record<string, string>[] => {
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

const normalizeStatus = (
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

const normalizeRole = (rawRole: string | undefined): UserRole =>
  (rawRole ?? '').trim().toLowerCase() === 'admin' ? 'Admin' : 'Member';

const normalizeAccessGroups = (groups: string[]): string[] =>
  Array.from(
    new Set(groups.map((group) => group.trim()).filter((group) => group.length > 0)),
  );

const nonEmptyOr = (value: string | undefined, fallback: string): string => {
  const trimmed = (value ?? '').trim();
  return trimmed.length > 0 ? trimmed : fallback;
};

const deriveTitleFromMarkdownOrFile = (content: string, fileName: string): string => {
  const headingMatch = /^#\s+(.+)$/m.exec(content);
  if (headingMatch?.[1]) {
    return headingMatch[1].trim();
  }

  const stem = path.basename(fileName, path.extname(fileName));
  return stem.replaceAll(/[_-]+/g, ' ').trim();
};

const cloneUser = (user: UserProfile): UserProfile => ({
  ...user,
  access_groups: [...user.access_groups],
});

const cloneDocument = (doc: DocumentRecord): DocumentRecord => ({
  ...doc,
});

const readOptionalFile = async (filePath: string): Promise<string | null> => {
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

export class DataStore {
  private readonly dataDir: string;
  private users: UserProfile[] = [];
  private documents: DocumentRecord[] = [];
  private warnings: string[] = [];

  constructor(dataDir: string) {
    this.dataDir = dataDir;
  }

  async load(): Promise<void> {
    const loadedUsers: UserProfile[] = [];
    const loadedDocuments: DocumentRecord[] = [];
    const loadWarnings: string[] = [];

    const usersPath = path.join(this.dataDir, 'users.csv');
    const usersCsv = await readOptionalFile(usersPath);
    if (usersCsv !== null) {
      const userRows = parseCsvRecords(usersCsv);
      for (const row of userRows) {
        const userId = row.user_id ?? '';
        if (!userId) {
          loadWarnings.push('Skipped row in users.csv with missing user_id.');
          continue;
        }

        const rawGroups = (row.access_groups ?? '').split(';');
        loadedUsers.push({
          user_id: userId,
          name: nonEmptyOr(row.name, userId),
          title: nonEmptyOr(row.title, ''),
          role: normalizeRole(row.role),
          email: nonEmptyOr(row.email, ''),
          access_groups: normalizeAccessGroups(rawGroups),
        });
      }
    } else {
      loadWarnings.push(`users.csv not found at "${usersPath}"; loaded 0 users.`);
    }

    const documentsDir = path.join(this.dataDir, 'documents');
    const manifestPath = path.join(this.dataDir, 'manifest.csv');
    const manifestCsv = await readOptionalFile(manifestPath);
    const indexedFileNames = new Set<string>();

    if (manifestCsv !== null) {
      const manifestRows = parseCsvRecords(manifestCsv);
      for (const row of manifestRows) {
        const rawFileName = row.file_name ?? '';
        const fileName = path.basename(rawFileName);
        if (!fileName) {
          loadWarnings.push(
            `Skipped row in manifest.csv (${nonEmptyOr(row.doc_id, 'no doc_id')}) with blank file_name.`,
          );
          continue;
        }

        indexedFileNames.add(fileName);
        const docPath = path.join(documentsDir, fileName);
        const content = await readOptionalFile(docPath);
        if (content === null) {
          loadWarnings.push(
            `Missing document file "${fileName}" referenced in manifest.csv; skipped.`,
          );
          continue;
        }

        const status = normalizeStatus(row.status, fileName, loadWarnings);
        const rawAccessGroup = (row.access_group ?? '').trim();
        const accessGroup = rawAccessGroup || 'Ops';
        if (!rawAccessGroup) {
          loadWarnings.push(
            `Blank access_group in manifest.csv for "${fileName}"; defaulted to "Ops".`,
          );
        }

        const title = nonEmptyOr(
          row.title,
          deriveTitleFromMarkdownOrFile(content, fileName),
        );
        const owner = nonEmptyOr(row.owner, 'Unknown');
        const docId = nonEmptyOr(row.doc_id, `DOC-${fileName}`);

        loadedDocuments.push({
          doc_id: docId,
          file_name: fileName,
          title,
          owner,
          status,
          last_modified: nonEmptyOr(row.last_modified, ''),
          last_reviewed: nonEmptyOr(row.last_reviewed, ''),
          access_group: accessGroup,
          content,
          unindexed: false,
        });
      }
    } else {
      loadWarnings.push(
        `manifest.csv not found at "${manifestPath}"; checking documents directory for unindexed files.`,
      );
    }

    try {
      const entries = await readdir(documentsDir, { withFileTypes: true });
      const unindexedFiles = entries
        .filter(
          (entry) =>
            entry.isFile() &&
            entry.name.toLowerCase().endsWith('.md') &&
            !indexedFileNames.has(entry.name),
        )
        .sort((a, b) => a.name.localeCompare(b.name));

      for (const entry of unindexedFiles) {
        const filePath = path.join(documentsDir, entry.name);
        const [content, fileStats] = await Promise.all([
          readFile(filePath, 'utf8'),
          stat(filePath),
        ]);
        const stem = path.basename(entry.name, path.extname(entry.name));

        loadWarnings.push(
          `Unindexed Markdown file "${entry.name}" ingested with status "Unknown" and access_group "Ops".`,
        );

        loadedDocuments.push({
          doc_id: `UNINDEXED-${stem}`,
          file_name: entry.name,
          title: deriveTitleFromMarkdownOrFile(content, entry.name),
          owner: 'Unknown',
          status: 'Unknown',
          last_modified: fileStats.mtime.toISOString().slice(0, 10),
          last_reviewed: '',
          access_group: 'Ops',
          content,
          unindexed: true,
        });
      }
    } catch (err) {
      const nodeErr = err as NodeJS.ErrnoException;
      if (nodeErr.code !== 'ENOENT') {
        throw err;
      }
      loadWarnings.push(`documents directory not found at "${documentsDir}".`);
    }

    this.users = loadedUsers;
    this.documents = loadedDocuments;
    this.warnings = loadWarnings;
  }

  getUsers(): UserProfile[] {
    return this.users.map(cloneUser);
  }

  getUserById(userId: string): UserProfile | undefined {
    const user = this.users.find((candidate) => candidate.user_id === userId);
    return user ? cloneUser(user) : undefined;
  }

  getUserAccessGroups(userId: string): string[] {
    const user = this.users.find((candidate) => candidate.user_id === userId);
    if (!user) {
      throw new DataStoreError(`User "${userId}" not found.`, 404);
    }
    return [...user.access_groups];
  }

  getAllDocuments(): DocumentRecord[] {
    return this.documents.map(cloneDocument);
  }

  getAuthorizedDocumentsForUser(userId: string): DocumentRecord[] {
    const activeGroups = new Set(this.getUserAccessGroups(userId));
    return this.documents
      .filter((doc) => activeGroups.has(doc.access_group))
      .map(cloneDocument);
  }

  updateUserAccessGroups(input: UpdateAccessGroupsInput): UserProfile {
    const actor = this.users.find((user) => user.user_id === input.actorUserId);
    if (!actor) {
      throw new DataStoreError(`Actor user "${input.actorUserId}" not found.`, 404);
    }

    if (actor.role !== 'Admin') {
      throw new DataStoreError(
        `User "${actor.name}" does not have Admin permissions to update access groups.`,
        403,
      );
    }

    const target = this.users.find((user) => user.user_id === input.targetUserId);
    if (!target) {
      throw new DataStoreError(`Target user "${input.targetUserId}" not found.`, 404);
    }

    target.access_groups = normalizeAccessGroups(input.accessGroups);
    return cloneUser(target);
  }

  getWarnings(): string[] {
    return [...this.warnings];
  }
}

export const createDataStore = async (dataDir: string): Promise<DataStore> => {
  const store = new DataStore(dataDir);
  await store.load();
  return store;
};
