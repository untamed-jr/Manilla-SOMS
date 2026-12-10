import { and, eq, inArray } from 'drizzle-orm';
import convertHeic from 'heic-convert';
import sharp from 'sharp';
import { MAX_PHOTO_PIXELS } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { documents } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { cleanFileName } from '../documents/service.ts';
import { countPdfPages, PDF_CHECK_TIMEOUT_MS, PDF_WORKER_HEAP_MB, PdfWorkerFailed, pdfSlots, runPdfWorker } from '../files/pdf-guard.ts';
import { openFile, storedPath } from '../files/store.ts';
import { loadBundle } from './dto.ts';
import { fitInsideMargins } from './pdf-layout.ts';
import type { CombineAnswer, CombinePart } from './pdf-combine.worker.ts';

export type PdfSource = { sha256: string; mime: string; originalName?: string };

export const MAX_BUNDLE_PAGES = 500;

export { fitInsideMargins };

const tooManyPages = () =>
  new AppError('VALIDATION', `This bundle has too many pages to combine into one PDF (limit ${MAX_BUNDLE_PAGES}).`);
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
  const toJpeg = (b: Buffer) =>
    sharp(b, { limitInputPixels: MAX_IMAGE_PIXELS })
      .rotate()
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 90 })
      .toBuffer({ resolveWithObject: true });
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

/**
 * The most time one bundle download spends checking its PDFs (time in the worker only), so a bundle of many slow or
 * hostile files costs about two time limits, not one per file. PDFs not checked in time get a placeholder page for this
 * download only; the next download goes on with them (the slow ones are remembered by then).
 */
export const BUNDLE_CHECK_BUDGET_MS = 2 * PDF_CHECK_TIMEOUT_MS;
/** Once one PDF of a download was too slow, the rest get this long each: plenty for a normal PDF (about 0.2 to 0.4 s). */
export const BUNDLE_CHECK_AFTER_SLOW_MS = 1000;
/** The budget in use. A test with very many large PDFs on a slow machine raises it, so the limit under test is what it sees. */
export const bundleTiming = { budgetMs: BUNDLE_CHECK_BUDGET_MS };
/** The combining worker holds every page's objects at once, so it gets more room than a single check. */
const COMBINE_LIMITS = { heapMb: 2 * PDF_WORKER_HEAP_MB, memoryMb: 2048 };

/**
 * PDFs that were stopped or refused, by fingerprint, for a short time: the next download of the same bundle gives them
 * their placeholder page at once instead of spending the time again. A fingerprint names the content, so this is the
 * same for every organization and reveals nothing.
 */
class RefusedPdfs {
  private readonly until = new Map<string, number>();
  constructor(
    private readonly max: number,
    private readonly ttlMs: number,
  ) {}
  has(sha256: string): boolean {
    const until = this.until.get(sha256);
    if (until === undefined) return false;
    if (until > Date.now()) return true;
    this.until.delete(sha256);
    return false;
  }
  add(sha256: string): void {
    this.until.delete(sha256);
    this.until.set(sha256, Date.now() + this.ttlMs);
    // The oldest entry goes first.
    if (this.until.size > this.max) this.until.delete(this.until.keys().next().value!);
  }
}
const refusedPdfs = new RefusedPdfs(1000, 15 * 60_000);

/**
 * Builds the combined PDF on the spot from the originals, in the order given. Originals are only read.
 * A file that cannot be read gets a placeholder page instead of failing the whole bundle.
 *
 * PDFs (which anyone may have chosen with Choose a file) are opened only in guarded workers (files/pdf-guard.ts):
 * 1. Each PDF is checked once, on its own worker, taking a slot and giving it back, so scans are never kept waiting
 *    behind a whole bundle. A PDF that is stopped or refused becomes a placeholder page and is remembered for a while.
 *    At most BUNDLE_CHECK_BUDGET_MS is spent on checks, and after one slow PDF the others get
 *    BUNDLE_CHECK_AFTER_SLOW_MS each; PDFs left over get a placeholder page this time.
 * 2. The PDFs that passed, the pictures and the placeholders are combined in one more worker, which reads each PDF from
 *    disk itself. Should a PDF that passed still be stopped there, it becomes a placeholder and the combining is tried
 *    once more.
 *
 * Memory: pictures are turned into JPEGs here first (sharp works off the main thread), one at a time, and kept until
 * the combining starts; the combining worker holds about the sum of the PDFs' content (at most 500 pages in all).
 */
