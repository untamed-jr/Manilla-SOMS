import { and, eq, sql } from 'drizzle-orm';
import { normalizeVendorName } from '@manila/shared';
import type { Tx } from '../../db/client.ts';
import { vendorAliases, vendors } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';

/** Serializes whoever is about to claim this spelling: a new vendor with it, or an alias for it. Held to the end of the transaction. */
async function lockVendorKey(tx: Tx, ctx: Ctx, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`vendor-key:${ctx.orgId}:${key}`}))`);
}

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
  // One claim on a spelling at a time (shared with addVendorAlias), then look again: a rename may have just taken it.
  await lockVendorKey(tx, ctx, key);
  const claimed = await find();
  if (claimed) return claimed;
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

/**
 * Makes `title` another spelling of the vendor, so an invoice typed with it goes to the same vendor and folder.
 * Returns the alias key that was added, or null when nothing was needed (the key is already the vendor's own).
 * Refused when the spelling already belongs to a different vendor, by its name or by an alias.
 */
export async function addVendorAlias(tx: Tx, ctx: Ctx, vendorId: string, title: string): Promise<string | null> {
  const key = normalizeVendorName(title);
  const owner = async (): Promise<string | undefined> => {
    const [byName] = await tx
      .select({ id: vendors.id })
      .from(vendors)
      .where(and(eq(vendors.organizationId, ctx.orgId), eq(vendors.nameKey, key)));
    if (byName) return byName.id;
    const [byAlias] = await tx
      .select({ id: vendorAliases.vendorId })
      .from(vendorAliases)
      .where(and(eq(vendorAliases.organizationId, ctx.orgId), eq(vendorAliases.aliasKey, key)));
    return byAlias?.id;
  };
  const refuse = () =>
    new AppError('VALIDATION', `"${title}" is already used by another vendor. Choose a different name.`);
  await lockVendorKey(tx, ctx, key);
  const current = await owner();
  if (current === vendorId) return null;
  if (current) throw refuse();
  // The unique index on (organization, alias_key) decides a race.
  const [added] = await tx
    .insert(vendorAliases)
    .values({ organizationId: ctx.orgId, vendorId, aliasKey: key })
    .onConflictDoNothing()
    .returning({ id: vendorAliases.id });
  if (added) return key;
  if ((await owner()) !== vendorId) throw refuse();
  return null;
}
