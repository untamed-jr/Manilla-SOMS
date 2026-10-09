import { and, eq } from 'drizzle-orm';
import {
  noPaymentReason as noPaymentReasonSchema,
  normalizeInvoiceNumber,
  type NoPaymentReason,
  type PatchDocumentInput,
  type PatchDocumentResult,
} from '@manila/shared';
import type { Tx } from '../../db/client.ts';
import { bundles, documents, folders } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';
import { loadBundle } from '../bundles/dto.ts';
import { earliestDate, lockBundle, lockDocuments, refile } from '../bundles/service.ts';
import { findVendor, requireYearOpen, resolveVendor, resolveVendorFolder } from '../folders/service.ts';
import { changeSummary, diffDocument, type Moved } from './changes.ts';
import { reasonColumns, requireNoPaymentAnswers } from './no-payment.ts';
import { auditView, checkDuplicate, checkLabel, checkTotalSign, loadDto, lockInvoiceKey, requireFiler } from './service.ts';

/*
 * Edit details (spec 5.6). Locking follows the Plan 1b lock order: the vendor question (which may take the vendor-key
 * lock) is answered before any row is locked, so the document is first read without a lock. A document in a bundle then
 * locks the bundle row, then the bundle's documents in id order, and checks it is still in that bundle; any other
 * document locks its own row. Then the invoice-key lock (duplicate check), then the folder locks (a move).
 * Every refusal that no answer can lift (the Trash, a closed year, a bundle's one vendor, a field the type does not have)
 * is checked before the first question, and again on the locked row.
 */

type DocRow = typeof documents.$inferSelect;

const BUNDLE_HAS_ONE_VENDOR =
  'This document is part of a bundle, and a bundle has one vendor. Unfile the bundle first, then change the vendor.';
const CHANGED_MEANWHILE = 'This document changed while you were editing it. Refresh and try again.';

function changedMeanwhile(e: unknown): never {
  if (e instanceof AppError && e.code === 'NOT_FOUND') throw new AppError('VALIDATION', CHANGED_MEANWHILE);
  throw e;
}

/** The year comes from the text of the date. A calendar date never becomes a Date. */
const yearOf = (date: string) => Number(date.slice(0, 4));

