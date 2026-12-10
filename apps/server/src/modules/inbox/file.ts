import {
  ATTACHMENT_NOT_IN_EMAIL_MESSAGE,
  ATTACHMENT_TOO_LARGE_MESSAGE,
  EMAIL_ALREADY_FILED_MESSAGE,
  EMAIL_ITSELF_HAS_ATTACHMENTS_MESSAGE,
  EMAIL_ITSELF_KINDS_MESSAGE,
  EMAIL_MOVED_MESSAGE,
  SPLIT_UNREADABLE_MESSAGE,
  type AttachmentsFiled,
  type FileFromEmailInput,
  type FileFromEmailResult,
  type MailRef,
  type Reading,
} from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { mailFilings } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { saveUpload } from '../documents/save-upload.ts';
import { requireFiler, type EmailOrigin } from '../documents/service.ts';
import { countPdfPages } from '../files/pdf-guard.ts';
import { sniffMime } from '../files/sniff.ts';
import type { MailConnector, MailMessage } from '../mail/connector.ts';
import { emailPdf, emailPdfName } from '../mail/email-pdf.ts';
import { readDocument } from '../reader/service.ts';
import {
  attachmentsFiled,
  auditSubject,
  decideMove,
  findMailItem,
  liveFilings,
  lockMailItem,
  moveTarget,
  owe,
  upsertMailItem,
  type LiveFiling,
  type MailItemRow,
} from './mail-items.ts';
import { afterFiling, MOVE_AFTER_FILING_MS, runOwedMove } from './mover.ts';
import { mailboxDeadline, viaMailbox } from './service.ts';

// Filing from the Inbox tray (spec 6.2, 6.3, 6.6; plan D4, D5, D6; owner's answers 3, 4 and 6). Step A saves the
// document in one transaction that also records the filing and any move owed; step B, only after the commit, tries the
// move once.

/** The most pages a split attachment is counted to; more than any PDF Manila is sent. */
const MAX_COUNTED_PAGES = 100_000;

/** The email, and the file a person named in it: an attachment the tray lists, or (`body`) the email itself as a PDF. */
async function emailFile(
  mail: MailConnector,
  ref: MailRef,
  part: string,
  left: () => number,
): Promise<{ m: MailMessage; file: { buffer: Buffer; name: string } }> {
  const m = await viaMailbox(() => mail.open(ref), left());
  if (!m) throw new AppError('NOT_FOUND', EMAIL_MOVED_MESSAGE);
  if (part === 'body') {
    // The email itself is saved only when it has no attachment (spec 6.3); otherwise the attachment is the document.
    if (m.attachments.length) throw new AppError('VALIDATION', EMAIL_ITSELF_HAS_ATTACHMENTS_MESSAGE);
    const pdf = await emailPdf({ from: m.from.address, to: m.to, receivedAt: m.receivedAt, subject: m.subject, text: m.text });
    return { m, file: { buffer: Buffer.from(pdf), name: emailPdfName(m.from.address, m.receivedAt) } };
  }
  const listed = m.attachments.find((a) => a.part === part);
  if (!listed) throw new AppError('NOT_FOUND', ATTACHMENT_NOT_IN_EMAIL_MESSAGE);
  const got = await viaMailbox(() => mail.attachment(m.ref, part), left());
  if (got === 'too_large') throw new AppError('FILE_TOO_LARGE', ATTACHMENT_TOO_LARGE_MESSAGE);
  if (!got) throw new AppError('NOT_FOUND', EMAIL_MOVED_MESSAGE);
  return { m, file: { buffer: got.bytes, name: got.filename || listed.filename } };
}

/** Reads an attachment (or the email itself) as Add document reads a chosen file. Saves nothing; the mailbox is not changed. */
export async function readFromEmail(db: Db, ctx: Ctx, mail: MailConnector, input: { ref: MailRef; part: string }): Promise<Reading> {
  requireFiler(ctx);
  const { file } = await emailFile(mail, input.ref, input.part, mailboxDeadline());
  return readDocument(db, ctx, file.buffer, { source: 'email' });
}

