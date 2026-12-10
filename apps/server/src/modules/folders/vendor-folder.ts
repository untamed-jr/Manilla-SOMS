import { and, eq, isNull, sql } from 'drizzle-orm';
import { FOLDER_ARCHIVED_MESSAGE, folderNotFoundMessage, naturalCompare, normalizeVendorName, type FolderChoice } from '@manila/shared';
import type { Tx } from '../../db/client.ts';
import { folders, vendorAliases, vendors } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';
import type { Vendor } from './vendors.ts';
import { ensureYear, requireYearOpen } from './years.ts';

export type { FolderChoice };
export type Folder = typeof folders.$inferSelect;

/** What the audit trail keeps about a folder. */
export function folderAuditView(f: Folder) {
  return { title: f.title, year: f.year, vendorId: f.vendorId, archived: f.archivedAt !== null };
}

/** One filing at a time per vendor and year, so two answers to the folder question cannot make two folders. */
export async function lockVendorFolder(tx: Tx, ctx: Ctx, vendorId: string, year: number): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`vendor-folder:${ctx.orgId}:${vendorId}:${year}`}))`);
}

/**
 * One claim on a folder name in a year at a time (a name is used once a year, spec 4.3), so a new folder and a
 * renamed one, or "Create the folder" and "+ New folder", cannot both take it. Taken before any folder row is locked.
 */
export async function lockFolderTitle(tx: Tx, ctx: Ctx, year: number, title: string): Promise<void> {
  // Lower-cased by the database, exactly as the name checks compare titles (lower(title) = lower($1)), so two names the
  // checks treat as one always take the same lock.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`folder-title:${ctx.orgId}:${year}:`} || lower(${title})))`);
}

/** Locks a folder row of this organization for the rest of the transaction, or returns undefined. */
export async function lockFolderRow(tx: Tx, ctx: Ctx, id: string): Promise<Folder | undefined> {
  const [row] = await tx
    .select()
    .from(folders)
    .where(and(eq(folders.id, id), eq(folders.organizationId, ctx.orgId)))
    .for('update');
  return row;
}

/**
 * The archived-folder rule (spec 4.3): something is about to land in `folder`. If it is archived, ask (FOLDER_ARCHIVED)
 * unless the request answered yes, then bring it back and record folder.restore. Not archived: nothing changes.
 * The caller has locked the row and checked that its year is open.
 */
export async function bringBackIfArchived(tx: Tx, ctx: Ctx, folder: Folder, confirmUnarchive: boolean | undefined): Promise<Folder> {
  if (folder.archivedAt === null) return folder;
  if (!confirmUnarchive) {
    throw new AppError('FOLDER_ARCHIVED', FOLDER_ARCHIVED_MESSAGE, { folderId: folder.id, title: folder.title, year: folder.year });
  }
  const [after] = await tx
    .update(folders)
    .set({ archivedAt: null })
    .where(and(eq(folders.id, folder.id), eq(folders.organizationId, ctx.orgId)))
    .returning();
  await recordAudit(tx, ctx, {
    action: 'folder.restore',
    vendorId: after!.vendorId,
    entityType: 'folder',
    entityId: folder.id,
    summary: `${ctx.user.name} brought back the folder ${folder.title} (${folder.year}) from the archive`,
    before: folderAuditView(folder),
    after: folderAuditView(after!),
  });
  return after!;
}

/** Links a hand-made folder the person chose to the vendor, recorded as folder.adopt. */
async function adopt(tx: Tx, ctx: Ctx, folder: Folder, vendor: Vendor): Promise<Folder> {
  if (folder.vendorId === vendor.id) return folder;
  const [after] = await tx
    .update(folders)
    .set({ vendorId: vendor.id })
    .where(and(eq(folders.id, folder.id), eq(folders.organizationId, ctx.orgId), isNull(folders.vendorId)))
    .returning();
  if (!after) throw new AppError('VALIDATION', 'That folder belongs to another vendor. Choose another folder.');
  await recordAudit(tx, ctx, {
    action: 'folder.adopt',
    vendorId: vendor.id,
    entityType: 'folder',
    entityId: folder.id,
    summary: `${ctx.user.name} linked the folder ${folder.title} (${folder.year}) to the vendor ${vendor.name}`,
    before: folderAuditView(folder),
    after: folderAuditView(after),
  });
  return after;
}

/** That year's hand-made folders whose title is a spelling of the vendor (its name or an alias), archived ones included. */
async function handMadeCandidates(tx: Tx, ctx: Ctx, vendor: Vendor, year: number) {
  const keys = new Set([vendor.nameKey]);
  const aliases = await tx
    .select({ k: vendorAliases.aliasKey })
    .from(vendorAliases)
    .where(and(eq(vendorAliases.organizationId, ctx.orgId), eq(vendorAliases.vendorId, vendor.id)));
  for (const a of aliases) keys.add(a.k);
  const handMade = await tx
    .select()
    .from(folders)
    .where(and(eq(folders.organizationId, ctx.orgId), eq(folders.year, year), isNull(folders.vendorId)));
  return handMade
    .filter((f) => keys.has(normalizeVendorName(f.title)))
    .sort((a, b) => naturalCompare(a.title, b.title) || a.id.localeCompare(b.id))
    .map((f) => ({ id: f.id, title: f.title, archived: f.archivedAt !== null }));
}

