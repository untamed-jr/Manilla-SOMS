import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { EMAIL_MOVED_MESSAGE } from '@manila/shared';
import { documents, mailItems } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { MailUnavailable } from '../mail/connector.ts';
import type { FakeMailbox } from '../mail/test/fake-mailbox.ts';
import { moveNow, runOwedMove, runOwedMoves } from './mover.ts';
import { allDocuments, allItems, audits, fileFrom, inv, pdf, rcpt, SLOW, trayMailbox, whereIs } from './test/tray.ts';

// The owed-move retrier's edges: who may ask, what happens when the mailbox is slow or says no, when the owed move changes
// while the mailbox is being asked, and that one email (or one sweep) is never worked on twice at once.

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
let t: T;
let fake: FakeMailbox;
let filer: Who;

beforeEach(async () => {
  fake = trayMailbox();
  t = await createTestApp({ mail: { connector: fake, address: 'accounting@example.com' } });
  filer = await t.as('filer');
}, SLOW);
afterEach(async () => {
  vi.restoreAllMocks();
  await t.close();
});

const MINUTE = 60_000;
const NOW = new Date('2030-01-01T00:00:00Z');
const NAMED = 'The email from billing@cedar-ridge.example "Invoice 2044"';

/** Files the invoice of a new email while the mailbox refuses the move once, so the move is owed. */
async function owedMove(subject = 'Invoice 2044') {
  const ref = fake.addEmail('INBOX', {
    from: 'billing@cedar-ridge.example',
    subject,
    attachments: [{ filename: 'Invoice.pdf', mime: 'application/pdf', bytes: await pdf() }],
  });
  fake.failNextMove = true;
  const res = await fileFrom(filer, ref, '2', inv({ invoiceNumber: subject }));
  expect(res.json().email).toBe('waiting_to_move');
  const item = (await allItems(t.db)).find((i) => i.subject === subject)!;
  return { ref, item };
}

/** Holds the first call of a mailbox method until `release()`; `reached` says the call has begun. */
function hold<K extends 'move' | 'markSeen' | 'find'>(method: K, answer?: boolean) {
  let release!: () => void;
  let begun!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const reached = new Promise<void>((r) => (begun = r));
  const real = (fake[method] as (...a: never[]) => Promise<unknown>).bind(fake);
  vi.spyOn(fake, method).mockImplementationOnce((async (...a: never[]) => {
    begun();
    await gate;
    return answer === undefined ? real(...a) : answer;
  }) as never);
  return { release, reached };
}

const clearOwed = (id: string) =>
  t.db.update(mailItems).set({ moveTo: null, moveWhen: null, moveBy: null, moveByName: null }).where(eq(mailItems.id, id));

