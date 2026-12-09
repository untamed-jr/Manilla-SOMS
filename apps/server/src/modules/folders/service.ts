import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { naturalCompare, normalizeVendorName } from '@manila/shared';
import type { FolderDetail, FolderListItem } from '@manila/shared';
import type { Db, Tx } from '../../db/client.ts';
import { bundles, documents, folders } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';
import { carriedInto } from './carried.ts';
import { ensureYear, requireYearOpen } from './years.ts';

// The rest of the app imports vendors, years and folders from this one file.
export { findVendor, listVendors, resolveVendor, type Vendor } from './vendors.ts';
import { addVendorAlias, findVendor, lockVendorKey } from './vendors.ts';
export { ensureYear, listYears, requireYearOpen, type YearSummary } from './years.ts';
export { bringBackIfArchived, lockFolderRow, resolveVendorFolder, type Folder, type FolderChoice } from './vendor-folder.ts';
import {
  bringBackIfArchived,
  folderAuditView as auditView,
  lockFolderRow,
  lockFolderTitle,
  lockVendorFolder,
  type Folder,
} from './vendor-folder.ts';

const yearSchema = z.number().int().min(1900).max(2200);
const titleSchema = z.string().trim().min(1, 'A folder needs a title.').max(200);

export const yearParams = z.object({ year: z.coerce.number().pipe(yearSchema) });
export const listFoldersQuery = z.object({
  q: z.string().trim().max(200).optional(),
  letter: z.string().trim().length(1).optional(),
  archived: z.enum(['true', 'false']).default('false'),
});
export const createFolderInput = z.object({ year: yearSchema, title: titleSchema, confirmUnarchive: z.boolean().optional() });
export const updateFolderInput = z
  .object({ title: titleSchema.optional(), archived: z.boolean().optional() })
  .refine((v) => v.title !== undefined || v.archived !== undefined, { message: 'Nothing to change.' });
export type CreateFolderInput = z.infer<typeof createFolderInput>;
export type UpdateFolderInput = z.infer<typeof updateFolderInput>;

export type { FolderDetail, FolderListItem };

/**
 * False if any document or bundle references the folder, including Trash items that came from it, or if a Permanent
 * document from an earlier year is shown in it (spec 5.1a).
 */
// The trashed_from scan is unindexed on purpose: it is a single delete-time lookup at this size.
export async function isFolderEmpty(tx: Tx, ctx: Ctx, folderId: string): Promise<boolean> {
  const [doc] = await tx
    .select({ id: documents.id })
    .from(documents)
    .where(
      and(
        eq(documents.organizationId, ctx.orgId),
        sql`(${documents.folderId} = ${folderId} or ${documents.trashedFrom}->>'folderId' = ${folderId})`,
      ),
    )
    .limit(1);
  if (doc) return false;
  const [bundle] = await tx
    .select({ id: bundles.id })
    .from(bundles)
    .where(and(eq(bundles.organizationId, ctx.orgId), eq(bundles.folderId, folderId)))
    .limit(1);
  if (bundle) return false;
  const [folder] = await tx
    .select()
    .from(folders)
    .where(and(eq(folders.id, folderId), eq(folders.organizationId, ctx.orgId)));
  if (!folder) return true;
  const [carried] = await tx
    .select({ id: documents.id })
    .from(documents)
    .innerJoin(folders, eq(folders.id, documents.folderId))
    .where(carriedInto(ctx.orgId, folder))
    .limit(1);
  return !carried;
}

type FolderStats = { itemCount: number; lastFiledOn: string | null };

