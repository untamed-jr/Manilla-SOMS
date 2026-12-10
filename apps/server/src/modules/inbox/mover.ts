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
/** Where the email is once it is in the target folder, and whether marking it read worked (and if not, why). */
type InTarget = { at: MailRef | null; seen: true } | { at: MailRef | null; seen: false; kind: MailUnavailableKind };
type Outcome = ({ done: 'moved' | 'already' } & InTarget) | { done: 'gone' } | { failed: MailUnavailableKind };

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

/** The next try: after a failure the wait doubles (1, 2, 4 … at most 15 minutes); after a move that worked, in a minute. */
async function retryLater(tx: Tx, item: Owed, now: Date, failed: boolean): Promise<void> {
  const minutes = failed ? Math.min(2 ** item.moveAttempts, LONGEST_WAIT_MINUTES) : 1;
  await tx
    .update(mailItems)
    .set({ moveAttempts: item.moveAttempts + (failed ? 1 : 0), moveNextTryAt: new Date(now.getTime() + minutes * MINUTE) })
    .where(and(eq(mailItems.id, item.id), eq(mailItems.organizationId, item.organizationId)));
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

const kindOf = (e: unknown): MailUnavailableKind => (e instanceof MailUnavailable ? e.kind : 'refused');

/** Marks the email read once it is in the target folder (owner's answer 6). A failure here never undoes the move. */
async function markRead(mail: MailConnector, at: MailRef | null): Promise<InTarget> {
  if (!at) return { at, seen: false, kind: 'refused' };
  try {
    return (await mail.markSeen(at)) ? { at, seen: true } : { at, seen: false, kind: 'refused' };
  } catch (e) {
    return { at, seen: false, kind: kindOf(e) };
  }
}

/**
 * Asks the mailbox, and only about two folders: where the email was filed, then the target. The email is first looked
 * for where Manila last saw it (its folder and uid), checked to be the same email by its key; only if it is not there is
 * it looked for by its key, in those two folders and nowhere else. An email already in the target folder (moved by
 * someone, or left there by a move that broke off half-way) is never copied there again, and nothing is deleted.
 */
async function tryMove(mail: MailConnector, item: Owed, limitMs: number): Promise<Outcome> {
  const key = item.messageKey;
  const same = async (ref: MailRef) => ((await mail.open(ref))?.key === key ? ref : null);
  const stored: MailRef = { folder: item.folder, uidValidity: item.uidValidity, uid: item.uid };
  let moved = false;
  let timer: NodeJS.Timeout | undefined;
  const attempt = (async (): Promise<Outcome> => {
    if (item.folder === item.moveTo) {
      // Filed in the target folder itself, or moved there already and only marking it read is left.
      const there = (await same(stored)) ?? (await mail.find(item.moveTo, key));
      return there ? { done: 'already', ...(await markRead(mail, there)) } : { done: 'gone' };
    }
    const from = (await same(stored)) ?? (await mail.find(item.folder, key));
    const there = await mail.find(item.moveTo, key);
    if (there) return { done: 'already', ...(await markRead(mail, there)) };
    if (!from) return { done: 'gone' };
    if (!(await mail.move(from, item.moveTo))) return { failed: 'refused' }; // gone from there just now: look again next time
    moved = true;
    const at = await mail.find(item.moveTo, key).catch(() => null);
    return { done: 'moved', ...(await markRead(mail, at)) };
  })();
  attempt.catch(() => {});
  try {
    return await Promise.race([
      attempt,
      new Promise<Outcome>((resolve) => {
        // Out of time after the move itself worked: the move is done, only marking it read is left.
        timer = setTimeout(
          () => resolve(moved ? { done: 'moved', at: null, seen: false, kind: 'timeout' } : { failed: 'timeout' }),
          limitMs,
        );
      }),
    ]);
  } catch (e) {
    return { failed: kindOf(e) };
  } finally {
    clearTimeout(timer);
  }
}

/** Records a move the mailbox did although the owed move was cleared meanwhile; nothing is owed after it, so only the audit entry and the row. */
async function recordCompletedMove(tx: Tx, check: Owed, outcome: InTarget): Promise<void> {
  const where = and(eq(mailItems.id, check.id), eq(mailItems.organizationId, check.organizationId));
  await lockMailItem(tx, { orgId: check.organizationId }, check.messageKey);
  const [row] = await tx.select({ id: mailItems.id }).from(mailItems).where(where);
  const by = `after ${check.moveByName} filed it`;
  await recordAudit(tx, asMover(check), {
    action: 'mail.moved',
    entityType: 'mail_item',
    entityId: check.id,
    summary: `${named(check)} moved to ${check.moveTo}${outcome.seen ? ` and was marked as read ${by}` : ` ${by}; it is not marked as read yet`}`,
    before: { folder: check.folder },
    after: { folder: check.moveTo },
  });
  if (row) {
    await tx
      .update(mailItems)
      .set({ folder: check.moveTo, ...(outcome.at ? { uidValidity: outcome.at.uidValidity, uid: outcome.at.uid } : {}) })
      .where(where);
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
      if (!item || item.moveTo !== check.moveTo) {
        // A person's move or delete cleared the owed move while the mailbox was being asked. If the move itself worked, it is
        // still recorded (and the row brought up to date) so the person's entry does not say it went elsewhere.
        if ('done' in outcome && outcome.done === 'moved') await recordCompletedMove(tx, check, outcome);
        return 'none';
      }
      const lead = named(item);
      const by = `after ${item.moveByName} filed it`;
      const now = opts.now ?? new Date();
      if ('failed' in outcome) {
        await retryLater(tx, item, now, true);
        opts.log?.(outcome.failed);
        return 'waiting';
      }
      if (outcome.done === 'gone') {
        await finish(
          tx,
          item,
          'mail.not_done',
          `${lead} was not moved to ${item.moveTo} ${by}: it was moved elsewhere or deleted in the mailbox`,
        );
        return 'stopped';
      }
      const marked = item.folder === item.moveTo; // it was in the target folder already: only marking it read was left
      const where = outcome.done === 'moved' ? `moved to ${item.moveTo}` : marked ? `in ${item.moveTo}` : `was already in ${item.moveTo}`;
      if (outcome.seen) {
        await finish(
          tx,
          item,
          'mail.moved',
          marked ? `${lead} ${where} was marked as read ${by}` : `${lead} ${where} and was marked as read ${by}`,
        );
        return 'moved';
      }
      // The email is in the target folder but not marked read: the move is recorded now, and only the marking is tried again.
      if (!marked) {
        await recordAudit(tx, asMover(item), {
          action: 'mail.moved',
          entityType: 'mail_item',
          entityId: item.id,
          summary: `${lead} ${where} ${by}; it is not marked as read yet`,
          before: { folder: item.folder },
          after: { folder: item.moveTo },
        });
      }
      await tx
        .update(mailItems)
        .set({ folder: item.moveTo, ...(outcome.at ? { uidValidity: outcome.at.uidValidity, uid: outcome.at.uid } : {}) })
        .where(and(eq(mailItems.id, item.id), eq(mailItems.organizationId, orgId)));
      await retryLater(tx, item, now, marked);
      if (marked) opts.log?.(outcome.kind);
      return 'moved';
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
  log?: (kind: MailUnavailableKind | 'error') => void,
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
    for (const { id } of due) {
      // One owed move that fails in Manila itself never holds up the others; it is tried again on the next pass.
      try {
        results.push(await runOwedMove(db, mail, orgId, id, { now, log }));
      } catch {
        log?.('error');
        results.push('waiting');
      }
    }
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
