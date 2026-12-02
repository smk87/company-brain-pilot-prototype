import type { FastifyPluginCallback } from 'fastify';
import type { SyncResponse } from '@company-brain/shared';

import { handleRouteError } from '../helpers/routeErrors.js';
import type { DataStore } from '../services/dataStore.js';

export interface SyncRoutesOptions {
  dataStore: DataStore;
}

export const syncRoutes: FastifyPluginCallback<SyncRoutesOptions> = (
  fastify,
  { dataStore },
  done,
) => {
  fastify.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_request, _body, parseDone) => {
      parseDone(null, {});
    },
  );

  fastify.get<{ Reply: SyncResponse }>('/api/sync', async () => {
    await dataStore.waitForInitialSync();
    return dataStore.getSyncStatus();
  });

  fastify.post<{ Reply: SyncResponse }>('/api/sync', async (_request, reply) => {
    try {
      const status = await dataStore.sync();
      return reply.send(status);
    } catch (error) {
      return handleRouteError(reply, error);
    }
  });

  done();
};
