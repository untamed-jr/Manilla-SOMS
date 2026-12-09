import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isNotNull } from 'drizzle-orm';
import { normalizeVendorName } from '@manila/shared';
import { auditEntries, bundles, documents, folders, vendors, years } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';

// Plan 1b Review Focus 1 and 2, across every request that can file, restore or move something.

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
type Res = Awaited<ReturnType<Who['inject']>>;
let t: T;
let filer: Who;

const PDF = readFileSync(fileURLToPath(new URL('../../test/fixtures/one-page.pdf', import.meta.url)));

beforeEach(async () => {
  t = await createTestApp();
  filer = await t.as('filer');
});
afterEach(async () => {
  await t.close();
});

function upload(meta: unknown): Promise<Res> {
  const boundary = '----manilaask';
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="meta"\r\n\r\n${JSON.stringify(meta)}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\nContent-Type: application/pdf\r\n\r\n`),
    PDF,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return filer.inject({
    method: 'POST',
    url: '/api/documents',
    payload,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  });
}
const send = (method: 'POST' | 'PUT', url: string, payload?: Record<string, unknown>) =>
  filer.inject({ method, url, ...(payload ? { payload } : {}) });

async function vendor(name: string) {
  const [v] = await t.db
    .insert(vendors)
    .values({ organizationId: TEST_ORG_ID, name, nameKey: normalizeVendorName(name) })
    .returning();
  return v!.id;
}
async function folder(year: number, title: string, o: { vendorId?: string; archived?: boolean; status?: 'open' | 'closed' } = {}) {
  await t.db
    .insert(years)
    .values({ organizationId: TEST_ORG_ID, year, status: o.status ?? 'open' })
    .onConflictDoUpdate({ target: [years.organizationId, years.year], set: { status: o.status ?? 'open' } });
  const [f] = await t.db
    .insert(folders)
    .values({ organizationId: TEST_ORG_ID, year, title, vendorId: o.vendorId ?? null, archivedAt: o.archived ? new Date() : null })
    .returning();
  return f!.id;
}
async function doc(type: 'invoice' | 'receipt', vendorId: string, date: string, o: Partial<typeof documents.$inferInsert> = {}) {
  const [d] = await t.db
    .insert(documents)
    .values({
      organizationId: TEST_ORG_ID,
      sha256: 'a'.repeat(64),
      mime: 'application/pdf',
      sizeBytes: 10,
      originalName: 'a.pdf',
      type,
      vendorId,
      invoiceNumber: type === 'invoice' ? `N-${Math.random()}` : null,
      docDate: date,
      totalCents: 0,
      source: 'upload',
      location: type === 'invoice' ? 'open_bills' : 'unattached',
      createdBy: filer.ctx.user.id,
      ...o,
    })
    .returning();
  return d!.id;
}
/** A Palmwood bundle filed in its own folder for `year`, with one $0.00 invoice and one receipt paid on `paid`. */
async function filedBundle(vendorId: string, year: number, paid: string, archived = false) {
  const folderId = await folder(year, `Palmwood ${year}`, { vendorId, archived });
  const [b] = await t.db
    .insert(bundles)
    .values({ organizationId: TEST_ORG_ID, vendorId, folderId, createdBy: filer.ctx.user.id })
    .returning();
  const receiptId = await doc('receipt', vendorId, paid, { location: 'bundle', bundleId: b!.id });
  await doc('invoice', vendorId, `${year - 1}-12-01`, { location: 'bundle', bundleId: b!.id });
  return { bundleId: b!.id, receiptId };
}

const counts = async () => ({
  vendors: (await t.db.select().from(vendors)).length,
  folders: (await t.db.select().from(folders)).length,
  archived: (await t.db.select().from(folders).where(isNotNull(folders.archivedAt))).length,
  years: (await t.db.select().from(years)).length,
  audit: (await t.db.select().from(auditEntries)).length,
  documents: JSON.stringify(await t.db.select().from(documents).orderBy(documents.id)),
});

const REFUND = { confirmFileWithAmount: true, noPaymentReason: { code: 'card_refund' } };

it('no request without its flag inserts a vendor or a folder, brings one back, or leaves a year behind', async () => {
  const p = await vendor('Palmwood');
  const archivedVendorFolder = await folder(2030, 'Palmwood', { vendorId: p, archived: true });
  const archivedHandMade = await folder(2030, 'Contracts', { archived: true });
  const moving = await filedBundle(p, 2035, '2035-01-10');
  const swapping = await filedBundle(p, 2040, '2040-01-10');
  const inArchived = await filedBundle(p, 2041, '2041-01-10', true);
  const swapInArchived = await filedBundle(p, 2042, '2042-01-10', true);
  const trashedFromGone = await doc('invoice', p, '2037-03-01', {
    location: 'trash',
    trashedFrom: { location: 'folder', folderId: '00000000-0000-4000-8000-0000000000aa', folderYear: 2037 },
  });
  const trashedFromArchived = await doc('invoice', p, '2030-03-01', {
    location: 'trash',
    trashedFrom: { location: 'folder', folderId: archivedVendorFolder, folderYear: 2030 },
  });
  const openZero = await doc('invoice', p, '2038-03-01');
  const filedIn2045 = await doc('invoice', p, '2045-01-15', {
    location: 'folder',
    folderId: await folder(2045, 'Palmwood', { vendorId: p }),
    noPayment: true,
  });
  const editedBundle = await filedBundle(p, 2043, '2043-01-10');
  const patch = (id: string, payload: Record<string, unknown>) => filer.inject({ method: 'PATCH', url: `/api/documents/${id}`, payload });

  const everyFilingRequest: [string, () => Promise<Res>, string][] = [
    [
      'upload an invoice from an unknown vendor',
      () =>
        upload({
          kind: 'invoice',
          vendorName: 'Brand New Co',
          invoiceNumber: '1',
          invoiceDate: '2031-01-01',
          totalCents: 0,
          destination: 'open_bills',
        }),
      'VENDOR_NOT_FOUND',
    ],
    [
      'upload a receipt from an unknown vendor',
      () => upload({ kind: 'receipt', vendorName: 'Brand New Co', paymentDate: '2031-01-01', totalCents: 0 }),
      'VENDOR_NOT_FOUND',
    ],
    [
      "file an unknown vendor's invoice directly",
      () =>
        upload({
          kind: 'invoice',
          vendorName: 'Brand New Co',
          invoiceNumber: '1',
          invoiceDate: '2031-01-01',
          totalCents: 0,
          destination: 'direct',
          confirmCreateFolder: true,
        }),
      'VENDOR_NOT_FOUND',
    ],
    // The new vendor is made in the same transaction as the refusal, so it and its vendor.create entry roll back together.
    [
      "file a new vendor's invoice directly without the folder answer",
      () =>
        upload({
          kind: 'invoice',
          vendorName: 'Brand New Co',
          invoiceNumber: '1',
          invoiceDate: '2031-01-01',
          totalCents: 0,
          destination: 'direct',
          confirmNewVendor: true,
        }),
      'FOLDER_NOT_FOUND',
    ],
    [
      'file a credit memo directly with no folder',
      () =>
        upload({
          kind: 'credit_memo',
          vendorName: 'Palmwood',
          creditMemoNumber: 'C1',
          creditMemoDate: '2031-02-01',
          totalCents: -100,
          destination: 'direct',
          ...REFUND,
        }),
      'FOLDER_NOT_FOUND',
    ],
    [
      'file an invoice directly into an archived folder',
      () =>
        upload({
          kind: 'invoice',
          vendorName: 'Palmwood',
          invoiceNumber: '2',
          invoiceDate: '2030-02-01',
          totalCents: 0,
          destination: 'direct',
          confirmCreateFolder: true,
        }),
      'FOLDER_ARCHIVED',
    ],
    [
      'add an other document to an archived folder',
      () => upload({ kind: 'misc', folderId: archivedHandMade, label: 'W-9' }),
      'FOLDER_ARCHIVED',
    ],
    [
      'bundle into a missing folder',
      async () =>
        send('POST', '/api/bundles', {
          invoiceIds: [await doc('invoice', p, '2031-12-01')],
          receiptIds: [await doc('receipt', p, '2032-01-05')],
        }),
      'FOLDER_NOT_FOUND',
    ],
    [
      'bundle into an archived folder',
      async () =>
        send('POST', '/api/bundles', {
          invoiceIds: [await doc('invoice', p, '2029-12-01')],
          receiptIds: [await doc('receipt', p, '2030-01-05')],
          confirmUnarchive: false,
        }),
      'FOLDER_ARCHIVED',
    ],
    [
      'add a receipt that moves the bundle',
      async () =>
        send('POST', `/api/bundles/${moving.bundleId}/receipts`, {
          receiptId: await doc('receipt', p, '2034-12-20'),
          invoiceIds: [],
          confirmMultipleReceipts: true,
        }),
      'FOLDER_NOT_FOUND',
    ],
    [
      'replace a receipt so the bundle moves',
      async () =>
        send('PUT', `/api/bundles/${swapping.bundleId}/receipts/${swapping.receiptId}`, {
          newReceiptId: await doc('receipt', p, '2036-01-10'),
        }),
      'FOLDER_NOT_FOUND',
    ],
    [
      'add a receipt to a bundle in an archived folder',
      async () =>
        send('POST', `/api/bundles/${inArchived.bundleId}/receipts`, {
          receiptId: await doc('receipt', p, '2041-02-01'),
          invoiceIds: [],
          confirmMultipleReceipts: true,
          confirmCreateFolder: true,
        }),
      'FOLDER_ARCHIVED',
    ],
    [
      'replace a receipt in a bundle in an archived folder',
      async () =>
        send('PUT', `/api/bundles/${swapInArchived.bundleId}/receipts/${swapInArchived.receiptId}`, {
          newReceiptId: await doc('receipt', p, '2042-02-01'),
          confirmCreateFolder: true,
        }),
      'FOLDER_ARCHIVED',
    ],
    ['restore when the folder was deleted', () => send('POST', `/api/trash/${trashedFromGone}/restore`), 'FOLDER_NOT_FOUND'],
    ['restore into an archived folder', () => send('POST', `/api/trash/${trashedFromArchived}/restore`, {}), 'FOLDER_ARCHIVED'],
    [
      "make a new folder with an archived folder's name",
      () => send('POST', '/api/folders', { year: 2030, title: 'CONTRACTS' }),
      'FOLDER_ARCHIVED',
    ],
    [
      'make a new folder named like a vendor whose folder is archived',
      () => send('POST', '/api/folders', { year: 2030, title: 'Palmwood, Inc.' }),
      'FOLDER_ARCHIVED',
    ],
    ['file a bill directly from Open Bills', () => send('POST', `/api/documents/${openZero}/file-directly`), 'FOLDER_NOT_FOUND'],
    ["edit an open bill's vendor to an unknown one", () => patch(openZero, { vendorName: 'Brand New Co' }), 'VENDOR_NOT_FOUND'],
    ["edit a filed document's date into a year with no folder", () => patch(filedIn2045, { docDate: '2039-01-01' }), 'FOLDER_NOT_FOUND'],
    [
      "edit a filed document's vendor to a new one without the folder answer",
      () => patch(filedIn2045, { vendorName: 'Brand New Co', confirmNewVendor: true }),
      'FOLDER_NOT_FOUND',
    ],
    ["edit a filed document's date into an archived folder", () => patch(filedIn2045, { docDate: '2030-06-01' }), 'FOLDER_ARCHIVED'],
    ["edit a receipt's date so its bundle moves", () => patch(editedBundle.receiptId, { docDate: '2044-01-01' }), 'FOLDER_NOT_FOUND'],
  ];

  for (const [what, attempt, code] of everyFilingRequest) {
    const before = await counts();
    const res = await attempt();
    expect(res.statusCode, what).toBe(409);
    expect(res.json().error.code, what).toBe(code);
    const after = await counts();
    // A bundle request makes its own new documents first; everything else must be exactly as before.
    if (!/^(bundle|add a receipt|replace)/.test(what)) expect(after.documents, what).toBe(before.documents);
    expect({ ...after, documents: undefined }, what).toEqual({ ...before, documents: undefined });
  }
});

describe('flags never skip a check', () => {
  const ALL = { confirmMultipleReceipts: true, confirmAmountMismatch: true, confirmCreateFolder: true, confirmUnarchive: true };

  it('keeps INVOICE_NOT_OPEN, MIXED_VENDORS, RECEIPT_IN_USE and YEAR_CLOSED when every flag is set', async () => {
    const p = await vendor('Palmwood');
    const other = await vendor('Ironbark');
    const used = await filedBundle(p, 2027, '2027-01-10');
    const bundledInvoice = (await t.db.select().from(documents)).find((d) => d.bundleId === used.bundleId && d.type === 'invoice')!.id;
    const spare = await folder(2027, 'Spare');
    const all = { ...ALL, useFolderId: spare };
    const post = (invoiceIds: string[], receiptIds: string[]) => send('POST', '/api/bundles', { invoiceIds, receiptIds, ...all });

    const cases: [string, () => Promise<Res>, string][] = [
      ['an invoice already bundled', async () => post([bundledInvoice], [await doc('receipt', p, '2027-02-01')]), 'INVOICE_NOT_OPEN'],
      [
        'two vendors',
        async () => post([await doc('invoice', other, '2027-01-01')], [await doc('receipt', p, '2027-02-01')]),
        'MIXED_VENDORS',
      ],
      ['a receipt already in a bundle', async () => post([await doc('invoice', p, '2027-01-01')], [used.receiptId]), 'RECEIPT_IN_USE'],
    ];
    for (const [what, attempt, code] of cases) expect((await attempt()).json().error.code, what).toBe(code);

    await folder(2025, 'Closed', { status: 'closed' });
    const closed = await post([await doc('invoice', p, '2025-01-01')], [await doc('receipt', p, '2025-02-01')]);
    expect(closed.json().error.code).toBe('YEAR_CLOSED');
    const direct = await upload({
      kind: 'invoice',
      vendorName: 'Palmwood',
      invoiceNumber: 'X',
      invoiceDate: '2025-03-01',
      totalCents: 500,
      destination: 'direct',
      confirmNewVendor: true,
      confirmDuplicate: true,
      ...REFUND,
      ...ALL,
      confirmMultipleReceipts: undefined,
      confirmAmountMismatch: undefined,
    });
    expect(direct.json().error.code).toBe('YEAR_CLOSED');
    expect((await send('POST', '/api/folders', { year: 2025, title: 'New', confirmUnarchive: true })).json().error.code).toBe(
      'YEAR_CLOSED',
    );
    const trashed = await doc('invoice', p, '2025-03-01', {
      location: 'trash',
      trashedFrom: { location: 'folder', folderId: '00000000-0000-4000-8000-0000000000aa', folderYear: 2025 },
    });
    expect(
      (await send('POST', `/api/trash/${trashed}/restore`, { confirmCreateFolder: true, confirmUnarchive: true })).json().error.code,
    ).toBe('YEAR_CLOSED');
    const edited = await doc('invoice', p, '2027-03-01', {
      location: 'folder',
      folderId: (await t.db.select().from(folders).where(isNotNull(folders.vendorId)))[0]!.id,
      noPayment: true,
    });
    const editAll = { confirmCreateFolder: true, confirmUnarchive: true, confirmNewVendor: true, confirmDuplicate: true, ...REFUND };
    const editClosed = await filer.inject({
      method: 'PATCH',
      url: `/api/documents/${edited}`,
      payload: { docDate: '2025-03-01', ...editAll },
    });
    expect(editClosed.json().error.code).toBe('YEAR_CLOSED');
    // Every answer, but no reason (a field this receipt does not have), so the bundle's one-vendor rule is what refuses it.
    const { noPaymentReason: _reason, ...answersOnly } = editAll;
    const member = await filer.inject({
      method: 'PATCH',
      url: `/api/documents/${used.receiptId}`,
      payload: { vendorName: 'Ironbark', ...answersOnly },
    });
    expect(member.json().error).toMatchObject({
      code: 'VALIDATION',
      message: 'This document is part of a bundle, and a bundle has one vendor. Unfile the bundle first, then change the vendor.',
    });
    expect((await t.db.select().from(folders).where(isNotNull(folders.vendorId))).map((f) => f.year)).toEqual([2027]);
  });

  it("refuses useFolderId naming another vendor's folder or another year's, on every request that takes it", async () => {
    const p = await vendor('Palmwood');
    const other = await vendor('Ironbark');
    const theirs = await folder(2027, 'Ironbark', { vendorId: other });
    const lastYear = await folder(2026, 'Spare');
    for (const useFolderId of [theirs, lastYear]) {
      const bundle = await send('POST', '/api/bundles', {
        invoiceIds: [await doc('invoice', p, '2027-01-01')],
        receiptIds: [await doc('receipt', p, '2027-02-01')],
        useFolderId,
      });
      expect(bundle.statusCode).toBe(400);
      const direct = await send('POST', `/api/documents/${await doc('invoice', p, '2027-03-01')}/file-directly`, { useFolderId });
      expect(direct.statusCode).toBe(400);
      const trashed = await doc('invoice', p, '2027-03-01', {
        location: 'trash',
        trashedFrom: { location: 'folder', folderId: '00000000-0000-4000-8000-0000000000aa', folderYear: 2027 },
      });
      expect((await send('POST', `/api/trash/${trashed}/restore`, { useFolderId })).statusCode).toBe(400);
      const edited = await doc('invoice', p, '2026-03-01', { location: 'folder', folderId: lastYear, noPayment: true });
      expect(
        (await filer.inject({ method: 'PATCH', url: `/api/documents/${edited}`, payload: { docDate: '2027-03-01', useFolderId } }))
          .statusCode,
      ).toBe(400);
    }
    expect((await t.db.select().from(folders)).map((f) => [f.title, f.vendorId])).toEqual([
      ['Ironbark', other],
      ['Spare', null],
    ]);
  });
});
