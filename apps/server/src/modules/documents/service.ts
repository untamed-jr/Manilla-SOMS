import { and, eq, ne, sql } from 'drizzle-orm';
import {
  duplicateMessage,
  normalizeInvoiceNumber,
  totalSignAllowed,
  type DocumentDto,
  type DocumentType,
  type UploadMeta,
} from '@manila/shared';
import type { Db, Tx } from '../../db/client.ts';
import { documents, vendors } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';
import type { StoredOriginal } from '../files/store-original.ts';
import { bringBackIfArchived, lockFolderRow, requireYearOpen, resolveVendor, resolveVendorFolder } from '../folders/service.ts';
import { learnFromReading } from '../reader/hints.ts';
import { reasonColumns, reasonInWords, requireNoPaymentAnswers } from './no-payment.ts';
import { scanAudit, storedLabel } from './scan.ts';
import { originalNameOf, splitAudit, type SplitFrom } from './split.ts';

/** The email a document was filed from, as the audit trail names it (plan D6), and the move its filing owes, if any. */
export type EmailOrigin = { from: string; subject: string; move: { to: string; when: 'now' | 'attached' } | null };

/**
 * Where a document's file came from. A scan carries its page count and, for a long scan, which part it is. The upload
 * key is kept on the row (never shown) so a repeated request finds it. `email` is the Inbox tray (Plan 4): it has no
 * upload key, because repeat protection comes from the email itself.
 */
export type DocumentOrigin =
  | { source: 'upload'; uploadKey?: string; splitFrom?: SplitFrom }
  | { source: 'scan'; pages: number; part?: { index: number; of: number }; uploadKey?: string; splitFrom?: SplitFrom }
  | { source: 'email'; email: EmailOrigin; splitFrom?: SplitFrom };

type DocRow = typeof documents.$inferSelect;

/** Admins and Filers change things; Viewers only look. Checked here as well as in the routes. */
export function requireFiler(ctx: Ctx): void {
  if (ctx.user.role === 'viewer') throw new AppError('FORBIDDEN', 'You do not have permission to do that.');
}

/** A safe name to keep and to offer on download: no folders, quotes or control characters, at most 255 characters. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    // control characters, quotes, and invisible or direction-changing characters that can disguise a name
    .replace(/[\u0000-\u001f\u007f"\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    // a lone half of a surrogate pair cannot be encoded
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
    .replace(/\.{2,}/g, '.')
    .trim();
  // Cut by whole characters (code points), never through the middle of an emoji.
  const cut = Array.from(cleaned).slice(0, 255).join('').trim();
  return cut === '' ? 'document' : cut;
}

export async function loadDto(db: Db | Tx, ctx: Ctx, id: string): Promise<DocumentDto> {
  const [r] = await db
    .select({ d: documents, vendorName: vendors.name })
    .from(documents)
    .leftJoin(vendors, and(eq(vendors.id, documents.vendorId), eq(vendors.organizationId, ctx.orgId)))
    .where(and(eq(documents.id, id), eq(documents.organizationId, ctx.orgId)));
  if (!r) throw new AppError('NOT_FOUND', 'That document could not be found.');
  return toDto(r.d, r.vendorName);
}

/** The reason a document was filed without a payment, as the screens get it. */
function noPaymentReasonOf(d: DocRow): DocumentDto['noPaymentReason'] {
  if (d.noPaymentReasonCode === 'card_refund') return { code: 'card_refund' };
  if (d.noPaymentReasonCode === 'other' && d.noPaymentReason) return { code: 'other', text: d.noPaymentReason };
  return null;
}

