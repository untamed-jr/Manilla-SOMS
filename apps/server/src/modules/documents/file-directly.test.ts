import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { normalizeVendorName } from '@manila/shared';
import { auditEntries, bundles, documents, folders, organizations, vendors, years } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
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

function upload(meta: unknown, who: Pick<Who, 'inject'> = filer) {
  const boundary = '----manilafile';
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="meta"\r\n\r\n${JSON.stringify(meta)}\r\n`),
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="bill.pdf"\r\nContent-Type: application/pdf\r\n\r\n`,
    ),
    PDF,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return who.inject({
    method: 'POST',
    url: '/api/documents',
    payload,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  });
}

async function addVendor(name: string) {
  const [v] = await t.db
    .insert(vendors)
    .values({ organizationId: TEST_ORG_ID, name, nameKey: normalizeVendorName(name) })
    .returning();
  return v!;
}
async function addFolder(year: number, title: string, vendorId: string | null, status: 'open' | 'closed' = 'open') {
  await t.db
    .insert(years)
    .values({ organizationId: TEST_ORG_ID, year, status })
    .onConflictDoUpdate({ target: [years.organizationId, years.year], set: { status } });
  const [f] = await t.db.insert(folders).values({ organizationId: TEST_ORG_ID, year, title, vendorId }).returning();
  return f!;
}

const inv = (o: Record<string, unknown> = {}) => ({
  kind: 'invoice',
  vendorName: 'Palmwood',
  invoiceNumber: '100',
  invoiceDate: '2027-02-01',
  totalCents: 5000,
  destination: 'direct',
  ...o,
});
const cm = (o: Record<string, unknown> = {}) => ({
  kind: 'credit_memo',
  vendorName: 'Palmwood',
  creditMemoNumber: 'CM-1',
  creditMemoDate: '2027-02-01',
  totalCents: -25000,
  destination: 'direct',
  ...o,
});
const REFUND = { confirmFileWithAmount: true, noPaymentReason: { code: 'card_refund' } };
const allDocs = () => t.db.select().from(documents);
const code = (res: { json(): { error: { code: string } } }) => res.json().error.code;

describe('filing away a dollar amount when a document is added', () => {
  beforeEach(async () => {
    const p = await addVendor('Palmwood');
    await addFolder(2027, 'Palmwood', p.id);
  });

  it('asks before filing away an invoice or credit memo with a dollar amount, and stores the reason', async () => {
    const asked = await upload(inv());
    expect(asked.statusCode).toBe(409);
    expect(asked.json().error).toMatchObject({
      code: 'FILE_WITH_AMOUNT',
      message: 'Are you sure you want to file away an invoice with a dollar amount?',
      details: { type: 'invoice', totalCents: 5000 },
    });
    const memo = await upload(cm());
    expect(memo.json().error).toMatchObject({
      code: 'FILE_WITH_AMOUNT',
      message: 'Are you sure you want to file away a credit memo with a dollar amount?',
      details: { type: 'credit_memo', totalCents: -25000 },
    });
    expect(await allDocs()).toHaveLength(0);

    const filed = await upload(inv(REFUND));
    expect(filed.statusCode).toBe(200);
    expect(filed.json().document).toMatchObject({ location: 'folder', noPayment: true, noPaymentReason: { code: 'card_refund' } });
    const other = await upload(cm({ confirmFileWithAmount: true, noPaymentReason: { code: 'other', text: '  Vendor sent a check ' } }));
    expect(other.json().document.noPaymentReason).toEqual({ code: 'other', text: 'Vendor sent a check' });
    const [row] = await t.db.select().from(documents).where(eq(documents.id, other.json().document.id));
    expect(row).toMatchObject({ noPaymentReasonCode: 'other', noPaymentReason: 'Vendor sent a check' });
    const entries = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'document.create'));
    expect(entries.map((e) => e.summary)).toEqual(
      expect.arrayContaining([
        `${filer.ctx.user.name} filed invoice 100 from Palmwood directly, no payment: refunded to our credit card`,
        `${filer.ctx.user.name} filed credit memo CM-1 from Palmwood directly, no payment: Vendor sent a check`,
      ]),
    );
    expect(entries.map((e) => e.after)).toEqual(
      expect.arrayContaining([expect.objectContaining({ noPaymentReason: { code: 'other', text: 'Vendor sent a check' } })]),
    );
  });

  it('refuses the flag without a reason, a reason without the flag, and an "other" reason without text', async () => {
    expect(code(await upload(inv({ confirmFileWithAmount: true })))).toBe('FILE_WITH_AMOUNT');
    expect(code(await upload(inv({ noPaymentReason: { code: 'card_refund' } })))).toBe('FILE_WITH_AMOUNT');
    expect(code(await upload(inv({ confirmFileWithAmount: false, noPaymentReason: { code: 'card_refund' } })))).toBe('FILE_WITH_AMOUNT');
    const noText = await upload(inv({ confirmFileWithAmount: true, noPaymentReason: { code: 'other' } }));
    expect(noText.statusCode).toBe(400);
    expect(code(noText)).toBe('VALIDATION');
    expect((await upload(inv({ confirmFileWithAmount: true, noPaymentReason: { code: 'other', text: '   ' } }))).statusCode).toBe(400);
    expect((await upload(inv({ confirmFileWithAmount: true, noPaymentReason: { code: 'other', text: 'x'.repeat(121) } }))).statusCode).toBe(
      400,
    );
    expect(await allDocs()).toHaveLength(0);
  });

  it('files a $0.00 invoice directly without asking, and keeps no reason for it', async () => {
    const res = await upload(inv({ totalCents: 0 }));
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({ noPayment: true, location: 'folder', noPaymentReason: null });
    const withReason = await upload(inv({ totalCents: 0, invoiceNumber: '101', ...REFUND }));
    expect(withReason.json().document.noPaymentReason).toBeNull();
    const summaries = (await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'document.create'))).map((e) => e.summary);
    expect(summaries).toContain(`${filer.ctx.user.name} filed invoice 101 from Palmwood directly, no payment`);
  });

  it('does not ask when the invoice goes to Open Bills', async () => {
    const res = await upload(inv({ destination: 'open_bills' }));
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({ location: 'open_bills', noPayment: false, noPaymentReason: null });
  });

  it('asks the questions in order: vendor, duplicate, dollar amount, folder', async () => {
    await upload(inv({ invoiceNumber: '7', ...REFUND }));
    const steps = [
      [{ vendorName: 'Palmwodo' }, 'VENDOR_NOT_FOUND'],
      [{ vendorName: 'Palmwood' }, 'DUPLICATE_INVOICE'],
      [{ confirmDuplicate: true }, 'FILE_WITH_AMOUNT'],
      [REFUND, 'FOLDER_NOT_FOUND'],
    ] as const;
    let body: Record<string, unknown> = inv({ invoiceNumber: '7', invoiceDate: '2028-03-01', vendorName: 'Palmwodo' });
    for (const [answer, expected] of steps) {
      body = { ...body, ...answer };
      expect(code(await upload(body))).toBe(expected);
    }
    const done = await upload({ ...body, confirmCreateFolder: true });
    expect(done.statusCode).toBe(200);
    expect(await t.db.select().from(vendors)).toHaveLength(1);
  });
});

