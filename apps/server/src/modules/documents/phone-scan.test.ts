// Scans made by the phone's own code (apps/web/src/scan, plan 2 Task 6) are always accepted by the server's real
// checks: the guarded PDF worker and the upload route. If either side changes so that a real scan would be refused,
// these fail. Only the server's code and the phone's code are used, as they run; nothing is imitated.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { MAX_SCAN_PAGES, MAX_UPLOAD_BYTES } from '@manila/shared';
import { auditEntries, documents, folders, years } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { PDF_CHECK_TIMEOUT_MS } from '../files/pdf-guard.ts';
import { checkScan, MAX_SCAN_OBJECTS } from './scan.ts';
import { makeScanPdf, scanFileName, scanTakenAt } from '../../../../web/src/scan/makePdf.ts';
import { splitIntoParts } from '../../../../web/src/scan/parts.ts';
import { newUploadKey } from '../../../../web/src/uploadKey.ts';

type T = Awaited<ReturnType<typeof createTestApp>>;
let t: T;
let filer: Awaited<ReturnType<T['as']>>;

beforeEach(async () => {
  t = await createTestApp();
  filer = await t.as('filer');
});
afterEach(async () => {
  await t.close();
});

const webFixture = (name: string) => new Uint8Array(readFileSync(new URL(`../../../../web/src/scan/fixtures/${name}`, import.meta.url)));
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const readStored = (sha: string) => readFileSync(join(t.dataDir, 'files', sha.slice(0, 2), sha.slice(2, 4), sha));
const NOW = new Date(2027, 0, 14, 10, 32);

function upload(meta: unknown, file: Uint8Array, filename: string) {
  const boundary = '----manilaphonescan';
  const part = (name: string, value: Buffer, filenameAttr = '') =>
    Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"${filenameAttr}\r\n\r\n`),
      value,
      Buffer.from('\r\n'),
    ]);
  const payload = Buffer.concat([
    part('meta', Buffer.from(JSON.stringify(meta))),
    part('file', Buffer.from(file.buffer, file.byteOffset, file.byteLength), `; filename="${filename}"`),
    Buffer.from(`--${boundary}--\r\n`),
  ]);
  return filer.inject({
    method: 'POST',
    url: '/api/documents',
    payload,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  });
}

/**
 * A 3000 by 2250 page photo of about 1 MB, the largest a page normally is: fine grain like paper and print, so it
 * compresses like a real photo.
 */
async function largestPage(): Promise<Uint8Array> {
  const background = { r: 232, g: 228, b: 218 };
  const grain = { type: 'gaussian' as const, mean: 200, sigma: 28 };
  return new Uint8Array(
    await sharp({ create: { width: 3000, height: 2250, channels: 3, background, noise: grain } })
      .blur(1.2)
      .jpeg({ quality: 85 })
      .toBuffer(),
  );
}

