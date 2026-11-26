import type { HealthResponse } from '@company-brain/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

describe('GET /api/health', () => {
  it('returns ok status', async () => {
    const { app } = await buildApp();
    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/health',
      });

      expect(response.statusCode).toBe(200);
      const body = response.json<HealthResponse>();
      expect(body.status).toBe('ok');
      expect(typeof body.timestamp).toBe('string');
    } finally {
      await app.close();
    }
  });
});
