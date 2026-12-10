import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, createTestDb, TEST_ORG_ID } from '../../test/helpers.ts';
import type { Db } from '../../db/client.ts';
import { users } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { listAudit, recordAudit } from './service.ts';

const ADMIN_ID = '00000000-0000-4000-8000-0000000000a1';
const FILER_ID = '00000000-0000-4000-8000-0000000000f1';
const adminCtx: Ctx = { orgId: TEST_ORG_ID, user: { id: ADMIN_ID, name: 'Admin User', role: 'admin' } };
const filerCtx: Ctx = { orgId: TEST_ORG_ID, user: { id: FILER_ID, name: 'Filer User', role: 'filer' } };

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
  await db.insert(users).values([
    { id: ADMIN_ID, organizationId: TEST_ORG_ID, username: 'admin', displayName: 'Admin User', passwordHash: 'x', role: 'admin' },
    { id: FILER_ID, organizationId: TEST_ORG_ID, username: 'filer', displayName: 'Filer User', passwordHash: 'x', role: 'filer' },
  ]);
});
afterEach(() => closeTestDb(db));

const entry = (action: string, extra: object = {}) => ({
  action,
  entityType: 'folder',
  entityId: 'f1',
  summary: 'Did something',
  ...extra,
});

describe('audit trail', () => {
  it('records who, what and before/after', async () => {
    await db.transaction((tx) =>
      recordAudit(tx, adminCtx, {
        action: 'folder.rename',
        entityType: 'folder',
        entityId: 'f1',
        summary: 'Renamed folder',
        before: { title: 'A' },
        after: { title: 'B' },
      }),
    );
    const [e] = await listAudit(db, adminCtx, {});
    expect(e).toMatchObject({
      userId: ADMIN_ID,
      userName: 'Admin User',
      action: 'folder.rename',
      entityType: 'folder',
      entityId: 'f1',
      before: { title: 'A' },
      after: { title: 'B' },
    });
  });

  it('hides the audit trail from non-admins', async () => {
    await expect(listAudit(db, filerCtx, {})).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('is written in the same transaction as the change: a rollback removes it', async () => {
    await expect(
      db.transaction(async (tx) => {
        await recordAudit(tx, adminCtx, entry('folder.create'));
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await listAudit(db, adminCtx, {})).toEqual([]);
  });

  it('lists newest first and honours the limit', async () => {
    for (const a of ['a.one', 'a.two', 'a.three']) {
      await db.transaction((tx) => recordAudit(tx, adminCtx, entry(a)));
    }
    const all = await listAudit(db, adminCtx, {});
    expect(all.map((e) => e.action)).toEqual(['a.three', 'a.two', 'a.one']);
    const one = await listAudit(db, adminCtx, { limit: 1 });
    expect(one.map((e) => e.action)).toEqual(['a.three']);
  });

  it('filters by user, action and date range', async () => {
    await db.transaction((tx) => recordAudit(tx, adminCtx, entry('x.admin')));
    await db.transaction((tx) => recordAudit(tx, filerCtx, entry('x.filer')));
    expect((await listAudit(db, adminCtx, { userId: FILER_ID })).map((e) => e.action)).toEqual(['x.filer']);
    expect((await listAudit(db, adminCtx, { action: 'x.admin' })).map((e) => e.action)).toEqual(['x.admin']);
    expect(await listAudit(db, adminCtx, { to: '2000-01-01' })).toEqual([]);
    expect(await listAudit(db, adminCtx, { from: '2000-01-01' })).toHaveLength(2);
    expect(await listAudit(db, adminCtx, { from: '2999-01-01' })).toEqual([]);
  });

  it("only shows entries from the caller's organization", async () => {
    await db.transaction((tx) => recordAudit(tx, adminCtx, entry('x.mine')));
    const other: Ctx = { ...adminCtx, orgId: '00000000-0000-4000-8000-000000000002' };
    expect(await listAudit(db, other, {})).toEqual([]);
  });

  it('never stores passwords or card details', async () => {
    await db.transaction((tx) =>
      recordAudit(tx, adminCtx, {
        ...entry('user.update'),
        before: { displayName: 'A', passwordHash: 'h1', nested: { password: 'p', cardNumber: '4111111111111111' } },
        after: { displayName: 'B', password: 'secret', cvv: '123', list: [{ cardNumber: '1', expiry: '12/30' }] },
      }),
    );
    const [e] = await listAudit(db, adminCtx, {});
    const text = JSON.stringify(e);
    expect(text).not.toMatch(/h1|secret|4111|"123"|12\/30/);
    expect(e!.before).toEqual({ displayName: 'A', nested: {} });
    expect(e!.after).toEqual({ displayName: 'B', list: [{}] });
  });

  it('keeps harmless keys whose names merely resemble sensitive ones', async () => {
    await db.transaction((tx) =>
      recordAudit(tx, adminCtx, {
        ...entry('x.safe'),
        after: {
          cardinality: 2,
          tokenCount: 5,
          cardLabel: 'Office',
          discard: true,
          secretary: 'Pat',
          PASSWORD: 'p',
          Token: 't',
          secret: 's',
          card_number: '1',
          securityCode: '9',
          expiryDate: '12/30',
        },
      }),
    );
    const [e] = await listAudit(db, adminCtx, {});
    expect(e!.after).toEqual({ cardinality: 2, tokenCount: 5, cardLabel: 'Office', discard: true, secretary: 'Pat' });
  });

  it('keeps Dates, survives cycles, and scrubs arrays inside arrays', async () => {
    const cyclic: Record<string, unknown> = { name: 'loop' };
    cyclic.self = cyclic;
    await db.transaction((tx) =>
      recordAudit(tx, adminCtx, {
        ...entry('x.shapes'),
        before: cyclic,
        after: { when: new Date('2026-10-07T12:00:00Z'), rows: [[{ token: 't', ok: 1 }]] },
      }),
    );
    const [e] = await listAudit(db, adminCtx, {});
    expect(e!.before).toEqual({ name: 'loop', self: '[circular]' });
    expect(e!.after).toEqual({ when: '2026-10-07T12:00:00.000Z', rows: [[{ ok: 1 }]] });
  });

  it('treats from and to as inclusive days', async () => {
    await db.transaction((tx) => recordAudit(tx, adminCtx, entry('x.today')));
    const result = (await db.execute(sql`select current_date::text as today, (current_date - 1)::text as yesterday`)) as unknown as {
      rows: { today: string; yesterday: string }[];
    };
    const rows = result.rows;
    const { today, yesterday } = rows[0]!;
    expect(await listAudit(db, adminCtx, { from: today, to: today })).toHaveLength(1);
    expect(await listAudit(db, adminCtx, { to: yesterday })).toEqual([]);
  });
});
