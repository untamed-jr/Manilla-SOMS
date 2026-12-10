import { and, eq, ne, sql } from 'drizzle-orm';
import type { AttachmentsFiled, DocumentType, MailRef } from '@manila/shared';
import type { Db, Tx } from '../../db/client.ts';
import { documents, mailFilings, mailItems } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import type { EmailOrigin } from '../documents/service.ts';
import type { MailConnector, MailMessage } from '../mail/connector.ts';
import { getSetting } from '../settings/service.ts';
import { viaMailbox } from './service.ts';

// What Manila keeps about an email it filed from (plan D5): its row, the lock that makes everything done to one email
// take turns, which of its attachments are filed, and the move a filing owes. "Filed" means a live document: one in
// Manila's Trash frees its attachment to be filed again.

/** Audit entries name an email by sender and subject only, the subject cut to this many characters (plan D6). */
export const SUBJECT_IN_AUDIT = 80;
export const auditSubject = (subject: string) => Array.from(subject).slice(0, SUBJECT_IN_AUDIT).join('');

/**
 * Makes everything done to one email take turns, held until the transaction ends: filing, "Done with this email" and
 * finishing an owed move. First in the lock order, before the upload-key and content locks.
 */
export async function lockMailItem(tx: Tx, ctx: Pick<Ctx, 'orgId'>, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`mail-item:${ctx.orgId}:${key}`}, 0))`);
}

export type MailItemRow = typeof mailItems.$inferSelect;

/** This email's row, if Manila has one. */
export async function findMailItem(tx: Tx | Db, orgId: string, key: string): Promise<MailItemRow | undefined> {
  const [row] = await tx
    .select()
    .from(mailItems)
    .where(and(eq(mailItems.organizationId, orgId), eq(mailItems.messageKey, key)));
  return row;
}

/** This email's row, made or brought up to date with where the email is now. A person's label and any owed move stay. */
export async function upsertMailItem(tx: Tx, ctx: Ctx, m: MailMessage): Promise<MailItemRow> {
  const at = {
    sender: m.from.address.toLowerCase(),
    subject: auditSubject(m.subject),
    folder: m.ref.folder,
    uidValidity: m.ref.uidValidity,
    uid: m.ref.uid,
  };
  const [row] = await tx
    .insert(mailItems)
    .values({ organizationId: ctx.orgId, messageKey: m.key, ...at })
    .onConflictDoUpdate({ target: [mailItems.organizationId, mailItems.messageKey], set: at })
    .returning();
  return row!;
}

/** One filing of a document that is not in Manila's Trash: which part, which pages of it, and what the document is now. */
export type LiveFiling = {
  part: string;
  splitFirst: number | null;
  splitLast: number | null;
  splitOf: number | null;
  type: DocumentType;
  location: string;
};

export async function liveFilings(tx: Tx | Db, orgId: string, itemId: string): Promise<LiveFiling[]> {
  return tx
    .select({
      part: mailFilings.part,
      splitFirst: mailFilings.splitFirst,
      splitLast: mailFilings.splitLast,
      splitOf: mailFilings.splitOf,
      type: documents.type,
      location: documents.location,
    })
    .from(mailFilings)
    .innerJoin(
      documents,
      and(eq(documents.id, mailFilings.documentId), eq(documents.organizationId, orgId), ne(documents.location, 'trash')),
    )
    .where(and(eq(mailFilings.organizationId, orgId), eq(mailFilings.mailItemId, itemId)));
}

/** Every page of the part is filed: as one document, or as parts that together cover page 1 to its last page. */
export function partFiled(filings: Pick<LiveFiling, 'splitFirst' | 'splitLast' | 'splitOf'>[]): boolean {
  if (filings.some((f) => f.splitFirst === null)) return true;
  const ranges = filings.map((f) => ({ first: f.splitFirst!, last: f.splitLast!, of: f.splitOf! })).sort((a, b) => a.first - b.first);
  const pages = Math.max(...ranges.map((r) => r.of));
  let covered = 0;
  for (const r of ranges) {
    if (r.first > covered + 1) return false;
    covered = Math.max(covered, r.last);
  }
  return ranges.length > 0 && covered >= pages;
}

/**
 * How many of the email's attachments are filed (owner's answer 3: every attachment the tray lists counts). An email
 * with no attachment counts as one: the email itself, saved as a PDF.
 */
export function attachmentsFiled(attachments: { part: string }[], filings: LiveFiling[]): AttachmentsFiled {
  const parts = attachments.length ? attachments.map((a) => a.part) : ['body'];
  return { filed: parts.filter((p) => partFiled(filings.filter((f) => f.part === p))).length, total: parts.length };
}

export type OwedMove = NonNullable<EmailOrigin['move']>;

/**
 * The move a filing (or "Done with this email") owes, decided under the mail-item lock. A move already owed stays, and
 * becomes `now` once the email gave anything but receipts ("now" wins). Otherwise a move is owed only to an existing
 * target folder the email is not in, with auto-move on (`target` is null otherwise), and only once every attachment is
 * filed or the person is done with the email. A receipt alone waits until it is attached (owner's answer 4).
 */
export function decideMove(
  item: Pick<MailItemRow, 'moveTo' | 'moveWhen'>,
  filings: LiveFiling[],
  ready: boolean,
  target: string | null,
): OwedMove | null {
  const when = filings.some((f) => f.type !== 'receipt') ? 'now' : 'attached';
  if (item.moveTo) return { to: item.moveTo, when: item.moveWhen === 'now' ? 'now' : when };
  if (!target || !ready || filings.length === 0) return null;
  return { to: target, when };
}

/** Records the owed move on the email's row, under the name of the person whose filing asked for it. */
export async function owe(
  tx: Tx,
  ctx: Ctx,
  itemId: string,
  move: OwedMove,
  already: Pick<MailItemRow, 'moveTo' | 'moveWhen'>,
): Promise<void> {
  if (already.moveTo === move.to && already.moveWhen === move.when) return;
  const fresh = already.moveTo === null ? { moveBy: ctx.user.id, moveByName: ctx.user.name, moveAttempts: 0, moveNextTryAt: null } : {};
  await tx
    .update(mailItems)
    .set({ moveTo: move.to, moveWhen: move.when, ...fresh })
    .where(and(eq(mailItems.id, itemId), eq(mailItems.organizationId, ctx.orgId)));
}

/**
 * The folder a filed email moves to, or null when it will not move: auto-move is off, the email is already there, or the
 * mailbox has no such folder (Manila never makes a mail folder). Asked before the transaction: no mailbox call is made inside one.
 */
export async function moveTarget(db: Db, ctx: Ctx, mail: MailConnector, from: MailRef, left: () => number): Promise<string | null> {
  if (!(await getSetting<boolean>(db, ctx, 'mail_auto_move', true))) return null;
  const folder = await getSetting<string>(db, ctx, 'mail_filed_folder', 'RECEIVED');
  if (from.folder === folder) return null;
  const folders = await viaMailbox(() => mail.folders(), left());
  return folders.some((f) => f.path === folder) ? folder : null;
}
