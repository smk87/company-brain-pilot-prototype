import type { FastifyReply } from 'fastify';

import { DataStoreError } from '../services/dataStore.js';
import { QaGraphError } from '../services/qaGraph.js';

export const handleRouteError = (reply: FastifyReply, error: unknown): FastifyReply => {
  if (error instanceof DataStoreError || error instanceof QaGraphError) {
    return reply.code(error.statusCode).send({ error: error.message });
  }
  throw error;
};
