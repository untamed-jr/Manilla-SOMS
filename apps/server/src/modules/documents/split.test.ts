import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { PDFDict, PDFDocument, PDFName, PDFRawStream, StandardFonts, type PDFPage } from 'pdf-lib';
import { SPLIT_NOT_PDF_MESSAGE, SPLIT_PAGES_MESSAGE, SPLIT_UNREADABLE_MESSAGE, UPLOAD_KEY_REUSED_MESSAGE } from '@manila/shared';
import { auditEntries, documents, folders, years } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { adminUrl } from '../../test/real-postgres.ts';
import { makePdfPart } from '../files/pdf-guard.ts';
import { storeOriginals } from '../files/store-original.ts';
import { cacheKeepReading, clearReadings } from '../reader/cache.ts';
import { lockedPdf } from '../reader/test/fixtures.ts';
import { objectStreamBomb, selfRepeatingPageTree } from '../../test/hostile-pdfs.ts';

// Records the order content locks are taken in, and lets a test hold a request right after it has taken them.
const locks = vi.hoisted(() => ({
  order: [] as string[],
  holdAfter: undefined as undefined | { count: number; until: Promise<void>; reached: () => void },
}));
vi.mock('../files/lock.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../files/lock.ts')>();
  return {
    ...real,
    lockContent: async (...args: Parameters<typeof real.lockContent>) => {
      await real.lockContent(...args);
      locks.order.push(args[1]);
      const hold = locks.holdAfter;
      if (hold && --hold.count === 0) {
        locks.holdAfter = undefined;
        hold.reached();
        await hold.until;
      }
    },
  };
});

type T = Awaited<ReturnType<typeof createTestApp>>;
type Who = Awaited<ReturnType<T['as']>>;
let t: T;
let filer: Who;
let admin: Who;
let viewer: Who;

beforeEach(async () => {
  locks.order.length = 0;
  locks.holdAfter = undefined;
  clearReadings();
  t = await createTestApp();
  filer = await t.as('filer');
  admin = await t.as('admin');
  viewer = await t.as('viewer');
});
afterEach(async () => {
  await t.close();
});

const KEY_A = '0b6f3a52-6c1e-4f7a-9d2b-1a2b3c4d5e6f';
const KEY_B = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const PHOTO = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#336699' } })
  .jpeg()
  .toBuffer();
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const diskPath = (sha: string) => join(t.dataDir, 'files', sha.slice(0, 2), sha.slice(2, 4), sha);
const onDisk = (sha: string) => existsSync(diskPath(sha));

let made = 0;
/**
 * An invented four-page PDF holding two documents: a credit memo on pages 1 to 2 and an invoice on pages 3 to 4. Every
 * page has its own size and text, and page 3 carries a picture. Saved with object streams, as many vendors' PDFs are.
 */
async function twoDocumentPdf(pages = 4): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`invented ${++made}`);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const picture = await pdf.embedJpg(PHOTO);
  for (let i = 1; i <= pages; i++) {
    const page = pdf.addPage([600 + i, 800 + i]);
    page.drawText(i <= 2 ? `CREDIT MEMO CM-7 page ${i}` : `INVOICE 100 page ${i}`, { x: 50, y: 700, size: 14, font });
    if (i === 3) page.drawImage(picture, { x: 50, y: 300, width: 120, height: 90 });
  }
  return Buffer.from(await pdf.save({ useObjectStreams: true }));
}

