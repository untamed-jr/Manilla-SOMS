import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../db/client.ts';
import { getAllSettings, setSetting } from './service.ts';

const keyParams = z.object({ key: z.string().min(1).max(100) });
// `value` must be present, whatever it is; the service checks it against the key's own rule.
const putBody = z.object({ value: z.unknown() }).refine((b) => 'value' in b, { message: 'A value is required.' });

export function registerSettings(app: FastifyInstance, db: Db): void {
  app.get('/api/settings', async (req) => {
    const ctx = app.requireRole(req, 'admin');
    return { settings: await getAllSettings(db, ctx) };
  });

  app.put('/api/settings/:key', async (req) => {
    const ctx = app.requireRole(req, 'admin');
    const { key } = keyParams.parse(req.params);
    const { value } = putBody.parse(req.body ?? {});
    await db.transaction((tx) => setSetting(tx, ctx, key, value));
    return { settings: await getAllSettings(db, ctx) };
  });
}
