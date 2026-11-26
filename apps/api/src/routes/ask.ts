import type { FastifyPluginCallback } from 'fastify';
import type { AskRequest } from '@company-brain/shared';

import { handleRouteError } from '../helpers/routeErrors.js';
import type { QaGraphService } from '../services/qaGraph.js';

export interface AskRoutesOptions {
  qaGraph: QaGraphService;
}

export const askRoutes: FastifyPluginCallback<AskRoutesOptions> = (
  fastify,
  { qaGraph },
  done,
) => {
  fastify.post<{ Body: Partial<AskRequest> }>('/api/ask', async (request, reply) => {
    const body = request.body;
    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const question = typeof body.question === 'string' ? body.question.trim() : '';

    if (!userId || !question) {
      return reply.code(400).send({
        error: 'userId and question must be non-empty strings.',
      });
    }

    try {
      const response = await qaGraph.ask({ userId, question });
      return reply.send(response);
    } catch (error) {
      return handleRouteError(reply, error);
    }
  });

  done();
};
