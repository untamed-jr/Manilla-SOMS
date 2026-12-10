import { and, eq, sql } from 'drizzle-orm';
import { compareVendorNames, normalizeVendorName, vendorNotFoundMessage } from '@manila/shared';
import type { Db, Tx } from '../../db/client.ts';
import { vendorAliases, vendors } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';
import { suggestVendors, type VendorCandidate } from './similar.ts';

/**
 * Serializes whoever is about to claim this spelling: a new vendor with it, or an alias for it. Held to the end of the
 * transaction. In the lock order it comes right after the content lock (Plan 1b, Global Constraints).
 */
export async function lockVendorKey(tx: Tx, ctx: Ctx, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`vendor-key:${ctx.orgId}:${key}`}))`);
}

export type Vendor = typeof vendors.$inferSelect;

/** This organization's vendor with that name or one of its spellings. Never creates anything. */
export async function findVendor(tx: Tx | Db, ctx: Ctx, name: string): Promise<Vendor | undefined> {
  const key = normalizeVendorName(name);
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
}

/** Up to three of this organization's vendors spelled close to `key`, for the vendor question. */
async function closeVendors(tx: Tx, ctx: Ctx, key: string): Promise<{ id: string; name: string }[]> {
  const rows = await tx
    .select({ id: vendors.id, name: vendors.name, key: vendors.nameKey })
    .from(vendors)
    .where(eq(vendors.organizationId, ctx.orgId));
  const aliases = await tx
    .select({ vendorId: vendorAliases.vendorId, key: vendorAliases.aliasKey })
    .from(vendorAliases)
    .where(eq(vendorAliases.organizationId, ctx.orgId));
  const candidates = new Map<string, VendorCandidate>(rows.map((v) => [v.id, { id: v.id, name: v.name, keys: [v.key] }]));
  // An alias row pointing at another organization's vendor is never followed: only this organization's vendors are keys here.
  for (const a of aliases) candidates.get(a.vendorId)?.keys.push(a.key);
  return suggestVendors(key, [...candidates.values()]);
}

/**
 * Finds the vendor by its name or a spelling. A vendor Manila does not know is asked about (VENDOR_NOT_FOUND, with up to
 * three close spellings) and created only when the request carries `confirmNewVendor` (spec 5.7), with the name as typed,
 * recorded as vendor.create. Safe under concurrent confirmed requests: one vendor per spelling.
 */
export async function resolveVendor(tx: Tx, ctx: Ctx, name: string, opts: { confirmNewVendor?: boolean | undefined }): Promise<Vendor> {
  const typed = name.trim().replace(/\s+/g, ' ');
  const key = normalizeVendorName(name);
  if (key === '') throw new AppError('VALIDATION', 'A vendor needs a name.');

  const existing = await findVendor(tx, ctx, name);
  if (existing) return existing;
  if (!opts.confirmNewVendor) {
    throw new AppError('VENDOR_NOT_FOUND', vendorNotFoundMessage(typed), { typed, suggestions: await closeVendors(tx, ctx, key) });
  }
  // One claim on a spelling at a time (shared with addVendorAlias), then look again: a rename may have just taken it.
  await lockVendorKey(tx, ctx, key);
  const claimed = await findVendor(tx, ctx, name);
  if (claimed) return claimed;
  // The unique index on (organization, name_key) decides a race: the loser inserts nothing and reads the winner's row.
  const [created] = await tx
    .insert(vendors)
    .values({ organizationId: ctx.orgId, name: typed, nameKey: key })
    .onConflictDoNothing()
    .returning();
  if (created) {
    await recordAudit(tx, ctx, {
      action: 'vendor.create',
      vendorId: created.id,
      entityType: 'vendor',
      entityId: created.id,
      summary: `${ctx.user.name} added the vendor ${created.name}`,
      after: { name: created.name, nameKey: created.nameKey },
    });
    return created;
  }
  const winner = await findVendor(tx, ctx, name);
  if (!winner) throw new AppError('VALIDATION', 'That vendor could not be saved. Please try again.');
  return winner;
}

/** This organization's vendors, A to Z, for the vendor box's suggestions. */
export async function listVendors(db: Db, ctx: Ctx): Promise<{ id: string; name: string }[]> {
  const rows = await db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(eq(vendors.organizationId, ctx.orgId));
  return rows.sort((a, b) => compareVendorNames(a.name, b.name) || a.id.localeCompare(b.id));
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
  const refuse = () => new AppError('VALIDATION', `"${title}" is already used by another vendor. Choose a different name.`);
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
