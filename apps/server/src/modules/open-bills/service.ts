import { and, eq, inArray } from 'drizzle-orm';
import { compareOpenBillRows, compareVendorNames, type DocumentDto } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { documents, vendors } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { toDto } from '../documents/service.ts';
import { getSetting } from '../settings/service.ts';

type BillRow = DocumentDto & { type: 'invoice' | 'credit_memo' };

export type OpenBillsResult = {
  total: number;
  shown: number;
  vendors: { vendorId: string; vendorName: string; count: number }[];
  groups: { vendorId: string; vendorName: string; bills: DocumentDto[] }[];
};

/**
 * Turns what a person typed into an amount in cents, or null when it is not an amount.
 * Spaces, "$" and commas are dropped; what is left must be digits with an optional point and at most two decimals
 * ("4210", "4,210.00", "$4,210.5", "4210."). Whole-number arithmetic only. A search is an exact amount, never a
 * prefix: "4210.0" means $4,210.00, so it does not match $4,210.50 or $42,100.
 * One leading minus sign is allowed and ignored, because a search matches the amount without its sign: "250" and
 * "-250" both find a credit memo of -$250.00.
 */
export function parseAmountCents(q: string): number | null {
  const m = /^-?(\d{1,12})(?:\.(\d{0,2}))?$/.exec(q.replace(/[\s$,]/g, ''));
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

export async function listOpenBills(
  db: Db,
  ctx: Ctx,
  input: { q?: string; vendorId?: string },
): Promise<OpenBillsResult> {
  if (ctx.user.role === 'viewer' && (await getSetting(db, ctx, 'viewers_see_open_bills', false)) !== true) {
    throw new AppError('FORBIDDEN', 'You do not have permission to do that.');
  }

  // An office has a few dozen to a few hundred open bills, so they are loaded together; searching and sorting
  // then happen here with the shared rules (no database collation, no LIKE wildcards to escape).
  const rows = await db
    .select({ d: documents, vendorName: vendors.name })
    .from(documents)
    .innerJoin(vendors, and(eq(vendors.id, documents.vendorId), eq(vendors.organizationId, ctx.orgId)))
    .where(and(eq(documents.organizationId, ctx.orgId), inArray(documents.type, ['invoice', 'credit_memo']), eq(documents.location, 'open_bills')));
  const all = rows.map((r) => toDto(r.d, r.vendorName));

  const counts = new Map<string, { vendorId: string; vendorName: string; count: number }>();
  for (const b of all) {
    const v = counts.get(b.vendorId!) ?? { vendorId: b.vendorId!, vendorName: b.vendorName!, count: 0 };
    v.count++;
    counts.set(b.vendorId!, v);
  }
  const byVendorName = (a: { vendorName: string; vendorId: string }, b: { vendorName: string; vendorId: string }) =>
    compareVendorNames(a.vendorName, b.vendorName) || (a.vendorId < b.vendorId ? -1 : 1);

  const q = (input.q ?? '').trim().toLowerCase();
  const cents = parseAmountCents(q);
  const matches = (b: DocumentDto) =>
    (!input.vendorId || b.vendorId === input.vendorId) &&
    (q === '' ||
      (b.vendorName ?? '').toLowerCase().includes(q) ||
      (b.invoiceNumber ?? '').toLowerCase().includes(q) ||
      (b.poNumber ?? '').toLowerCase().includes(q) ||
      (cents !== null && b.totalCents !== null && Math.abs(b.totalCents) === cents));
  const shown = all.filter(matches).sort(
    // The query only returns invoices and credit memos. Exact duplicates fall back to the id, so a refresh never reorders them.
    (a, b) => compareOpenBillRows(a as BillRow, b as BillRow) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );

  const groups = new Map<string, OpenBillsResult['groups'][number]>();
  for (const b of shown) {
    const g = groups.get(b.vendorId!) ?? { vendorId: b.vendorId!, vendorName: b.vendorName!, bills: [] };
    g.bills.push(b);
    groups.set(b.vendorId!, g);
  }
  return {
    total: all.length,
    shown: shown.length,
    vendors: [...counts.values()].sort(byVendorName),
    groups: [...groups.values()].sort(byVendorName),
  };
}