/** The folder the person chose with "Use an existing folder", checked again in full and then brought back and linked. */
async function useChosenFolder(
  tx: Tx,
  ctx: Ctx,
  vendor: Vendor,
  year: number,
  own: Folder | undefined,
  choice: FolderChoice,
): Promise<Folder> {
  // Refused before the chosen row is locked: the vendor's own row is already held, and taking a second folder row here
  // could wait on another request doing the same the other way round (vendor A with B's folder, vendor B with A's).
  if (own && own.id !== choice.useFolderId) {
    throw new AppError('VALIDATION', `${vendor.name} already has a folder in ${year}. Use that folder instead.`);
  }
  const chosen = await lockFolderRow(tx, ctx, choice.useFolderId!);
  if (!chosen) throw new AppError('VALIDATION', 'That folder could not be found. Choose another folder.');
  if (chosen.year !== year) throw new AppError('VALIDATION', `That folder is in ${chosen.year}. Choose a folder in ${year}.`);
  if (chosen.vendorId !== null && chosen.vendorId !== vendor.id) {
    throw new AppError('VALIDATION', 'That folder belongs to another vendor. Choose another folder.');
  }
  return adopt(tx, ctx, await bringBackIfArchived(tx, ctx, chosen, choice.confirmUnarchive), vendor);
}

/** "Create the folder": a new folder named after the vendor, unless that name is already taken in the year. */
async function createVendorFolder(tx: Tx, ctx: Ctx, vendor: Vendor, year: number, choice: FolderChoice): Promise<Folder> {
  // A folder name is used once a year, archived folders included (spec 4.3). No folder row is locked yet here.
  await lockFolderTitle(tx, ctx, year, vendor.name);
  const sameName = await tx
    .select()
    .from(folders)
    .where(and(eq(folders.organizationId, ctx.orgId), eq(folders.year, year), sql`lower(${folders.title}) = lower(${vendor.name})`))
    .orderBy(folders.createdAt, folders.id)
    .for('update');
  // Another vendor's folder with this name is never offered or taken: the person renames it first.
  const othersFolder = sameName.find((f) => f.vendorId !== null);
  if (othersFolder) {
    const [owner] = await tx
      .select({ name: vendors.name })
      .from(vendors)
      .where(and(eq(vendors.id, othersFolder.vendorId!), eq(vendors.organizationId, ctx.orgId)));
    const which = othersFolder.archivedAt === null ? 'The folder' : 'The archived folder';
    throw new AppError(
      'VALIDATION',
      `${which} "${othersFolder.title}" in ${year} belongs to ${owner?.name ?? 'another vendor'}. Rename that folder first, then try again.`,
    );
  }
  // A hand-made folder with this name is offered under "Use an existing folder" (it matches the vendor's spelling).
  if (sameName.some((f) => f.archivedAt === null)) {
    throw new AppError('VALIDATION', `A folder called "${vendor.name}" already exists in ${year}. Choose Use an existing folder.`);
  }
  const [archived] = sameName;
  // An archived hand-made folder with the vendor's name: "Bring it back?", and on yes it becomes the vendor's folder.
  if (archived) return adopt(tx, ctx, await bringBackIfArchived(tx, ctx, archived, choice.confirmUnarchive), vendor);

  const [created] = await tx
    .insert(folders)
    .values({ organizationId: ctx.orgId, year, title: vendor.name, vendorId: vendor.id })
    .onConflictDoNothing()
    .returning();
  if (!created) throw new AppError('VALIDATION', 'That folder could not be saved. Please try again.');
  await recordAudit(tx, ctx, {
    action: 'folder.create',
    vendorId: vendor.id,
    entityType: 'folder',
    entityId: created.id,
    summary: `${ctx.user.name} created the folder ${created.title} for ${year}`,
    after: folderAuditView(created),
  });
  return created;
}

/**
 * The vendor's folder for `year`, for anything about to be filed there (spec 5.7). It never makes, links or brings back
 * a folder without the matching answer in `choice`:
 * - `useFolderId`: that folder, checked again (this organization, this year, no other vendor's, and not a second folder
 *   for this vendor), brought back on `confirmUnarchive` and linked to the vendor;
 * - the vendor's own folder: brought back on `confirmUnarchive` when archived;
 * - none: FOLDER_NOT_FOUND with the matching hand-made folders, or a new folder on `confirmCreateFolder`.
 * The year's drawer is the only thing made without asking. Lock order: the vendor-folder advisory lock, then the
 * vendor's own folder row when it has one. When it has none, no folder row is held yet, so making a folder takes the
 * folder-name lock next and only then locks folder rows (the chosen folder, or folders with the vendor's name).
 */
export async function resolveVendorFolder(tx: Tx, ctx: Ctx, vendorId: string, year: number, choice: FolderChoice): Promise<Folder> {
  await ensureYear(tx, ctx, year);
  await requireYearOpen(tx, ctx, year);
  const [vendor] = await tx
    .select()
    .from(vendors)
    .where(and(eq(vendors.id, vendorId), eq(vendors.organizationId, ctx.orgId)));
  if (!vendor) throw new AppError('NOT_FOUND', 'That vendor does not exist.');
  await lockVendorFolder(tx, ctx, vendor.id, year);
  // Looked up after the lock, so a folder made between the question and the answer is used instead of a second one.
  const [own] = await tx
    .select()
    .from(folders)
    .where(and(eq(folders.organizationId, ctx.orgId), eq(folders.year, year), eq(folders.vendorId, vendor.id)))
    .for('update');

  if (choice.useFolderId) return useChosenFolder(tx, ctx, vendor, year, own, choice);
  if (own) return bringBackIfArchived(tx, ctx, own, choice.confirmUnarchive);
  if (!choice.confirmCreateFolder) {
    throw new AppError('FOLDER_NOT_FOUND', folderNotFoundMessage(vendor.name, year), {
      vendorId: vendor.id,
      vendorName: vendor.name,
      year,
      handMadeCandidates: await handMadeCandidates(tx, ctx, vendor, year),
    });
  }
  return createVendorFolder(tx, ctx, vendor, year, choice);
}
