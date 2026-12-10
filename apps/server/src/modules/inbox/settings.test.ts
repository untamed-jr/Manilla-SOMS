import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { auditEntries } from '../../db/schema.ts';
import { createTestApp } from '../../test/helpers.ts';

type T = Awaited<ReturnType<typeof createTestApp>>;
let t: T;
beforeEach(async () => {
  t = await createTestApp();
}, 30_000);
afterEach(async () => {
  await t.close();
});

const put = (who: Awaited<ReturnType<T['as']>>, key: string, value: unknown) =>
  who.inject({ method: 'PUT', url: `/api/settings/${key}`, payload: { value } });

describe('the three mail settings', () => {
  it('start with the planned defaults', async () => {
    const admin = await t.as('admin');
    const s = (await admin.inject({ method: 'GET', url: '/api/settings' })).json().settings;
    expect(s).toMatchObject({ mail_auto_move: true, mail_filed_folder: 'RECEIVED', rehab_forward_address: null });
  });

  it('accept good values and write an audit entry for each', async () => {
    const admin = await t.as('admin');
    expect((await put(admin, 'mail_auto_move', false)).statusCode).toBe(200);
    expect((await put(admin, 'mail_filed_folder', 'Filed/2027')).statusCode).toBe(200);
    const res = await put(admin, 'rehab_forward_address', 'rehab@example.com');
    expect(res.json().settings).toMatchObject({
      mail_auto_move: false,
      mail_filed_folder: 'Filed/2027',
      rehab_forward_address: 'rehab@example.com',
    });
    const cleared = await put(admin, 'rehab_forward_address', null);
    expect(cleared.json().settings.rehab_forward_address).toBeNull();
    const audits = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'setting.update'));
    expect(audits).toHaveLength(4);
    expect(audits.find((a) => a.after === false)).toMatchObject({ before: true, entityType: 'setting' });
  });

  it.each([
    ['rehab_forward_address', 'not an address'],
    ['rehab_forward_address', `${'a'.repeat(250)}@example.com`],
    ['rehab_forward_address', ''],
    ['mail_auto_move', 'yes'],
    ['mail_filed_folder', ''],
    ['mail_filed_folder', 'x'.repeat(201)],
    ['mail_filed_folder', null],
  ])('refuse %s = %j', async (key, value) => {
    const admin = await t.as('admin');
    const res = await put(admin, key, value);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
  });

  it('are Admin only', async () => {
    const filer = await t.as('filer');
    expect((await put(filer, 'mail_auto_move', false)).statusCode).toBe(403);
  });
});
