import { and, asc, eq, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { EMAIL_MOVED_MESSAGE, type EmailAfterFiling, type MailRef } from '@manila/shared';
import type { Db, Tx } from '../../db/client.ts';
import { mailItems } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';
import { requireFiler } from '../documents/service.ts';
import { MailUnavailable, type MailConnector, type MailUnavailableKind } from '../mail/connector.ts';
import { liveFilings, lockMailItem } from './mail-items.ts';
import { viaMailbox } from './service.ts';

// The moves owed after a person's filing (plan D3, D5, D6). Manila never starts a move here: it only finishes one that a
// person's filing created. The mailbox is never called inside a transaction: the owed move is checked under the mail-item
// lock, the mailbox is asked outside it, and the result is recorded under the lock again, with its audit entry.

/** Step B after a filing: one try, within this limit. */
export const MOVE_AFTER_FILING_MS = 10_000;
/** A try by the retrier gives up after this long; it is tried again later. */
const MOVE_LIMIT_MS = 25_000;
const MINUTE = 60_000;
const LONGEST_WAIT_MINUTES = 15;

/**
 * `moved`: the email is in the target folder now (moved, or someone had moved it already). `waiting`: the mailbox did not
 * answer; the move stays owed. `stopped`: the move will never be done (the email went elsewhere, or what was filed from it
 * went to Manila's Trash). `not_due`: its receipt is not attached yet. `none`: no move is owed.
 */
export type OwedMoveResult = 'moved' | 'waiting' | 'stopped' | 'not_due' | 'none';

type Item = typeof mailItems.$inferSelect;
type Owed = Item & { moveTo: string; moveWhen: 'now' | 'attached'; moveBy: string; moveByName: string };
type Outcome = { done: 'moved' | 'already' | 'gone' } | { failed: MailUnavailableKind };

/** Owed moves being tried in this process; one email is never tried twice at once. */
const trying = new Set<string>();
let sweeping = false;

/** The person whose filing asked for the move: the audit entries of its completion carry their name (plan D6). */
const asMover = (item: Owed): Ctx => ({ orgId: item.organizationId, user: { id: item.moveBy, name: item.moveByName, role: 'filer' } });

const named = (item: Item) => `The email from ${item.sender} "${item.subject ?? ''}"`;

async function owedUnderLock(tx: Tx, orgId: string, itemId: string): Promise<Owed | null> {
  const where = and(eq(mailItems.id, itemId), eq(mailItems.organizationId, orgId));
  const [first] = await tx.select({ key: mailItems.messageKey }).from(mailItems).where(where);
  if (!first) return null;
  await lockMailItem(tx, { orgId }, first.key);
  const [item] = await tx.select().from(mailItems).where(where);
  return item?.moveTo ? (item as Owed) : null;
}

const cleared = { moveTo: null, moveWhen: null, moveBy: null, moveByName: null, moveAttempts: 0, moveNextTryAt: null };

async function finish(tx: Tx, item: Owed, action: 'mail.moved' | 'mail.not_done', summary: string): Promise<void> {
  await tx
    .update(mailItems)
    .set(cleared)
    .where(and(eq(mailItems.id, item.id), eq(mailItems.organizationId, item.organizationId)));
  await recordAudit(tx, asMover(item), {
    action,
    entityType: 'mail_item',
    entityId: item.id,
    summary,
    before: { moveTo: item.moveTo, moveWhen: item.moveWhen },
  });
}

/** Asks the mailbox, in exactly two folders: where the email was filed (found: move it, then mark it read), then the target. */
async function tryMove(mail: MailConnector, item: Owed, limitMs: number): Promise<Outcome> {
  let timer: NodeJS.Timeout | undefined;
  const attempt = (async (): Promise<Outcome> => {
    const at = await mail.find(item.folder, item.messageKey);
    if (at) {
      if (!(await mail.move(at, item.moveTo))) return { failed: 'refused' }; // gone from there just now: look again next time
      const moved = await mail.find(item.moveTo, item.messageKey);
      if (moved) await mail.markSeen(moved); // read only once it is filed and moved (owner's answer 6)
      return { done: 'moved' };
    }
    return { done: (await mail.find(item.moveTo, item.messageKey)) ? 'already' : 'gone' };
  })();
  attempt.catch(() => {});
  try {
    return await Promise.race([
      attempt,
      new Promise<Outcome>((resolve) => {
        timer = setTimeout(() => resolve({ failed: 'timeout' }), limitMs);
      }),
    ]);
  } catch (e) {
    return { failed: e instanceof MailUnavailable ? e.kind : 'refused' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Tries one owed move now, whether or not it is due. `now` decides the next try after a failure; `log` gets only the
 * failure's kind (never a subject, sender or anything from the mailbox).
 */
export async function runOwedMove(
  db: Db,
  mail: MailConnector,
  orgId: string,
  itemId: string,
  opts: { limitMs?: number; now?: Date; log?: (kind: MailUnavailableKind) => void } = {},
): Promise<OwedMoveResult> {
  if (trying.has(itemId)) return 'waiting';
  trying.add(itemId);
  try {
    // 1. Under the lock: is the move still owed, and does its condition hold?
    const check = await db.transaction(async (tx): Promise<OwedMoveResult | Owed> => {
      const item = await owedUnderLock(tx, orgId, itemId);
      if (!item) return 'none';
      const live = await liveFilings(tx, orgId, item.id);
      if (!live.length) {
        const why = item.moveWhen === 'attached' ? 'its receipt was moved to the Trash' : 'what was filed from it was moved to the Trash';
        await finish(tx, item, 'mail.not_done', `${named(item)} was not moved to ${item.moveTo} after ${item.moveByName} filed it: ${why}`);
        return 'stopped';
      }
      if (item.moveWhen === 'attached' && live.some((f) => f.type === 'receipt' && f.location !== 'bundle')) return 'not_due';
      return item;
    });
    if (typeof check === 'string') return check;

    // 2. The mailbox, outside any transaction.
    const outcome = await tryMove(mail, check, opts.limitMs ?? MOVE_LIMIT_MS);

    // 3. Under the lock again: record what happened, if the same move is still owed.
    return await db.transaction(async (tx): Promise<OwedMoveResult> => {
      const item = await owedUnderLock(tx, orgId, itemId);
      if (!item || item.moveTo !== check.moveTo) return 'none';
      const lead = `${named(item)}`;
      if ('done' in outcome) {
        if (outcome.done === 'gone') {
          await finish(
            tx,
            item,
            'mail.not_done',
            `${lead} was not moved to ${item.moveTo} after ${item.moveByName} filed it: it was moved elsewhere or deleted in the mailbox`,
          );
          return 'stopped';
        }
        const how = outcome.done === 'moved' ? 'moved to' : 'was already in';
        await finish(tx, item, 'mail.moved', `${lead} ${how} ${item.moveTo} after ${item.moveByName} filed it`);
        return 'moved';
      }
      const wait = Math.min(2 ** item.moveAttempts, LONGEST_WAIT_MINUTES) * MINUTE;
      await tx
        .update(mailItems)
        .set({ moveAttempts: item.moveAttempts + 1, moveNextTryAt: new Date((opts.now ?? new Date()).getTime() + wait) })
        .where(and(eq(mailItems.id, item.id), eq(mailItems.organizationId, orgId)));
      opts.log?.(outcome.failed);
      return 'waiting';
    });
  } finally {
    trying.delete(itemId);
  }
}

/** The retrier: every owed move of this organization that is due, one at a time. A second call while one runs does nothing. */
export async function runOwedMoves(
  db: Db,
  mail: MailConnector,
  orgId: string,
  now: Date = new Date(),
  log?: (kind: MailUnavailableKind) => void,
): Promise<OwedMoveResult[]> {
  if (sweeping) return [];
  sweeping = true;
  try {
    const due = await db
      .select({ id: mailItems.id })
      .from(mailItems)
      .where(
        and(
          eq(mailItems.organizationId, orgId),
          isNotNull(mailItems.moveTo),
          or(isNull(mailItems.moveNextTryAt), lte(mailItems.moveNextTryAt, now)),
        ),
      )
      .orderBy(asc(mailItems.createdAt));
    const results: OwedMoveResult[] = [];
    for (const { id } of due) results.push(await runOwedMove(db, mail, orgId, id, { now, log }));
    return results;
  } finally {
    sweeping = false;
  }
}

/**
 * A person asks for an email's owed move now, as after attaching its receipt (spec 6.3 step 4). Only a move a filing
 * already owes is done; none is started here.
 */
export async function moveNow(db: Db, ctx: Ctx, mail: MailConnector, ref: MailRef): Promise<EmailAfterFiling> {
  requireFiler(ctx);
  const m = await viaMailbox(() => mail.open(ref));
  if (!m) throw new AppError('NOT_FOUND', EMAIL_MOVED_MESSAGE);
  const [item] = await db
    .select({ id: mailItems.id })
    .from(mailItems)
    .where(and(eq(mailItems.organizationId, ctx.orgId), eq(mailItems.messageKey, m.key), isNotNull(mailItems.moveTo)));
  return afterFiling(item ? await runOwedMove(db, mail, ctx.orgId, item.id, { limitMs: MOVE_AFTER_FILING_MS }) : null);
}

/** What the screen is told about the email after a filing, "Done with this email" or a move asked for now. */
export function afterFiling(result: OwedMoveResult | null): EmailAfterFiling {
  return result === 'moved' ? 'moved' : result === 'waiting' ? 'waiting_to_move' : 'stays';
}