/** What each folder holds: bundles, directly filed documents and carried Permanent ones; and the newest filed document date. */
async function folderStats(db: Db, ctx: Ctx, ids: string[]): Promise<Map<string, FolderStats>> {
  // A document counts toward the folder it sits in, or the folder of the bundle it belongs to.
  const folderOf = sql<string>`coalesce(${documents.folderId}, ${bundles.folderId})`;
  const docStats = await db
    .select({
      folderId: folderOf,
      direct: sql<number>`count(*) filter (where ${documents.bundleId} is null)::int`,
      lastFiledOn: sql<string | null>`to_char(max(${documents.docDate}), 'YYYY-MM-DD')`,
    })
    .from(documents)
    .leftJoin(bundles, eq(bundles.id, documents.bundleId))
    .where(and(eq(documents.organizationId, ctx.orgId), inArray(documents.location, ['folder', 'bundle']), inArray(folderOf, ids)))
    .groupBy(folderOf);
  const bundleStats = await db
    .select({ folderId: bundles.folderId, n: sql<number>`count(*)::int` })
    .from(bundles)
    .where(and(eq(bundles.organizationId, ctx.orgId), inArray(bundles.folderId, ids)))
    .groupBy(bundles.folderId);
  // Permanent documents from earlier years that these folders show (the same rule as the folder's own list).
  const target = alias(folders, 'target_folder');
  const carriedStats = await db
    .select({ folderId: target.id, n: sql<number>`count(distinct ${documents.id})::int` })
    .from(target)
    .innerJoin(folders, and(eq(folders.organizationId, ctx.orgId), sql`${folders.year} < ${target.year}`))
    .innerJoin(documents, eq(documents.folderId, folders.id))
    .where(and(eq(target.organizationId, ctx.orgId), inArray(target.id, ids), carriedInto(ctx.orgId, target)))
    .groupBy(target.id);
  const carriedById = new Map(carriedStats.map((c) => [c.folderId, c.n]));
  const docById = new Map(docStats.map((d) => [d.folderId, d]));
  const bundleById = new Map(bundleStats.map((b) => [b.folderId, b.n]));
  return new Map(
    ids.map((id) => [
      id,
      {
        itemCount: (docById.get(id)?.direct ?? 0) + (bundleById.get(id) ?? 0) + (carriedById.get(id) ?? 0),
        lastFiledOn: docById.get(id)?.lastFiledOn ?? null,
      },
    ]),
  );
}

/** One folder with its year. Any signed-in role may read it; a folder of another organization does not exist. */
export async function getFolder(db: Db, ctx: Ctx, id: string): Promise<FolderDetail> {
  const [row] = await db
    .select()
    .from(folders)
    .where(and(eq(folders.id, id), eq(folders.organizationId, ctx.orgId)));
  if (!row) throw new AppError('NOT_FOUND', 'That folder does not exist.');
  const { itemCount } = (await folderStats(db, ctx, [id])).get(id)!;
  return { id: row.id, title: row.title, year: row.year, vendorId: row.vendorId, archived: row.archivedAt !== null, itemCount };
}

export async function listFolders(db: Db, ctx: Ctx, year: number, filter: z.infer<typeof listFoldersQuery>): Promise<FolderListItem[]> {
  const conditions = [eq(folders.organizationId, ctx.orgId), eq(folders.year, year)];
  conditions.push(filter.archived === 'true' ? sql`${folders.archivedAt} is not null` : isNull(folders.archivedAt));
  if (filter.q) conditions.push(sql`position(${filter.q.toLowerCase()} in lower(${folders.title})) > 0`);
  if (filter.letter) conditions.push(sql`lower(left(${folders.title}, 1)) = ${filter.letter.toLowerCase()}`);
  const rows = await db
    .select()
    .from(folders)
    .where(and(...conditions));
  if (rows.length === 0) return [];
  const stats = await folderStats(
    db,
    ctx,
    rows.map((r) => r.id),
  );

  return rows
    .map((r) => toItem(r, stats.get(r.id)?.itemCount ?? 0, stats.get(r.id)?.lastFiledOn ?? null))
    .sort((a, b) => naturalCompare(a.title, b.title) || a.id.localeCompare(b.id));
}

/** Folders of that year with this title, ignoring case, archived ones included. Read only: nothing is locked here. */
async function sameTitle(tx: Tx, ctx: Ctx, year: number, title: string, exceptId?: string): Promise<Folder[]> {
  const rows = await tx
    .select()
    .from(folders)
    .where(and(eq(folders.organizationId, ctx.orgId), eq(folders.year, year), sql`lower(${folders.title}) = lower(${title})`))
    .orderBy(folders.createdAt, folders.id);
  return rows.filter((r) => r.id !== exceptId);
}

/** Brings back the archived folder a new folder's name points to, asking first. Locks that one row before changing it. */
async function bringBackInstead(tx: Tx, ctx: Ctx, folder: Folder, confirmUnarchive: boolean | undefined): Promise<FolderListItem> {
  const locked = await lockFolderRow(tx, ctx, folder.id);
  if (!locked) throw new AppError('NOT_FOUND', 'That folder does not exist.');
  // Brought back by someone else a moment ago: the name is simply taken now.
  if (locked.archivedAt === null) throw titleTaken(locked.title, locked.year);
  return toItem(await bringBackIfArchived(tx, ctx, locked, confirmUnarchive));
}

