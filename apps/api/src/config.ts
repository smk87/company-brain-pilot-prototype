import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface AppConfig {
  port: number;
  host: string;
  googleDriveFolderId?: string;
  googleDriveApiKey?: string;
  driveSyncTtlMs: number;
  groqApiKey?: string;
  groqModel: string;
  feedbackLogPath: string;
}

const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';
const DEFAULT_DRIVE_SYNC_TTL_MS = 60_000;
const DEFAULT_FEEDBACK_LOG_RELATIVE_PATH = path.join(
  'apps',
  'api',
  'data',
  'feedback.jsonl',
);

export const getRepoRoot = (): string => {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, '../../..');
};

export const extractDriveFolderId = (
  rawValue: string | undefined,
): string | undefined => {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    return undefined;
  }

  // Support both bare folder IDs and pasted https://drive.google.com/drive/folders/<ID> URLs.
  const folderUrlMatch = /\/folders\/([a-zA-Z0-9_-]+)/.exec(trimmed);
  if (folderUrlMatch?.[1]) {
    return folderUrlMatch[1];
  }

  return trimmed;
};

const parseDriveSyncTtlMs = (rawValue: string | undefined): number => {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    return DEFAULT_DRIVE_SYNC_TTL_MS;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_DRIVE_SYNC_TTL_MS;
};

export const loadConfig = (overrides: Partial<AppConfig> = {}): AppConfig => {
  const port = Number(process.env.PORT ?? 3001);
  const host = process.env.HOST ?? '127.0.0.1';
  const googleDriveFolderId = extractDriveFolderId(process.env.GOOGLE_DRIVE_FOLDER_ID);
  const googleDriveApiKey = process.env.GOOGLE_DRIVE_API_KEY?.trim();
  const driveSyncTtlMs = parseDriveSyncTtlMs(process.env.DRIVE_SYNC_TTL_MS);
  const rawGroqApiKey = process.env.GROQ_API_KEY?.trim();
  const rawGroqModel = process.env.GROQ_MODEL?.trim();
  const groqModel =
    rawGroqModel && rawGroqModel.length > 0 ? rawGroqModel : DEFAULT_GROQ_MODEL;
  const rawFeedbackLogPath = process.env.FEEDBACK_LOG_PATH?.trim();
  const feedbackLogPath = rawFeedbackLogPath
    ? path.isAbsolute(rawFeedbackLogPath)
      ? rawFeedbackLogPath
      : path.resolve(getRepoRoot(), rawFeedbackLogPath)
    : path.join(getRepoRoot(), DEFAULT_FEEDBACK_LOG_RELATIVE_PATH);

  return {
    port: Number.isFinite(port) ? port : 3001,
    host,
    ...(googleDriveFolderId ? { googleDriveFolderId } : {}),
    ...(googleDriveApiKey ? { googleDriveApiKey } : {}),
    driveSyncTtlMs,
    ...(rawGroqApiKey ? { groqApiKey: rawGroqApiKey } : {}),
    groqModel,
    feedbackLogPath,
    ...overrides,
  };
};
