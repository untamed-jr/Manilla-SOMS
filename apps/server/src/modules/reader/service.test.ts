// Plan 3 Task 4: the read request, and Manila learning where each vendor prints its details. Every file here is an
// invented lookalike drawn by the tests; nothing is copied from a real document.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { READ_BUSY_MESSAGE, type UploadMeta } from '@manila/shared';
import { auditEntries, documents, organizations, vendorReadingHints, vendors } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { selfRepeatingPageTree } from '../../test/hostile-pdfs.ts';
import { storeOriginal } from '../files/store-original.ts';
import { createDocument } from '../documents/service.ts';
import { cachedReading, clearReadings } from './cache.ts';
import { readerSlots } from './limits.ts';
import { readDocument } from './service.ts';
import { drawPages, INVOICE_PAGES, type Placed } from './test/fixtures.ts';
import { createHash } from 'node:crypto';

// A reading that waits 300 ms for its turn is answered "busy", so the wait can be seen without a 30-second pause.
vi.mock('./limits.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('./limits.ts')>();
  const { Slots } = await import('../files/slots.ts');
  return { ...real, readerSlots: new Slots(1, 300, real.READER_BUSY_MESSAGE) };
});

const SLOW = { timeout: 60_000 };
type T = Awaited<ReturnType<typeof createTestApp>>;
let t: T;
let filer: Awaited<ReturnType<T['as']>>;
let viewer: Awaited<ReturnType<T['as']>>;

beforeEach(async () => {
  clearReadings();
  t = await createTestApp();
  filer = await t.as('filer');
  viewer = await t.as('viewer');
  await addVendor(TEST_ORG_ID, 'Cedar Ridge Supply');
});
afterEach(async () => {
  await t.close();
});

async function addVendor(orgId: string, name: string) {
  const [v] = await t.db.insert(vendors).values({ organizationId: orgId, name, nameKey: name.toLowerCase() }).returning();
  return v!;
}
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

