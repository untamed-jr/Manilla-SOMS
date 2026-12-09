import { and, asc, eq, inArray, min, or } from 'drizzle-orm';
import {
  amountMismatchMessage,
  bundleAmounts,
  multipleReceiptsMessage,
  noTotalMessage,
  plural,
  type BundleAmounts,
  type AddReceiptInput,
  type BundleDto,
  type CreateBundleInput,
  type FolderChoice,
  type ReplaceReceiptInput,
} from '@manila/shared';
import type { Db, Tx } from '../../db/client.ts';
import { bundles, documents, folders, vendors } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';
import { ON_HOLD_MESSAGE } from '../documents/hold.ts';
import { requireFiler } from '../documents/service.ts';
import { bringBackIfArchived, lockFolderRow, requireYearOpen, resolveVendorFolder, type Folder } from '../folders/service.ts';
import { loadBundle } from './dto.ts';

/*
 * Locking. Every change here runs in one transaction and locks rows in the same order: the bundle row first
 * (when there is one), then the documents, sorted by id, then the folder (the folder question, always asked last): the
 * vendor-folder lock, the folder-name lock when a folder is made, then folder rows. A bundle staying in its year locks
 * only its own folder's row. Two overlapping requests therefore queue on the first
 * row they share instead of deadlocking, and the second one re-reads each document after the first commits:
 * an invoice or credit memo the first request bundled is no longer in Open Bills, so the second fails with INVOICE_NOT_OPEN
 * and changes nothing. The in-memory test database runs one query at a time, so the locks are only provable on
 * real PostgreSQL (see the Plan 1 carry-over about running the concurrency tests there).
 */

type DocRow = typeof documents.$inferSelect;
type BundleRow = typeof bundles.$inferSelect;

const unique = (ids: string[]) => [...new Set(ids)];
/** The year comes from the text of the date. A calendar date never becomes a Date. */
const yearOf = (date: string) => Number(date.slice(0, 4));

/** Locks these documents (plus every document of `bundleId`) in id order. Any id not in this organization is NOT_FOUND. */
export async function lockDocuments(tx: Tx, ctx: Ctx, ids: string[], bundleId?: string): Promise<Map<string, DocRow>> {
  const chosen = inArray(documents.id, ids);
  const rows = await tx
    .select()
    .from(documents)
    .where(and(eq(documents.organizationId, ctx.orgId), bundleId ? or(chosen, eq(documents.bundleId, bundleId)) : chosen))
    .orderBy(asc(documents.id))
    .for('update');
  const byId = new Map(rows.map((r) => [r.id, r]));
  if (ids.some((id) => !byId.has(id))) {
    throw new AppError('NOT_FOUND', 'One of the chosen documents could not be found. Refresh and try again.');
  }
  return byId;
}

/** Locks the bundle row and refuses if its year is closed. */
export async function lockBundle(tx: Tx, ctx: Ctx, id: string): Promise<BundleRow & { year: number }> {
  const [row] = await tx
    .select()
    .from(bundles)
    .where(and(eq(bundles.id, id), eq(bundles.organizationId, ctx.orgId)))
    .for('update');
  if (!row) throw new AppError('NOT_FOUND', 'That bundle could not be found.');
  const [folder] = await tx
    .select({ year: folders.year })
    .from(folders)
    .where(and(eq(folders.id, row.folderId), eq(folders.organizationId, ctx.orgId)));
  if (!folder) throw new AppError('NOT_FOUND', 'That bundle could not be found.');
  await requireYearOpen(tx, ctx, folder.year);
  return { ...row, year: folder.year };
}

/** "the Palmwood bundle paid on 2027-01-03", so a refusal can name the bundle that already has a receipt. */
async function nameBundle(tx: Tx, ctx: Ctx, bundleId: string): Promise<string> {
  const [b] = await tx
    .select({ vendorName: vendors.name, paidOn: min(documents.docDate) })
    .from(bundles)
    .innerJoin(vendors, and(eq(vendors.id, bundles.vendorId), eq(vendors.organizationId, ctx.orgId)))
    .leftJoin(documents, and(eq(documents.bundleId, bundles.id), eq(documents.organizationId, ctx.orgId), eq(documents.type, 'receipt')))
    .where(and(eq(bundles.id, bundleId), eq(bundles.organizationId, ctx.orgId)))
    .groupBy(vendors.name);
  if (!b) return 'another bundle';
  return b.paidOn ? `the ${b.vendorName} bundle paid on ${b.paidOn}` : `a ${b.vendorName} bundle`;
}

