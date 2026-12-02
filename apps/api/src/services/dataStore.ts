import type { DocumentRecord, SyncResponse, UserProfile } from '@company-brain/shared';

import {
  cloneDocument,
  cloneUser,
  findNamedFile,
  loadCorpusFromDrive,
  parseUsersCsv,
  type CachedDriveText,
} from '../helpers/dataStore.js';
import {
  createDriveClient,
  type DriveClient,
  type DriveFileEntry,
} from './driveClient.js';

/** Error thrown by DataStore with an HTTP status code for API route mapping. */
export class DataStoreError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'DataStoreError';
    this.statusCode = statusCode;
  }
}

/** Configuration and optional test hooks for DataStore. */
export interface DataStoreOptions {
  googleDriveFolderId?: string;
  googleDriveApiKey?: string;
  /** Cache lifetime for manifest/documents in ms (0 disables automatic TTL refreshes). */
  driveSyncTtlMs?: number;
  /** Optional custom fetch override (used in tests to mock Google Drive HTTP calls). */
  fetchFn?: typeof fetch;
  /** Optional clock override (used in tests to simulate TTL expiration). */
  nowFn?: () => number;
  /** Skip awaiting the initial Google Drive sync during store creation. */
  deferInitialSync?: boolean;
}

const DEFAULT_DRIVE_SYNC_TTL_MS = 60_000;