function multipart(parts: { name: string; value: string | Buffer; filename?: string }[]) {
  const boundary = '----manilaread';
  const chunks: Buffer[] = [];
  for (const p of parts) {
    const disp = `form-data; name="${p.name}"${p.filename !== undefined ? `; filename="${p.filename}"` : ''}`;
    const type = p.filename !== undefined ? '\r\nContent-Type: application/octet-stream' : '';
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: ${disp}${type}\r\n\r\n`), Buffer.from(p.value), Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}
function readRequest(file: Buffer, meta: unknown = {}, who: Pick<typeof filer, 'inject'> = filer) {
  const { payload, headers } = multipart([
    { name: 'meta', value: JSON.stringify(meta) },
    { name: 'file', value: file, filename: 'bill.pdf' },
  ]);
  return who.inject({ method: 'POST', url: '/api/reader/read', payload, headers });
}
function save(file: Buffer, meta: Record<string, unknown>) {
  const { payload, headers } = multipart([
    { name: 'meta', value: JSON.stringify(meta) },
    { name: 'file', value: file, filename: 'bill.pdf' },
  ]);
  return filer.inject({ method: 'POST', url: '/api/documents', payload, headers });
}
const invoiceMeta = (o: Record<string, unknown> = {}) => ({
  kind: 'invoice',
  vendorName: 'Cedar Ridge Supply',
  invoiceNumber: 'CR-2044',
  invoiceDate: '2027-03-09',
  totalCents: 41200,
  destination: 'open_bills',
  ...o,
});

const storedFiles = (): string[] => {
  const root = join(t.dataDir, 'files');
  if (!existsSync(root)) return [];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(join(d, e.name)) : out.push(e.name);
  };
  walk(root);
  return out;
};
const counts = async () => ({
  documents: (await t.db.select().from(documents)).length,
  audit: (await t.db.select().from(auditEntries)).length,
  hints: (await t.db.select().from(vendorReadingHints)).length,
  vendors: (await t.db.select().from(vendors)).length,
});

/** An invented invoice whose PO is printed under a label Manila does not know ("Site Tag"). */
function siteTagInvoice(number: string, po: string, total = '$412.00'): Promise<Buffer> {
  return drawPages([
    [
      { text: 'Cedar Ridge Supply', x: 72, top: 72, size: 18, bold: true },
      { text: 'INVOICE', x: 72, top: 110, size: 14, bold: true },
      { text: 'Invoice Number:', x: 72, top: 150 },
      { text: number, x: 230, top: 150 },
      { text: 'Invoice Date:', x: 72, top: 170 },
      { text: '3/9/2027', x: 230, top: 170 },
      { text: 'Site Tag:', x: 72, top: 190 },
      { text: po, x: 230, top: 190 },
      { text: 'Total Invoice', x: 72, top: 400, bold: true },
      { text: total, x: 400, top: 400, bold: true },
    ],
  ]);
}

describe('POST /api/reader/read', () => {
  it(
    'answers what was read, and saves nothing: no file, no row, no audit entry, no hint',
    async () => {
      const before = await counts();
      const pdf = await drawPages(INVOICE_PAGES);
      const res = await readRequest(pdf);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        status: 'read',
        type: 'invoice',
        fromPicture: false,
        parts: null,
        fields: {
          vendorName: 'Cedar Ridge Supply',
          number: 'CR-2044',
          date: '2027-03-09',
          poNumber: 'RIVER-12',
          totalCents: 41200,
          paidInvoiceNumbers: [],
        },
      });
      expect(storedFiles()).toEqual([]);
      expect(await counts()).toEqual(before);
      expect(cachedReading(TEST_ORG_ID, sha256(pdf), null)?.fields.number).toBe('CR-2044');
    },
    SLOW,
  );

  it('is for Admins and Filers only, and for signed-in people', async () => {
    const pdf = await drawPages(INVOICE_PAGES);
    expect((await readRequest(pdf, {}, viewer)).statusCode).toBe(403);
    const { payload, headers } = multipart([{ name: 'file', value: pdf, filename: 'bill.pdf' }]);
    expect((await t.app.inject({ method: 'POST', url: '/api/reader/read', payload, headers })).statusCode).toBe(401);
  });

  it('refuses a Viewer in the service itself, not only in the route', async () => {
    const pdf = await drawPages(INVOICE_PAGES);
    await expect(readDocument(t.db, viewer.ctx, pdf, {})).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it(
    'checks the request with Zod: unknown details and the email source are refused, and the details may be left out',
    async () => {
      const pdf = await drawPages(INVOICE_PAGES);
      expect((await readRequest(pdf, { source: 'email' })).statusCode).toBe(400);
      expect((await readRequest(pdf, { extra: 1 })).statusCode).toBe(400);
      const { payload, headers } = multipart([{ name: 'file', value: pdf, filename: 'bill.pdf' }]);
      expect((await filer.inject({ method: 'POST', url: '/api/reader/read', payload, headers })).statusCode).toBe(200);
      const noFile = multipart([{ name: 'meta', value: '{}' }]);
      expect((await filer.inject({ method: 'POST', url: '/api/reader/read', ...noFile })).statusCode).toBe(400);
    },
    SLOW,
  );

  it('refuses a file that is not a PDF or picture, as an upload would', async () => {
    const res = await readRequest(Buffer.from('just some words'));
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('UNSUPPORTED_FILE');
  });

  it(
    'answers "nothing" for a hostile PDF, a locked or damaged one, and a page with no details; the next reading still works',
    async () => {
      for (const bad of [
        selfRepeatingPageTree(40),
        Buffer.from('%PDF-1.4 not really'),
        await drawPages([[{ text: 'Thank you', x: 72, top: 100 }]]),
      ]) {
        const res = await readRequest(bad);
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ status: 'nothing' });
      }
      expect((await readRequest(await drawPages(INVOICE_PAGES))).json().status).toBe('read');
    },
    SLOW,
  );

  it(
    'answers "busy" when the reader is held longer than the wait, and works again once it is free',
    async () => {
      let release!: () => void;
      const held = readerSlots.run(() => new Promise<void>((resolve) => (release = resolve)));
      const pdf = await drawPages(INVOICE_PAGES);
      const res = await readRequest(pdf);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: 'busy' });
      release();
      await held;
      expect((await readRequest(pdf)).json().status).toBe('read');
      expect(READ_BUSY_MESSAGE).toBe('Manila is busy reading other documents. Type the details in.');
    },
    SLOW,
  );

  it(
    'reads a picture with OCR, and says so',
    async () => {
      const png = readFileSync(fileURLToPath(new URL('./test/ocr-page.png', import.meta.url)));
      const out = await readDocument(t.db, { orgId: TEST_ORG_ID, user: filer.ctx.user }, png, {});
      expect(out).toMatchObject({ status: 'read', fromPicture: true, type: 'invoice', parts: null });
      expect(out.status === 'read' && out.fields.number).toBe('CR-20441');
    },
    SLOW,
  );

  it(
    'goes straight to the pictures for a scan: a text page scanned reads as nothing',
    async () => {
      const out = await readRequest(await drawPages(INVOICE_PAGES), { source: 'scan' });
      expect(out.json()).toEqual({ status: 'nothing' });
    },
    SLOW,
  );

  it(
    'reads the first and last pages of a long PDF and offers no split',
    async () => {
      const filler: Placed[][] = Array.from({ length: 39 }, () => [{ text: 'Notes', x: 72, top: 100 }]);
      const res = await readRequest(await drawPages([INVOICE_PAGES[0]!, ...filler]));
      expect(res.json()).toMatchObject({ status: 'read', parts: null, fields: { number: 'CR-2044' } });
    },
    SLOW,
  );

  it(
    'offers the parts of a PDF that holds two invoices, each with its own details',
    async () => {
      const second = INVOICE_PAGES[0]!.map((p) => (p.text === 'CR-2044' ? { ...p, text: 'CR-2051' } : p));
      const pdf = await drawPages([INVOICE_PAGES[0]!, second]);
      const out = (await readRequest(pdf)).json();
      expect(out.parts).toHaveLength(2);
      expect(out.parts.map((p: { first: number; last: number }) => [p.first, p.last])).toEqual([
        [1, 1],
        [2, 2],
      ]);
      expect(out.parts.map((p: { fields: { number: string } }) => p.fields.number)).toEqual(['CR-2044', 'CR-2051']);
      expect(cachedReading(TEST_ORG_ID, sha256(pdf), { first: 2, last: 2 })?.fields.number).toBe('CR-2051');
    },
    SLOW,
  );
});

describe('learning from what the person saves', () => {
  it(
    'writes one hint for a corrected PO, names it in the audit entry, and the next reading of that vendor uses it',
    async () => {
      const first = await siteTagInvoice('CR-3001', 'LAKE-9');
      expect((await readRequest(first)).json().fields.poNumber).toBeNull();
      const res = await save(first, invoiceMeta({ invoiceNumber: 'CR-3001', poNumber: 'LAKE-9' }));
      expect(res.statusCode).toBe(200);
      const hints = await t.db.select().from(vendorReadingHints);
      expect(hints).toHaveLength(1);
      expect(hints[0]).toMatchObject({
        organizationId: TEST_ORG_ID,
        docType: 'invoice',
        field: 'po',
        anchor: 'sitetag',
        relation: 'right',
      });
      const audit = (await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'document.create'))).at(-1)!;
      const reading = (audit.after as { reading: { filled: string[]; corrected: string[]; learned: string[] } }).reading;
      expect(reading.learned).toContain('po');
      expect(reading.corrected).toContain('po');
      expect(reading.filled).toEqual(expect.arrayContaining(['number', 'date', 'total']));
      // Only names of details, never the words read: the entry holds exactly these three lists of names.
      expect(Object.keys(reading).sort()).toEqual(['corrected', 'filled', 'learned']);
      for (const word of ['LAKE-9', 'sitetag', 'CR-3001', 'Cedar Ridge']) expect(JSON.stringify(reading)).not.toContain(word);
      const second = await siteTagInvoice('CR-3002', 'PINE-4');
      expect((await readRequest(second)).json().fields.poNumber).toBe('PINE-4');
    },
    SLOW,
  );

  it(
    'replaces the older hint of the same vendor, type and detail with a newer correction',
    async () => {
      const first = await siteTagInvoice('CR-3001', 'LAKE-9');
      await readRequest(first);
      await save(first, invoiceMeta({ invoiceNumber: 'CR-3001', poNumber: 'LAKE-9' }));
      // The same vendor later prints the PO under another label.
      const other = await drawPages([
        [
          { text: 'Cedar Ridge Supply', x: 72, top: 72, size: 18, bold: true },
          { text: 'INVOICE', x: 72, top: 110, size: 14, bold: true },
          { text: 'Invoice Number:', x: 72, top: 150 },
          { text: 'CR-3003', x: 230, top: 150 },
          { text: 'Dock Code:', x: 72, top: 190 },
          { text: 'OAK-2', x: 230, top: 190 },
        ],
      ]);
      await readRequest(other);
      await save(other, invoiceMeta({ invoiceNumber: 'CR-3003', poNumber: 'OAK-2' }));
      const hints = await t.db.select().from(vendorReadingHints).where(eq(vendorReadingHints.field, 'po'));
      expect(hints.map((h) => h.anchor)).toEqual(['dockcode']);
    },
    SLOW,
  );

  it(
    'a save refused by a question writes no hint',
    async () => {
      const pdf = await siteTagInvoice('CR-3001', 'LAKE-9');
      await readRequest(pdf);
      const before = await counts();
      const res = await save(pdf, invoiceMeta({ vendorName: 'Nobody Supply', poNumber: 'LAKE-9' }));
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('VENDOR_NOT_FOUND');
      expect(await counts()).toEqual(before);
    },
    SLOW,
  );

  it(
    'writes the hint in the document transaction: when the save is rolled back, so is the hint',
    async () => {
      const pdf = await siteTagInvoice('CR-3001', 'LAKE-9');
      await readRequest(pdf);
      await expect(
        t.db.transaction(async (tx) => {
          const stored = await storeOriginal(tx, t.dataDir, pdf);
          await createDocument(
            tx,
            filer.ctx,
            stored,
            'bill.pdf',
            invoiceMeta({ invoiceNumber: 'CR-3001', poNumber: 'LAKE-9' }) as UploadMeta,
          );
          expect((await tx.select().from(vendorReadingHints)).length).toBe(1);
          throw new Error('stop here');
        }),
      ).rejects.toThrow('stop here');
      expect(await t.db.select().from(vendorReadingHints)).toEqual([]);
      expect(await t.db.select().from(documents)).toEqual([]);
    },
    SLOW,
  );

  it(
    'with the readings forgotten (a restart), the document is still saved and nothing is learned',
    async () => {
      const pdf = await siteTagInvoice('CR-3001', 'LAKE-9');
      await readRequest(pdf);
      clearReadings();
      expect((await save(pdf, invoiceMeta({ invoiceNumber: 'CR-3001', poNumber: 'LAKE-9' }))).statusCode).toBe(200);
      expect(await t.db.select().from(vendorReadingHints)).toEqual([]);
      const audit = (await t.db.select().from(auditEntries).where(eq(auditEntries.action, 'document.create'))).at(-1)!;
      expect(audit.after).not.toHaveProperty('reading');
    },
    SLOW,
  );

  it(
    'one organization never affects another organization reading the same file',
    async () => {
      const [orgB] = await t.db.insert(organizations).values({ name: 'Other Clinic' }).returning();
      await addVendor(orgB!.id, 'Cedar Ridge Supply');
      const ctxB = { orgId: orgB!.id, user: filer.ctx.user };
      const pdf = await siteTagInvoice('CR-3001', 'LAKE-9');
      await readRequest(pdf);
      await save(pdf, invoiceMeta({ invoiceNumber: 'CR-3001', poNumber: 'LAKE-9' }));
      const again = await siteTagInvoice('CR-3002', 'PINE-4');
      const mine = await readDocument(t.db, filer.ctx, again, {});
      const theirs = await readDocument(t.db, ctxB, again, {});
      expect(mine.status === 'read' && mine.fields.poNumber).toBe('PINE-4');
      expect(theirs.status === 'read' && theirs.fields.poNumber).toBeNull();
      expect(cachedReading(orgB!.id, sha256(again), null)).toBeDefined();
      // The cache is per organization too: B's save of the file A read learns nothing from A's reading.
      expect(cachedReading(orgB!.id, sha256(pdf), null)).toBeUndefined();
    },
    SLOW,
  );

  it(
    'another organization never gets a learned address or hint, even for a vendor it also has',
    async () => {
      const [orgB] = await t.db.insert(organizations).values({ name: 'Other Clinic' }).returning();
      await addVendor(orgB!.id, 'Alpha Wheels');
      const ctxB = { orgId: orgB!.id, user: filer.ctx.user };
      const withDomain = (number: string, po: string) =>
        drawPages([
          [
            { text: 'INVOICE', x: 72, top: 110, size: 14, bold: true },
            { text: 'Invoice Number:', x: 72, top: 150 },
            { text: number, x: 230, top: 150 },
            { text: 'Site tag', x: 72, top: 190 },
            { text: po, x: 330, top: 190 },
            { text: 'Pay online at www.harbor-billing.example', x: 72, top: 700 },
          ],
        ]);
      const first = await withDomain('HB-1', 'LAKE-9');
      await readRequest(first);
      expect(
        (await save(first, invoiceMeta({ vendorName: 'Alpha Wheels', confirmNewVendor: true, invoiceNumber: 'HB-1', poNumber: 'LAKE-9' })))
          .statusCode,
      ).toBe(200);
      const again = await withDomain('HB-2', 'PINE-4');
      const mine = await readDocument(t.db, filer.ctx, again, {});
      const theirs = await readDocument(t.db, ctxB, again, {});
      expect(mine.status === 'read' && mine.fields.vendorName).toBe('Alpha Wheels');
      expect(theirs.status === 'read' && theirs.fields.vendorName).toBeNull();
      expect(theirs.status === 'read' && theirs.fields.poNumber).toBeNull();
    },
    SLOW,
  );

  it(
    'learns the web address of a vendor it could not read, and an address seen for two vendors fills neither',
    async () => {
      const withDomain = (number: string, domain = 'river-billing.example') =>
        drawPages([
          [
            { text: 'INVOICE', x: 72, top: 110, size: 14, bold: true },
            { text: 'Invoice Number:', x: 72, top: 150 },
            { text: number, x: 230, top: 150 },
            { text: `Pay online at www.${domain}`, x: 72, top: 700 },
          ],
        ]);
      const meta = (vendorName: string, number: string) => invoiceMeta({ vendorName, confirmNewVendor: true, invoiceNumber: number });
      const markersNow = () => t.db.select().from(vendorReadingHints).where(eq(vendorReadingHints.relation, 'domain'));

      // One vendor: the address fills it next time.
      const solo = await withDomain('OB-1', 'ocean-billing.example');
      expect((await readRequest(solo)).json().fields.vendorName).toBeNull();
      expect((await save(solo, meta('Alpha Wheels', 'OB-1'))).statusCode).toBe(200);
      expect((await readRequest(await withDomain('OB-2', 'ocean-billing.example'))).json().fields.vendorName).toBe('Alpha Wheels');

      // Two documents read before either is saved, then saved for two vendors.
      const a = await withDomain('RB-5001');
      const b = await withDomain('RB-5002');
      expect((await readRequest(a)).json().fields.vendorName).toBeNull();
      expect((await readRequest(b)).json().fields.vendorName).toBeNull();
      expect((await save(a, meta('Alpha Wheels', 'RB-5001'))).statusCode).toBe(200);
      expect((await markersNow()).find((m) => m.anchor === 'river-billing.example')).toMatchObject({
        docType: null,
        field: 'vendor',
        relation: 'domain',
      });
      expect((await readRequest(await withDomain('RB-5003'))).json().fields.vendorName).toBe('Alpha Wheels');
      expect((await save(b, meta('Beta Ramps', 'RB-5002'))).statusCode).toBe(200);
      const shared = (await markersNow()).filter((m) => m.anchor === 'river-billing.example');
      expect(shared).toHaveLength(1);
      expect(shared[0]!.vendorId).toBeNull();
      expect((await readRequest(await withDomain('RB-5004'))).json().fields.vendorName).toBeNull();

      // It stays unusable when a vendor saves another document with it.
      const c = await withDomain('RB-5005');
      await readRequest(c);
      expect((await save(c, meta('Alpha Wheels', 'RB-5005'))).statusCode).toBe(200);
      expect((await readRequest(await withDomain('RB-5006'))).json().fields.vendorName).toBeNull();
      // The other address is untouched.
      expect((await readRequest(await withDomain('OB-3', 'ocean-billing.example'))).json().fields.vendorName).toBe('Alpha Wheels');
    },
    SLOW,
  );

  it(
    'keeps no label with a run of 4 digits, even if written straight to the table',
    async () => {
      const pdf = await drawPages([
        [
          { text: 'Cedar Ridge Supply', x: 72, top: 72, size: 18, bold: true },
          { text: 'INVOICE', x: 72, top: 110, size: 14, bold: true },
          { text: 'Invoice Number:', x: 72, top: 150 },
          { text: 'CR-3001', x: 230, top: 150 },
          { text: 'Ticket 48213 code:', x: 72, top: 190 },
          { text: 'LAKE-9', x: 330, top: 190 },
        ],
      ]);
      await readRequest(pdf);
      await save(pdf, invoiceMeta({ invoiceNumber: 'CR-3001', poNumber: 'LAKE-9' }));
      expect((await t.db.select().from(vendorReadingHints)).filter((h) => /\d{4}/.test(h.anchor) && h.relation !== 'domain')).toEqual([]);
      const [v] = await t.db
        .select()
        .from(vendors)
        .where(and(eq(vendors.organizationId, TEST_ORG_ID), eq(vendors.name, 'Cedar Ridge Supply')));
      await expect(
        t.db.insert(vendorReadingHints).values({
          organizationId: TEST_ORG_ID,
          vendorId: v!.id,
          docType: 'invoice',
          field: 'po',
          anchor: 'ticket48213',
          relation: 'right',
          updatedBy: filer.ctx.user.id,
        }),
      ).rejects.toThrow();
    },
    SLOW,
  );
});