export async function buildBundlePdf(dataDir: string, docs: PdfSource[]): Promise<Uint8Array> {
  const parts: CombinePart[] = [];
  let pages = 0;
  let checkMsLeft = bundleTiming.budgetMs;
  let slowSeen = false;
  for (const doc of docs) {
    const name = cleanFileName(doc.originalName ?? doc.sha256.slice(0, 8));
    const placeholder = { kind: 'placeholder' as const, name };
    try {
      if (doc.mime === 'application/pdf') {
        const path = storedPath(dataDir, doc.sha256);
        if (refusedPdfs.has(doc.sha256) || checkMsLeft <= 0) {
          parts.push(placeholder);
        } else {
          const limitMs = Math.min(slowSeen ? BUNDLE_CHECK_AFTER_SLOW_MS : PDF_CHECK_TIMEOUT_MS, checkMsLeft);
          const counted = await countPdfPages({ path }, MAX_BUNDLE_PAGES, { limitMs, workerMs: (ms) => (checkMsLeft -= ms) });
          if ('refused' in counted) {
            // Stopped by a shortened limit says nothing for sure about the file, so only a full refusal is remembered.
            if (counted.refused !== 'budget') refusedPdfs.add(doc.sha256);
            if (['timeout', 'memory', 'budget'].includes(counted.refused)) slowSeen = true;
            parts.push(placeholder);
          } else {
            parts.push({ kind: 'pdf', path, name });
            pages += counted.pages - 1;
          }
        }
      } else if (doc.mime.startsWith('image/')) {
        parts.push({ kind: 'jpeg', ...(await pictureAsJpeg(await readOriginal(dataDir, doc.sha256), doc.mime)), name });
      } else {
        parts.push(placeholder);
      }
    } catch (err) {
      if (err instanceof PdfWorkerFailed || (err instanceof AppError && err.code === 'SERVICE_BUSY')) throw err;
      parts.push(placeholder);
    }
    pages += 1;
    if (pages > MAX_BUNDLE_PAGES) throw tooManyPages();
  }
  for (let round = 0; ; round++) {
    const outcome = await pdfSlots.run(() =>
      runPdfWorker<CombineAnswer>(combineWorker, { parts, maxPages: MAX_BUNDLE_PAGES }, COMBINE_LIMITS),
    );
    if ('done' in outcome) {
      if ('tooManyPages' in outcome.done) throw tooManyPages();
      return outcome.done.bytes;
    }
    const part = parts[outcome.step];
    if (round > 0 || outcome.stopped !== 'timeout' || part?.kind !== 'pdf') throw new AppError('VALIDATION', COMBINE_FAILED_MESSAGE);
    refusedPdfs.add(docs[outcome.step]!.sha256);
    parts[outcome.step] = { kind: 'placeholder', name: part.name };
  }
}

/** The bundle's files in the same order the bundle lists them (receipts, then credit memos, then invoices), with the name for the download. */
export async function loadBundlePdfSources(db: Db, ctx: Ctx, id: string): Promise<{ fileName: string; docs: PdfSource[] }> {
  const bundle = await loadBundle(db, ctx, id);
  const ordered = [...bundle.receipts, ...bundle.creditMemos, ...bundle.invoices];
  const rows = ordered.length
    ? await db
        .select({ id: documents.id, sha256: documents.sha256 })
        .from(documents)
        .where(
          and(
            eq(documents.organizationId, ctx.orgId),
            inArray(
              documents.id,
              ordered.map((d) => d.id),
            ),
          ),
        )
    : [];
  const sha = new Map(rows.map((r) => [r.id, r.sha256]));
  return {
    // A slash in a vendor name would otherwise be read as a folder.
    fileName: cleanFileName(`${bundle.vendorName.replace(/[\\/]/g, '-')} ${bundle.receiptDate}.pdf`),
    docs: ordered.map((d) => ({ sha256: sha.get(d.id)!, mime: d.mime, originalName: d.originalName })),
  };
}
