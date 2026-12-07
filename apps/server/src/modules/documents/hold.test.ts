import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { normalizeVendorName } from '@manila/shared';
import { auditEntries, bundles, documents, organizations, vendors } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';

// The DO NOT PAY hold on an open bill (spec amendment of November 17, 2026; sections 4.1 and 5.2).

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
let t: T;
let admin: Who;
let filer: Who;
let viewer: Who;
let vendorId: string;

beforeEach(async () => {
  t = await createTestApp();
  admin = await t.as('admin');
  filer = await t.as('filer');
  viewer = await t.as('viewer');
  vendorId = (await t.db.insert(vendors).values({ organizationId: TEST_ORG_ID, name: 'Palmwood', nameKey: normalizeVendorName('Palmwood') }).returning())[0]!.id;
});
afterEach(async () => {
  await t.close();
});

async function makeDoc(o: Partial<typeof documents.$inferInsert> = {}) {
  const [d] = await t.db
    .insert(documents)
    .values({
      organizationId: TEST_ORG_ID,
      sha256: 'b'.repeat(64),
      mime: 'application/pdf',
      sizeBytes: 10,
      originalName: 'bill.pdf',
      type: 'invoice',
      vendorId,
      invoiceNumber: '100',
      invoiceNumberKey: '100',
      docDate: '2027-02-01',
      totalCents: 5000,
      source: 'upload',
      location: 'open_bills',
      createdBy: filer.ctx.user.id,
      ...o,
    })
    .returning();
  return d!;
}
const receipt = (o: Partial<typeof documents.$inferInsert> = {}) =>
  makeDoc({ type: 'receipt', invoiceNumber: null, invoiceNumberKey: null, docDate: '2027-03-01', location: 'unattached', ...o });

const ASK = { askedBy: '  Maria in purchasing ', notes: ' Credit expected ' };
const hold = (who: Pick<Who, 'inject'>, id: string, payload: unknown = ASK) =>
  who.inject({ method: 'POST', url: `/api/documents/${id}/hold`, payload: payload as Record<string, unknown> });
const clear = (who: Pick<Who, 'inject'>, id: string, payload: unknown = { howSettled: ' Vendor sent a credit memo ' }) =>
  who.inject({ method: 'POST', url: `/api/documents/${id}/clear-hold`, payload: payload as Record<string, unknown> });
const row = async (id: string) => (await t.db.select().from(documents).where(eq(documents.id, id)))[0]!;
const holdAudits = async () => (await t.db.select().from(auditEntries)).filter((a) => a.action.startsWith('document.hold'));
const code = (res: { json(): { error: { code: string } } }) => res.json().error.code;

