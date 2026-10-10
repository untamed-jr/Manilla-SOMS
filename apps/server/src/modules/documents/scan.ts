import { PDFDocument } from 'pdf-lib';
import {
  MAX_PART_LABEL_LENGTH,
  MAX_SCAN_PAGES,
  partLabel,
  plural,
  SCAN_NOT_PDF_MESSAGE,
  SCAN_PART_LABEL_TOO_LONG_MESSAGE,
  SCAN_PART_NOT_SCAN_MESSAGE,
  SCAN_PARTS_OTHER_ONLY_MESSAGE,
  SCAN_TOO_MANY_PAGES_MESSAGE,
  SCAN_UNREADABLE_MESSAGE,
  type DocumentType,
  type ScanPart,
  type UploadMeta,
} from '@manila/shared';
import { AppError } from '../../lib/errors.ts';
import { sniffMime } from '../files/sniff.ts';
import type { DocumentOrigin } from './service.ts';

/**
 * Checks a scan made on the phone before anything is stored: a PDF that opens, is not locked with a password, and has
 * 1 to MAX_SCAN_PAGES pages. It only reads the bytes; what is stored is exactly what was sent.
 */
export async function checkScan(buf: Buffer): Promise<{ pages: number }> {
  if (sniffMime(buf) !== 'application/pdf') throw new AppError('VALIDATION', SCAN_NOT_PDF_MESSAGE);
  let pages: number;
  try {
    // Without ignoreEncryption, a PDF whose trailer names an /Encrypt dictionary is refused.
    // A copy, so the parser can never touch the bytes that will be stored.
    pages = (await PDFDocument.load(new Uint8Array(buf), { updateMetadata: false })).getPageCount();
  } catch {
    throw new AppError('VALIDATION', SCAN_UNREADABLE_MESSAGE);
  }
  if (pages < 1) throw new AppError('VALIDATION', SCAN_UNREADABLE_MESSAGE);
  if (pages > MAX_SCAN_PAGES) throw new AppError('VALIDATION', SCAN_TOO_MANY_PAGES_MESSAGE);
  return { pages };
}

/**
 * The checks on a part of a long scan that come before the file is read: only a scan can be saved in parts, and the
 * label must leave room for ", part 1 of 2". (Zod already keeps `scanPart` to an Other document.)
 */
export function checkScanPart(meta: UploadMeta): void {
  if (meta.kind !== 'misc' || !meta.scanPart) return;
  if (meta.source !== 'scan') throw new AppError('VALIDATION', SCAN_PART_NOT_SCAN_MESSAGE);
  if (meta.label.trim().length > MAX_PART_LABEL_LENGTH) throw new AppError('VALIDATION', SCAN_PART_LABEL_TOO_LONG_MESSAGE);
}

/** Where the route says a file came from, read from the request's details once the file has been checked. */
export function originOf(meta: UploadMeta, pages: number | null): DocumentOrigin {
  const key = meta.uploadKey ? { uploadKey: meta.uploadKey } : {};
  if (meta.source !== 'scan' || pages === null) return { source: 'upload', ...key };
  const part = meta.kind === 'misc' && meta.scanPart ? { part: meta.scanPart } : {};
  return { source: 'scan', pages, ...part, ...key };
}

/**
 * The label a scan part is stored with ("Statement, part 1 of 2"), or the label itself when it is not a part. The
 * service checks this itself, whatever calls it: parts are for Other documents only, with room for the part number.
 */
export function storedLabel(type: DocumentType, label: string, origin: DocumentOrigin): string {
  const part = origin.source === 'scan' ? origin.part : undefined;
  if (!part) return label;
  if (type !== 'misc') throw new AppError('VALIDATION', SCAN_PARTS_OTHER_ONLY_MESSAGE);
  if (label.trim().length > MAX_PART_LABEL_LENGTH) throw new AppError('VALIDATION', SCAN_PART_LABEL_TOO_LONG_MESSAGE);
  return partLabel(label, part);
}

/** What the audit entry adds for a scan: " (scanned, 3 pages)" at the end of the summary, and the pages and part in `after`. */
export function scanAudit(origin: DocumentOrigin): { suffix: string; after: { pages?: number; part?: ScanPart } } {
  if (origin.source !== 'scan') return { suffix: '', after: {} };
  return { suffix: ` (scanned, ${plural(origin.pages, 'page')})`, after: { pages: origin.pages, ...(origin.part ? { part: origin.part } : {}) } };
}
