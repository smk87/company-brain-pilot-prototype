import type { FastifyPluginCallback } from 'fastify';
import type { UserProfile } from '@company-brain/shared';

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
    await dataStore.refreshUsers();
    return dataStore.getUsers();
  });

  done();
};