/**
 * In-memory cache and synchronization coordinator for Cedarline's Google Drive dataset.
 *
 * - Caches documents and manifest metadata using `driveSyncTtlMs` to avoid downloading
 *   every file on every request.
 * - Refreshes `users.csv` directly before Q&A/read requests so permission changes take
 *   effect immediately.
 */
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
  private hasLoadedUsers = false;
  private cachedUsersModifiedTime: string | undefined;
  private readonly cachedCorpusTexts = new Map<string, CachedDriveText>();

  // Single-flight promises prevent duplicate concurrent Drive requests under load.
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

  /** Forces an immediate full Drive sync and throws a 502 DataStoreError on failure. */
  async sync(): Promise<SyncResponse> {
    return this.executeSync(true);
  }

  /**
   * Waits for the initial startup sync to settle if one is in flight or has not run yet.
   * Subsequent calls after startup resolve immediately without triggering a TTL refresh.
   */
  async waitForInitialSync(): Promise<void> {
    if (this.inFlightSync) {
      await this.inFlightSync;
      return;
    }

    if (this.lastSyncedAtMs === null) {
      await this.ensureFresh();
    }
  }

  /**
   * Syncs the full Drive dataset on initial startup or once `driveSyncTtlMs` expires.
   * Returns `true` when a full sync executed so callers can skip redundant refreshes.
   */
  async ensureFresh(): Promise<boolean> {
    const shouldSync =
      this.lastSyncedAtMs === null ||
      (this.isConfigured &&
        this.syncTtlMs > 0 &&
        this.nowFn() - this.lastSyncedAtMs >= this.syncTtlMs);

    if (!shouldSync) {
      return false;
    }

    // Background refreshes keep stale data on transient Drive outages instead of throwing.
    await this.executeSync(false);
    return true;
  }

  /**
   * Ensures live `users.csv` access permissions are up to date before each answer or read.
   * Triggers a full corpus sync when the TTL expired; otherwise fetches only `users.csv`.
   */
  async refreshUsers(): Promise<void> {
    const synced = await this.ensureFresh();
    if (!this.isConfigured || synced) {
      return;
    }

    // Wait on any ongoing full sync since it already includes a fresh `users.csv` read.
    if (this.inFlightSync) {
      await this.inFlightSync;
      return;
    }

    this.inFlightUsersRefresh ??= this.performUsersRefresh().finally(() => {
      this.inFlightUsersRefresh = null;
    });
    return this.inFlightUsersRefresh;
  }

  /** Returns current configuration state, last sync timestamp, counts, and diagnostics. */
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

  private async fetchUsers(
    client: DriveClient,
    folderId: string,
    rootEntries: DriveFileEntry[],
    useModifiedTimeCache: boolean,
  ): Promise<{ users: UserProfile[]; warnings: string[] }> {
    const usersEntry = findNamedFile(rootEntries, 'users.csv', 'users');
    if (!usersEntry) {
      this.hasLoadedUsers = false;
      this.cachedUsersModifiedTime = undefined;
      return parseUsersCsv(null, folderId);
    }

    if (
      useModifiedTimeCache &&
      this.hasLoadedUsers &&
      usersEntry.modifiedTime &&
      this.cachedUsersModifiedTime === usersEntry.modifiedTime
    ) {
      return { users: this.getUsers(), warnings: [...this.userWarnings] };
    }

    const usersCsv = await client.readFileText(usersEntry);
    this.cachedUsersModifiedTime = usersEntry.modifiedTime;
    this.hasLoadedUsers = true;
    return parseUsersCsv(usersCsv, folderId);
  }

  private async performUsersRefresh(): Promise<void> {
    if (!this.folderId || !this.apiKey) {
      return;
    }

    const client = createDriveClient(this.apiKey, this.fetchFn);

    try {
      const rootEntries = await client.listFolderFiles(this.folderId);
      const { users, warnings } = await this.fetchUsers(
        client,
        this.folderId,
        rootEntries,
        true,
      );
      this.users = users;
      this.userWarnings = warnings;
      this.lastSyncError = undefined;
    } catch (error) {
      // Preserve existing cached users on transient Drive failures so Q&A keeps working.
      this.lastSyncError =
        error instanceof Error ? error.message : 'Unknown Google Drive error';
    }
  }

  private async executeSync(throwOnError: boolean): Promise<SyncResponse> {
    this.inFlightSync ??= this.performDriveSync(throwOnError).finally(() => {
      this.inFlightSync = null;
    });
    return this.inFlightSync;
  }

  private async performDriveSync(throwOnError: boolean): Promise<SyncResponse> {
    const syncTimestampMs = this.nowFn();
    const syncTimestampIso = new Date(syncTimestampMs).toISOString();

    if (!this.folderId || !this.apiKey) {
      this.users = [];
      this.documents = [];
      this.hasLoadedUsers = false;
      this.cachedUsersModifiedTime = undefined;
      this.cachedCorpusTexts.clear();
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
    const useCache = !throwOnError;
    if (!useCache) {
      this.cachedCorpusTexts.clear();
    }

    try {
      // Fetch users and the document corpus concurrently from the shared root folder listing.
      const rootEntries = await client.listFolderFiles(this.folderId);
      const [usersResult, corpusResult] = await Promise.all([
        this.fetchUsers(client, this.folderId, rootEntries, useCache),
        loadCorpusFromDrive(client, this.folderId, rootEntries, this.cachedCorpusTexts),
      ]);

      this.users = usersResult.users;
      this.userWarnings = usersResult.warnings;
      this.documents = corpusResult.documents;
      this.corpusWarnings = corpusResult.warnings;
      this.lastSyncedAtMs = syncTimestampMs;
      this.lastSyncedAtIso = syncTimestampIso;
      this.lastSyncError = undefined;
      return this.getSyncStatus();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown Google Drive error';
      this.lastSyncError = message;
      // Record attempt time so failed background TTL polls wait a full TTL before retrying.
      this.lastSyncedAtMs = syncTimestampMs;

      if (throwOnError) {
        throw new DataStoreError(`Google Drive sync failed: ${message}`, 502);
      }

      return this.getSyncStatus();
    }
  }

  /** Returns defensive copies of all loaded users so callers cannot mutate cached state. */
  getUsers(): UserProfile[] {
    return this.users.map(cloneUser);
  }

  /** Looks up a single user by ID, returning a cloned profile or `undefined`. */
  getUserById(userId: string): UserProfile | undefined {
    const user = this.users.find((candidate) => candidate.user_id === userId);
    return user ? cloneUser(user) : undefined;
  }

  /** Returns the user's active access groups, or throws 404 if the user does not exist. */
  getUserAccessGroups(userId: string): string[] {
    const user = this.users.find((candidate) => candidate.user_id === userId);
    if (!user) {
      throw new DataStoreError(`User "${userId}" not found.`, 404);
    }
    return [...user.access_groups];
  }

  /** Returns defensive copies of all loaded documents across all access groups. */
  getAllDocuments(): DocumentRecord[] {
    return this.documents.map(cloneDocument);
  }

  /**
   * Returns only documents whose `access_group` is in the user's active `access_groups`.
   * Used as the pre-AI security boundary before retrieval or LLM synthesis.
   */
  getAuthorizedDocumentsForUser(userId: string): DocumentRecord[] {
    const activeGroups = new Set(this.getUserAccessGroups(userId));
    return this.documents
      .filter((doc) => activeGroups.has(doc.access_group))
      .map(cloneDocument);
  }

  /** Combines user parsing, corpus ingestion, and any active Drive sync error warnings. */
  getWarnings(): string[] {
    const syncErrorWarning = this.lastSyncError
      ? [`Google Drive sync failed: ${this.lastSyncError}`]
      : [];
    return [...this.userWarnings, ...this.corpusWarnings, ...syncErrorWarning];
  }
}

/** Creates a DataStore and optionally performs the initial startup Drive sync before returning it. */
export const createDataStore = async (
  options: DataStoreOptions = {},
): Promise<DataStore> => {
  const store = new DataStore(options);
  if (!options.deferInitialSync) {
    await store.ensureFresh();
  }
  return store;
};
