import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { auditEntries, folders, organizations, users, vendors, years } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
let t: T;
let admin: Who;
let filer: Who;
let viewer: Who;

const PDF = readFileSync(fileURLToPath(new URL('../../test/fixtures/one-page.pdf', import.meta.url)));
let counter = 0;
const uniquePdf = () => Buffer.concat([PDF, Buffer.from(`\n% copy ${++counter}`)]);

beforeEach(async () => {
  t = await createTestApp();
  admin = await t.as('admin');
  filer = await t.as('filer');
  viewer = await t.as('viewer');
});
afterEach(() => t.close());

function upload(meta: unknown, who: Pick<Who, 'inject'> = filer) {
  const boundary = '----manilatest';
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="meta"\r\n\r\n${JSON.stringify(meta)}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\nContent-Type: application/pdf\r\n\r\n`),
    uniquePdf(),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return who.inject({
    method: 'POST',
    url: '/api/documents',
    payload,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  });
}
const invoice = (vendorName: string, invoiceNumber: string, destination = 'open_bills') =>
  upload({ kind: 'invoice', vendorName, confirmNewVendor: true, invoiceNumber, invoiceDate: '2026-12-18', totalCents: 1000, destination });
const receipt = (vendorName: string) =>
  upload({ kind: 'receipt', vendorName, confirmNewVendor: true, paymentDate: '2027-01-14', totalCents: 2000 });

const audit = (who: Pick<Who, 'inject'>, query = '') => who.inject({ method: 'GET', url: `/api/audit${query}` });
const entriesOf = async (query = '') => {
  const res = await audit(admin, query);
  expect(res.statusCode).toBe(200);
  return res.json().entries as { action: string; vendorId: string | null; vendorName: string | null; userName: string; at: string }[];
};

/** Palmwood: two open bills, a bundle, then one bill trashed, restored and deleted. Other Co: one bill and one trashed bill. */
async function seed() {
  const a = (await invoice('Palmwood', 'P-1')).json().document;
  const b = (await invoice('Palmwood', 'P-2')).json().document;
  const o = (await invoice('Other Co', 'O-1')).json().document;
  const r = (await receipt('Palmwood')).json().document;
  const bundle = await filer.inject({
    method: 'POST',
    url: '/api/bundles',
    payload: { invoiceIds: [a.id, b.id], receiptIds: [r.id], confirmCreateFolder: true },
  });
  expect(bundle.statusCode).toBe(200);
  const bundleId = bundle.json().bundle.id as string;
  const o2 = (await invoice('Other Co', 'O-2')).json().document;
  await filer.inject({ method: 'DELETE', url: `/api/documents/${o2.id}` });
  const p3 = (await invoice('Palmwood', 'P-3')).json().document;
  await filer.inject({ method: 'DELETE', url: `/api/documents/${p3.id}` });
  await filer.inject({ method: 'POST', url: `/api/trash/${p3.id}/restore` });
  await filer.inject({ method: 'DELETE', url: `/api/documents/${p3.id}` });
  await admin.inject({ method: 'DELETE', url: `/api/trash/${p3.id}` });
  const vendorRows = await t.db.select().from(vendors);
  const id = (name: string) => vendorRows.find((v) => v.name === name)!.id;
  return { bundleId, o, palmwoodId: id('Palmwood'), otherId: id('Other Co') };
}

describe('GET /api/audit', () => {
  it('is for admins only', async () => {
    expect((await audit(filer)).statusCode).toBe(403);
    expect((await audit(viewer)).statusCode).toBe(403);
    expect((await filer.inject({ method: 'GET', url: '/api/audit/filters' })).statusCode).toBe(403);
    expect((await viewer.inject({ method: 'GET', url: '/api/audit/filters' })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/audit' })).statusCode).toBe(401);
  });

  it('refuses dates that are not real YYYY-MM-DD days, and bad ids and limits', async () => {
    for (const q of [
      'from=2026-13-01',
      'to=2026-02-30',
      'from=26-1-1',
      'to=tomorrow',
      'from=2026-1-01',
      'userId=nope',
      'vendorId=nope',
      'limit=0',
      'limit=501',
      'limit=abc',
    ]) {
      const res = await audit(admin, `?${q}`);
      expect(res.statusCode, q).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION');
    }
    expect((await audit(admin, '?from=2026-02-28&to=2026-03-01&limit=500')).statusCode).toBe(200);
  });

  it('returns newest first with who, what, vendor and before/after', async () => {
    const { palmwoodId } = await seed();
    const all = await entriesOf();
    const times = all.map((e) => e.at);
    expect([...times].sort().reverse()).toEqual(times);
    const create = all.find((e) => e.action === 'bundle.create');
    expect(create).toMatchObject({ vendorId: palmwoodId, vendorName: 'Palmwood', userName: filer.ctx.user.name });
    const res = await audit(admin);
    expect(res.json().entries[0]).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
        userName: expect.any(String),
        action: expect.any(String),
        entityType: expect.any(String),
        entityId: expect.any(String),
        summary: expect.any(String),
        vendorId: expect.anything(),
      }),
    );
    expect(Object.keys(res.json().entries[0])).toEqual(expect.arrayContaining(['before', 'after', 'vendorName']));
  });

  it("filters by vendor: only that vendor's entries, and every vendor-related action carries the vendor", async () => {
    const { palmwoodId, otherId } = await seed();
    const mine = await entriesOf(`?vendorId=${palmwoodId}`);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((e) => e.vendorId === palmwoodId && e.vendorName === 'Palmwood')).toBe(true);
    const theirs = await entriesOf(`?vendorId=${otherId}`);
    expect(theirs.every((e) => e.vendorId === otherId)).toBe(true);
    expect(new Set(mine.map((e) => e.action))).toEqual(
      new Set(['vendor.create', 'document.create', 'folder.create', 'bundle.create', 'trash.move', 'trash.restore', 'trash.delete']),
    );
    expect(mine.filter((e) => e.action === 'document.create')).toHaveLength(4); // three invoices and a receipt
    expect(theirs.map((e) => e.action).sort()).toEqual(['document.create', 'document.create', 'trash.move', 'vendor.create']);
    // Entries with no vendor are left out of a vendor filter and show no vendor.
    const everything = await entriesOf();
    expect(everything.length).toBeGreaterThan(mine.length + theirs.length);
    expect(everything.filter((e) => e.vendorId === null).length).toBeGreaterThan(0);
    // The filter combines with the others.
    expect((await entriesOf(`?vendorId=${palmwoodId}&action=bundle.create`)).map((e) => e.action)).toEqual(['bundle.create']);
  });

  it('records the vendor for bundle changes, unfiling, folder changes and permanent deletes', async () => {
    const { bundleId, palmwoodId, o } = await seed();
    const folders = (await filer.inject({ method: 'GET', url: '/api/years/2027/folders' })).json() as { id: string; title: string }[];
    const folder = folders.find((f) => f.title === 'Palmwood')!;
    await filer.inject({ method: 'PATCH', url: `/api/documents/${o.id}`, payload: { poNumber: 'PO-1' } });
    expect((await filer.inject({ method: 'PATCH', url: `/api/folders/${folder.id}`, payload: { title: 'Palmwood Inc' } })).statusCode).toBe(
      200,
    );
    expect((await filer.inject({ method: 'PATCH', url: `/api/folders/${folder.id}`, payload: { archived: true } })).statusCode).toBe(200);
    expect((await filer.inject({ method: 'POST', url: `/api/bundles/${bundleId}/unfile` })).statusCode).toBe(204);
    const mine = new Set((await entriesOf(`?vendorId=${palmwoodId}`)).map((e) => e.action));
    for (const a of ['folder.rename', 'folder.archive', 'bundle.unfile']) expect(mine.has(a), a).toBe(true);
    const doc = (await entriesOf()).find((e) => e.action === 'document.update')!;
    expect(doc.vendorName).toBe('Other Co');
  });

  it('records the vendor when a receipt is added to or replaced in a bundle, and when a vendor folder is deleted', async () => {
    const { bundleId, palmwoodId } = await seed();
    const later = (await upload({ kind: 'receipt', vendorName: 'Palmwood', paymentDate: '2027-01-20', totalCents: 0 })).json().document;
    const added = await filer.inject({
      method: 'POST',
      url: `/api/bundles/${bundleId}/receipts`,
      payload: { receiptId: later.id, invoiceIds: [], confirmMultipleReceipts: true },
    });
    expect(added.statusCode).toBe(200);
    const fresh = (await upload({ kind: 'receipt', vendorName: 'Palmwood', paymentDate: '2027-01-21', totalCents: 0 })).json().document;
    const replaced = await filer.inject({
      method: 'PUT',
      url: `/api/bundles/${bundleId}/receipts/${later.id}`,
      payload: { newReceiptId: fresh.id },
    });
    expect(replaced.statusCode).toBe(200);
    await t.db.insert(years).values({ organizationId: TEST_ORG_ID, year: 2024, status: 'open' });
    const [empty] = await t.db
      .insert(folders)
      .values({ organizationId: TEST_ORG_ID, year: 2024, title: 'Palmwood', vendorId: palmwoodId })
      .returning();
    expect((await admin.inject({ method: 'DELETE', url: `/api/folders/${empty!.id}` })).statusCode).toBe(200);
    const mine = await entriesOf(`?vendorId=${palmwoodId}`);
    for (const a of ['bundle.add_receipt', 'bundle.replace_receipt', 'folder.delete']) {
      const entry = mine.find((e) => e.action === a);
      expect(entry, a).toBeDefined();
      expect(entry!.vendorName, a).toBe('Palmwood');
    }
  });

  it('records the vendor on each item removed by emptying the Trash, and none on the empty summary', async () => {
    const x = (await invoice('Palmwood', 'X-1')).json().document;
    await filer.inject({ method: 'DELETE', url: `/api/documents/${x.id}` });
    expect((await admin.inject({ method: 'DELETE', url: '/api/trash' })).json()).toEqual({ deleted: 1 });
    const all = await entriesOf();
    expect(all.find((e) => e.action === 'trash.delete')!.vendorName).toBe('Palmwood');
    expect(all.find((e) => e.action === 'trash.empty')!.vendorId).toBeNull();
  });

  it('keeps vendorless entries (users, folders without a vendor) at null', async () => {
    await admin.inject({
      method: 'POST',
      url: '/api/users',
      payload: { username: 'newbie', displayName: 'New Person', role: 'viewer', password: 'a-long-password-1' },
    });
    await admin.inject({ method: 'POST', url: '/api/folders', payload: { year: 2026, title: 'Contracts' } });
    const all = await entriesOf();
    expect(all.length).toBeGreaterThanOrEqual(2);
    expect(all.every((e) => e.vendorId === null && e.vendorName === null)).toBe(true);
  });

  it("never shows another organization's entries or vendors", async () => {
    await seed();
    const [org] = await t.db.insert(organizations).values({ name: 'Other Co Inc' }).returning();
    const [theirVendor] = await t.db
      .insert(vendors)
      .values({ organizationId: org!.id, name: 'Secret Vendor', nameKey: 'secret vendor' })
      .returning();
    const [theirUser] = await t.db
      .insert(users)
      .values({ organizationId: org!.id, username: 'x', displayName: 'Their Admin', passwordHash: 'x', role: 'admin' })
      .returning();
    await t.db.insert(auditEntries).values({
      organizationId: org!.id,
      userId: theirUser!.id,
      userName: 'Their Admin',
      action: 'secret.action',
      entityType: 'x',
      entityId: 'x',
      summary: 'secret',
      vendorId: theirVendor!.id,
    });
    expect((await entriesOf()).some((e) => e.action === 'secret.action')).toBe(false);
    expect(await entriesOf(`?vendorId=${theirVendor!.id}`)).toEqual([]);
    const filters = (await admin.inject({ method: 'GET', url: '/api/audit/filters' })).json();
    expect(JSON.stringify(filters)).not.toMatch(/Secret Vendor|Their Admin|secret\.action/);
  });

  it('filters by user, action and dates through the route', async () => {
    await seed();
    const mine = await entriesOf(`?userId=${admin.ctx.user.id}`);
    expect(mine.every((e) => e.userName === admin.ctx.user.name)).toBe(true);
    expect(mine.map((e) => e.action)).toContain('trash.delete');
    expect(mine.map((e) => e.action)).not.toContain('bundle.create');
    expect(await entriesOf('?to=2000-01-01')).toEqual([]);
    expect((await entriesOf('?from=2000-01-01')).length).toBeGreaterThan(0);
    expect((await entriesOf('?limit=2')).length).toBe(2);
  });
});

describe('GET /api/audit/filters', () => {
  it("lists this organization's users, vendors and the actions that have been recorded", async () => {
    await seed();
    const res = await admin.inject({ method: 'GET', url: '/api/audit/filters' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.users.map((u: { name: string }) => u.name)).toEqual(
      expect.arrayContaining([admin.ctx.user.name, filer.ctx.user.name, viewer.ctx.user.name]),
    );
    expect(body.users[0]).toEqual({ id: expect.any(String), name: expect.any(String) });
    expect(body.vendors.map((v: { name: string }) => v.name)).toEqual(['Other Co', 'Palmwood']); // A to Z
    expect(body.actions).toEqual(expect.arrayContaining(['document.create', 'bundle.create', 'trash.move']));
    expect([...body.actions].sort()).toEqual(body.actions);
    expect(new Set(body.actions).size).toBe(body.actions.length);
  });
});

describe('the audit trail stays unchangeable after the vendor column was added', () => {
  it('refuses to update or delete an entry that has a vendor', async () => {
    const { palmwoodId } = await seed();
    const [row] = await t.db.select().from(auditEntries).where(eq(auditEntries.vendorId, palmwoodId)).limit(1);
    await expect(t.db.update(auditEntries).set({ vendorId: null }).where(eq(auditEntries.id, row!.id))).rejects.toThrow();
    await expect(t.db.update(auditEntries).set({ summary: 'x' }).where(eq(auditEntries.id, row!.id))).rejects.toThrow();
    await expect(t.db.delete(auditEntries).where(eq(auditEntries.id, row!.id))).rejects.toThrow();
  });
});