describe('asking for an owed move now', () => {
  it(
    'is refused for a Viewer before the mailbox is asked',
    async () => {
      const { ref } = await owedMove();
      const viewer = await t.as('viewer');
      const open = vi.spyOn(fake, 'open');
      await expect(moveNow(t.db, viewer.ctx, fake, ref)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect(open).not.toHaveBeenCalled();
      expect((await allItems(t.db))[0]!.moveTo).toBe('RECEIVED');
    },
    SLOW,
  );

  it(
    'says the email moved when the reference is stale, and only does a move that is owed',
    async () => {
      const { ref } = await owedMove();
      const stale = { ...ref, uidValidity: '99' };
      await expect(moveNow(t.db, filer.ctx, fake, stale)).rejects.toMatchObject({ code: 'NOT_FOUND', message: EMAIL_MOVED_MESSAGE });
      const plain = fake.addEmail('INBOX', { from: 'a@x.example', subject: 'Plain' });
      expect(await moveNow(t.db, filer.ctx, fake, plain)).toBe('stays');
      expect(await whereIs(fake, 'Plain')).toEqual([expect.objectContaining({ folder: 'INBOX' })]);
      expect(await moveNow(t.db, filer.ctx, fake, ref)).toBe('moved');
      expect(await whereIs(fake, 'Invoice 2044')).toEqual([expect.objectContaining({ folder: 'RECEIVED', seen: true })]);
    },
    SLOW,
  );
});

describe('one owed move, as it is found under the lock', () => {
  it(
    'does nothing for an email Manila has no row for, for another organization, or for one with no move owed',
    async () => {
      const { item } = await owedMove();
      const find = vi.spyOn(fake, 'find');
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, '00000000-0000-4000-8000-0000000000aa')).toBe('none');
      expect(await runOwedMove(t.db, fake, '00000000-0000-4000-8000-000000000002', item.id)).toBe('none');
      await clearOwed(item.id);
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id)).toBe('none');
      expect(find).not.toHaveBeenCalled();
    },
    SLOW,
  );

  it(
    'keeps a receipt waiting until every receipt filed from the email is attached to a bill, then moves it',
    async () => {
      const ref = fake.addEmail('INBOX', {
        from: 'receipts@harbor-mobility.example',
        subject: 'Two receipts',
        attachments: [
          { filename: 'A.pdf', mime: 'application/pdf', bytes: await pdf() },
          { filename: 'B.pdf', mime: 'application/pdf', bytes: await pdf() },
        ],
      });
      await fileFrom(filer, ref, '2', rcpt({ vendorName: 'Harbor Mobility' }));
      await fileFrom(filer, ref, '3', rcpt({ vendorName: 'Harbor Mobility', paymentDate: '2027-01-21' }));
      const [item] = await allItems(t.db);
      expect(item).toMatchObject({ moveTo: 'RECEIVED', moveWhen: 'attached' });
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item!.id)).toBe('not_due');
      const [first, second] = await allDocuments(t.db);
      await t.db.update(documents).set({ location: 'bundle' }).where(eq(documents.id, first!.id));
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item!.id)).toBe('not_due');
      expect(await whereIs(fake, 'Two receipts')).toEqual([expect.objectContaining({ folder: 'INBOX', seen: false })]);
      await t.db.update(documents).set({ location: 'bundle' }).where(eq(documents.id, second!.id));
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item!.id)).toBe('moved');
      expect(await whereIs(fake, 'Two receipts')).toEqual([expect.objectContaining({ folder: 'RECEIVED', seen: true })]);
    },
    SLOW,
  );
});

describe('an email already in the target folder', () => {
  it(
    "is found by its key when its stored place is out of date, marked read and not copied; the audit entry is the person's",
    async () => {
      const { ref, item } = await owedMove();
      await fake.move(ref, 'RECEIVED');
      const [there] = await whereIs(fake, 'Invoice 2044');
      await t.db
        .update(mailItems)
        .set({ folder: 'RECEIVED', uid: 9999, uidValidity: there!.ref.uidValidity })
        .where(eq(mailItems.id, item.id));
      const move = vi.spyOn(fake, 'move');
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id)).toBe('moved');
      expect(move).not.toHaveBeenCalled();
      expect(await whereIs(fake, 'Invoice 2044')).toEqual([expect.objectContaining({ folder: 'RECEIVED', seen: true })]);
      const [moved] = await audits(t.db, 'mail.moved');
      expect(moved).toMatchObject({
        entityType: 'mail_item',
        entityId: item.id,
        userId: filer.ctx.user.id,
        userName: 'Test filer 1',
        before: { moveTo: 'RECEIVED', moveWhen: 'now' },
      });
      expect(moved!.summary).toBe(`${NAMED} in RECEIVED was marked as read after Test filer 1 filed it`);
      expect((await allItems(t.db))[0]).toMatchObject({ moveTo: null, moveWhen: null, moveBy: null, moveByName: null, moveAttempts: 0 });
    },
    SLOW,
  );

  it(
    'stops when an email filed in the target folder is gone from it',
    async () => {
      const { ref, item } = await owedMove();
      await fake.move(ref, 'RECEIVED');
      const [there] = await whereIs(fake, 'Invoice 2044');
      await fake.remove(there!.ref, { permanently: true });
      await t.db.update(mailItems).set({ folder: 'RECEIVED' }).where(eq(mailItems.id, item.id));
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id)).toBe('stopped');
      const [stopped] = await audits(t.db, 'mail.not_done');
      expect(stopped).toMatchObject({
        entityType: 'mail_item',
        entityId: item.id,
        userName: 'Test filer 1',
        before: { moveTo: 'RECEIVED', moveWhen: 'now' },
      });
      expect(stopped!.summary).toBe(
        `${NAMED} was not moved to RECEIVED after Test filer 1 filed it: it was moved elsewhere or deleted in the mailbox`,
      );
      expect((await allItems(t.db))[0]!.moveTo).toBeNull();
    },
    SLOW,
  );
});

