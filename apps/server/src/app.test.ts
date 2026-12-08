import { it, expect } from 'vitest';
import { createTestApp } from './test/helpers.ts';

it('reports health and version', async () => {
  const t = await createTestApp();
  try {
    const res = await t.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, version: 'Beta 0.4.1' });
  } finally {
    await t.close();
  }
});
