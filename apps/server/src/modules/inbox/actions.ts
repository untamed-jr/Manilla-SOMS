import { readFile } from 'node:fs/promises';
import { and, eq, ne } from 'drizzle-orm';
import {
  DELETE_ALREADY_THERE_MESSAGE,
  DELETE_FOREVER_REFUSED_MESSAGE,
  EMAIL_MOVED_MESSAGE,
  FORWARD_FAILED_MESSAGE,
  FORWARD_TOO_LARGE_MESSAGE,
  MAIL_ACTION_MAX_EMAILS,
  MOVE_FOLDER_UNKNOWN_MESSAGE,
  MOVE_SAME_FOLDER_MESSAGE,
  NO_DELETED_ITEMS_MESSAGE,
  REHAB_ADDRESS_NOT_SET_MESSAGE,
  REHAB_NOT_AN_INVOICE_MESSAGE,
  rehabSubject,
  type MailActionResult,
  type MailRef,
} from '@manila/shared';
import type { Db, Tx } from '../../db/client.ts';
import { documents, mailItems, vendors } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';
import { requireFiler } from '../documents/service.ts';
import { storedPath } from '../files/store.ts';
import type { MailConnector, MailMessage, OutgoingMail } from '../mail/connector.ts';
import { getSetting } from '../settings/service.ts';
import { auditSubject, findMailItem, lockMailItem } from './mail-items.ts';
import { mailboxDeadline, viaMailbox } from './service.ts';

// What a person does to emails from the tray (spec 6.4, 6.5; plan D6, owner's answers 5 and 12): move, delete, forward,
// and forward an invoice to rehab. A mailbox action cannot sit inside a database transaction, so each one is written to
// the audit trail and committed first; then the mailbox is asked; if it could not do it, a second entry says so
// (`mail.not_done`). Manila never starts any of these on its own.

/** One request's time for every mailbox call (a batch of 100 must not wait 100 times as long for a mailbox that is down). */
const BATCH_LIMIT_MS = 60_000;
/** A send may carry large attachments and gets longer than a read. */
const SEND_LIMIT_MS = 60_000;
/** The attachments of a forwarded email, together. */
export const FORWARD_MAX_BYTES = 25 * 1024 * 1024;

const DID_NOT_ANSWER = 'the mailbox did not answer';
const NOT_THERE = 'it was moved elsewhere or deleted in the mailbox';

const isUnavailable = (e: unknown): boolean => e instanceof AppError && e.code === 'MAILBOX_UNAVAILABLE';
const refKey = (r: MailRef) => `${r.folder}\n${r.uidValidity}\n${r.uid}`;

type Cancelled = { to: string; when: 'now' | 'attached' } | null;

/**
 * An email Manila owes a move for, being moved or deleted by a person: the owed move is cancelled (it was only for the
 * email's old place). Done under the mail-item lock, in the transaction that writes the person's entry.
 */
async function cancelOwedMove(tx: Tx, ctx: Ctx, key: string): Promise<{ entityId: string; cancelled: Cancelled }> {
  await lockMailItem(tx, ctx, key);
  const item = await findMailItem(tx, ctx.orgId, key);
  if (!item) return { entityId: key, cancelled: null };
  const cancelled: Cancelled = item.moveTo ? { to: item.moveTo, when: item.moveWhen! } : null;
  if (cancelled) {
    await tx
      .update(mailItems)
      .set({ moveTo: null, moveWhen: null, moveBy: null, moveByName: null, moveAttempts: 0, moveNextTryAt: null })
      .where(and(eq(mailItems.id, item.id), eq(mailItems.organizationId, ctx.orgId)));
  }
  return { entityId: item.id, cancelled };
}

const named = (m: MailMessage) => `email from ${m.from.address.toLowerCase()} "${auditSubject(m.subject)}"`;

