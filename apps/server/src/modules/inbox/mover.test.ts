import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { buildApp } from '../../app.ts';
import { mailItems, organizations, users } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { MailUnavailable } from '../mail/connector.ts';
import type { FakeMailbox } from '../mail/test/fake-mailbox.ts';
import { runOwedMove, runOwedMoves } from './mover.ts';
import { allItems, audits, fileFrom, inv, pdf, SLOW, trayMailbox, whereIs } from './test/tray.ts';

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
const later = (ms: number) => new Date(Date.now() + ms);

/** Files the invoice of a new email while the mailbox refuses the move once, so the move is owed. */
async function filedButNotMoved(subject = 'Invoice 2044', messageId?: string) {
  const ref = fake.addEmail('INBOX', {
    from: 'billing@cedar-ridge.example',
    subject,
    messageId,
    attachments: [{ filename: 'Invoice.pdf', mime: 'application/pdf', bytes: await pdf() }],
  });
  fake.failNextMove = true;
  const res = await fileFrom(filer, ref, '2', inv({ invoiceNumber: subject }));
  expect(res.statusCode).toBe(200);
  expect(res.json().email).toBe('waiting_to_move');
  const [item] = await allItems(t.db);
  return { ref, item: item! };
}

describe('a move that failed stays owed (spec 6.6)', () => {
  it(
    'shows the email as waiting, refuses to file it again, and the retrier moves it once it is due',
    async () => {
      const { ref, item } = await filedButNotMoved();
      expect(item).toMatchObject({ moveTo: 'RECEIVED', moveWhen: 'now', moveAttempts: 1 });
      const listed = (await filer.inject({ method: 'GET', url: '/api/inbox/emails?folder=INBOX' })).json().emails[0];
      expect(listed.state).toBe('waiting_to_move');
      expect((await fileFrom(filer, ref, '2', inv({ invoiceNumber: '1' }))).json().error.code).toBe('EMAIL_ALREADY_FILED');

      // Not due yet: nothing is tried.
      fake.findLog.length = 0;
      await runOwedMoves(t.db, fake, TEST_ORG_ID, later(30_000));
      expect(fake.findLog).toEqual([]);
      expect(await whereIs(fake, 'Invoice 2044')).toEqual([expect.objectContaining({ folder: 'INBOX', seen: false })]);

      await runOwedMoves(t.db, fake, TEST_ORG_ID, later(MINUTE + 1000));
      expect(await whereIs(fake, 'Invoice 2044')).toEqual([expect.objectContaining({ folder: 'RECEIVED', seen: true })]);
      const [moved] = await audits(t.db, 'mail.moved');
      expect(moved).toMatchObject({ userName: 'Test filer 1', entityId: item.id });
      // Marking it read is recorded with the move (owner, answer 6).
      expect(moved!.summary).toBe(
        'The email from billing@cedar-ridge.example "Invoice 2044" moved to RECEIVED and was marked as read after Test filer 1 filed it',
      );
      expect((await allItems(t.db))[0]).toMatchObject({ moveTo: null, moveWhen: null, moveBy: null, moveAttempts: 0, moveNextTryAt: null });
    },
    SLOW,
  );

  it(
    'waits 1, 2, 4, 8 and then 15 minutes between tries, and keeps trying; each failure is logged by its kind only',
    async () => {
      const { item } = await filedButNotMoved();
      fake.unreachable = true;
      const logged: unknown[] = [];
      let now = item.moveNextTryAt!;
      const waits = [Math.round((now.getTime() - item.createdAt.getTime()) / MINUTE)];
      for (let i = 0; i < 6; i++) {
        await runOwedMoves(t.db, fake, TEST_ORG_ID, now, (...a) => logged.push(a));
        const [row] = await allItems(t.db);
        waits.push((row!.moveNextTryAt!.getTime() - now.getTime()) / MINUTE);
        now = row!.moveNextTryAt!;
      }
      expect(waits).toEqual([1, 2, 4, 8, 15, 15, 15]);
      expect((await allItems(t.db))[0]!.moveAttempts).toBe(7);
      expect(logged).toEqual(Array(6).fill(['connect']));
      expect(JSON.stringify(logged)).not.toContain('cedar-ridge');
      fake.unreachable = false;
      await runOwedMoves(t.db, fake, TEST_ORG_ID, now);
      expect(await whereIs(fake, 'Invoice 2044')).toEqual([expect.objectContaining({ folder: 'RECEIVED' })]);
    },
    SLOW,
  );

  it(
    'is still done after a restart: a fresh server on the same records finds the owed move',
    async () => {
      await filedButNotMoved();
      await t.app.close();
      const again = await buildApp({ db: t.db, dataDir: t.dataDir, mail: { connector: fake } });
      try {
        const results = await runOwedMoves(t.db, fake, TEST_ORG_ID, later(MINUTE + 1000));
        expect(results).toEqual(['moved']);
        expect(await whereIs(fake, 'Invoice 2044')).toEqual([expect.objectContaining({ folder: 'RECEIVED' })]);
      } finally {
        await again.close();
      }
    },
    SLOW,
  );
});