function titleTaken(title: string, year: number): AppError {
  return new AppError('VALIDATION', `A folder called "${title}" already exists in ${year}.`);
}

/**
 * Takes the vendor-and-year lock of the vendor this title spells, if any, before the folder-name lock (lock order, Plan 1b).
 * Without it, "+ New folder" named "Marlowe, Inc." and "Create the folder" for Marlowe (a different title, so a different
 * name lock) could run together, and the hand-made folder would miss the vendor's folder made at that moment.
 */
async function lockSpelledVendorFolder(tx: Tx, ctx: Ctx, year: number, title: string): Promise<void> {
  const vendor = await findVendor(tx, ctx, title);
  if (vendor) await lockVendorFolder(tx, ctx, vendor.id, year);
}

/** The vendor this title is a spelling of, and its folder that year, if it has one. */
async function vendorFolderFor(tx: Tx, ctx: Ctx, year: number, title: string) {
  const vendor = await findVendor(tx, ctx, title);
  if (!vendor) return undefined;
  const [folder] = await tx
    .select()
    .from(folders)
    .where(and(eq(folders.organizationId, ctx.orgId), eq(folders.year, year), eq(folders.vendorId, vendor.id)));
  return folder ? { vendor, folder } : undefined;
}

function toItem(f: Folder, itemCount = 0, lastFiledOn: string | null = null): FolderListItem {
  return { id: f.id, title: f.title, vendorId: f.vendorId, itemCount, lastFiledOn, archived: f.archivedAt !== null };
}

/**
 * Makes a hand-made folder. A name is used once a year (spec 4.3): the name of an archived folder, or a spelling of a
 * vendor whose folder that year is archived, asks "Bring it back?" (FOLDER_ARCHIVED); on `confirmUnarchive` that folder
 * is brought back and returned instead of a new one.
 */
export async function createFolder(db: Db, ctx: Ctx, input: CreateFolderInput): Promise<FolderListItem> {
  return db.transaction(async (tx) => {
    await ensureYear(tx, ctx, input.year);
    await requireYearOpen(tx, ctx, input.year);
    await lockSpelledVendorFolder(tx, ctx, input.year, input.title);
    await lockFolderTitle(tx, ctx, input.year, input.title);
    const taken = await sameTitle(tx, ctx, input.year, input.title);
    if (taken.some((f) => f.archivedAt === null)) throw titleTaken(input.title, input.year);
    if (taken[0]) return bringBackInstead(tx, ctx, taken[0], input.confirmUnarchive);
    const vendorFolder = await vendorFolderFor(tx, ctx, input.year, input.title);
    if (vendorFolder) {
      if (vendorFolder.folder.archivedAt === null) {
        throw new AppError('VALIDATION', `${vendorFolder.vendor.name} already has a folder in ${input.year}. Use that folder instead.`);
      }
      return bringBackInstead(tx, ctx, vendorFolder.folder, input.confirmUnarchive);
    }
    const [row] = await tx.insert(folders).values({ organizationId: ctx.orgId, year: input.year, title: input.title }).returning();
    await recordAudit(tx, ctx, {
      action: 'folder.create',
      entityType: 'folder',
      entityId: row!.id,
      summary: `${ctx.user.name} created the folder ${row!.title} for ${row!.year}`,
      after: auditView(row!),
    });
    return toItem(row!);
  });
}

/**
 * Locks the folder row. The year must be open unless `allowClosedYear` is set, which only archiving or restoring a
 * folder does (see updateFolder).
 */
async function lockFolder(tx: Tx, ctx: Ctx, id: string, allowClosedYear = false): Promise<Folder> {
  const row = await lockFolderRow(tx, ctx, id);
  if (!row) throw new AppError('NOT_FOUND', 'That folder does not exist.');
  if (!allowClosedYear) await requireYearOpen(tx, ctx, row.year);
  return row;
}