/** Opens each email (a read, nothing changes); an email that is not there any more is left out and counted by the caller. */
async function openAll(mail: MailConnector, refs: MailRef[], left: () => number): Promise<{ found: MailMessage[]; missing: number }> {
  const seen = new Set<string>();
  const found: MailMessage[] = [];
  let missing = 0;
  for (const ref of refs) {
    if (seen.has(refKey(ref))) continue;
    seen.add(refKey(ref));
    const m = await viaMailbox(() => mail.open(ref), left());
    if (m) found.push(m);
    else missing++;
  }
  return { found, missing };
}

function checkCount(refs: MailRef[]): void {
  if (refs.length < 1 || refs.length > MAIL_ACTION_MAX_EMAILS) {
    throw new AppError('VALIDATION', `Choose 1 to ${MAIL_ACTION_MAX_EMAILS} emails.`);
  }
}

/**
 * Asks, writes, acts, and says so if it could not: the same for a move and a delete. `act` returns whether the mailbox did
 * it (false: the email was not there any more); a mailbox that cannot be reached throws and is counted as not done.
 */
async function eachEmail(
  db: Db,
  ctx: Ctx,
  found: MailMessage[],
  missing: number,
  left: () => number,
  what: {
    action: 'mail.move' | 'mail.delete';
    asked: (m: MailMessage) => string;
    notDone: (m: MailMessage) => string;
    after: Record<string, unknown>;
    act: (m: MailMessage, ms: number) => Promise<boolean>;
  },
): Promise<MailActionResult> {
  const result: MailActionResult = { done: 0, notDone: missing };
  for (const m of found) {
    const { entityId, cancelled } = await db.transaction(async (tx) => {
      const owed = await cancelOwedMove(tx, ctx, m.key);
      await recordAudit(tx, ctx, {
        action: what.action,
        entityType: 'mail_item',
        entityId: owed.entityId,
        summary: `${ctx.user.name} ${what.asked(m)}${owed.cancelled ? `; the move to ${owed.cancelled.to} that Manila owed is cancelled` : ''}`,
        before: { folder: m.ref.folder },
        after: owed.cancelled ? { ...what.after, cancelledMove: owed.cancelled } : what.after,
      });
      return owed;
    });
    let why: string | null = null;
    try {
      if (!(await what.act(m, left()))) why = NOT_THERE;
    } catch (e) {
      if (!isUnavailable(e)) throw e;
      why = DID_NOT_ANSWER;
    }
    if (why === null) {
      result.done++;
      continue;
    }
    result.notDone++;
    await db.transaction((tx) =>
      recordAudit(tx, ctx, {
        action: 'mail.not_done',
        entityType: 'mail_item',
        entityId,
        summary: `${what.notDone(m)}: ${why}${cancelled ? ' (the move Manila owed was cancelled)' : ''}`,
      }),
    );
  }
  return result;
}

/** Move 1 to 100 emails to a mail folder that exists (Manila never makes one). */
export async function moveEmails(db: Db, ctx: Ctx, mail: MailConnector, input: { refs: MailRef[]; to: string }): Promise<MailActionResult> {
  requireFiler(ctx);
  checkCount(input.refs);
  const left = mailboxDeadline(BATCH_LIMIT_MS);
  const folders = await viaMailbox(() => mail.folders(), left());
  if (!folders.some((f) => f.path === input.to)) throw new AppError('VALIDATION', MOVE_FOLDER_UNKNOWN_MESSAGE);
  if (input.refs.some((r) => r.folder === input.to)) throw new AppError('VALIDATION', MOVE_SAME_FOLDER_MESSAGE);
  const { found, missing } = await openAll(mail, input.refs, left);
  const to = input.to;
  return eachEmail(db, ctx, found, missing, left, {
    action: 'mail.move',
    asked: (m) => `moved the ${named(m)} from ${m.ref.folder} to ${to}`,
    notDone: (m) => `The ${named(m)} was not moved to ${to}`,
    after: { folder: to },
    act: (m, ms) => viaMailbox(() => mail.move(m.ref, to), ms),
  });
}

