// @vitest-environment node
import { readFileSync } from 'node:fs';
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { pageBox } from './geometry.ts';
import { cleanJpeg } from './jpeg.ts';
import { makeScanPdf, scanFileName, scanTakenAt, type ScanPage } from './makePdf.ts';

type Page = Pick<ScanPage, 'jpeg' | 'width' | 'height' | 'turn'>;

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const has = (pdf: Uint8Array, needle: string | Uint8Array) =>
  Buffer.from(pdf).includes(typeof needle === 'string' ? Buffer.from(needle, 'latin1') : Buffer.from(needle));

let shade = 0;
/** A JPEG as the browser's canvas makes it: no EXIF, upright. Each call gives different bytes. */
async function canvasJpeg(width: number, height: number): Promise<Uint8Array> {
  shade = (shade + 37) % 200;
  const svg = `<svg width="${width}" height="${height}"><rect x="${width / 4}" y="${height / 4}" width="${width / 2}" height="${height / 8}" fill="#123"/></svg>`;
  return new Uint8Array(
    await sharp({ create: { width, height, channels: 3, background: { r: 240 - shade, g: 230, b: 210 } } })
      .composite([{ input: Buffer.from(svg) }])
      .jpeg({ quality: 85 })
      .toBuffer(),
  );
}
const page = async (width: number, height: number, turn: Page['turn'] = 0): Promise<Page> => ({
  jpeg: await canvasJpeg(width, height),
  width,
  height,
  turn,
});

/** The one picture a page draws: its stream dictionary and its bytes exactly as stored. */
function pagePicture(doc: PDFDocument, i: number) {
  const xobjects = doc.getPage(i).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict);
  expect(xobjects.keys()).toHaveLength(1);
  const stream = xobjects.lookup(xobjects.keys()[0]!);
  if (!(stream instanceof PDFRawStream)) throw new Error('The page draws something that is not a stored picture.');
  return { dict: stream.dict, bytes: stream.contents, name: xobjects.keys()[0]!.asString() };
}

/** What a page draws, as text. */
function pageContent(doc: PDFDocument, i: number): string {
  const contents = doc.getPage(i).node.Contents()!;
  const streams = contents instanceof PDFArray ? contents.asArray().map((r) => doc.context.lookup(r)) : [contents];
  return streams.map((s) => Buffer.from(decodePDFRawStream(s as PDFRawStream).decode()).toString('latin1')).join('\n');
}

/** Every `a b c d e f cm` in a page's drawing instructions. */
const matrices = (content: string) =>
  [...content.matchAll(/(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) cm/g)].map((m) => m.slice(1, 7).map(Number));

const TAKEN = '2027-01-14 10.32';

