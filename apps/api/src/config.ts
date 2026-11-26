import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface AppConfig {
  port: number;
  host: string;
  dataDir: string;
  mistralApiKey?: string;
  mistralModel: string;
}

const DEFAULT_MISTRAL_MODEL = 'mistral-small-latest';

const getDefaultDataDir = (): string => {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, '../../../data');
};

export const loadConfig = (overrides: Partial<AppConfig> = {}): AppConfig => {
  const port = Number(process.env.PORT ?? 3001);
  const host = process.env.HOST ?? '127.0.0.1';
  const rawDataDir = process.env.DATA_DIR?.trim();
  const dataDir = rawDataDir ? path.resolve(rawDataDir) : getDefaultDataDir();
  const rawMistralApiKey = process.env.MISTRAL_API_KEY?.trim();
  const rawMistralModel = process.env.MISTRAL_MODEL?.trim();
  const mistralModel =
    rawMistralModel && rawMistralModel.length > 0
      ? rawMistralModel
      : DEFAULT_MISTRAL_MODEL;

  return {
    port: Number.isFinite(port) ? port : 3001,
    host,
    dataDir,
    ...(rawMistralApiKey ? { mistralApiKey: rawMistralApiKey } : {}),
    mistralModel,
    ...overrides,
  };
};