/**
 * Delete 1 to 100 emails: into the mailbox's deleted items, where the mail provider's portal can bring them back; or,
 * only for emails already there (or when the mailbox has no deleted items), for good (owner's answer 5).
 */
export async function deleteEmails(
  db: Db,
  ctx: Ctx,
  mail: MailConnector,
  input: { refs: MailRef[]; permanently: boolean },
): Promise<MailActionResult> {
  requireFiler(ctx);
  checkCount(input.refs);
  const left = mailboxDeadline(BATCH_LIMIT_MS);
  const trash = (await viaMailbox(() => mail.folders(), left())).find((f) => f.special === 'trash');
  if (input.permanently && trash && input.refs.some((r) => r.folder !== trash.path)) {
    throw new AppError('VALIDATION', DELETE_FOREVER_REFUSED_MESSAGE);
  }
  if (!input.permanently && !trash) throw new AppError('VALIDATION', NO_DELETED_ITEMS_MESSAGE);
  if (!input.permanently && input.refs.some((r) => r.folder === trash!.path))
    throw new AppError('VALIDATION', DELETE_ALREADY_THERE_MESSAGE);
  const { found, missing } = await openAll(mail, input.refs, left);
  const permanently = input.permanently;
  return eachEmail(db, ctx, found, missing, left, {
    action: 'mail.delete',
    asked: (m) => `deleted the ${named(m)} ${permanently ? 'for good' : '(to the deleted items)'}`,
    notDone: (m) => `The ${named(m)} was not deleted`,
    after: { permanently },
    act: (m, ms) => viaMailbox(() => mail.remove(m.ref, { permanently }), ms),
  });
}

/** The send itself, after its entry is written; a send the mail server did not confirm writes `mail.not_done` and answers with the forward's own words. */
async function sendAfterAudit(
  db: Db,
  ctx: Ctx,
  mail: MailConnector,
  out: OutgoingMail,
  entry: { entityType: string; entityId: string; vendorId?: string | null; asked: string; notDone: string },
): Promise<{ sent: true }> {
  await db.transaction((tx) =>
    recordAudit(tx, ctx, {
      action: 'mail.forward',
      entityType: entry.entityType,
      entityId: entry.entityId,
      vendorId: entry.vendorId,
      summary: `${ctx.user.name} ${entry.asked}`,
      after: { to: out.to },
    }),
  );
  try {
    await viaMailbox(() => mail.send(out), SEND_LIMIT_MS);
  } catch (e) {
    if (!isUnavailable(e)) throw e;
    await db.transaction((tx) =>
      recordAudit(tx, ctx, {
        action: 'mail.not_done',
        entityType: entry.entityType,
        entityId: entry.entityId,
        vendorId: entry.vendorId,
        summary: `${entry.notDone}: the mail server did not confirm it`,
      }),
    );
    throw new AppError('MAILBOX_UNAVAILABLE', FORWARD_FAILED_MESSAGE);
  }
  return { sent: true };
}