/** What a bundle lists, or will list once a change is made. */
type Members = { receipts: DocRow[]; credits: DocRow[]; invoices: DocRow[] };

/** The checks every new member passes: right type, invoice or credit memo still open and not on hold, receipt still free. */
async function checkNewMembers(tx: Tx, ctx: Ctx, m: Members): Promise<void> {
  if (m.invoices.some((d) => d.type !== 'invoice')) {
    throw new AppError('VALIDATION', 'Only invoices can be chosen as the bills a receipt paid.');
  }
  if (m.credits.some((d) => d.type !== 'credit_memo')) {
    throw new AppError('VALIDATION', 'Only credit memos can be chosen as the credits used against the bills.');
  }
  if (m.receipts.some((d) => d.type !== 'receipt')) {
    throw new AppError('VALIDATION', 'Only a receipt can be attached as the receipt.');
  }
  const notOpen = [...m.invoices, ...m.credits].filter((d) => d.location !== 'open_bills');
  if (notOpen.length > 0) {
    throw new AppError(
      'INVOICE_NOT_OPEN',
      'One of these bills is no longer in Open Bills. Someone may have just filed it. Refresh and try again.',
      { invoiceIds: notOpen.map((d) => d.id) },
    );
  }
  // Read from the locked rows, so a hold made a moment ago is seen.
  const held = [...m.invoices, ...m.credits].filter((d) => d.holdAskedBy !== null);
  if (held.length > 0) throw new AppError('BILL_ON_HOLD', ON_HOLD_MESSAGE, { invoiceIds: held.map((d) => d.id) });
  const used = m.receipts.find((d) => d.location !== 'unattached');
  if (used) {
    const message = used.bundleId
      ? `This receipt is already attached to ${await nameBundle(tx, ctx, used.bundleId)}. A receipt can belong to only one bundle.`
      : used.location === 'trash'
        ? 'This receipt is in the Trash. Restore it before attaching it to a bundle.'
        : 'This receipt cannot be attached to a bundle from where it is now.';
    throw new AppError('RECEIPT_IN_USE', message, { bundleId: used.bundleId });
  }
}

/** The one vendor every document shares (and `vendorId`, when given), else MIXED_VENDORS. */
function oneVendor(docs: DocRow[], vendorId?: string): string {
  const ids = new Set(docs.map((d) => d.vendorId));
  if (vendorId) ids.add(vendorId);
  const [only] = ids;
  if (ids.size !== 1 || !only) {
    throw new AppError('MIXED_VENDORS', 'All invoices, credit memos and receipts in a bundle must be from the same vendor.');
  }
  return only;
}

/**
 * Refuses a bundle in which any document has no total (a row made before totals were required), naming the first one.
 * A missing amount is never counted as $0.00; the person adds it with Edit details first.
 */
async function requireTotals(tx: Tx, ctx: Ctx, vendorId: string, m: Members): Promise<void> {
  const missing = [...m.receipts, ...m.credits, ...m.invoices].find((d) => d.totalCents === null);
  if (!missing) return;
  const [vendor] = await tx
    .select({ name: vendors.name })
    .from(vendors)
    .where(and(eq(vendors.id, vendorId), eq(vendors.organizationId, ctx.orgId)));
  throw new AppError('VALIDATION', noTotalMessage({ ...missing, vendorName: vendor?.name ?? null }));
}

const centsOf = (docs: DocRow[]) => docs.map((d) => d.totalCents!);

/**
 * The receipt amount check over the whole bundle as it would be after the change. A difference is asked about
 * (AMOUNT_MISMATCH) unless the request answered it; the answer skips nothing else, because every other check has run.
 */
function checkAmounts(m: Members, where: 'ticked' | 'bundle', confirmed: boolean | undefined): void {
  const amounts = bundleAmounts(centsOf(m.receipts), centsOf(m.invoices), centsOf(m.credits));
  if (!amounts.matches && !confirmed) {
    const { receiptCents, invoicesCents, creditsCents } = amounts;
    throw new AppError(
      'AMOUNT_MISMATCH',
      amountMismatchMessage({ receiptCount: m.receipts.length, receiptCents, invoicesCents, creditsCents }, where),
      {
        receiptCents,
        invoicesCents,
        creditsCents,
      },
    );
  }
}

