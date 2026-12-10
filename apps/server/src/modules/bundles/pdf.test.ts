import { createHash } from 'node:crypto';
import { readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { decodePDFRawStream, degrees, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import sharp from 'sharp';
import { MAX_PHOTO_PIXELS, MAX_SCAN_PAGES, normalizeVendorName } from '@manila/shared';
import { auditEntries, documents, organizations, users, vendors } from '../../db/schema.ts';
import { createTestApp, TEST_ORG_ID } from '../../test/helpers.ts';
import { SESSION_COOKIE } from '../auth/routes.ts';
import { hashPassword } from '../auth/service.ts';
import { putFile } from '../files/store.ts';
import { BUNDLE_CHECK_BUDGET_MS, buildBundlePdf, bundleTiming, fitInsideMargins, MAX_BUNDLE_PAGES, MAX_IMAGE_PIXELS } from './pdf.ts';
import { PDF_CHECK_TIMEOUT_MS } from '../files/pdf-guard.ts';
import { checkScan } from '../documents/scan.ts';
import { hugePlainArray, manyTinyObjects, objectStreamBomb, pdfWithDeclaredCount, selfRepeatingPageTree } from '../../test/hostile-pdfs.ts';

const fixture = (name: string) => readFile(fileURLToPath(new URL(`../../test/fixtures/${name}`, import.meta.url)));

type T = Awaited<ReturnType<typeof createTestApp>>;
let t: T;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

/** A PDF whose pages have these exact sizes, made in memory. */
async function makePdf(sizes: Array<[number, number]>): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  for (const [w, h] of sizes) pdf.addPage([w, h]);
  return Buffer.from(await pdf.save());
}
async function store(buf: Buffer, name?: string) {
  const f = await putFile(t.dataDir, buf);
  return { sha256: f.sha256, mime: f.mime as string, ...(name ? { originalName: name } : {}) };
}
async function pagesOf(bytes: Uint8Array) {
  const pdf = await PDFDocument.load(bytes);
  return pdf.getPages().map((p) => p.getSize());
}
/** The text drawn on every page, one string per page (pdf-lib writes text as hex strings inside compressed page content). */
async function pageOperators(bytes: Uint8Array): Promise<string[]> {
  const pdf = await PDFDocument.load(bytes);
  return pdf.getPages().map((page) => {
    const contents = page.node.Contents();
    const streams = contents && 'asArray' in contents ? contents.asArray() : contents ? [contents] : [];
    return streams
      .map((ref) => decodePDFRawStream(pdf.context.lookup(ref as never) as PDFRawStream).decode())
      .map((b) => Buffer.from(b).toString('latin1'))
      .join('\n');
  });
}
async function textOf(bytes: Uint8Array): Promise<string[]> {
  return (await pageOperators(bytes)).map((ops) =>
    [...ops.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)].map((m) => Buffer.from(m[1]!, 'hex').toString('latin1')).join(' '),
  );
}
/** The rectangle each image is drawn in on each page: pdf-lib writes "1 0 0 1 x y cm" then "width 0 0 height 0 0 cm" before "Do". */
async function drawnImages(bytes: Uint8Array) {
  return (await pageOperators(bytes)).map((ops) => {
    const n = '(-?[\\d.]+)';
    const m = new RegExp(`1 0 0 1 ${n} ${n} cm\\s+1 0 0 1 0 0 cm\\s+${n} 0 0 ${n} 0 0 cm\\s+1 0 0 1 0 0 cm\\s+/\\S+ Do`).exec(ops);
    if (!m) throw new Error('no image drawn on this page');
    return { x: Number(m[1]), y: Number(m[2]), width: Number(m[3]), height: Number(m[4]) };
  });
}
const BROKEN_PDF = Buffer.from('%PDF-1.4\nthis is not really a pdf\n');
const LETTER = { width: 612, height: 792 };

async function snapshot(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (d: string) => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else
        out[p] = `${createHash('sha256')
          .update(await readFile(p))
          .digest('hex')}:${(await stat(p)).mtimeMs}`;
    }
  };
  await walk(dir);
  return out;
}