/** Forward one email to any address, the way ordinary mail does it: "Fwd:", a short header, the text, the attachments, and a copy in Sent. */
export async function forwardEmail(db: Db, ctx: Ctx, mail: MailConnector, input: { ref: MailRef; to: string }): Promise<{ sent: true }> {
  requireFiler(ctx);
  const left = mailboxDeadline(BATCH_LIMIT_MS);
  const m = await viaMailbox(() => mail.open(input.ref), left());
  if (!m) throw new AppError('NOT_FOUND', EMAIL_MOVED_MESSAGE);
  if (m.attachments.reduce((n, a) => n + a.size, 0) > FORWARD_MAX_BYTES) throw new AppError('VALIDATION', FORWARD_TOO_LARGE_MESSAGE);
  const parts = m.attachments.map((a) => a.part);
  const got = parts.length ? await viaMailbox(() => mail.attachments(m.ref, parts, FORWARD_MAX_BYTES), left()) : new Map();
  const attachments: OutgoingMail['attachments'] = [];
  let total = 0;
  for (const part of parts) {
    const a = got.get(part);
    if (!a) throw new AppError('NOT_FOUND', EMAIL_MOVED_MESSAGE);
    if (a === 'too_large') throw new AppError('VALIDATION', FORWARD_TOO_LARGE_MESSAGE);
    total += a.bytes.length;
    attachments.push({ filename: a.filename, mime: a.mime, bytes: a.bytes });
  }
  if (total > FORWARD_MAX_BYTES) throw new AppError('VALIDATION', FORWARD_TOO_LARGE_MESSAGE);

  const sender = m.from.name ? `${m.from.name} <${m.from.address}>` : m.from.address;
  const out: OutgoingMail = {
    to: input.to,
    subject: `Fwd: ${m.subject.replace(/[\r\n]+/g, ' ')}`,
    text: [
      '---------- Forwarded message ----------',
      `From: ${sender}`,
      `Date: ${m.receivedAt}`,
      `Subject: ${m.subject.replace(/[\r\n]+/g, ' ')}`,
      `To: ${m.to.join(', ')}`,
      '',
      m.text,
    ].join('\n'),
    attachments,
    saveToSent: true,
  };
  const item = await findMailItem(db, ctx.orgId, m.key);
  return sendAfterAudit(db, ctx, mail, out, {
    entityType: 'mail_item',
    entityId: item?.id ?? m.key,
    asked: `forwarded the ${named(m)} to ${input.to}`,
    notDone: `The forward of the ${named(m)} to ${input.to} was not done`,
  });
}

/**
 * Forward an invoice's stored file to the rehab address (spec 6.4). The address is the Admin's setting and never comes with
 * the request. The answer is "sent" only after the mail server accepted it. The PO is never in the subject.
 */
export async function forwardToRehab(
  db: Db,
  ctx: Ctx,
  mail: MailConnector,
  dataDir: string,
  input: { documentId: string },
): Promise<{ sent: true }> {
  requireFiler(ctx);
  const [doc] = await db
    .select({
      id: documents.id,
      sha256: documents.sha256,
      mime: documents.mime,
      originalName: documents.originalName,
      invoiceNumber: documents.invoiceNumber,
      vendorId: documents.vendorId,
      vendorName: vendors.name,
    })
    .from(documents)
    .innerJoin(vendors, and(eq(vendors.id, documents.vendorId), eq(vendors.organizationId, ctx.orgId)))
    .where(
      and(
        eq(documents.organizationId, ctx.orgId),
        eq(documents.id, input.documentId),
        eq(documents.type, 'invoice'),
        ne(documents.location, 'trash'),
      ),
    );
  if (!doc) throw new AppError('NOT_FOUND', REHAB_NOT_AN_INVOICE_MESSAGE);
  const address = await getSetting<string | null>(db, ctx, 'rehab_forward_address', null);
  if (!address) throw new AppError('VALIDATION', REHAB_ADDRESS_NOT_SET_MESSAGE);
  const bytes = await readFile(storedPath(dataDir, doc.sha256)).catch(() => {
    throw new AppError('INTERNAL', 'The invoice file could not be read.');
  });
  const number = doc.invoiceNumber ?? '';
  return sendAfterAudit(
    db,
    ctx,
    mail,
    {
      to: address,
      subject: rehabSubject(doc.vendorName, number),
      text: 'Invoice attached.',
      attachments: [{ filename: doc.originalName, mime: doc.mime, bytes }],
      saveToSent: true,
    },
    {
      entityType: 'document',
      entityId: doc.id,
      vendorId: doc.vendorId,
      asked: `forwarded invoice ${number} from ${doc.vendorName} to ${address}`,
      notDone: `The forward of invoice ${number} from ${doc.vendorName} to ${address} was not done`,
    },
  );
}
