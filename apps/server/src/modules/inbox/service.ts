import { and, eq, inArray, ne } from 'drizzle-orm';
import {
  ATTACHMENT_TOO_LARGE_MESSAGE,
  EMAIL_MOVED_MESSAGE,
  INBOX_PAGE_SIZE,
  MAILBOX_INCOMPLETE_MESSAGE,
  MAILBOX_NOT_SET_UP_MESSAGE,
  MAILBOX_UNAVAILABLE_MESSAGE,
  type InboxStatus,
  type MailFolder,
  type MailLabel,
  type MailRef,
  type TrayEmail,
  type TrayEmailOpen,
} from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { documents, mailFilings, mailItems } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { getSetting } from '../settings/service.ts';
import { loadSenderHints } from '../classifier/hints.ts';
import { requireFiler } from '../documents/service.ts';
import { sniffMime, type StoredMime } from '../files/sniff.ts';
import { MailUnavailable, type MailConnector, type MailMessage, type MailSummary } from '../mail/connector.ts';
import { cleanEmailHtml, pictureMime } from './html.ts';
import { manilaLabel, setLabel, shownLabel } from './labels.ts';
import { partFiled } from './mail-items.ts';

/** The mailbox of this installation: the connector (null when it is not set up), its address, and whether its settings are incomplete. */
export type MailSetup = { connector: MailConnector | null; address?: string | null; incomplete?: boolean };

/** No tray request waits longer than this for the mailbox (the connector's own limits add up to more). */
export const MAILBOX_LIMIT_MS = 25_000;
const INLINE_PICTURE_MAX = 2 * 1024 * 1024;
const INLINE_PICTURES_MAX = 20;

/** Runs a mailbox call; any mailbox failure or a call that takes too long becomes the one MAILBOX_UNAVAILABLE answer. */
export async function viaMailbox<T>(job: () => Promise<T>, ms = MAILBOX_LIMIT_MS): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const running = job();
  running.catch(() => {}); // a late failure after the time limit must not become an unhandled rejection
  try {
    return await Promise.race([
      running,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new MailUnavailable('timeout')), ms);
      }),
    ]);
  } catch (e) {
    if (e instanceof MailUnavailable) throw new AppError('MAILBOX_UNAVAILABLE', MAILBOX_UNAVAILABLE_MESSAGE);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** One time limit for every mailbox call of one request: each call gets what is left of it (at least a moment). */
export function mailboxDeadline(limitMs = MAILBOX_LIMIT_MS): () => number {
  const started = Date.now();
  return () => Math.max(1, limitMs - (Date.now() - started));
}

export function connectorOf(setup: MailSetup): MailConnector {
  if (setup.connector) return setup.connector;
  throw new AppError('MAILBOX_UNAVAILABLE', setup.incomplete ? MAILBOX_INCOMPLETE_MESSAGE : MAILBOX_NOT_SET_UP_MESSAGE);
}

export async function inboxStatus(db: Db, ctx: Ctx, setup: MailSetup): Promise<InboxStatus> {
  // Only an Admin is told the mailbox's own address; a Filer gets null (the Filer needs the rehab address and filed folder, not this).
  const address = ctx.user.role === 'admin' ? (setup.address ?? null) : null;
  const rehabAddress = await getSetting<string | null>(db, ctx, 'rehab_forward_address', null);
  const filedFolder = await getSetting<string>(db, ctx, 'mail_filed_folder', 'RECEIVED');
  const base = { address, rehabAddress, filedFolder };
  if (!setup.connector)
    return { state: 'not_set_up', ...base, message: setup.incomplete ? MAILBOX_INCOMPLETE_MESSAGE : MAILBOX_NOT_SET_UP_MESSAGE };
  try {
    await viaMailbox(() => setup.connector!.folders());
    return { state: 'ok', ...base, message: null };
  } catch (e) {
    if (e instanceof AppError) return { state: 'unreachable', ...base, message: MAILBOX_UNAVAILABLE_MESSAGE };
    throw e;
  }
}

export function listFolders(setup: MailSetup): Promise<MailFolder[]> {
  const mail = connectorOf(setup);
  return viaMailbox(() => mail.folders());
}

/** What Manila remembers about these emails (this organization only), laid over what the mailbox says. */
async function trayEmails(db: Db, ctx: Ctx, messages: MailSummary[]): Promise<TrayEmail[]> {
  const keys = [...new Set(messages.map((m) => m.key))];
  const rows = keys.length
    ? await db
        .select({
          key: mailItems.messageKey,
          label: mailItems.label,
          moveWhen: mailItems.moveWhen,
          doneAt: mailItems.doneAt,
          part: mailFilings.part,
          first: mailFilings.splitFirst,
          last: mailFilings.splitLast,
          of: mailFilings.splitOf,
          documentId: documents.id,
        })
        .from(mailItems)
        .leftJoin(mailFilings, and(eq(mailFilings.mailItemId, mailItems.id), eq(mailFilings.organizationId, ctx.orgId)))
        // A filing counts while its document is not in Manila's Trash (spec 6.6, plan D5).
        .leftJoin(
          documents,
          and(eq(documents.id, mailFilings.documentId), eq(documents.organizationId, ctx.orgId), ne(documents.location, 'trash')),
        )
        .where(and(eq(mailItems.organizationId, ctx.orgId), inArray(mailItems.messageKey, keys)))
    : [];
  const hints = await loadSenderHints(
    db,
    ctx,
    messages.map((m) => m.from.address),
  );
  return messages.map((m): TrayEmail => {
    const mine = rows.filter((r) => r.key === m.key);
    const live = mine.filter((r) => r.documentId !== null && r.part !== null);
    const shown = shownLabel(m, mine[0]?.label ?? null, hints);
    const owed = mine[0]?.moveWhen ?? null;
    return {
      ref: m.ref,
      key: m.key,
      from: m.from,
      subject: m.subject,
      receivedAt: m.receivedAt,
      seen: m.seen,
      bulk: m.bulk,
      preview: m.preview,
      attachments: m.attachments,
      ...shown,
      state: !live.length ? 'new' : owed === 'now' ? 'waiting_to_move' : owed === 'attached' ? 'receipt_waiting' : 'filed',
      done: (mine[0]?.doneAt ?? null) !== null,
      filedAttachments: [...new Set(live.map((r) => r.part!))].filter((p) =>
        partFiled(live.filter((r) => r.part === p).map((r) => ({ splitFirst: r.first, splitLast: r.last, splitOf: r.of }))),
      ),
      filedParts: live.map((r) => ({
        part: r.part!,
        split: r.first !== null && r.last !== null ? { first: r.first, last: r.last } : null,
      })),
    };
  });
}

export async function listEmails(
  db: Db,
  ctx: Ctx,
  setup: MailSetup,
  input: { folder: string; page: number; search?: string },
): Promise<{ total: number; page: number; pageSize: number; emails: TrayEmail[] }> {
  const mail = connectorOf(setup);
  const { total, messages } = await viaMailbox(() =>
    mail.list(input.folder, { offset: (input.page - 1) * INBOX_PAGE_SIZE, limit: INBOX_PAGE_SIZE, search: input.search }),
  );
  return { total, page: input.page, pageSize: INBOX_PAGE_SIZE, emails: await trayEmails(db, ctx, messages) };
}

/**
 * The pictures attached inside the email that its HTML uses, as data: addresses. Only real pictures, size-limited:
 * the size comes from the email's structure (nothing over the limit is downloaded), and all wanted pictures are read in one mailbox call.
 */
async function inlinePictures(mail: MailConnector, m: MailMessage, html: string, ms: number): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const lower = html.toLowerCase();
  const wanted = m.inline
    .filter((i) => i.size <= INLINE_PICTURE_MAX && lower.includes(`cid:${i.cid.toLowerCase()}`))
    .slice(0, INLINE_PICTURES_MAX);
  if (!wanted.length) return out;
  const got = await viaMailbox(
    () =>
      mail.attachments(
        m.ref,
        wanted.map((i) => i.part),
        INLINE_PICTURE_MAX,
      ),
    ms,
  );
  for (const i of wanted) {
    const part = got.get(i.part);
    if (!part || part === 'too_large' || part.bytes.length > INLINE_PICTURE_MAX) continue;
    const mime = pictureMime(part.bytes);
    if (mime) out.set(i.cid.toLowerCase(), `data:${mime};base64,${part.bytes.toString('base64')}`);
  }
  return out;
}