describe('putting a bill on hold', () => {
  it('stores who asked, the notes, who marked it and when, and answers with the document', async () => {
    const d = await makeDoc();
    const res = await hold(filer, d.id);
    expect(res.statusCode).toBe(200);
    const h = res.json().document.hold;
    expect(h).toMatchObject({ askedBy: 'Maria in purchasing', notes: 'Credit expected', byUserId: filer.ctx.user.id, byName: filer.ctx.user.name });
    expect(Number.isNaN(Date.parse(h.at))).toBe(false);
    expect(await row(d.id)).toMatchObject({ location: 'open_bills', holdAskedBy: 'Maria in purchasing', holdNotes: 'Credit expected', holdBy: filer.ctx.user.id });
  });

  it('works for a credit memo and for an admin; notes are optional and a blank box means none', async () => {
    const c = await makeDoc({ type: 'credit_memo', totalCents: -2500 });
    const res = await hold(admin, c.id, { askedBy: 'the vendor', notes: '   ' });
    expect(res.statusCode).toBe(200);
    expect(res.json().document.hold).toMatchObject({ askedBy: 'the vendor', notes: null });
    const d = await makeDoc({ invoiceNumber: '101', invoiceNumberKey: '101' });
    expect((await hold(admin, d.id, { askedBy: 'Sam' })).json().document.hold.notes).toBeNull();
  });

  it('needs who asked for it, and keeps the texts within their limits', async () => {
    const d = await makeDoc();
    for (const bad of [{}, { askedBy: '   ' }, { askedBy: 'x'.repeat(81) }, { askedBy: 'Sam', notes: 'x'.repeat(501) }, { askedBy: 'Sam', extra: 1 }]) {
      const res = await hold(filer, d.id, bad);
      expect(res.statusCode).toBe(400);
    }
    expect((await row(d.id)).holdAskedBy).toBeNull();
    expect(await holdAudits()).toEqual([]);
  });

  it('accepts texts right at their limits', async () => {
    const d = await makeDoc();
    expect((await hold(filer, d.id, { askedBy: 'a'.repeat(80), notes: 'n'.repeat(500) })).statusCode).toBe(200);
    expect((await clear(filer, d.id, { howSettled: 's'.repeat(500) })).statusCode).toBe(200);
    expect((await row(d.id)).holdSettled).toBe('s'.repeat(500));
  });

  it('refuses a viewer', async () => {
    const d = await makeDoc();
    expect((await hold(viewer, d.id)).statusCode).toBe(403);
    expect((await row(d.id)).holdAskedBy).toBeNull();
  });

  it('refuses anything that is not an invoice or credit memo waiting in Open Bills', async () => {
    const filed = await makeDoc({ location: 'folder' });
    const trashed = await makeDoc({ location: 'trash', invoiceNumber: '2', invoiceNumberKey: '2' });
    const r = await receipt();
    for (const d of [filed, trashed, r]) {
      const res = await hold(filer, d.id);
      expect(res.statusCode).toBe(409);
      expect(code(res)).toBe('INVOICE_NOT_OPEN');
    }
    expect(await holdAudits()).toEqual([]);
  });

  it('refuses a bill that is already on hold, keeping the first hold', async () => {
    const d = await makeDoc();
    await hold(filer, d.id);
    const res = await hold(admin, d.id, { askedBy: 'Someone else' });
    expect(res.statusCode).toBe(409);
    expect(code(res)).toBe('BILL_ON_HOLD');
    expect((await row(d.id)).holdAskedBy).toBe('Maria in purchasing');
    expect(await holdAudits()).toHaveLength(1);
  });

  it('cannot reach another organization\'s bill', async () => {
    const [other] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
    const [ov] = await t.db.insert(vendors).values({ organizationId: other!.id, name: 'Palmwood', nameKey: 'palmwood' }).returning();
    const d = await makeDoc({ organizationId: other!.id, vendorId: ov!.id });
    expect((await hold(filer, d.id)).statusCode).toBe(404);
    expect((await clear(filer, d.id)).statusCode).toBe(404);
    expect((await row(d.id)).holdAskedBy).toBeNull();
  });

  it('records the hold in the audit trail, in plain words, without the file', async () => {
    const d = await makeDoc();
    await hold(filer, d.id);
    const [entry] = await holdAudits();
    expect(entry).toMatchObject({ action: 'document.hold_on', entityType: 'document', entityId: d.id, vendorId, userName: filer.ctx.user.name });
    expect(entry!.summary).toBe(`${filer.ctx.user.name} marked invoice 100 from Palmwood DO NOT PAY, asked for by Maria in purchasing`);
    expect(entry!.before).toMatchObject({ hold: null });
    expect(entry!.after).toMatchObject({ hold: { askedBy: 'Maria in purchasing', notes: 'Credit expected' } });
  });
});