describe('makeScanPdf', () => {
  it('makes one page per photo, in order, each sized to its picture', async () => {
    const pages = [await page(1500, 2000), await page(2000, 1500), await page(1000, 3000)];
    const doc = await PDFDocument.load(await makeScanPdf(pages, TAKEN));
    expect(doc.getPageCount()).toBe(3);
    pages.forEach((p, i) => {
      expect(doc.getPage(i).getSize(), `page ${i + 1}`).toEqual(pageBox(p.width, p.height));
      expect(Buffer.from(pagePicture(doc, i).bytes).equals(Buffer.from(p.jpeg)), `page ${i + 1} is photo ${i + 1}`).toBe(true);
      const dict = pagePicture(doc, i).dict;
      expect([dict.lookup(PDFName.of('Width'), PDFNumber).asNumber(), dict.lookup(PDFName.of('Height'), PDFNumber).asNumber()]).toEqual([
        p.width,
        p.height,
      ]);
      // The picture fills its page, upright, with nothing else drawn.
      const box = pageBox(p.width, p.height);
      const drawn = matrices(pageContent(doc, i)).reduce(
        (m, [a, b, c, d, e, f]) => [m[0]! * a!, 0, 0, m[3]! * d!, m[4]! + e!, m[5]! + f!],
        [1, 0, 0, 1, 0, 0],
      );
      expect(drawn).toEqual([box.width, 0, 0, box.height, 0, 0]);
      expect(pageContent(doc, i)).toContain(`${pagePicture(doc, i).name} Do`);
    });
  });

  it('embeds each JPEG byte for byte, so nothing is compressed twice', async () => {
    const pages = [await page(640, 480), await page(480, 640)];
    const pdf = await makeScanPdf(pages, TAKEN);
    const doc = await PDFDocument.load(pdf);
    for (const [i, p] of pages.entries()) {
      expect(has(pdf, p.jpeg), `page ${i + 1}`).toBe(true);
      const { dict, bytes } = pagePicture(doc, i);
      expect(Buffer.from(bytes).equals(Buffer.from(p.jpeg))).toBe(true);
      // Stored as the JPEG itself: DCTDecode alone, no second filter wrapped around it.
      expect(dict.get(PDFName.of('Filter'))).toBe(PDFName.of('DCTDecode'));
      expect(dict.get(PDFName.of('DecodeParms'))).toBeUndefined();
      expect(dict.lookup(PDFName.of('ColorSpace'))).toBe(PDFName.of('DeviceRGB'));
    }
  });

  it('turns a page by its rotation, not by redrawing it', async () => {
    const jpeg = await canvasJpeg(1500, 2000);
    const turns = [0, 90, 180, 270] as const;
    const doc = await PDFDocument.load(
      await makeScanPdf(
        turns.map((turn) => ({ jpeg, width: 1500, height: 2000, turn })),
        TAKEN,
      ),
    );
    const unturned = pageContent(doc, 0).replace(pagePicture(doc, 0).name, 'P');
    turns.forEach((turn, i) => {
      expect(doc.getPage(i).getRotation().angle, `page ${i + 1}`).toBe(turn);
      // The same picture bytes, the same page size and the same drawing: only the page's rotation setting differs.
      expect(Buffer.from(pagePicture(doc, i).bytes).equals(Buffer.from(jpeg))).toBe(true);
      expect(doc.getPage(i).getMediaBox()).toEqual({ x: 0, y: 0, width: 594, height: 792 });
      expect(pageContent(doc, i).replace(pagePicture(doc, i).name, 'P')).toBe(unturned);
      for (const [, b, c] of matrices(pageContent(doc, i))) expect([b, c]).toEqual([0, 0]);
    });
  });

  it("drops the camera's EXIF, GPS position and other hidden details, keeping the picture data as it was", async () => {
    const camera = fixture('camera-gps.jpg');
    const pdf = await makeScanPdf([{ jpeg: camera, width: 120, height: 90, turn: 0 }], TAKEN);
    for (const s of ['Exif', 'ManilaTestCam', 'Testphone', 'Testtown', 'MPF', 'ns.adobe.com']) expect(has(pdf, s), s).toBe(false);
    const embedded = pagePicture(await PDFDocument.load(pdf), 0).bytes;
    expect(Buffer.from(embedded).equals(Buffer.from(cleanJpeg(camera)))).toBe(true);
    expect((await sharp(embedded).raw().toBuffer()).equals(await sharp(camera).raw().toBuffer())).toBe(true);
    expect((await sharp(embedded).metadata()).exif).toBeUndefined();
  });

  it('accepts a JPEG with filler bytes and a stray restart marker in its headers, embedding it tidied', async () => {
    const jpeg = await canvasJpeg(64, 48);
    const frameAt = Buffer.from(jpeg).indexOf(Buffer.from([0xff, 0xc0]));
    const messy = new Uint8Array([...jpeg.subarray(0, 2), 0xff, 0xd0, ...jpeg.subarray(2, frameAt), 0xff, ...jpeg.subarray(frameAt)]);
    const doc = await PDFDocument.load(await makeScanPdf([{ jpeg: messy, width: 64, height: 48, turn: 0 }], TAKEN));
    expect(Buffer.from(pagePicture(doc, 0).bytes).equals(Buffer.from(jpeg))).toBe(true);
  });

  it('keeps a colour profile the browser wrote, so the colours read the same', async () => {
    const withProfile = new Uint8Array(
      await sharp({ create: { width: 40, height: 30, channels: 3, background: '#c04020' } })
        .jpeg()
        .withIccProfile('srgb')
        .toBuffer(),
    );
    const pdf = await makeScanPdf([{ jpeg: withProfile, width: 40, height: 30, turn: 0 }], TAKEN);
    expect(has(pdf, withProfile)).toBe(true);
  });

  it('names the scan and says Manila made it, with no text and no fonts', async () => {
    const pdf = await makeScanPdf([await page(300, 400)], TAKEN);
    const doc = await PDFDocument.load(pdf, { updateMetadata: false });
    expect(doc.getTitle()).toBe('Scan 2027-01-14 10.32');
    expect(doc.getProducer()).toBe('Manila');
    expect(doc.getCreator()).toBe('Manila');
    // pdf-lib writes an empty font list into each page's resources; no font is ever added to it.
    const text = Buffer.from(pdf).toString('latin1');
    expect(text).not.toMatch(/\/Type \/Font|\/BaseFont|\/FontFile|\/FontDescriptor/);
    expect(text).toMatch(/\/Font <<\s*>>/);
    expect(pageContent(doc, 0)).not.toMatch(/\bBT\b|\bTj\b|\bTJ\b/);
  });

  it("saves without object streams, in three objects per page plus three, well inside the server's limit", async () => {
    const jpeg = await canvasJpeg(60, 80);
    const pdf = await makeScanPdf(
      Array.from({ length: 50 }, () => ({ jpeg, width: 60, height: 80, turn: 90 as const })),
      TAKEN,
    );
    const text = Buffer.from(pdf).toString('latin1');
    // The server refuses a scan with object streams or cross-reference streams (apps/server/src/modules/documents/scan.ts).
    expect(text).not.toMatch(/\/ObjStm|\/XRef\b/);
    expect(text).toMatch(/\nxref\n0 \d+\n/);
    expect(text).toMatch(/trailer\n<<[^]*\/Root[^]*>>\s*startxref\n\d+\n%%EOF\s*$/);
    const objects = [...text.matchAll(/(?:^|\n)\d+ 0 obj\n/g)].length;
    expect(objects).toBeLessThanOrEqual(3 * 50 + 3);
    expect(objects).toBeLessThanOrEqual(520); // the server's MAX_SCAN_OBJECTS
    expect((await PDFDocument.load(pdf)).context.enumerateIndirectObjects()).toHaveLength(objects);
  });

  it('refuses no pages and more than 50 pages', async () => {
    const one = await page(60, 80);
    await expect(makeScanPdf([], TAKEN)).rejects.toThrow(/1 to 50 pages/);
    await expect(
      makeScanPdf(
        Array.from({ length: 51 }, () => one),
        TAKEN,
      ),
    ).rejects.toThrow(/1 to 50 pages/);
    expect(
      (
        await PDFDocument.load(
          await makeScanPdf(
            Array.from({ length: 50 }, () => one),
            TAKEN,
          ),
        )
      ).getPageCount(),
    ).toBe(50);
  });

  it('refuses a picture that is not upright, too large, of another size, not a JPEG, or turned by an odd amount', async () => {
    // A photo still tagged with an orientation would show sideways in a PDF: it must be drawn upright first.
    await expect(makeScanPdf([{ jpeg: fixture('orientation-6.jpg'), width: 128, height: 96, turn: 0 }], TAKEN)).rejects.toThrow(/upright/);
    await expect(makeScanPdf([{ jpeg: fixture('orientation-2.jpg'), width: 96, height: 128, turn: 0 }], TAKEN)).rejects.toThrow(/upright/);
    expect((await makeScanPdf([{ jpeg: fixture('orientation-1.jpg'), width: 96, height: 128, turn: 0 }], TAKEN)).length).toBeGreaterThan(0);
    await expect(makeScanPdf([await page(3001, 40)], TAKEN)).rejects.toThrow(/3000/);
    await expect(makeScanPdf([await page(40, 3001)], TAKEN)).rejects.toThrow(/3000/);
    expect((await makeScanPdf([await page(3000, 40)], TAKEN)).length).toBeGreaterThan(0);
    const p = await page(300, 400);
    await expect(makeScanPdf([{ ...p, width: 400, height: 300 }], TAKEN)).rejects.toThrow(/size/);
    await expect(makeScanPdf([{ ...p, height: 401 }], TAKEN)).rejects.toThrow(/size/);
    await expect(makeScanPdf([{ ...p, width: 301 }], TAKEN)).rejects.toThrow(/size/);
    await expect(makeScanPdf([p, { ...p, height: 401 }], TAKEN)).rejects.toThrow(/^Page 2 is 300 by 400, not the size given/);
    const png = new Uint8Array(
      await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } })
        .png()
        .toBuffer(),
    );
    await expect(makeScanPdf([{ jpeg: png, width: 4, height: 4, turn: 0 }], TAKEN)).rejects.toThrow(/JPEG/);
    const cmyk = new Uint8Array(
      await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } })
        .toColourspace('cmyk')
        .jpeg()
        .toBuffer(),
    );
    await expect(makeScanPdf([{ jpeg: cmyk, width: 4, height: 4, turn: 0 }], TAKEN)).rejects.toThrow(/JPEG/);
    await expect(makeScanPdf([{ ...p, turn: 45 as unknown as 90 }], TAKEN)).rejects.toThrow(/turn/);
  });

  it('leaves the pages it was given as they were', async () => {
    const camera = fixture('camera-gps.jpg');
    const copy = camera.slice();
    await makeScanPdf([{ jpeg: camera, width: 120, height: 90, turn: 0 }], TAKEN);
    expect(camera).toEqual(copy);
  });
});