describe('when the mailbox does not do what is asked', () => {
  it(
    'keeps the move owed, doubling the wait, when the mailbox says the email is not there any more',
    async () => {
      const { item } = await owedMove();
      vi.spyOn(fake, 'move').mockResolvedValueOnce(false);
      const logged: string[] = [];
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id, { now: NOW, log: (k) => logged.push(k) })).toBe('waiting');
      expect(logged).toEqual(['refused']);
      const [row] = await allItems(t.db);
      expect(row).toMatchObject({ moveTo: 'RECEIVED', moveAttempts: 2 });
      expect(row!.moveNextTryAt).toEqual(new Date(NOW.getTime() + 2 * MINUTE));
      expect(await audits(t.db, 'mail.moved')).toEqual([]);
    },
    SLOW,
  );

  it(
    'records the move at once when only marking read fails, tries only the marking again, and logs why only once it is the marking alone',
    async () => {
      const { item } = await owedMove();
      vi.spyOn(fake, 'markSeen').mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('odd')).mockResolvedValue(true);
      const logged: string[] = [];
      const log = (k: string) => logged.push(k);
      // The move works; marking read is refused.
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id, { now: NOW, log })).toBe('moved');
      expect(logged).toEqual([]);
      let [row] = await allItems(t.db);
      expect(row).toMatchObject({ moveTo: 'RECEIVED', folder: 'RECEIVED', moveAttempts: 1 });
      expect(row!.moveNextTryAt).toEqual(new Date(NOW.getTime() + MINUTE));
      const [there] = await whereIs(fake, 'Invoice 2044');
      expect(row).toMatchObject({ uid: there!.ref.uid, uidValidity: there!.ref.uidValidity });
      const [moved] = await audits(t.db, 'mail.moved');
      expect(moved).toMatchObject({
        entityType: 'mail_item',
        entityId: item.id,
        userName: 'Test filer 1',
        before: { folder: 'INBOX' },
        after: { folder: 'RECEIVED' },
      });
      expect(moved!.summary).toBe(`${NAMED} moved to RECEIVED after Test filer 1 filed it; it is not marked as read yet`);
      // Only the marking is tried again, and it fails again for a reason that is not the mailbox's.
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id, { now: NOW, log })).toBe('moved');
      expect(logged).toEqual(['refused']);
      [row] = await allItems(t.db);
      expect(row).toMatchObject({ moveTo: 'RECEIVED', moveAttempts: 2 });
      expect(await audits(t.db, 'mail.moved')).toHaveLength(1);
      // Then it works.
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id, { now: NOW, log })).toBe('moved');
      expect((await allItems(t.db))[0]!.moveTo).toBeNull();
    },
    SLOW,
  );

  it(
    'records the move, without marking read, when the moved email cannot be found again',
    async () => {
      const { item } = await owedMove();
      const markSeen = vi.spyOn(fake, 'markSeen');
      const real = fake.find.bind(fake);
      let calls = 0;
      vi.spyOn(fake, 'find').mockImplementation(async (folder, key) => {
        if (folder === 'RECEIVED' && ++calls === 2) throw new MailUnavailable('timeout');
        return real(folder, key);
      });
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id, { now: NOW })).toBe('moved');
      expect(markSeen).not.toHaveBeenCalled();
      const [row] = await allItems(t.db);
      expect(row).toMatchObject({ moveTo: 'RECEIVED', folder: 'RECEIVED', uid: item.uid, uidValidity: item.uidValidity });
      expect((await audits(t.db, 'mail.moved'))[0]!.summary).toBe(
        `${NAMED} moved to RECEIVED after Test filer 1 filed it; it is not marked as read yet`,
      );
    },
    SLOW,
  );

  it(
    'gives up waiting for a mailbox that is too slow, and logs it as a timeout; the move stays owed',
    async () => {
      const { item } = await owedMove();
      const real = fake.move.bind(fake);
      vi.spyOn(fake, 'move').mockImplementationOnce(async (...a) => {
        await new Promise((r) => setTimeout(r, 300));
        return real(...a);
      });
      const logged: string[] = [];
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id, { now: NOW, limitMs: 30, log: (k) => logged.push(k) })).toBe('waiting');
      expect(logged).toEqual(['timeout']);
      expect((await allItems(t.db))[0]).toMatchObject({ moveTo: 'RECEIVED', moveAttempts: 2 });
      await new Promise((r) => setTimeout(r, 400)); // the slow move finishes by itself
    },
    SLOW,
  );

  it(
    'counts a move that worked just as time ran out as done, and waits only to mark it read; the default time is long enough for a slow move',
    async () => {
      const { item } = await owedMove();
      const real = fake.markSeen.bind(fake);
      vi.spyOn(fake, 'markSeen').mockImplementationOnce(async (ref) => {
        await new Promise((r) => setTimeout(r, 300));
        return real(ref);
      });
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id, { now: NOW, limitMs: 60 })).toBe('moved');
      const [row] = await allItems(t.db);
      expect(row).toMatchObject({ moveTo: 'RECEIVED', folder: 'RECEIVED', moveAttempts: 1, uid: item.uid });
      expect((await audits(t.db, 'mail.moved'))[0]!.summary).toBe(
        `${NAMED} moved to RECEIVED after Test filer 1 filed it; it is not marked as read yet`,
      );
      await new Promise((r) => setTimeout(r, 400));

      // Without a limit given, a mailbox that takes a moment is still waited for.
      const second = await owedMove('Invoice 2045');
      const realMove = fake.move.bind(fake);
      vi.spyOn(fake, 'move').mockImplementationOnce(async (...a) => {
        await new Promise((r) => setTimeout(r, 80));
        return realMove(...a);
      });
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, second.item.id)).toBe('moved');
    },
    SLOW,
  );
});

