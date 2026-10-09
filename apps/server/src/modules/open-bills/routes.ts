import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../db/client.ts';
import { listOpenBills } from './service.ts';
import { countOpenBills, listReceiptsWaiting } from './waiting.ts';

const listQuery = z.object({
  q: z.string().max(200).optional(),
  vendorId: z.uuid().optional(),
});

export function registerOpenBills(app: FastifyInstance, db: Db): void {
  app.get('/api/open-bills', async (req) => {
    const ctx = app.requireUser(req); // the service lets a Viewer in only when the admin has switched that on
    return listOpenBills(db, ctx, listQuery.parse(req.query));
  });

  // The light count Home needs, so it does not load every bill.
  app.get('/api/open-bills/count', async (req) => countOpenBills(db, app.requireUser(req)));

  app.get('/api/receipts-waiting', async (req) => listReceiptsWaiting(db, app.requireRole(req, 'admin', 'filer')));
}
