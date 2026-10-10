import { and, eq, inArray } from 'drizzle-orm';
import convertHeic from 'heic-convert';
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import sharp from 'sharp';
import { MAX_PHOTO_PIXELS } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { documents } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { cleanFileName } from '../documents/service.ts';
import { openFile } from '../files/store.ts';
import { loadBundle } from './dto.ts';

class PageLimitError extends AppError {}

export type PdfSource = { sha256: string; mime: string; originalName?: string };

export const MAX_BUNDLE_PAGES = 500;

const LETTER_WIDTH = 612;
const LETTER_HEIGHT = 792;
const MARGIN = 36; // half an inch

/** Where an image of this size goes on a Letter page: one pixel is one point, never enlarged, inside the margins, centred. */
export function fitInsideMargins(width: number, height: number): { x: number; y: number; width: number; height: number } {
  const scale = Math.min(1, (LETTER_WIDTH - 2 * MARGIN) / width, (LETTER_HEIGHT - 2 * MARGIN) / height);
  const w = width * scale;
  const h = height * scale;
  return { x: (LETTER_WIDTH - w) / 2, y: (LETTER_HEIGHT - h) / 2, width: w, height: h };
}

async function readOriginal(dataDir: string, sha256: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of openFile(dataDir, sha256)) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** Keeps only characters the built-in font can draw; anything else (emoji, Chinese, line breaks) becomes "?". */
function drawable(font: PDFFont, text: string): string {
  const known = new Set(font.getCharacterSet());
  return Array.from(text, (c) => (known.has(c.codePointAt(0)!) ? c : '?')).join('');
}

function wrap(font: PDFFont, text: string, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    // A single word wider than the page is cut into pieces.
    let rest = word;
    while (font.widthOfTextAtSize(rest, size) > maxWidth) {
      let n = rest.length;
      while (n > 1 && font.widthOfTextAtSize(rest.slice(0, n), size) > maxWidth) n--;
      if (line) lines.push(line);
      lines.push(rest.slice(0, n));
      line = '';
      rest = rest.slice(n);
    }
    const next = line ? `${line} ${rest}` : rest;
    if (font.widthOfTextAtSize(next, size) > maxWidth) {
      lines.push(line);
      line = rest;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

async function addPlaceholder(out: PDFDocument, font: PDFFont, doc: PdfSource): Promise<void> {
  const name = drawable(font, cleanFileName(doc.originalName ?? doc.sha256.slice(0, 8))).slice(0, 120);
  const text = `Could not include ${name}: the original is still stored and can be opened on its own.`;
  const page = out.addPage([LETTER_WIDTH, LETTER_HEIGHT]);
  const size = 12;
  wrap(font, text, size, LETTER_WIDTH - 2 * MARGIN).forEach((line, i) =>
    page.drawText(line, { x: MARGIN, y: LETTER_HEIGHT - MARGIN - size - i * 16, size, font, color: rgb(0, 0, 0) }),
  );
}

/**
 * A picture with more pixels than this is not decoded (a decoded picture takes 4 bytes a pixel); it gets a placeholder page.
 * The same number the phone's scanner uses (MAX_PHOTO_PIXELS in packages/shared).
 */
export const MAX_IMAGE_PIXELS = MAX_PHOTO_PIXELS;

/** The phone-photo decoder holds the whole raw picture in memory, so it gets a lower limit (covers 12 and 48 megapixel photos). */
export const MAX_HEIC_PIXELS = 50_000_000;

// Bundles are small and the server is shared, so keep image work light: no cache, one thread.
sharp.cache(false);
sharp.concurrency(1);

/**
 * sharp's build cannot decode the HEVC photos phones make, so those are decoded here instead, entirely on
 * this server. The result is a plain JPEG with no orientation tag (the decoder already turns the picture
 * upright), so it is not rotated twice.
 */
async function heicToJpeg(buf: Buffer): Promise<Buffer> {
  // Reading the header is cheap and does not decode the picture.
  const { width = 0, height = 0 } = await sharp(buf).metadata();
  if (width <= 0 || height <= 0 || width * height > MAX_HEIC_PIXELS) throw new Error('HEIC picture too large');
  return Buffer.from(await convertHeic({ buffer: buf, format: 'JPEG', quality: 0.9 }));
}

async function addImage(out: PDFDocument, original: Buffer, mime: string): Promise<void> {
  // rotate() applies the photo's orientation; flatten() puts transparent PNGs on white. Pictures over MAX_IMAGE_PIXELS are refused.
  const toJpeg = (b: Buffer) => sharp(b, { limitInputPixels: MAX_IMAGE_PIXELS }).rotate().flatten({ background: '#ffffff' }).jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true });
  let result;
  try {
    result = await toJpeg(original);
  } catch (err) {
    if (mime !== 'image/heic') throw err;
    result = await toJpeg(await heicToJpeg(original));
  }
  const { data, info } = result;
  const image = await out.embedJpg(data);
  const page = out.addPage([LETTER_WIDTH, LETTER_HEIGHT]);
  page.drawImage(image, fitInsideMargins(info.width, info.height));
}

/**
 * Builds the combined PDF on the spot from the originals, in the order given. Originals are only read.
 * A file that cannot be read gets a placeholder page instead of failing the whole bundle.
 */
export async function buildBundlePdf(dataDir: string, docs: PdfSource[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  const font = await out.embedFont(StandardFonts.Helvetica);
  let pages = 0;
  const tooMany = () => new PageLimitError('VALIDATION', `This bundle has too many pages to combine into one PDF (limit ${MAX_BUNDLE_PAGES}).`);

  // One document at a time, so only one original is in memory at once.
  for (const doc of docs) {
    try {
      const buf = await readOriginal(dataDir, doc.sha256);
      if (doc.mime === 'application/pdf') {
        const src = await PDFDocument.load(buf);
        if (pages + src.getPageCount() > MAX_BUNDLE_PAGES) throw tooMany();
        for (const page of await out.copyPages(src, src.getPageIndices())) out.addPage(page);
        pages += src.getPageCount();
      } else if (doc.mime.startsWith('image/')) {
        if (pages + 1 > MAX_BUNDLE_PAGES) throw tooMany();
        await addImage(out, buf, doc.mime);
        pages += 1;
      } else {
        throw new Error('unsupported type');
      }
    } catch (err) {
      if (err instanceof PageLimitError) throw err;
      if (pages + 1 > MAX_BUNDLE_PAGES) throw tooMany();
      await addPlaceholder(out, font, doc);
      pages += 1;
    }
  }
  return out.save();
}

/** The bundle's files in the same order the bundle lists them (receipts, then credit memos, then invoices), with the name for the download. */
export async function loadBundlePdfSources(db: Db, ctx: Ctx, id: string): Promise<{ fileName: string; docs: PdfSource[] }> {
  const bundle = await loadBundle(db, ctx, id);
  const ordered = [...bundle.receipts, ...bundle.creditMemos, ...bundle.invoices];
  const rows = ordered.length
    ? await db
        .select({ id: documents.id, sha256: documents.sha256 })
        .from(documents)
        .where(and(eq(documents.organizationId, ctx.orgId), inArray(documents.id, ordered.map((d) => d.id))))
    : [];
  const sha = new Map(rows.map((r) => [r.id, r.sha256]));
  return {
    // A slash in a vendor name would otherwise be read as a folder.
    fileName: cleanFileName(`${bundle.vendorName.replace(/[\\/]/g, '-')} ${bundle.receiptDate}.pdf`),
    docs: ordered.map((d) => ({ sha256: sha.get(d.id)!, mime: d.mime, originalName: d.originalName })),
  };
}
