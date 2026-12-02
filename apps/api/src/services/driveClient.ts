import type { drive_v3 } from 'googleapis';

export const DRIVE_FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';
export const DRIVE_SHEET_MIME_TYPE = 'application/vnd.google-apps.spreadsheet';
export const DRIVE_DOC_MIME_TYPE = 'application/vnd.google-apps.document';

export interface DriveFileEntry {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export interface DriveClient {
  listFolderFiles: (folderId: string) => Promise<DriveFileEntry[]>;
  readFileText: (file: DriveFileEntry) => Promise<string>;
}

interface DriveErrorPayload {
  error?: {
    message?: string;
  };
}

const escapeDriveQueryLiteral = (value: string): string =>
  value.replaceAll('\\', '\\\\').replaceAll("'", "\\'");

const extractErrorStatus = (error: unknown): number | undefined => {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const candidate = error as { status?: unknown; response?: { status?: unknown } };
  if (typeof candidate.status === 'number') {
    return candidate.status;
  }
  if (typeof candidate.response?.status === 'number') {
    return candidate.response.status;
  }
  return undefined;
};

const summarizeHtmlError = (rawHtml: string): string => {
  if (
    /automated queries/i.test(rawHtml) ||
    /<title>\s*Sorry\.\.\.\s*<\/title>/i.test(rawHtml)
  ) {
    return 'Google Drive temporarily blocked unauthenticated downloads ("Sorry... automated queries"). Try again later or check Drive access/quota.';
  }

  const text = rawHtml
    .replaceAll(/<style[\s\S]*?<\/style>/gi, ' ')
    .replaceAll(/<script[\s\S]*?<\/script>/gi, ' ')
    .replaceAll(/<[^>]+>/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim();
  return text.slice(0, 200) || 'HTML error response';
};

const formatDriveError = (error: unknown): string => {
  const status = extractErrorStatus(error);
  if (typeof error === 'object' && error !== null && 'response' in error) {
    const rawData = (error as { response?: { data?: unknown } }).response?.data;
    if (typeof rawData === 'string' && /<html|<body|<!doctype/i.test(rawData)) {
      const summary = summarizeHtmlError(rawData);
      return status ? `${String(status)} ${summary}` : summary;
    }

    let parsedData: unknown = rawData;
    if (typeof rawData === 'string') {
      try {
        parsedData = JSON.parse(rawData) as unknown;
      } catch {
        parsedData = rawData;
      }
    }

    if (
      typeof parsedData === 'object' &&
      parsedData !== null &&
      'error' in parsedData &&
      typeof (parsedData as DriveErrorPayload).error?.message === 'string'
    ) {
      const apiMessage = (parsedData as DriveErrorPayload).error?.message?.trim();
      if (apiMessage) {
        return status ? `${String(status)} ${apiMessage}` : apiMessage;
      }
    }
  }

  if (error instanceof Error && error.message.trim().length > 0) {
    const message = /<html|<body|<!doctype/i.test(error.message)
      ? summarizeHtmlError(error.message)
      : error.message;
    return status ? `${String(status)} ${message}` : message;
  }

  return status ? `HTTP ${String(status)}` : 'Unknown Google Drive API error';
};

const responseDataToText = (data: unknown): string => {
  if (typeof data === 'string') {
    return data;
  }
  if (Buffer.isBuffer(data)) {
    return data.toString('utf8');
  }
  if (data === null || data === undefined) {
    return '';
  }
  return JSON.stringify(data);
};

export const createDriveClient = (
  apiKey: string,
  fetchFn?: typeof fetch,
): DriveClient => {
  // Lazy-load the large googleapis bundle so Fastify binds its port without ~2s startup delay.
  let drivePromise: Promise<drive_v3.Drive> | null = null;
  const getDrive = (): Promise<drive_v3.Drive> => {
    drivePromise ??= import('googleapis')
      .then(({ google }) =>
        google.drive({
          version: 'v3',
          auth: apiKey,
          retry: false,
          timeout: 10_000,
          ...(fetchFn ? { fetchImplementation: fetchFn } : {}),
        }),
      )
      .catch((error: unknown) => {
        drivePromise = null;
        throw error;
      });
    return drivePromise;
  };

  const listFolderFiles = async (folderId: string): Promise<DriveFileEntry[]> => {
    const drive = await getDrive();
    const results: DriveFileEntry[] = [];
    let pageToken: string | undefined;

    do {
      try {
        const response = await drive.files.list({
          q: `'${escapeDriveQueryLiteral(folderId)}' in parents and trashed = false`,
          fields: 'nextPageToken,files(id,name,mimeType,modifiedTime,webViewLink)',
          pageSize: 1000,
          supportsAllDrives: true,
          includeItemsFromAllDrives: true,
          ...(pageToken ? { pageToken } : {}),
        });

        for (const item of response.data.files ?? []) {
          if (item.id && item.name && item.mimeType) {
            const webViewLink = item.webViewLink?.trim();
            results.push({
              id: item.id,
              name: item.name,
              mimeType: item.mimeType,
              ...(item.modifiedTime ? { modifiedTime: item.modifiedTime } : {}),
              ...(webViewLink ? { webViewLink } : {}),
            });
          }
        }

        pageToken = response.data.nextPageToken ?? undefined;
      } catch (error) {
        throw new Error(`Drive folder list failed (${formatDriveError(error)})`, {
          cause: error,
        });
      }
    } while (pageToken);

    return results;
  };

  const exportFileText = async (fileId: string, mimeType: string): Promise<string> => {
    const drive = await getDrive();
    const response = await drive.files.export(
      { fileId, mimeType },
      { responseType: 'text' },
    );
    return responseDataToText(response.data);
  };

  const readFileText = async (file: DriveFileEntry): Promise<string> => {
    if (file.mimeType === DRIVE_SHEET_MIME_TYPE) {
      try {
        return await exportFileText(file.id, 'text/csv');
      } catch (error) {
        throw new Error(
          `Drive spreadsheet export failed for "${file.name}" (${formatDriveError(error)})`,
          { cause: error },
        );
      }
    }

    if (file.mimeType === DRIVE_DOC_MIME_TYPE) {
      try {
        return await exportFileText(file.id, 'text/markdown');
      } catch (markdownError) {
        if (extractErrorStatus(markdownError) === 400) {
          try {
            return await exportFileText(file.id, 'text/plain');
          } catch (plainError) {
            throw new Error(
              `Drive document export failed for "${file.name}" (${formatDriveError(plainError)})`,
              { cause: plainError },
            );
          }
        }
        throw new Error(
          `Drive document export failed for "${file.name}" (${formatDriveError(markdownError)})`,
          { cause: markdownError },
        );
      }
    }

    try {
      const drive = await getDrive();
      const response = await drive.files.get(
        { fileId: file.id, alt: 'media', supportsAllDrives: true },
        { responseType: 'text' },
      );
      return responseDataToText(response.data);
    } catch (error) {
      throw new Error(
        `Drive download failed for "${file.name}" (${formatDriveError(error)})`,
        { cause: error },
      );
    }
  };

  return {
    listFolderFiles,
    readFileText,
  };
};
