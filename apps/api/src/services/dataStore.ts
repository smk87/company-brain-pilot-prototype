import path from 'node:path';
import type { DocumentRecord, SyncResponse, UserProfile } from '@company-brain/shared';

import {
  cloneDocument,
  cloneUser,
  deriveTitleFromMarkdownOrFile,
  nonEmptyOr,
  normalizeAccessGroups,
  normalizeRole,
  normalizeStatus,
  parseCsvRecords,
} from '../helpers/dataStore.js';
import {
  DRIVE_DOC_MIME_TYPE,
  DRIVE_FOLDER_MIME_TYPE,
  DRIVE_SHEET_MIME_TYPE,
  createDriveClient,
  type DriveFileEntry,
} from './driveClient.js';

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

export interface DataStoreOptions {
  googleDriveFolderId?: string;
  googleDriveApiKey?: string;
  driveSyncTtlMs?: number;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
}

const DEFAULT_DRIVE_SYNC_TTL_MS = 60_000;

const findNamedFile = (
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

export class DataStore {
  private readonly folderId: string | undefined;
  private readonly apiKey: string | undefined;
  private readonly syncTtlMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly nowFn: () => number;

  private users: UserProfile[] = [];
  private documents: DocumentRecord[] = [];
  private warnings: string[] = [];
  private readonly adminGroupOverrides = new Map<string, string[]>();
  private lastSyncedAtMs: number | null = null;
  private lastSyncedAtIso: string | null = null;
  private lastSyncError: string | undefined;
  private inFlightSync: Promise<SyncResponse> | null = null;

  constructor(options: DataStoreOptions = {}) {
    this.folderId = options.googleDriveFolderId?.trim() ?? undefined;
    this.apiKey = options.googleDriveApiKey?.trim() ?? undefined;
    this.syncTtlMs = options.driveSyncTtlMs ?? DEFAULT_DRIVE_SYNC_TTL_MS;
    this.fetchFn = options.fetchFn ?? fetch;
    this.nowFn = options.nowFn ?? Date.now;
  }

  private get isConfigured(): boolean {
    return Boolean(this.folderId && this.apiKey);
  }

  async load(): Promise<SyncResponse> {
    return this.executeSync(false);
  }

  async sync(): Promise<SyncResponse> {
    return this.executeSync(true);
  }

  async ensureFresh(): Promise<void> {
    if (!this.isConfigured) {
      if (this.lastSyncedAtMs === null) {
        await this.executeSync(false);
      }
      return;
    }

    const neverSynced = this.lastSyncedAtMs === null;
    const ttlExpired =
      this.syncTtlMs > 0 &&
      this.lastSyncedAtMs !== null &&
      this.nowFn() - this.lastSyncedAtMs >= this.syncTtlMs;

    if (neverSynced || ttlExpired) {
      await this.executeSync(false);
    }
  }

  getSyncStatus(): SyncResponse {
    return {
      configured: this.isConfigured,
      syncedAt: this.lastSyncedAtIso,
      userCount: this.users.length,
      documentCount: this.documents.length,
      warnings: this.getWarnings(),
      ...(this.lastSyncError ? { error: this.lastSyncError } : {}),
    };
  }

  private async executeSync(throwOnError: boolean): Promise<SyncResponse> {
    if (this.inFlightSync) {
      return this.inFlightSync;
    }

    const syncPromise = this.performDriveSync(throwOnError).finally(() => {
      this.inFlightSync = null;
    });
    this.inFlightSync = syncPromise;
    return syncPromise;
  }

  private async performDriveSync(throwOnError: boolean): Promise<SyncResponse> {
    const syncTimestampMs = this.nowFn();
    const syncTimestampIso = new Date(syncTimestampMs).toISOString();

    if (!this.folderId || !this.apiKey) {
      this.users = [];
      this.documents = [];
      this.warnings = [
        'Google Drive is not configured: set GOOGLE_DRIVE_FOLDER_ID and GOOGLE_DRIVE_API_KEY.',
      ];
      this.lastSyncedAtMs = syncTimestampMs;
      this.lastSyncedAtIso = syncTimestampIso;
      this.lastSyncError = undefined;
      return this.getSyncStatus();
    }

    const client = createDriveClient(this.apiKey, this.fetchFn);

    try {
      const loadedUsers: UserProfile[] = [];
      const loadedDocuments: DocumentRecord[] = [];
      const loadWarnings: string[] = [];

      const rootEntries = await client.listFolderFiles(this.folderId);
      const usersEntry = findNamedFile(rootEntries, 'users.csv', 'users');
      const manifestEntry = findNamedFile(rootEntries, 'manifest.csv', 'manifest');
      const docsFolderEntry = rootEntries.find(
        (entry) =>
          entry.mimeType === DRIVE_FOLDER_MIME_TYPE &&
          entry.name.toLowerCase() === 'documents',
      );

      const [usersCsv, manifestCsv, documentEntries] = await Promise.all([
        usersEntry ? client.readFileText(usersEntry) : Promise.resolve(null),
        manifestEntry ? client.readFileText(manifestEntry) : Promise.resolve(null),
        docsFolderEntry
          ? client.listFolderFiles(docsFolderEntry.id)
          : Promise.resolve<DriveFileEntry[]>([]),
      ]);

      if (usersCsv !== null) {
        const userRows = parseCsvRecords(usersCsv);
        for (const row of userRows) {
          const userId = row.user_id ?? '';
          if (!userId) {
            loadWarnings.push('Skipped row in users.csv with missing user_id.');
            continue;
          }

          const rawGroups = (row.access_groups ?? '').split(';');
          const override = this.adminGroupOverrides.get(userId);
          loadedUsers.push({
            user_id: userId,
            name: nonEmptyOr(row.name, userId),
            title: nonEmptyOr(row.title, ''),
            role: normalizeRole(row.role),
            email: nonEmptyOr(row.email, ''),
            access_groups: override ? [...override] : normalizeAccessGroups(rawGroups),
          });
        }
      } else {
        loadWarnings.push(
          `users.csv not found in Google Drive folder "${this.folderId}"; loaded 0 users.`,
        );
      }

      if (!docsFolderEntry) {
        loadWarnings.push(
          `documents subfolder not found in Google Drive folder "${this.folderId}".`,
        );
      }

      const seenEntryIds = new Set<string>();

      if (manifestCsv !== null) {
        const manifestRows = parseCsvRecords(manifestCsv);
        const pendingManifestDocs: {
          row: Record<string, string>;
          fileName: string;
          entry: DriveFileEntry;
        }[] = [];

        for (const row of manifestRows) {
          const rawFileName = row.file_name ?? '';
          const fileName = path.basename(rawFileName);
          if (!fileName) {
            loadWarnings.push(
              `Skipped row in manifest.csv (${nonEmptyOr(row.doc_id, 'no doc_id')}) with blank file_name.`,
            );
            continue;
          }

          const matchingEntry = findDocumentEntry(documentEntries, fileName);
          if (!matchingEntry) {
            loadWarnings.push(
              `Missing document file "${fileName}" referenced in manifest.csv; skipped.`,
            );
            continue;
          }

          seenEntryIds.add(matchingEntry.id);
          pendingManifestDocs.push({ row, fileName, entry: matchingEntry });
        }

        const downloadedContents = await Promise.all(
          pendingManifestDocs.map(async (item) => ({
            ...item,
            content: await client.readFileText(item.entry),
          })),
        );

        for (const { row, fileName, content } of downloadedContents) {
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
          `manifest.csv not found in Google Drive folder "${this.folderId}"; checking documents folder for unindexed files.`,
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

        loadWarnings.push(
          `Unindexed Markdown file "${normalizedFileName}" ingested with status "Unknown" and access_group "Ops".`,
        );

        loadedDocuments.push({
          doc_id: `UNINDEXED-${stem}`,
          file_name: normalizedFileName,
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

      this.users = loadedUsers;
      this.documents = loadedDocuments;
      this.warnings = loadWarnings;
      this.lastSyncedAtMs = syncTimestampMs;
      this.lastSyncedAtIso = syncTimestampIso;
      this.lastSyncError = undefined;
      return this.getSyncStatus();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown Google Drive error';
      this.lastSyncError = message;
      this.lastSyncedAtMs = syncTimestampMs;
      if (!this.warnings.includes(`Google Drive sync failed: ${message}`)) {
        this.warnings = [...this.warnings, `Google Drive sync failed: ${message}`];
      }

      if (throwOnError) {
        throw new DataStoreError(`Google Drive sync failed: ${message}`, 502);
      }

      return this.getSyncStatus();
    }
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

    const normalized = normalizeAccessGroups(input.accessGroups);
    target.access_groups = normalized;
    this.adminGroupOverrides.set(target.user_id, [...normalized]);
    return cloneUser(target);
  }

  getWarnings(): string[] {
    return [...this.warnings];
  }
}

export const createDataStore = async (
  options: DataStoreOptions = {},
): Promise<DataStore> => {
  const store = new DataStore(options);
  await store.load();
  return store;
};