describe('clearing a hold', () => {
  it('needs how it was settled, keeps it, records it, and the bill is a normal open bill again', async () => {
    const d = await makeDoc();
    await hold(filer, d.id);
    for (const bad of [{}, { howSettled: '  ' }, { howSettled: 'x'.repeat(501) }]) {
      expect((await clear(admin, d.id, bad)).statusCode).toBe(400);
    }
    const res = await clear(admin, d.id);
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({ location: 'open_bills', hold: null });
    expect(await row(d.id)).toMatchObject({ holdAskedBy: null, holdNotes: null, holdBy: null, holdAt: null, holdSettled: 'Vendor sent a credit memo' });
    const entries = await holdAudits();
    expect(entries.map((e) => e.action)).toEqual(['document.hold_on', 'document.hold_off']);
    expect(entries[1]!.summary).toBe(`${admin.ctx.user.name} cleared the DO NOT PAY hold on invoice 100 from Palmwood: Vendor sent a credit memo`);
    expect(entries[1]!.before).toMatchObject({ hold: { askedBy: 'Maria in purchasing' } });
    expect(entries[1]!.after).toMatchObject({ hold: null, howSettled: 'Vendor sent a credit memo' });
    // Can be held again afterwards.
    expect((await hold(filer, d.id, { askedBy: 'Sam' })).statusCode).toBe(200);
  });

  it('refuses a viewer, and a bill that is not on hold', async () => {
    const d = await makeDoc();
    await hold(filer, d.id);
    expect((await clear(viewer, d.id)).statusCode).toBe(403);
    expect((await row(d.id)).holdAskedBy).toBe('Maria in purchasing');
    const free = await makeDoc({ invoiceNumber: '2', invoiceNumberKey: '2' });
    const res = await clear(filer, free.id);
    expect(res.statusCode).toBe(400);
    expect(await holdAudits()).toHaveLength(1);
  });
});

