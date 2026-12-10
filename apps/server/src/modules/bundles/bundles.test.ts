import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { normalizeInvoiceNumber, normalizeVendorName } from '@manila/shared';
import { auditEntries, bundles, documents, folders, organizations, users, vendors, years } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
let t: T;
let filer: Who;
let viewer: Who;

beforeEach(async () => {
  vendorIds.clear();
  t = await createTestApp();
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

type Loc = 'open_bills' | 'unattached' | 'bundle' | 'folder' | 'trash';
type DocOpts = {
  vendor?: string | null;
  number?: string;
  date?: string | null;
  cents?: number | null;
  location?: Loc;
  folderId?: string | null;
  permanent?: boolean;
  orgId?: string;
  createdBy?: string;
  createdAt?: Date;
};
/** A document row. Invoices and receipts are $0.00 unless `cents` says otherwise; `cents: null` makes a row from before totals were required. */
async function doc(type: 'invoice' | 'receipt' | 'credit_memo' | 'misc', o: DocOpts = {}): Promise<string> {
  const orgId = o.orgId ?? TEST_ORG_ID;
  const [d] = await t.db
    .insert(documents)
    .values({
      organizationId: orgId,
      sha256: 'a'.repeat(64),
      mime: 'application/pdf',
      sizeBytes: 10,
      originalName: `${type}.pdf`,
      type,
      vendorId: o.vendor === null ? null : await vendor(o.vendor ?? 'Palmwood', orgId),
      invoiceNumber: o.number ?? null,
      invoiceNumberKey: o.number ? normalizeInvoiceNumber(o.number) : null,
      docDate: o.date === undefined ? null : o.date,
      totalCents: o.cents === undefined ? (type === 'misc' ? null : 0) : o.cents,
      source: 'upload',
      location: o.location ?? (type === 'invoice' || type === 'credit_memo' ? 'open_bills' : type === 'receipt' ? 'unattached' : 'folder'),
      folderId: o.folderId ?? null,
      permanent: o.permanent ?? false,
      createdBy: o.createdBy ?? filer.ctx.user.id,
      ...(o.createdAt ? { createdAt: o.createdAt } : {}),
    })
    .returning();
  return d!.id;
}
const invoice = (number: string, date = '2026-12-18', o: DocOpts = {}) => doc('invoice', { number, date, ...o });
const receipt = (date = '2027-01-05', o: DocOpts = {}) => doc('receipt', { date, ...o });
const creditMemo = (number: string, date = '2026-12-19', o: DocOpts = {}) => doc('credit_memo', { number, date, cents: -1000, ...o });

// These requests answer "Create the folder" up front, so the tests below are about the bundle rules. The folder
// questions are tested in 'asking about the folder' (send `confirmCreateFolder: undefined` to leave it unanswered).
const FOLDER = { confirmCreateFolder: true };
const post = (payload: Record<string, unknown>, who: Pick<Who, 'inject'> = filer) =>
  who.inject({ method: 'POST', url: '/api/bundles', payload: { ...FOLDER, ...payload } });
const addReceipt = (id: string, payload: Record<string, unknown>, who: Pick<Who, 'inject'> = filer) =>
  who.inject({ method: 'POST', url: `/api/bundles/${id}/receipts`, payload: { ...FOLDER, ...payload } });
const replace = (
  id: string,
  receiptId: string,
  newReceiptId: string,
  who: Pick<Who, 'inject'> = filer,
  extra: Record<string, unknown> = {},
) => who.inject({ method: 'PUT', url: `/api/bundles/${id}/receipts/${receiptId}`, payload: { ...FOLDER, newReceiptId, ...extra } });
const unfile = (id: string, who: Pick<Who, 'inject'> = filer) => who.inject({ method: 'POST', url: `/api/bundles/${id}/unfile` });
const getBundle = (id: string, who: Pick<Who, 'inject'> = filer) => who.inject({ method: 'GET', url: `/api/bundles/${id}` });
const items = (folderId: string, who: Pick<Who, 'inject'> = filer) => who.inject({ method: 'GET', url: `/api/folders/${folderId}/items` });

const row = async (id: string) => (await t.db.select().from(documents).where(eq(documents.id, id)))[0]!;
const bundleCount = async () => (await t.db.select().from(bundles)).length;
async function setYear(year: number, status: 'open' | 'closed') {
  await t.db
    .insert(years)
    .values({ organizationId: TEST_ORG_ID, year, status })
    .onConflictDoUpdate({ target: [years.organizationId, years.year], set: { status } });
}
async function vendorFolder(name: string, year: number) {
  const vendorId = await vendor(name);
  const [f] = await t.db
    .select()
    .from(folders)
    .where(and(eq(folders.organizationId, TEST_ORG_ID), eq(folders.vendorId, vendorId), eq(folders.year, year)));
  return f;
}

/** One invoice and one receipt for Palmwood, bundled. Returns the bundle and the ids used. */
async function bundle(o: { invoiceDate?: string; paymentDate?: string; number?: string; cents?: number } = {}) {
  const i = await invoice(o.number ?? `INV-${Math.random().toString(36).slice(2, 8)}`, o.invoiceDate ?? '2026-12-18', {
    cents: o.cents ?? 0,
  });
  const r = await receipt(o.paymentDate ?? '2027-01-05', { cents: o.cents ?? 0 });
  const res = await post({ invoiceIds: [i], receiptIds: [r] });
  expect(res.statusCode).toBe(200);
  return { ...res.json().bundle, invoiceId: i, receiptId: r };
}

describe('creating a bundle', () => {
  it('bundles three invoices under one receipt, in date and number order', async () => {
    const i100 = await invoice('100', '2026-12-18', { cents: 1000 });
    const i99 = await invoice('99', '2026-12-18', { cents: 2000 });
    const i7 = await invoice('7', '2026-12-20', { cents: 3000 });
    const r = await receipt('2027-01-05', { cents: 6000 });
    const res = await post({ invoiceIds: [i7, i100, i99], receiptIds: [r] });
    expect(res.statusCode).toBe(200);
    const b = res.json().bundle;
    const folder = await vendorFolder('Palmwood', 2027);
    expect(b).toMatchObject({
      vendorId: await vendor('Palmwood'),
      vendorName: 'Palmwood',
      folderId: folder!.id,
      year: 2027,
      receiptDate: '2027-01-05',
      totalCents: 6000,
    });
    expect(b.receipts.map((d: { id: string }) => d.id)).toEqual([r]);
    expect(b.invoices.map((d: { invoiceNumber: string }) => d.invoiceNumber)).toEqual(['99', '100', '7']);
    for (const d of [...b.receipts, ...b.invoices]) {
      expect(d).toMatchObject({ location: 'bundle', bundleId: b.id, folderId: null });
    }
    expect((await getBundle(b.id)).json().bundle).toEqual(b);
  });

  it('removes bundled invoices from Open Bills', async () => {
    const kept = await invoice('KEEP-1');
    const { invoiceId } = await bundle({ number: 'GONE-1' });
    const body = (await filer.inject({ method: 'GET', url: '/api/open-bills' })).json();
    const ids = body.groups.flatMap((g: { bills: { id: string }[] }) => g.bills.map((x) => x.id));
    expect(ids).toEqual([kept]);
    expect(ids).not.toContain(invoiceId);
  });

  it('files by receipt year, not invoice year', async () => {
    const b1 = await bundle({ invoiceDate: '2026-12-18', paymentDate: '2027-01-01' });
    const b2 = await bundle({ invoiceDate: '2026-12-18', paymentDate: '2026-12-31' });
    expect(b1.year).toBe(2027);
    expect(b2.year).toBe(2026);
    expect(b1.folderId).toBe((await vendorFolder('Palmwood', 2027))!.id);
    expect(b2.folderId).toBe((await vendorFolder('Palmwood', 2026))!.id);
  });

  // Skipped under mutation testing only: Stryker runs tests in worker threads, where changing TZ has no effect.
  it.skipIf(process.env.STRYKER_MUTATOR_WORKER !== undefined)(
    'gives the same years with TZ=Pacific/Honolulu and TZ=Asia/Tokyo',
    async () => {
      const original = process.env.TZ;
      try {
        for (const [tz, offset] of [
          ['Pacific/Honolulu', 600],
          ['Asia/Tokyo', -540],
        ] as const) {
          process.env.TZ = tz;
          // Proves the switch took effect in this process before the service runs.
          expect(new Date(Date.UTC(2027, 0, 1)).getTimezoneOffset()).toBe(offset);
          const b1 = await bundle({ invoiceDate: '2026-12-18', paymentDate: '2027-01-01' });
          const b2 = await bundle({ invoiceDate: '2026-12-18', paymentDate: '2026-12-31' });
          expect([tz, b1.year, b1.receiptDate]).toEqual([tz, 2027, '2027-01-01']);
          expect([tz, b2.year, b2.receiptDate]).toEqual([tz, 2026, '2026-12-31']);
          // Adding the other year's receipt later moves the bundle, again by the text of the date.
          const r = await receipt('2026-12-31');
          const moved = await addReceipt(b1.id, { receiptId: r, invoiceIds: [], confirmMultipleReceipts: true });
          expect([tz, moved.json().bundle.year]).toEqual([tz, 2026]);
        }
      } finally {
        if (original === undefined) delete process.env.TZ;
        else process.env.TZ = original;
      }
    },
  );

  it('never builds a Date from a calendar date', async () => {
    const RealDate = globalThis.Date;
    const seen: unknown[] = [];
    globalThis.Date = new Proxy(RealDate, {
      construct(target, args, newTarget) {
        seen.push(...args);
        return Reflect.construct(target, args, newTarget);
      },
      apply(target, thisArg, args) {
        seen.push(...args);
        return Reflect.apply(target, thisArg, args);
      },
      get(target, prop, receiver) {
        if (prop === 'parse') {
          return (s: string) => {
            seen.push(s);
            return target.parse(s);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    let b1: { id: string; folderId: string; receiptId: string };
    try {
      b1 = await bundle({ invoiceDate: '2026-12-18', paymentDate: '2027-01-01' });
      await bundle({ invoiceDate: '2026-12-18', paymentDate: '2026-12-31' });
      const later = await receipt('2026-12-30');
      expect((await addReceipt(b1.id, { receiptId: later, invoiceIds: [], confirmMultipleReceipts: true })).statusCode).toBe(200);
      const swap = await receipt('2027-01-02');
      expect((await replace(b1.id, later, swap)).statusCode).toBe(200);
      expect((await items(b1.folderId)).statusCode).toBe(200);
    } finally {
      globalThis.Date = RealDate;
    }
    // Only bare calendar dates: timestamps such as created_at ('2026-12-05 10:00:00+00') legitimately become Dates.
    const fromCalendar = seen.filter((a) => typeof a === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a));
    expect(fromCalendar).toEqual([]);
  });

  it('files under the earliest receipt when bundling two receipts', async () => {
    const i = await invoice('1');
    const late = await receipt('2027-01-02');
    const early = await receipt('2026-12-30');
    const res = await post({ invoiceIds: [i], receiptIds: [late, early], confirmMultipleReceipts: true });
    expect(res.statusCode).toBe(200);
    const b = res.json().bundle;
    expect(b).toMatchObject({ year: 2026, receiptDate: '2026-12-30' });
    expect(b.receipts.map((d: { id: string }) => d.id)).toEqual([early, late]);
  });

  it('needs at least one invoice and one receipt', async () => {
    const i = await invoice('1');
    const r = await receipt();
    for (const body of [
      { invoiceIds: [], receiptIds: [r] },
      { invoiceIds: [i], receiptIds: [] },
    ]) {
      const res = await post(body);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION');
    }
    expect((await post({ invoiceIds: ['not-an-id'], receiptIds: [r] })).statusCode).toBe(400);
    expect(await bundleCount()).toBe(0);
  });

  it('refuses a receipt or misc document as an invoice, and an invoice as a receipt', async () => {
    const i = await invoice('1');
    const r = await receipt();
    const r2 = await receipt();
    const m = await doc('misc', { vendor: 'Palmwood', location: 'unattached' });
    for (const body of [
      { invoiceIds: [r2], receiptIds: [r] },
      { invoiceIds: [i], receiptIds: [i] },
      { invoiceIds: [m], receiptIds: [r] },
      { invoiceIds: [i], receiptIds: [m] },
    ]) {
      const res = await post(body);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION');
    }
    expect(await bundleCount()).toBe(0);
  });

  it('ignores an id repeated in the request', async () => {
    const i = await invoice('1');
    const r = await receipt();
    const res = await post({ invoiceIds: [i, i], receiptIds: [r, r] });
    expect(res.statusCode).toBe(200);
    expect(res.json().bundle.receipts).toHaveLength(1);
    expect(res.json().bundle.invoices).toHaveLength(1);
  });

  it('refuses an invoice that is not in Open Bills, and an unknown id', async () => {
    const r = await receipt();
    for (const location of ['folder', 'trash', 'unattached'] as const) {
      const i = await invoice(`X-${location}`, '2026-12-18', { location });
      const res = await post({ invoiceIds: [i], receiptIds: [r] });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('INVOICE_NOT_OPEN');
    }
    const unknown = await post({ invoiceIds: ['00000000-0000-4000-8000-000000000099'], receiptIds: [r] });
    expect(unknown.statusCode).toBe(404);
    expect((await row(r)).location).toBe('unattached');
    expect(await bundleCount()).toBe(0);
  });

  it('rejects invoices from two vendors', async () => {
    const a = await invoice('1');
    const b = await invoice('2', '2026-12-18', { vendor: 'Ironbark' });
    const r = await receipt();
    const res = await post({ invoiceIds: [a, b], receiptIds: [r] });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('MIXED_VENDORS');
    expect(await bundleCount()).toBe(0);
  });

  it('rejects a receipt for a different vendor', async () => {
    const i = await invoice('1');
    const r = await receipt('2027-01-05', { vendor: 'Ironbark' });
    const res = await post({ invoiceIds: [i], receiptIds: [r] });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('MIXED_VENDORS');
    expect((await row(i)).location).toBe('open_bills');
  });

  it('asks before bundling with two receipts and accepts on confirm', async () => {
    const i = await invoice('1');
    const r1 = await receipt('2027-01-05');
    const r2 = await receipt('2027-01-06');
    const yearsBefore = await t.db.select().from(years);
    const asked = await post({ invoiceIds: [i], receiptIds: [r1, r2] });
    expect(asked.statusCode).toBe(409);
    expect(asked.json().error).toMatchObject({
      code: 'MULTIPLE_RECEIPTS',
      message: "You've selected two receipts for this bundle. Did you mean to include both?",
    });
    // Nothing was made while asking: no bundle, no year, no folder, documents where they were.
    expect(await bundleCount()).toBe(0);
    expect(await t.db.select().from(years)).toEqual(yearsBefore);
    expect(await t.db.select().from(folders)).toEqual([]);
    expect((await row(i)).location).toBe('open_bills');
    expect((await row(r1)).location).toBe('unattached');

    const ok = await post({ invoiceIds: [i], receiptIds: [r1, r2], confirmMultipleReceipts: true });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().bundle.receipts.map((d: { id: string }) => d.id)).toEqual([r1, r2]);
  });

  it('refuses a receipt already on another bundle and names that bundle', async () => {
    const first = await bundle({ paymentDate: '2027-01-03' });
    const i = await invoice('2');
    const res = await post({ invoiceIds: [i], receiptIds: [first.receiptId] });
    expect(res.statusCode).toBe(409);
    const error = res.json().error;
    expect(error).toMatchObject({
      code: 'RECEIPT_IN_USE',
      message: 'This receipt is already attached to the Palmwood bundle paid on 2027-01-03. A receipt can belong to only one bundle.',
      details: { bundleId: first.id },
    });
    expect((await row(i)).location).toBe('open_bills');
    expect(await bundleCount()).toBe(1);
  });

  it('refuses a receipt in the Trash, and one that is somewhere else, with their own wording', async () => {
    const i = await invoice('1');
    const trashed = await receipt('2027-01-05', { location: 'trash' });
    const inTrash = await post({ invoiceIds: [i], receiptIds: [trashed] });
    expect(inTrash.statusCode).toBe(409);
    expect(inTrash.json().error).toEqual({
      code: 'RECEIPT_IN_USE',
      message: 'This receipt is in the Trash. Restore it before attaching it to a bundle.',
      details: { bundleId: null },
    });
    const filed = await receipt('2027-01-05', { location: 'folder' });
    const elsewhere = await post({ invoiceIds: [i], receiptIds: [filed] });
    expect(elsewhere.json().error).toEqual({
      code: 'RECEIPT_IN_USE',
      message: 'This receipt cannot be attached to a bundle from where it is now.',
      details: { bundleId: null },
    });
    expect((await row(i)).location).toBe('open_bills');
    expect(await bundleCount()).toBe(0);
  });

  it('refuses bundling into a closed year and changes nothing', async () => {
    await setYear(2026, 'closed');
    const i = await invoice('1');
    const r = await receipt('2026-12-31');
    const res = await post({ invoiceIds: [i], receiptIds: [r] });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('YEAR_CLOSED');
    expect((await row(i)).location).toBe('open_bills');
    expect((await row(r)).location).toBe('unattached');
    expect(await bundleCount()).toBe(0);
    expect(await t.db.select().from(folders)).toEqual([]);
  });

  it('refuses a closed year even when the vendor already has a folder there, and changes nothing', async () => {
    await setYear(2026, 'closed');
    const [existing] = await t.db
      .insert(folders)
      .values({ organizationId: TEST_ORG_ID, year: 2026, title: 'Palmwood', vendorId: await vendor('Palmwood') })
      .returning();
    const a = await invoice('1');
    const b = await invoice('2');
    const r = await receipt('2026-12-31');
    const res = await post({ invoiceIds: [a, b], receiptIds: [r] });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('YEAR_CLOSED');
    expect((await row(a)).location).toBe('open_bills');
    expect((await row(b)).location).toBe('open_bills');
    expect(await row(r)).toMatchObject({ location: 'unattached', bundleId: null });
    expect(await bundleCount()).toBe(0);
    expect(await t.db.select().from(folders)).toEqual([existing]);
  });

  it('lets only one of two simultaneous requests bundle the same invoice', async () => {
    // The test database runs one query at a time, so this shows the second request is refused cleanly;
    // the row locks themselves are only provable on real PostgreSQL (see the Plan 1 carry-overs).
    const i = await invoice('1');
    const r = await receipt();
    const body = { invoiceIds: [i], receiptIds: [r] };
    const [a, b] = await Promise.all([post(body), post(body)]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    const loser = a.statusCode === 409 ? a : b;
    expect(loser.json().error.code).toBe('INVOICE_NOT_OPEN');
    const all = await t.db.select().from(bundles);
    expect(all).toHaveLength(1);
    const members = await t.db.select().from(documents).where(eq(documents.bundleId, all[0]!.id));
    expect(members.map((d) => d.id).sort()).toEqual([i, r].sort());
    const creates = (await t.db.select().from(auditEntries)).filter((e) => e.action === 'bundle.create');
    expect(creates).toHaveLength(1);
  });

  it('refuses a second request for an invoice bundled a moment before, leaving its receipt free', async () => {
    const i = await invoice('1');
    const first = await post({ invoiceIds: [i], receiptIds: [await receipt()] });
    expect(first.statusCode).toBe(200);
    const other = await receipt('2027-01-09');
    const second = await post({ invoiceIds: [i], receiptIds: [other] });
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('INVOICE_NOT_OPEN');
    expect(await row(other)).toMatchObject({ location: 'unattached', bundleId: null, folderId: null });
    expect((await row(i)).bundleId).toBe(first.json().bundle.id);
    expect(await bundleCount()).toBe(1);
  });
});

describe('changing a bundle', () => {
  it('asks before adding a second receipt later and can add invoices with it', async () => {
    const b = await bundle({ paymentDate: '2027-01-05' });
    const r2 = await receipt('2027-01-10');
    const i2 = await invoice('2', '2026-12-01');
    const asked = await addReceipt(b.id, { receiptId: r2, invoiceIds: [i2] });
    expect(asked.statusCode).toBe(409);
    expect(asked.json().error).toMatchObject({
      code: 'MULTIPLE_RECEIPTS',
      message: 'This bundle already has a receipt. Did you mean to include two?',
    });
    expect((await row(r2)).location).toBe('unattached');
    expect((await row(i2)).location).toBe('open_bills');

    const ok = await addReceipt(b.id, { receiptId: r2, invoiceIds: [i2], confirmMultipleReceipts: true });
    expect(ok.statusCode).toBe(200);
    const after = ok.json().bundle;
    expect(after.receipts.map((d: { id: string }) => d.id)).toEqual([b.receiptId, r2]);
    expect(after.invoices.map((d: { id: string }) => d.id)).toEqual([i2, b.invoiceId]);
    expect(after).toMatchObject({ year: 2027, receiptDate: '2027-01-05', folderId: b.folderId });
  });

  it('moves the bundle to the earlier year when an earlier receipt is added', async () => {
    const b = await bundle({ paymentDate: '2027-01-05' });
    const early = await receipt('2026-12-28');
    const res = await addReceipt(b.id, { receiptId: early, invoiceIds: [], confirmMultipleReceipts: true });
    expect(res.statusCode).toBe(200);
    const moved = res.json().bundle;
    const f2026 = await vendorFolder('Palmwood', 2026);
    expect(moved).toMatchObject({ year: 2026, receiptDate: '2026-12-28', folderId: f2026!.id });
    expect((await items(b.folderId)).json().items).toEqual([]);
    expect((await items(f2026!.id)).json().items.map((x: { kind: string; bundle: { id: string } }) => [x.kind, x.bundle.id])).toEqual([
      ['bundle', b.id],
    ]);
  });

  it('keeps the bundle where it is when a later-year receipt is added', async () => {
    const b = await bundle({ paymentDate: '2026-12-30' });
    expect(b.year).toBe(2026);
    const later = await receipt('2027-01-02');
    const res = await addReceipt(b.id, { receiptId: later, invoiceIds: [], confirmMultipleReceipts: true });
    expect(res.statusCode).toBe(200);
    expect(res.json().bundle).toMatchObject({ year: 2026, receiptDate: '2026-12-30', folderId: b.folderId });
    expect(await vendorFolder('Palmwood', 2027)).toBeUndefined();
  });

  it('refuses adding a receipt or an invoice from another vendor, or one that is not free', async () => {
    const b = await bundle();
    const otherReceipt = await receipt('2027-01-06', { vendor: 'Ironbark' });
    const otherInvoice = await invoice('9', '2026-12-18', { vendor: 'Ironbark' });
    const mine = await receipt('2027-01-07');
    const r1 = await addReceipt(b.id, { receiptId: otherReceipt, invoiceIds: [], confirmMultipleReceipts: true });
    expect(r1.json().error.code).toBe('MIXED_VENDORS');
    const r2 = await addReceipt(b.id, { receiptId: mine, invoiceIds: [otherInvoice], confirmMultipleReceipts: true });
    expect(r2.json().error.code).toBe('MIXED_VENDORS');
    const filed = await invoice('10', '2026-12-18', { location: 'folder' });
    const r3 = await addReceipt(b.id, { receiptId: mine, invoiceIds: [filed], confirmMultipleReceipts: true });
    expect(r3.json().error.code).toBe('INVOICE_NOT_OPEN');
    const r4 = await addReceipt(b.id, { receiptId: b.receiptId, invoiceIds: [], confirmMultipleReceipts: true });
    expect(r4.json().error).toMatchObject({ code: 'RECEIPT_IN_USE', details: { bundleId: b.id } });
    expect((await row(mine)).location).toBe('unattached');
    expect((await getBundle(b.id)).json().bundle.receipts).toHaveLength(1);
  });

  it('replaces a receipt and frees the old one', async () => {
    const b = await bundle({ paymentDate: '2027-01-05', cents: 500 });
    const right = await receipt('2027-01-06', { cents: 500 });
    const res = await replace(b.id, b.receiptId, right);
    expect(res.statusCode).toBe(200);
    const after = res.json().bundle;
    expect(after.receipts.map((d: { id: string }) => d.id)).toEqual([right]);
    expect(after).toMatchObject({ receiptDate: '2027-01-06', totalCents: 500, year: 2027, folderId: b.folderId });
    expect(await row(b.receiptId)).toMatchObject({ location: 'unattached', bundleId: null, folderId: null });
    expect(await row(right)).toMatchObject({ location: 'bundle', bundleId: b.id, folderId: null });
  });

  it('moves the bundle when the replacement receipt is from another year', async () => {
    const b = await bundle({ paymentDate: '2027-01-05' });
    const right = await receipt('2026-12-29');
    const after = (await replace(b.id, b.receiptId, right)).json().bundle;
    expect(after).toMatchObject({ year: 2026, folderId: (await vendorFolder('Palmwood', 2026))!.id });
  });

  it('refuses a replacement from another vendor, one already in use, or for a receipt not on the bundle', async () => {
    const b = await bundle();
    const other = await bundle();
    const wrongVendor = await receipt('2027-01-06', { vendor: 'Ironbark' });
    const r1 = await replace(b.id, b.receiptId, wrongVendor);
    expect(r1.statusCode).toBe(409);
    expect(r1.json().error.code).toBe('MIXED_VENDORS');
    const r2 = await replace(b.id, b.receiptId, other.receiptId);
    expect(r2.json().error).toMatchObject({ code: 'RECEIPT_IN_USE', details: { bundleId: other.id } });
    const free = await receipt('2027-01-07');
    const r3 = await replace(b.id, other.receiptId, free);
    expect(r3.statusCode).toBe(404);
    const r4 = await replace(b.id, b.invoiceId, free);
    expect(r4.statusCode).toBe(404);
    expect(await row(b.receiptId)).toMatchObject({ location: 'bundle', bundleId: b.id });
    expect((await row(free)).location).toBe('unattached');
    expect((await row(wrongVendor)).location).toBe('unattached');
  });

  it('unfiles a bundle back to Open Bills', async () => {
    const b = await bundle();
    const res = await unfile(b.id);
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');
    expect(await row(b.invoiceId)).toMatchObject({ location: 'open_bills', bundleId: null, folderId: null });
    expect(await row(b.receiptId)).toMatchObject({ location: 'unattached', bundleId: null, folderId: null });
    expect(await bundleCount()).toBe(0);
    expect((await getBundle(b.id)).statusCode).toBe(404);
    expect((await unfile(b.id)).statusCode).toBe(404);
    const open = (await filer.inject({ method: 'GET', url: '/api/open-bills' })).json();
    expect(open.total).toBe(1);
    // The freed documents can be bundled again.
    expect((await post({ invoiceIds: [b.invoiceId], receiptIds: [b.receiptId] })).statusCode).toBe(200);
  });

  it('refuses every change to a bundle in a closed year, and moving one into a closed year', async () => {
    const old = await bundle({ paymentDate: '2026-12-20' });
    const current = await bundle({ paymentDate: '2027-01-05' });
    await setYear(2026, 'closed');
    const free = await receipt('2026-12-21');
    const free2027 = await receipt('2027-01-07');
    const tries = [
      await addReceipt(old.id, { receiptId: free2027, invoiceIds: [], confirmMultipleReceipts: true }),
      await replace(old.id, old.receiptId, free2027),
      await unfile(old.id),
      await addReceipt(current.id, { receiptId: free, invoiceIds: [], confirmMultipleReceipts: true }),
      await replace(current.id, current.receiptId, free),
    ];
    for (const res of tries) {
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('YEAR_CLOSED');
    }
    expect((await getBundle(old.id)).json().bundle).toMatchObject({ year: 2026, folderId: old.folderId });
    expect((await getBundle(current.id)).json().bundle).toMatchObject({ year: 2027, folderId: current.folderId });
    expect(await row(old.receiptId)).toMatchObject({ location: 'bundle', bundleId: old.id });
    expect(await row(current.receiptId)).toMatchObject({ location: 'bundle', bundleId: current.id });
    expect((await row(free)).location).toBe('unattached');
    expect((await row(free2027)).location).toBe('unattached');
  });

  it('refuses bundling to viewers but lets them read', async () => {
    const b = await bundle();
    const i = await invoice('2');
    const r = await receipt();
    const writes = [
      await post({ invoiceIds: [i], receiptIds: [r] }, viewer),
      await addReceipt(b.id, { receiptId: r, invoiceIds: [i], confirmMultipleReceipts: true }, viewer),
      await replace(b.id, b.receiptId, r, viewer),
      await unfile(b.id, viewer),
    ];
    for (const res of writes) {
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('FORBIDDEN');
    }
    expect(await bundleCount()).toBe(1);
    expect((await row(i)).location).toBe('open_bills');
    expect((await getBundle(b.id, viewer)).statusCode).toBe(200);
    expect((await items(b.folderId, viewer)).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'GET', url: `/api/bundles/${b.id}` })).statusCode).toBe(401);
    expect((await t.app.inject({ method: 'POST', url: '/api/bundles', payload: { invoiceIds: [i], receiptIds: [r] } })).statusCode).toBe(
      401,
    );
  });

  it('lets an admin bundle and unfile too', async () => {
    const admin = await t.as('admin');
    const i = await invoice('1');
    const res = await post({ invoiceIds: [i], receiptIds: [await receipt()] }, admin);
    expect(res.statusCode).toBe(200);
    expect((await unfile(res.json().bundle.id, admin)).statusCode).toBe(204);
  });

  it('audits bundle.create, bundle.add_receipt, bundle.replace_receipt, bundle.unfile', async () => {
    const b = await bundle({ paymentDate: '2027-01-05' });
    const early = await receipt('2026-12-28');
    await addReceipt(b.id, { receiptId: early, invoiceIds: [], confirmMultipleReceipts: true });
    const swap = await receipt('2027-01-02');
    await replace(b.id, b.receiptId, swap);
    await unfile(b.id);
    const entries = (await t.db.select().from(auditEntries)).filter((e) => e.action.startsWith('bundle.'));
    expect(entries.map((e) => e.action)).toEqual(['bundle.create', 'bundle.add_receipt', 'bundle.replace_receipt', 'bundle.unfile']);
    for (const e of entries) {
      expect(e).toMatchObject({ entityType: 'bundle', entityId: b.id, userId: filer.ctx.user.id });
    }
    const f2026 = (await vendorFolder('Palmwood', 2026))!.id;
    const [create, add, swapped, unfiled] = entries;
    expect(create!.before).toBeNull();
    expect(create!.after).toMatchObject({ folderId: b.folderId, year: 2027, receiptIds: [b.receiptId], invoiceIds: [b.invoiceId] });
    expect(add!.before).toMatchObject({ folderId: b.folderId, year: 2027, receiptIds: [b.receiptId] });
    expect(add!.after).toMatchObject({ folderId: f2026, year: 2026, receiptIds: [early, b.receiptId] });
    expect(swapped!.before).toMatchObject({ receiptIds: [early, b.receiptId] });
    expect(swapped!.after).toMatchObject({ receiptIds: [early, swap], year: 2026 });
    expect(unfiled!.before).toMatchObject({ folderId: f2026, year: 2026, receiptIds: [early, swap], invoiceIds: [b.invoiceId] });
    expect(unfiled!.after).toBeNull();
    for (const e of entries) expect(e.summary).toContain('Palmwood');
  });
});

describe('organization isolation', () => {
  it("keeps another organization's documents, bundles and folders out of reach", async () => {
    const [org] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
    const [user] = await t.db
      .insert(users)
      .values({ organizationId: org!.id, username: 'other', displayName: 'Other', passwordHash: 'x', role: 'admin' })
      .returning();
    const o = { orgId: org!.id, createdBy: user!.id };
    const theirInvoice = await invoice('1', '2026-12-18', o);
    const theirReceipt = await receipt('2027-01-05', o);
    const theirVendor = await vendor('Palmwood', org!.id);
    await t.db.insert(years).values({ organizationId: org!.id, year: 2027 });
    const [theirFolder] = await t.db
      .insert(folders)
      .values({ organizationId: org!.id, year: 2027, title: 'Palmwood', vendorId: theirVendor })
      .returning();
    const [theirBundle] = await t.db
      .insert(bundles)
      .values({ organizationId: org!.id, vendorId: theirVendor, folderId: theirFolder!.id, createdBy: user!.id })
      .returning();

    const mine = await bundle();
    const myInvoice = await invoice('2');
    const myReceipt = await receipt();
    const tries = [
      await post({ invoiceIds: [theirInvoice], receiptIds: [myReceipt] }),
      await post({ invoiceIds: [myInvoice], receiptIds: [theirReceipt] }),
      await addReceipt(mine.id, { receiptId: theirReceipt, invoiceIds: [], confirmMultipleReceipts: true }),
      await addReceipt(mine.id, { receiptId: myReceipt, invoiceIds: [theirInvoice], confirmMultipleReceipts: true }),
      await replace(mine.id, mine.receiptId, theirReceipt),
      await getBundle(theirBundle!.id),
      await addReceipt(theirBundle!.id, { receiptId: myReceipt, invoiceIds: [], confirmMultipleReceipts: true }),
      await unfile(theirBundle!.id),
      await items(theirFolder!.id),
    ];
    for (const res of tries) {
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('NOT_FOUND');
    }
    expect((await row(theirInvoice)).location).toBe('open_bills');
    expect((await row(theirReceipt)).location).toBe('unattached');
    expect(await t.db.select().from(bundles).where(eq(bundles.id, theirBundle!.id))).toHaveLength(1);
  });
});

describe('folder items', () => {
  it('lists a folder newest first, mixing bundles and documents', async () => {
    const b = await bundle({ paymentDate: '2027-03-01' });
    const folderId = b.folderId;
    const direct = await invoice('D-1', '2027-02-01', { location: 'folder', folderId });
    const misc = await doc('misc', { vendor: null, folderId, createdAt: new Date('2027-02-15T12:00:00Z') });
    const dated = await doc('misc', { vendor: null, folderId, date: '2027-01-20' });
    await doc('misc', { vendor: null, folderId, location: 'trash', date: '2027-04-01' });
    const res = await items(folderId);
    expect(res.statusCode).toBe(200);
    const list = res.json().items;
    expect(list.map((x: { kind: string; sortDate: string }) => [x.kind, x.sortDate])).toEqual([
      ['bundle', '2027-03-01'],
      ['document', '2027-02-15'],
      ['document', '2027-02-01'],
      ['document', '2027-01-20'],
    ]);
    expect(list[0].bundle).toEqual((await getBundle(b.id)).json().bundle);
    expect(list.slice(1).map((x: { document: { id: string } }) => x.document.id)).toEqual([misc, direct, dated]);
    // The bundle's own documents are inside the bundle, not listed again.
    const listed = list.filter((x: { kind: string }) => x.kind === 'document').map((x: { document: { id: string } }) => x.document.id);
    expect(listed).not.toContain(b.invoiceId);
    expect(listed).not.toContain(b.receiptId);
  });

  it('shows a permanent document in the same folder of later years', async () => {
    const palmwood = await vendor('Palmwood');
    await setYear(2025, 'open');
    await setYear(2026, 'open');
    await setYear(2027, 'open');
    await setYear(2028, 'open');
    const mk = async (year: number, title: string, vendorId: string | null) =>
      (await t.db.insert(folders).values({ organizationId: TEST_ORG_ID, year, title, vendorId }).returning())[0]!.id;
    const f2025 = await mk(2025, 'Palmwood', palmwood);
    const f2026 = await mk(2026, 'Palmwood', palmwood);
    const f2027 = await mk(2027, 'Palmwood Inc', palmwood); // renamed, same vendor
    const f2028 = await mk(2028, 'palmwood', null); // custom folder with the same title
    const elsewhere = await mk(2027, 'Ironbark', await vendor('Ironbark'));
    const w9 = await doc('misc', { vendor: null, folderId: f2026, permanent: true, date: '2026-02-01' });
    await doc('misc', { vendor: null, folderId: f2026, date: '2026-03-01' }); // not permanent
    await doc('misc', { vendor: null, folderId: f2026, permanent: true, location: 'trash', date: '2026-04-01' });

    const ids = async (folderId: string) =>
      (await items(folderId, viewer)).json().items.map((x: { document: { id: string } }) => x.document.id);
    expect(await ids(f2027)).toEqual([w9]);
    expect(await ids(f2028)).toEqual([w9]);
    expect(await ids(f2025)).toEqual([]);
    expect(await ids(elsewhere)).toEqual([]);
    expect((await ids(f2026)).length).toBe(2);
    const shown = (await items(f2027)).json().items[0];
    expect(shown).toMatchObject({ kind: 'document', sortDate: '2026-02-01', document: { permanent: true, folderId: f2026 } });
  });

  it('keeps an untagged document in later years up to the year the tag was removed', async () => {
    const palmwood = await vendor('Palmwood');
    // Vendor folders 2027 to 2030, plus custom folders with the same title (no vendor) in 2029 and 2030.
    const folderOf: Record<string, string> = {};
    const mk = async (label: string, year: number, title: string, vendorId: string | null) => {
      await setYear(year, 'open');
      folderOf[label] = (await t.db.insert(folders).values({ organizationId: TEST_ORG_ID, year, title, vendorId }).returning())[0]!.id;
    };
    for (const year of [2027, 2028, 2029, 2030]) await mk(`vendor ${year}`, year, 'Palmwood', palmwood);
    for (const year of [2029, 2030]) await mk(`title ${year}`, year, 'palmwood', null);
    // Filed in 2028, so the 2027 folder is earlier than the document and never shows it.
    const w9 = await doc('misc', { vendor: null, folderId: folderOf['vendor 2028'], date: '2028-02-01' });
    // Sessions expire after 30 idle minutes, so each jump in time signs in afresh.
    const shownIn = async (role: 'filer' | 'viewer') => {
      const who = await t.as(role);
      const out: string[] = [];
      for (const [label, id] of Object.entries(folderOf)) {
        const list = (await items(id, who)).json().items as { document?: { id: string } }[];
        if (list.some((x) => x.document?.id === w9)) out.push(label);
      }
      return out;
    };
    const tagAt = async (instant: string, permanent: boolean) => {
      vi.setSystemTime(new Date(instant));
      const who = await t.as('filer');
      const res = await who.inject({
        method: 'POST',
        url: `/api/documents/${w9}/permanent`,
        payload: permanent ? { permanent } : { permanent, confirmRemovePermanent: true },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().document).not.toHaveProperty('permanentUntilYear');
    };
    const everyLaterYear = ['vendor 2028', 'vendor 2029', 'vendor 2030', 'title 2029', 'title 2030'];

    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await tagAt('2028-03-01T12:00:00Z', true);
      expect(await shownIn('filer')).toEqual(everyLaterYear);

      await tagAt('2029-06-15T12:00:00Z', false);
      expect((await row(w9)).permanentUntilYear).toBe(2029);
      expect(await shownIn('filer')).toEqual(['vendor 2028', 'vendor 2029', 'title 2029']);
      expect(await shownIn('viewer')).toEqual(['vendor 2028', 'vendor 2029', 'title 2029']);

      await tagAt('2030-01-10T12:00:00Z', true);
      expect((await row(w9)).permanentUntilYear).toBeNull();
      expect(await shownIn('viewer')).toEqual(everyLaterYear);
    } finally {
      vi.useRealTimers();
    }

    const updates = (await t.db.select().from(auditEntries))
      .filter((e) => e.action.startsWith('document.permanent_') && e.entityId === w9)
      .sort((a, b) => a.at.getTime() - b.at.getTime());
    expect(updates.map((e) => e.action)).toEqual(['document.permanent_on', 'document.permanent_off', 'document.permanent_on']);
    expect(updates.map((e) => [e.before, e.after])).toEqual([
      [
        expect.objectContaining({ permanent: false, permanentUntilYear: null }),
        expect.objectContaining({ permanent: true, permanentUntilYear: null }),
      ],
      [
        expect.objectContaining({ permanent: true, permanentUntilYear: null }),
        expect.objectContaining({ permanent: false, permanentUntilYear: 2029 }),
      ],
      [
        expect.objectContaining({ permanent: false, permanentUntilYear: 2029 }),
        expect.objectContaining({ permanent: true, permanentUntilYear: null }),
      ],
    ]);
  });

  it('returns 404 for an unknown folder', async () => {
    expect((await items('00000000-0000-4000-8000-000000000099')).statusCode).toBe(404);
  });
});

describe('credit memos in bundles', () => {
  const ids = (list: { id: string }[]) => list.map((d) => d.id);
  const numbers = (list: { invoiceNumber: string }[]) => list.map((d) => d.invoiceNumber);
  const openIds = async () =>
    (await filer.inject({ method: 'GET', url: '/api/open-bills' })).json().groups.flatMap((g: { bills: { id: string }[] }) => ids(g.bills));

  it('bundles credit memos and lists receipts, then credit memos, then invoices', async () => {
    const i7 = await invoice('7', '2026-12-20', { cents: 3000 });
    const i99 = await invoice('99', '2026-12-18', { cents: 2000 });
    const cm10 = await creditMemo('CM-10', '2026-12-19', { cents: -500 });
    const cm2 = await creditMemo('CM-2', '2026-12-19', { cents: -500 });
    const cm9 = await creditMemo('CM-9', '2026-12-01', { cents: -1000 });
    const late = await receipt('2027-01-05', { cents: 1000 });
    const early = await receipt('2027-01-03', { cents: 2000 });
    const res = await post({
      invoiceIds: [i7, i99],
      creditMemoIds: [cm10, cm2, cm9],
      receiptIds: [late, early],
      confirmMultipleReceipts: true,
    });
    expect(res.statusCode).toBe(200);
    const b = res.json().bundle;
    expect(ids(b.receipts)).toEqual([early, late]);
    // Credit memos by date, then number in natural order.
    expect(numbers(b.creditMemos)).toEqual(['CM-9', 'CM-2', 'CM-10']);
    expect(ids(b.creditMemos)).toEqual([cm9, cm2, cm10]);
    expect(numbers(b.invoices)).toEqual(['99', '7']);
    expect(b).toMatchObject({ year: 2027, receiptDate: '2027-01-03', totalCents: 3000 });
    for (const d of b.creditMemos) expect(d).toMatchObject({ type: 'credit_memo', location: 'bundle', bundleId: b.id, folderId: null });
    // The same order when the bundle is read again, and in its folder.
    expect((await getBundle(b.id)).json().bundle).toEqual(b);
    const listed = (await items(b.folderId)).json().items;
    expect(listed).toEqual([{ kind: 'bundle', sortDate: '2027-01-03', bundle: b }]);
    expect(await openIds()).toEqual([]);
  });

  it('refuses a bundle with credit memos but no invoice', async () => {
    const cm = await creditMemo('CM-1');
    const r = await receipt('2027-01-05', { cents: 0 });
    const res = await post({ invoiceIds: [], creditMemoIds: [cm], receiptIds: [r], confirmAmountMismatch: true });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatchObject({ code: 'VALIDATION', message: 'A bundle needs at least one invoice and one receipt.' });
    expect(await bundleCount()).toBe(0);
    expect((await row(cm)).location).toBe('open_bills');
  });

  it('asks when the receipt does not match invoices minus credits, and files on confirm', async () => {
    const inv450050 = await invoice('100', '2026-12-18', { cents: 450050 });
    const cm50000 = await creditMemo('CM-1', '2026-12-19', { cents: -50000 });
    const rc421050 = await receipt('2027-01-14', { cents: 421050 });
    const body = { invoiceIds: [inv450050], creditMemoIds: [cm50000], receiptIds: [rc421050] };
    const yearsBefore = await t.db.select().from(years);
    const res = await post(body);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({
      code: 'AMOUNT_MISMATCH',
      message:
        'The receipt says $4,210.50, but the bills you ticked come to $4,000.50 (invoices $4,500.50 minus credits $500.00). Attach anyway?',
      details: { receiptCents: 421050, invoicesCents: 450050, creditsCents: 50000 },
    });
    // Nothing was made while asking.
    expect(await bundleCount()).toBe(0);
    expect(await t.db.select().from(years)).toEqual(yearsBefore);
    expect(await t.db.select().from(folders)).toEqual([]);
    expect((await row(inv450050)).location).toBe('open_bills');
    expect((await row(cm50000)).location).toBe('open_bills');
    expect((await row(rc421050)).location).toBe('unattached');

    const ok = await post({ ...body, confirmAmountMismatch: true });
    expect(ok.statusCode).toBe(200);
    expect(ids(ok.json().bundle.creditMemos)).toEqual([cm50000]);
  });

  it('files without a question when the amounts match to the cent, and asks when one cent is off', async () => {
    const i = await invoice('100', '2026-12-18', { cents: 450050 });
    const cm = await creditMemo('CM-1', '2026-12-19', { cents: -50000 });
    const off = await receipt('2027-01-14', { cents: 400051 });
    expect((await post({ invoiceIds: [i], creditMemoIds: [cm], receiptIds: [off] })).json().error.code).toBe('AMOUNT_MISMATCH');
    const exact = await receipt('2027-01-14', { cents: 400050 });
    const res = await post({ invoiceIds: [i], creditMemoIds: [cm], receiptIds: [exact] });
    expect(res.statusCode).toBe(200);
    expect(res.json().bundle.totalCents).toBe(400050);
  });

  it('says only the invoices when no credit memo is ticked, and compares them alone', async () => {
    const i = await invoice('100', '2026-12-18', { cents: 450050 });
    const r = await receipt('2027-01-14', { cents: 421050 });
    const res = await post({ invoiceIds: [i], receiptIds: [r] });
    expect(res.json().error).toMatchObject({
      code: 'AMOUNT_MISMATCH',
      message: 'The receipt says $4,210.50, but the bills you ticked come to $4,500.50. Attach anyway?',
      details: { receiptCents: 421050, invoicesCents: 450050, creditsCents: 0 },
    });
  });

  it('adds several receipts together before comparing', async () => {
    const i = await invoice('100', '2026-12-18', { cents: 450050 });
    const cm = await creditMemo('CM-1', '2026-12-19', { cents: -50000 });
    const a = await receipt('2027-01-14', { cents: 200000 });
    const b = await receipt('2027-01-15', { cents: 200050 });
    const ok = await post({ invoiceIds: [i], creditMemoIds: [cm], receiptIds: [a, b], confirmMultipleReceipts: true });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().bundle.totalCents).toBe(400050);

    const i2 = await invoice('200', '2026-12-18', { cents: 1000 });
    const c = await receipt('2027-01-14', { cents: 600 });
    const d = await receipt('2027-01-15', { cents: 600 });
    const asked = await post({ invoiceIds: [i2], receiptIds: [c, d], confirmMultipleReceipts: true });
    expect(asked.json().error).toMatchObject({
      code: 'AMOUNT_MISMATCH',
      message: 'The receipts add up to $12.00, but the bills you ticked come to $10.00. Attach anyway?',
      details: { receiptCents: 1200, invoicesCents: 1000, creditsCents: 0 },
    });
  });

  it('refuses a member without a total, naming it, and never counts it as $0.00', async () => {
    // Counted as $0.00 these would match, so a pass here would mean the missing amount was treated as zero.
    const old = await invoice('123', '2026-12-18', { cents: null });
    const r = await receipt('2027-01-14', { cents: 0 });
    const flags = { confirmMultipleReceipts: true, confirmAmountMismatch: true };
    const res = await post({ invoiceIds: [old], receiptIds: [r], ...flags });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatchObject({
      code: 'VALIDATION',
      message: 'Invoice 123 from Palmwood has no total. Add it with Edit details, then try again.',
    });

    const i = await invoice('124', '2026-12-18', { cents: 0 });
    const oldReceipt = await receipt('2027-01-14', { cents: null });
    const res2 = await post({ invoiceIds: [i], receiptIds: [oldReceipt], ...flags });
    expect(res2.json().error).toMatchObject({
      code: 'VALIDATION',
      message: 'The receipt from Palmwood paid on 2027-01-14 has no amount. Add it with Edit details, then try again.',
    });
    expect(await bundleCount()).toBe(0);
    expect((await row(old)).location).toBe('open_bills');

    // A bundle made before totals were required: adding or replacing a receipt compares the whole bundle, so it is refused too.
    const b = await bundle({ number: 'OLD-1' });
    await t.db.update(documents).set({ totalCents: null }).where(eq(documents.id, b.invoiceId));
    const extra = await receipt('2027-01-20', { cents: 0 });
    const added = await addReceipt(b.id, { receiptId: extra, invoiceIds: [], ...flags });
    expect(added.json().error).toMatchObject({
      code: 'VALIDATION',
      message: 'Invoice OLD-1 from Palmwood has no total. Add it with Edit details, then try again.',
    });
    const swapped = await replace(b.id, b.receiptId, extra, filer, { confirmAmountMismatch: true });
    expect(swapped.json().error.code).toBe('VALIDATION');
    expect((await row(extra)).location).toBe('unattached');
  });

  it('asks about two receipts before it asks about the amounts, and each flag answers only its own question', async () => {
    const i = await invoice('100', '2026-12-18', { cents: 1000 });
    const a = await receipt('2027-01-14', { cents: 700 });
    const b = await receipt('2027-01-15', { cents: 700 });
    const body = { invoiceIds: [i], receiptIds: [a, b] };
    expect((await post(body)).json().error.code).toBe('MULTIPLE_RECEIPTS');
    expect((await post({ ...body, confirmAmountMismatch: true })).json().error.code).toBe('MULTIPLE_RECEIPTS');
    expect((await post({ ...body, confirmMultipleReceipts: true })).json().error.code).toBe('AMOUNT_MISMATCH');
    expect(await bundleCount()).toBe(0);
    expect((await post({ ...body, confirmMultipleReceipts: true, confirmAmountMismatch: true })).statusCode).toBe(200);
  });

  it('compares the whole bundle when a receipt is added later or replaced', async () => {
    const i = await invoice('100', '2026-12-18', { cents: 450050 });
    const cm = await creditMemo('CM-1', '2026-12-19', { cents: -50000 });
    const first = await receipt('2027-01-14', { cents: 400050 });
    const made = await post({ invoiceIds: [i], creditMemoIds: [cm], receiptIds: [first] });
    expect(made.statusCode).toBe(200);
    const id = made.json().bundle.id;

    // A second receipt alone no longer matches the bills already in the bundle.
    const second = await receipt('2027-01-20', { cents: 1000 });
    const asked = await addReceipt(id, { receiptId: second, invoiceIds: [], confirmMultipleReceipts: true });
    expect(asked.statusCode).toBe(409);
    expect(asked.json().error).toMatchObject({
      code: 'AMOUNT_MISMATCH',
      message:
        'The receipts add up to $4,010.50, but the bills in this bundle come to $4,000.50 (invoices $4,500.50 minus credits $500.00). Attach anyway?',
      details: { receiptCents: 401050, invoicesCents: 450050, creditsCents: 50000 },
    });
    expect((await row(second)).location).toBe('unattached');
    // Adding always asks about the second receipt first: with no answers at all (although the amounts differ too),
    // and with only the amount answered.
    const bare = await addReceipt(id, { receiptId: second, invoiceIds: [] });
    expect(bare.json().error).toMatchObject({
      code: 'MULTIPLE_RECEIPTS',
      message: 'This bundle already has a receipt. Did you mean to include two?',
    });
    expect((await addReceipt(id, { receiptId: second, invoiceIds: [], confirmAmountMismatch: true })).json().error.code).toBe(
      'MULTIPLE_RECEIPTS',
    );

    // With the invoice it paid (and a credit memo) the whole bundle matches again: no amount question.
    const i2 = await invoice('101', '2026-12-20', { cents: 1500 });
    const cm2 = await creditMemo('CM-2', '2026-12-21', { cents: -500 });
    const ok = await addReceipt(id, { receiptId: second, invoiceIds: [i2], creditMemoIds: [cm2], confirmMultipleReceipts: true });
    expect(ok.statusCode).toBe(200);
    expect(ids(ok.json().bundle.creditMemos)).toEqual([cm, cm2]);
    expect(ids(ok.json().bundle.invoices)).toEqual([i, i2]);

    // Replacing the second receipt with one for a different amount asks, about the whole bundle.
    const wrong = await receipt('2027-01-21', { cents: 2000 });
    const replaceAsked = await replace(id, second, wrong);
    expect(replaceAsked.json().error).toMatchObject({
      code: 'AMOUNT_MISMATCH',
      message:
        'The receipts add up to $4,020.50, but the bills in this bundle come to $4,010.50 (invoices $4,515.50 minus credits $505.00). Attach anyway?',
      details: { receiptCents: 402050, invoicesCents: 451550, creditsCents: 50500 },
    });
    expect(await row(second)).toMatchObject({ location: 'bundle', bundleId: id });
    expect((await row(wrong)).location).toBe('unattached');
    const swapped = await replace(id, second, wrong, filer, { confirmAmountMismatch: true });
    expect(swapped.statusCode).toBe(200);
    // A replacement that makes the whole bundle add up needs no question.
    const right = await receipt('2027-01-22', { cents: 1000 });
    expect((await replace(id, wrong, right)).statusCode).toBe(200);
  });

  it('unfiles credit memos back to Open Bills and receipts to waiting', async () => {
    const i = await invoice('100', '2026-12-18', { cents: 5000 });
    const cm = await creditMemo('CM-1', '2026-12-19', { cents: -1000 });
    const r = await receipt('2027-01-14', { cents: 4000 });
    const b = (await post({ invoiceIds: [i], creditMemoIds: [cm], receiptIds: [r] })).json().bundle;
    expect((await unfile(b.id)).statusCode).toBe(204);
    expect(await row(cm)).toMatchObject({ location: 'open_bills', bundleId: null, folderId: null });
    expect(await row(i)).toMatchObject({ location: 'open_bills', bundleId: null, folderId: null });
    expect(await row(r)).toMatchObject({ location: 'unattached', bundleId: null, folderId: null });
    expect((await openIds()).sort()).toEqual([cm, i].sort());
  });

  it('rejects a credit memo from another vendor', async () => {
    const i = await invoice('100', '2026-12-18', { cents: 1000 });
    const cm = await creditMemo('CM-1', '2026-12-19', { vendor: 'Ironbark', cents: -1000 });
    const r = await receipt('2027-01-14', { cents: 0 });
    const flags = { confirmMultipleReceipts: true, confirmAmountMismatch: true };
    const res = await post({ invoiceIds: [i], creditMemoIds: [cm], receiptIds: [r], ...flags });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('MIXED_VENDORS');
    const b = await bundle();
    const later = await receipt('2027-01-20', { cents: 0 });
    expect((await addReceipt(b.id, { receiptId: later, invoiceIds: [], creditMemoIds: [cm], ...flags })).json().error.code).toBe(
      'MIXED_VENDORS',
    );
    expect((await row(cm)).location).toBe('open_bills');
    expect((await row(later)).location).toBe('unattached');
  });

  it('refuses a credit memo that is not in Open Bills, and a document given as the wrong kind', async () => {
    const i = await invoice('100', '2026-12-18', { cents: 1000 });
    const r = await receipt('2027-01-14', { cents: 1000 });
    const filed = await creditMemo('CM-F', '2026-12-19', { location: 'folder' });
    const notOpen = await post({ invoiceIds: [i], creditMemoIds: [filed], receiptIds: [r], confirmAmountMismatch: true });
    expect(notOpen.statusCode).toBe(409);
    expect(notOpen.json().error).toMatchObject({
      code: 'INVOICE_NOT_OPEN',
      message: 'One of these bills is no longer in Open Bills. Someone may have just filed it. Refresh and try again.',
      details: { invoiceIds: [filed] },
    });
    const cm = await creditMemo('CM-1');
    const i2 = await invoice('101', '2026-12-18', { cents: 1000 });
    for (const body of [
      { invoiceIds: [i], creditMemoIds: [i2], receiptIds: [r] },
      { invoiceIds: [cm], receiptIds: [r] },
      { invoiceIds: [i], creditMemoIds: [r], receiptIds: [r] },
      { invoiceIds: [i], receiptIds: [cm] },
    ]) {
      const res = await post({ ...body, confirmAmountMismatch: true });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION');
    }
    expect(await bundleCount()).toBe(0);
  });

  it('keeps every other refusal when every flag is set', async () => {
    const flags = { confirmMultipleReceipts: true, confirmAmountMismatch: true };
    const i = await invoice('100', '2026-12-18', { cents: 1000 });
    const cm = await creditMemo('CM-1');
    const r = await receipt('2027-01-14', { cents: 5 });
    const filedInvoice = await invoice('F-1', '2026-12-18', { location: 'folder' });
    const otherVendor = await invoice('O-1', '2026-12-18', { vendor: 'Ironbark' });
    const b = await bundle({ paymentDate: '2027-01-05' });
    const expectations: [Record<string, unknown>, string][] = [
      [{ invoiceIds: [filedInvoice], creditMemoIds: [cm], receiptIds: [r] }, 'INVOICE_NOT_OPEN'],
      [{ invoiceIds: [i, otherVendor], creditMemoIds: [cm], receiptIds: [r] }, 'MIXED_VENDORS'],
      [{ invoiceIds: [i], creditMemoIds: [cm], receiptIds: [b.receiptId] }, 'RECEIPT_IN_USE'],
    ];
    for (const [body, code] of expectations) expect((await post({ ...body, ...flags })).json().error.code).toBe(code);
    expect((await addReceipt(b.id, { receiptId: r, invoiceIds: [filedInvoice], ...flags })).json().error.code).toBe('INVOICE_NOT_OPEN');
    expect((await addReceipt(b.id, { receiptId: r, invoiceIds: [otherVendor], ...flags })).json().error.code).toBe('MIXED_VENDORS');
    expect((await replace(b.id, b.receiptId, b.receiptId, filer, { confirmAmountMismatch: true })).json().error.code).toBe(
      'RECEIPT_IN_USE',
    );
    await setYear(2026, 'closed');
    const closed = await receipt('2026-12-30', { cents: 5 });
    expect((await post({ invoiceIds: [i], creditMemoIds: [cm], receiptIds: [closed], ...flags })).json().error.code).toBe('YEAR_CLOSED');
    expect((await addReceipt(b.id, { receiptId: closed, invoiceIds: [], ...flags })).json().error.code).toBe('YEAR_CLOSED');
    expect((await replace(b.id, b.receiptId, closed, filer, { confirmAmountMismatch: true })).json().error.code).toBe('YEAR_CLOSED');
    expect(await bundleCount()).toBe(1);
    expect((await row(cm)).location).toBe('open_bills');
    expect((await row(r)).location).toBe('unattached');
  });

  it('lets only one of two simultaneous requests bundle the same credit memo', async () => {
    // As for invoices: the in-memory database runs one query at a time; row locking is proven on real PostgreSQL.
    const cm = await creditMemo('CM-1', '2026-12-19', { cents: -1000 });
    const a = await invoice('1', '2026-12-18', { cents: 1000 });
    const b = await invoice('2', '2026-12-18', { cents: 1000 });
    const [ra, rb] = [await receipt('2027-01-14', { cents: 0 }), await receipt('2027-01-15', { cents: 0 })];
    const [x, y] = await Promise.all([
      post({ invoiceIds: [a], creditMemoIds: [cm], receiptIds: [ra] }),
      post({ invoiceIds: [b], creditMemoIds: [cm], receiptIds: [rb] }),
    ]);
    expect([x.statusCode, y.statusCode].sort()).toEqual([200, 409]);
    const loser = x.statusCode === 409 ? x : y;
    expect(loser.json().error).toMatchObject({ code: 'INVOICE_NOT_OPEN', details: { invoiceIds: [cm] } });
    const all = await t.db.select().from(bundles);
    expect(all).toHaveLength(1);
    expect((await row(cm)).bundleId).toBe(all[0]!.id);
    const loserReceipt = x.statusCode === 409 ? ra : rb;
    const loserInvoice = x.statusCode === 409 ? a : b;
    expect((await row(loserReceipt)).location).toBe('unattached');
    expect((await row(loserInvoice)).location).toBe('open_bills');
  });

  it('records the credit memos and the three sums in the audit trail', async () => {
    const i = await invoice('100', '2026-12-18', { cents: 450050 });
    const cm = await creditMemo('CM-1', '2026-12-19', { cents: -50000 });
    const r = await receipt('2027-01-14', { cents: 421050 });
    const made = await post({ invoiceIds: [i], creditMemoIds: [cm], receiptIds: [r], confirmAmountMismatch: true });
    const id = made.json().bundle.id;
    const later = await receipt('2027-01-20', { cents: 0 });
    await addReceipt(id, { receiptId: later, invoiceIds: [], confirmMultipleReceipts: true, confirmAmountMismatch: true });
    const swap = await receipt('2027-01-21', { cents: 100 });
    await replace(id, later, swap, filer, { confirmAmountMismatch: true });
    await unfile(id);
    const entries = (await t.db.select().from(auditEntries)).filter((e) => e.action.startsWith('bundle.'));
    expect(entries.map((e) => e.action)).toEqual(['bundle.create', 'bundle.add_receipt', 'bundle.replace_receipt', 'bundle.unfile']);
    const [create, add, swapped, unfiled] = entries;
    expect(create!.summary).toBe(
      `${filer.ctx.user.name} bundled 1 invoice and 1 credit memo from Palmwood with 1 receipt paid on 2027-01-14 (2027)`,
    );
    expect(create!.after).toMatchObject({
      creditMemoIds: [cm],
      invoiceIds: [i],
      receiptIds: [r],
      amounts: { receiptCents: 421050, invoicesCents: 450050, creditsCents: 50000, matches: false },
    });
    expect(add!.before).toMatchObject({ creditMemoIds: [cm], amounts: { receiptCents: 421050, matches: false } });
    expect(add!.after).toMatchObject({
      creditMemoIds: [cm],
      receiptIds: [r, later],
      amounts: { receiptCents: 421050, invoicesCents: 450050, creditsCents: 50000 },
    });
    expect(swapped!.after).toMatchObject({ creditMemoIds: [cm], receiptIds: [r, swap], amounts: { receiptCents: 421150 } });
    expect(unfiled!.before).toMatchObject({
      creditMemoIds: [cm],
      amounts: { receiptCents: 421150, invoicesCents: 450050, creditsCents: 50000, matches: false },
    });
  });

  it("keeps another organization's credit memos out of reach", async () => {
    const [org] = await t.db.insert(organizations).values({ name: 'Other Co' }).returning();
    const [user] = await t.db
      .insert(users)
      .values({ organizationId: org!.id, username: 'other', displayName: 'Other', passwordHash: 'x', role: 'admin' })
      .returning();
    const theirs = await creditMemo('CM-1', '2026-12-19', { orgId: org!.id, createdBy: user!.id });
    const i = await invoice('100', '2026-12-18', { cents: 1000 });
    const r = await receipt('2027-01-14', { cents: 2000 });
    const res = await post({ invoiceIds: [i], creditMemoIds: [theirs], receiptIds: [r], confirmAmountMismatch: true });
    expect(res.statusCode).toBe(404);
    const b = await bundle();
    const later = await receipt('2027-01-20', { cents: 0 });
    const added = await addReceipt(b.id, {
      receiptId: later,
      invoiceIds: [],
      creditMemoIds: [theirs],
      confirmMultipleReceipts: true,
      confirmAmountMismatch: true,
    });
    expect(added.statusCode).toBe(404);
    expect((await row(theirs)).location).toBe('open_bills');
    expect(await bundleCount()).toBe(1);
  });
});

describe('asking about the folder', () => {
  const NO_FOLDER = { confirmCreateFolder: undefined };
  const handMade = async (year: number, title: string, archived = false) => {
    await setYear(year, 'open');
    const [f] = await t.db
      .insert(folders)
      .values({ organizationId: TEST_ORG_ID, year, title, archivedAt: archived ? new Date() : null })
      .returning();
    return f!;
  };

  it('asks before a new bundle lands in a missing folder, and files on Create the folder or on a chosen folder', async () => {
    const custom = await handMade(2027, 'PALMWOOD');
    const i = await invoice('1');
    const r = await receipt('2027-01-05');
    const asked = await post({ invoiceIds: [i], receiptIds: [r], ...NO_FOLDER });
    expect(asked.statusCode).toBe(409);
    expect(asked.json().error).toMatchObject({
      code: 'FOLDER_NOT_FOUND',
      message: 'Palmwood has no folder in 2027 yet.',
      details: { vendorName: 'Palmwood', year: 2027, handMadeCandidates: [{ id: custom.id, title: 'PALMWOOD', archived: false }] },
    });
    expect(await bundleCount()).toBe(0);
    expect((await row(i)).location).toBe('open_bills');
    expect(await t.db.select().from(folders)).toHaveLength(1);
    // "Create the folder" would clash with the hand-made one, so the screen offers it to be chosen.
    expect((await post({ invoiceIds: [i], receiptIds: [r] })).json().error.code).toBe('VALIDATION');
    const ok = await post({ invoiceIds: [i], receiptIds: [r], ...NO_FOLDER, useFolderId: custom.id });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().bundle.folderId).toBe(custom.id);
    expect((await vendorFolder('Palmwood', 2027))!.id).toBe(custom.id);
    // The next bundle for Palmwood in 2027 goes there without a question.
    const again = await post({ invoiceIds: [await invoice('2')], receiptIds: [await receipt('2027-02-01')], ...NO_FOLDER });
    expect(again.json().bundle.folderId).toBe(custom.id);
  });

  it('asks before a new bundle lands in an archived folder, and brings it back on yes', async () => {
    await setYear(2027, 'open');
    const [f] = await t.db
      .insert(folders)
      .values({ organizationId: TEST_ORG_ID, year: 2027, title: 'Palmwood', vendorId: await vendor('Palmwood'), archivedAt: new Date() })
      .returning();
    const body = { invoiceIds: [await invoice('1')], receiptIds: [await receipt('2027-01-05')] };
    const asked = await post(body);
    expect(asked.json().error).toMatchObject({ code: 'FOLDER_ARCHIVED', details: { folderId: f!.id, title: 'Palmwood', year: 2027 } });
    expect(await bundleCount()).toBe(0);
    const ok = await post({ ...body, confirmUnarchive: true });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().bundle.folderId).toBe(f!.id);
    expect((await vendorFolder('Palmwood', 2027))!.archivedAt).toBeNull();
  });

  it('asks before a moved bundle lands in a missing or archived folder, when a receipt is added or replaced', async () => {
    const b = await bundle({ paymentDate: '2027-01-05' });
    const early = await receipt('2026-12-28');
    const asked = await addReceipt(b.id, { receiptId: early, invoiceIds: [], confirmMultipleReceipts: true, ...NO_FOLDER });
    expect(asked.json().error).toMatchObject({ code: 'FOLDER_NOT_FOUND', details: { year: 2026 } });
    expect((await row(early)).location).toBe('unattached');
    expect((await getBundle(b.id)).json().bundle.year).toBe(2027);

    await setYear(2026, 'open');
    await t.db
      .insert(folders)
      .values({ organizationId: TEST_ORG_ID, year: 2026, title: 'Palmwood', vendorId: await vendor('Palmwood'), archivedAt: new Date() });
    const archived = await replace(b.id, b.receiptId, early, filer, NO_FOLDER);
    expect(archived.json().error.code).toBe('FOLDER_ARCHIVED');
    expect((await row(b.receiptId)).location).toBe('bundle');
    const moved = await replace(b.id, b.receiptId, early, filer, { ...NO_FOLDER, confirmUnarchive: true });
    expect(moved.statusCode).toBe(200);
    expect(moved.json().bundle).toMatchObject({ year: 2026, folderId: (await vendorFolder('Palmwood', 2026))!.id });
    expect((await vendorFolder('Palmwood', 2026))!.archivedAt).toBeNull();
  });

  it('asks before a receipt is added to or replaced in a bundle whose folder is archived, and brings it back on yes', async () => {
    const b = await bundle({ paymentDate: '2027-01-05' });
    await t.db.update(folders).set({ archivedAt: new Date() }).where(eq(folders.id, b.folderId));
    const later = await receipt('2027-01-20');
    const added = await addReceipt(b.id, { receiptId: later, invoiceIds: [], confirmMultipleReceipts: true });
    expect(added.json().error).toMatchObject({ code: 'FOLDER_ARCHIVED', details: { folderId: b.folderId, year: 2027 } });
    expect((await row(later)).location).toBe('unattached');
    const swapped = await replace(b.id, b.receiptId, later);
    expect(swapped.json().error.code).toBe('FOLDER_ARCHIVED');
    expect((await row(b.receiptId)).location).toBe('bundle');
    const ok = await replace(b.id, b.receiptId, later, filer, { confirmUnarchive: true });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().bundle.folderId).toBe(b.folderId);
    expect((await vendorFolder('Palmwood', 2027))!.archivedAt).toBeNull();
    const restored = await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'folder.restore'));
    expect(restored.map((e) => e.entityId)).toEqual([b.folderId]);
  });

  it('asks about the folder last, after the receipts and the amounts', async () => {
    const i = await invoice('1', '2026-12-18', { cents: 100 });
    const body = {
      invoiceIds: [i],
      receiptIds: [await receipt('2027-01-05', { cents: 50 }), await receipt('2027-01-06', { cents: 10 })],
      ...NO_FOLDER,
    };
    expect((await post(body)).json().error.code).toBe('MULTIPLE_RECEIPTS');
    expect((await post({ ...body, confirmMultipleReceipts: true })).json().error.code).toBe('AMOUNT_MISMATCH');
    expect((await post({ ...body, confirmMultipleReceipts: true, confirmAmountMismatch: true })).json().error.code).toBe(
      'FOLDER_NOT_FOUND',
    );
    expect(
      (await post({ ...body, confirmMultipleReceipts: true, confirmAmountMismatch: true, confirmCreateFolder: true })).statusCode,
    ).toBe(200);
  });
});
