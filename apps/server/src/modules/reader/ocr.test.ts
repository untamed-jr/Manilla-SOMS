import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFRef, degrees } from 'pdf-lib';
import sharp from 'sharp';
import { countPdfPages } from '../files/pdf-guard.ts';
import { extractPictures, ocrTiming, readerWorkerFiles } from './extract.ts';
import { OCR_PAGE_MS } from './limits.ts';
import { contentStreamBomb, manyTinyObjects, selfRepeatingPageTree } from '../../test/hostile-pdfs.ts';
import { lockedPdf, threePageInvoice } from './test/fixtures.ts';

const SLOW = { timeout: 60_000 };
const here = (name: string) => fileURLToPath(new URL(`./test/${name}`, import.meta.url));
const PAGE_PNG = readFileSync(here('ocr-page.png'));
const TRUTH = JSON.parse(readFileSync(here('ocr-page.json'), 'utf8')) as {
  words: string[];
  number: string;
  date: string;
  po: string;
  total: string;
};
const realOcr = readerWorkerFiles.ocr;
const realStep = ocrTiming.stepMs;
const realTotal = ocrTiming.totalMs;
afterEach(() => {
  readerWorkerFiles.ocr = realOcr;
  ocrTiming.stepMs = realStep;
  ocrTiming.totalMs = realTotal;
});

async function read(input: Uint8Array, kind: 'pdf' | 'jpeg' | 'png' | 'heic', pages = [1]) {
  const out = await extractPictures(input, kind, pages);
  if ('refused' in out) throw new Error(`refused: ${out.refused}`);
  return out.pages;
}
const wordsOf = (pages: { words: { text: string }[] }[]) => pages.flatMap((p) => p.words.map((w) => w.text));

/** A scan PDF as Plan 2 makes it: one JPEG per page, filling the page. `turn` stores the picture sideways and marks the page turned. */
async function scanPdf(pictures: Buffer[], turn?: 90 | 180 | 270): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  for (const png of pictures) {
    let image = sharp(png);
    if (turn) image = image.rotate(360 - turn); // stored turned the other way, so the page shows it upright
    const jpeg = await image.jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true });
    const { width, height } = jpeg.info;
    const picture = await pdf.embedJpg(new Uint8Array(jpeg.data));
    const page = pdf.addPage([width * 0.36, height * 0.36]);
    page.drawImage(picture, { x: 0, y: 0, width: width * 0.36, height: height * 0.36 });
    if (turn) page.setRotation(degrees(turn));
  }
  return Buffer.from(await pdf.save());
}

/** A valid grey PNG of `side` by `side` white pixels (it really decodes), a few hundred KB however large it is. */
function whitePng(side: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), 8 + data.length);
    return out;
  };
  const rows = Buffer.alloc((side + 1) * side, 255);
  for (let y = 0; y < side; y++) rows[y * (side + 1)] = 0; // filter byte "none"
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.set([8, 0, 0, 0, 0], 8); // 8-bit grey
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 1 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A one-page PDF whose only picture is a stream with the given dictionary entries (an invented, possibly hostile, picture). */
async function pdfWithPicture(entries: Record<string, string | number>, data: Uint8Array): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  const dict: Record<string, PDFName | number> = { Type: PDFName.of('XObject'), Subtype: PDFName.of('Image') };
  for (const [key, value] of Object.entries(entries)) dict[key] = typeof value === 'string' ? PDFName.of(value) : value;
  const ref: PDFRef = pdf.context.register(pdf.context.stream(data, dict as Parameters<typeof pdf.context.stream>[1]));
  page.node.setXObject(PDFName.of('Im1'), ref);
  return Buffer.from(await pdf.save());
}