/** The earliest payment date among the receipts, which decides the bundle's year. YYYY-MM-DD text sorts as dates. */
export function earliestDate(receipts: Pick<DocRow, 'docDate'>[]): string {
  const dates = receipts.map((r) => r.docDate);
  if (dates.some((d) => d === null)) {
    throw new AppError('VALIDATION', 'A receipt needs its payment date before it can be bundled.');
  }
  return (dates as string[]).sort()[0]!;
}

/**
 * Puts the bundle where its receipts now say. A bundle that stays in its year stays in its folder, but a receipt added
 * to it lands in that folder, so an archived folder is asked about first (spec 4.3). A bundle whose earliest receipt now
 * falls in another year moves to the vendor's folder for that year, asking first if it is missing or archived (spec 5.7).
 * Returns the folder the bundle is now in. Also used by Edit details when a receipt's date moves the bundle (spec 5.6).
 * Lock order: called after the bundle and document rows are locked.
 */
export async function refile(tx: Tx, ctx: Ctx, bundle: BundleRow & { year: number }, year: number, choice: FolderChoice): Promise<Folder> {
  if (year === bundle.year) {
    const current = await lockFolderRow(tx, ctx, bundle.folderId);
    if (!current) throw new AppError('NOT_FOUND', 'That bundle could not be found.');
    return bringBackIfArchived(tx, ctx, current, choice.confirmUnarchive);
  }
  const folder = await resolveVendorFolder(tx, ctx, bundle.vendorId, year, choice);
  await tx
    .update(bundles)
    .set({ folderId: folder.id })
    .where(and(eq(bundles.id, bundle.id), eq(bundles.organizationId, ctx.orgId)));
  return folder;
}

// Documents in a bundle sit in the bundle's folder through bundle_id; their own folder_id stays empty.
async function attach(tx: Tx, ctx: Ctx, bundleId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(documents)
    .set({ location: 'bundle', bundleId, folderId: null })
    .where(and(eq(documents.organizationId, ctx.orgId), inArray(documents.id, ids)));
}

/** The three sums of a bundle, or null when a member has no total (a bundle made before totals were required). */
function amountsOf(b: BundleDto): BundleAmounts | null {
  const all = [...b.receipts, ...b.creditMemos, ...b.invoices];
  if (all.some((d) => d.totalCents === null)) return null;
  const cents = (docs: typeof all) => docs.map((d) => d.totalCents!);
  return bundleAmounts(cents(b.receipts), cents(b.invoices), cents(b.creditMemos));
}

/** What the audit trail keeps about a bundle: where it is filed, which documents it lists, and its three sums. */
function auditView(b: BundleDto) {
  return {
    vendorId: b.vendorId,
    folderId: b.folderId,
    year: b.year,
    receiptDate: b.receiptDate,
    receiptIds: b.receipts.map((d) => d.id),
    creditMemoIds: b.creditMemos.map((d) => d.id),
    invoiceIds: b.invoices.map((d) => d.id),
    amounts: amountsOf(b),
  };
}

