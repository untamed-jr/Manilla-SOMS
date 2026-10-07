import { and, eq, gte, isNotNull, lt, or, sql } from 'drizzle-orm';
import type { FolderItem } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { bundles, documents, folders, vendors } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { toDto } from '../documents/service.ts';
import { loadBundles } from './dto.ts';

/**
 * What a folder holds, newest first: its bundles (each as one item; their documents are not listed again), the
 * documents filed straight into it, and Permanent documents (or ones untagged in this year or later) from an
 * earlier year's folder with the same vendor or the same title. Everything here is filed in the Cabinet, so any
 * signed-in user, Viewers included, may see it.
 */
export async function listFolderItems(db: Db, ctx: Ctx, folderId: string): Promise<FolderItem[]> {
  const [folder] = await db
    .select()
    .from(folders)
    .where(and(eq(folders.id, folderId), eq(folders.organizationId, ctx.orgId)));
  if (!folder) throw new AppError('NOT_FOUND', 'That folder does not exist.');

  // Spec 5.1a: a Permanent document shows in every later year; once untagged, only up to the year the tag came off.
  const carriedTo = (year: number) =>
    or(eq(documents.permanent, true), and(isNotNull(documents.permanentUntilYear), gte(documents.permanentUntilYear, year)));
  const sameTitle = sql`lower(${folders.title}) = lower(${folder.title})`;
  const sameFolder = folder.vendorId ? or(eq(folders.vendorId, folder.vendorId), sameTitle) : sameTitle;
  const docs = await db
    .select({
      d: documents,
      vendorName: vendors.name,
      // A document without its own date sorts by the day it was added, in the database's time zone.
      createdOn: sql<string>`to_char(${documents.createdAt}, 'YYYY-MM-DD')`,
    })
    .from(documents)
    .innerJoin(folders, and(eq(folders.id, documents.folderId), eq(folders.organizationId, ctx.orgId)))
    .leftJoin(vendors, and(eq(vendors.id, documents.vendorId), eq(vendors.organizationId, ctx.orgId)))
    .where(
      and(
        eq(documents.organizationId, ctx.orgId),
        eq(documents.location, 'folder'),
        or(eq(documents.folderId, folderId), and(lt(folders.year, folder.year), sameFolder, carriedTo(folder.year))),
      ),
    );
  const heads = await db
    .select({ id: bundles.id, createdAt: bundles.createdAt })
    .from(bundles)
    .where(and(eq(bundles.organizationId, ctx.orgId), eq(bundles.folderId, folderId)));
  const created = new Map(heads.map((h) => [h.id, h.createdAt]));

  const entries: { item: FolderItem; createdAt: Date; id: string }[] = [
    ...(await loadBundles(db, ctx, heads.map((h) => h.id))).map((bundle) => ({
      item: { kind: 'bundle' as const, sortDate: bundle.receiptDate, bundle },
      createdAt: created.get(bundle.id)!,
      id: bundle.id,
    })),
    ...docs.map((r) => ({
      item: { kind: 'document' as const, sortDate: r.d.docDate ?? r.createdOn, document: toDto(r.d, r.vendorName) },
      createdAt: r.d.createdAt,
      id: r.d.id,
    })),
  ];
  // Newest first; YYYY-MM-DD text sorts as dates. Ties: most recently added first, then by id so the order is stable.
  const desc = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);
  return entries
    .sort((a, b) => desc(a.item.sortDate, b.item.sortDate) || b.createdAt.getTime() - a.createdAt.getTime() || desc(a.id, b.id))
    .map((e) => e.item);
}