describe('buildBundlePdf', () => {
  it('puts the receipt first, then invoices in order', async () => {
    const receipt = await store(await makePdf([[300, 400]]));
    const inv1 = await store(
      await makePdf([
        [500, 600],
        [510, 610],
      ]),
    );
    const inv2 = await store(await makePdf([[700, 800]]));
    const out = await buildBundlePdf(t.dataDir, [receipt, inv1, inv2]);
    expect(await pagesOf(out)).toEqual([
      { width: 300, height: 400 },
      { width: 500, height: 600 },
      { width: 510, height: 610 },
      { width: 700, height: 800 },
    ]);
  });

  it('turns a JPG and a PNG into one Letter page each', async () => {
    const jpg = await store(await fixture('photo.jpg'));
    const png = await store(await fixture('image.png'));
    expect(await pagesOf(await buildBundlePdf(t.dataDir, [jpg, png]))).toEqual([LETTER, LETTER]);
  });

  it('applies the photo orientation so phone photos are upright', async () => {
    // 200 wide x 100 tall pixels, marked "rotate 90 degrees": upright it is 100 wide x 200 tall.
    const buf = await sharp({ create: { width: 200, height: 100, channels: 3, background: '#336699' } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const out = await buildBundlePdf(t.dataDir, [await store(buf)]);
    const pdf = await PDFDocument.load(out);
    const img = [...pdf.context.enumerateIndirectObjects()]
      .map(([, o]) => o as unknown as { dict?: { get(k: unknown): unknown } })
      .find((o) => o.dict && String(o.dict.get(PDFName.of('Subtype'))) === '/Image')!;
    expect([String(img.dict!.get(PDFName.of('Width'))), String(img.dict!.get(PDFName.of('Height')))]).toEqual(['100', '200']);
  });

  it('puts a HEIC that cannot be decoded on a placeholder page instead of failing', async () => {
    // The fixture is only a file header, so it cannot be decoded; the bundle must still build.
    const heic = await store(await fixture('photo.heic'), 'IMG_0001.HEIC');
    const out = await buildBundlePdf(t.dataDir, [heic]);
    expect(await pagesOf(out)).toEqual([LETTER]);
    expect((await textOf(out))[0]).toContain('Could not include IMG_0001.HEIC: the original is still stored and can be opened on its own.');
  });

  it('decodes a real iPhone-style HEVC HEIC into one image page', async () => {
    const heic = await store(await fixture('real-photo.heic'), 'real-photo.heic');
    const started = performance.now();
    const out = await buildBundlePdf(t.dataDir, [heic]);
    console.log(`real HEIC decode and build: ${Math.round(performance.now() - started)} ms`);
    expect(await pagesOf(out)).toEqual([LETTER]);
    expect((await textOf(out))[0]).toBe('');
    const pdf = await PDFDocument.load(out);
    const img = [...pdf.context.enumerateIndirectObjects()]
      .map(([, o]) => o as unknown as { dict?: { get(k: unknown): unknown } })
      .find((o) => o.dict && String(o.dict.get(PDFName.of('Subtype'))) === '/Image')!;
    expect([String(img.dict!.get(PDFName.of('Width'))), String(img.dict!.get(PDFName.of('Height')))]).toEqual(['160', '96']);
  });

  it('refuses to decode a HEIC with an absurd number of pixels and uses a placeholder', async () => {
    const huge = await store(await fixture('huge-photo.heic'), 'huge.heic'); // 12000 x 9000 pixels
    const out = await buildBundlePdf(t.dataDir, [huge]);
    expect((await textOf(out))[0]).toContain('Could not include huge.heic:');
  });

  it('still decodes a HEIC just under the 50 megapixel limit', async () => {
    const under = await store(await fixture('under-limit-photo.heic'), 'under.heic'); // 7000 x 7000 pixels
    const started = performance.now();
    const out = await buildBundlePdf(t.dataDir, [under]);
    console.log(`49 MP HEIC decode and build: ${Math.round(performance.now() - started)} ms`);
    expect((await textOf(out))[0]).toBe('');
    expect(await pagesOf(out)).toEqual([LETTER]);
  }, 60_000);

  it('puts a picture with too many pixels on a placeholder page', async () => {
    // A flat colour compresses to almost nothing, so a picture just over the limit is cheap to make.
    const side = Math.floor(Math.sqrt(MAX_IMAGE_PIXELS)) + 1;
    const png = await sharp({ create: { width: side, height: side, channels: 3, background: '#808080' } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    const out = await buildBundlePdf(t.dataDir, [await store(png, 'scan.png')]);
    expect(await pagesOf(out)).toEqual([LETTER]);
    expect((await textOf(out))[0]).toContain('Could not include scan.png:');
  }, 60_000);

  it('puts a placeholder where a stored file is missing, and still builds the rest', async () => {
    const good = await store(await makePdf([[300, 400]]));
    const gone = await store(await makePdf([[200, 200]]), 'gone.pdf');
    const hex = gone.sha256;
    await rm(join(t.dataDir, 'files', hex.slice(0, 2), hex.slice(2, 4), hex), { force: true });
    const out = await buildBundlePdf(t.dataDir, [gone, good]);
    expect(await pagesOf(out)).toEqual([LETTER, { width: 300, height: 400 }]);
    expect((await textOf(out))[0]).toContain('Could not include gone.pdf:');
  });

  it('leaves the stored originals byte-identical and untouched', async () => {
    const docs = [
      await store(await makePdf([[300, 400]])),
      await store(await fixture('photo.jpg')),
      await store(await fixture('image.png')),
      await store(await fixture('photo.heic')),
      await store(BROKEN_PDF),
    ];
    const before = await snapshot(join(t.dataDir, 'files'));
    await new Promise((r) => setTimeout(r, 20));
    await buildBundlePdf(t.dataDir, docs);
    expect(await snapshot(join(t.dataDir, 'files'))).toEqual(before);
    expect(Object.keys(before)).toHaveLength(5);
  });

  it('falls back to a placeholder page naming the file when a PDF cannot be parsed', async () => {
    const good = await store(await makePdf([[300, 400]]));
    const bad = await store(BROKEN_PDF, 'broken.pdf');
    const out = await buildBundlePdf(t.dataDir, [good, bad]);
    expect(await pagesOf(out)).toEqual([{ width: 300, height: 400 }, LETTER]);
    expect((await textOf(out))[1]).toContain('Could not include broken.pdf: the original is still stored and can be opened on its own.');
  });

  it('names the file by the start of its fingerprint when it has no name', async () => {
    const bad = await store(BROKEN_PDF);
    const out = await buildBundlePdf(t.dataDir, [bad]);
    expect((await textOf(out))[0]).toContain(`Could not include ${bad.sha256.slice(0, 8)}:`);
  });

  it('falls back for an encrypted PDF', async () => {
    const pdf = await makePdf([[300, 400]]);
    // Marking the file as encrypted is enough for the parser to refuse it.
    const text = pdf.toString('latin1').replace('/Root', '/Encrypt << /Filter /Standard /V 1 /R 2 /O (x) /U (y) /P -1 >> /Root');
    const enc = await store(Buffer.from(text, 'latin1'), 'locked.pdf');
    const out = await buildBundlePdf(t.dataDir, [enc]);
    expect(await pagesOf(out)).toEqual([LETTER]);
    expect((await textOf(out))[0]).toContain('Could not include locked.pdf:');
  });

  it('does not fail on a file name with an emoji and Chinese characters', async () => {
    const bad = await store(BROKEN_PDF, '发票 \u{1F4C4} invoice.pdf');
    const out = await buildBundlePdf(t.dataDir, [bad]);
    expect(await pagesOf(out)).toEqual([LETTER]);
    expect((await textOf(out))[0]).toContain('?? ? invoice.pdf:');
  });

  it('wraps a very long file name instead of running off the page', async () => {
    const bad = await store(BROKEN_PDF, `${'long'.repeat(100)}.pdf`);
    expect(await pagesOf(await buildBundlePdf(t.dataDir, [bad]))).toEqual([LETTER]);
  });

  it("puts a scan's pages into the combined PDF in order, keeping a turned page turned", async () => {
    // A scan as the phone makes it: one JPEG per page, the second page turned with Turn (its /Rotate, not redrawn).
    const scan = await PDFDocument.create();
    const photo = await scan.embedJpg(await fixture('photo.jpg'));
    for (const [i, size] of (
      [
        [400, 500],
        [410, 510],
        [420, 520],
      ] as const
    ).entries()) {
      const page = scan.addPage([...size]);
      page.drawImage(photo, { x: 0, y: 0, width: size[0], height: size[1] });
      if (i === 1) page.setRotation(degrees(90));
    }
    const scanBytes = Buffer.from(await scan.save());
    const receipt = await store(scanBytes, 'Scan 2027-01-14 10.32.pdf');
    const invoice = await store(await makePdf([[700, 800]]));
    const before = await snapshot(join(t.dataDir, 'files'));
    const out = await PDFDocument.load(await buildBundlePdf(t.dataDir, [receipt, invoice]));
    expect(out.getPages().map((p) => p.getSize())).toEqual([
      { width: 400, height: 500 },
      { width: 410, height: 510 },
      { width: 420, height: 520 },
      { width: 700, height: 800 },
    ]);
    expect(out.getPages().map((p) => p.getRotation().angle)).toEqual([0, 90, 0, 0]);
    // The stored scan is only read.
    expect(await snapshot(join(t.dataDir, 'files'))).toEqual(before);
  });

  it('counts every scan page toward the 500-page limit', async () => {
    // Ten 50-page PDFs take longer than the normal check budget on a slow machine; this test is about the page limit.
    bundleTiming.budgetMs = 120_000;
    onTestFinished(() => void (bundleTiming.budgetMs = BUNDLE_CHECK_BUDGET_MS));
    const full = () => makePdf(Array.from({ length: MAX_SCAN_PAGES }, () => [100, 100] as [number, number]));
    const scans = [];
    for (let i = 0; i < 10; i++) scans.push(await store(Buffer.concat([await full(), Buffer.from(`\n% scan ${i}`)])));
    expect(await pagesOf(await buildBundlePdf(t.dataDir, scans))).toHaveLength(500);
    const onePage = await store(await makePdf([[100, 100]]));
    await expect(buildBundlePdf(t.dataDir, [...scans, onePage])).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('uses the same picture limit as the phone', () => {
    expect(MAX_IMAGE_PIXELS).toBe(MAX_PHOTO_PIXELS);
  });

  it(
    'puts a placeholder page for a hostile PDF added with Choose a file, keeps the rest, and never freezes the server',
    { timeout: 60_000 },
    async () => {
      const receipt = await store(await makePdf([[300, 400]]));
      const tree = await store(selfRepeatingPageTree(25), 'tree.pdf');
      const bomb = await store(objectStreamBomb(60), 'bomb.pdf');
      const objects = await store(manyTinyObjects(400_000), 'objects.pdf');
      const invoice = await store(await makePdf([[700, 800]]));
      let last = performance.now();
      let longest = 0;
      const timer = setInterval(() => {
        const now = performance.now();
        longest = Math.max(longest, now - last);
        last = now;
      }, 10);
      const t0 = performance.now();
      const out = await buildBundlePdf(t.dataDir, [receipt, tree, bomb, objects, invoice]).finally(() => clearInterval(timer));
      const ms = performance.now() - t0;
      expect(await pagesOf(out)).toEqual([{ width: 300, height: 400 }, LETTER, LETTER, LETTER, { width: 700, height: 800 }]);
      const text = await textOf(out);
      expect(text[1]).toContain('Could not include tree.pdf:');
      expect(text[2]).toContain('Could not include bomb.pdf:');
      expect(text[3]).toContain('Could not include objects.pdf:');
      // The slow ones cost at most the bundle's checking budget, then the rest is built.
      expect(ms).toBeLessThan(BUNDLE_CHECK_BUDGET_MS + 5000);
      expect(longest).toBeLessThan(250);
    },
  );

  it(
    'spends at most its checking budget on slow PDFs: ten slow parts cost about two time limits, not ten',
    { timeout: 60_000 },
    async () => {
      expect(BUNDLE_CHECK_BUDGET_MS).toBe(2 * PDF_CHECK_TIMEOUT_MS);
      const receipt = await store(await makePdf([[300, 400]]));
      const slow = [];
      for (let i = 0; i < 10; i++) slow.push(await store(hugePlainArray(30, `budget ${i} ${Math.random()}`), `slow-${i}.pdf`));
      const t0 = performance.now();
      const out = await buildBundlePdf(t.dataDir, [receipt, ...slow]);
      const ms = performance.now() - t0;
      expect(await pagesOf(out)).toEqual([{ width: 300, height: 400 }, ...slow.map(() => LETTER)]);
      expect((await textOf(out)).slice(1).every((p, i) => p.includes(`Could not include slow-${i}.pdf:`))).toBe(true);
      expect(ms).toBeLessThan(BUNDLE_CHECK_BUDGET_MS + 3000);
    },
  );

  it('remembers a PDF it had to stop, so the next download of the bundle does not repeat the work', { timeout: 30_000 }, async () => {
    const slow = await store(hugePlainArray(30, `remember ${Math.random()}`), 'slow.pdf');
    const invoice = await store(await makePdf([[700, 800]]));
    let t0 = performance.now();
    await buildBundlePdf(t.dataDir, [slow, invoice]);
    expect(performance.now() - t0).toBeGreaterThan(PDF_CHECK_TIMEOUT_MS - 200);
    t0 = performance.now();
    const again = await buildBundlePdf(t.dataDir, [slow, invoice]);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect((await textOf(again))[0]).toContain('Could not include slow.pdf:');
  });

  it('lets a scan be checked while two slow bundle downloads are running', { timeout: 60_000 }, async () => {
    const bundle = async (tag: string) => {
      const parts = [];
      for (let i = 0; i < 3; i++) parts.push(await store(hugePlainArray(30, `${tag} ${i} ${Math.random()}`), `${tag}-${i}.pdf`));
      return parts;
    };
    const [a, b] = [await bundle('a'), await bundle('b')];
    const scanDoc = await PDFDocument.create();
    scanDoc.addPage([612, 792]);
    const scan = Buffer.from(await scanDoc.save({ useObjectStreams: false }));
    const downloads = [buildBundlePdf(t.dataDir, a), buildBundlePdf(t.dataDir, b)];
    await new Promise((r) => setTimeout(r, 300));
    const t0 = performance.now();
    expect(await checkScan(scan)).toEqual({ pages: 1 });
    // It waits at most for one slow check to end, never for whole bundles.
    expect(performance.now() - t0).toBeLessThan(PDF_CHECK_TIMEOUT_MS + 1500);
    await Promise.all(downloads);
  });

  it('counts the pages really in a PDF toward the 500-page limit, not the number it declares', async () => {
    const liar = await store(pdfWithDeclaredCount(501, 1));
    await expect(buildBundlePdf(t.dataDir, [liar])).rejects.toMatchObject({ code: 'VALIDATION' });
    const small = await store(pdfWithDeclaredCount(2, 999));
    expect(await pagesOf(await buildBundlePdf(t.dataDir, [small]))).toHaveLength(2);
  });

  it('refuses a bundle with too many pages', async () => {
    const big = await store(await makePdf(Array.from({ length: 300 }, () => [100, 100] as [number, number])));
    expect(MAX_BUNDLE_PAGES).toBe(500);
    await expect(buildBundlePdf(t.dataDir, [big, big])).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(await pagesOf(await buildBundlePdf(t.dataDir, [big]))).toHaveLength(300);
  });
});

describe('image placement on the page', () => {
  const jpeg = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: '#996633' } })
      .jpeg()
      .toBuffer();

  it('draws a small image unscaled and centred, and a big one scaled down inside the margins', async () => {
    const small = await store(await jpeg(100, 200));
    const big = await store(await jpeg(4000, 3000));
    const [a, b] = await drawnImages(await buildBundlePdf(t.dataDir, [small, big]));
    // 1 pixel = 1 point, never enlarged, centred on 612 x 792.
    expect(a).toEqual({ width: 100, height: 200, x: 256, y: 296 });
    // 4000 x 3000 fits the 540-point width: 540 x 405, same shape, centred.
    expect(b!.width).toBeCloseTo(540, 1);
    expect(b!.height).toBeCloseTo(405, 1);
    expect(b!.width / b!.height).toBeCloseTo(4000 / 3000, 3);
    expect(b!.x).toBeCloseTo((612 - b!.width) / 2, 1);
    expect(b!.y).toBeCloseTo((792 - b!.height) / 2, 1);
    expect(b!.x).toBeGreaterThanOrEqual(36);
    expect(b!.x + b!.width).toBeLessThanOrEqual(576.01);
    expect(b!.y).toBeGreaterThanOrEqual(36);
    expect(b!.y + b!.height).toBeLessThanOrEqual(756.01);
  });
});

describe('fitInsideMargins', () => {
  it('never enlarges a small image and centres it', () => {
    expect(fitInsideMargins(100, 200)).toEqual({ x: 256, y: 296, width: 100, height: 200 });
  });
  it('scales a big image down to fit inside half-inch margins', () => {
    const r = fitInsideMargins(4000, 3000);
    expect(r.width).toBeCloseTo(540);
    expect(r.height).toBeCloseTo(405);
    expect(r.x).toBeGreaterThanOrEqual(36);
    expect(r.x + r.width).toBeLessThanOrEqual(612 - 36 + 1e-9);
    expect(r.y).toBeGreaterThanOrEqual(36);
    expect(r.y + r.height).toBeLessThanOrEqual(792 - 36 + 1e-9);
    const tall = fitInsideMargins(3000, 6000);
    expect(tall.height).toBeCloseTo(720);
    expect(tall.width).toBeCloseTo(360);
  });
});

describe('GET /api/bundles/:id/pdf', () => {
  async function seed(orgId = TEST_ORG_ID, pages?: { receipt: number; invoice: number }) {
    const filer = await t.as('filer');
    const [v] = await t.db
      .insert(vendors)
      .values({ organizationId: orgId, name: 'Per/mobil', nameKey: normalizeVendorName(`Per/mobil ${orgId}`) })
      .returning();
    const mk = async (type: 'invoice' | 'receipt' | 'credit_memo', buf: Buffer, over: Partial<typeof documents.$inferInsert>) => {
      const f = await putFile(t.dataDir, buf);
      const [d] = await t.db
        .insert(documents)
        .values({
          organizationId: orgId,
          sha256: f.sha256,
          mime: f.mime,
          sizeBytes: f.sizeBytes,
          originalName: `${type}.pdf`,
          type,
          vendorId: v!.id,
          source: 'upload',
          location: type === 'receipt' ? 'unattached' : 'open_bills',
          totalCents: 0,
          createdBy: filer.ctx.user.id,
          ...over,
        })
        .returning();
      return d!.id;
    };
    const receiptId = await mk(
      'receipt',
      await makePdf(Array.from({ length: pages?.receipt ?? 1 }, () => [300, 400] as [number, number])),
      { docDate: '2027-01-05' },
    );
    const late = await mk('invoice', await makePdf([[701, 801]]), { docDate: '2026-12-20', invoiceNumber: 'B-2', invoiceNumberKey: 'B2' });
    const early = await mk(
      'invoice',
      await makePdf(
        pages
          ? Array.from({ length: pages.invoice }, () => [500, 600] as [number, number])
          : [
              [500, 600],
              [510, 610],
            ],
      ),
      { docDate: '2026-12-01', invoiceNumber: 'A-1', invoiceNumberKey: 'A1' },
    );
    const res = await filer.inject({
      method: 'POST',
      url: '/api/bundles',
      payload: { invoiceIds: [late, early], receiptIds: [receiptId], confirmCreateFolder: true },
    });
    expect(res.statusCode).toBe(200);
    return { filer, id: res.json().bundle.id as string, bundle: res.json().bundle, mk };
  }

  it('puts the credit memo pages between the receipt and the invoices', async () => {
    const { filer, mk } = await seed();
    // A second bundle: invoice $100.00, credit memos -$10.00 and -$20.00, receipt $70.00, each with its own page size.
    const invoice = await mk('invoice', await makePdf([[520, 620]]), {
      docDate: '2026-11-01',
      invoiceNumber: 'C-1',
      invoiceNumberKey: 'C1',
      totalCents: 10000,
    });
    const cmLate = await mk('credit_memo', await makePdf([[402, 502]]), {
      docDate: '2026-11-20',
      invoiceNumber: 'CM-1',
      invoiceNumberKey: 'CM1',
      totalCents: -1000,
    });
    const cmEarly = await mk('credit_memo', await makePdf([[401, 501]]), {
      docDate: '2026-11-10',
      invoiceNumber: 'CM-2',
      invoiceNumberKey: 'CM2',
      totalCents: -2000,
    });
    const receipt = await mk('receipt', await makePdf([[310, 410]]), { docDate: '2027-02-01', totalCents: 7000 });
    const made = await filer.inject({
      method: 'POST',
      url: '/api/bundles',
      payload: { invoiceIds: [invoice], creditMemoIds: [cmLate, cmEarly], receiptIds: [receipt] },
    });
    expect(made.statusCode).toBe(200);
    const res = await filer.inject({ method: 'GET', url: `/api/bundles/${made.json().bundle.id}/pdf` });
    expect(res.statusCode).toBe(200);
    expect(await pagesOf(res.rawPayload)).toEqual([
      { width: 310, height: 410 },
      { width: 401, height: 501 },
      { width: 402, height: 502 },
      { width: 520, height: 620 },
    ]);
  });

  it('streams the combined PDF in bundle order with a clean file name', async () => {
    const { filer, id, bundle } = await seed();
    const files = await snapshot(join(t.dataDir, 'files'));
    const res = await filer.inject({ method: 'GET', url: `/api/bundles/${id}/pdf` });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(
      `inline; filename="Per-mobil 2027-01-05.pdf"; filename*=UTF-8''Per-mobil%202027-01-05.pdf`,
    );
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    // Same order as the bundle itself: the receipt, then the invoices by date.
    expect(bundle.invoices.map((i: { invoiceNumber: string }) => i.invoiceNumber)).toEqual(['A-1', 'B-2']);
    expect(await pagesOf(res.rawPayload)).toEqual([
      { width: 300, height: 400 },
      { width: 500, height: 600 },
      { width: 510, height: 610 },
      { width: 701, height: 801 },
    ]);
    expect(await snapshot(join(t.dataDir, 'files'))).toEqual(files);
  });

  it('answers a bundle with too many pages in the normal error format, without PDF headers', async () => {
    const { filer, id } = await seed(TEST_ORG_ID, { receipt: 300, invoice: 300 });
    const res = await filer.inject({ method: 'GET', url: `/api/bundles/${id}/pdf?download=1` });
    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.headers['content-disposition']).toBeUndefined();
    expect(res.json().error.code).toBe('VALIDATION');
  }, 30_000);

  it('offers a download only when asked', async () => {
    const { filer, id } = await seed();
    const res = await filer.inject({ method: 'GET', url: `/api/bundles/${id}/pdf?download=1` });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="Per-mobil 2027-01-05\.pdf"/);
  });

  it('lets a viewer open it', async () => {
    const { id } = await seed();
    const viewer = await t.as('viewer');
    expect((await viewer.inject({ method: 'GET', url: `/api/bundles/${id}/pdf` })).statusCode).toBe(200);
  });

  it('writes no audit entry', async () => {
    const { filer, id } = await seed();
    const before = (await t.db.select().from(auditEntries)).length;
    await filer.inject({ method: 'GET', url: `/api/bundles/${id}/pdf` });
    expect((await t.db.select().from(auditEntries)).length).toBe(before);
  });

  it('answers 404 for an unknown bundle and 401 when signed out', async () => {
    const { filer, id } = await seed();
    const missing = await filer.inject({ method: 'GET', url: '/api/bundles/00000000-0000-4000-8000-0000000000aa/pdf' });
    expect(missing.statusCode).toBe(404);
    const out = await t.app.inject({ method: 'GET', url: `/api/bundles/${id}/pdf` });
    expect(out.statusCode).toBe(401);
  });

  it('answers 404 for a bundle in another organization', async () => {
    const { id } = await seed();
    const otherOrg = '00000000-0000-4000-8000-000000000002';
    await t.db.insert(organizations).values({ id: otherOrg, name: 'Other', createdAt: new Date('2000-01-01T00:00:00Z') });
    await t.db.insert(users).values({
      organizationId: otherOrg,
      username: 'outsider',
      displayName: 'Outsider',
      passwordHash: await hashPassword('outsider-pass-123'),
      role: 'admin',
    });
    const login = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'outsider', password: 'outsider-pass-123' },
    });
    const cookie = login.cookies.find((c) => c.name === SESSION_COOKIE)!;
    // Sign-in uses the oldest organization, so the outsider's is made older than the test one.
    const res = await t.app.inject({
      method: 'GET',
      url: `/api/bundles/${id}/pdf`,
      headers: { cookie: `${SESSION_COOKIE}=${cookie.value}` },
    });
    expect(res.statusCode).toBe(404);
  });
});