export async function createBundle(tx: Tx, ctx: Ctx, input: CreateBundleInput): Promise<BundleDto> {
  requireFiler(ctx);
  const invoiceIds = unique(input.invoiceIds);
  const creditMemoIds = unique(input.creditMemoIds);
  const receiptIds = unique(input.receiptIds);
  // Credit memos alone never make a bundle.
  if (invoiceIds.length === 0 || receiptIds.length === 0) {
    throw new AppError('VALIDATION', 'A bundle needs at least one invoice and one receipt.');
  }
  const locked = await lockDocuments(tx, ctx, [...invoiceIds, ...creditMemoIds, ...receiptIds]);
  const pick = (ids: string[]) => ids.map((id) => locked.get(id)!);
  const m: Members = { receipts: pick(receiptIds), credits: pick(creditMemoIds), invoices: pick(invoiceIds) };
  // The order of checks is fixed (Plan 1b, "Order of questions"): members and vendor, the year, then the questions.
  await checkNewMembers(tx, ctx, m);
  const vendorId = oneVendor([...m.invoices, ...m.credits, ...m.receipts]);
  await requireTotals(tx, ctx, vendorId, m);
  const year = yearOf(earliestDate(m.receipts));
  await requireYearOpen(tx, ctx, year);
  if (m.receipts.length > 1 && !input.confirmMultipleReceipts) {
    throw new AppError('MULTIPLE_RECEIPTS', multipleReceiptsMessage(m.receipts.length, 'bundling'));
  }
  checkAmounts(m, 'ticked', input.confirmAmountMismatch);

  const folder = await resolveVendorFolder(tx, ctx, vendorId, year, input);
  const [row] = await tx
    .insert(bundles)
    .values({ organizationId: ctx.orgId, vendorId, folderId: folder.id, createdBy: ctx.user.id })
    .returning();
  await attach(tx, ctx, row!.id, [...invoiceIds, ...creditMemoIds, ...receiptIds]);
  const after = await loadBundle(tx, ctx, row!.id);
  const credits = creditMemoIds.length > 0 ? ` and ${plural(creditMemoIds.length, 'credit memo')}` : '';
  await recordAudit(tx, ctx, {
    action: 'bundle.create',
    vendorId: after.vendorId,
    entityType: 'bundle',
    entityId: after.id,
    summary: `${ctx.user.name} bundled ${plural(invoiceIds.length, 'invoice')}${credits} from ${after.vendorName} with ${plural(receiptIds.length, 'receipt')} paid on ${after.receiptDate} (${year})`,
    after: auditView(after),
  });
  return after;
}

/** Adds a later receipt, and any further invoices and credit memos it paid. The bundle moves if the new receipt is the earliest. */
export async function addReceipt(tx: Tx, ctx: Ctx, bundleId: string, input: AddReceiptInput): Promise<BundleDto> {
  requireFiler(ctx);
  const bundle = await lockBundle(tx, ctx, bundleId);
  const invoiceIds = unique(input.invoiceIds);
  const creditMemoIds = unique(input.creditMemoIds);
  const locked = await lockDocuments(tx, ctx, [input.receiptId, ...invoiceIds, ...creditMemoIds], bundleId);
  const before = await loadBundle(tx, ctx, bundleId);
  const receipt = locked.get(input.receiptId)!;
  const fresh: Members = {
    receipts: [receipt],
    credits: creditMemoIds.map((id) => locked.get(id)!),
    invoices: invoiceIds.map((id) => locked.get(id)!),
  };
  await checkNewMembers(tx, ctx, fresh);
  oneVendor([...fresh.invoices, ...fresh.credits, receipt], bundle.vendorId);
  const has = (type: DocRow['type']) => [...locked.values()].filter((d) => d.bundleId === bundleId && d.type === type);
  const existing = has('receipt');
  // The whole bundle as it would be after this change.
  const whole: Members = {
    receipts: [...existing, receipt],
    credits: [...has('credit_memo'), ...fresh.credits],
    invoices: [...has('invoice'), ...fresh.invoices],
  };
  await requireTotals(tx, ctx, bundle.vendorId, whole);
  const year = yearOf(earliestDate(whole.receipts));
  await requireYearOpen(tx, ctx, year);
  // Adding always means a second (or further) receipt, so it is always asked first.
  if (!input.confirmMultipleReceipts) {
    throw new AppError('MULTIPLE_RECEIPTS', multipleReceiptsMessage(existing.length, 'adding'));
  }
  checkAmounts(whole, 'bundle', input.confirmAmountMismatch);

  await refile(tx, ctx, bundle, year, input);
  await attach(tx, ctx, bundleId, [input.receiptId, ...invoiceIds, ...creditMemoIds]);
  const after = await loadBundle(tx, ctx, bundleId);
  const extras = [
    ...(invoiceIds.length > 0 ? [plural(invoiceIds.length, 'invoice')] : []),
    ...(creditMemoIds.length > 0 ? [plural(creditMemoIds.length, 'credit memo')] : []),
  ];
  const extra = extras.length > 0 ? ` and ${extras.join(' and ')}` : '';
  await recordAudit(tx, ctx, {
    action: 'bundle.add_receipt',
    vendorId: after.vendorId,
    entityType: 'bundle',
    entityId: bundleId,
    summary: `${ctx.user.name} added a receipt paid on ${receipt.docDate}${extra} to the ${after.vendorName} bundle (${after.year})`,
    before: auditView(before),
    after: auditView(after),
  });
  return after;
}

