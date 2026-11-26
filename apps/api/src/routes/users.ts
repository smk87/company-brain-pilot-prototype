import type { FastifyPluginCallback } from 'fastify';
import type { UpdateUserAccessGroupsRequest, UserProfile } from '@company-brain/shared';

import { handleRouteError } from '../helpers/routeErrors.js';
import type { DataStore } from '../services/dataStore.js';

export interface UsersRoutesOptions {
  dataStore: DataStore;
}

export const usersRoutes: FastifyPluginCallback<UsersRoutesOptions> = (
  fastify,
  { dataStore },
  done,
) => {
  fastify.get<{ Reply: UserProfile[] }>('/api/users', async () => {
    await dataStore.ensureFresh();
    return dataStore.getUsers();
  });

  fastify.patch<{
    Params: { userId: string };
    Body: Partial<UpdateUserAccessGroupsRequest>;
  }>('/api/users/:userId/access-groups', async (request, reply) => {
    const body = request.body;
    const actorUserId =
      typeof body.actorUserId === 'string' ? body.actorUserId.trim() : '';
    const rawGroups = body.accessGroups;

    if (
      !actorUserId ||
      !Array.isArray(rawGroups) ||
      rawGroups.some((group) => typeof group !== 'string')
    ) {
      return reply.code(400).send({
        error: 'actorUserId (string) and accessGroups (string[]) are required.',
      });
    }

    try {
      await dataStore.ensureFresh();
      const updated = dataStore.updateUserAccessGroups({
        actorUserId,
        targetUserId: request.params.userId,
        accessGroups: rawGroups,
      });
      return reply.send(updated);
    } catch (error) {
      return handleRouteError(reply, error);
    }
  });

  done();
};
