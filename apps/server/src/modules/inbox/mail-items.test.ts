import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { mailItems } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { attachmentsFiled, decideMove, owe, type LiveFiling } from './mail-items.ts';
import { SLOW, trayMailbox } from './test/tray.ts';

const whole = (part: string, type: LiveFiling['type'] = 'invoice'): LiveFiling => ({
  part,
  splitFirst: null,
  splitLast: null,
  splitOf: null,
  type,
  location: 'open_bills',
});
const piece = (part: string, first: number, last: number, of: number): LiveFiling => ({
  part,
  splitFirst: first,
  splitLast: last,
  splitOf: of,
  type: 'invoice',
  location: 'open_bills',
});
const filed = (filings: LiveFiling[], parts = ['2']) =>
  attachmentsFiled(
    parts.map((part) => ({ part })),
    filings,
  ).filed;

describe('which attachments count as filed (owner, answer 3)', () => {
  it('counts a whole filing, and an email with no attachment as one part (its own PDF)', () => {
    expect(filed([whole('2')])).toBe(1);
    expect(filed([])).toBe(0);
    expect(attachmentsFiled([], [whole('body')])).toEqual({ filed: 1, total: 1 });
    expect(attachmentsFiled([], [])).toEqual({ filed: 0, total: 1 });
  });

  it('counts only parts whose own filings are there, per part', () => {
    expect(attachmentsFiled([{ part: '2' }, { part: '3' }], [whole('3')])).toEqual({ filed: 1, total: 2 });
  });

  it('counts a split part only when its pages together cover the first page to the last', () => {
    expect(filed([piece('2', 1, 1, 2)])).toBe(0);
    expect(filed([piece('2', 2, 2, 2)])).toBe(0);
    expect(filed([piece('2', 1, 1, 2), piece('2', 2, 2, 2)])).toBe(1);
    expect(filed([piece('2', 1, 2, 2)])).toBe(1);
    // In any order.
    expect(filed([piece('2', 2, 2, 2), piece('2', 1, 1, 2)])).toBe(1);
    expect(filed([piece('2', 3, 4, 4), piece('2', 1, 2, 4)])).toBe(1);
  });

  it('does not count a split part with a gap in its pages', () => {
    expect(filed([piece('2', 1, 1, 3), piece('2', 3, 3, 3)])).toBe(0);
    expect(filed([piece('2', 1, 2, 5), piece('2', 4, 5, 5)])).toBe(0);
  });

  it('counts overlapping pieces that still cover every page', () => {
    expect(filed([piece('2', 1, 3, 4), piece('2', 2, 4, 4)])).toBe(1);
    expect(filed([piece('2', 1, 4, 4), piece('2', 2, 2, 4)])).toBe(1);
  });

  it('measures the part by its largest page total when the filings disagree about it', () => {
    expect(filed([piece('2', 1, 2, 2), piece('2', 1, 1, 3)])).toBe(0);
    expect(filed([piece('2', 1, 2, 2), piece('2', 1, 3, 3)])).toBe(1);
  });

  it('counts a part filed whole even beside split pieces of it', () => {
    expect(filed([piece('2', 1, 1, 3), whole('2')])).toBe(1);
  });
});

