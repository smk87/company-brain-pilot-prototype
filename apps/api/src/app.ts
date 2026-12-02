import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';

import { loadConfig, type AppConfig } from './config.js';
import { askRoutes } from './routes/ask.js';
import { documentsRoutes } from './routes/documents.js';
import { feedbackRoutes } from './routes/feedback.js';
import { healthRoutes } from './routes/health.js';
import { syncRoutes } from './routes/sync.js';
import { usersRoutes } from './routes/users.js';
import { createDataStore, type DataStore } from './services/dataStore.js';
import { createFeedbackStore, type FeedbackStore } from './services/feedbackStore.js';
import { createQaGraph, type LlmInvokeFn } from './services/qaGraph.js';

export interface BuildAppOptions {
  llmInvoke?: LlmInvokeFn;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
  deferInitialSync?: boolean;
}

export interface BuildAppResult {
  app: FastifyInstance;
  config: AppConfig;
  dataStore: DataStore;
  feedbackStore: FeedbackStore;
}

export const buildApp = async (
  configOverrides: Partial<AppConfig> = {},
  options: BuildAppOptions = {},
): Promise<BuildAppResult> => {
  const config = loadConfig(configOverrides);
  const dataStore = await createDataStore({
    googleDriveFolderId: config.googleDriveFolderId,
    googleDriveApiKey: config.googleDriveApiKey,
    driveSyncTtlMs: config.driveSyncTtlMs,
    fetchFn: options.fetchFn,
    nowFn: options.nowFn,
    deferInitialSync: options.deferInitialSync,
  });
  const qaGraph = createQaGraph({
    dataStore,
    groqApiKey: config.groqApiKey,
    groqModel: config.groqModel,
    llmInvoke: options.llmInvoke,
    fetchFn: options.fetchFn,
  });
  const feedbackStore = createFeedbackStore({
    logPath: config.feedbackLogPath,
    nowFn: options.nowFn,
  });

  const app = Fastify({
    logger: process.env.NODE_ENV !== 'test',
  });

  for (const warning of dataStore.getWarnings()) {
    app.log.warn(warning);
  }

  await app.register(cors, { origin: true });
  await app.register(healthRoutes);
  await app.register(usersRoutes, { dataStore });
  await app.register(documentsRoutes, { dataStore });
  await app.register(askRoutes, { qaGraph });
  await app.register(syncRoutes, { dataStore });
  await app.register(feedbackRoutes, { dataStore, feedbackStore });

  return { app, config, dataStore, feedbackStore };
};