describe('what a hold stops', () => {
  const bundle = (payload: Record<string, unknown>) => filer.inject({ method: 'POST', url: '/api/bundles', payload: { confirmCreateFolder: true, ...payload } });

  it('refuses to bundle a held invoice or credit memo, changing nothing', async () => {
    const d = await makeDoc();
    const c = await makeDoc({ type: 'credit_memo', invoiceNumber: 'CM1', invoiceNumberKey: 'CM1', totalCents: -1000 });
    const free = await makeDoc({ invoiceNumber: '2', invoiceNumberKey: '2', totalCents: 1000 });
    const r = await receipt();
    await hold(filer, d.id);
    await hold(filer, c.id);
    for (const payload of [{ invoiceIds: [d.id], receiptIds: [r.id] }, { invoiceIds: [free.id], creditMemoIds: [c.id], receiptIds: [r.id], confirmAmountMismatch: true }]) {
      const res = await bundle(payload);
      expect(res.statusCode).toBe(409);
      expect(code(res)).toBe('BILL_ON_HOLD');
      expect(res.json().error.message).toBe('This bill is on hold (DO NOT PAY). Clear the hold first.');
    }
    expect(await t.db.select().from(bundles)).toEqual([]);
    expect((await row(r.id)).location).toBe('unattached');
    // Once cleared, it bundles as usual.
    await clear(filer, d.id);
    expect((await bundle({ invoiceIds: [d.id], receiptIds: [r.id] })).statusCode).toBe(200);
  });

  it('refuses to add a held bill to a bundle with a later receipt', async () => {
    const d = await makeDoc();
    const r = await receipt();
    const made = await bundle({ invoiceIds: [d.id], receiptIds: [r.id] });
    expect(made.statusCode).toBe(200);
    const held = await makeDoc({ invoiceNumber: '2', invoiceNumberKey: '2', totalCents: 1000 });
    await hold(filer, held.id);
    const r2 = await receipt({ totalCents: 1000 });
    const res = await filer.inject({
      method: 'POST',
      url: `/api/bundles/${made.json().bundle.id}/receipts`,
      payload: { receiptId: r2.id, invoiceIds: [held.id], confirmMultipleReceipts: true },
    });
    expect(code(res)).toBe('BILL_ON_HOLD');
    expect((await row(held.id)).location).toBe('open_bills');
    expect((await row(r2.id)).location).toBe('unattached');
  });

  it('is never suggested for a receipt', async () => {
    const held = await makeDoc({ totalCents: 5000 });
    await makeDoc({ invoiceNumber: '2', invoiceNumberKey: '2', totalCents: 3000 });
    await hold(filer, held.id);
    const r = await receipt({ totalCents: 5000, sha256: 'c'.repeat(64) });
    const res = await filer.inject({ method: 'GET', url: `/api/receipts/${r.id}/suggestions` });
    expect(res.json()).toEqual({ invoiceIds: [], creditMemoIds: [] });
    await clear(filer, held.id);
    expect((await filer.inject({ method: 'GET', url: `/api/receipts/${r.id}/suggestions` })).json()).toEqual({ invoiceIds: [held.id], creditMemoIds: [] });
  });

  it('lets only one of a hold and a bundle win when both arrive together', async () => {
    const d = await makeDoc();
    const r = await receipt();
    const [h, b] = await Promise.all([hold(filer, d.id), bundle({ invoiceIds: [d.id], receiptIds: [r.id] })]);
    expect([h.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    const after = await row(d.id);
    if (h.statusCode === 200) {
      expect(code(b)).toBe('BILL_ON_HOLD');
      expect(after).toMatchObject({ location: 'open_bills', holdAskedBy: 'Maria in purchasing' });
    } else {
      expect(code(h)).toBe('INVOICE_NOT_OPEN');
      expect(after).toMatchObject({ location: 'bundle', holdAskedBy: null });
    }
  });
});

describe('what still works on a held bill', () => {
  it('stays in the Open Bills list and counts, carrying the hold', async () => {
    const d = await makeDoc();
    await makeDoc({ invoiceNumber: '2', invoiceNumberKey: '2' });
    await hold(filer, d.id);
    const list = (await filer.inject({ method: 'GET', url: '/api/open-bills' })).json();
    expect(list).toMatchObject({ total: 2, shown: 2, vendors: [{ vendorId, count: 2 }] });
    const bills = list.groups[0].bills;
    expect(bills.find((b: { id: string }) => b.id === d.id).hold).toMatchObject({ askedBy: 'Maria in purchasing' });
    expect(bills.find((b: { id: string }) => b.id !== d.id).hold).toBeNull();
    expect((await filer.inject({ method: 'GET', url: '/api/open-bills/count' })).json()).toMatchObject({ openBills: 2 });
  });

  it('Edit details keeps the hold', async () => {
    const d = await makeDoc();
    await hold(filer, d.id);
    const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { poNumber: 'PO-9' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({ poNumber: 'PO-9', hold: { askedBy: 'Maria in purchasing' } });
  });

  it('File directly files it with its own questions and ends the hold, which its audit entry shows', async () => {
    const d = await makeDoc();
    await hold(filer, d.id);
    const asked = await filer.inject({ method: 'POST', url: `/api/documents/${d.id}/file-directly`, payload: {} });
    expect(code(asked)).toBe('FILE_WITH_AMOUNT');
    const res = await filer.inject({
      method: 'POST',
      url: `/api/documents/${d.id}/file-directly`,
      payload: { confirmFileWithAmount: true, noPaymentReason: { code: 'card_refund' }, confirmCreateFolder: true },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({ location: 'folder', hold: null });
    expect(await row(d.id)).toMatchObject({ holdAskedBy: null, holdBy: null, holdAt: null });
    const [entry] = (await t.db.select().from(auditEntries)).filter((a) => a.action === 'document.file_directly');
    expect(entry!.before).toMatchObject({ hold: { askedBy: 'Maria in purchasing' } });
    expect(entry!.after).toMatchObject({ hold: null });
  });

  it('Move to Trash works and ends the hold; a restored bill comes back without one', async () => {
    const d = await makeDoc();
    await hold(filer, d.id);
    expect((await filer.inject({ method: 'DELETE', url: `/api/documents/${d.id}` })).statusCode).toBe(204);
    expect(await row(d.id)).toMatchObject({ location: 'trash', holdAskedBy: null });
    const [entry] = (await t.db.select().from(auditEntries)).filter((a) => a.action === 'trash.move');
    expect(entry!.before).toMatchObject({ hold: { askedBy: 'Maria in purchasing' } });
    const restored = await filer.inject({ method: 'POST', url: `/api/trash/${d.id}/restore`, payload: {} });
    expect(restored.statusCode).toBe(200);
    expect(await row(d.id)).toMatchObject({ location: 'open_bills', holdAskedBy: null });
  });

  it('the database refuses a hold on a document outside Open Bills', async () => {
    const d = await makeDoc({ location: 'folder' });
    await expect(
      t.db.update(documents).set({ holdAskedBy: 'x', holdBy: filer.ctx.user.id, holdByName: 'x', holdAt: new Date() }).where(eq(documents.id, d.id)),
    ).rejects.toThrow();
  });
});
