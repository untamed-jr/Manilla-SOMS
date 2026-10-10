import { and, eq, inArray } from 'drizzle-orm';
import convertHeic from 'heic-convert';
import sharp from 'sharp';
import { MAX_PHOTO_PIXELS } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { documents } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { cleanFileName } from '../documents/service.ts';
import { PDF_WORKER_HEAP_MB, pdfSlots, runPdfWorker } from '../files/pdf-guard.ts';
import { openFile } from '../files/store.ts';
import { loadBundle } from './dto.ts';
import { fitInsideMargins } from './pdf-layout.ts';
import type { CombineAnswer, CombinePart } from './pdf-combine.worker.ts';

export type PdfSource = { sha256: string; mime: string; originalName?: string };

export const MAX_BUNDLE_PAGES = 500;

export { fitInsideMargins };

const tooManyPages = () => new AppError('VALIDATION', `This bundle has too many pages to combine into one PDF (limit ${MAX_BUNDLE_PAGES}).`);
const COMBINE_FAILED_MESSAGE = 'This bundle could not be combined into one PDF. Each document can still be opened on its own.';

async function readOriginal(dataDir: string, sha256: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of openFile(dataDir, sha256)) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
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

/** A picture as a JPEG for one Letter page. sharp works off the main thread, within MAX_IMAGE_PIXELS. */
async function pictureAsJpeg(original: Buffer, mime: string): Promise<{ bytes: Buffer; width: number; height: number }> {
  // rotate() applies the photo's orientation; flatten() puts transparent PNGs on white. Pictures over MAX_IMAGE_PIXELS are refused.
  const toJpeg = (b: Buffer) => sharp(b, { limitInputPixels: MAX_IMAGE_PIXELS }).rotate().flatten({ background: '#ffffff' }).jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true });
  let result;
  try {
    result = await toJpeg(original);
  } catch (err) {
    if (mime !== 'image/heic') throw err;
    result = await toJpeg(await heicToJpeg(original));
  }
  return { bytes: result.data, width: result.info.width, height: result.info.height };
}

const combineWorker = new URL('./pdf-combine.worker.ts', import.meta.url);
/** The combining worker holds every page's objects at once, so it gets more room than a single check. */
const COMBINE_HEAP_MB = 2 * PDF_WORKER_HEAP_MB;

/**
 * Builds the combined PDF on the spot from the originals, in the order given. Originals are only read.
 * A file that cannot be read gets a placeholder page instead of failing the whole bundle.
 *
 * PDFs (which anyone may have chosen with Choose a file) are opened only in a guarded worker (files/pdf-guard.ts). The
 * worker reports each document as it starts it; when one takes too long or too much memory the worker is stopped, that
 * document becomes a placeholder page, and the rest is built again. Pictures are turned into JPEGs here first (sharp
 * works off the main thread).
 */
export async function buildBundlePdf(dataDir: string, docs: PdfSource[]): Promise<Uint8Array> {
  const parts: CombinePart[] = [];
  // One document at a time, so only one original is being read or decoded at once.
  for (const doc of docs) {
    const name = cleanFileName(doc.originalName ?? doc.sha256.slice(0, 8));
    try {
      const buf = await readOriginal(dataDir, doc.sha256);
      if (doc.mime === 'application/pdf') parts.push({ kind: 'pdf', bytes: buf, name });
      else if (doc.mime.startsWith('image/')) parts.push({ kind: 'jpeg', ...(await pictureAsJpeg(buf, doc.mime)), name });
      else throw new Error('unsupported type');
    } catch {
      parts.push({ kind: 'placeholder', name });
    }
  }
  return pdfSlots.run(async () => {
    // Each round either finishes or turns one more PDF into a placeholder, so it ends.
    for (;;) {
      const outcome = await runPdfWorker<CombineAnswer>(combineWorker, { parts, maxPages: MAX_BUNDLE_PAGES }, COMBINE_HEAP_MB);
      if ('done' in outcome) {
        if ('tooManyPages' in outcome.done) throw tooManyPages();
        return outcome.done.bytes;
      }
      const part = parts[outcome.step];
      if (part?.kind !== 'pdf') throw new AppError('VALIDATION', COMBINE_FAILED_MESSAGE);
      parts[outcome.step] = { kind: 'placeholder', name: part.name };
    }
  });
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