/** `limitMs` is one limit for the whole request (opening the email and reading its pictures together). */
export async function openEmail(db: Db, ctx: Ctx, setup: MailSetup, ref: MailRef, limitMs = MAILBOX_LIMIT_MS): Promise<TrayEmailOpen> {
  const mail = connectorOf(setup);
  const started = Date.now();
  const m = await viaMailbox(() => mail.open(ref), limitMs);
  if (!m) throw new AppError('NOT_FOUND', EMAIL_MOVED_MESSAGE);
  const [tray] = await trayEmails(db, ctx, [m]);
  const left = Math.max(1, limitMs - (Date.now() - started));
  const html = m.html ? cleanEmailHtml(m.html, { inline: await inlinePictures(mail, m, m.html, left) }) : null;
  return { ...tray!, text: m.text, textCut: m.textCut, html };
}

/** An attachment's bytes and how it may be served: inline only for the file types Manila stores (found from the bytes), else a download. */
export async function openAttachment(
  setup: MailSetup,
  ref: MailRef,
  part: string,
): Promise<{ bytes: Buffer; filename: string; inline: StoredMime | null }> {
  const mail = connectorOf(setup);
  const got = await viaMailbox(() => mail.attachment(ref, part));
  if (got === 'too_large') throw new AppError('FILE_TOO_LARGE', ATTACHMENT_TOO_LARGE_MESSAGE);
  if (!got) throw new AppError('NOT_FOUND', EMAIL_MOVED_MESSAGE);
  return { bytes: got.bytes, filename: Array.from(got.filename).slice(0, 200).join('') || 'attachment', inline: sniffMime(got.bytes) };
}

/** A person changes an email's label. The server reads the email itself for its key, sender and what Manila says; the screen sends only the label. */
export async function labelEmail(db: Db, ctx: Ctx, setup: MailSetup, ref: MailRef, label: MailLabel): Promise<TrayEmail> {
  requireFiler(ctx);
  const mail = connectorOf(setup);
  const m = await viaMailbox(() => mail.open(ref));
  if (!m) throw new AppError('NOT_FOUND', EMAIL_MOVED_MESSAGE);
  await db.transaction((tx) =>
    setLabel(tx, ctx, { ref: m.ref, key: m.key, sender: m.from.address, subject: m.subject, manilaLabel: manilaLabel(m), label }),
  );
  return (await trayEmails(db, ctx, [m]))[0]!;
}