describe('where the retrier looks (plan D5)', () => {
  it(
    'stops with mail.not_done when the email was moved elsewhere in the portal, having searched only the filing folder and RECEIVED',
    async () => {
      const { ref, item } = await filedButNotMoved();
      await fake.move(ref, 'Archive');
      fake.findLog.length = 0;
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id)).toBe('stopped');
      expect(fake.findLog).toEqual(['INBOX', 'RECEIVED']);
      const [stopped] = await audits(t.db, 'mail.not_done');
      expect(stopped).toMatchObject({ userName: 'Test filer 1', entityId: item.id });
      expect(stopped!.summary).toBe(
        'The email from billing@cedar-ridge.example "Invoice 2044" was not moved to RECEIVED after Test filer 1 filed it: it was moved elsewhere or deleted in the mailbox',
      );
      expect(await whereIs(fake, 'Invoice 2044')).toEqual([expect.objectContaining({ folder: 'Archive', seen: false })]);
      expect((await allItems(t.db))[0]!.moveTo).toBeNull();
      // Nothing is tried again.
      fake.findLog.length = 0;
      await runOwedMoves(t.db, fake, TEST_ORG_ID, later(60 * MINUTE));
      expect(fake.findLog).toEqual([]);
    },
    SLOW,
  );

  it(
    'is done, without moving anything, when someone already moved the email to RECEIVED',
    async () => {
      const { ref, item } = await filedButNotMoved();
      await fake.move(ref, 'RECEIVED');
      const move = vi.spyOn(fake, 'move');
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id)).toBe('moved');
      expect(move).not.toHaveBeenCalled();
      const [moved] = await audits(t.db, 'mail.moved');
      expect(moved!.summary).toBe(
        'The email from billing@cedar-ridge.example "Invoice 2044" was already in RECEIVED and was marked as read after Test filer 1 filed it',
      );
      expect((await allItems(t.db))[0]!.moveTo).toBeNull();
    },
    SLOW,
  );

  it(
    'runs one owed move at a time and never moves an email twice',
    async () => {
      await filedButNotMoved();
      const move = vi.spyOn(fake, 'move');
      const due = later(MINUTE + 1000);
      await Promise.all([runOwedMoves(t.db, fake, TEST_ORG_ID, due), runOwedMoves(t.db, fake, TEST_ORG_ID, due)]);
      expect(move).toHaveBeenCalledTimes(1);
      expect(await audits(t.db, 'mail.moved')).toHaveLength(1);
    },
    SLOW,
  );

  it(
    "never runs another organization's owed move",
    async () => {
      const other = '00000000-0000-4000-8000-000000000002';
      await t.db.insert(organizations).values({ id: other, name: 'Other Organization' });
      const [u] = await t.db
        .insert(users)
        .values({ organizationId: other, username: 'o', displayName: 'O', passwordHash: 'x', role: 'filer' })
        .returning();
      fake.addEmail('INBOX', { from: 'a@x.example', subject: 'Theirs', messageId: '<theirs@x.example>' });
      await t.db.insert(mailItems).values({
        organizationId: other,
        messageKey: 'theirs@x.example',
        sender: 'a@x.example',
        folder: 'INBOX',
        uidValidity: '1000',
        uid: 1,
        moveTo: 'RECEIVED',
        moveWhen: 'now',
        moveBy: u!.id,
        moveByName: 'O',
      });
      expect(await runOwedMoves(t.db, fake, TEST_ORG_ID, later(MINUTE))).toEqual([]);
      expect(fake.findLog).toEqual([]);
      const [theirs] = await t.db.select().from(mailItems).where(eq(mailItems.organizationId, other));
      expect(theirs!.moveTo).toBe('RECEIVED');
      expect(await whereIs(fake, 'Theirs')).toEqual([expect.objectContaining({ folder: 'INBOX' })]);
    },
    SLOW,
  );
});

