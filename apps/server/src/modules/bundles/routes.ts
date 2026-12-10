import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { addReceiptInput, createBundleInput, replaceReceiptInput } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { contentDisposition } from '../documents/routes.ts';
import { receiptEmailText } from '../inbox/receipt-text.ts';
import type { MailConnector } from '../mail/connector.ts';
import { buildBundlePdf, loadBundlePdfSources } from './pdf.ts';
import { listFolderItems } from './folder-items.ts';
import { suggestFor } from './suggestions.ts';
import { addReceipt, createBundle, getBundle, replaceReceipt, unfileBundle } from './service.ts';

const idParams = z.object({ id: z.uuid() });
const pdfQuery = z.object({ download: z.literal('1').optional() });
const receiptParams = z.object({ id: z.uuid(), receiptId: z.uuid() });

/** `mail` is the shared mailbox (null when it is not set up): a receipt filed from an email is read with that email's text (plan D12). */
export function registerBundles(app: FastifyInstance, db: Db, dataDir: string, mail: MailConnector | null = null): void {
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

  app.get('/api/receipts/:id/suggestions', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    const { id } = idParams.parse(req.params);
    return suggestFor(db, ctx, dataDir, id, await receiptEmailText(db, ctx, mail, id));
  });

  app.get('/api/bundles/:id', async (req) => {
    const ctx = app.requireUser(req);
    const { id } = idParams.parse(req.params);
    return { bundle: await getBundle(db, ctx, id) };
  });

  app.get('/api/bundles/:id/pdf', async (req, reply) => {
    const ctx = app.requireUser(req);
    const { id } = idParams.parse(req.params);
    const { download } = pdfQuery.parse(req.query);
    const { fileName, docs } = await loadBundlePdfSources(db, ctx, id);
    // Built on the spot from the originals and never stored. Built first so an error leaves the normal JSON reply
    // without PDF headers; the headers are set before the body is sent.
    const body = Buffer.from(await buildBundlePdf(dataDir, docs));
    reply
      .header('content-type', 'application/pdf')
      .header('content-disposition', contentDisposition(fileName, download ? 'attachment' : 'inline'))
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, no-store');
    return reply.send(body);
  });

  app.get('/api/folders/:id/items', async (req) => {
    const ctx = app.requireUser(req);
    const { id } = idParams.parse(req.params);
    return { items: await listFolderItems(db, ctx, id) };
  });
}