describe('extractPictures: reading pictures with Tesseract', () => {
  it('reads an invented invoice picture: nearly every word, and the number, date, PO and total exactly', SLOW, async () => {
    const t0 = performance.now();
    const [page] = await read(PAGE_PNG, 'png');
    const took = performance.now() - t0;
    const found = wordsOf([page!]);
    const left = [...found];
    const hits = TRUTH.words.filter((w) => {
      const i = left.indexOf(w);
      if (i >= 0) left.splice(i, 1);
      return i >= 0;
    });
    expect(hits.length / TRUTH.words.length).toBeGreaterThanOrEqual(0.9);
    for (const exact of [TRUTH.number, TRUTH.date, TRUTH.po, TRUTH.total]) expect(found).toContain(exact);
    expect(page).toMatchObject({ page: 1, picture: true });
    console.log(`one OCR page (engine start included): ${Math.round(took)} ms, ${found.length} words`);
  });

  it('gives positions in points on a page about Letter size, upright, top left first', SLOW, async () => {
    const [page] = await read(PAGE_PNG, 'png');
    const by = (text: string) => page!.words.find((w) => w.text === text)!;
    expect(by('Cedar').y).toBeLessThan(by('INVOICE').y);
    expect(by('INVOICE').y).toBeLessThan(by('$429.25').y);
    expect(by('Cedar').x).toBeLessThan(by('Ridge').x);
    for (const w of page!.words) {
      expect(w.x + w.w).toBeLessThanOrEqual(800);
      expect(w.y + w.h).toBeLessThanOrEqual(800);
      expect(w.w).toBeGreaterThan(0);
    }
  });

  it('reads the same page inside a scan PDF, only the pages asked for, and again with the page marked turned', SLOW, async () => {
    const pdf = await scanPdf([PAGE_PNG, PAGE_PNG, PAGE_PNG]);
    const pages = await read(pdf, 'pdf', [1, 3]);
    expect(pages.map((p) => p.page)).toEqual([1, 3]);
    for (const p of pages) for (const exact of [TRUTH.number, TRUTH.date, TRUTH.total]) expect(wordsOf([p])).toContain(exact);
    for (const turn of [90, 270] as const) {
      const turned = await read(await scanPdf([PAGE_PNG], turn), 'pdf');
      for (const exact of [TRUTH.number, TRUTH.date, TRUTH.total]) expect(wordsOf(turned), `turned ${turn}`).toContain(exact);
      // Upright: the vendor name is above the total.
      const by = (t: string) => turned[0]!.words.find((w) => w.text === t)!;
      expect(by('Cedar').y).toBeLessThan(by('$429.25').y);
    }
  });

  it('reads a JPEG photo that carries a sideways orientation tag, and a picture of the page as a PNG', SLOW, async () => {
    const sideways = await sharp(PAGE_PNG).rotate(270).jpeg({ quality: 90 }).withMetadata({ orientation: 6 }).toBuffer();
    expect(wordsOf(await read(sideways, 'jpeg'))).toContain(TRUTH.total);
    expect(wordsOf(await read(PAGE_PNG, 'png'))).toContain(TRUTH.total);
  });

  it('puts a HEIC through the same path: decoded here, then read', SLOW, async () => {
    // No HEIC encoder exists here, so this is a small HEVC photo (no text on it): it must decode and come back as a page.
    const heic = readFileSync(fileURLToPath(new URL('../../test/fixtures/real-photo.heic', import.meta.url)));
    const pages = await read(heic, 'heic');
    expect(pages).toHaveLength(1);
    expect(pages[0]).toMatchObject({ page: 1, picture: true });
  });

  it('refuses a real, decodable picture of more than 100 million pixels before decoding it, quickly', SLOW, async () => {
    const png = whitePng(10_001); // 100,020,001 pixels: it really would decode, if allowed
    const t0 = performance.now();
    expect(await extractPictures(png, 'png', [1])).toEqual({ refused: 'unreadable' });
    // The same count inside a PDF as a plain (Flate) picture that really inflates to that size: not read.
    const flate = await pdfWithPicture(
      { Width: 10_001, Height: 10_001, ColorSpace: 'DeviceGray', BitsPerComponent: 8, Filter: 'FlateDecode' },
      deflateSync(Buffer.alloc(10_001 * 10_001, 255), { level: 1 }),
    );
    expect(await read(flate, 'pdf')).toEqual([{ page: 1, words: [], picture: true }]);
    expect(performance.now() - t0).toBeLessThan(4000);
    // Just under the limit is still read.
    expect(await extractPictures(whitePng(1000), 'png', [1])).toMatchObject({ pages: [{ page: 1 }] });
  });

  it('does not unpack a picture that inflates to about 900 MB when it declares 100 by 100', SLOW, async () => {
    const bomb = await pdfWithPicture(
      { Width: 100, Height: 100, ColorSpace: 'DeviceGray', BitsPerComponent: 8, Filter: 'FlateDecode' },
      deflateSync(Buffer.alloc(900 * 1024 * 1024), { level: 1 }),
    );
    const t0 = performance.now();
    // Not read, and not "memory": the cap stops the inflating itself.
    expect(await read(bomb, 'pdf')).toEqual([{ page: 1, words: [], picture: true }]);
    expect(performance.now() - t0).toBeLessThan(5000);
  });

  it('refuses a HEIC with too many pixels from its header, and reads one just under the limit', SLOW, async () => {
    const fixtures = (name: string) => readFileSync(fileURLToPath(new URL(`../../test/fixtures/${name}`, import.meta.url)));
    const t0 = performance.now();
    expect(await extractPictures(fixtures('huge-photo.heic'), 'heic', [1])).toEqual({ refused: 'unreadable' }); // 12000 x 9000
    expect(performance.now() - t0).toBeLessThan(3000);
    expect(await extractPictures(fixtures('under-limit-photo.heic'), 'heic', [1])).toMatchObject({ pages: [{ page: 1 }] });
  });

  it('skips a picture of a kind it cannot read (fax, JBIG2, JPEG 2000, indexed), and one that is not a picture at all', SLOW, async () => {
    for (const entries of [
      { Width: 100, Height: 100, ColorSpace: 'DeviceGray', BitsPerComponent: 1, Filter: 'CCITTFaxDecode' },
      { Width: 100, Height: 100, ColorSpace: 'DeviceGray', BitsPerComponent: 1, Filter: 'JBIG2Decode' },
      { Width: 100, Height: 100, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'JPXDecode' },
      { Width: 100, Height: 100, ColorSpace: 'Indexed', BitsPerComponent: 8, Filter: 'FlateDecode' },
      { Width: 100, Height: 100, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode' },
    ]) {
      expect(await read(await pdfWithPicture(entries, new Uint8Array(40)), 'pdf'), JSON.stringify(entries)).toEqual([
        { page: 1, words: [], picture: true },
      ]);
    }
    expect(await extractPictures(Buffer.from('this is not a picture'), 'jpeg', [1])).toEqual({ refused: 'unreadable' });
    expect(await extractPictures(Buffer.from('%PDF-1.4 nope'), 'pdf', [1])).toEqual({ refused: 'unreadable' });
  });

  it('rebuilds a plain grey or colour picture stored without a JPEG', SLOW, async () => {
    const { data, info } = await sharp(PAGE_PNG).raw().toBuffer({ resolveWithObject: true });
    const pdf = await pdfWithPicture(
      {
        Width: info.width,
        Height: info.height,
        ColorSpace: info.channels === 1 ? 'DeviceGray' : 'DeviceRGB',
        BitsPerComponent: 8,
        Filter: 'FlateDecode',
      },
      deflateSync(data),
    );
    expect(wordsOf(await read(pdf, 'pdf'))).toContain(TRUTH.total);
  });

  it('refuses a locked PDF, and leaves a page with no picture empty', SLOW, async () => {
    expect(await extractPictures(await lockedPdf(), 'pdf', [1])).toEqual({ refused: 'locked' });
    expect(await read(await threePageInvoice(), 'pdf', [1])).toEqual([{ page: 1, words: [], picture: false }]);
  });

  it('stops a job that takes too long, answers "timeout", and the next job and a scan check both work', SLOW, async () => {
    readerWorkerFiles.ocr = new URL('../../test/timed.worker.ts', import.meta.url);
    ocrTiming.stepMs = 600;
    const stuck = extractPictures(PAGE_PNG, 'png', [1]);
    // Reading takes no pdfSlots slot: scan checks run while it is stuck.
    expect(await countPdfPages(await threePageInvoice(), 50)).toEqual({ pages: 3 });
    expect(await stuck).toEqual({ refused: 'timeout' });
    readerWorkerFiles.ocr = realOcr;
    ocrTiming.stepMs = realStep;
    expect(wordsOf(await read(PAGE_PNG, 'png'))).toContain(TRUTH.total);
  });

  it(
    'stops hostile PDFs (a page tree that repeats itself, a million objects, a content bomb) in good time, and the next reading works',
    { timeout: 120_000 },
    async () => {
      for (const hostile of [selfRepeatingPageTree(24), manyTinyObjects(30_000), contentStreamBomb(300)]) {
        const t0 = performance.now();
        const out = await extractPictures(hostile, 'pdf', [1, 2]);
        // The promise is one step's time limit plus starting and stopping the worker; a busy CI machine took 12 s here.
        expect(performance.now() - t0).toBeLessThan(OCR_PAGE_MS + 5000);
        if ('pages' in out) expect(out.pages.every((p) => p.words.length === 0)).toBe(true);
      }
      expect(wordsOf(await read(PAGE_PNG, 'png'))).toContain(TRUTH.total);
    },
  );

  it('stops a job that fills memory, while the server stays responsive', SLOW, async () => {
    readerWorkerFiles.ocr = new URL('./test/memory-hog.worker.ts', import.meta.url);
    const t0 = performance.now();
    let longest = 0;
    let last = performance.now();
    const timer = setInterval(() => {
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 10);
    try {
      expect(await extractPictures(PAGE_PNG, 'png', [1])).toEqual({ refused: 'memory' });
    } finally {
      clearInterval(timer);
    }
    expect(performance.now() - t0).toBeLessThan(8000);
    expect(longest).toBeLessThan(250);
  });

  it(
    'reads with the network blocked in the worker: fetch, http, https, net and tls all throw there, and OCR still completes',
    SLOW,
    async () => {
      readerWorkerFiles.ocr = new URL('./test/ocr-network.worker.ts', import.meta.url);
      const out = (await extractPictures(PAGE_PNG, 'png', [1])) as { pages: { words: { text: string }[] }[]; throwing?: string[] };
      expect(out.throwing).toEqual(['fetch', 'http.request', 'https.request', 'net.connect', 'tls.connect']);
      expect(wordsOf(out.pages)).toContain(TRUTH.total);
      // And the real worker blocks the network before it loads the engine, sharp or any picture.
      const source = readFileSync(fileURLToPath(new URL('./ocr.worker.ts', import.meta.url)), 'utf8');
      const block = source.indexOf('blockNetwork();');
      for (const later of ["import('sharp')", "import('pdf-lib')", 'tesseract-core', 'eng.traineddata'])
        expect(source.indexOf(later), later).toBeGreaterThan(block);
    },
  );

  it('stops a whole reading at its overall time, though the time for one page is far longer', SLOW, async () => {
    readerWorkerFiles.ocr = new URL('../../test/timed.worker.ts', import.meta.url);
    // A stand-in worker that never answers; the page time is 20 s, so only the overall time can stop it. (That fast steps
    // add up to the overall time is shown in pdf-guard.test.ts.)
    ocrTiming.totalMs = 1000;
    const t0 = performance.now();
    expect(await extractPictures(PAGE_PNG, 'png', [1])).toEqual({ refused: 'timeout' });
    expect(performance.now() - t0).toBeLessThan(2500);
  });

  it('keeps the numbers of the plan (D3)', () => {
    expect(OCR_PAGE_MS).toBe(20_000);
    expect(realStep).toBe(OCR_PAGE_MS);
    expect(realTotal).toBe(60_000);
  });
});
