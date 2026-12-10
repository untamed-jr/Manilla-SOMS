import { pagesText, SPLIT_NOT_PDF_MESSAGE, SPLIT_PAGES_MESSAGE, SPLIT_UNREADABLE_MESSAGE, type SplitPages } from '@manila/shared';
import { AppError } from '../../lib/errors.ts';
import { makePdfPart } from '../files/pdf-guard.ts';
import { sniffMime } from '../files/sniff.ts';

// A PDF that holds more than one document (plan 3, Task 8; spec 5.1). Each part is a new PDF of whole pages copied
// unchanged from the uploaded original, which is stored exactly as uploaded and kept while any part uses it.

/** Where a part came from: the stored original's fingerprint and the pages copied from it. */
export type SplitFrom = { sha256: string; first: number; last: number };

/**
 * Makes the part's file before anything is stored: only a PDF, with those pages in it, that opens and is not locked.
 * The PDF is opened only in a guarded worker (files/pdf-guard.ts); a busy server refuses with SERVICE_BUSY.
 */
export async function makeSplitPart(buf: Buffer, split: SplitPages): Promise<Buffer> {
  if (sniffMime(buf) !== 'application/pdf') throw new AppError('VALIDATION', SPLIT_NOT_PDF_MESSAGE);
  const part = await makePdfPart(buf, split.first, split.last);
  if ('bytes' in part) return Buffer.from(part.bytes.buffer, part.bytes.byteOffset, part.bytes.byteLength);
  throw new AppError('VALIDATION', part.refused === 'pages' ? SPLIT_PAGES_MESSAGE : SPLIT_UNREADABLE_MESSAGE);
}

const suffixOf = (first: number, last: number) => `, ${pagesText(first, last)}.pdf`;

/**
 * The stored name of a part: "Bills, pages 3 to 4.pdf" from an already cleaned "Bills.pdf". The start of the name is
 * shortened, never the pages, so the whole name stays within 255 characters.
 */
export function partName(cleanName: string, first: number, last: number): string {
  const suffix = suffixOf(first, last);
  const base = Array.from(cleanName.replace(/\.pdf$/i, ''))
    .slice(0, 255 - suffix.length)
    .join('')
    .trim();
  return `${base}${suffix}`;
}

/** The original's file name, worked back from a part's stored name (no separate column keeps it). */
export function originalNameOf(storedName: string, first: number, last: number): string {
  const suffix = suffixOf(first, last);
  return storedName.endsWith(suffix) ? `${storedName.slice(0, -suffix.length)}.pdf` : storedName;
}

/** What the audit entry adds for a part: " (pages 3 to 4 of the uploaded file)" and `after.splitFrom`. */
export function splitAudit(
  split: SplitFrom | undefined,
  originalName: string,
): { suffix: string; after: { splitFrom?: SplitFrom & { originalName: string } } } {
  if (!split) return { suffix: '', after: {} };
  return { suffix: ` (${pagesText(split.first, split.last)} of the uploaded file)`, after: { splitFrom: { ...split, originalName } } };
}
