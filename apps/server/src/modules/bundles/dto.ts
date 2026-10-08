import { and, eq, inArray } from 'drizzle-orm';
import { compareOpenBills, sumCents, type BundleDto } from '@manila/shared';
import type { Db, Tx } from '../../db/client.ts';
import { bundles, documents, folders, vendors } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { toDto } from '../documents/service.ts';

type DocRow = typeof documents.$inferSelect;

const plain = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byId = (a: { id: string }, b: { id: string }) => plain(a.id, b.id);
// YYYY-MM-DD text sorts as dates; a missing date goes last.
const byDate = (a: DocRow, b: DocRow) =>
  plain(a.docDate ?? '9999-99-99', b.docDate ?? '9999-99-99') ||
  a.createdAt.getTime() - b.createdAt.getTime() ||
  byId(a, b);

/** Builds the DTOs for these bundles in two queries, in the order asked. Ids not in this organization are skipped. */
export async function loadBundles(db: Db | Tx, ctx: Ctx, ids: string[]): Promise<BundleDto[]> {
  if (ids.length === 0) return [];
  const heads = await db
    .select({ b: bundles, year: folders.year, vendorName: vendors.name })
    .from(bundles)
    .innerJoin(folders, and(eq(folders.id, bundles.folderId), eq(folders.organizationId, ctx.orgId)))
    .innerJoin(vendors, and(eq(vendors.id, bundles.vendorId), eq(vendors.organizationId, ctx.orgId)))
    .where(and(eq(bundles.organizationId, ctx.orgId), inArray(bundles.id, ids)));
  const members = await db
    .select({ d: documents, vendorName: vendors.name })
    .from(documents)
    .leftJoin(vendors, and(eq(vendors.id, documents.vendorId), eq(vendors.organizationId, ctx.orgId)))
    .where(and(eq(documents.organizationId, ctx.orgId), eq(documents.location, 'bundle'), inArray(documents.bundleId, ids)));

  const byBundle = new Map<string, typeof members>();
  for (const m of members) {
    const list = byBundle.get(m.d.bundleId!) ?? [];
    list.push(m);
    byBundle.set(m.d.bundleId!, list);
  }
  const headById = new Map(heads.map((h) => [h.b.id, h]));
  return ids.flatMap((id) => {
    const h = headById.get(id);
    if (!h) return [];
    const rows = byBundle.get(id) ?? [];
    const receipts = rows.filter((r) => r.d.type === 'receipt').sort((a, b) => byDate(a.d, b.d));
    // Credit memos and invoices both sort by date, then number in natural order (the vendor is the same for all).
    const billsOf = (type: 'invoice' | 'credit_memo') =>
      rows
        .filter((r) => r.d.type === type)
        .map((r) => toDto(r.d, r.vendorName))
        .sort((a, b) => compareOpenBills(a, b) || byId(a, b));
    const totals = receipts.map((r) => r.d.totalCents);
    return [
      {
        id: h.b.id,
        vendorId: h.b.vendorId,
        vendorName: h.vendorName,
        folderId: h.b.folderId,
        year: h.year,
        // Every bundle has at least one dated receipt; the service refuses anything else.
        receiptDate: receipts[0]?.d.docDate ?? '',
        totalCents: totals.length > 0 && totals.every((c) => c !== null) ? sumCents(totals as number[]) : null,
        receipts: receipts.map((r) => toDto(r.d, r.vendorName)),
        creditMemos: billsOf('credit_memo'),
        invoices: billsOf('invoice'),
      },
    ];
  });
}

export async function loadBundle(db: Db | Tx, ctx: Ctx, id: string): Promise<BundleDto> {
  const [bundle] = await loadBundles(db, ctx, [id]);
  if (!bundle) throw new AppError('NOT_FOUND', 'That bundle could not be found.');
  return bundle;
}
