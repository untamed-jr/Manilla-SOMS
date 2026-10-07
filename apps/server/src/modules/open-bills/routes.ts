import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../db/client.ts';
import { listOpenBills } from './service.ts';

const listQuery = z.object({
  q: z.string().max(200).optional(),
  vendorId: z.uuid().optional(),
});

export function registerOpenBills(app: FastifyInstance, db: Db): void {
  app.get('/api/open-bills', async (req) => {
    const ctx = app.requireUser(req); // the service lets a Viewer in only when the admin has switched that on
    return listOpenBills(db, ctx, listQuery.parse(req.query));
  });
}