describe('the owed move changes while the mailbox is being asked', () => {
  it(
    "still records a move that worked, with the person's name, and brings the email's row up to date",
    async () => {
      const { item } = await owedMove();
      const h = hold('markSeen');
      const run = runOwedMove(t.db, fake, TEST_ORG_ID, item.id);
      await h.reached;
      await clearOwed(item.id);
      h.release();
      expect(await run).toBe('none');
      const [moved] = await audits(t.db, 'mail.moved');
      expect(moved).toMatchObject({
        entityType: 'mail_item',
        entityId: item.id,
        userId: filer.ctx.user.id,
        userName: 'Test filer 1',
        before: { folder: 'INBOX' },
        after: { folder: 'RECEIVED' },
      });
      expect(moved!.summary).toBe(`${NAMED} moved to RECEIVED and was marked as read after Test filer 1 filed it`);
      const [there] = await whereIs(fake, 'Invoice 2044');
      expect((await allItems(t.db))[0]).toMatchObject({
        folder: 'RECEIVED',
        uid: there!.ref.uid,
        uidValidity: there!.ref.uidValidity,
        moveTo: null,
      });
    },
    SLOW,
  );

  it(
    'says so when marking read did not work, and leaves a different move that is owed now alone',
    async () => {
      const { item } = await owedMove();
      const h = hold('markSeen', false);
      const run = runOwedMove(t.db, fake, TEST_ORG_ID, item.id);
      await h.reached;
      await t.db.update(mailItems).set({ moveTo: 'Archive' }).where(eq(mailItems.id, item.id));
      h.release();
      expect(await run).toBe('none');
      const [moved] = await audits(t.db, 'mail.moved');
      expect(moved!.summary).toBe(`${NAMED} moved to RECEIVED after Test filer 1 filed it; it is not marked as read yet`);
      expect((await allItems(t.db))[0]).toMatchObject({ moveTo: 'Archive', moveWhen: 'now', folder: 'RECEIVED' });
    },
    SLOW,
  );

  it(
    'records nothing for an email that was already in the target folder when the person cleared the move',
    async () => {
      const { ref, item } = await owedMove();
      await fake.move(ref, 'RECEIVED');
      const h = hold('markSeen');
      const run = runOwedMove(t.db, fake, TEST_ORG_ID, item.id);
      await h.reached;
      await clearOwed(item.id);
      h.release();
      expect(await run).toBe('none');
      expect(await audits(t.db, 'mail.moved')).toEqual([]);
      expect((await allItems(t.db))[0]).toMatchObject({ folder: 'INBOX', moveTo: null });
    },
    SLOW,
  );
});