export async function updateFolder(db: Db, ctx: Ctx, id: string, input: UpdateFolderInput): Promise<FolderListItem> {
  return db.transaction(async (tx) => {
    // Lock order: the spelling and the name the new title claims come before the folder row (Plan 1b, Global Constraints).
    // A folder's year never changes, so it can be read before the row is locked.
    if (input.title !== undefined) {
      await lockVendorKey(tx, ctx, normalizeVendorName(input.title));
      const [unlocked] = await tx
        .select({ year: folders.year })
        .from(folders)
        .where(and(eq(folders.id, id), eq(folders.organizationId, ctx.orgId)));
      if (unlocked) {
        await lockSpelledVendorFolder(tx, ctx, unlocked.year, input.title);
        await lockFolderTitle(tx, ctx, unlocked.year, input.title);
      }
    }
    // Closed-year exception (spec 4.3, 4.4): a request that changes only `archived` works in a closed year, because
    // archiving or restoring changes nothing inside the folder. Any `title`, even one sent with `archived`, needs an open year.
    const before = await lockFolder(tx, ctx, id, input.title === undefined);
    let current = before;
    if (input.title !== undefined && input.title !== before.title) {
      const taken = await sameTitle(tx, ctx, before.year, input.title, id);
      const archived = taken.find((f) => f.archivedAt !== null);
      if (archived && taken.every((f) => f.archivedAt !== null)) {
        throw new AppError(
          'VALIDATION',
          `An archived folder in ${before.year} is already called "${archived.title}". Bring it back from Show archived folders, or choose another name.`,
        );
      }
      if (taken.length > 0) throw titleTaken(input.title, before.year);
      // The new title also counts as a spelling of the vendor; the old one stays valid as the vendor's name.
      // A hand-made folder may not take the name of a vendor that already has its folder that year.
      const alias = before.vendorId ? await addVendorAlias(tx, ctx, before.vendorId, input.title) : null;
      const vendorFolder = before.vendorId ? undefined : await vendorFolderFor(tx, ctx, before.year, input.title);
      if (vendorFolder) {
        const { vendor, folder } = vendorFolder;
        throw new AppError(
          'VALIDATION',
          folder.archivedAt === null
            ? `${vendor.name} already has a folder in ${before.year}. Use that folder instead.`
            : `${vendor.name} already has a folder in ${before.year}, "${folder.title}", and it is archived. Bring it back from Show archived folders, or choose another name.`,
        );
      }
      const [after] = await tx
        .update(folders)
        .set({ title: input.title })
        .where(and(eq(folders.id, id), eq(folders.organizationId, ctx.orgId)))
        .returning();
      await recordAudit(tx, ctx, {
        action: 'folder.rename',
        vendorId: before.vendorId,
        entityType: 'folder',
        entityId: id,
        summary: `${ctx.user.name} renamed the folder ${before.title} to ${after!.title}`,
        before: auditView(current),
        after: alias ? { ...auditView(after!), alias } : auditView(after!),
      });
      current = after!;
    }
    if (input.archived !== undefined && input.archived !== (current.archivedAt !== null)) {
      const [after] = await tx
        .update(folders)
        .set({ archivedAt: input.archived ? new Date() : null })
        .where(and(eq(folders.id, id), eq(folders.organizationId, ctx.orgId)))
        .returning();
      await recordAudit(tx, ctx, {
        action: input.archived ? 'folder.archive' : 'folder.restore',
        vendorId: before.vendorId,
        entityType: 'folder',
        entityId: id,
        summary: `${ctx.user.name} ${input.archived ? 'archived' : 'restored'} the folder ${current.title}`,
        before: auditView(current),
        after: auditView(after!),
      });
      current = after!;
    }
    return toItem(current);
  });
}

export async function deleteFolder(db: Db, ctx: Ctx, id: string): Promise<void> {
  if (ctx.user.role !== 'admin') throw new AppError('FORBIDDEN', 'Only an admin can permanently delete a folder.');
  await db.transaction(async (tx) => {
    const before = await lockFolder(tx, ctx, id);
    if (!(await isFolderEmpty(tx, ctx, id))) {
      throw new AppError(
        'FOLDER_NOT_EMPTY',
        'This folder has documents in it, or items in the Trash that came from it. Archive it instead.',
      );
    }
    await tx.delete(folders).where(and(eq(folders.id, id), eq(folders.organizationId, ctx.orgId)));
    await recordAudit(tx, ctx, {
      action: 'folder.delete',
      vendorId: before.vendorId,
      entityType: 'folder',
      entityId: id,
      summary: `${ctx.user.name} permanently deleted the folder ${before.title} (${before.year})`,
      before: auditView(before),
    });
  });
}
