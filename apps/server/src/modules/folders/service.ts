import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FolderDetail, FolderListItem } from '@manila/shared';
import type { Db, Tx } from '../../db/client.ts';
import { bundles, documents, folders, vendors } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';
import { ensureYear, requireYearOpen } from './years.ts';

// The rest of the app imports vendors, years and folders from this one file.
export { resolveVendor, type Vendor } from './vendors.ts';
export { ensureYear, listYears, requireYearOpen, type YearSummary } from './years.ts';

export type Folder = typeof folders.$inferSelect;

const yearSchema = z.number().int().min(1900).max(2200);
const titleSchema = z.string().trim().min(1, 'A folder needs a title.').max(200);

export const yearParams = z.object({ year: z.coerce.number().pipe(yearSchema) });
export const listFoldersQuery = z.object({
  q: z.string().trim().max(200).optional(),
  letter: z.string().trim().length(1).optional(),
  archived: z.enum(['true', 'false']).default('false'),
});
export const createFolderInput = z.object({ year: yearSchema, title: titleSchema });
export const updateFolderInput = z
  .object({ title: titleSchema.optional(), archived: z.boolean().optional() })
  .refine((v) => v.title !== undefined || v.archived !== undefined, { message: 'Nothing to change.' });
export type CreateFolderInput = z.infer<typeof createFolderInput>;
export type UpdateFolderInput = z.infer<typeof updateFolderInput>;

export type { FolderDetail, FolderListItem };

const collator = new Intl.Collator('en', { sensitivity: 'base' });


/**
 * The vendor's folder for that year, made if needed (and the year with it). A new folder cannot be made in a closed year.
 * Intentionally skips the duplicate-title check: a vendor folder and a custom folder may share a title.
 */
export async function ensureVendorFolder(tx: Tx, ctx: Ctx, vendorId: string, year: number): Promise<Folder> {
  await ensureYear(tx, ctx, year);
  const find = async () => {
    const [row] = await tx
      .select()
      .from(folders)
      .where(and(eq(folders.organizationId, ctx.orgId), eq(folders.year, year), eq(folders.vendorId, vendorId)));
    return row;
  };
  const existing = await find();
  if (existing) return existing;
  await requireYearOpen(tx, ctx, year);
  const [vendor] = await tx
    .select()
    .from(vendors)
    .where(and(eq(vendors.id, vendorId), eq(vendors.organizationId, ctx.orgId)));
  if (!vendor) throw new AppError('NOT_FOUND', 'That vendor does not exist.');
  const [created] = await tx
    .insert(folders)
    .values({ organizationId: ctx.orgId, year, title: vendor.name, vendorId })
    .onConflictDoNothing()
    .returning();
  if (created) {
    await recordAudit(tx, ctx, {
      action: 'folder.create',
      vendorId: created.vendorId,
      entityType: 'folder',
      entityId: created.id,
      summary: `${ctx.user.name} created the folder ${created.title} for ${year}`,
      after: auditView(created),
    });
    return created;
  }
  const winner = await find();
  if (!winner) throw new AppError('VALIDATION', 'That folder could not be saved. Please try again.');
  return winner;
}

/** False if any document or bundle references the folder, including Trash items that came from it. */
// The trashed_from scan is unindexed on purpose: it is a single delete-time lookup at this size.
export async function isFolderEmpty(tx: Tx, folderId: string): Promise<boolean> {
  const [doc] = await tx
    .select({ id: documents.id })
    .from(documents)
    .where(sql`${documents.folderId} = ${folderId} or ${documents.trashedFrom}->>'folderId' = ${folderId}`)
    .limit(1);
  if (doc) return false;
  const [bundle] = await tx.select({ id: bundles.id }).from(bundles).where(eq(bundles.folderId, folderId)).limit(1);
  return !bundle;
}

function auditView(f: Folder) {
  return { title: f.title, year: f.year, vendorId: f.vendorId, archived: f.archivedAt !== null };
}

type FolderStats = { itemCount: number; lastFiledOn: string | null };

