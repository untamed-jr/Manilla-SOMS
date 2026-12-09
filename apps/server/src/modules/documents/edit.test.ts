import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { normalizeInvoiceNumber, normalizeVendorName } from '@manila/shared';
import { auditEntries, bundles, documents, folders, organizations, vendors, years } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { testHooks, updateDocument } from './edit.ts';

// Edit details on the server (spec 5.6, Plan 1b Task 7): corrections, the questions they ask, and the moves they make.

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
let t: T;
let filer: Who;

beforeEach(async () => {
  vendorIds.clear();
  t = await createTestApp();
  filer = await t.as('filer');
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

async function setYear(year: number, status: 'open' | 'closed', orgId = TEST_ORG_ID) {
  await t.db
    .insert(years)
    .values({ organizationId: orgId, year, status })
    .onConflictDoUpdate({ target: [years.organizationId, years.year], set: { status } });
}

async function folder(
  year: number,
  title: string,
  o: { vendor?: string; archived?: boolean; status?: 'open' | 'closed'; orgId?: string } = {},
) {
  const orgId = o.orgId ?? TEST_ORG_ID;
  await setYear(year, o.status ?? 'open', orgId);
  const [f] = await t.db
    .insert(folders)
    .values({
      organizationId: orgId,
      year,
      title,
      vendorId: o.vendor ? await vendor(o.vendor, orgId) : null,
      archivedAt: o.archived ? new Date() : null,
    })
    .returning();
  return f!.id;
}

type DocOpts = {
  vendor?: string;
  number?: string;
  date?: string;
  cents?: number | null;
  location?: 'open_bills' | 'unattached' | 'bundle' | 'folder' | 'trash';
  folderId?: string;
  noPayment?: boolean;
  reason?: { code: 'card_refund' } | { code: 'other'; text: string };
  label?: string;
};
async function doc(type: 'invoice' | 'receipt' | 'credit_memo' | 'misc', o: DocOpts = {}): Promise<string> {
  const [d] = await t.db
    .insert(documents)
    .values({
      organizationId: TEST_ORG_ID,
      sha256: 'a'.repeat(64),
      mime: 'application/pdf',
      sizeBytes: 10,
      originalName: `${type}.pdf`,
      type,
      vendorId: type === 'misc' ? null : await vendor(o.vendor ?? 'Palmwood'),
      invoiceNumber: o.number ?? null,
      invoiceNumberKey: o.number ? normalizeInvoiceNumber(o.number) : null,
      docDate: o.date ?? null,
      totalCents: o.cents === undefined ? (type === 'misc' ? null : type === 'credit_memo' ? -1000 : 0) : o.cents,
      label: o.label ?? null,
      source: 'upload',
      location: o.location ?? (type === 'invoice' || type === 'credit_memo' ? 'open_bills' : type === 'receipt' ? 'unattached' : 'folder'),
      folderId: o.folderId ?? null,
      noPayment: o.noPayment ?? false,
      noPaymentReasonCode: o.reason?.code ?? null,
      noPaymentReason: o.reason?.code === 'other' ? o.reason.text : null,
      createdBy: filer.ctx.user.id,
    })
    .returning();
  return d!.id;
}

/** An invoice filed directly (no payment) into `folderId`. */
const filedInvoice = (folderId: string, o: DocOpts = {}) =>
  doc('invoice', { number: '100', date: '2026-12-31', location: 'folder', folderId, noPayment: true, ...o });

const patch = (id: string, payload: Record<string, unknown>, who: Pick<Who, 'inject'> = filer) =>
  who.inject({ method: 'PATCH', url: `/api/documents/${id}`, payload });
const row = async (id: string) => (await t.db.select().from(documents).where(eq(documents.id, id)))[0]!;
const bundleRow = async (id: string) => (await t.db.select().from(bundles).where(eq(bundles.id, id)))[0]!;
const audits = (action: string) => t.db.select().from(auditEntries).where(eq(auditEntries.action, action));
const code = (res: { json(): { error: { code: string } } }) => res.json().error.code;
async function vendorFolder(name: string, year: number) {
  const [f] = await t.db
    .select()
    .from(folders)
    .where(and(eq(folders.organizationId, TEST_ORG_ID), eq(folders.vendorId, await vendor(name)), eq(folders.year, year)));
  return f;
}
const snapshot = async () => ({
  documents: JSON.stringify(await t.db.select().from(documents).orderBy(documents.id)),
  bundles: JSON.stringify(await t.db.select().from(bundles).orderBy(bundles.id)),
  folders: JSON.stringify(await t.db.select().from(folders).orderBy(folders.id)),
  vendors: (await t.db.select().from(vendors)).length,
  years: (await t.db.select().from(years)).length,
  audit: (await t.db.select().from(auditEntries)).length,
});

/** A Palmwood bundle made through the API: one invoice and one receipt, in the vendor's folder for the receipt's year. */
async function makeBundle(o: { invoiceDate?: string; paid?: string; cents?: number } = {}) {
  const invoiceId = await doc('invoice', {
    number: `INV-${Math.random().toString(36).slice(2, 8)}`,
    date: o.invoiceDate ?? '2026-12-18',
    cents: o.cents ?? 0,
  });
  const receiptId = await doc('receipt', { date: o.paid ?? '2027-01-05', cents: o.cents ?? 0 });
  const res = await filer.inject({
    method: 'POST',
    url: '/api/bundles',
    payload: { invoiceIds: [invoiceId], receiptIds: [receiptId], confirmCreateFolder: true },
  });
  expect(res.statusCode).toBe(200);
  return { bundleId: res.json().bundle.id as string, folderId: res.json().bundle.folderId as string, invoiceId, receiptId };
}

// Every answer an edit takes. (A no-payment reason is a field, not an answer.)
const ALL_FLAGS = {
  confirmNewVendor: true,
  confirmDuplicate: true,
  confirmFileWithAmount: true,
  confirmCreateFolder: true,
  confirmUnarchive: true,
};
const BUNDLE_VENDOR = 'This document is part of a bundle, and a bundle has one vendor. Unfile the bundle first, then change the vendor.';

describe('moving a filed document', () => {
  it('moves a directly filed invoice when its date moves into another year', async () => {
    const f26 = await folder(2026, 'Palmwood', { vendor: 'Palmwood' });
    const d = await filedInvoice(f26);
    const res = await patch(d, { docDate: '2027-01-01', confirmCreateFolder: true });
    expect(res.statusCode).toBe(200);
    const f27 = await vendorFolder('Palmwood', 2027);
    expect(res.json()).toMatchObject({
      document: { docDate: '2027-01-01', folderId: f27!.id, location: 'folder', noPayment: true },
      moved: { folderId: f27!.id, title: 'Palmwood', year: 2027 },
      bundleAmountsChanged: false,
    });
    expect((await row(d)).folderId).toBe(f27!.id);
    const [entry] = await audits('document.update');
    expect(entry!.summary).toBe(
      `${filer.ctx.user.name} changed invoice 100 from Palmwood: invoice date 2026-12-31 to 2027-01-01. Moved to the Palmwood folder for 2027.`,
    );
    expect(entry!.before).toMatchObject({ folderId: f26, docDate: '2026-12-31' });
    expect(entry!.after).toMatchObject({
      folderId: f27!.id,
      docDate: '2027-01-01',
      moved: { folderId: f27!.id, title: 'Palmwood', year: 2027 },
      bundleId: null,
      changes: [{ field: 'docDate', name: 'invoice date', before: '2026-12-31', after: '2027-01-01' }],
    });
    expect(await audits('folder.create')).toHaveLength(1);
  });

  it('does not move a document whose date stays in its year, and ignores folder answers then', async () => {
    const f26 = await folder(2026, 'Palmwood', { vendor: 'Palmwood' });
    const d = await filedInvoice(f26, { date: '2026-06-01' });
    const res = await patch(d, { docDate: '2026-12-31', confirmCreateFolder: true, confirmUnarchive: true });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ document: { docDate: '2026-12-31', folderId: f26 }, moved: null });
    expect(await t.db.select().from(folders)).toHaveLength(1);
  });

  it('asks before moving into a year where the vendor has no folder', async () => {
    const f26 = await folder(2026, 'Palmwood', { vendor: 'Palmwood' });
    const handMade = await folder(2028, 'PALMWOOD');
    const d = await filedInvoice(f26);
    const before = await snapshot();
    const asked = await patch(d, { docDate: '2027-03-01' });
    expect(asked.statusCode).toBe(409);
    expect(asked.json().error).toMatchObject({
      code: 'FOLDER_NOT_FOUND',
      message: 'Palmwood has no folder in 2027 yet.',
      details: { vendorName: 'Palmwood', year: 2027, handMadeCandidates: [] },
    });
    // No year, folder or change is left behind.
    expect(await snapshot()).toEqual(before);

    const offered = await patch(d, { docDate: '2028-03-01' });
    expect(offered.json().error.details.handMadeCandidates).toEqual([{ id: handMade, title: 'PALMWOOD', archived: false }]);
    const used = await patch(d, { docDate: '2028-03-01', useFolderId: handMade });
    expect(used.statusCode).toBe(200);
    expect(used.json().moved).toEqual({ folderId: handMade, title: 'PALMWOOD', year: 2028 });
    expect((await t.db.select().from(folders).where(eq(folders.id, handMade)))[0]!.vendorId).toBe(await vendor('Palmwood'));
    expect(await audits('folder.adopt')).toHaveLength(1);
  });

  it('asks before moving into an archived folder, and brings it back on yes', async () => {
    const f26 = await folder(2026, 'Palmwood', { vendor: 'Palmwood' });
    const f27 = await folder(2027, 'Palmwood', { vendor: 'Palmwood', archived: true });
    const d = await filedInvoice(f26);
    const before = await snapshot();
    const asked = await patch(d, { docDate: '2027-01-02', confirmCreateFolder: true });
    expect(asked.statusCode).toBe(409);
    expect(asked.json().error).toMatchObject({
      code: 'FOLDER_ARCHIVED',
      message: 'That folder is archived. Bring it back?',
      details: { folderId: f27, title: 'Palmwood', year: 2027 },
    });
    expect(await snapshot()).toEqual(before);
    const res = await patch(d, { docDate: '2027-01-02', confirmUnarchive: true });
    expect(res.statusCode).toBe(200);
    expect(res.json().moved).toMatchObject({ folderId: f27, year: 2027 });
    expect((await t.db.select().from(folders).where(eq(folders.id, f27)))[0]!.archivedAt).toBeNull();
    expect(await audits('folder.restore')).toHaveLength(1);
  });

  it("moves a filed document to the new vendor's folder, asking first when it has none", async () => {
    const f26 = await folder(2026, 'Palmwood', { vendor: 'Palmwood' });
    await vendor('Ironbark');
    const d = await filedInvoice(f26, { cents: 5000, reason: { code: 'card_refund' } });
    const asked = await patch(d, { vendorName: 'IRONBARK' });
    expect(asked.json().error).toMatchObject({ code: 'FOLDER_NOT_FOUND', message: 'Ironbark has no folder in 2026 yet.' });
    expect((await row(d)).vendorId).toBe(await vendor('Palmwood'));

    const fInv = await folder(2026, 'Ironbark', { vendor: 'Ironbark' });
    const res = await patch(d, { vendorName: 'IRONBARK' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      document: { vendorName: 'Ironbark', folderId: fInv, noPayment: true, noPaymentReason: { code: 'card_refund' } },
      moved: { folderId: fInv, title: 'Ironbark', year: 2026 },
    });
    const [entry] = await audits('document.update');
    expect(entry!.summary).toBe(
      `${filer.ctx.user.name} changed invoice 100 from Palmwood: vendor Palmwood to Ironbark. Moved to the Ironbark folder for 2026.`,
    );
    expect(entry!.vendorId).toBe(await vendor('Ironbark'));
  });

  it('moves a credit memo filed directly the same way', async () => {
    const f26 = await folder(2026, 'Palmwood', { vendor: 'Palmwood' });
    const f27 = await folder(2027, 'Palmwood', { vendor: 'Palmwood' });
    const c = await doc('credit_memo', {
      number: 'CM-1',
      date: '2026-11-01',
      location: 'folder',
      folderId: f26,
      noPayment: true,
      reason: { code: 'card_refund' },
    });
    const res = await patch(c, { docDate: '2027-02-01' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ document: { folderId: f27 }, moved: { year: 2027 } });
  });
});

