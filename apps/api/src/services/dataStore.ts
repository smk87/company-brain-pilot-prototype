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

export interface DataStoreOptions {
  googleDriveFolderId?: string;
  googleDriveApiKey?: string;
  driveSyncTtlMs?: number;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
}

const DEFAULT_DRIVE_SYNC_TTL_MS = 60_000;

const resolveDriveFileUrl = (entry: DriveFileEntry): string =>
  entry.webViewLink?.trim() ??
  `https://drive.google.com/file/d/${encodeURIComponent(entry.id)}/view`;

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
  private readonly fetchFn: typeof fetch | undefined;
  private readonly nowFn: () => number;

  private users: UserProfile[] = [];
  private documents: DocumentRecord[] = [];
  private userWarnings: string[] = [];
  private corpusWarnings: string[] = [];
  private lastSyncedAtMs: number | null = null;
  private lastSyncedAtIso: string | null = null;
  private lastSyncError: string | undefined;
  private inFlightSync: Promise<SyncResponse> | null = null;
  private inFlightUsersRefresh: Promise<void> | null = null;

  constructor(options: DataStoreOptions = {}) {
    this.folderId = options.googleDriveFolderId?.trim() ?? undefined;
    this.apiKey = options.googleDriveApiKey?.trim() ?? undefined;
    this.syncTtlMs = options.driveSyncTtlMs ?? DEFAULT_DRIVE_SYNC_TTL_MS;
    this.fetchFn = options.fetchFn;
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

  async ensureFresh(): Promise<boolean> {
    if (!this.isConfigured) {
      if (this.lastSyncedAtMs === null) {
        await this.executeSync(false);
        return true;
      }
      return false;
    }

    const neverSynced = this.lastSyncedAtMs === null;
    const ttlExpired =
      this.syncTtlMs > 0 &&
      this.lastSyncedAtMs !== null &&
      this.nowFn() - this.lastSyncedAtMs >= this.syncTtlMs;

    if (neverSynced || ttlExpired) {
      await this.executeSync(false);
      return true;
    }

    return false;
  }

  async refreshUsers(): Promise<void> {
    const synced = await this.ensureFresh();
    if (!this.isConfigured || synced) {
      return;
    }

    await this.executeUsersRefresh();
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

  private async executeUsersRefresh(): Promise<void> {
    if (this.inFlightSync) {
      await this.inFlightSync;
      return;
    }

    if (this.inFlightUsersRefresh) {
      return this.inFlightUsersRefresh;
    }

    const refreshPromise = this.performUsersRefresh().finally(() => {
      this.inFlightUsersRefresh = null;
    });
    this.inFlightUsersRefresh = refreshPromise;
    return refreshPromise;
  }

  private async performUsersRefresh(): Promise<void> {
    if (!this.folderId || !this.apiKey) {
      return;
    }

    const client = createDriveClient(this.apiKey, this.fetchFn);

    try {
      const rootEntries = await client.listFolderFiles(this.folderId);
      const usersEntry = findNamedFile(rootEntries, 'users.csv', 'users');
      const usersCsv = usersEntry ? await client.readFileText(usersEntry) : null;
      const nextUserWarnings: string[] = [];
      this.users = this.parseUsersCsv(usersCsv, nextUserWarnings);
      this.userWarnings = nextUserWarnings;
      this.lastSyncError = undefined;
    } catch (error) {
      this.lastSyncError =
        error instanceof Error ? error.message : 'Unknown Google Drive error';
    }
  }

  private parseUsersCsv(usersCsv: string | null, userWarnings: string[]): UserProfile[] {
    const users: UserProfile[] = [];

    if (usersCsv !== null) {
      const userRows = parseCsvRecords(usersCsv);
      for (const row of userRows) {
        const userId = row.user_id ?? '';
        if (!userId) {
          userWarnings.push('Skipped row in users.csv with missing user_id.');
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
    } else if (this.folderId) {
      userWarnings.push(
        `users.csv not found in Google Drive folder "${this.folderId}"; loaded 0 users.`,
      );
    }

    return users;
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
      this.userWarnings = [
        'Google Drive is not configured: set GOOGLE_DRIVE_FOLDER_ID and GOOGLE_DRIVE_API_KEY.',
      ];
      this.corpusWarnings = [];
      this.lastSyncedAtMs = syncTimestampMs;
      this.lastSyncedAtIso = syncTimestampIso;
      this.lastSyncError = undefined;
      return this.getSyncStatus();
    }

    const client = createDriveClient(this.apiKey, this.fetchFn);

    try {
      const loadedDocuments: DocumentRecord[] = [];
      const userLoadWarnings: string[] = [];
      const corpusLoadWarnings: string[] = [];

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

      const parsedUsers = this.parseUsersCsv(usersCsv, userLoadWarnings);

      if (!docsFolderEntry) {
        corpusLoadWarnings.push(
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
            corpusLoadWarnings.push(
              `Skipped row in manifest.csv (${nonEmptyOr(row.doc_id, 'no doc_id')}) with blank file_name.`,
            );
            continue;
          }

          const matchingEntry = findDocumentEntry(documentEntries, fileName);
          if (!matchingEntry) {
            corpusLoadWarnings.push(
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

        for (const { row, fileName, entry, content } of downloadedContents) {
          const status = normalizeStatus(row.status, fileName, corpusLoadWarnings);
          const rawAccessGroup = (row.access_group ?? '').trim();
          const accessGroup = rawAccessGroup || 'Ops';
          if (!rawAccessGroup) {
            corpusLoadWarnings.push(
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
            drive_url: resolveDriveFileUrl(entry),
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
        corpusLoadWarnings.push(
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

        corpusLoadWarnings.push(
          `Unindexed Markdown file "${normalizedFileName}" ingested with status "Unknown" and access_group "Ops".`,
        );

        loadedDocuments.push({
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

      this.users = parsedUsers;
      this.userWarnings = userLoadWarnings;
      this.documents = loadedDocuments;
      this.corpusWarnings = corpusLoadWarnings;
      this.lastSyncedAtMs = syncTimestampMs;
      this.lastSyncedAtIso = syncTimestampIso;
      this.lastSyncError = undefined;
      return this.getSyncStatus();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown Google Drive error';
      this.lastSyncError = message;
      this.lastSyncedAtMs = syncTimestampMs;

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

  getWarnings(): string[] {
    const syncErrorWarning = this.lastSyncError
      ? [`Google Drive sync failed: ${this.lastSyncError}`]
      : [];
    return [...this.userWarnings, ...this.corpusWarnings, ...syncErrorWarning];
  }
}

export const createDataStore = async (
  options: DataStoreOptions = {},
): Promise<DataStore> => {
  const store = new DataStore(options);
  await store.load();
  return store;
};