function multipart(meta: unknown, file: Buffer, filename: string) {
  const boundary = '----manilasplit';
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="meta"\r\n\r\n${JSON.stringify(meta)}\r\n`),
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    ),
    file,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}
const upload = (meta: unknown, file: Buffer, filename = 'Vendor bills.pdf', who: Pick<Who, 'inject'> = filer) =>
  who.inject({ method: 'POST', url: '/api/documents', ...multipart(meta, file, filename) });

const cm = (o: Record<string, unknown> = {}) => ({
  kind: 'credit_memo',
  vendorName: 'Cedar Ridge Supply',
  confirmNewVendor: true,
  creditMemoNumber: 'CM-7',
  creditMemoDate: '2027-01-14',
  totalCents: -2500,
  destination: 'open_bills',
  split: { first: 1, last: 2 },
  ...o,
});
const inv = (o: Record<string, unknown> = {}) => ({
  kind: 'invoice',
  vendorName: 'Cedar Ridge Supply',
  confirmNewVendor: true,
  invoiceNumber: '100',
  invoiceDate: '2027-01-15',
  totalCents: 5000,
  destination: 'open_bills',
  split: { first: 3, last: 4 },
  ...o,
});
const rcpt = (o: Record<string, unknown> = {}) => ({
  kind: 'receipt',
  vendorName: 'Cedar Ridge Supply',
  confirmNewVendor: true,
  paymentDate: '2027-01-20',
  totalCents: 2500,
  ...o,
});

async function makeFolder(year = 2027, title = 'Statements') {
  await t.db.insert(years).values({ organizationId: TEST_ORG_ID, year }).onConflictDoNothing();
  const [f] = await t.db.insert(folders).values({ organizationId: TEST_ORG_ID, year, title }).returning();
  return f!;
}
const rowOf = async (id: string) => (await t.db.select().from(documents).where(eq(documents.id, id)))[0]!;
const creates = async () => (await t.db.select().from(auditEntries)).filter((a) => a.action === 'document.create');
async function expectRefused(res: Awaited<ReturnType<typeof upload>>, message: string) {
  expect(res.statusCode).toBe(400);
  expect(res.json().error).toMatchObject({ code: 'VALIDATION', message });
}

/** The bytes of a page's content streams and of every picture it draws, as stored (still packed). */
function streamsOf(pdf: PDFDocument, page: PDFPage): { contents: string[]; pictures: string[] } {
  const raw = (o: unknown) => Buffer.from((pdf.context.lookup(o as never) as PDFRawStream).getContents()).toString('hex');
  const contents = page.node.Contents();
  const list = contents && 'asArray' in contents ? contents.asArray() : contents ? [page.node.get(PDFName.of('Contents'))] : [];
  const xobjects = page.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  const pictures = xobjects ? xobjects.keys().map((k) => raw(xobjects.get(k))) : [];
  return { contents: list.map(raw), pictures };
}

describe('splitting a PDF into separate documents', () => {
  it('stores the original exactly as uploaded and each part as whole pages copied unchanged', async () => {
    const original = await twoDocumentPdf();
    const first = await upload(cm({ uploadKey: KEY_A }), original);
    expect(first.statusCode).toBe(200);
    const second = await upload(inv({ uploadKey: KEY_B }), original);
    expect(second.statusCode).toBe(200);

    const a = await rowOf(first.json().document.id);
    const b = await rowOf(second.json().document.id);
    // The original is stored under its own fingerprint, byte for byte, and both parts point at it.
    expect(readFileSync(diskPath(sha256(original))).equals(original)).toBe(true);
    expect([a.splitFromSha256, a.splitFirstPage, a.splitLastPage]).toEqual([sha256(original), 1, 2]);
    expect([b.splitFromSha256, b.splitFirstPage, b.splitLastPage]).toEqual([sha256(original), 3, 4]);
    expect(a.sha256).not.toBe(sha256(original));
    expect(a.originalName).toBe('Vendor bills, pages 1 to 2.pdf');
    expect(b.originalName).toBe('Vendor bills, pages 3 to 4.pdf');
    expect(first.json().document.splitFrom).toEqual({ first: 1, last: 2, originalName: 'Vendor bills.pdf' });

    // Each part's pages carry the original's content and picture streams, byte for byte, and nothing else.
    const src = await PDFDocument.load(original);
    for (const [row, from] of [
      [a, 1],
      [b, 3],
    ] as const) {
      const part = await PDFDocument.load(readFileSync(diskPath(row.sha256)));
      expect(part.getPageCount()).toBe(2);
      part.getPages().forEach((page, i) => {
        const was = src.getPage(from - 1 + i);
        expect(page.getSize()).toEqual(was.getSize());
        expect(streamsOf(part, page).contents.length).toBeGreaterThan(0);
        expect(streamsOf(part, page)).toEqual(streamsOf(src, was));
      });
    }
    expect(streamsOf(src, src.getPage(2)).pictures).toHaveLength(1);

    // Downloads give each part's own file, and the original's own route gives the uploaded bytes.
    const file = await filer.inject({ method: 'GET', url: `/api/documents/${a.id}/file` });
    expect(file.rawPayload.equals(readFileSync(diskPath(a.sha256)))).toBe(true);
    const orig = await filer.inject({ method: 'GET', url: `/api/documents/${b.id}/original` });
    expect(orig.statusCode).toBe(200);
    expect(orig.headers['content-type']).toBe('application/pdf');
    expect(orig.headers['content-disposition']).toContain('filename="Vendor bills.pdf"');
    expect(orig.rawPayload.equals(original)).toBe(true);
  });

  it('makes the same bytes every time, with no date or producer written', async () => {
    const original = await twoDocumentPdf();
    const one = await makePdfPart(original, 3, 4);
    await new Promise((r) => setTimeout(r, 1100)); // a date written to the second would now differ
    const two = await makePdfPart(original, 3, 4);
    if (!('bytes' in one) || !('bytes' in two)) throw new Error('not split');
    expect(Buffer.from(one.bytes).equals(Buffer.from(two.bytes))).toBe(true);
    const part = await PDFDocument.load(one.bytes, { updateMetadata: false });
    expect(part.getProducer()).toBeUndefined();
    expect(part.getCreationDate()).toBeUndefined();
    expect(part.getModificationDate()).toBeUndefined();
    expect(Buffer.from(one.bytes).toString('latin1')).not.toMatch(/\/ObjStm|\/CreationDate|\/ModDate/);
  });

  it('names a one-page part ", page 2" and says its pages in the audit entry', async () => {
    const original = await twoDocumentPdf(3);
    const res = await upload(rcpt({ split: { first: 2, last: 2 } }), original, 'Statement.PDF');
    expect(res.statusCode).toBe(200);
    expect(res.json().document).toMatchObject({ originalName: 'Statement, page 2.pdf', splitFrom: { first: 2, last: 2 } });
    const part = await PDFDocument.load(readFileSync(diskPath((await rowOf(res.json().document.id)).sha256)));
    expect(part.getPages().map((p) => p.getSize())).toEqual([{ width: 602, height: 802 }]);
    const entry = (await creates()).at(-1)!;
    expect(entry.summary).toBe('Test filer 1 added a receipt from Cedar Ridge Supply (page 2 of the uploaded file)');
    expect((entry.after as Record<string, unknown>).splitFrom).toEqual({
      sha256: sha256(original),
      first: 2,
      last: 2,
      originalName: 'Statement.pdf',
    });
  });

  it('writes one audit entry per part, naming its pages and the original', async () => {
    const original = await twoDocumentPdf();
    await upload(cm(), original);
    await upload(inv(), original);
    const entries = await creates();
    expect(entries.map((e) => e.summary)).toEqual([
      'Test filer 1 added credit memo CM-7 from Cedar Ridge Supply (pages 1 to 2 of the uploaded file)',
      'Test filer 1 added invoice 100 from Cedar Ridge Supply (pages 3 to 4 of the uploaded file)',
    ]);
    expect(entries.map((e) => (e.after as { splitFrom: unknown }).splitFrom)).toEqual([
      { sha256: sha256(original), first: 1, last: 2, originalName: 'Vendor bills.pdf' },
      { sha256: sha256(original), first: 3, last: 4, originalName: 'Vendor bills.pdf' },
    ]);
  });

  it('refuses pages past the end, a split of a picture, a locked PDF, and a split of a scan part', async () => {
    const original = await twoDocumentPdf();
    await expectRefused(await upload(inv({ split: { first: 3, last: 5 } }), original), SPLIT_PAGES_MESSAGE);
    await expectRefused(await upload(inv({ split: { first: 5, last: 5 } }), original), SPLIT_PAGES_MESSAGE);
    await expectRefused(await upload(inv({ split: { first: 1, last: 1 } }), PHOTO, 'photo.jpg'), SPLIT_NOT_PDF_MESSAGE);
    await expectRefused(await upload(inv({ split: { first: 1, last: 1 } }), await lockedPdf()), SPLIT_UNREADABLE_MESSAGE);
    await expectRefused(
      await upload(inv({ split: { first: 1, last: 1 } }), Buffer.from('%PDF-1.4\nnot really a pdf\n')),
      SPLIT_UNREADABLE_MESSAGE,
    );
    const folder = await makeFolder();
    const scanPart = await upload(
      {
        kind: 'misc',
        folderId: folder.id,
        label: 'Statement',
        source: 'scan',
        scanPart: { index: 1, of: 2 },
        split: { first: 1, last: 1 },
      },
      original,
    );
    expect(scanPart.statusCode).toBe(400);
    expect(scanPart.json().error.code).toBe('VALIDATION');
    // Nothing was stored or recorded for any of them.
    expect(await t.db.select().from(documents)).toEqual([]);
    expect(await creates()).toEqual([]);
    expect(onDisk(sha256(original))).toBe(false);
  });

  it('refuses a hostile PDF that has to be stopped, and splits a normal one straight after', { timeout: 60_000 }, async () => {
    for (const hostile of [objectStreamBomb(60), selfRepeatingPageTree(25)]) {
      await expectRefused(await upload(inv({ split: { first: 1, last: 1 } }), hostile), SPLIT_UNREADABLE_MESSAGE);
    }
    expect((await upload(inv(), await twoDocumentPdf())).statusCode).toBe(200);
  });

  it('asks each part its own questions: vendor, duplicate and folder', async () => {
    const original = await twoDocumentPdf();
    const noVendor = await upload(cm({ confirmNewVendor: undefined }), original);
    expect(noVendor.json().error.code).toBe('VENDOR_NOT_FOUND');
    expect((await upload(cm(), original)).statusCode).toBe(200);
    // The second part is an invoice of the same vendor whose number is already taken by an invoice.
    expect((await upload(inv({ split: undefined, invoiceNumber: '100' }), await twoDocumentPdf())).statusCode).toBe(200);
    const dup = await upload(inv(), original);
    expect(dup.json().error.code).toBe('DUPLICATE_INVOICE');
    const direct = await upload(
      inv({ confirmDuplicate: true, destination: 'direct', confirmFileWithAmount: true, noPaymentReason: { code: 'card_refund' } }),
      original,
    );
    expect(direct.json().error.code).toBe('FOLDER_NOT_FOUND');
    const filed = await upload(
      inv({
        confirmDuplicate: true,
        destination: 'direct',
        confirmFileWithAmount: true,
        noPaymentReason: { code: 'card_refund' },
        confirmCreateFolder: true,
      }),
      original,
    );
    expect(filed.statusCode).toBe(200);
    expect(filed.json().document).toMatchObject({ location: 'folder', splitFrom: { first: 3, last: 4 } });
  });

  it('gives a repeated part request the part already saved, and refuses its key for other pages or another file', async () => {
    const original = await twoDocumentPdf();
    const saved = await upload(inv({ uploadKey: KEY_A }), original);
    const again = await upload(inv({ uploadKey: KEY_A }), original);
    expect(again.json()).toEqual({ document: saved.json().document, alreadySaved: true });
    expect(await t.db.select().from(documents)).toHaveLength(1);
    // The same key with other pages, or for the whole file, is refused.
    await expectRefused(await upload(inv({ uploadKey: KEY_A, split: { first: 1, last: 2 } }), original), UPLOAD_KEY_REUSED_MESSAGE);
    await expectRefused(await upload(inv({ uploadKey: KEY_A, split: undefined }), original), UPLOAD_KEY_REUSED_MESSAGE);
    await expectRefused(await upload(inv({ uploadKey: KEY_A }), await twoDocumentPdf()), UPLOAD_KEY_REUSED_MESSAGE);
    // A whole file saved with a key is not a part of itself.
    const whole = await upload(inv({ uploadKey: KEY_B, split: undefined, invoiceNumber: '200' }), original);
    expect(whole.statusCode).toBe(200);
    await expectRefused(await upload(inv({ uploadKey: KEY_B, invoiceNumber: '200' }), original), UPLOAD_KEY_REUSED_MESSAGE);
    expect(await t.db.select().from(documents)).toHaveLength(2);
  });

  it('learns from the reading of that part, not of the whole file', async () => {
    const original = await twoDocumentPdf();
    const fields = { vendorName: null, number: '100', date: null, poNumber: null, totalCents: null, paidInvoiceNumbers: [] };
    cacheKeepReading(TEST_ORG_ID, sha256(original), { first: 3, last: 4 }, { pages: [], type: 'invoice', vendorId: null, fields });
    await upload(inv(), original);
    expect((await creates()).at(-1)!.after).toMatchObject({
      reading: { filled: ['number'], corrected: expect.arrayContaining(['date', 'total']) },
    });
    // Pages 1 to 2 were never read on their own, so that part learns nothing.
    await upload(cm(), original);
    expect((await creates()).at(-1)!.after).not.toHaveProperty('reading');
  });

  it('takes the content locks in ascending fingerprint order, whatever order the files come in', async () => {
    const x = Buffer.from('%PDF-1.4\n% x\n');
    const y = Buffer.from('%PDF-1.4\n% y\n');
    const [low, high] = [x, y].sort((p, q) => (sha256(p) < sha256(q) ? -1 : 1));
    for (const files of [
      [low!, high!],
      [high!, low!],
    ]) {
      locks.order.length = 0;
      const stored = await t.db.transaction((tx) => storeOriginals(tx, t.dataDir, files));
      expect(locks.order).toEqual([sha256(low!), sha256(high!)]);
      // The answers come back in the order the files were given.
      expect(stored.map((s) => s.sha256)).toEqual(files.map(sha256));
    }
  });
});

describe('opening the original', () => {
  it('lets Admins and Filers open the original, never a Viewer (its other pages may belong to documents a Viewer cannot see), and is 404 for a document not split', async () => {
    const original = await twoDocumentPdf();
    const folder = await makeFolder();
    const filed = await upload({ kind: 'misc', folderId: folder.id, label: 'Statement', split: { first: 1, last: 2 } }, original);
    const open = await upload(inv(), original);
    expect(
      (await filer.inject({ method: 'GET', url: `/api/documents/${filed.json().document.id}/original` })).rawPayload.equals(original),
    ).toBe(true);
    expect(
      (await admin.inject({ method: 'GET', url: `/api/documents/${filed.json().document.id}/original` })).rawPayload.equals(original),
    ).toBe(true);
    // Even for a part filed in a folder, which a Viewer may open itself.
    expect((await viewer.inject({ method: 'GET', url: `/api/documents/${filed.json().document.id}/file` })).statusCode).toBe(200);
    expect((await viewer.inject({ method: 'GET', url: `/api/documents/${filed.json().document.id}/original` })).statusCode).toBe(403);
    expect((await viewer.inject({ method: 'GET', url: `/api/documents/${open.json().document.id}/original` })).statusCode).toBe(403);
    expect((await filer.inject({ method: 'GET', url: `/api/documents/${open.json().document.id}/original` })).statusCode).toBe(200);
    const whole = await upload(inv({ split: undefined, invoiceNumber: '300' }), await twoDocumentPdf());
    expect((await filer.inject({ method: 'GET', url: `/api/documents/${whole.json().document.id}/original` })).statusCode).toBe(404);
    expect(whole.json().document.splitFrom).toBeNull();
    expect((await t.app.inject({ method: 'GET', url: `/api/documents/${open.json().document.id}/original` })).statusCode).toBe(401);
  });
});

describe('the Trash keeps the original while any part uses it', () => {
  const trash = (id: string) => filer.inject({ method: 'DELETE', url: `/api/documents/${id}` });
  const purge = (id: string) => admin.inject({ method: 'DELETE', url: `/api/trash/${id}` });

  it('keeps the original after one part is deleted for good, and removes it with the last', async () => {
    const original = await twoDocumentPdf();
    const a = (await upload(cm(), original)).json().document;
    const b = (await upload(inv(), original)).json().document;
    const [partA, partB] = [await rowOf(a.id), await rowOf(b.id)];
    await trash(a.id);
    expect((await purge(a.id)).statusCode).toBe(204);
    expect(onDisk(partA.sha256)).toBe(false);
    expect(onDisk(sha256(original))).toBe(true);
    expect((await filer.inject({ method: 'GET', url: `/api/documents/${b.id}/original` })).rawPayload.equals(original)).toBe(true);
    await trash(b.id);
    expect((await purge(b.id)).statusCode).toBe(204);
    expect(onDisk(partB.sha256)).toBe(false);
    expect(onDisk(sha256(original))).toBe(false);
  });

  it('does the same when the Trash is emptied', async () => {
    const original = await twoDocumentPdf();
    const a = (await upload(cm(), original)).json().document;
    const b = (await upload(inv(), original)).json().document;
    await trash(a.id);
    expect((await admin.inject({ method: 'DELETE', url: '/api/trash' })).json()).toEqual({ deleted: 1 });
    expect(onDisk(sha256(original))).toBe(true);
    await trash(b.id);
    expect((await admin.inject({ method: 'DELETE', url: '/api/trash' })).json()).toEqual({ deleted: 1 });
    expect(onDisk(sha256(original))).toBe(false);
  });

  it('keeps the original when it is also uploaded whole', async () => {
    const original = await twoDocumentPdf();
    const part = (await upload(cm(), original)).json().document;
    await upload(inv({ split: undefined }), original);
    await trash(part.id);
    await purge(part.id);
    expect(onDisk(sha256(original))).toBe(true);
  });

  // The in-memory database has one connection, so a held transaction would block everything: real PostgreSQL only.
  it.runIf(adminUrl !== undefined)(
    'keeps the original when a part is saved while a sibling part is deleted for good',
    { timeout: 30_000 },
    async () => {
      const original = await twoDocumentPdf();
      const a = (await upload(cm(), original)).json().document;
      await trash(a.id);
      // Part 2's save stops right after it has taken both content locks (the original's and its own).
      let release!: () => void;
      let reached!: () => void;
      const atLocks = new Promise<void>((r) => (reached = r));
      locks.holdAfter = { count: 2, until: new Promise<void>((r) => (release = r)), reached };
      const saving = upload(inv(), original);
      await atLocks;
      let purged = false;
      const purging = purge(a.id).then((res) => {
        purged = true;
        return res;
      });
      // The purge removes part 1's row and its own file, then waits for the original's lock.
      await new Promise((r) => setTimeout(r, 500));
      expect(purged).toBe(false);
      expect(onDisk(sha256(original))).toBe(true);
      release();
      const [saved, gone] = await Promise.all([saving, purging]);
      expect(saved.statusCode).toBe(200);
      expect(gone.statusCode).toBe(204);
      expect(onDisk(sha256(original))).toBe(true);
      const orig = await filer.inject({ method: 'GET', url: `/api/documents/${saved.json().document.id}/original` });
      expect(orig.rawPayload.equals(original)).toBe(true);
    },
  );
});

describe('bundles of split parts', () => {
  it("combine each part's own pages, not the whole original", async () => {
    const original = await twoDocumentPdf();
    const invoice = (await upload(inv({ split: { first: 1, last: 2 } }), original)).json().document;
    const receipt = (await upload(rcpt({ split: { first: 4, last: 4 }, totalCents: 5000 }), original)).json().document;
    const made = await filer.inject({
      method: 'POST',
      url: '/api/bundles',
      payload: { invoiceIds: [invoice.id], receiptIds: [receipt.id], confirmCreateFolder: true },
    });
    expect(made.statusCode).toBe(200);
    const pdf = await filer.inject({ method: 'GET', url: `/api/bundles/${made.json().bundle.id}/pdf` });
    const pages = (await PDFDocument.load(pdf.rawPayload)).getPages().map((p) => p.getSize());
    expect(pages).toEqual([
      { width: 604, height: 804 },
      { width: 601, height: 801 },
      { width: 602, height: 802 },
    ]);
  });
});

describe('what a part must not carry along', () => {
  it('holds only the pages asked for, even when a link on a page points at another page', async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const one = pdf.addPage([600, 800]);
    const two = pdf.addPage([600, 800]);
    one.drawText('FIRST PAGE', { x: 50, y: 700, size: 14, font });
    two.drawText('SIBLING INVOICE PAGE', { x: 50, y: 700, size: 14, font });
    // A link on page 1 whose destination is page 2, and an ordinary web link that must stay.
    const dest = pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 100, 20], Dest: [two.ref, 'Fit'] });
    const goto = pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 30, 100, 50], A: { S: 'GoTo', D: [two.ref, 'Fit'] } });
    const web = pdf.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [0, 60, 100, 80],
      A: { S: 'URI', URI: pdf.context.obj('https://example.com/pay') },
    });
    one.node.set(
      PDFName.of('Annots'),
      pdf.context.obj([pdf.context.register(dest), pdf.context.register(goto), pdf.context.register(web)]),
    );
    const original = Buffer.from(await pdf.save({ useObjectStreams: false }));

    const part = await makePdfPart(original, 1, 1);
    if (!('bytes' in part)) throw new Error('not split');
    const out = await PDFDocument.load(part.bytes, { updateMetadata: false });
    const pageObjects = out.context
      .enumerateIndirectObjects()
      .filter(([, o]) => o instanceof PDFDict && o.get(PDFName.of('Type')) === PDFName.of('Page'));
    expect(pageObjects).toHaveLength(1); // no copy of page 2 hidden inside the part
    expect(Buffer.from(part.bytes).toString('latin1')).not.toContain('SIBLING');
    const links = out.getPage(0).node.Annots()?.size() ?? 0;
    expect(links).toBe(1); // only the web link stays
  });

  it("says the part's own page count in the audit entry of a split scan", async () => {
    // A phone scan is only pictures, one per page.
    const scan = await PDFDocument.create();
    const picture = await scan.embedJpg(PHOTO);
    for (let i = 0; i < 4; i++) scan.addPage([600, 800]).drawImage(picture, { x: 0, y: 0, width: 600, height: 800 });
    const original = Buffer.from(await scan.save({ useObjectStreams: false }));
    const res = await upload(inv({ source: 'scan', split: { first: 1, last: 2 } }), original, 'Scan 2027-01-14.pdf');
    expect(res.json().error?.message ?? '').toBe('');
    expect(res.statusCode).toBe(200);
    const entry = (await creates())[0]!;
    expect(entry.summary).toContain('(scanned, 2 pages)');
    expect(entry.summary).toContain('(pages 1 to 2 of the uploaded file)');
    expect((entry.after as { pages?: number }).pages).toBe(2);
  });
});
