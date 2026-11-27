import type { FastifyPluginCallback } from 'fastify';

import { handleRouteError } from '../helpers/routeErrors.js';
import type { DataStore } from '../services/dataStore.js';

export interface DocumentsRoutesOptions {
  dataStore: DataStore;
}

export const documentsRoutes: FastifyPluginCallback<DocumentsRoutesOptions> = (
  fastify,
  { dataStore },
  done,
) => {
  fastify.get<{ Querystring: { userId?: string } }>(
    '/api/documents',
    async (request, reply) => {
      const userId =
        typeof request.query.userId === 'string' ? request.query.userId.trim() : '';
      if (!userId) {
        return reply.code(400).send({ error: 'userId query parameter is required.' });
      }

      try {
        await dataStore.refreshUsers();
        const docs = dataStore.getAuthorizedDocumentsForUser(userId);
        return reply.send(docs);
      } catch (error) {
        return handleRouteError(reply, error);
      }
    },
  );

  done();
};
