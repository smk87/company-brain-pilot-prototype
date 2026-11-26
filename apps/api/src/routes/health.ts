import type { FastifyPluginCallback } from 'fastify';
import type { HealthResponse } from '@company-brain/shared';

export const healthRoutes: FastifyPluginCallback = (fastify, _opts, done) => {
  fastify.get<{ Reply: HealthResponse }>('/api/health', () => ({
    status: 'ok',
    timestamp: new Date().toISOString(),
  }));

  done();
};
