import { and, eq, ne, sql } from 'drizzle-orm';
import {
  duplicateMessage,
  normalizeInvoiceNumber,
  totalSignAllowed,
  type DocumentDto,
  type DocumentType,
  type PatchDocumentInput,
  type UploadMeta,
} from '@manila/shared';
import type { Db, Tx } from '../../db/client.ts';
import { bundles, documents, folders, vendors } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';
import type { putFile } from '../files/store.ts';
import { bringBackIfArchived, lockFolderRow, requireYearOpen, resolveVendor, resolveVendorFolder } from '../folders/service.ts';
import { reasonColumns, reasonInWords, requireNoPaymentAnswers } from './no-payment.ts';

/** What the file store hands back after saving an original. */
export type StoredFile = Awaited<ReturnType<typeof putFile>>;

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

/** This year on the server's clock. An instant, not a calendar-date string, so reading its year is safe. */
function currentYear(): number {
  return new Date().getFullYear();
}

/** The year a document is filed in, or null while it is in Open Bills or unattached (no year yet). */
async function filedYear(tx: Tx, ctx: Ctx, row: DocRow): Promise<number | null> {
  const folderId =
    row.folderId ??
    (row.bundleId
      ? (await tx
          .select({ folderId: bundles.folderId })
          .from(bundles)
          .where(and(eq(bundles.id, row.bundleId), eq(bundles.organizationId, ctx.orgId))))[0]?.folderId
      : null);
  if (!folderId) return null;
  const [folder] = await tx
    .select({ year: folders.year })
    .from(folders)
    .where(and(eq(folders.id, folderId), eq(folders.organizationId, ctx.orgId)));
  return folder?.year ?? null;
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
function checkTotalSign(type: DocumentType, totalCents: number): void {
  if (!Number.isSafeInteger(totalCents)) throw new AppError('VALIDATION', 'A total must be a whole number of cents.');
  if (!totalSignAllowed(type, totalCents)) {
    throw new AppError('VALIDATION', type === 'credit_memo' ? 'A credit memo is an amount below zero.' : 'Only a credit memo can be below zero.');
  }
}

/** The "What is it?" label: trimmed, 1 to 80 characters, counted in UTF-16 units like Zod and the input box do. */
function checkLabel(label: string): string {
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
async function lockInvoiceKey(tx: Tx, ctx: Ctx, vendorId: string, type: DocumentType, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`invoice-key:${ctx.orgId}:${vendorId}:${type}:${key}`}))`);
}

/**
 * Throws DUPLICATE_INVOICE if this vendor already has a document of the same type (an invoice, or a credit memo) with the
 * same number, ignoring the Trash and `exceptId`. Invoice 100 and credit memo 100 are not duplicates of each other.
 */
async function checkDuplicate(tx: Tx, ctx: Ctx, vendorId: string, type: 'invoice' | 'credit_memo', key: string, exceptId?: string): Promise<void> {
  const conditions = [
    eq(documents.organizationId, ctx.orgId),
    eq(documents.vendorId, vendorId),
    eq(documents.type, type),
    eq(documents.invoiceNumberKey, key),
    ne(documents.location, 'trash'),
  ];
  if (exceptId) conditions.push(ne(documents.id, exceptId));
  const [dup] = await tx.select({ id: documents.id }).from(documents).where(and(...conditions)).limit(1);
  if (dup) throw new AppError('DUPLICATE_INVOICE', duplicateMessage(type), { existingId: dup.id });
}

/**
 * Records a stored file as a document and writes the audit entry, in the caller's transaction.
 * The file must already be saved with putFile while holding lockContent for its fingerprint in this same transaction
 * (see files/lock.ts), so a permanent delete from the Trash cannot remove it before this row exists.
 * If this transaction fails the stored file stays (harmless) but no row exists.
 */
export async function createDocument(
  tx: Tx,
  ctx: Ctx,
  file: StoredFile,
  originalName: string,
  meta: UploadMeta,
): Promise<DocumentDto> {
  requireFiler(ctx);
  const base = {
    organizationId: ctx.orgId,
    sha256: file.sha256,
    mime: file.mime,
    sizeBytes: file.sizeBytes,
    originalName: cleanFileName(originalName),
    source: 'upload' as const,
    createdBy: ctx.user.id,
  };

  let row: DocRow;
  // Filing directly says so in the audit trail, with the reason, in the same words as the one-click File directly.
  let filedDirectly: string | null = null;
  if (meta.kind === 'invoice' || meta.kind === 'credit_memo') {
    const type = meta.kind;
    const number = meta.kind === 'invoice' ? meta.invoiceNumber : meta.creditMemoNumber;
    const date = meta.kind === 'invoice' ? meta.invoiceDate : meta.creditMemoDate;
    if (number.trim() === '') throw new AppError('VALIDATION', `${type === 'credit_memo' ? 'A credit memo' : 'An invoice'} needs a number.`);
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
      [row] = await tx.insert(documents).values({ ...bill, location: 'open_bills' }).returning();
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
      .values({ ...base, type: 'misc', label: checkLabel(meta.label), location: 'folder', folderId: folder.id })
      .returning();
  }

  const dto = await loadDto(tx, ctx, row!.id);
  await recordAudit(tx, ctx, {
    action: 'document.create',
    vendorId: dto.vendorId,
    entityType: 'document',
    entityId: dto.id,
    summary: filedDirectly === null ? `${ctx.user.name} added ${describe(dto)}` : `${ctx.user.name} filed ${describe(dto)}${filedDirectly}`,
    after: auditView(dto),
  });
  return dto;
}

const NUMBERED_ONLY = ['invoiceNumber', 'poNumber'] as const;

/** Corrects a document's details. Only while its year is open; an invoice number change re-checks for duplicates. */
export async function updateDocument(tx: Tx, ctx: Ctx, id: string, input: PatchDocumentInput): Promise<DocumentDto> {
  requireFiler(ctx);
  const [row] = await tx
    .select()
    .from(documents)
    .where(and(eq(documents.id, id), eq(documents.organizationId, ctx.orgId)))
    .for('update');
  if (!row) throw new AppError('NOT_FOUND', 'That document could not be found.');
  if (row.location === 'trash') throw new AppError('VALIDATION', 'Restore this document from the Trash before changing it.');

  const year = await filedYear(tx, ctx, row);
  if (year !== null) await requireYearOpen(tx, ctx, year);

  if (input.permanent !== undefined && row.type !== 'misc') {
    throw new AppError('VALIDATION', 'Only an other document can be marked Permanent.');
  }
  const numbered = row.type === 'invoice' || row.type === 'credit_memo';
  if (!numbered && NUMBERED_ONLY.some((k) => input[k] !== undefined)) {
    throw new AppError('VALIDATION', 'Only an invoice or a credit memo has a number or a PO number.');
  }
  if (row.type === 'misc' && input.vendorName !== undefined) {
    throw new AppError('VALIDATION', 'An other document does not have a vendor.');
  }
  if (input.totalCents === null) throw new AppError('VALIDATION', 'A total cannot be removed. Enter the right amount instead.');
  if (input.totalCents !== undefined) checkTotalSign(row.type, input.totalCents);
  // Documents already in a folder or bundle sit under their vendor and year, so those two cannot be edited away from it.
  const filed = row.location === 'folder' || row.location === 'bundle';
  if (filed && input.vendorName !== undefined) {
    throw new AppError('VALIDATION', 'The vendor of a filed document cannot be changed. Move it back to Open Bills first.');
  }
  if (filed && input.docDate !== undefined && row.docDate !== null && input.docDate.slice(0, 4) !== row.docDate.slice(0, 4)) {
    throw new AppError('VALIDATION', 'A filed document cannot be moved to a different year by changing its date.');
  }

  const before = await loadDto(tx, ctx, id);
  const set: Partial<typeof documents.$inferInsert> = {};
  let vendorId = row.vendorId;
  if (input.vendorName !== undefined) {
    // Task 7 adds the answer to the vendor question here; until then an edit never creates a vendor.
    const vendor = await resolveVendor(tx, ctx, input.vendorName, {});
    vendorId = vendor.id;
    if (vendor.id !== row.vendorId) set.vendorId = vendor.id;
  }
  if (input.invoiceNumber !== undefined && input.invoiceNumber !== row.invoiceNumber) {
    set.invoiceNumber = input.invoiceNumber;
    set.invoiceNumberKey = normalizeInvoiceNumber(input.invoiceNumber);
  }
  if (input.docDate !== undefined && input.docDate !== row.docDate) set.docDate = input.docDate;
  if (input.poNumber !== undefined && input.poNumber !== row.poNumber) set.poNumber = input.poNumber;
  if (input.totalCents !== undefined && input.totalCents !== row.totalCents) set.totalCents = input.totalCents;
  if (input.permanent !== undefined && input.permanent !== row.permanent) {
    set.permanent = input.permanent;
    // Spec 5.1a: once untagged, it still shows in later years up to this one; tagging it again clears that.
    set.permanentUntilYear = input.permanent ? null : currentYear();
  }

  if (Object.keys(set).length === 0) return before;

  if ((row.type === 'invoice' || row.type === 'credit_memo') && vendorId && (set.vendorId !== undefined || set.invoiceNumberKey !== undefined)) {
    const keyChanged = set.invoiceNumberKey !== undefined && set.invoiceNumberKey !== row.invoiceNumberKey;
    if (set.vendorId !== undefined || keyChanged) {
      await lockInvoiceKey(tx, ctx, vendorId, row.type, set.invoiceNumberKey ?? row.invoiceNumberKey ?? '');
    }
    if ((set.vendorId !== undefined || keyChanged) && !input.confirmDuplicate) {
      await checkDuplicate(tx, ctx, vendorId, row.type, set.invoiceNumberKey ?? row.invoiceNumberKey ?? '', id);
    }
  }

  await tx.update(documents).set(set).where(and(eq(documents.id, id), eq(documents.organizationId, ctx.orgId)));
  const after = await loadDto(tx, ctx, id);
  await recordAudit(tx, ctx, {
    action: 'document.update',
    vendorId: after.vendorId,
    entityType: 'document',
    entityId: id,
    summary: `${ctx.user.name} changed ${describe(after)}`,
    before: { ...auditView(before), permanentUntilYear: row.permanentUntilYear },
    after: { ...auditView(after), permanentUntilYear: 'permanentUntilYear' in set ? set.permanentUntilYear : row.permanentUntilYear },
  });
  return after;
}

/**
 * Finds the stored original for download. Viewers may open only documents that are filed in a folder or
 * bundle; open bills, unattached receipts and the Trash are for Admins and Filers.
 */
export async function getDocumentFile(
  db: Db,
  ctx: Ctx,
  id: string,
): Promise<{ sha256: string; mime: string; originalName: string }> {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, id), eq(documents.organizationId, ctx.orgId)));
  if (!row) throw new AppError('NOT_FOUND', 'That document could not be found.');
  if (ctx.user.role === 'viewer' && row.location !== 'folder' && row.location !== 'bundle') {
    throw new AppError('FORBIDDEN', 'You do not have permission to do that.');
  }
  return { sha256: row.sha256, mime: row.mime, originalName: row.originalName };
}
