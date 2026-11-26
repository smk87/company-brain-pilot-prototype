import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { loadConfig, type AppConfig } from './config.js';
import { healthRoutes } from './routes/health.js';

export interface BuildAppResult {
  app: FastifyInstance;
  config: AppConfig;
}

export const buildApp = async (
  configOverrides: Partial<AppConfig> = {},
): Promise<BuildAppResult> => {
  const config = loadConfig(configOverrides);

  const app = Fastify({
    logger: process.env.NODE_ENV !== 'test',
  });

  await app.register(cors, { origin: true });
  await app.register(healthRoutes);

  return { app, config };
};
