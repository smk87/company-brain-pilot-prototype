import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { DocumentRecord, UserProfile } from '@company-brain/shared';
import {
  cloneDocument,
  cloneUser,
  deriveTitleFromMarkdownOrFile,
  nonEmptyOr,
  normalizeAccessGroups,
  normalizeRole,
  normalizeStatus,
  parseCsvRecords,
  readOptionalFile,
} from '../helpers/dataStore.js';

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