async function readDocument(tx: Tx, ctx: Ctx, id: string, lock: boolean): Promise<DocRow> {
  const query = tx
    .select()
    .from(documents)
    .where(and(eq(documents.id, id), eq(documents.organizationId, ctx.orgId)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) throw new AppError('NOT_FOUND', 'That document could not be found.');
  return row;
}

/** The year a document is filed in (its folder's, or its bundle's folder's), or null in Open Bills or Receipts waiting. */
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

/** A document filed in a folder that is not an other document: one filed directly, which a vendor or year change moves. */
const filedDirectly = (row: DocRow) => row.location === 'folder' && row.type !== 'misc';

/** Each type has its own fields (spec 5.6). A field the type does not have is refused in plain words. */
function checkFields(row: DocRow, input: PatchDocumentInput): void {
  if (row.location === 'trash') throw new AppError('VALIDATION', 'Restore this document from the Trash before changing it.');
  const given = (keys: (keyof PatchDocumentInput)[]) => keys.some((k) => input[k] !== undefined);
  if (row.type === 'misc') {
    if (given(['vendorName', 'invoiceNumber', 'docDate', 'poNumber', 'totalCents', 'noPaymentReason'])) {
      throw new AppError('VALIDATION', 'An other document has only its "What is it?" label to change.');
    }
  } else {
    if (given(['label'])) throw new AppError('VALIDATION', 'Only an other document has a "What is it?" label.');
    if (given(['permanent'])) throw new AppError('VALIDATION', 'Only an other document can be marked Permanent.');
    if (row.type === 'receipt' && given(['invoiceNumber', 'poNumber'])) {
      throw new AppError('VALIDATION', 'Only an invoice or a credit memo has a number or a PO number.');
    }
  }
  // A total can be corrected but never removed. Zod refuses null too; this covers callers that skip the route.
  if ((input.totalCents as number | null | undefined) === null) {
    throw new AppError('VALIDATION', 'A total cannot be removed. Enter the right amount instead.');
  }
  if (input.totalCents !== undefined) checkTotalSign(row.type, input.totalCents);
  if (input.label !== undefined) checkLabel(input.label);
  if (input.noPaymentReason !== undefined && !(filedDirectly(row) && row.noPayment)) {
    throw new AppError('VALIDATION', 'Only a document filed directly, with no payment, has a reason to change.');
  }
}

/**
 * The refusals no answer lifts: the fields, the year the document is in and the year it would move to (both must be
 * open), and a bundle's one vendor. Returns the year the document is filed in, or null.
 */
async function checkEditable(tx: Tx, ctx: Ctx, row: DocRow, input: PatchDocumentInput): Promise<number | null> {
  checkFields(row, input);
  const year = await filedYear(tx, ctx, row);
  if (year !== null) await requireYearOpen(tx, ctx, year);
  if (row.bundleId !== null && input.vendorName !== undefined) {
    // Another spelling of the bundle's own vendor is not a change; anything else is refused, never asked about.
    const typed = await findVendor(tx, ctx, input.vendorName);
    if (!typed || typed.id !== row.vendorId) throw new AppError('VALIDATION', BUNDLE_HAS_ONE_VENDOR);
  }
  if (filedDirectly(row) && input.docDate !== undefined && year !== null && yearOf(input.docDate) !== year) {
    await requireYearOpen(tx, ctx, yearOf(input.docDate));
  }
  return year;
}

/**
 * The No payment reason after this edit, or undefined when it stays as it is. Giving a directly filed $0.00 document a
 * dollar amount asks "Are you sure?" and "Why?" (FILE_WITH_AMOUNT, spec 5.5). A reason it already has can be corrected
 * whatever the total (spec 5.5), never removed; one with no dollar amount and no reason is not given one.
 * A row from before totals were required (no total) counts as having no dollar amount yet, so it asks too.
 */
function nextReason(row: DocRow, total: number | null, input: PatchDocumentInput): NoPaymentReason | undefined {
  if (!filedDirectly(row) || !row.noPayment || (row.type !== 'invoice' && row.type !== 'credit_memo')) return undefined;
  const hadAmount = row.totalCents !== null && row.totalCents !== 0;
  if (!hadAmount && total !== null && total !== 0) return requireNoPaymentAnswers(row.type, total, input) ?? undefined;
  if (input.noPaymentReason === undefined) return undefined;
  if (row.noPaymentReasonCode === null && (total === null || total === 0)) {
    throw new AppError('VALIDATION', 'This document has no dollar amount, so it needs no reason.');
  }
  const parsed = noPaymentReasonSchema.safeParse(input.noPaymentReason);
  if (!parsed.success) throw new AppError('VALIDATION', 'Say why it is filed without a payment.');
  return parsed.data;
}

/** For tests only: runs between the first read and the locks, where another request could change the document. */
export const testHooks: { beforeLock?: ((tx: Tx) => Promise<void>) | undefined } = {};

/** Corrects a document's details, moving it (or its bundle) when the vendor or the year changes. */
export async function updateDocument(tx: Tx, ctx: Ctx, id: string, input: PatchDocumentInput): Promise<PatchDocumentResult> {
  requireFiler(ctx);
  const seen = await readDocument(tx, ctx, id, false);
  await checkEditable(tx, ctx, seen, input);
  // The questions come in a fixed order: vendor, duplicate, filing away a dollar amount, folder. A bundle member that
  // reaches here names its own vendor, so it never asks.
  const vendor = input.vendorName !== undefined && seen.bundleId === null ? await resolveVendor(tx, ctx, input.vendorName, input) : undefined;

  await testHooks.beforeLock?.(tx);
  // A bundle unfiled meanwhile is gone: say so plainly rather than "That bundle could not be found."
  const bundle = seen.bundleId !== null ? await lockBundle(tx, ctx, seen.bundleId).catch(changedMeanwhile) : null;
  const members = bundle ? await lockDocuments(tx, ctx, [id], bundle.id) : null;
  const row = members ? members.get(id)! : await readDocument(tx, ctx, id, true);
  if (row.bundleId !== seen.bundleId || row.location !== seen.location) throw new AppError('VALIDATION', CHANGED_MEANWHILE);
  const fromYear = await checkEditable(tx, ctx, row, input);
  const before = await loadDto(tx, ctx, id);

  const set: Partial<typeof documents.$inferInsert> = {};
  if (vendor && vendor.id !== row.vendorId) set.vendorId = vendor.id;
  if (input.invoiceNumber !== undefined && input.invoiceNumber !== row.invoiceNumber) {
    set.invoiceNumber = input.invoiceNumber;
    set.invoiceNumberKey = normalizeInvoiceNumber(input.invoiceNumber);
  }
  if (input.docDate !== undefined && input.docDate !== row.docDate) set.docDate = input.docDate;
  if (input.poNumber !== undefined && input.poNumber !== row.poNumber) set.poNumber = input.poNumber;
  if (input.totalCents !== undefined && input.totalCents !== row.totalCents) set.totalCents = input.totalCents;
  const label = input.label === undefined ? undefined : checkLabel(input.label);
  if (label !== undefined && label !== row.label) set.label = label;
  if (input.permanent !== undefined && input.permanent !== row.permanent) {
    set.permanent = input.permanent;
    // Spec 5.1a: once untagged, it still shows in later years up to this one (an instant, so reading its year is safe).
    set.permanentUntilYear = input.permanent ? null : new Date().getFullYear();
  }

  // The duplicate question, when the number or the vendor changes.
  const keyChanged = set.invoiceNumberKey !== undefined && set.invoiceNumberKey !== row.invoiceNumberKey;
  const vendorId = set.vendorId ?? row.vendorId;
  if ((row.type === 'invoice' || row.type === 'credit_memo') && vendorId && (set.vendorId !== undefined || keyChanged)) {
    const key = set.invoiceNumberKey ?? row.invoiceNumberKey ?? '';
    await lockInvoiceKey(tx, ctx, vendorId, row.type, key);
    if (!input.confirmDuplicate) await checkDuplicate(tx, ctx, vendorId, row.type, key, id);
  }

  // Then filing away a dollar amount.
  const reason = nextReason(row, set.totalCents ?? row.totalCents, input);
  if (reason !== undefined) {
    const cols = reasonColumns(reason);
    if (cols.noPaymentReasonCode !== row.noPaymentReasonCode || cols.noPaymentReason !== row.noPaymentReason) Object.assign(set, cols);
  }

  if (Object.keys(set).length === 0) return { document: before, moved: null, bundleAmountsChanged: false };

  // Last, the folder: a vendor or year change moves a document filed directly; a receipt date can move its bundle.
  let moved: Moved | null = null;
  let bundleMoved = false;
  const newDate = typeof set.docDate === 'string' ? set.docDate : null;
  if (filedDirectly(row) && fromYear !== null) {
    const toYear = newDate !== null ? yearOf(newDate) : fromYear;
    if (set.vendorId !== undefined || toYear !== fromYear) {
      if (!vendorId) throw new AppError('VALIDATION', 'Add the vendor too, so Manila knows which folder it goes in.');
      const folder = await resolveVendorFolder(tx, ctx, vendorId, toYear, input);
      if (folder.id !== row.folderId) {
        set.folderId = folder.id;
        moved = { folderId: folder.id, title: folder.title, year: folder.year };
      }
    }
  }
  if (bundle && members && row.type === 'receipt' && newDate !== null) {
    const receipts = [...members.values()]
      .filter((d) => d.bundleId === bundle.id && d.type === 'receipt')
      .map((d) => (d.id === id ? { docDate: newDate } : d));
    const toYear = yearOf(earliestDate(receipts));
    if (toYear !== bundle.year) {
      // refile checks the year it enters is open (inside resolveVendorFolder), before any folder question.
      const folder = await refile(tx, ctx, bundle, toYear, input);
      moved = { folderId: folder.id, title: folder.title, year: folder.year };
      bundleMoved = true;
    }
  }

  await tx.update(documents).set(set).where(and(eq(documents.id, id), eq(documents.organizationId, ctx.orgId)));
  const after = await loadDto(tx, ctx, id);
  const changes = diffDocument(before, after);
  const bundleAmountsChanged = bundle !== null && set.totalCents !== undefined;
  const inBundle = bundle ? await loadBundle(tx, ctx, bundle.id) : null;
  const note = inBundle && bundleAmountsChanged ? ` (in the ${inBundle.vendorName} bundle paid on ${inBundle.receiptDate}; amounts not checked again)` : '';
  await recordAudit(tx, ctx, {
    action: 'document.update',
    vendorId: after.vendorId,
    entityType: 'document',
    entityId: id,
    summary: changeSummary(ctx.user.name, before, changes, moved, note),
    before: { ...auditView(before), permanentUntilYear: row.permanentUntilYear },
    after: {
      ...auditView(after),
      permanentUntilYear: 'permanentUntilYear' in set ? set.permanentUntilYear : row.permanentUntilYear,
      changes,
      moved,
      bundleAmountsChanged,
    },
  });
  if (bundle && inBundle && bundleMoved && moved) {
    await recordAudit(tx, ctx, {
      action: 'bundle.move',
      vendorId: inBundle.vendorId,
      entityType: 'bundle',
      entityId: bundle.id,
      summary: `${ctx.user.name} moved the ${inBundle.vendorName} bundle paid on ${inBundle.receiptDate} from ${bundle.year} to the ${moved.title} folder for ${moved.year}, because a receipt's date changed`,
      before: { folderId: bundle.folderId, year: bundle.year },
      after: { folderId: inBundle.folderId, year: inBundle.year },
    });
  }
  return { document: after, moved, bundleAmountsChanged };
}
