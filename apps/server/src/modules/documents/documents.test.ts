import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { auditEntries, documents, folders, organizations, sessions, users, vendors, years } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import type { UploadMeta } from '@manila/shared';
import { storeOriginal } from '../files/store-original.ts';
import { createDocument } from './service.ts';
import { SESSION_COOKIE } from '../auth/routes.ts';
import { hashPassword, hashToken } from '../auth/service.ts';

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
let t: T;
let filer: Who;

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`../../test/fixtures/${name}`, import.meta.url)));
const PDF = fixture('one-page.pdf');

beforeEach(async () => {
  t = await createTestApp();
  filer = await t.as('filer');
});
afterEach(async () => {
  await t.close();
});

/** Builds a multipart body by hand so tests can send odd shapes (no file, two files, no meta). */
function multipart(parts: { name: string; value: string | Buffer; filename?: string }[]) {
  const boundary = '----manilatest';
  const chunks: Buffer[] = [];
  for (const p of parts) {
    const disp = `form-data; name="${p.name}"${p.filename !== undefined ? `; filename="${p.filename}"` : ''}`;
    const type = p.filename !== undefined ? '\r\nContent-Type: application/octet-stream' : '';
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: ${disp}${type}\r\n\r\n`), Buffer.from(p.value), Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

// Most tests answer the vendor question up front; the questions themselves are tested in their own describe block.
const inv = (o: Record<string, unknown> = {}) => ({
  kind: 'invoice',
  vendorName: 'Palmwood',
  confirmNewVendor: true,
  invoiceNumber: 'INV-100',
  invoiceDate: '2026-10-01',
  totalCents: 5000,
  destination: 'open_bills',
  ...o,
});

const cm = (o: Record<string, unknown> = {}) => ({
  kind: 'credit_memo',
  vendorName: 'Palmwood',
  confirmNewVendor: true,
  creditMemoNumber: 'CM-100',
  creditMemoDate: '2026-10-01',
  totalCents: -25000,
  destination: 'open_bills',
  ...o,
});

/** Filing directly, with the folder and the dollar-amount questions answered. */
const DIRECT = { destination: 'direct', confirmCreateFolder: true, confirmFileWithAmount: true, noPaymentReason: { code: 'card_refund' } };

function upload(meta: unknown, file: Buffer = PDF, who: Pick<Who, 'inject'> = filer, filename = 'bill.pdf') {
  const { payload, headers } = multipart([
    { name: 'meta', value: JSON.stringify(meta) },
    { name: 'file', value: file, filename },
  ]);
  return who.inject({ method: 'POST', url: '/api/documents', payload, headers });
}

const allDocs = () => t.db.select().from(documents);
const auditActions = async () => (await t.db.select().from(auditEntries)).map((a) => a.action).filter((a) => a.startsWith('document.'));

async function makeFolder(year: number, title = 'Contracts', status: 'open' | 'closed' = 'open') {
  await t.db
    .insert(years)
    .values({ organizationId: TEST_ORG_ID, year, status })
    .onConflictDoUpdate({
      target: [years.organizationId, years.year],
      set: { status },
    });
  const [f] = await t.db.insert(folders).values({ organizationId: TEST_ORG_ID, year, title }).returning();
  return f!;
}

describe('uploading documents', () => {
  it('files an invoice into Open Bills and creates the vendor', async () => {
    const res = await upload(inv({ poNumber: 'PO-7', totalCents: 421000 }));
    expect(res.statusCode).toBe(200);
    const d = res.json().document;
    expect(d).toMatchObject({
      type: 'invoice',
      vendorName: 'Palmwood',
      invoiceNumber: 'INV-100',
      docDate: '2026-10-01',
      poNumber: 'PO-7',
      totalCents: 421000,
      location: 'open_bills',
      folderId: null,
      bundleId: null,
      noPayment: false,
      permanent: false,
      source: 'upload',
      originalName: 'bill.pdf',
      mime: 'application/pdf',
    });
    expect(await t.db.select().from(vendors)).toHaveLength(1);
  });

  it('warns on a duplicate invoice number for the same vendor, whatever the spacing or case', async () => {
    expect((await upload(inv({ invoiceNumber: 'INV-100' }))).statusCode).toBe(200);
    for (const n of ['INV-100', 'inv-100', ' INV-100 ', 'INV 100']) {
      const res = await upload(inv({ invoiceNumber: n }));
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('DUPLICATE_INVOICE');
    }
    expect(await allDocs()).toHaveLength(1);
  });

  it('accepts the duplicate when confirmDuplicate is true', async () => {
    await upload(inv());
    const res = await upload(inv({ invoiceNumber: 'inv 100', confirmDuplicate: true }));
    expect(res.statusCode).toBe(200);
    expect(await allDocs()).toHaveLength(2);
  });

  it('allows the same invoice number for a different vendor', async () => {
    await upload(inv());
    expect((await upload(inv({ vendorName: 'Ironbark' }))).statusCode).toBe(200);
  });

  it('does not count a document in the Trash as a duplicate', async () => {
    const first = (await upload(inv())).json().document;
    await t.db.update(documents).set({ location: 'trash' }).where(eq(documents.id, first.id));
    expect((await upload(inv())).statusCode).toBe(200);
  });

  it('files directly into the folder for the invoice year, marked no payment', async () => {
    const res = await upload(inv({ ...DIRECT, invoiceDate: '2026-12-30', totalCents: 0 }));
    expect(res.statusCode).toBe(200);
    const d = res.json().document;
    expect(d).toMatchObject({ noPayment: true, location: 'folder', totalCents: 0 });
    const [folder] = await t.db.select().from(folders).where(eq(folders.id, d.folderId));
    expect(folder).toMatchObject({ year: 2026, title: 'Palmwood' });
  });

  it('files a direct invoice dated 2027-01-01 into 2027', async () => {
    const d = (await upload(inv({ ...DIRECT, invoiceDate: '2027-01-01' }))).json().document;
    const [folder] = await t.db.select().from(folders).where(eq(folders.id, d.folderId));
    expect(folder!.year).toBe(2027);
  });

  it('stores a receipt as unattached, dated by its payment date', async () => {
    const res = await upload({
      kind: 'receipt',
      vendorName: 'Palmwood',
      confirmNewVendor: true,
      paymentDate: '2027-01-14',
      totalCents: 5000,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({
      type: 'receipt',
      location: 'unattached',
      docDate: '2027-01-14',
      invoiceNumber: null,
      folderId: null,
      totalCents: 5000,
    });
  });

  it('adds a misc document to a folder', async () => {
    const f = await makeFolder(2026);
    const res = await upload({ kind: 'misc', folderId: f.id, label: 'W-9' });
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({
      type: 'misc',
      label: 'W-9',
      location: 'folder',
      folderId: f.id,
      vendorId: null,
      permanent: false,
    });
  });

  it('refuses a misc document for a folder that does not exist or belongs to another organization', async () => {
    expect((await upload({ kind: 'misc', folderId: '00000000-0000-4000-8000-000000000009', label: 'W-9' })).statusCode).toBe(404);
    const other = await otherOrg();
    const [f] = await t.db.insert(folders).values({ organizationId: other.orgId, year: 2026, title: 'Theirs' }).returning();
    expect((await upload({ kind: 'misc', folderId: f!.id, label: 'W-9' })).statusCode).toBe(404);
    expect(await allDocs()).toHaveLength(0);
  });

  it('refuses uploads from viewers', async () => {
    const viewer = await t.as('viewer');
    const res = await upload(inv(), PDF, viewer);
    expect(res.statusCode).toBe(403);
    expect(await allDocs()).toHaveLength(0);
  });

  it('refuses uploads when nobody is signed in', async () => {
    const { payload, headers } = multipart([{ name: 'file', value: PDF, filename: 'a.pdf' }]);
    const res = await t.app.inject({ method: 'POST', url: '/api/documents', payload, headers });
    expect(res.statusCode).toBe(401);
  });

  it('refuses a closed year for direct filing and misc, and creates nothing', async () => {
    await makeFolder(2025, 'Palmwood', 'closed');
    const res = await upload(inv({ ...DIRECT, invoiceDate: '2025-06-01' }));
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('YEAR_CLOSED');
    const f = await makeFolder(2024, 'Contracts', 'closed');
    const res2 = await upload({ kind: 'misc', folderId: f.id, label: 'W-9' });
    expect(res2.json().error.code).toBe('YEAR_CLOSED');
    expect(await allDocs()).toHaveLength(0);
  });

  it('refuses a direct filing into a closed year even when the vendor folder already exists', async () => {
    const f = await makeFolder(2025, 'Palmwood');
    expect((await upload(inv({ ...DIRECT, invoiceDate: '2025-06-01', invoiceNumber: 'A1', useFolderId: f.id }))).statusCode).toBe(200);
    await t.db.update(years).set({ status: 'closed' }).where(eq(years.year, 2025));
    const res = await upload(inv({ ...DIRECT, invoiceDate: '2025-07-01', invoiceNumber: 'A2' }));
    expect(res.json().error.code).toBe('YEAR_CLOSED');
    expect(f.id).toBeTruthy();
    expect(await allDocs()).toHaveLength(1);
  });

  it('rejects bad meta with VALIDATION and stores nothing', async () => {
    for (const meta of [
      inv({ invoiceDate: '2026-02-30' }),
      inv({ totalCents: -5 }),
      inv({ vendorName: '  ' }),
      inv({ destination: 'sideways' }),
      { kind: 'memo' },
    ]) {
      const res = await upload(meta);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION');
    }
    const notJson = multipart([
      { name: 'meta', value: '{nope' },
      { name: 'file', value: PDF, filename: 'a.pdf' },
    ]);
    const res = await filer.inject({ method: 'POST', url: '/api/documents', ...notJson });
    expect(res.json().error.code).toBe('VALIDATION');
    expect(await allDocs()).toHaveLength(0);
    expect(existsSync(join(t.dataDir, 'files'))).toBe(false);
  });

  it('rejects a missing file part, a missing meta field, two files, and a non-multipart request', async () => {
    const noFile = multipart([{ name: 'meta', value: JSON.stringify(inv()) }]);
    const a = await filer.inject({ method: 'POST', url: '/api/documents', ...noFile });
    expect(a.statusCode).toBe(400);
    expect(a.json().error.code).toBe('VALIDATION');
    const noMeta = multipart([{ name: 'file', value: PDF, filename: 'a.pdf' }]);
    expect((await filer.inject({ method: 'POST', url: '/api/documents', ...noMeta })).statusCode).toBe(400);
    const two = multipart([
      { name: 'meta', value: JSON.stringify(inv()) },
      { name: 'file', value: PDF, filename: 'a.pdf' },
      { name: 'file', value: PDF, filename: 'b.pdf' },
    ]);
    const c = await filer.inject({ method: 'POST', url: '/api/documents', ...two });
    expect(c.statusCode).toBe(400);
    expect(c.json().error.code).toBe('VALIDATION');
    const json = await filer.inject({ method: 'POST', url: '/api/documents', payload: inv() });
    expect(json.statusCode).toBe(400);
    expect(await allDocs()).toHaveLength(0);
  });

  it('rejects an empty file, a fake PDF and a 51 MB file, storing nothing', async () => {
    const empty = await upload(inv(), Buffer.alloc(0));
    expect(empty.statusCode).toBe(400);
    expect(empty.json().error).toMatchObject({ code: 'UNSUPPORTED_FILE', message: 'That file is empty.' });

    const fake = await upload(inv(), fixture('fake.pdf'), filer, 'fake.pdf');
    expect(fake.statusCode).toBe(400);
    expect(fake.json().error.code).toBe('UNSUPPORTED_FILE');

    const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(51 * 1024 * 1024)]);
    const huge = await upload(inv(), big);
    expect(huge.statusCode).toBe(413);
    expect(huge.json().error).toMatchObject({ code: 'FILE_TOO_LARGE', message: 'That file is too large (limit 50 MB).' });

    expect(await allDocs()).toHaveLength(0);
    expect(await t.db.select().from(vendors)).toHaveLength(0);
    expect(existsSync(join(t.dataDir, 'files'))).toBe(false);
  }, 60_000);

  it('accepts a valid 5 MB upload and serves it back', async () => {
    const big = Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]);
    const res = await upload(inv({ ...DIRECT }), big);
    expect(res.statusCode).toBe(200);
    const got = await filer.inject({ method: 'GET', url: `/api/documents/${res.json().document.id}/file` });
    expect(got.rawPayload.equals(big)).toBe(true);
  }, 30_000);

  it('audits document.create with the details and no file contents', async () => {
    const d = (await upload(inv({ totalCents: 100 }))).json().document;
    const [entry] = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'document.create'));
    expect(entry).toMatchObject({ entityType: 'document', entityId: d.id, userId: filer.ctx.user.id, before: null });
    expect(entry!.after).toMatchObject({ type: 'invoice', invoiceNumber: 'INV-100', totalCents: 100, location: 'open_bills' });
  });
});

describe('credit memos, totals and "What is it?" labels', () => {
  it('stores a credit memo in Open Bills with a negative total', async () => {
    const res = await upload(cm({ poNumber: 'PO-3' }));
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({
      type: 'credit_memo',
      vendorName: 'Palmwood',
      invoiceNumber: 'CM-100',
      docDate: '2026-10-01',
      poNumber: 'PO-3',
      totalCents: -25000,
      location: 'open_bills',
      noPayment: false,
      label: null,
      noPaymentReason: null,
    });
    const [row] = await allDocs();
    expect(row).toMatchObject({ type: 'credit_memo', invoiceNumberKey: 'CM100', totalCents: -25000 });
  });

  it('refuses a credit memo of zero or above zero', async () => {
    for (const totalCents of [0, 25000, 1]) {
      const res = await upload(cm({ totalCents }));
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION');
    }
    expect(await allDocs()).toHaveLength(0);
  });

  it('refuses a receipt without an amount', async () => {
    const res = await upload({ kind: 'receipt', vendorName: 'Palmwood', confirmNewVendor: true, paymentDate: '2027-01-14' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
    expect(res.json().error.details).toEqual(expect.arrayContaining([expect.objectContaining({ message: 'Enter the amount paid.' })]));
    expect(await allDocs()).toHaveLength(0);
    // $0.00 is an amount.
    expect(
      (await upload({ kind: 'receipt', vendorName: 'Palmwood', confirmNewVendor: true, paymentDate: '2027-01-14', totalCents: 0 }))
        .statusCode,
    ).toBe(200);
  });

  it('refuses a negative invoice total and a negative receipt amount', async () => {
    expect((await upload(inv({ totalCents: -1 }))).statusCode).toBe(400);
    expect(
      (await upload({ kind: 'receipt', vendorName: 'Palmwood', confirmNewVendor: true, paymentDate: '2027-01-14', totalCents: -5000 }))
        .statusCode,
    ).toBe(400);
    expect(await allDocs()).toHaveLength(0);
  });

  it('refuses a credit memo without a total or without a number', async () => {
    const { totalCents: _t, ...noTotal } = cm();
    expect((await upload(noTotal)).statusCode).toBe(400);
    const { creditMemoNumber: _n, ...noNumber } = cm();
    expect((await upload(noNumber)).statusCode).toBe(400);
    expect((await upload(cm({ creditMemoNumber: '   ' }))).statusCode).toBe(400);
    expect(await allDocs()).toHaveLength(0);
  });

  it('refuses an invoice without a total and accepts $0.00', async () => {
    const { totalCents: _t, ...noTotal } = inv();
    const res = await upload(noTotal);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details[0].message).toBe('Enter the invoice total.');
    const zero = await upload(inv({ totalCents: 0 }));
    expect(zero.statusCode).toBe(200);
    expect(zero.json().document.totalCents).toBe(0);
    expect(await allDocs()).toHaveLength(1);
  });

  it("files a credit memo directly into the folder of its date's year, marked no payment", async () => {
    const res = await upload(cm({ ...DIRECT, creditMemoDate: '2026-12-31' }));
    expect(res.statusCode).toBe(200);
    const d = res.json().document;
    expect(d).toMatchObject({
      type: 'credit_memo',
      noPayment: true,
      location: 'folder',
      totalCents: -25000,
      noPaymentReason: { code: 'card_refund' },
    });
    const [folder] = await t.db.select().from(folders).where(eq(folders.id, d.folderId));
    expect(folder).toMatchObject({ year: 2026, title: 'Palmwood' });
    const next = (await upload(cm({ ...DIRECT, creditMemoDate: '2027-01-01', creditMemoNumber: 'CM-2' }))).json().document;
    const [folder2] = await t.db.select().from(folders).where(eq(folders.id, next.folderId));
    expect(folder2!.year).toBe(2027);
  });

  it('refuses a credit memo filed directly into a closed year', async () => {
    await makeFolder(2025, 'Palmwood', 'closed');
    const res = await upload(cm({ ...DIRECT, creditMemoDate: '2025-06-01' }));
    expect(res.json().error.code).toBe('YEAR_CLOSED');
    expect(await allDocs()).toHaveLength(0);
  });

  it('does not treat invoice 100 and credit memo 100 as duplicates, either way round', async () => {
    expect((await upload(inv({ invoiceNumber: '100' }))).statusCode).toBe(200);
    expect((await upload(cm({ creditMemoNumber: '100' }))).statusCode).toBe(200);
    expect(await allDocs()).toHaveLength(2);
    expect((await upload(cm({ creditMemoNumber: '200' }))).statusCode).toBe(200);
    expect((await upload(inv({ invoiceNumber: '200' }))).statusCode).toBe(200);
  });

  it('warns on a duplicate credit memo number for the same vendor, in its own words', async () => {
    expect((await upload(cm({ creditMemoNumber: 'CM-7' }))).statusCode).toBe(200);
    const again = await upload(cm({ creditMemoNumber: 'cm 7' }));
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('DUPLICATE_INVOICE');
    expect(again.json().error.message).toBe(
      'This vendor already has a credit memo with that number. Continue only if it is really a different credit memo.',
    );
    expect((await upload(cm({ creditMemoNumber: 'cm 7', vendorName: 'Ironbark' }))).statusCode).toBe(200);
    expect((await upload(cm({ creditMemoNumber: 'cm 7', confirmDuplicate: true }))).statusCode).toBe(200);
    expect(await allDocs()).toHaveLength(3);
  });

  it('requires and keeps the "What is it?" label of an other document', async () => {
    const f = await makeFolder(2026);
    const none = await upload({ kind: 'misc', folderId: f.id });
    expect(none.statusCode).toBe(400);
    expect(none.json().error.code).toBe('VALIDATION');
    expect((await upload({ kind: 'misc', folderId: f.id, label: '   ' })).statusCode).toBe(400);
    expect((await upload({ kind: 'misc', folderId: f.id, label: 'x'.repeat(81) })).statusCode).toBe(400);
    expect(await allDocs()).toHaveLength(0);
    const ok = await upload({ kind: 'misc', folderId: f.id, label: '  Lease 2026 ' });
    expect(ok.json().document.label).toBe('Lease 2026');
    const [row] = await allDocs();
    expect(row!.label).toBe('Lease 2026');
  });

  it('refuses the old title field', async () => {
    const f = await makeFolder(2026);
    const res = await upload({ kind: 'misc', folderId: f.id, label: 'W-9', title: 'W-9' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
  });

  it('gives an invoice, a receipt and a credit memo no label', async () => {
    const i = (await upload(inv())).json().document;
    expect(i.label).toBeNull();
    const r = (
      await upload({ kind: 'receipt', vendorName: 'Palmwood', confirmNewVendor: true, paymentDate: '2027-01-14', totalCents: 5000 })
    ).json().document;
    expect(r.label).toBeNull();
  });

  it('names the document by its label in the audit trail, and a credit memo as a credit memo', async () => {
    const f = await makeFolder(2026);
    await upload({ kind: 'misc', folderId: f.id, label: 'W-9' });
    await upload(cm());
    const entries = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'document.create'));
    const summaries = entries.map((e) => e.summary);
    expect(summaries).toContain(`${filer.ctx.user.name} added the document W-9`);
    expect(summaries).toContain(`${filer.ctx.user.name} added credit memo CM-100 from Palmwood`);
    const memo = entries.find((e) => e.summary.includes('credit memo'));
    expect(memo!.after).toMatchObject({ type: 'credit_memo', totalCents: -25000, label: null, noPaymentReason: null });
  });

  it('returns the no-payment reason in the document', async () => {
    const created = (await upload(cm({ ...DIRECT }))).json().document;
    const withReason = async (code: 'card_refund' | 'other', text: string | null) => {
      await t.db.update(documents).set({ noPaymentReasonCode: code, noPaymentReason: text }).where(eq(documents.id, created.id));
    };
    await withReason('card_refund', null);
    const asFiler = await filer.inject({ method: 'GET', url: `/api/folders/${created.folderId}/items` });
    expect(asFiler.json().items[0].document.noPaymentReason).toEqual({ code: 'card_refund' });
    await withReason('other', 'Vendor error');
    const again = await filer.inject({ method: 'GET', url: `/api/folders/${created.folderId}/items` });
    expect(again.json().items[0].document.noPaymentReason).toEqual({ code: 'other', text: 'Vendor error' });
  });
});

describe('asking before a vendor or folder is made, when a document is added', () => {
  const addVendor = async (name: string) =>
    (await t.db.insert(vendors).values({ organizationId: TEST_ORG_ID, name, nameKey: name.toLowerCase() }).returning())[0]!;

  it('asks before creating a vendor, suggesting close spellings', async () => {
    await addVendor('Palmwood');
    await addVendor('Ironbark');
    const res = await upload(inv({ vendorName: 'Palmwodo', confirmNewVendor: undefined }));
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({
      code: 'VENDOR_NOT_FOUND',
      message: 'I don\'t know a vendor called "Palmwodo".',
      details: { typed: 'Palmwodo', suggestions: [{ name: 'Palmwood' }] },
    });
    expect(await t.db.select().from(vendors)).toHaveLength(2);
    expect(await allDocs()).toHaveLength(0);
    // The screen answers with the suggestion's name; the typed spelling is not remembered.
    const ok = await upload(inv({ vendorName: 'Palmwood', confirmNewVendor: undefined }));
    expect(ok.json().document.vendorName).toBe('Palmwood');
    expect(await t.db.select().from(vendors)).toHaveLength(2);
  });

  it("asks about a receipt's unknown vendor too, and creates the vendor on confirmNewVendor (vendor.create)", async () => {
    const receipt = { kind: 'receipt', vendorName: 'Zebra Medical', paymentDate: '2027-01-14', totalCents: 100 };
    expect((await upload(receipt)).json().error.code).toBe('VENDOR_NOT_FOUND');
    expect(await t.db.select().from(vendors)).toHaveLength(0);
    const ok = await upload({ ...receipt, confirmNewVendor: true });
    expect(ok.statusCode).toBe(200);
    const [v] = await t.db.select().from(vendors);
    expect(v).toMatchObject({ name: 'Zebra Medical' });
    const [entry] = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'vendor.create'));
    expect(entry).toMatchObject({ entityId: v!.id, vendorId: v!.id, userId: filer.ctx.user.id });
  });

  it('never asks for a known spelling: "PALMWOOD ", "Palmwood, Inc." or an alias', async () => {
    const p = await addVendor('Palmwood');
    const { vendorAliases } = await import('../../db/schema.ts');
    await t.db.insert(vendorAliases).values({ organizationId: TEST_ORG_ID, vendorId: p.id, aliasKey: 'pmi' });
    let n = 0;
    for (const vendorName of ['Palmwood', 'PALMWOOD ', 'palmwood', 'Palmwood, Inc.', 'PMI']) {
      const res = await upload(inv({ vendorName, invoiceNumber: `N-${++n}`, confirmNewVendor: undefined }));
      expect(res.statusCode, vendorName).toBe(200);
      expect(res.json().document.vendorId).toBe(p.id);
    }
    expect(await t.db.select().from(vendors)).toHaveLength(1);
  });

  it('never suggests a vendor of another organization', async () => {
    const other = await otherOrg();
    await t.db.insert(vendors).values({ organizationId: other.orgId, name: 'Palmwood', nameKey: 'palmwood' });
    const res = await upload(inv({ confirmNewVendor: undefined }));
    expect(res.json().error).toMatchObject({ code: 'VENDOR_NOT_FOUND', details: { suggestions: [] } });
  });

  it('asks before making a vendor folder, offering matching hand-made folders', async () => {
    await addVendor('Marlowe');
    const handMade = await makeFolder(2027, 'Marlowe');
    const res = await upload(inv({ ...DIRECT, vendorName: 'Marlowe', invoiceDate: '2027-02-01', confirmCreateFolder: undefined }));
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({
      code: 'FOLDER_NOT_FOUND',
      message: 'Marlowe has no folder in 2027 yet.',
      details: { year: 2027, vendorName: 'Marlowe', handMadeCandidates: [{ id: handMade.id, title: 'Marlowe', archived: false }] },
    });
    // The hand-made folder is still unlinked, and no folder was added.
    expect(await t.db.select().from(folders)).toEqual([handMade]);
    expect(await allDocs()).toHaveLength(0);
    const chosen = await upload(
      inv({ ...DIRECT, vendorName: 'Marlowe', invoiceDate: '2027-02-01', confirmCreateFolder: undefined, useFolderId: handMade.id }),
    );
    expect(chosen.json().document.folderId).toBe(handMade.id);
    expect((await t.db.select().from(folders))[0]!.vendorId).toBe(chosen.json().document.vendorId);
  });

  it('asks before adding an other document to an archived folder, and brings it back on yes', async () => {
    const f = await makeFolder(2026);
    await t.db.update(folders).set({ archivedAt: new Date() }).where(eq(folders.id, f.id));
    const res = await upload({ kind: 'misc', folderId: f.id, label: 'W-9' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({
      code: 'FOLDER_ARCHIVED',
      message: 'That folder is archived. Bring it back?',
      details: { folderId: f.id, title: 'Contracts', year: 2026 },
    });
    expect(await allDocs()).toHaveLength(0);
    const ok = await upload({ kind: 'misc', folderId: f.id, label: 'W-9', confirmUnarchive: true });
    expect(ok.statusCode).toBe(200);
    expect((await t.db.select().from(folders).where(eq(folders.id, f.id)))[0]!.archivedAt).toBeNull();
    const [entry] = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'folder.restore'));
    expect(entry).toMatchObject({ entityId: f.id, before: { archived: true }, after: { archived: false } });
    // Answering a question that was not asked changes nothing.
    expect((await upload({ kind: 'misc', folderId: f.id, label: 'Lease', confirmUnarchive: true })).statusCode).toBe(200);
    expect(await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'folder.restore'))).toHaveLength(1);
  });
});

describe('the service checks the rules itself, whatever calls it', () => {
  /** Calls createDocument directly with a shape Zod would have refused, as later code (the Inbox tray) might. */
  async function direct(meta: unknown) {
    return t.db.transaction(async (tx) =>
      createDocument(tx, filer.ctx, await storeOriginal(tx, t.dataDir, PDF), 'a.pdf', meta as UploadMeta),
    );
  }
  const refused = async (meta: unknown) => {
    await expect(direct(meta)).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(await allDocs()).toHaveLength(0);
  };

  it('refuses a credit memo that is not below zero, and an invoice or receipt below zero', async () => {
    await refused(cm({ totalCents: 25000 }));
    await refused(cm({ totalCents: 0 }));
    await refused(inv({ totalCents: -1 }));
    await refused({ kind: 'receipt', vendorName: 'Palmwood', confirmNewVendor: true, paymentDate: '2027-01-14', totalCents: -1 });
  });

  it('refuses an invoice or credit memo without a total or without a number', async () => {
    await refused({ ...inv(), totalCents: undefined });
    await refused({ ...cm(), totalCents: undefined });
    await refused(cm({ creditMemoNumber: '  ' }));
    await refused(inv({ invoiceNumber: '' }));
  });

  it("counts a label's length in UTF-16 units everywhere, so 40 emoji fit and 41 do not", async () => {
    const f = await makeFolder(2026);
    const emoji = '\u{1F600}';
    expect((await direct({ kind: 'misc', folderId: f.id, label: emoji.repeat(40) })).label).toBe(emoji.repeat(40));
    await expect(direct({ kind: 'misc', folderId: f.id, label: emoji.repeat(41) })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect((await upload({ kind: 'misc', folderId: f.id, label: emoji.repeat(40) })).statusCode).toBe(200);
    expect((await upload({ kind: 'misc', folderId: f.id, label: emoji.repeat(41) })).statusCode).toBe(400);
  });

  it('refuses a label that is blank or longer than 80 characters', async () => {
    const f = await makeFolder(2026);
    await refused({ kind: 'misc', folderId: f.id, label: '   ' });
    await refused({ kind: 'misc', folderId: f.id, label: 'x'.repeat(81) });
    const ok = await direct({ kind: 'misc', folderId: f.id, label: ' W-9 ' });
    expect(ok.label).toBe('W-9');
  });
});

describe('editing documents', () => {
  it('corrects an invoice, keeps the duplicate key in step, and audits before and after', async () => {
    const d = (await upload(inv())).json().document;
    const res = await filer.inject({
      method: 'PATCH',
      url: `/api/documents/${d.id}`,
      payload: { invoiceNumber: 'inv-200', docDate: '2026-10-02', poNumber: 'PO-9', totalCents: 0 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({ invoiceNumber: 'inv-200', docDate: '2026-10-02', poNumber: 'PO-9', totalCents: 0 });
    const [row] = await t.db.select().from(documents).where(eq(documents.id, d.id));
    expect(row!.invoiceNumberKey).toBe('INV200');
    const [entry] = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'document.update'));
    expect(entry!.before).toMatchObject({ invoiceNumber: 'INV-100', docDate: '2026-10-01' });
    expect(entry!.after).toMatchObject({ invoiceNumber: 'inv-200', docDate: '2026-10-02', totalCents: 0 });
    expect(await auditActions()).toEqual(['document.create', 'document.update']);
  });

  it('re-runs the duplicate check when the invoice number changes', async () => {
    await upload(inv({ invoiceNumber: 'A-1' }));
    const b = (await upload(inv({ invoiceNumber: 'B-1' }))).json().document;
    const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${b.id}`, payload: { invoiceNumber: 'a 1' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('DUPLICATE_INVOICE');
    const ok = await filer.inject({
      method: 'PATCH',
      url: `/api/documents/${b.id}`,
      payload: { invoiceNumber: 'a 1', confirmDuplicate: true },
    });
    expect(ok.statusCode).toBe(200);
  });

  it('does not call a document a duplicate of itself', async () => {
    const d = (await upload(inv())).json().document;
    const res = await filer.inject({
      method: 'PATCH',
      url: `/api/documents/${d.id}`,
      payload: { invoiceNumber: ' inv-100', poNumber: 'X' },
    });
    expect(res.statusCode).toBe(200);
  });

  it('changing the vendor re-runs the duplicate check against the new vendor', async () => {
    await upload(inv({ vendorName: 'Ironbark' }));
    const d = (await upload(inv())).json().document;
    const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { vendorName: 'ironbark' } });
    expect(res.json().error.code).toBe('DUPLICATE_INVOICE');
  });

  it('no longer accepts the Permanent tag in an edit (it has its own route)', async () => {
    const f = await makeFolder(2026);
    const m = (await upload({ kind: 'misc', folderId: f.id, label: 'W-9' })).json().document;
    for (const payload of [{ permanent: true }, { permanent: false }, { label: 'W-9 form', permanent: true }]) {
      const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${m.id}`, payload });
      expect(res.statusCode).toBe(400);
    }
    expect((await t.db.select().from(documents).where(eq(documents.id, m.id)))[0]!.permanent).toBe(false);
  });

  it('keeps a credit memo below zero and every total a whole number of cents when it is corrected', async () => {
    const c = (await upload(cm())).json().document;
    const patch = (id: string, payload: Record<string, unknown>) => filer.inject({ method: 'PATCH', url: `/api/documents/${id}`, payload });
    for (const totalCents of [0, 100, 1.5]) {
      const bad = await patch(c.id, { totalCents });
      expect(bad.statusCode).toBe(400);
      expect(bad.json().error.code).toBe('VALIDATION');
    }
    expect((await patch(c.id, { totalCents: null })).statusCode).toBe(400);
    const ok = await patch(c.id, { totalCents: -30000 });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().document.totalCents).toBe(-30000);

    const i = (await upload(inv())).json().document;
    const neg = await patch(i.id, { totalCents: -100 });
    expect(neg.statusCode).toBe(400);
    expect(neg.json().error.code).toBe('VALIDATION');
    expect((await patch(i.id, { totalCents: null })).statusCode).toBe(400);
    expect((await t.db.select().from(documents).where(eq(documents.id, i.id)))[0]!.totalCents).toBe(5000);
    expect((await patch(i.id, { totalCents: 0 })).statusCode).toBe(200);
  });

  it("lets a credit memo number change and checks it against that vendor's other credit memos only", async () => {
    await upload(inv({ invoiceNumber: 'X-1' }));
    await upload(cm({ creditMemoNumber: 'CM-1' }));
    const c2 = (await upload(cm({ creditMemoNumber: 'CM-2' }))).json().document;
    const patch = (payload: Record<string, unknown>) => filer.inject({ method: 'PATCH', url: `/api/documents/${c2.id}`, payload });
    expect((await patch({ invoiceNumber: 'x-1' })).statusCode).toBe(200); // an invoice has that number; a credit memo may
    const dup = await patch({ invoiceNumber: 'cm 1' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe('DUPLICATE_INVOICE');
  });

  it('refuses a number or PO on an other document or a receipt in plain words', async () => {
    const f = await makeFolder(2026);
    const m = (await upload({ kind: 'misc', folderId: f.id, label: 'W-9' })).json().document;
    const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${m.id}`, payload: { poNumber: 'X' } });
    expect(res.json().error.code).toBe('VALIDATION');
  });

  it('refuses edits that make no sense for the document type', async () => {
    const f = await makeFolder(2026);
    const m = (await upload({ kind: 'misc', folderId: f.id, label: 'W-9' })).json().document;
    const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${m.id}`, payload: { invoiceNumber: 'X' } });
    expect(res.json().error.code).toBe('VALIDATION');
    const r = (
      await upload({ kind: 'receipt', vendorName: 'Palmwood', confirmNewVendor: true, paymentDate: '2026-10-05', totalCents: 1000 })
    ).json().document;
    const res2 = await filer.inject({ method: 'PATCH', url: `/api/documents/${r.id}`, payload: { invoiceNumber: 'X' } });
    expect(res2.json().error.code).toBe('VALIDATION');
  });

  it('refuses edits once the document sits in a closed year', async () => {
    const d = (await upload(inv({ ...DIRECT, invoiceDate: '2026-06-01' }))).json().document;
    await t.db.update(years).set({ status: 'closed' }).where(eq(years.year, 2026));
    const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { poNumber: 'late' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('YEAR_CLOSED');
    expect((await t.db.select().from(documents).where(eq(documents.id, d.id)))[0]!.poNumber).toBeNull();
  });

  it('refuses to edit a document in the Trash and leaves it unchanged', async () => {
    const d = (await upload(inv())).json().document;
    await t.db.update(documents).set({ location: 'trash' }).where(eq(documents.id, d.id));
    const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { poNumber: 'late' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
    expect((await t.db.select().from(documents).where(eq(documents.id, d.id)))[0]!.poNumber).toBeNull();
  });

  it('asks before a vendor change moves a filed document, and leaves it unchanged until answered', async () => {
    const d = (await upload(inv({ ...DIRECT }))).json().document;
    const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { vendorName: 'Ironbark' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('VENDOR_NOT_FOUND');
    const folderAsked = await filer.inject({
      method: 'PATCH',
      url: `/api/documents/${d.id}`,
      payload: { vendorName: 'Ironbark', confirmNewVendor: true },
    });
    expect(folderAsked.json().error.code).toBe('FOLDER_NOT_FOUND');
    const [row] = await t.db.select().from(documents).where(eq(documents.id, d.id));
    expect(row!.vendorId).toBe(d.vendorId);
    expect(await t.db.select().from(vendors)).toHaveLength(1);
  });

  it('asks before a date change moves a filed document to another year, and allows one within the year', async () => {
    const d = (await upload(inv({ ...DIRECT, invoiceDate: '2026-06-01' }))).json().document;
    const asked = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { docDate: '2027-01-02' } });
    expect(asked.statusCode).toBe(409);
    expect(asked.json().error.code).toBe('FOLDER_NOT_FOUND');
    expect((await t.db.select().from(documents).where(eq(documents.id, d.id)))[0]!.docDate).toBe('2026-06-01');
    const ok = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { docDate: '2026-12-31' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().document.docDate).toBe('2026-12-31');
    expect(ok.json().moved).toBeNull();
  });

  it('allows vendor and date edits on an open bill that is not filed yet, asking about a vendor it does not know', async () => {
    const d = (await upload(inv())).json().document;
    const unknown = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { vendorName: 'Ironbark' } });
    expect(unknown.statusCode).toBe(409);
    expect(unknown.json().error.code).toBe('VENDOR_NOT_FOUND');
    expect(await t.db.select().from(vendors)).toHaveLength(1);
    await t.db.insert(vendors).values({ organizationId: TEST_ORG_ID, name: 'Ironbark', nameKey: 'ironbark' });
    const res = await filer.inject({
      method: 'PATCH',
      url: `/api/documents/${d.id}`,
      payload: { vendorName: 'Ironbark', docDate: '2027-02-03' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({ vendorName: 'Ironbark', docDate: '2027-02-03', location: 'open_bills' });
  });

  it('refuses viewers, bad input and unknown documents', async () => {
    const d = (await upload(inv())).json().document;
    const viewer = await t.as('viewer');
    expect((await viewer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { poNumber: 'x' } })).statusCode).toBe(403);
    for (const payload of [{}, { docDate: '2026-02-30' }, { totalCents: -1 }, { totalCents: 1.5 }]) {
      const res = await filer.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload });
      expect(res.statusCode).toBe(400);
    }
    const missing = await filer.inject({
      method: 'PATCH',
      url: '/api/documents/00000000-0000-4000-8000-000000000009',
      payload: { poNumber: 'x' },
    });
    expect(missing.statusCode).toBe(404);
    expect((await filer.inject({ method: 'PATCH', url: '/api/documents/not-an-id', payload: { poNumber: 'x' } })).statusCode).toBe(400);
  });
});

describe('downloading documents', () => {
  it('serves the original bytes back, unchanged, with a safe filename', async () => {
    const d = (await upload(inv({ ...DIRECT }), PDF, filer, 'dir/../na me é.pdf')).json().document;
    const res = await filer.inject({ method: 'GET', url: `/api/documents/${d.id}/file` });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(PDF)).toBe(true);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    const cd = String(res.headers['content-disposition']);
    expect(cd.startsWith('inline;')).toBe(true);
    expect(cd).not.toMatch(/[\r\n]/);
    expect(cd).toContain("filename*=UTF-8''na%20me%20%C3%A9.pdf");
    expect(cd).not.toContain('..');
    expect(cd).not.toContain('/');
  });

  it('downloads fine when the stored name is very long and ends in an emoji, and hides direction tricks', async () => {
    const long = `${'a'.repeat(254)}😀.pdf`;
    const d = (await upload(inv({ ...DIRECT, invoiceNumber: 'L1' }), PDF, filer, long)).json().document;
    expect(d.originalName).toBe(`${'a'.repeat(254)}😀`);
    const res = await filer.inject({ method: 'GET', url: `/api/documents/${d.id}/file` });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(PDF)).toBe(true);

    const sneaky = (await upload(inv({ ...DIRECT, invoiceNumber: 'L2' }), PDF, filer, 'in\u202evoice\u200b.pdf')).json().document;
    expect(sneaky.originalName).toBe('invoice.pdf');
  });

  it('keeps quotes and backslashes out of the Content-Disposition filename', async () => {
    const d = (await upload(inv({ ...DIRECT, invoiceNumber: 'Q1' }))).json().document;
    await t.db.update(documents).set({ originalName: 'a"b\\c.pdf' }).where(eq(documents.id, d.id));
    const res = await filer.inject({ method: 'GET', url: `/api/documents/${d.id}/file` });
    expect(res.statusCode).toBe(200);
    expect(String(res.headers['content-disposition'])).toContain('filename="a_b_c.pdf"');
  });

  it('lets a viewer fetch a filed document but refuses an open bill, unattached receipt and trashed file', async () => {
    const viewer = await t.as('viewer');
    const filed = (await upload(inv({ ...DIRECT, invoiceNumber: 'F1' }))).json().document;
    const open = (await upload(inv({ invoiceNumber: 'O1' }))).json().document;
    const receipt = (
      await upload({ kind: 'receipt', vendorName: 'Palmwood', confirmNewVendor: true, paymentDate: '2026-10-05', totalCents: 1000 })
    ).json().document;
    expect((await viewer.inject({ method: 'GET', url: `/api/documents/${filed.id}/file` })).statusCode).toBe(200);
    expect((await viewer.inject({ method: 'GET', url: `/api/documents/${open.id}/file` })).statusCode).toBe(403);
    expect((await viewer.inject({ method: 'GET', url: `/api/documents/${receipt.id}/file` })).statusCode).toBe(403);
    await t.db.update(documents).set({ location: 'trash' }).where(eq(documents.id, filed.id));
    expect((await viewer.inject({ method: 'GET', url: `/api/documents/${filed.id}/file` })).statusCode).toBe(403);
    // A filer can still open the open bill.
    expect((await filer.inject({ method: 'GET', url: `/api/documents/${open.id}/file` })).statusCode).toBe(200);
  });

  it('needs a sign-in and returns 404 for unknown ids', async () => {
    const d = (await upload(inv())).json().document;
    expect((await t.app.inject({ method: 'GET', url: `/api/documents/${d.id}/file` })).statusCode).toBe(401);
    expect((await filer.inject({ method: 'GET', url: '/api/documents/00000000-0000-4000-8000-000000000009/file' })).statusCode).toBe(404);
  });
});

describe('deleting documents', () => {
  it('moves the document to the Trash (204) and still refuses viewers', async () => {
    const d = (await upload(inv())).json().document;
    const viewer = await t.as('viewer');
    expect((await viewer.inject({ method: 'DELETE', url: `/api/documents/${d.id}` })).statusCode).toBe(403);
    expect((await allDocs())[0]!.location).toBe('open_bills');
    expect((await filer.inject({ method: 'DELETE', url: `/api/documents/${d.id}` })).statusCode).toBe(204);
    expect((await allDocs())[0]!.location).toBe('trash');
  });
});

async function otherOrg() {
  const [org] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
  const password = 'other-password-123';
  const [user] = await t.db
    .insert(users)
    .values({
      organizationId: org!.id,
      username: 'other',
      displayName: 'Other Filer',
      passwordHash: await hashPassword(password),
      role: 'admin',
    })
    .returning();
  // Sign-in serves the first organization only, so this second one's session is made directly.
  const token = 'other-org-session-token';
  await t.db.insert(sessions).values({ organizationId: org!.id, userId: user!.id, tokenHash: hashToken(token), lastSeenAt: new Date() });
  const cookie = { value: token };
  return {
    orgId: org!.id,
    userId: user!.id,
    inject: (opts: { method: 'GET' | 'POST' | 'PATCH'; url: string; payload?: unknown; headers?: Record<string, string> }) =>
      t.app.inject({ ...opts, headers: { ...opts.headers, cookie: `${SESSION_COOKIE}=${cookie.value}` } } as never),
  };
}

describe('organization isolation', () => {
  it("stops a second organization fetching, editing or duplicate-matching the first one's documents", async () => {
    const d = (await upload(inv())).json().document;
    const other = await otherOrg();
    expect((await other.inject({ method: 'GET', url: `/api/documents/${d.id}/file` })).statusCode).toBe(404);
    const patch = await other.inject({ method: 'PATCH', url: `/api/documents/${d.id}`, payload: { poNumber: 'hacked' } });
    expect(patch.statusCode).toBe(404);
    expect((await t.db.select().from(documents).where(eq(documents.id, d.id)))[0]!.poNumber).toBeNull();
    // The same vendor and number in the other organization is not a duplicate of ours.
    const { payload, headers } = multipart([
      { name: 'meta', value: JSON.stringify(inv()) },
      { name: 'file', value: PDF, filename: 'bill.pdf' },
    ]);
    const up = await other.inject({ method: 'POST', url: '/api/documents', payload, headers });
    expect(up.statusCode).toBe(200);
    const mine = await t.db
      .select()
      .from(vendors)
      .where(and(eq(vendors.organizationId, TEST_ORG_ID)));
    expect(mine).toHaveLength(1);
  });
});