describe('which email the retrier moves (review of Task 4)', () => {
  it(
    'moves the email that was filed, by where it was, not a newer email with the same Message-ID',
    async () => {
      const { item } = await filedButNotMoved('Invoice 2044', '<resent-2044@cedar-ridge.example>');
      fake.addEmail('INBOX', {
        from: 'billing@cedar-ridge.example',
        subject: 'Reminder 2044',
        messageId: '<resent-2044@cedar-ridge.example>',
      });
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id)).toBe('moved');
      expect(await whereIs(fake, 'Invoice 2044')).toEqual([expect.objectContaining({ folder: 'RECEIVED', seen: true })]);
      expect(await whereIs(fake, 'Reminder 2044')).toEqual([expect.objectContaining({ folder: 'INBOX', seen: false })]);
    },
    SLOW,
  );

  it(
    'still moves an email with no Message-ID that is older than the newest emails a search looks through',
    async () => {
      const { item } = await filedButNotMoved();
      expect(item.messageKey.startsWith('h:')).toBe(true);
      fake.keyScanLimit = 2;
      for (const n of [1, 2, 3]) fake.addEmail('INBOX', { from: 'news@harbor-mobility.example', subject: `News ${n}` });
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id)).toBe('moved');
      expect(await whereIs(fake, 'Invoice 2044')).toEqual([expect.objectContaining({ folder: 'RECEIVED', seen: true })]);
    },
    SLOW,
  );

  it(
    'never copies the email a second time when an earlier move left it in both folders; the copy in the filing folder stays',
    async () => {
      const { item } = await filedButNotMoved('Invoice 2044', '<half-moved@cedar-ridge.example>');
      fake.addEmail('RECEIVED', {
        from: 'billing@cedar-ridge.example',
        subject: 'Invoice 2044',
        messageId: '<half-moved@cedar-ridge.example>',
      });
      const move = vi.spyOn(fake, 'move');
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id)).toBe('moved');
      expect(move).not.toHaveBeenCalled();
      expect((await whereIs(fake, 'Invoice 2044')).map((w) => w.folder).sort()).toEqual(['INBOX', 'RECEIVED']);
      expect((await allItems(t.db))[0]!.moveTo).toBeNull();
    },
    SLOW,
  );
});