/** How many pages a PDF attachment has, for a part of it; checked in the guard, as making the part is. */
async function pagesOf(buffer: Buffer): Promise<number | null> {
  if (sniffMime(buffer) !== 'application/pdf') return null; // making the part refuses it, with the upload's words
  const counted = await countPdfPages(buffer, MAX_COUNTED_PAGES);
  if ('refused' in counted || counted.pages < 1) throw new AppError('VALIDATION', SPLIT_UNREADABLE_MESSAGE);
  return counted.pages;
}

/**
 * File this (spec 6.2) and Attach to bills (spec 6.3): saves an attachment of an email, or the email itself as a PDF, through
 * the upload path. The email and the bytes are fetched first (a mailbox that cannot be reached saves nothing). Step A, one
 * transaction: the mail-item lock, the already-filed check, the document, the filing and any owed move. Step B, after the
 * commit: the move is tried once, within 10 seconds; one that fails stays owed for the retrier.
 */
export async function fileFromEmail(
  db: Db,
  ctx: Ctx,
  deps: { mail: MailConnector; dataDir: string; limitMs?: number },
  input: FileFromEmailInput,
): Promise<FileFromEmailResult> {
  requireFiler(ctx);
  // One time limit for every mailbox call before the save; the move after the commit has its own.
  const left = mailboxDeadline(deps.limitMs);
  const { ref, part, meta } = input;
  if (part === 'body' && meta.kind !== 'receipt' && meta.kind !== 'misc') throw new AppError('VALIDATION', EMAIL_ITSELF_KINDS_MESSAGE);
  const { m, file } = await emailFile(deps.mail, ref, part, left);
  const target = await moveTarget(db, ctx, deps.mail, m.ref, left);
  const split = meta.split ?? null;
  const splitOf = split ? await pagesOf(file.buffer) : null;

  const email: EmailOrigin = { from: m.from.address.toLowerCase(), subject: auditSubject(m.subject), move: null };
  let item!: MailItemRow;
  let counts!: AttachmentsFiled;
  const saved = await saveUpload(
    db,
    ctx,
    deps.dataDir,
    file,
    meta,
    ({ sha256 }) => ({ source: 'email', email, ...(split ? { splitFrom: { sha256, ...split } } : {}) }),
    {
      // Under the lock, before anything is saved: refuse a second filing of the same attachment (and pages), and decide
      // the owed move, so the document's own audit entry can name it.
      before: async (tx) => {
        await lockMailItem(tx, ctx, m.key);
        // Checked before this email's row is written: only the lock makes the check safe against a filing at the same moment.
        const known = await findMailItem(tx, ctx.orgId, m.key);
        const live = known ? await liveFilings(tx, ctx.orgId, known.id) : [];
        if (live.some((f) => f.part === part && f.splitFirst === (split?.first ?? null) && f.splitLast === (split?.last ?? null))) {
          throw new AppError('EMAIL_ALREADY_FILED', EMAIL_ALREADY_FILED_MESSAGE);
        }
        const mine: LiveFiling = {
          part,
          splitFirst: split?.first ?? null,
          splitLast: split?.last ?? null,
          splitOf,
          type: meta.kind === 'misc' ? 'misc' : meta.kind,
          location: '',
        };
        item = await upsertMailItem(tx, ctx, m);
        const all = [...live, mine];
        counts = attachmentsFiled(m.attachments, all);
        email.move = decideMove(item, all, item.doneAt !== null || counts.filed === counts.total, target);
      },
      after: async (tx, document) => {
        await tx.insert(mailFilings).values({
          organizationId: ctx.orgId,
          mailItemId: item.id,
          part,
          splitFirst: split?.first ?? null,
          splitLast: split?.last ?? null,
          splitOf,
          documentId: document.id,
          createdBy: ctx.user.id,
        });
        if (email.move) await owe(tx, ctx, item.id, email.move, item);
      },
    },
  );
  // Step B: only now, after the commit.
  const moved = email.move ? await runOwedMove(db, deps.mail, ctx.orgId, item.id, { limitMs: MOVE_AFTER_FILING_MS }) : null;
  return { ...saved, email: afterFiling(moved), attachments: counts };
}
