import {
  DRIVE_FOLDER_MIME_TYPE,
  type DriveFileEntry,
} from '../../src/services/driveClient.js';

export interface MockDriveDoc {
  id?: string;
  name: string;
  content: string;
  mimeType?: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export interface MockDriveDataset {
  folderId?: string;
  usersCsv?: string | null;
  usersMimeType?: string;
  usersFileName?: string;
  manifestCsv?: string | null;
  manifestMimeType?: string;
  manifestFileName?: string;
  docs?: MockDriveDoc[];
  includeDocumentsFolder?: boolean;
  failRequests?: boolean;
}

export interface MockDriveHandle {
  dataset: MockDriveDataset;
  getListCallCount: () => number;
  fetchFn: typeof fetch;
}

export const createMockDriveFetch = (initial: MockDriveDataset = {}): MockDriveHandle => {
  const dataset: MockDriveDataset = {
    folderId: 'drive-root-123',
    includeDocumentsFolder: true,
    ...initial,
  };
  let listCalls = 0;

  const fetchFn = (input: string | URL | Request): Promise<Response> => {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const url = new URL(rawUrl);

    if (dataset.failRequests) {
      return Promise.resolve(
        new Response(
          JSON.stringify({ error: { message: 'Drive rate limit exceeded' } }),
          {
            status: 503,
            statusText: 'Service Unavailable',
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      );
    }

    const rootFolderId = dataset.folderId ?? 'drive-root-123';
    const docsFolderId = `${rootFolderId}-docs`;
    const docs = dataset.docs ?? [];

    // Folder listing endpoint: GET /drive/v3/files?q=...
    if (url.pathname.endsWith('/drive/v3/files')) {
      listCalls += 1;
      const query = url.searchParams.get('q') ?? '';
      const entries: DriveFileEntry[] = [];

      if (query.includes(`'${rootFolderId}' in parents`)) {
        if (dataset.usersCsv !== undefined && dataset.usersCsv !== null) {
          entries.push({
            id: 'file-users',
            name: dataset.usersFileName ?? 'users.csv',
            mimeType: dataset.usersMimeType ?? 'text/csv',
          });
        }
        if (dataset.manifestCsv !== undefined && dataset.manifestCsv !== null) {
          entries.push({
            id: 'file-manifest',
            name: dataset.manifestFileName ?? 'manifest.csv',
            mimeType: dataset.manifestMimeType ?? 'text/csv',
          });
        }
        if (dataset.includeDocumentsFolder !== false) {
          entries.push({
            id: docsFolderId,
            name: 'documents',
            mimeType: DRIVE_FOLDER_MIME_TYPE,
          });
        }
      } else if (query.includes(`'${docsFolderId}' in parents`)) {
        docs.forEach((doc, index) => {
          entries.push({
            id: doc.id ?? `doc-file-${String(index + 1)}`,
            name: doc.name,
            mimeType: doc.mimeType ?? 'text/markdown',
            ...(doc.modifiedTime ? { modifiedTime: doc.modifiedTime } : {}),
            ...(doc.webViewLink ? { webViewLink: doc.webViewLink } : {}),
          });
        });
      }

      return Promise.resolve(
        new Response(JSON.stringify({ files: entries }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    }

    // Export or download endpoint: /drive/v3/files/:id(/export)
    const cleanPath = url.pathname.replace(/\/export$/, '');
    const fileId = decodeURIComponent(cleanPath.split('/').pop() ?? '');

    if (fileId === 'file-users' && dataset.usersCsv != null) {
      return Promise.resolve(new Response(dataset.usersCsv, { status: 200 }));
    }
    if (fileId === 'file-manifest' && dataset.manifestCsv != null) {
      return Promise.resolve(new Response(dataset.manifestCsv, { status: 200 }));
    }

    const docIndex = docs.findIndex(
      (doc, index) => (doc.id ?? `doc-file-${String(index + 1)}`) === fileId,
    );
    if (docIndex >= 0) {
      const matched = docs[docIndex];
      if (matched) {
        return Promise.resolve(new Response(matched.content, { status: 200 }));
      }
    }

    return Promise.resolve(
      new Response(JSON.stringify({ error: { message: 'File not found' } }), {
        status: 404,
        statusText: 'Not Found',
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  };

  return {
    dataset,
    getListCallCount: () => listCalls,
    fetchFn,
  };
};
