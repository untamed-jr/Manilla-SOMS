import { and, count, eq, inArray } from 'drizzle-orm';
import { compareVendorNames, type DocumentDto } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { documents, vendors } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { toDto } from '../documents/service.ts';
import { requireOpenBillsAccess } from './service.ts';

const mayFile = (ctx: Ctx) => ctx.user.role === 'admin' || ctx.user.role === 'filer';

/** Receipts saved but not attached to any bills (spec 4.1). Admins and filers only: a viewer never sees them. */
export async function listReceiptsWaiting(db: Db, ctx: Ctx): Promise<{ receipts: DocumentDto[] }> {
  if (!mayFile(ctx)) throw new AppError('FORBIDDEN', 'You do not have permission to do that.');
  const rows = await db
    .select({ d: documents, vendorName: vendors.name })
    .from(documents)
    .innerJoin(vendors, and(eq(vendors.id, documents.vendorId), eq(vendors.organizationId, ctx.orgId)))
    .where(and(eq(documents.organizationId, ctx.orgId), eq(documents.type, 'receipt'), eq(documents.location, 'unattached')));
  // Sorted here with the shared vendor rule, like Open Bills: vendor A to Z, then payment date, then when it was added.
  rows.sort(
    (a, b) =>
      compareVendorNames(a.vendorName, b.vendorName) ||
      (a.d.docDate ?? '').localeCompare(b.d.docDate ?? '') ||
      a.d.createdAt.getTime() - b.d.createdAt.getTime() ||
      (a.d.id < b.d.id ? -1 : a.d.id > b.d.id ? 1 : 0),
  );
  return { receipts: rows.map((r) => toDto(r.d, r.vendorName)) };
}

/** Just the two numbers Home shows. Each is counted with the same join as its list, so a count can never disagree with what the list shows. `receiptsWaiting` is null for a viewer, who is never told about waiting receipts. */
export async function countOpenBills(db: Db, ctx: Ctx): Promise<{ openBills: number; receiptsWaiting: number | null }> {
  await requireOpenBillsAccess(db, ctx);
  const [bills] = await db
    .select({ n: count() })
    .from(documents)
    .innerJoin(vendors, and(eq(vendors.id, documents.vendorId), eq(vendors.organizationId, ctx.orgId)))
    .where(
      and(
        eq(documents.organizationId, ctx.orgId),
        inArray(documents.type, ['invoice', 'credit_memo']),
        eq(documents.location, 'open_bills'),
      ),
    );
  let receiptsWaiting: number | null = null;
  if (mayFile(ctx)) {
    const [waiting] = await db
      .select({ n: count() })
      .from(documents)
      .innerJoin(vendors, and(eq(vendors.id, documents.vendorId), eq(vendors.organizationId, ctx.orgId)))
      .where(and(eq(documents.organizationId, ctx.orgId), eq(documents.type, 'receipt'), eq(documents.location, 'unattached')));
    receiptsWaiting = waiting?.n ?? 0;
  }
  return { openBills: bills?.n ?? 0, receiptsWaiting };
}
