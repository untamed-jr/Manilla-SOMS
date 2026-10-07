import { and, eq } from 'drizzle-orm';
import { normalizeVendorName } from '@manila/shared';
import type { Tx } from '../../db/client.ts';
import { vendorAliases, vendors } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';

export type Vendor = typeof vendors.$inferSelect;

/** Finds the vendor by its normalized name or an alias, else creates it with the name as typed. Safe under concurrent calls. */
export async function resolveVendor(tx: Tx, ctx: Ctx, name: string): Promise<Vendor> {
  const typed = name.trim().replace(/\s+/g, ' ');
  const key = normalizeVendorName(name);
  if (key === '') throw new AppError('VALIDATION', 'A vendor needs a name.');

  const find = async (): Promise<Vendor | undefined> => {
    const [byName] = await tx
      .select()
      .from(vendors)
      .where(and(eq(vendors.organizationId, ctx.orgId), eq(vendors.nameKey, key)));
    if (byName) return byName;
    const [byAlias] = await tx
      .select({ vendor: vendors })
      .from(vendorAliases)
      .innerJoin(vendors, eq(vendors.id, vendorAliases.vendorId))
      .where(and(eq(vendorAliases.organizationId, ctx.orgId), eq(vendorAliases.aliasKey, key), eq(vendors.organizationId, ctx.orgId)));
    return byAlias?.vendor;
  };

  const existing = await find();
  if (existing) return existing;
  // The unique index on (organization, name_key) decides a race: the loser inserts nothing and reads the winner's row.
  const [created] = await tx
    .insert(vendors)
    .values({ organizationId: ctx.orgId, name: typed, nameKey: key })
    .onConflictDoNothing()
    .returning();
  if (created) return created;
  const winner = await find();
  if (!winner) throw new AppError('VALIDATION', 'That vendor could not be saved. Please try again.');
  return winner;
}
