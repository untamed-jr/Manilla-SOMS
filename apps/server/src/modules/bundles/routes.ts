import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { addReceiptInput, createBundleInput, replaceReceiptInput } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { listFolderItems } from './folder-items.ts';
import { addReceipt, createBundle, getBundle, replaceReceipt, unfileBundle } from './service.ts';

const idParams = z.object({ id: z.uuid() });
const receiptParams = z.object({ id: z.uuid(), receiptId: z.uuid() });

export function registerBundles(app: FastifyInstance, db: Db): void {
  app.post('/api/bundles', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    const input = createBundleInput.parse(req.body);
    return { bundle: await db.transaction((tx) => createBundle(tx, ctx, input)) };
  });

  app.post('/api/bundles/:id/receipts', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    const { id } = idParams.parse(req.params);
    const input = addReceiptInput.parse(req.body);
    return { bundle: await db.transaction((tx) => addReceipt(tx, ctx, id, input)) };
  });

  app.put('/api/bundles/:id/receipts/:receiptId', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    const { id, receiptId } = receiptParams.parse(req.params);
    const input = replaceReceiptInput.parse(req.body);
    return { bundle: await db.transaction((tx) => replaceReceipt(tx, ctx, id, receiptId, input)) };
  });

  app.post('/api/bundles/:id/unfile', async (req, reply) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    const { id } = idParams.parse(req.params);
    await db.transaction((tx) => unfileBundle(tx, ctx, id));
    return reply.status(204).send();
  });

  app.get('/api/bundles/:id', async (req) => {
    const ctx = app.requireUser(req);
    const { id } = idParams.parse(req.params);
    return { bundle: await getBundle(db, ctx, id) };
  });

  app.get('/api/folders/:id/items', async (req) => {
    const ctx = app.requireUser(req);
    const { id } = idParams.parse(req.params);
    return { items: await listFolderItems(db, ctx, id) };
  });
}