describe('File directly from Open Bills', () => {
  const fileDirectly = (id: string, payload?: Record<string, unknown>, who: Pick<Who, 'inject'> = filer) =>
    who.inject({ method: 'POST', url: `/api/documents/${id}/file-directly`, ...(payload ? { payload } : {}) });
  let vendorId: string;

  async function openBill(o: Partial<typeof documents.$inferInsert> = {}) {
    const [d] = await t.db
      .insert(documents)
      .values({
        organizationId: TEST_ORG_ID,
        sha256: 'a'.repeat(64),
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

  beforeEach(async () => {
    vendorId = (await addVendor('Palmwood')).id;
  });

  it('files a bill in one click, asking the same questions, then the folder question', async () => {
    const d = await openBill();
    const first = await fileDirectly(d.id);
    expect(first.statusCode).toBe(409);
    expect(first.json().error).toMatchObject({ code: 'FILE_WITH_AMOUNT', details: { type: 'invoice', totalCents: 5000 } });
    const second = await fileDirectly(d.id, REFUND);
    expect(second.json().error).toMatchObject({ code: 'FOLDER_NOT_FOUND', message: 'Palmwood has no folder in 2027 yet.' });
    expect(await t.db.select().from(folders)).toHaveLength(0);
    expect((await allDocs())[0]).toMatchObject({ location: 'open_bills', noPayment: false, noPaymentReasonCode: null });

    const done = await fileDirectly(d.id, { ...REFUND, confirmCreateFolder: true });
    expect(done.statusCode).toBe(200);
    const [folder] = await t.db.select().from(folders);
    expect(done.json().document).toMatchObject({
      id: d.id,
      location: 'folder',
      folderId: folder!.id,
      noPayment: true,
      noPaymentReason: { code: 'card_refund' },
    });
    expect(folder).toMatchObject({ year: 2027, title: 'Palmwood', vendorId });
    // The answer names the folder the bill went into, so the screen can say where it is.
    expect(done.json().folder).toEqual({ id: folder!.id, title: 'Palmwood', year: 2027 });
    const [entry] = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'document.file_directly'));
    expect(entry).toMatchObject({ entityId: d.id, vendorId, before: { location: 'open_bills', noPaymentReason: null } });
    expect(entry!.after).toMatchObject({ location: 'folder', noPayment: true, noPaymentReason: { code: 'card_refund' } });
    expect(entry!.summary).toBe(`${filer.ctx.user.name} filed invoice 100 from Palmwood directly, no payment: refunded to our credit card`);
  });

  it('files a credit memo with a reason in words, and a $0.00 invoice without a question or a body', async () => {
    await addFolder(2027, 'Palmwood', vendorId);
    const memo = await openBill({ type: 'credit_memo', invoiceNumber: 'CM-7', invoiceNumberKey: 'CM7', totalCents: -1500 });
    expect(code(await fileDirectly(memo.id))).toBe('FILE_WITH_AMOUNT');
    const res = await fileDirectly(memo.id, {
      confirmFileWithAmount: true,
      noPaymentReason: { code: 'other', text: 'Used on the next order' },
    });
    expect(res.json().document).toMatchObject({ location: 'folder', noPaymentReason: { code: 'other', text: 'Used on the next order' } });
    const zero = await openBill({ invoiceNumber: '0', invoiceNumberKey: '0', totalCents: 0 });
    const z = await fileDirectly(zero.id);
    expect(z.statusCode).toBe(200);
    expect(z.json().document).toMatchObject({ location: 'folder', noPayment: true, noPaymentReason: null });
    const summaries = (await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'document.file_directly'))).map(
      (e) => e.summary,
    );
    expect(summaries).toContain(`${filer.ctx.user.name} filed credit memo CM-7 from Palmwood directly, no payment: Used on the next order`);
    expect(summaries).toContain(`${filer.ctx.user.name} filed invoice 0 from Palmwood directly, no payment`);
  });

  it('refuses one-click File directly for a receipt or a bundled invoice, with every answer given', async () => {
    const all = { ...REFUND, confirmCreateFolder: true, confirmUnarchive: true };
    const receipt = await openBill({ type: 'receipt', invoiceNumber: null, invoiceNumberKey: null, location: 'unattached' });
    const f = await addFolder(2027, 'Palmwood', vendorId);
    const [b] = await t.db
      .insert(bundles)
      .values({ organizationId: TEST_ORG_ID, vendorId, folderId: f.id, createdBy: filer.ctx.user.id })
      .returning();
    const bundled = await openBill({ location: 'bundle', bundleId: b!.id });
    const filed = await openBill({ location: 'folder', folderId: f.id, noPayment: true, totalCents: 0 });
    for (const d of [receipt, bundled, filed]) {
      const res = await fileDirectly(d.id, all);
      expect(res.statusCode).toBe(409);
      expect(code(res)).toBe('INVOICE_NOT_OPEN');
    }
    expect((await t.db.select().from(documents).where(eq(documents.id, bundled.id)))[0]).toMatchObject({
      location: 'bundle',
      noPayment: false,
    });
  });

  it('refuses a bill made before totals were required, and one with no vendor or date, even with every answer given', async () => {
    const all = { ...REFUND, confirmCreateFolder: true, confirmUnarchive: true };
    const noTotal = await openBill({ invoiceNumber: '123', invoiceNumberKey: '123', totalCents: null });
    const res = await fileDirectly(noTotal.id, all);
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatchObject({
      code: 'VALIDATION',
      message: 'Invoice 123 from Palmwood has no total. Add it with Edit details, then try again.',
    });
    for (const o of [{ vendorId: null }, { docDate: null }]) {
      const d = await openBill({ invoiceNumber: 'X', invoiceNumberKey: 'X', ...o });
      const r = await fileDirectly(d.id, all);
      expect(r.statusCode).toBe(400);
      expect(r.json().error.message).toBe('This bill needs its vendor and date before it can be filed. Add them with Edit details.');
    }
    expect(await t.db.select().from(folders)).toEqual([]);
    expect((await allDocs()).every((x) => x.location === 'open_bills')).toBe(true);
  });

  it('refuses a closed year, a viewer, another organization and an unknown id', async () => {
    const all = { ...REFUND, confirmCreateFolder: true, confirmUnarchive: true };
    const d = await openBill({ docDate: '2025-06-01' });
    await addFolder(2025, 'Palmwood', vendorId, 'closed');
    expect(code(await fileDirectly(d.id, all))).toBe('YEAR_CLOSED');
    // A closed year is refused before any question is asked.
    expect(code(await fileDirectly(d.id))).toBe('YEAR_CLOSED');
    expect(code(await upload(inv({ invoiceDate: '2025-07-01', vendorName: 'Unknown Co' })))).toBe('YEAR_CLOSED');
    const viewer = await t.as('viewer');
    expect((await fileDirectly(d.id, all, viewer)).statusCode).toBe(403);
    const [org] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
    const [theirVendor] = await t.db.insert(vendors).values({ organizationId: org!.id, name: 'Palmwood', nameKey: 'palmwood' }).returning();
    const [theirs] = await t.db
      .insert(documents)
      .values({
        ...(await t.db.select().from(documents).where(eq(documents.id, d.id)))[0]!,
        id: undefined,
        organizationId: org!.id,
        vendorId: theirVendor!.id,
        docDate: '2027-01-01',
      })
      .returning();
    expect((await fileDirectly(theirs!.id, all)).statusCode).toBe(404);
    expect((await fileDirectly('00000000-0000-4000-8000-0000000000ff', all)).statusCode).toBe(404);
    expect((await fileDirectly('nope', all)).statusCode).toBe(400);
    expect((await fileDirectly(d.id, { confirmNewVendor: true })).statusCode).toBe(400);
    expect((await allDocs()).every((x) => x.location === 'open_bills')).toBe(true);
  });
});
