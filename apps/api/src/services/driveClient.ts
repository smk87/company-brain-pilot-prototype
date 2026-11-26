export const DRIVE_FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';
export const DRIVE_SHEET_MIME_TYPE = 'application/vnd.google-apps.spreadsheet';
export const DRIVE_DOC_MIME_TYPE = 'application/vnd.google-apps.document';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';

export interface DriveFileEntry {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
}

export interface DriveClient {
  listFolderFiles: (folderId: string) => Promise<DriveFileEntry[]>;
  readFileText: (file: DriveFileEntry) => Promise<string>;
}

interface DriveListResponse {
  nextPageToken?: string;
  files?: {
    id?: string;
    name?: string;
    mimeType?: string;
    modifiedTime?: string;
  }[];
}

interface DriveErrorPayload {
  error?: {
    message?: string;
  };
}

const escapeDriveQueryLiteral = (value: string): string =>
  value.replaceAll('\\', '\\\\').replaceAll("'", "\\'");

const readDriveErrorMessage = async (response: Response): Promise<string> => {
  try {
    const payload = (await response.json()) as DriveErrorPayload;
    const message = payload.error?.message?.trim();
    if (message) {
      return `${String(response.status)} ${message}`;
    }
  } catch {
    // Fallback to HTTP status text when response body is not JSON.
  }
  return `HTTP ${String(response.status)} ${response.statusText}`.trim();
};

export const createDriveClient = (
  apiKey: string,
  fetchFn: typeof fetch = fetch,
): DriveClient => {
  const listFolderFiles = async (folderId: string): Promise<DriveFileEntry[]> => {
    const results: DriveFileEntry[] = [];
    let pageToken: string | undefined;

    do {
      const params = new URLSearchParams({
        q: `'${escapeDriveQueryLiteral(folderId)}' in parents and trashed = false`,
        fields: 'nextPageToken,files(id,name,mimeType,modifiedTime)',
        pageSize: '1000',
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
        key: apiKey,
      });
      if (pageToken) {
        params.set('pageToken', pageToken);
      }

      const response = await fetchFn(`${DRIVE_API_BASE}/files?${params.toString()}`);
      if (!response.ok) {
        throw new Error(
          `Drive folder list failed (${await readDriveErrorMessage(response)})`,
        );
      }

      const data = (await response.json()) as DriveListResponse;
      for (const item of data.files ?? []) {
        if (item.id && item.name && item.mimeType) {
          results.push({
            id: item.id,
            name: item.name,
            mimeType: item.mimeType,
            ...(item.modifiedTime ? { modifiedTime: item.modifiedTime } : {}),
          });
        }
      }

      pageToken = data.nextPageToken;
    } while (pageToken);

    return results;
  };

  const fetchMediaOrExport = async (
    fileId: string,
    exportMimeType?: string,
  ): Promise<Response> => {
    const encodedId = encodeURIComponent(fileId);
    if (exportMimeType) {
      const params = new URLSearchParams({
        mimeType: exportMimeType,
        key: apiKey,
      });
      return fetchFn(`${DRIVE_API_BASE}/files/${encodedId}/export?${params.toString()}`);
    }

    const params = new URLSearchParams({
      alt: 'media',
      supportsAllDrives: 'true',
      key: apiKey,
    });
    return fetchFn(`${DRIVE_API_BASE}/files/${encodedId}?${params.toString()}`);
  };

  const readFileText = async (file: DriveFileEntry): Promise<string> => {
    if (file.mimeType === DRIVE_SHEET_MIME_TYPE) {
      const response = await fetchMediaOrExport(file.id, 'text/csv');
      if (!response.ok) {
        throw new Error(
          `Drive spreadsheet export failed for "${file.name}" (${await readDriveErrorMessage(response)})`,
        );
      }
      return response.text();
    }

    if (file.mimeType === DRIVE_DOC_MIME_TYPE) {
      const markdownResponse = await fetchMediaOrExport(file.id, 'text/markdown');
      if (markdownResponse.ok) {
        return markdownResponse.text();
      }
      if (markdownResponse.status === 400) {
        const plainResponse = await fetchMediaOrExport(file.id, 'text/plain');
        if (plainResponse.ok) {
          return plainResponse.text();
        }
        throw new Error(
          `Drive document export failed for "${file.name}" (${await readDriveErrorMessage(plainResponse)})`,
        );
      }
      throw new Error(
        `Drive document export failed for "${file.name}" (${await readDriveErrorMessage(markdownResponse)})`,
      );
    }

    const response = await fetchMediaOrExport(file.id);
    if (!response.ok) {
      throw new Error(
        `Drive download failed for "${file.name}" (${await readDriveErrorMessage(response)})`,
      );
    }
    return response.text();
  };

  return {
    listFolderFiles,
    readFileText,
  };
};