describe('documents in a bundle', () => {
  it('refuses a vendor change for a document in a bundle, whatever the answers', async () => {
    const b = await makeBundle();
    await vendor('Ironbark');
    await folder(2027, 'Ironbark', { vendor: 'Ironbark' });
    const before = await snapshot();
    for (const id of [b.invoiceId, b.receiptId]) {
      for (const vendorName of ['Ironbark', 'Brand New Co']) {
        const res = await patch(id, { vendorName, ...ALL_FLAGS });
        expect(res.statusCode).toBe(400);
        expect(res.json().error).toMatchObject({ code: 'VALIDATION', message: BUNDLE_VENDOR });
      }
    }
    expect(await snapshot()).toEqual(before);
    // Another spelling of the bundle's own vendor is not a change.
    const same = await patch(b.invoiceId, { vendorName: 'PALMWOOD, Inc.' });
    expect(same.statusCode).toBe(200);
    expect(same.json()).toMatchObject({ moved: null, bundleAmountsChanged: false });
    expect(await audits('document.update')).toHaveLength(0);
  });

  it("moves the bundle when a receipt's new date changes its earliest year", async () => {
    const b = await makeBundle({ paid: '2027-01-05' });
    const before = await snapshot();
    const asked = await patch(b.receiptId, { docDate: '2026-12-31' });
    expect(asked.statusCode).toBe(409);
    expect(asked.json().error).toMatchObject({ code: 'FOLDER_NOT_FOUND', message: 'Palmwood has no folder in 2026 yet.' });
    expect(await snapshot()).toEqual(before);

    const res = await patch(b.receiptId, { docDate: '2026-12-31', confirmCreateFolder: true });
    expect(res.statusCode).toBe(200);
    const f26 = await vendorFolder('Palmwood', 2026);
    expect(res.json()).toMatchObject({
      document: { docDate: '2026-12-31', bundleId: b.bundleId, folderId: null },
      moved: { folderId: f26!.id, title: 'Palmwood', year: 2026 },
    });
    expect((await bundleRow(b.bundleId)).folderId).toBe(f26!.id);
    const got = (await filer.inject({ method: 'GET', url: `/api/bundles/${b.bundleId}` })).json().bundle;
    expect([got.year, got.receiptDate]).toEqual([2026, '2026-12-31']);

    const [move] = await audits('bundle.move');
    expect(move!.entityId).toBe(b.bundleId);
    expect(move!.before).toMatchObject({ folderId: b.folderId, year: 2027 });
    expect(move!.after).toMatchObject({ folderId: f26!.id, year: 2026 });
    expect(move!.summary).toBe(
      `${filer.ctx.user.name} moved the Palmwood bundle paid on 2026-12-31 from 2027 to the Palmwood folder for 2026, because a receipt's date changed`,
    );
    const [entry] = await audits('document.update');
    expect(entry!.after).toMatchObject({ bundleId: b.bundleId, moved: { year: 2026 } });
  });

  it('moves the bundle only when the earliest receipt changes year, and never for an invoice or credit memo date', async () => {
    const b = await makeBundle({ paid: '2027-01-05' });
    const later = await doc('receipt', { date: '2027-02-01' });
    expect(
      (
        await filer.inject({
          method: 'POST',
          url: `/api/bundles/${b.bundleId}/receipts`,
          payload: { receiptId: later, invoiceIds: [], confirmMultipleReceipts: true },
        })
      ).statusCode,
    ).toBe(200);
    await folder(2028, 'Palmwood', { vendor: 'Palmwood' });
    // The later receipt moving into 2028 leaves the earliest in 2027.
    const kept = await patch(later, { docDate: '2028-01-03' });
    expect(kept.json().moved).toBeNull();
    expect((await bundleRow(b.bundleId)).folderId).toBe(b.folderId);
    // An invoice date in another year never moves a bundle.
    const inv = await patch(b.invoiceId, { docDate: '2025-06-01' });
    expect(inv.statusCode).toBe(200);
    expect(inv.json().moved).toBeNull();
    // The earliest receipt moving past the later one: the bundle follows the new earliest (2028-01-03).
    const moved = await patch(b.receiptId, { docDate: '2028-05-01' });
    expect(moved.json().moved).toMatchObject({ year: 2028 });
  });

  it('lets amounts change inside a bundle and reports it without checking', async () => {
    const b = await makeBundle({ cents: 400000 });
    const res = await patch(b.invoiceId, { totalCents: 450000 });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ document: { totalCents: 450000 }, moved: null, bundleAmountsChanged: true });
    const [entry] = await audits('document.update');
    expect(entry!.summary).toMatch(
      /: total \$4,000\.00 to \$4,500\.00 \(in the Palmwood bundle paid on 2027-01-05; amounts not checked again\)\.$/,
    );
    const receipt = await patch(b.receiptId, { totalCents: 10 });
    expect(receipt.json().bundleAmountsChanged).toBe(true);
    const number = await patch(b.invoiceId, { invoiceNumber: 'NEW-1' });
    expect(number.json().bundleAmountsChanged).toBe(false);
    expect((await audits('document.update')).at(-1)!.summary).not.toContain('amounts not checked again');
  });

  it('lets a receipt date edit and an added receipt on one bundle take turns', async () => {
    const b = await makeBundle({ paid: '2027-01-05' });
    await folder(2026, 'Palmwood', { vendor: 'Palmwood' });
    const second = await doc('receipt', { date: '2027-02-01' });
    const [edit, add] = await Promise.all([
      patch(b.receiptId, { docDate: '2026-12-31' }),
      filer.inject({
        method: 'POST',
        url: `/api/bundles/${b.bundleId}/receipts`,
        payload: { receiptId: second, invoiceIds: [], confirmMultipleReceipts: true },
      }),
    ]);
    expect([edit.statusCode, add.statusCode]).toEqual([200, 200]);
    const got = (await filer.inject({ method: 'GET', url: `/api/bundles/${b.bundleId}` })).json().bundle;
    expect(got.year).toBe(2026);
    expect(got.receipts.map((r: { docDate: string }) => r.docDate)).toEqual(['2026-12-31', '2027-02-01']);
  });
});

