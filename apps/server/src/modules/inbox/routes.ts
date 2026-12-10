import type { FastifyInstance } from 'fastify';
import {
  attachmentQuery,
  deleteEmailsBody,
  emailQuery,
  emailRefBody,
  emailsQuery,
  fileFromEmailInput,
  forwardEmailBody,
  forwardRehabBody,
  labelBody,
  moveEmailsBody,
  readFromEmailBody,
} from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { contentDisposition } from '../documents/routes.ts';
import { deleteEmails, forwardEmail, forwardToRehab, moveEmails } from './actions.ts';
import { markEmailDone } from './done.ts';
import { fileFromEmail, readFromEmail } from './file.ts';
import { moveNow } from './mover.ts';
import { connectorOf, inboxStatus, labelEmail, listEmails, listFolders, openAttachment, openEmail, type MailSetup } from './service.ts';

export type { MailSetup };

/**
 * The Inbox tray (spec 6). Admins and Filers only. Reading never changes the mailbox (a label is Manila's own note); the
 * only mailbox change here is the move after a person's filing (plan D3).
 */
export function registerInbox(app: FastifyInstance, db: Db, setup: MailSetup, dataDir: string): void {
  app.get('/api/inbox/status', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    return inboxStatus(db, ctx, setup);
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

  // Reads an attachment, or the email itself, as Add document reads a chosen file; nothing is saved.
  app.post('/api/inbox/read', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    return readFromEmail(db, ctx, connectorOf(setup), readFromEmailBody.parse(req.body));
  });

  // File this (spec 6.2) and Attach to bills (spec 6.3): the same questions as an upload; the email moves only after the save.
  app.post('/api/inbox/file', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    return fileFromEmail(db, ctx, { mail: connectorOf(setup), dataDir }, fileFromEmailInput.parse(req.body));
  });

  // Finishes a move that a filing owes (after its receipt is attached); never starts one.
  app.post('/api/inbox/move-now', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    return { email: await moveNow(db, ctx, connectorOf(setup), emailRefBody.parse(req.body).ref) };
  });

  // "Done with this email" (owner's answer 3).
  app.post('/api/inbox/done', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    return markEmailDone(db, ctx, connectorOf(setup), emailRefBody.parse(req.body).ref);
  });

  // Person-triggered mailbox changes (spec 6.5): the entry is written first, then the mailbox is asked (plan D6).
  app.post('/api/inbox/move', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    return moveEmails(db, ctx, connectorOf(setup), moveEmailsBody.parse(req.body));
  });

  app.post('/api/inbox/delete', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    return deleteEmails(db, ctx, connectorOf(setup), deleteEmailsBody.parse(req.body));
  });

  app.post('/api/inbox/forward', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    return forwardEmail(db, ctx, connectorOf(setup), forwardEmailBody.parse(req.body));
  });

  // Forward to rehab (spec 6.4): an invoice's file to the address the Admin set; the request names only the document.
  app.post('/api/inbox/forward-rehab', async (req) => {
    const ctx = app.requireRole(req, 'admin', 'filer');
    return forwardToRehab(db, ctx, connectorOf(setup), dataDir, forwardRehabBody.parse(req.body));
  });
}