describe('scanFileName', () => {
  it('names the file Scan <date> <time>.pdf from the phone clock, with the part when there is one', () => {
    // A moment on the phone's own clock (local time), not a calendar date.
    const now = new Date(2027, 0, 14, 10, 32, 59);
    expect(scanTakenAt(now)).toBe('2027-01-14 10.32');
    expect(scanFileName(now)).toBe('Scan 2027-01-14 10.32.pdf');
    expect(scanFileName(now, { index: 1, of: 2 })).toBe('Scan 2027-01-14 10.32, part 1 of 2.pdf');
    expect(scanFileName(now, { index: 2, of: 2 })).toBe('Scan 2027-01-14 10.32, part 2 of 2.pdf');
    expect(scanFileName(new Date(2027, 8, 5, 7, 4))).toBe('Scan 2027-09-05 07.04.pdf');
    expect(scanFileName(new Date(2027, 11, 31, 23, 59))).toBe('Scan 2027-12-31 23.59.pdf');
    expect(scanFileName(new Date(2028, 1, 29, 0, 0))).toBe('Scan 2028-02-29 00.00.pdf');
  });

  it('gives no part for a scan in one part', () => {
    expect(scanFileName(new Date(2027, 0, 14, 10, 32), { index: 1, of: 1 })).toBe('Scan 2027-01-14 10.32.pdf');
  });
});