describe('the questions an edit asks', () => {
  it('asks about an unknown vendor in a correction, for an open bill and a waiting receipt', async () => {
    await vendor('Ironbark');
    for (const id of [await doc('invoice', { number: '1', date: '2027-01-01' }), await doc('receipt', { date: '2027-01-01' })]) {
      const before = await snapshot();
      const asked = await patch(id, { vendorName: 'Ironbrk' });
      expect(asked.statusCode).toBe(409);
      expect(asked.json().error).toMatchObject({
        code: 'VENDOR_NOT_FOUND',
        message: 'I don\'t know a vendor called "Ironbrk".',
        details: { typed: 'Ironbrk', suggestions: [{ name: 'Ironbark' }] },
      });
      expect(await snapshot()).toEqual(before);
      // Choosing a suggestion repeats the request with that name; the typo is not remembered.
      const chosen = await patch(id, { vendorName: 'Ironbark' });
      expect(chosen.json()).toMatchObject({ document: { vendorName: 'Ironbark' }, moved: null });
    }
    const id = await doc('invoice', { number: '2', date: '2027-01-01' });
    const created = await patch(id, { vendorName: 'Brand New Co', confirmNewVendor: true });
    expect(created.statusCode).toBe(200);
    expect(created.json().document.vendorName).toBe('Brand New Co');
    expect(await audits('vendor.create')).toHaveLength(1);
  });

  it("leaves no new vendor behind when a later question stops a filed document's move", async () => {
    const d = await filedInvoice(await folder(2026, 'Palmwood', { vendor: 'Palmwood' }));
    const before = await snapshot();
    const res = await patch(d, { vendorName: 'Brand New Co', confirmNewVendor: true });
    expect(code(res)).toBe('FOLDER_NOT_FOUND');
    expect(await snapshot()).toEqual(before);
  });

  it('re-checks duplicates when the vendor changes', async () => {
    await doc('invoice', { vendor: 'Ironbark', number: 'INV-1', date: '2027-01-01' });
    const d = await doc('invoice', { number: 'inv 1', date: '2027-01-01' });
    const res = await patch(d, { vendorName: 'Ironbark' });
    expect(res.json().error).toMatchObject({ code: 'DUPLICATE_INVOICE', details: { existingId: expect.any(String) } });
    expect((await patch(d, { vendorName: 'Ironbark', confirmDuplicate: true })).statusCode).toBe(200);
  });

  it('asks in the fixed order, and each answer answers only its own question', async () => {
    await vendor('Ironbark');
    await doc('invoice', { vendor: 'Ironbark', number: '100', date: '2027-01-01' });
    const d = await filedInvoice(await folder(2026, 'Palmwood', { vendor: 'Palmwood' }), { cents: 0 });
    const body = { vendorName: 'Ironbark', totalCents: 5000 };
    const before = await snapshot();
    // duplicate, then filing away a dollar amount, then the folder
    expect(code(await patch(d, body))).toBe('DUPLICATE_INVOICE');
    expect(
      code(await patch(d, { ...body, confirmCreateFolder: true, confirmFileWithAmount: true, noPaymentReason: { code: 'card_refund' } })),
    ).toBe('DUPLICATE_INVOICE');
    expect(code(await patch(d, { ...body, confirmDuplicate: true, confirmCreateFolder: true }))).toBe('FILE_WITH_AMOUNT');
    expect(
      code(await patch(d, { ...body, confirmDuplicate: true, confirmFileWithAmount: true, noPaymentReason: { code: 'card_refund' } })),
    ).toBe('FOLDER_NOT_FOUND');
    expect(await snapshot()).toEqual(before);
    const ok = await patch(d, {
      ...body,
      confirmDuplicate: true,
      confirmFileWithAmount: true,
      noPaymentReason: { code: 'card_refund' },
      confirmCreateFolder: true,
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().document).toMatchObject({ vendorName: 'Ironbark', totalCents: 5000, noPaymentReason: { code: 'card_refund' } });
    // And the vendor question comes before all of them.
    const e = await filedInvoice((await vendorFolder('Palmwood', 2026))!.id, { number: '200', cents: 0 });
    expect(
      code(
        await patch(e, {
          vendorName: 'Unknown Co',
          totalCents: 5000,
          confirmDuplicate: true,
          confirmFileWithAmount: true,
          noPaymentReason: { code: 'card_refund' },
          confirmCreateFolder: true,
        }),
      ),
    ).toBe('VENDOR_NOT_FOUND');
  });

  it('changes the no-payment reason, audited, and asks why when a directly filed $0.00 invoice gets a total', async () => {
    const f = await folder(2026, 'Palmwood', { vendor: 'Palmwood' });
    const withAmount = await filedInvoice(f, { cents: 5000, reason: { code: 'card_refund' } });
    const changed = await patch(withAmount, { noPaymentReason: { code: 'other', text: ' Sample, not billed ' } });
    expect(changed.statusCode).toBe(200);
    expect(changed.json().document.noPaymentReason).toEqual({ code: 'other', text: 'Sample, not billed' });
    const [entry] = await audits('document.update');
    expect(entry!.summary).toContain('no-payment reason refunded to our credit card to Sample, not billed');
    expect(entry!.before).toMatchObject({ noPaymentReason: { code: 'card_refund' } });
    expect(entry!.after).toMatchObject({ noPaymentReason: { code: 'other', text: 'Sample, not billed' } });

    const zero = await filedInvoice(f, { number: '200', cents: 0 });
    const before = await snapshot();
    const answersList: Record<string, unknown>[] = [
      {},
      { confirmFileWithAmount: true },
      { noPaymentReason: { code: 'card_refund' } },
      { confirmCreateFolder: true, confirmDuplicate: true },
    ];
    for (const answers of answersList) {
      const asked = await patch(zero, { totalCents: 5000, ...answers });
      expect(asked.statusCode).toBe(409);
      expect(asked.json().error).toMatchObject({
        code: 'FILE_WITH_AMOUNT',
        message: 'Are you sure you want to file away an invoice with a dollar amount?',
        details: { type: 'invoice', totalCents: 5000 },
      });
    }
    expect(
      (await patch(zero, { totalCents: 5000, confirmFileWithAmount: true, noPaymentReason: { code: 'other', text: ' ' } })).statusCode,
    ).toBe(400);
    expect(await snapshot()).toEqual(before);
    const ok = await patch(zero, { totalCents: 5000, confirmFileWithAmount: true, noPaymentReason: { code: 'card_refund' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().document).toMatchObject({ totalCents: 5000, noPaymentReason: { code: 'card_refund' } });

    // A total changing between two dollar amounts asks nothing: it was already filed away with one.
    expect((await patch(withAmount, { totalCents: 7000 })).statusCode).toBe(200);
  });

  it('lets an existing reason be corrected whatever the total, and never cleared', async () => {
    const f = await folder(2026, 'Palmwood', { vendor: 'Palmwood' });
    const d = await filedInvoice(f, { cents: 5000, reason: { code: 'card_refund' } });
    expect((await patch(d, { totalCents: 0 })).json().document.noPaymentReason).toEqual({ code: 'card_refund' });
    const res = await patch(d, { noPaymentReason: { code: 'other', text: 'Sample' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({ totalCents: 0, noPaymentReason: { code: 'other', text: 'Sample' } });
    // A row from before totals were required, with a reason, can have it corrected too.
    const noTotal = await filedInvoice(f, { number: '300', cents: null, reason: { code: 'card_refund' } });
    expect((await patch(noTotal, { noPaymentReason: { code: 'other', text: 'Old' } })).json().document.noPaymentReason).toEqual({
      code: 'other',
      text: 'Old',
    });
    expect((await patch(d, { noPaymentReason: null })).statusCode).toBe(400);
    expect((await row(d)).noPaymentReasonCode).toBe('other');
  });

  it('refuses a no-payment reason where it does not belong', async () => {
    const f = await folder(2026, 'Palmwood', { vendor: 'Palmwood' });
    const open = await doc('invoice', { number: '1', date: '2026-01-01', cents: 500 });
    const zero = await filedInvoice(f, { cents: 0 });
    const noTotal = await filedInvoice(f, { number: '2', cents: null });
    for (const id of [open, zero, noTotal]) {
      const res = await patch(id, { noPaymentReason: { code: 'card_refund' }, confirmFileWithAmount: true });
      expect(res.statusCode).toBe(400);
      expect(code(res)).toBe('VALIDATION');
    }
    expect((await patch(noTotal, { noPaymentReason: { code: 'card_refund' } })).json().error.message).toBe(
      'This document has no dollar amount, so it needs no reason.',
    );
    // An open bill's total changes freely: it is not filed away.
    expect((await patch(open, { totalCents: 900 })).statusCode).toBe(200);
  });
});

describe('fields and their rules', () => {
  it('keeps a credit memo below zero and a receipt amount present', async () => {
    const c = await doc('credit_memo', { number: 'CM-1', date: '2027-01-01' });
    for (const totalCents of [0, 100]) expect(code(await patch(c, { totalCents }))).toBe('VALIDATION');
    expect((await patch(c, { totalCents: -30000 })).json().document.totalCents).toBe(-30000);
    const r = await doc('receipt', { date: '2027-01-01', cents: 1000 });
    expect((await patch(r, { totalCents: null })).statusCode).toBe(400);
    expect(code(await patch(r, { totalCents: -1 }))).toBe('VALIDATION');
    expect((await row(r)).totalCents).toBe(1000);
    expect((await patch(r, { totalCents: 2000, docDate: '2027-01-02' })).json().document).toMatchObject({
      totalCents: 2000,
      docDate: '2027-01-02',
    });
  });

  it('changes the label of an other document, and only that', async () => {
    const f = await folder(2026, 'Contracts');
    const m = await doc('misc', { label: 'W-9', location: 'folder', folderId: f });
    const res = await patch(m, { label: ' Contract ' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ document: { label: 'Contract', folderId: f }, moved: null });
    const [entry] = await audits('document.update');
    expect(entry!.summary).toBe(`${filer.ctx.user.name} changed the document W-9: "What is it?" W-9 to Contract.`);
    for (const payload of [{ vendorName: 'Palmwood' }, { docDate: '2026-01-01' }, { totalCents: 100 }, { invoiceNumber: '1' }]) {
      expect(code(await patch(m, payload))).toBe('VALIDATION');
    }
    expect((await patch(m, { label: 'x'.repeat(81) })).statusCode).toBe(400);
    const i = await doc('invoice', { number: '1', date: '2026-01-01' });
    expect(code(await patch(i, { label: 'W-9' }))).toBe('VALIDATION');
  });

  it('records each changed field before and after in plain English', async () => {
    const d = await doc('invoice', { number: '100', date: '2027-01-03', cents: 40000 });
    const res = await patch(d, { totalCents: 45000, docDate: '2027-01-04', poNumber: '12345-PM', invoiceNumber: '100' });
    expect(res.statusCode).toBe(200);
    const [entry] = await audits('document.update');
    expect(entry!.summary).toBe(
      `${filer.ctx.user.name} changed invoice 100 from Palmwood: total $400.00 to $450.00; invoice date 2027-01-03 to 2027-01-04; PO number (blank) to 12345-PM.`,
    );
    expect((entry!.after as { changes: unknown }).changes).toEqual([
      { field: 'totalCents', name: 'total', before: '$400.00', after: '$450.00' },
      { field: 'docDate', name: 'invoice date', before: '2027-01-03', after: '2027-01-04' },
      { field: 'poNumber', name: 'PO number', before: null, after: '12345-PM' },
    ]);
    expect(entry!.before).toMatchObject({ totalCents: 40000, docDate: '2027-01-03', poNumber: null });
    expect(entry!.after).toMatchObject({ totalCents: 45000, docDate: '2027-01-04', poNumber: '12345-PM', moved: null });
  });

  it('writes nothing when nothing changes', async () => {
    const d = await doc('invoice', { number: '100', date: '2027-01-03' });
    const res = await patch(d, { invoiceNumber: '100', docDate: '2027-01-03', confirmCreateFolder: true });
    expect(res.json()).toMatchObject({ moved: null, bundleAmountsChanged: false });
    expect(await audits('document.update')).toHaveLength(0);
  });

  it('changes nothing when its audit entry cannot be written', async () => {
    const d = await doc('invoice', { number: '100', date: '2027-01-03' });
    const ghost = { ...filer.ctx, user: { ...filer.ctx.user, id: '00000000-0000-4000-8000-0000000000ff' } };
    await expect(t.db.transaction((tx) => updateDocument(tx, ghost, d, { poNumber: 'X' }))).rejects.toThrow();
    expect((await row(d)).poNumber).toBeNull();
  });
});

describe('what an edit may never do', () => {
  it('refuses edits in a closed year, into a closed year, in the Trash, and by a viewer', async () => {
    const closed = await folder(2025, 'Palmwood', { vendor: 'Palmwood', status: 'closed' });
    const inClosed = await filedInvoice(closed, { date: '2025-06-01' });
    const open = await folder(2026, 'Palmwood', { vendor: 'Palmwood' });
    const toClosed = await filedInvoice(open, { number: '200', date: '2026-06-01' });
    const trashed = await doc('invoice', { number: '300', date: '2026-06-01', location: 'trash' });
    const b = await makeBundle({ paid: '2027-01-05' });
    const viewer = await t.as('viewer');
    const before = await snapshot();

    expect(code(await patch(inClosed, { poNumber: 'late', ...ALL_FLAGS }))).toBe('YEAR_CLOSED');
    expect(code(await patch(inClosed, { docDate: '2026-01-01', ...ALL_FLAGS }))).toBe('YEAR_CLOSED');
    expect(code(await patch(toClosed, { docDate: '2025-02-01', ...ALL_FLAGS }))).toBe('YEAR_CLOSED');
    // A closed year is refused before any question is asked.
    expect(code(await patch(toClosed, { docDate: '2025-02-01', vendorName: 'Brand New Co' }))).toBe('YEAR_CLOSED');
    expect(code(await patch(b.receiptId, { docDate: '2025-12-31', ...ALL_FLAGS }))).toBe('YEAR_CLOSED');
    const trash = await patch(trashed, { poNumber: 'late', ...ALL_FLAGS });
    expect([trash.statusCode, code(trash)]).toEqual([400, 'VALIDATION']);
    expect((await patch(toClosed, { poNumber: 'x' }, viewer)).statusCode).toBe(403);
    await expect(t.db.transaction((tx) => updateDocument(tx, viewer.ctx, toClosed, { poNumber: 'x' }))).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(await snapshot()).toEqual(before);

    await setYear(2027, 'closed');
    expect(code(await patch(b.invoiceId, { totalCents: 5, ...ALL_FLAGS }))).toBe('YEAR_CLOSED');
  });

  it('never reaches another organization: its folders, its vendors or its documents', async () => {
    const [org] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
    const theirFolder = await folder(2027, 'Palmwood', { vendor: 'Palmwood', orgId: org!.id });
    await vendor('Ironbark', org!.id);
    const d = await filedInvoice(await folder(2026, 'Palmwood', { vendor: 'Palmwood' }));
    const used = await patch(d, { docDate: '2027-01-02', useFolderId: theirFolder });
    expect([used.statusCode, code(used)]).toEqual([400, 'VALIDATION']);
    const named = await patch(d, { vendorName: 'Ironbark' });
    expect(named.json().error).toMatchObject({ code: 'VENDOR_NOT_FOUND', details: { suggestions: [] } });
    const ghostCtx = { ...filer.ctx, orgId: org!.id };
    await expect(t.db.transaction((tx) => updateDocument(tx, ghostCtx, d, { poNumber: 'X' }))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    // Not found at the first read: a field this invoice does not have would otherwise be the refusal.
    await expect(t.db.transaction((tx) => updateDocument(tx, ghostCtx, d, { label: 'X' }))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await row(d)).folderId).not.toBe(theirFolder);
  });

  it("refuses useFolderId naming another vendor's folder or another year's", async () => {
    const d = await filedInvoice(await folder(2026, 'Palmwood', { vendor: 'Palmwood' }));
    const theirs = await folder(2027, 'Ironbark', { vendor: 'Ironbark' });
    const lastYear = await folder(2026, 'Spare');
    for (const useFolderId of [theirs, lastYear]) {
      const res = await patch(d, { docDate: '2027-01-02', useFolderId, ...ALL_FLAGS });
      expect([res.statusCode, code(res)]).toEqual([400, 'VALIDATION']);
    }
    expect((await row(d)).docDate).toBe('2026-12-31');
  });
});

describe('the year comes from the text of the date', () => {
  // Skipped under mutation testing only: Stryker runs tests in worker threads, where changing TZ has no effect.
  it.skipIf(process.env.STRYKER_MUTATOR_WORKER !== undefined)(
    'gives the same moves with TZ=Pacific/Honolulu and TZ=Asia/Tokyo',
    async () => {
      const original = process.env.TZ;
      try {
        for (const [tz, offset] of [
          ['Pacific/Honolulu', 600],
          ['Asia/Tokyo', -540],
        ] as const) {
          process.env.TZ = tz;
          expect(new Date(Date.UTC(2027, 0, 1)).getTimezoneOffset()).toBe(offset);
          const f26 = (await vendorFolder('Palmwood', 2026))?.id ?? (await folder(2026, 'Palmwood', { vendor: 'Palmwood' }));
          const d = await filedInvoice(f26, { number: `TZ-${tz}`, date: '2026-12-31' });
          const moved = await patch(d, { docDate: '2027-01-01', confirmCreateFolder: true });
          expect([tz, moved.json().moved?.year, moved.json().document.docDate]).toEqual([tz, 2027, '2027-01-01']);

          const b = await makeBundle({ paid: '2027-01-01' });
          const back = await patch(b.receiptId, { docDate: '2026-12-31', confirmCreateFolder: true });
          expect([tz, back.json().moved?.year]).toEqual([tz, 2026]);
          const got = (await filer.inject({ method: 'GET', url: `/api/bundles/${b.bundleId}` })).json().bundle;
          expect([tz, got.year, got.receiptDate]).toEqual([tz, 2026, '2026-12-31']);
        }
      } finally {
        if (original === undefined) delete process.env.TZ;
        else process.env.TZ = original;
      }
    },
  );
});

describe('the checks run again once the document is locked', () => {
  // Another request may change the document between the first read and the locks; the hook plays that request.
  afterEach(() => {
    testHooks.beforeLock = undefined;
  });

  it('refuses when the year was closed after the first read', async () => {
    const d = await filedInvoice(await folder(2026, 'Palmwood', { vendor: 'Palmwood' }));
    testHooks.beforeLock = async (tx) => {
      await tx.update(years).set({ status: 'closed' }).where(eq(years.year, 2026));
    };
    expect(code(await patch(d, { poNumber: 'late' }))).toBe('YEAR_CLOSED');
    expect((await row(d)).poNumber).toBeNull();
  });

  it('refuses when the document was bundled, or its bundle unfiled, after the first read', async () => {
    const b = await makeBundle();
    const open = await doc('invoice', { number: 'LATE-1', date: '2026-12-20' });
    testHooks.beforeLock = async (tx) => {
      await tx.update(documents).set({ location: 'bundle', bundleId: b.bundleId }).where(eq(documents.id, open));
    };
    const bundled = await patch(open, { poNumber: 'x' });
    expect(bundled.json().error).toMatchObject({
      code: 'VALIDATION',
      message: 'This document changed while you were editing it. Refresh and try again.',
    });

    testHooks.beforeLock = async (tx) => {
      await tx.update(documents).set({ location: 'open_bills', bundleId: null }).where(eq(documents.bundleId, b.bundleId));
      await tx.delete(bundles).where(eq(bundles.id, b.bundleId));
    };
    const unfiled = await patch(b.invoiceId, { poNumber: 'x' });
    expect(unfiled.json().error).toMatchObject({
      code: 'VALIDATION',
      message: 'This document changed while you were editing it. Refresh and try again.',
    });
    expect((await row(b.invoiceId)).poNumber).toBeNull();
  });
});