describe('the move a filing owes (owner, answer 4)', () => {
  const none = { moveTo: null, moveWhen: null };

  it('is owed to the target, now when anything but a receipt was filed and when attached for receipts only', () => {
    expect(decideMove(none, [whole('2')], true, 'RECEIVED')).toEqual({ to: 'RECEIVED', when: 'now' });
    expect(decideMove(none, [whole('2', 'receipt'), whole('3', 'misc')], true, 'RECEIVED')).toEqual({ to: 'RECEIVED', when: 'now' });
    expect(decideMove(none, [whole('2', 'receipt')], true, 'RECEIVED')).toEqual({ to: 'RECEIVED', when: 'attached' });
  });

  it('is not owed with no target, before every attachment is filed, or with nothing filed', () => {
    expect(decideMove(none, [whole('2')], true, null)).toBeNull();
    expect(decideMove(none, [whole('2')], false, 'RECEIVED')).toBeNull();
    expect(decideMove(none, [whole('2')], false, null)).toBeNull();
    expect(decideMove(none, [], true, 'RECEIVED')).toBeNull();
  });

  it('keeps a move already owed, whatever the target and readiness now', () => {
    const owed = { moveTo: 'Elsewhere', moveWhen: 'attached' as const };
    expect(decideMove(owed, [whole('2', 'receipt')], false, null)).toEqual({ to: 'Elsewhere', when: 'attached' });
    expect(decideMove(owed, [], false, 'RECEIVED')).toEqual({ to: 'Elsewhere', when: 'attached' });
  });

  it('turns an owed move to now once the email gave anything but a receipt, and keeps now', () => {
    expect(decideMove({ moveTo: 'RECEIVED', moveWhen: 'attached' }, [whole('2', 'receipt'), whole('3')], false, null)).toEqual({
      to: 'RECEIVED',
      when: 'now',
    });
    expect(decideMove({ moveTo: 'RECEIVED', moveWhen: 'now' }, [whole('2', 'receipt')], false, null)).toEqual({
      to: 'RECEIVED',
      when: 'now',
    });
  });
});

type T = Awaited<ReturnType<typeof createTestApp>>;
let t: T;
beforeEach(async () => {
  t = await createTestApp({ mail: { connector: trayMailbox(), address: 'accounting@example.com' } });
}, SLOW);
afterEach(async () => {
  await t.close();
});

describe('recording an owed move', () => {
  async function row(o: Partial<typeof mailItems.$inferInsert> = {}) {
    const [r] = await t.db
      .insert(mailItems)
      .values({
        organizationId: TEST_ORG_ID,
        messageKey: `k${Math.random()}`,
        sender: 'a@x.example',
        folder: 'INBOX',
        uidValidity: '1',
        uid: 1,
        ...o,
      })
      .returning();
    return r!;
  }
  const reload = async (id: string) => (await t.db.select().from(mailItems).where(eq(mailItems.id, id)))[0]!;
  const owed = async (
    a: typeof mailItems.$inferSelect,
    move: { to: string; when: 'now' | 'attached' },
    ctx: Awaited<ReturnType<T['as']>>['ctx'],
  ) => t.db.transaction((tx) => owe(tx, ctx, a.id, move, a));

  it('writes a first move with the filer who asked and a fresh try count', async () => {
    const filer = await t.as('filer');
    const item = await row({ moveAttempts: 3 });
    await owed(item, { to: 'RECEIVED', when: 'attached' }, filer.ctx);
    expect(await reload(item.id)).toMatchObject({
      moveTo: 'RECEIVED',
      moveWhen: 'attached',
      moveBy: filer.ctx.user.id,
      moveByName: 'Test filer 1',
      moveAttempts: 0,
      moveNextTryAt: null,
    });
  });

  it('changes nothing when the same move is already owed', async () => {
    const filer = await t.as('filer');
    const item = await row();
    // The row says nothing is owed, so any write would show; the caller says this move is already there.
    await owed({ ...item, moveTo: 'RECEIVED', moveWhen: 'attached' }, { to: 'RECEIVED', when: 'attached' }, filer.ctx);
    expect(await reload(item.id)).toMatchObject({ moveTo: null, moveWhen: null, moveBy: null });
  });

  it('records a change of only when, or of only the folder, and keeps who asked and the tries', async () => {
    const filer = await t.as('filer');
    const other = await t.as('admin');
    const item = await row({
      moveTo: 'RECEIVED',
      moveWhen: 'attached',
      moveBy: filer.ctx.user.id,
      moveByName: 'Test filer 1',
      moveAttempts: 2,
    });
    await owed(item, { to: 'RECEIVED', when: 'now' }, other.ctx);
    expect(await reload(item.id)).toMatchObject({ moveTo: 'RECEIVED', moveWhen: 'now', moveBy: filer.ctx.user.id, moveAttempts: 2 });
    const again = await reload(item.id);
    await owed(again, { to: 'Archive', when: 'now' }, other.ctx);
    expect(await reload(item.id)).toMatchObject({ moveTo: 'Archive', moveWhen: 'now', moveBy: filer.ctx.user.id, moveAttempts: 2 });
  });
});
