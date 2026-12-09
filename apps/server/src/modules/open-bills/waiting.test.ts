import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { documents, organizations, settings, vendors } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { normalizeInvoiceNumber, normalizeVendorName } from '@manila/shared';

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
let t: T;
let admin: Who;
let filer: Who;
let viewer: Who;

beforeEach(async () => {
  vendorIds.clear();
  t = await createTestApp();
  admin = await t.as('admin');
  filer = await t.as('filer');
  viewer = await t.as('viewer');
});
afterEach(async () => {
  await t.close();
});

const vendorIds = new Map<string, string>();
async function vendor(name: string, orgId = TEST_ORG_ID): Promise<string> {
  const k = `${orgId}:${name}`;
  if (!vendorIds.has(k)) {
    const [v] = await t.db
      .insert(vendors)
      .values({ organizationId: orgId, name, nameKey: normalizeVendorName(name) })
      .returning();
    vendorIds.set(k, v!.id);
  }
  return vendorIds.get(k)!;
}

let n = 0;
async function doc(
  vendorName: string,
  o: {
    type?: 'invoice' | 'receipt' | 'credit_memo';
    location?: 'open_bills' | 'unattached' | 'bundle' | 'folder' | 'trash';
    date?: string;
    cents?: number;
    orgId?: string;
    createdAt?: Date;
  } = {},
) {
  const orgId = o.orgId ?? TEST_ORG_ID;
  const type = o.type ?? 'receipt';
  const [d] = await t.db
    .insert(documents)
    .values({
      organizationId: orgId,
      sha256: `${'0'.repeat(63)}${(n++ % 10).toString()}`,
      mime: 'application/pdf',
      sizeBytes: 10,
      originalName: `doc-${n}.pdf`,
      type,
      vendorId: await vendor(vendorName, orgId),
      invoiceNumber: type === 'receipt' ? null : `N-${n}`,
      invoiceNumberKey: type === 'receipt' ? null : normalizeInvoiceNumber(`N-${n}`),
      docDate: o.date ?? '2027-01-14',
      totalCents: o.cents ?? (type === 'credit_memo' ? -100 : 100),
      source: 'upload',
      location: o.location ?? (type === 'receipt' ? 'unattached' : 'open_bills'),
      createdBy: admin.ctx.user.id,
      ...(o.createdAt ? { createdAt: o.createdAt } : {}),
    })
    .returning();
  return d!;
}

const waiting = (who: Pick<Who, 'inject'>) => who.inject({ method: 'GET', url: '/api/receipts-waiting' });
const count = (who: Pick<Who, 'inject'>) => who.inject({ method: 'GET', url: '/api/open-bills/count' });

describe('GET /api/receipts-waiting', () => {
  it('requires sign-in', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/receipts-waiting' })).statusCode).toBe(401);
  });

  it('lists only unattached receipts of this organization, by vendor then date, then when added', async () => {
    const early = new Date('2027-01-01T10:00:00Z');
    const late = new Date('2027-01-02T10:00:00Z');
    const b = await doc('Banana', { date: '2027-01-20' });
    const a2 = await doc('apple', { date: '2027-01-10', createdAt: late });
    const a1 = await doc('apple', { date: '2027-01-10', createdAt: early });
    const a0 = await doc('apple', { date: '2027-01-05', createdAt: new Date('2027-01-09T10:00:00Z') });
    await doc('Ironbark', { location: 'bundle' });
    await doc('Ironbark', { location: 'trash' });
    await doc('Ironbark', { location: 'folder' });
    await doc('Ironbark', { type: 'invoice', location: 'unattached' });
    await doc('Ironbark', { type: 'invoice' });
    await doc('Ironbark', { type: 'credit_memo' });
    const [other] = await t.db.insert(organizations).values({ name: 'Other' }).returning();
    await doc('Aardvark', { orgId: other!.id });
    const res = await waiting(filer);
    expect(res.statusCode).toBe(200);
    expect(res.json().receipts.map((r: any) => r.id)).toEqual([a0.id, a1.id, a2.id, b.id]);
    expect(res.json().receipts[0]).toMatchObject({
      type: 'receipt',
      vendorName: 'apple',
      docDate: '2027-01-05',
      totalCents: 100,
      location: 'unattached',
    });
    expect((await waiting(admin)).json().receipts).toHaveLength(4);
  });

  it("counts exactly what it lists, also for a receipt whose vendor is not this organization's", async () => {
    await doc('Palmwood');
    const [other] = await t.db.insert(organizations).values({ name: 'Other' }).returning();
    const stray = await doc('Palmwood');
    // A row pointing at another organization's vendor cannot be shown, so it cannot be counted either.
    await t.db
      .update(documents)
      .set({ vendorId: await vendor('Theirs', other!.id) })
      .where(eq(documents.id, stray.id));
    const listed = (await waiting(filer)).json().receipts.length;
    expect(listed).toBe(1);
    expect((await count(filer)).json().receiptsWaiting).toBe(listed);
  });

  it('is empty when nothing waits', async () => {
    expect((await waiting(admin)).json()).toEqual({ receipts: [] });
  });

  it('refuses viewers, even when they may see Open Bills', async () => {
    await doc('Palmwood');
    for (const [who, label] of [
      [viewer, 'default'],
      [viewer, 'setting on'],
    ] as const) {
      if (label === 'setting on') {
        await admin.inject({ method: 'PUT', url: '/api/settings/viewers_see_open_bills', payload: { value: true } });
      }
      const res = await waiting(who);
      expect(res.statusCode, label).toBe(403);
      expect(res.json().error.code).toBe('FORBIDDEN');
    }
  });
});

describe('GET /api/open-bills/count', () => {
  it('requires sign-in', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/open-bills/count' })).statusCode).toBe(401);
  });

  it('counts open bills (invoices and credit memos) and receipts waiting for this organization only', async () => {
    await doc('Palmwood', { type: 'invoice' });
    await doc('Palmwood', { type: 'credit_memo' });
    await doc('Palmwood', { type: 'invoice', location: 'folder' });
    await doc('Palmwood', { type: 'invoice', location: 'trash' });
    await doc('Palmwood');
    await doc('Palmwood');
    await doc('Palmwood', { location: 'bundle' });
    await doc('Palmwood', { location: 'trash' });
    const [other] = await t.db.insert(organizations).values({ name: 'Other' }).returning();
    await doc('Theirs', { type: 'invoice', orgId: other!.id });
    await doc('Theirs', { orgId: other!.id });
    for (const who of [admin, filer]) {
      const res = await count(who);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ openBills: 2, receiptsWaiting: 2 });
    }
  });

  it('is zero and zero when empty', async () => {
    expect((await count(admin)).json()).toEqual({ openBills: 0, receiptsWaiting: 0 });
  });

  it('refuses a viewer unless Open Bills is switched on, and then gives no receipts count', async () => {
    await doc('Palmwood', { type: 'invoice' });
    await doc('Palmwood');
    const refused = await count(viewer);
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.code).toBe('FORBIDDEN');
    await admin.inject({ method: 'PUT', url: '/api/settings/viewers_see_open_bills', payload: { value: true } });
    const res = await count(viewer);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ openBills: 1, receiptsWaiting: null });
  });

  it("does not let another organization's setting open the count to viewers", async () => {
    const [other] = await t.db.insert(organizations).values({ name: 'Other' }).returning();
    await t.db.insert(settings).values({ organizationId: other!.id, key: 'viewers_see_open_bills', value: true });
    expect((await count(viewer)).statusCode).toBe(403);
  });
});
