import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { calendarDate } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { listAudit, listAuditFilters } from './service.ts';

const query = z.object({
  userId: z.uuid().optional(),
  action: z.string().min(1).max(100).optional(),
  vendorId: z.uuid().optional(),
  from: calendarDate.optional(),
  to: calendarDate.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export function registerAudit(app: FastifyInstance, db: Db): void {
  // Registered before nothing else shares the path; /filters is a fixed word, not an id.
  app.get('/api/audit/filters', async (req) => {
    const ctx = app.requireRole(req, 'admin');
    return listAuditFilters(db, ctx);
  });

  app.get('/api/audit', async (req) => {
    const ctx = app.requireRole(req, 'admin');
    const filter = query.parse(req.query);
    return { entries: await listAudit(db, ctx, filter) };
  });
}