/** Swaps a wrongly attached receipt for the right one. The old receipt becomes unattached. */
export async function replaceReceipt(
  tx: Tx,
  ctx: Ctx,
  bundleId: string,
  receiptId: string,
  input: ReplaceReceiptInput,
): Promise<BundleDto> {
  requireFiler(ctx);
  const bundle = await lockBundle(tx, ctx, bundleId);
  const locked = await lockDocuments(tx, ctx, [input.newReceiptId], bundleId);
  const old = locked.get(receiptId);
  if (!old || old.bundleId !== bundleId || old.type !== 'receipt') {
    throw new AppError('NOT_FOUND', 'That receipt is not on this bundle.');
  }
  const before = await loadBundle(tx, ctx, bundleId);
  const fresh = locked.get(input.newReceiptId)!;
  await checkNewMembers(tx, ctx, { receipts: [fresh], credits: [], invoices: [] });
  oneVendor([fresh], bundle.vendorId);
  const has = (type: DocRow['type']) => [...locked.values()].filter((d) => d.bundleId === bundleId && d.type === type);
  // The whole bundle as it would be after the swap.
  const whole: Members = {
    receipts: [...has('receipt').filter((d) => d.id !== receiptId), fresh],
    credits: has('credit_memo'),
    invoices: has('invoice'),
  };
  await requireTotals(tx, ctx, bundle.vendorId, whole);
  const year = yearOf(earliestDate(whole.receipts));
  await requireYearOpen(tx, ctx, year);
  checkAmounts(whole, 'bundle', input.confirmAmountMismatch);

  await refile(tx, ctx, bundle, year, input);
  await tx
    .update(documents)
    .set({ location: 'unattached', bundleId: null, folderId: null })
    .where(and(eq(documents.id, receiptId), eq(documents.organizationId, ctx.orgId)));
  await attach(tx, ctx, bundleId, [fresh.id]);
  const after = await loadBundle(tx, ctx, bundleId);
  await recordAudit(tx, ctx, {
    action: 'bundle.replace_receipt',
    vendorId: after.vendorId,
    entityType: 'bundle',
    entityId: bundleId,
    summary: `${ctx.user.name} replaced the receipt paid on ${old.docDate} with one paid on ${fresh.docDate} in the ${after.vendorName} bundle (${after.year})`,
    before: { ...auditView(before), removedReceiptId: receiptId },
    after: { ...auditView(after), addedReceiptId: fresh.id },
  });
  return after;
}

/** Takes a bundle apart: invoices and credit memos go back to Open Bills, receipts become unattached (Receipts waiting), the bundle row is deleted. */
export async function unfileBundle(tx: Tx, ctx: Ctx, bundleId: string): Promise<void> {
  requireFiler(ctx);
  await lockBundle(tx, ctx, bundleId);
  await lockDocuments(tx, ctx, [], bundleId);
  const before = await loadBundle(tx, ctx, bundleId);
  const inBundle = and(eq(documents.organizationId, ctx.orgId), eq(documents.bundleId, bundleId));
  await tx
    .update(documents)
    .set({ location: 'open_bills', bundleId: null, folderId: null })
    .where(and(inBundle, inArray(documents.type, ['invoice', 'credit_memo'])));
  await tx.update(documents).set({ location: 'unattached', bundleId: null, folderId: null }).where(inBundle);
  await tx.delete(bundles).where(and(eq(bundles.id, bundleId), eq(bundles.organizationId, ctx.orgId)));
  await recordAudit(tx, ctx, {
    action: 'bundle.unfile',
    vendorId: before.vendorId,
    entityType: 'bundle',
    entityId: bundleId,
    summary: `${ctx.user.name} unfiled the ${before.vendorName} bundle paid on ${before.receiptDate} (${before.year})`,
    before: auditView(before),
  });
}

/** Any signed-in user may open a bundle: it is always filed in the Cabinet. */
export async function getBundle(db: Db, ctx: Ctx, id: string): Promise<BundleDto> {
  return loadBundle(db, ctx, id);
}
