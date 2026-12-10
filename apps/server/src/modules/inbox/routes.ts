import type { FastifyInstance } from 'fastify';
import { attachmentQuery, emailQuery, emailsQuery, labelBody } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { contentDisposition } from '../documents/routes.ts';
import { inboxStatus, labelEmail, listEmails, listFolders, openAttachment, openEmail, type MailSetup } from './service.ts';

export type { MailSetup };

/** The Inbox tray (spec 6). Admins and Filers only; the mailbox is read, never changed, by these routes (a label is Manila's own note). */
export function registerInbox(app: FastifyInstance, db: Db, setup: MailSetup): void {
  app.get('/api/inbox/status', async (req) => {
    app.requireRole(req, 'admin', 'filer');
    return inboxStatus(setup);
  });

  app.get('/api/inbox/folders', async (req) => {
    app.requireRole(req, 'admin', 'filer');
    return { folders: await listFolders(setup) };
  });

  app.get('/api/inbox/emails', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    return listEmails(db, ctx, setup, emailsQuery.parse(req.query));
  });

  app.get('/api/inbox/email', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    const { showPictures, ...ref } = emailQuery.parse(req.query);
    return openEmail(db, ctx, setup, ref, showPictures === '1');
  });

  app.post('/api/inbox/label', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    const { ref, label } = labelBody.parse(req.body);
    return { email: await labelEmail(db, ctx, setup, ref, label) };
  });

  // Untrusted bytes: shown inline only when they really are a PDF, JPEG, PNG or HEIC; anything else is only ever a download.
  app.get('/api/inbox/attachment', async (req, reply) => {
    app.requireRole(req, 'admin', 'filer');
    const { part, ...ref } = attachmentQuery.parse(req.query);
    const a = await openAttachment(setup, ref, part);
    reply
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, no-store')
      .header('content-type', a.inline ?? 'application/octet-stream')
      .header('content-disposition', contentDisposition(a.filename, a.inline ? 'inline' : 'attachment'));
    if (!a.inline) reply.header('content-security-policy', "default-src 'none'; sandbox");
    return reply.send(a.bytes);
  });
}