describe('scans made by the phone', () => {
  it("passes the server's guarded check and the upload route at the largest size: 50 pages of 3000-pixel photos", async () => {
    const jpeg = await largestPage();
    const pdf = await makeScanPdf(
      Array.from({ length: MAX_SCAN_PAGES }, (_, i) => ({ jpeg, width: 3000, height: 2250, turn: ((i % 4) * 90) as 0 | 90 | 180 | 270 })),
      scanTakenAt(NOW),
    );
    // As large as one upload may be: close to the 50 MB limit, and no larger.
    expect(pdf.length).toBeGreaterThan(0.85 * MAX_UPLOAD_BYTES);
    expect(pdf.length).toBeLessThanOrEqual(MAX_UPLOAD_BYTES);
    // About 153 objects, against the server's cap of 520.
    expect((await PDFDocument.load(pdf, { updateMetadata: false })).context.enumerateIndirectObjects().length).toBeLessThanOrEqual(
      3 * MAX_SCAN_PAGES + 3,
    );
    expect(MAX_SCAN_OBJECTS).toBe(520);

    const started = performance.now();
    expect(await checkScan(Buffer.from(pdf))).toEqual({ pages: 50 });
    // Well inside the worker's time limit, so a slower server does not refuse it either.
    expect(performance.now() - started).toBeLessThan(PDF_CHECK_TIMEOUT_MS);

    const res = await upload(
      {
        kind: 'receipt',
        vendorName: 'Palmwood',
        confirmNewVendor: true,
        paymentDate: '2027-01-14',
        totalCents: 5000,
        source: 'scan',
        uploadKey: newUploadKey(),
      },
      pdf,
      scanFileName(NOW),
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().document).toMatchObject({ source: 'scan', mime: 'application/pdf', originalName: 'Scan 2027-01-14 10.32.pdf' });
    const [row] = await t.db.select().from(documents);
    expect(sha256(readStored(row!.sha256))).toBe(sha256(pdf));
  }, 120_000);

  it('stores a scan of upright, turned and camera pages exactly as sent, with no location in it', async () => {
    const pages = [
      { jpeg: webFixture('orientation-1.jpg'), width: 96, height: 128, turn: 0 as const },
      { jpeg: webFixture('camera-gps.jpg'), width: 120, height: 90, turn: 0 as const },
      { jpeg: webFixture('orientation-1.jpg'), width: 96, height: 128, turn: 90 as const },
    ];
    const pdf = await makeScanPdf(pages, scanTakenAt(NOW));
    const key = newUploadKey();
    const res = await upload(
      {
        kind: 'invoice',
        vendorName: 'Palmwood',
        confirmNewVendor: true,
        invoiceNumber: '100',
        invoiceDate: '2027-01-14',
        totalCents: 5000,
        destination: 'open_bills',
        source: 'scan',
        uploadKey: key,
      },
      pdf,
      scanFileName(NOW),
    );
    expect(res.statusCode, res.body).toBe(200);
    const [row] = await t.db.select().from(documents);
    expect(row!.uploadKey).toBe(key);
    const stored = readStored(row!.sha256);
    expect(sha256(stored)).toBe(sha256(pdf));
    for (const s of ['Exif', 'ManilaTestCam', 'Testphone', 'Testtown', 'MPF']) expect(stored.includes(s), s).toBe(false);
    const doc = await PDFDocument.load(stored, { updateMetadata: false });
    expect(doc.getPages().map((p) => p.getRotation().angle)).toEqual([0, 0, 90]);
    const [entry] = (await t.db.select().from(auditEntries)).filter((a) => a.action === 'document.create');
    expect(entry!.summary).toBe('Test filer 1 added invoice 100 from Palmwood (scanned, 3 pages)');

    // A retry sends the same bytes with the same key: the server answers with what it already saved.
    const again = await upload(
      {
        kind: 'invoice',
        vendorName: 'Palmwood',
        invoiceNumber: '100',
        invoiceDate: '2027-01-14',
        totalCents: 5000,
        destination: 'open_bills',
        source: 'scan',
        uploadKey: key,
      },
      pdf,
      scanFileName(NOW),
    );
    expect(again.json()).toEqual({ document: res.json().document, alreadySaved: true });
  });

  it('saves a long scan as Part 1 and Part 2, each its own PDF and key', async () => {
    await t.db.insert(years).values({ organizationId: TEST_ORG_ID, year: 2027 });
    const [folder] = await t.db.insert(folders).values({ organizationId: TEST_ORG_ID, year: 2027, title: 'Statements' }).returning();
    const page = { jpeg: webFixture('orientation-1.jpg'), width: 96, height: 128, turn: 0 as const };
    const parts = splitIntoParts(Array.from({ length: 51 }, () => page));
    for (const part of parts) {
      const pdf = await makeScanPdf(part.pages, scanTakenAt(NOW));
      const res = await upload(
        {
          kind: 'misc',
          folderId: folder!.id,
          label: 'Statement',
          source: 'scan',
          uploadKey: newUploadKey(),
          scanPart: { index: part.index, of: part.of },
        },
        pdf,
        scanFileName(NOW, part),
      );
      expect(res.statusCode, res.body).toBe(200);
    }
    const rows = await t.db.select().from(documents);
    expect(rows.map((r) => [r.label, r.originalName]).sort()).toEqual([
      ['Statement, part 1 of 2', 'Scan 2027-01-14 10.32, part 1 of 2.pdf'],
      ['Statement, part 2 of 2', 'Scan 2027-01-14 10.32, part 2 of 2.pdf'],
    ]);
    const summaries = (await t.db.select().from(auditEntries)).filter((a) => a.action === 'document.create').map((a) => a.summary);
    expect(summaries).toEqual([
      expect.stringMatching(/Statement, part 1 of 2.*\(scanned, 50 pages\)$/),
      expect.stringMatching(/Statement, part 2 of 2.*\(scanned, 1 page\)$/),
    ]);
  });
});
