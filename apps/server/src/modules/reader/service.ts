import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { ReadFields, Reading, ReadPart, ReadType } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { organizations, vendorAliases, vendors } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { PdfWorkerFailed } from '../files/pdf-guard.ts';
import { sniffMime } from '../files/sniff.ts';
import { requireFiler } from '../documents/service.ts';
import { todayString } from '../trash/service.ts';
import { cacheKeepReading } from './cache.ts';
import { extractPictures, extractText, type PageWords, type PictureKind } from './extract.ts';
import { findFields, type FindContext } from './fields.ts';
import { loadHints } from './hints.ts';
import { OCR_PAGES, READ_TEXT_PAGES } from './limits.ts';
import { findParts } from './split.ts';
import type { KnownVendor } from './vendor.ts';

// Reading a document that a person has just chosen or scanned (plan 3, D1). Reads, and keeps the result in memory for a
// while (cache.ts); stores nothing, writes nothing, and is not audited because it changes nothing.

/** What was taken off the file: its pages of words, whether they came from pictures, and whether a split may be offered. */
export type Taken = { pages: PageWords[]; fromPicture: boolean; splitAllowed: boolean };

/** The first two and last two pages of a document of `count` pages (OCR_PAGES in all). */
function endPages(count: number): number[] {
  const half = OCR_PAGES / 2;
  return [
    ...new Set([...Array.from({ length: half }, (_, i) => i + 1), ...Array.from({ length: half }, (_, i) => count - half + 1 + i)]),
  ].filter((n) => n >= 1 && n <= count);
}

/** The pictures on these pages, read with OCR. Null when they cannot be read. */
async function readPictures(buf: Buffer, kind: PictureKind, pages: number[], splitAllowed: boolean): Promise<Taken | null> {
  const out = await extractPictures(buf, kind, pages);
  return 'refused' in out ? null : { pages: out.pages, fromPicture: true, splitAllowed };
}

export async function take(
  buf: Buffer,
  mime: NonNullable<ReturnType<typeof sniffMime>>,
  source: 'upload' | 'scan' | 'email',
): Promise<Taken | null> {
  if (mime !== 'application/pdf')
    return readPictures(buf, mime === 'image/jpeg' ? 'jpeg' : mime === 'image/png' ? 'png' : 'heic', [1], false);
  // A scan goes straight to the pictures; page 1 only tells how many pages there are.
  if (source === 'scan') {
    const head = await extractText(buf, { pages: [1] });
    if ('refused' in head) return null;
    return readPictures(buf, 'pdf', endPages(head.pageCount), head.pageCount <= OCR_PAGES);
  }
  const text = await extractText(buf, { pages: 'first30' });
  if ('refused' in text) return null;
  // A PDF with real text is never read as a picture, even if one page is only a picture (a delivery slip at the back).
  if (text.pages.length > 0 && text.pages.every((p) => p.picture))
    return readPictures(buf, 'pdf', endPages(text.pageCount), text.pageCount <= OCR_PAGES);
  if (text.pageCount <= READ_TEXT_PAGES) return { pages: text.pages, fromPicture: false, splitAllowed: true };
  // A longer PDF: its first 3 and last 3 pages, and no offer to split.
  const n = text.pageCount;
  const ends = await extractText(buf, { pages: [1, 2, 3, n - 2, n - 1, n] });
  return 'refused' in ends ? null : { pages: ends.pages, fromPicture: false, splitAllowed: false };
}

async function findContext(db: Db, ctx: Ctx): Promise<FindContext> {
  const [org] = await db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, ctx.orgId));
  const rows = await db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.organizationId, ctx.orgId));
  const aliases = await db
    .select({ vendorId: vendorAliases.vendorId, key: vendorAliases.aliasKey })
    .from(vendorAliases)
    .where(eq(vendorAliases.organizationId, ctx.orgId));
  const known = new Map<string, KnownVendor>(rows.map((v) => [v.id, { id: v.id, name: v.name, spellings: [] }]));
  // An alias row pointing at another organization's vendor is never followed: only this organization's vendors are known.
  for (const a of aliases) known.get(a.vendorId)?.spellings.push(a.key);
  const { hints, markers } = await loadHints(db, ctx);
  return { vendors: [...known.values()], markers, hints, orgName: org?.name ?? '', today: todayString() };
}

const isEmpty = (type: ReadType | null, f: ReadFields) =>
  type === null &&
  f.vendorName === null &&
  f.number === null &&
  f.date === null &&
  f.poNumber === null &&
  f.totalCents === null &&
  f.paidInvoiceNumbers.length === 0;

/**
 * Reads a PDF, photo or scan and answers the details found; the person confirms them. `source: 'scan'` goes straight to
 * OCR; Plan 4 calls it with `email`. A file that is not a PDF or picture is refused (UNSUPPORTED_FILE) as for an upload.
 * A file that cannot be read, or has no details, gives `nothing`; a reader that stays busy too long gives `busy`. Neither
 * is an error. Only a vendor Manila already knows is ever filled in.
 */
export async function readDocument(db: Db, ctx: Ctx, buf: Buffer, opts: { source?: 'upload' | 'scan' | 'email' } = {}): Promise<Reading> {
  requireFiler(ctx);
  const mime = sniffMime(buf);
  if (!mime) throw new AppError('UNSUPPORTED_FILE', 'Only PDF, JPG, PNG and HEIC files can be read.');
  let taken: Taken | null;
  try {
    taken = await take(buf, mime, opts.source ?? 'upload');
  } catch (error) {
    if (error instanceof AppError && error.code === 'SERVICE_BUSY') return { status: 'busy' };
    if (error instanceof PdfWorkerFailed) return { status: 'nothing' };
    throw error;
  }
  if (!taken) return { status: 'nothing' };
  const fctx = await findContext(db, ctx);
  const found = findFields(taken.pages, fctx);
  if (isEmpty(found.type, found.fields)) return { status: 'nothing' };

  const sha256 = createHash('sha256').update(buf).digest('hex');
  cacheKeepReading(ctx.orgId, sha256, null, { pages: taken.pages, type: found.type, vendorId: found.vendorId, fields: found.fields });
  let parts: ReadPart[] | null = null;
  const ranges = taken.splitAllowed ? findParts(taken.pages) : [];
  if (ranges.length > 1) {
    parts = ranges.map((range) => {
      const own = taken.pages.filter((p) => p.page >= range.first && p.page <= range.last);
      const part = findFields(own, fctx);
      cacheKeepReading(ctx.orgId, sha256, range, { pages: own, type: part.type, vendorId: part.vendorId, fields: part.fields });
      return { first: range.first, last: range.last, type: part.type, fields: part.fields };
    });
  }
  return { status: 'read', type: found.type, fields: found.fields, fromPicture: taken.fromPicture, parts };
}