/** The shape every document leaves the server in. Other modules reuse it rather than mapping rows themselves. */
export function toDto(d: DocRow, vendorName: string | null): DocumentDto {
  return {
    id: d.id,
    type: d.type,
    vendorId: d.vendorId,
    vendorName,
    invoiceNumber: d.invoiceNumber,
    docDate: d.docDate,
    poNumber: d.poNumber,
    totalCents: d.totalCents,
    location: d.location,
    folderId: d.folderId,
    bundleId: d.bundleId,
    noPayment: d.noPayment,
    noPaymentReason: noPaymentReasonOf(d),
    label: d.label,
    permanent: d.permanent,
    source: d.source,
    originalName: d.originalName,
    mime: d.mime,
    splitFrom: splitOf(d),
    hold: holdOf(d),
  };
}

/** The DO NOT PAY hold, or null. The database keeps its columns all set or all empty. */
function holdOf(d: DocRow): DocumentDto['hold'] {
  if (d.holdAskedBy === null || d.holdBy === null || d.holdByName === null || d.holdAt === null) return null;
  return { askedBy: d.holdAskedBy, notes: d.holdNotes, byUserId: d.holdBy, byName: d.holdByName, at: d.holdAt.toISOString() };
}

/** A part's pages in its original, and the original's name; null for a document that was not split from a PDF. */
function splitOf(d: DocRow): DocumentDto['splitFrom'] {
  if (d.splitFromSha256 === null || d.splitFirstPage === null || d.splitLastPage === null) return null;
  return {
    first: d.splitFirstPage,
    last: d.splitLastPage,
    originalName: originalNameOf(d.originalName, d.splitFirstPage, d.splitLastPage),
  };
}

/** What the audit trail keeps about a document: its details, never the file itself. */
export function auditView(d: DocumentDto) {
  const { id: _id, ...rest } = d;
  return rest;
}

export function describe(d: DocumentDto): string {
  const what =
    d.type === 'invoice'
      ? `invoice ${d.invoiceNumber}`
      : d.type === 'credit_memo'
        ? `credit memo ${d.invoiceNumber}`
        : d.type === 'receipt'
          ? 'a receipt'
          : `the document ${d.label ?? d.originalName}`;
  return d.vendorName ? `${what} from ${d.vendorName}` : what;
}

/** A credit memo's total is below zero; every other total is never below zero. Zod checks it too, and so does the database. */
export function checkTotalSign(type: DocumentType, totalCents: number): void {
  if (!Number.isSafeInteger(totalCents)) throw new AppError('VALIDATION', 'A total must be a whole number of cents.');
  if (!totalSignAllowed(type, totalCents)) {
    throw new AppError(
      'VALIDATION',
      type === 'credit_memo' ? 'A credit memo is an amount below zero.' : 'Only a credit memo can be below zero.',
    );
  }
}

/** The "What is it?" label: trimmed, 1 to 80 characters, counted in UTF-16 units like Zod and the input box do. */
export function checkLabel(label: string): string {
  const trimmed = label.trim();
  if (trimmed.length < 1) throw new AppError('VALIDATION', 'Say what the document is, for example W-9.');
  if (trimmed.length > 80) throw new AppError('VALIDATION', 'Keep it to 80 characters or fewer.');
  return trimmed;
}

/**
 * Makes concurrent requests for the same (organization, vendor, invoice number) take turns, so the second
 * one sees the first one's row. A unique index cannot do this because confirmDuplicate allows real duplicates.
 * The lock lasts until the transaction ends. The in-memory test database handles one query at a time, so
 * this is only provable on real PostgreSQL (see the Plan 1 carry-over about running concurrency tests there).
 */
