import type { FastifyReply } from 'fastify';

import { DataStoreError } from '../services/dataStore.js';

export const handleRouteError = (reply: FastifyReply, error: unknown): FastifyReply => {
  if (error instanceof DataStoreError) {
    return reply.code(error.statusCode).send({ error: error.message });
  }
  throw error;
};