/** What each folder holds: bundles plus directly filed documents, and the newest document date. */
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
    .where(
      and(
        eq(documents.organizationId, ctx.orgId),
        inArray(documents.location, ['folder', 'bundle']),
        inArray(folderOf, ids),
      ),
    )
    .groupBy(folderOf);
  const bundleStats = await db
    .select({ folderId: bundles.folderId, n: sql<number>`count(*)::int` })
    .from(bundles)
    .where(and(eq(bundles.organizationId, ctx.orgId), inArray(bundles.folderId, ids)))
    .groupBy(bundles.folderId);
  const docById = new Map(docStats.map((d) => [d.folderId, d]));
  const bundleById = new Map(bundleStats.map((b) => [b.folderId, b.n]));
  return new Map(
    ids.map((id) => [id, { itemCount: (docById.get(id)?.direct ?? 0) + (bundleById.get(id) ?? 0), lastFiledOn: docById.get(id)?.lastFiledOn ?? null }]),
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

export async function listFolders(
  db: Db,
  ctx: Ctx,
  year: number,
  filter: z.infer<typeof listFoldersQuery>,
): Promise<FolderListItem[]> {
  const conditions = [eq(folders.organizationId, ctx.orgId), eq(folders.year, year)];
  conditions.push(filter.archived === 'true' ? sql`${folders.archivedAt} is not null` : isNull(folders.archivedAt));
  if (filter.q) conditions.push(sql`position(${filter.q.toLowerCase()} in lower(${folders.title})) > 0`);
  if (filter.letter) conditions.push(sql`lower(left(${folders.title}, 1)) = ${filter.letter.toLowerCase()}`);
  const rows = await db.select().from(folders).where(and(...conditions));
  if (rows.length === 0) return [];
  const stats = await folderStats(db, ctx, rows.map((r) => r.id));

  return rows
    .map((r) => toItem(r, stats.get(r.id)?.itemCount ?? 0, stats.get(r.id)?.lastFiledOn ?? null))
    .sort((a, b) => collator.compare(a.title, b.title) || a.id.localeCompare(b.id));
}

async function assertTitleFree(tx: Tx, ctx: Ctx, year: number, title: string, exceptId?: string): Promise<void> {
  const rows = await tx
    .select({ id: folders.id })
    .from(folders)
    .where(and(eq(folders.organizationId, ctx.orgId), eq(folders.year, year), sql`lower(${folders.title}) = ${title.toLowerCase()}`));
  if (rows.some((r) => r.id !== exceptId)) {
    throw new AppError('VALIDATION', `A folder called "${title}" already exists in ${year}.`);
  }
}

function toItem(f: Folder, itemCount = 0, lastFiledOn: string | null = null): FolderListItem {
  return { id: f.id, title: f.title, vendorId: f.vendorId, itemCount, lastFiledOn, archived: f.archivedAt !== null };
}

export async function createFolder(db: Db, ctx: Ctx, input: CreateFolderInput): Promise<FolderListItem> {
  return db.transaction(async (tx) => {
    await ensureYear(tx, ctx, input.year);
    await requireYearOpen(tx, ctx, input.year);
    await assertTitleFree(tx, ctx, input.year, input.title);
    const [row] = await tx
      .insert(folders)
      .values({ organizationId: ctx.orgId, year: input.year, title: input.title })
      .returning();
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

async function lockFolder(tx: Tx, ctx: Ctx, id: string): Promise<Folder> {
  const [row] = await tx
    .select()
    .from(folders)
    .where(and(eq(folders.id, id), eq(folders.organizationId, ctx.orgId)))
    .for('update');
  if (!row) throw new AppError('NOT_FOUND', 'That folder does not exist.');
  await requireYearOpen(tx, ctx, row.year);
  return row;
}

export async function updateFolder(db: Db, ctx: Ctx, id: string, input: UpdateFolderInput): Promise<FolderListItem> {
  return db.transaction(async (tx) => {
    const before = await lockFolder(tx, ctx, id);
    let current = before;
    if (input.title !== undefined && input.title !== before.title) {
      await assertTitleFree(tx, ctx, before.year, input.title, id);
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
        after: auditView(after!),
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
    if (!(await isFolderEmpty(tx, id))) {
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