describe('after the move itself worked (review of Task 4)', () => {
  it(
    'records the move when only marking it read failed, and then retries only the marking',
    async () => {
      const { item } = await filedButNotMoved();
      const move = vi.spyOn(fake, 'move');
      vi.spyOn(fake, 'markSeen').mockRejectedValueOnce(new MailUnavailable('connect'));
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id)).toBe('moved');
      expect(await whereIs(fake, 'Invoice 2044')).toEqual([expect.objectContaining({ folder: 'RECEIVED', seen: false })]);
      const [moved] = await audits(t.db, 'mail.moved');
      expect(moved!.summary).toBe(
        'The email from billing@cedar-ridge.example "Invoice 2044" moved to RECEIVED after Test filer 1 filed it; it is not marked as read yet',
      );
      expect((await allItems(t.db))[0]).toMatchObject({ moveTo: 'RECEIVED', folder: 'RECEIVED', moveAttempts: 1 });

      await runOwedMoves(t.db, fake, TEST_ORG_ID, later(MINUTE + 1000));
      expect(move).toHaveBeenCalledTimes(1);
      expect(await whereIs(fake, 'Invoice 2044')).toEqual([expect.objectContaining({ folder: 'RECEIVED', seen: true })]);
      expect((await audits(t.db, 'mail.moved')).map((a) => a.summary)).toContain(
        'The email from billing@cedar-ridge.example "Invoice 2044" in RECEIVED was marked as read after Test filer 1 filed it',
      );
      expect((await allItems(t.db))[0]!.moveTo).toBeNull();
    },
    SLOW,
  );

  it(
    'treats an email filed in the target folder itself as moved, without sending a move',
    async () => {
      const { ref, item } = await filedButNotMoved();
      await fake.move(ref, 'RECEIVED');
      const [there] = await whereIs(fake, 'Invoice 2044');
      await t.db
        .update(mailItems)
        .set({ folder: 'RECEIVED', uid: there!.ref.uid, uidValidity: there!.ref.uidValidity })
        .where(eq(mailItems.id, item.id));
      const move = vi.spyOn(fake, 'move');
      expect(await runOwedMove(t.db, fake, TEST_ORG_ID, item.id)).toBe('moved');
      expect(move).not.toHaveBeenCalled();
      expect((await allItems(t.db))[0]!.moveTo).toBeNull();
    },
    SLOW,
  );
});

describe('a person moves the email while the retrier is finishing its move (review of Task 5)', () => {
  it(
    "still records the move the retrier did, and the person's entry does not say it went elsewhere",
    async () => {
      const { item } = await filedButNotMoved();
      // Hold the retrier after its move worked, at marking the email read.
      let release!: () => void;
      let reached!: () => void;
      const held = new Promise<void>((r) => (release = r));
      const atMark = new Promise<void>((r) => (reached = r));
      const markSeen = fake.markSeen.bind(fake);
      vi.spyOn(fake, 'markSeen').mockImplementationOnce(async (ref) => {
        reached();
        await held;
        return markSeen(ref);
      });
      const retrier = runOwedMove(t.db, fake, TEST_ORG_ID, item.id);
      await atMark;
      const [there] = await whereIs(fake, 'Invoice 2044');
      expect(there!.folder).toBe('RECEIVED');
      const res = await filer.inject({
        method: 'POST',
        url: '/api/inbox/move',
        payload: { refs: [there!.ref], to: 'Archive' },
      });
      expect(res.statusCode).toBe(200);
      release();
      expect(await retrier).toBe('none');
      const [moved] = await audits(t.db, 'mail.moved');
      expect(moved).toMatchObject({ userName: 'Test filer 1', entityId: item.id });
      expect(moved!.summary).toContain('moved to RECEIVED');
      expect((await allItems(t.db))[0]).toMatchObject({ folder: 'RECEIVED', moveTo: null });
      expect(await audits(t.db, 'mail.not_done')).toEqual([]);
    },
    SLOW,
  );
});

it(
  'carries on with the other owed moves when one of them fails in Manila itself',
  async () => {
    await filedButNotMoved('Invoice 2044');
    await filedButNotMoved('Invoice 2045');
    const real = t.db.transaction.bind(t.db);
    vi.spyOn(t.db, 'transaction')
      .mockImplementationOnce(() => Promise.reject(new Error('boom')))
      .mockImplementation(real);
    const results = await runOwedMoves(t.db, fake, TEST_ORG_ID, later(MINUTE + 1000));
    expect(results).toHaveLength(2);
    expect(await whereIs(fake, 'Invoice 2045')).toEqual([expect.objectContaining({ folder: 'RECEIVED' })]);
  },
  SLOW,
);