export async function lockInvoiceKey(tx: Tx, ctx: Ctx, vendorId: string, type: DocumentType, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`invoice-key:${ctx.orgId}:${vendorId}:${type}:${key}`}))`);
}

/**
 * Throws DUPLICATE_INVOICE if this vendor already has a document of the same type (an invoice, or a credit memo) with the
 * same number, ignoring the Trash and `exceptId`. Invoice 100 and credit memo 100 are not duplicates of each other.
 */
export async function checkDuplicate(
  tx: Tx,
  ctx: Ctx,
  vendorId: string,
  type: 'invoice' | 'credit_memo',
  key: string,
  exceptId?: string,
): Promise<void> {
  const conditions = [
    eq(documents.organizationId, ctx.orgId),
    eq(documents.vendorId, vendorId),
    eq(documents.type, type),
    eq(documents.invoiceNumberKey, key),
    ne(documents.location, 'trash'),
  ];
  if (exceptId) conditions.push(ne(documents.id, exceptId));
  const [dup] = await tx
    .select({ id: documents.id })
    .from(documents)
    .where(and(...conditions))
    .limit(1);
  if (dup) throw new AppError('DUPLICATE_INVOICE', duplicateMessage(type), { existingId: dup.id });
}

/**
 * Records a stored file as a document and writes the audit entry, in the caller's transaction.
 * The file must come from storeOriginal in this same transaction (it holds the content lock, see files/lock.ts), so a
 * permanent delete from the Trash cannot remove it before this row exists. If this transaction fails the stored file
 * stays (harmless) but no row exists. `meta.source`, `meta.uploadKey` and `meta.scanPart` are read by the route into
 * `origin`, never here.
 */
export async function createDocument(
  tx: Tx,
  ctx: Ctx,
  file: StoredOriginal,
  originalName: string,
  meta: UploadMeta,
  origin: DocumentOrigin = { source: 'upload' },
): Promise<DocumentDto> {
  requireFiler(ctx);
  // A part of a long scan is an Other document only; checked before any question.
  const label = storedLabel(meta.kind, meta.kind === 'misc' ? checkLabel(meta.label) : '', origin);
  // A part split from a PDF: `file` is the part, and the original was stored under the same transaction's lock.
  const split = origin.splitFrom;
  const base = {
    organizationId: ctx.orgId,
    sha256: file.sha256,
    mime: file.mime,
    sizeBytes: file.sizeBytes,
    originalName: cleanFileName(originalName),
    source: origin.source,
    uploadKey: origin.source === 'email' ? null : (origin.uploadKey ?? null),
    createdBy: ctx.user.id,
    splitFromSha256: split?.sha256 ?? null,
    splitFirstPage: split?.first ?? null,
    splitLastPage: split?.last ?? null,
  };

  let row: DocRow;
  // Filing directly says so in the audit trail, with the reason, in the same words as the one-click File directly.
  let filedDirectly: string | null = null;
  if (meta.kind === 'invoice' || meta.kind === 'credit_memo') {
    const type = meta.kind;
    const number = meta.kind === 'invoice' ? meta.invoiceNumber : meta.creditMemoNumber;
    const date = meta.kind === 'invoice' ? meta.invoiceDate : meta.creditMemoDate;
    if (number.trim() === '')
      throw new AppError('VALIDATION', `${type === 'credit_memo' ? 'A credit memo' : 'An invoice'} needs a number.`);
    checkTotalSign(type, meta.totalCents);
    // The year is read from the text; a calendar date never becomes a Date. A closed year is refused before any question.
    const year = Number(date.slice(0, 4));
    if (meta.destination === 'direct') await requireYearOpen(tx, ctx, year);
    // The questions come in a fixed order (Plan 1b): vendor, duplicate, filing away a dollar amount, folder.
    const vendor = await resolveVendor(tx, ctx, meta.vendorName, meta);
    const key = normalizeInvoiceNumber(number);
    await lockInvoiceKey(tx, ctx, vendor.id, type, key);
    if (!meta.confirmDuplicate) await checkDuplicate(tx, ctx, vendor.id, type, key);
    const bill = {
      ...base,
      type,
      vendorId: vendor.id,
      invoiceNumber: number,
      invoiceNumberKey: key,
      docDate: date,
      poNumber: meta.poNumber ?? null,
      totalCents: meta.totalCents,
    };
    if (meta.destination === 'open_bills') {
      [row] = await tx
        .insert(documents)
        .values({ ...bill, location: 'open_bills' })
        .returning();
    } else {
      const reason = requireNoPaymentAnswers(type, meta.totalCents, meta);
      filedDirectly = ` directly, no payment${reasonInWords(reason)}`;
      const folder = await resolveVendorFolder(tx, ctx, vendor.id, year, meta);
      [row] = await tx
        .insert(documents)
        .values({ ...bill, location: 'folder', folderId: folder.id, noPayment: true, ...reasonColumns(reason) })
        .returning();
    }
  } else if (meta.kind === 'receipt') {
    // The amount is required (Zod says so too); checkTotalSign also refuses a missing one.
    checkTotalSign('receipt', meta.totalCents);
    const vendor = await resolveVendor(tx, ctx, meta.vendorName, meta);
    [row] = await tx
      .insert(documents)
      .values({
        ...base,
        type: 'receipt',
        vendorId: vendor.id,
        docDate: meta.paymentDate,
        totalCents: meta.totalCents,
        location: 'unattached',
      })
      .returning();
  } else {
    const found = await lockFolderRow(tx, ctx, meta.folderId);
    if (!found) throw new AppError('NOT_FOUND', 'That folder does not exist.');
    await requireYearOpen(tx, ctx, found.year);
    const folder = await bringBackIfArchived(tx, ctx, found, meta.confirmUnarchive);
    [row] = await tx
      .insert(documents)
      .values({ ...base, type: 'misc', label, location: 'folder', folderId: folder.id })
      .returning();
  }

  const dto = await loadDto(tx, ctx, row!.id);
  // What Manila learns from this save, if it read the file first (plan 3, D6). Named in the audit entry, in this transaction.
  // A part was read as pages of its original, so its reading is kept under the original's fingerprint and its pages.
  const reading = await learnFromReading(
    tx,
    ctx,
    split?.sha256 ?? file.sha256,
    split ? { first: split.first, last: split.last } : null,
    dto,
  );
  const done = filedDirectly === null ? `added ${describe(dto)}` : `filed ${describe(dto)}${filedDirectly}`;
  // A scan ends with " (scanned, 3 pages)"; its pages and part go in `after`. A part ends with " (pages 3 to 4 of the uploaded file)".
  // A part of a scan reports its own pages, not the whole scan's. A document from an email ends with " (from an email)"
  // and names the email (sender and subject, never its text) and the move its filing owes.
  const scan = scanAudit(split && origin.source === 'scan' ? { ...origin, pages: split.last - split.first + 1 } : origin);
  const parted = splitAudit(split, dto.splitFrom?.originalName ?? dto.originalName);
  const email = origin.source === 'email' ? { suffix: ' (from an email)', after: { email: origin.email } } : { suffix: '', after: {} };
  await recordAudit(tx, ctx, {
    action: 'document.create',
    vendorId: dto.vendorId,
    entityType: 'document',
    entityId: dto.id,
    summary: `${ctx.user.name} ${done}${scan.suffix}${parted.suffix}${email.suffix}`,
    after: { ...auditView(dto), ...scan.after, ...parted.after, ...email.after, ...(reading ? { reading } : {}) },
  });
  return dto;
}

/**
 * Finds the stored file for download, and for a part split from a PDF its original. Viewers may open only documents that are filed in a folder or
 * bundle; open bills, unattached receipts and the Trash are for Admins and Filers.
 */
export async function getDocumentFile(
  db: Db,
  ctx: Ctx,
  id: string,
): Promise<{ sha256: string; mime: string; originalName: string; original: { sha256: string; originalName: string } | null }> {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, id), eq(documents.organizationId, ctx.orgId)));
  if (!row) throw new AppError('NOT_FOUND', 'That document could not be found.');
  if (ctx.user.role === 'viewer' && row.location !== 'folder' && row.location !== 'bundle') {
    throw new AppError('FORBIDDEN', 'You do not have permission to do that.');
  }
  const split = splitOf(row);
  const original = row.splitFromSha256 && split ? { sha256: row.splitFromSha256, originalName: split.originalName } : null;
  return { sha256: row.sha256, mime: row.mime, originalName: row.originalName, original };
}