describe('one email, and one sweep, at a time', () => {
  it(
    'tells a second try of the same email to wait, and lets the email be tried again once the first is over',
    async () => {
      const { item } = await owedMove();
      const move = vi.spyOn(fake, 'move');
      const h = hold('move');
      const first = runOwedMove(t.db, fake, TEST_ORG_ID, item.id);
      await h.reached;
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id)).toBe('waiting');
      expect((await allItems(t.db))[0]!.moveAttempts).toBe(1);
      h.release();
      expect(await first).toBe('moved');
      expect(move).toHaveBeenCalledTimes(1);
      // Over: nothing owed, so 'none', not 'waiting'.
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id)).toBe('none');
    },
    SLOW,
  );

  it(
    'frees an email for another try even after a try that failed',
    async () => {
      const { item } = await owedMove();
      fake.unreachable = true;
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id)).toBe('waiting');
      fake.unreachable = false;
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id)).toBe('moved');
    },
    SLOW,
  );

  it(
    'gives a second sweep nothing to do while one runs, and runs a later sweep normally',
    async () => {
      await owedMove();
      const due = new Date(Date.now() + 2 * MINUTE);
      const h = hold('move');
      const first = runOwedMoves(t.db, fake, TEST_ORG_ID, due);
      await h.reached;
      expect(await runOwedMoves(t.db, fake, TEST_ORG_ID, due)).toEqual([]);
      h.release();
      expect(await first).toEqual(['moved']);
      await owedMove('Invoice 2045');
      expect(await runOwedMoves(t.db, fake, TEST_ORG_ID, due)).toEqual(['moved']);
    },
    SLOW,
  );

  it(
    'frees the sweep, and tells how it went, when one owed move fails in Manila itself',
    async () => {
      await owedMove('Invoice 2044');
      await owedMove('Invoice 2045');
      const real = t.db.transaction.bind(t.db);
      vi.spyOn(t.db, 'transaction')
        .mockImplementationOnce(() => Promise.reject(new Error('boom')))
        .mockImplementation(real);
      const logged: string[] = [];
      const results = await runOwedMoves(t.db, fake, TEST_ORG_ID, new Date(Date.now() + 2 * MINUTE), (k) => logged.push(k));
      expect(results).toEqual(['waiting', 'moved']);
      expect(logged).toEqual(['error']);
    },
    SLOW,
  );
});
