import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { calendarDate, type DocumentDto, type FolderChoice } from '@manila/shared';
import type { Db, Tx } from '../../db/client.ts';
import { documents, folders, users, vendors } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';
import { NO_HOLD } from '../documents/hold.ts';
import { auditView, describe, loadDto, requireFiler, toDto } from '../documents/service.ts';
import { lockContent } from '../files/lock.ts';
import { deleteFile } from '../files/store.ts';
import { bringBackIfArchived, lockFolderRow, requireYearOpen, resolveVendorFolder } from '../folders/service.ts';
import { getSetting } from '../settings/service.ts';

export const TRASH_PROMPT_KEY = 'trash_prompt_last_answered';
/** The admin is asked again once this many days have passed since the last answer. */
export const PROMPT_AFTER_DAYS = 90;

export type TrashItem = DocumentDto & { trashedAt: string | null; trashedBy: string | null; trashedByName: string | null };

/**
 * What the Trash remembers about where a document came from, kept inside `documents.trashed_from`.
 * `folderId` stays at the top level because the folder module's "is this folder empty" check reads it.
 * Entries written before `folderYear`, `trashedAt` or `trashedBy` existed are still understood.
 */
const trashedFromSchema = z.object({
  location: z.enum(['open_bills', 'unattached', 'folder']),
  folderId: z.uuid().nullable().default(null),
  folderYear: z.number().int().nullable().optional(),
  trashedAt: z.string().optional(),
  trashedBy: z.string().optional(),
});
type TrashedFrom = z.infer<typeof trashedFromSchema>;

function requireAdmin(ctx: Ctx): void {
  if (ctx.user.role !== 'admin') throw new AppError('FORBIDDEN', 'Only an admin can delete from the Trash for good.');
}

/** Today as YYYY-MM-DD on the server's clock. The only place the Trash reads the clock for a calendar day. */
export function todayString(): string {
  const now = new Date();
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** A running day count for a YYYY-MM-DD string, by arithmetic only (no Date), so two days can be subtracted. */
export function dayNumber(s: string): number {
  const y = Number(s.slice(0, 4));
  const m = Number(s.slice(5, 7));
  const d = Number(s.slice(8, 10));
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe;
}

async function lockDocument(tx: Tx, ctx: Ctx, id: string, inTrash: boolean) {
  const [row] = await tx
    .select()
    .from(documents)
    .where(and(eq(documents.id, id), eq(documents.organizationId, ctx.orgId), inTrash ? eq(documents.location, 'trash') : undefined))
    .for('update');
  if (!row) {
    throw new AppError('NOT_FOUND', inTrash ? 'That item is not in the Trash.' : 'That document could not be found.');
  }
  return row;
}

/**
 * Moves a document to the Trash. Allowed from Open Bills, unattached receipts and folders. A document in a bundle
 * must be unfiled first, and one in a closed year cannot be touched (spec 11.4). A DO NOT PAY hold ends here and is not
 * brought back by Restore; the audit entry's `before` shows it.
 */
export async function moveToTrash(tx: Tx, ctx: Ctx, documentId: string): Promise<DocumentDto> {
  requireFiler(ctx);
  const row = await lockDocument(tx, ctx, documentId, false);
  if (row.location === 'trash') throw new AppError('VALIDATION', 'That document is already in the Trash.');
  if (row.location === 'bundle') {
    throw new AppError('VALIDATION', 'This document is part of a bundle. Unfile the bundle first, then move it to the Trash.');
  }
  let folderYear: number | null = null;
  if (row.location === 'folder' && row.folderId) {
    const [folder] = await tx
      .select({ year: folders.year })
      .from(folders)
      .where(and(eq(folders.id, row.folderId), eq(folders.organizationId, ctx.orgId)))
      .for('share');
    folderYear = folder?.year ?? null;
    if (folderYear !== null) await requireYearOpen(tx, ctx, folderYear);
  }

  const before = await loadDto(tx, ctx, documentId);
  const from: TrashedFrom = {
    location: row.location,
    folderId: row.location === 'folder' ? row.folderId : null,
    folderYear,
    trashedAt: new Date().toISOString(),
    trashedBy: ctx.user.id,
  };
  await tx
    .update(documents)
    .set({ location: 'trash', folderId: null, trashedFrom: from, ...NO_HOLD })
    .where(and(eq(documents.id, documentId), eq(documents.organizationId, ctx.orgId)));
  const after = await loadDto(tx, ctx, documentId);
  await recordAudit(tx, ctx, {
    action: 'trash.move',
    vendorId: after.vendorId,
    entityType: 'document',
    entityId: documentId,
    summary: `${ctx.user.name} moved ${describe(before)} to the Trash`,
    before: auditView(before),
    after: auditView(after),
  });
  return after;
}

/**
 * Puts a document back where it came from. If that folder has since been archived it asks first (FOLDER_ARCHIVED); if it
 * was deleted the document goes to the vendor's folder for the year it was filed in, asking first if there is none
 * (spec 5.6, 5.7). No duplicate-invoice check is made here: the person is undoing a mistake, so an invoice
 * number that now matches another open invoice is allowed (the Open Bills list shows both).
 * Lock order: the document row, then the folder (or the vendor-folder lock and folder rows).
 */
export async function restoreFromTrash(tx: Tx, ctx: Ctx, id: string, choice: FolderChoice = {}): Promise<DocumentDto> {
  requireFiler(ctx);
  const row = await lockDocument(tx, ctx, id, true);
  const parsed = trashedFromSchema.safeParse(row.trashedFrom);
  if (!parsed.success) {
    throw new AppError('VALIDATION', 'Manila does not know where this document came from, so it cannot be restored.');
  }
  const from = parsed.data;

  let folderId: string | null = null;
  if (from.location === 'folder') {
    // Locked for update, not share: bringing the folder back changes it, and two restores must not both wait to upgrade.
    const folder = from.folderId ? await lockFolderRow(tx, ctx, from.folderId) : undefined;
    if (folder) {
      await requireYearOpen(tx, ctx, folder.year);
      folderId = (await bringBackIfArchived(tx, ctx, folder, choice.confirmUnarchive)).id;
    } else {
      const docYear = row.docDate ? Number(row.docDate.slice(0, 4)) : null;
      const year = from.folderYear ?? docYear;
      if (!row.vendorId || year === null) {
        throw new AppError(
          'VALIDATION',
          'The folder this came from no longer exists, and this document has no vendor to find another folder by. It cannot be restored.',
        );
      }
      await requireYearOpen(tx, ctx, year);
      folderId = (await resolveVendorFolder(tx, ctx, row.vendorId, year, choice)).id;
    }
  }

  const before = await loadDto(tx, ctx, id);
  await tx
    .update(documents)
    .set({ location: from.location, folderId, trashedFrom: null })
    .where(and(eq(documents.id, id), eq(documents.organizationId, ctx.orgId)));
  const after = await loadDto(tx, ctx, id);
  await recordAudit(tx, ctx, {
    action: 'trash.restore',
    vendorId: after.vendorId,
    entityType: 'document',
    entityId: id,
    summary: `${ctx.user.name} restored ${describe(after)} from the Trash`,
    before: auditView(before),
    after: auditView(after),
  });
  return after;
}

/** Everything in the Trash, newest first, and whether the admin should be asked to clear it. */
export async function listTrash(
  db: Db,
  ctx: Ctx,
  today: string,
): Promise<{ items: TrashItem[]; promptToClear: boolean }> {
  requireFiler(ctx);
  const rows = await db
    .select({ d: documents, vendorName: vendors.name })
    .from(documents)
    .leftJoin(vendors, and(eq(vendors.id, documents.vendorId), eq(vendors.organizationId, ctx.orgId)))
    .where(and(eq(documents.organizationId, ctx.orgId), eq(documents.location, 'trash')))
    // ISO timestamps sort correctly as text.
    .orderBy(sql`${documents.trashedFrom}->>'trashedAt' desc nulls last`, documents.id);
  // Filers cannot list users, so the name of whoever trashed each item travels with it (this organization's users only).
  const names = new Map(
    (await db.select({ id: users.id, name: users.displayName }).from(users).where(eq(users.organizationId, ctx.orgId))).map((u) => [u.id, u.name]),
  );
  const items = rows.map(({ d, vendorName }) => {
    const from = trashedFromSchema.safeParse(d.trashedFrom);
    return {
      ...toDto(d, vendorName),
      trashedAt: from.success ? (from.data.trashedAt ?? null) : null,
      trashedBy: from.success ? (from.data.trashedBy ?? null) : null,
      trashedByName: from.success && from.data.trashedBy ? (names.get(from.data.trashedBy) ?? null) : null,
    };
  });

  let promptToClear = false;
  if (ctx.user.role === 'admin' && items.length > 0) {
    const stored = calendarDate.nullable().safeParse(await getSetting<unknown>(db, ctx, TRASH_PROMPT_KEY, null));
    const last = stored.success ? stored.data : null;
    promptToClear = last === null || dayNumber(today) - dayNumber(last) >= PROMPT_AFTER_DAYS;
  }
  return { items, promptToClear };
}

/**
 * Deletes one Trash item's row (admin only), in the caller's transaction. The stored file is NOT touched here:
 * call removeUnusedFiles with the returned fingerprints after the transaction has committed.
 */
export async function deleteFromTrash(tx: Tx, ctx: Ctx, id: string): Promise<{ sha256s: string[] }> {
  requireAdmin(ctx);
  const row = await lockDocument(tx, ctx, id, true);
  const before = await loadDto(tx, ctx, id);
  await tx.delete(documents).where(and(eq(documents.id, id), eq(documents.organizationId, ctx.orgId)));
  await recordAudit(tx, ctx, {
    action: 'trash.delete',
    vendorId: before.vendorId,
    entityType: 'document',
    entityId: id,
    summary: `${ctx.user.name} permanently deleted ${describe(before)}`,
    before: auditView(before),
  });
  // A part split from a PDF also releases its original, which goes once no other document uses it.
  return { sha256s: [row.sha256, ...(row.splitFromSha256 ? [row.splitFromSha256] : [])] };
}

const CHUNK = 500;

/**
 * Deletes every Trash row of this organization (admin only). Audit: one trash.delete per item plus one trash.empty summary with the count and ids.
 * Rows are locked in id order so two requests cannot wait on each other. Files are handled after commit, as above.
 */
export async function emptyTrash(tx: Tx, ctx: Ctx): Promise<{ count: number; sha256s: string[] }> {
  requireAdmin(ctx);
  const rows = await tx
    .select({ id: documents.id, sha256: documents.sha256, splitFrom: documents.splitFromSha256 })
    .from(documents)
    .where(and(eq(documents.organizationId, ctx.orgId), eq(documents.location, 'trash')))
    .orderBy(documents.id)
    .for('update');
  if (rows.length === 0) return { count: 0, sha256s: [] };
  const ids = rows.map((r) => r.id);
  // The trail names each item (and its vendor), as a single delete does, before the rows go.
  const dtos = [];
  for (const id of ids) dtos.push(await loadDto(tx, ctx, id));
  for (let i = 0; i < ids.length; i += CHUNK) {
    await tx
      .delete(documents)
      .where(and(eq(documents.organizationId, ctx.orgId), eq(documents.location, 'trash'), inArray(documents.id, ids.slice(i, i + CHUNK))));
  }
  for (const dto of dtos) {
    await recordAudit(tx, ctx, {
      action: 'trash.delete',
      vendorId: dto.vendorId,
      entityType: 'document',
      entityId: dto.id,
      summary: `${ctx.user.name} permanently deleted ${describe(dto)} (emptying the Trash)`,
      before: auditView(dto),
    });
  }
  await recordAudit(tx, ctx, {
    action: 'trash.empty',
    entityType: 'trash',
    entityId: ctx.orgId,
    summary: `${ctx.user.name} emptied the Trash (${ids.length} ${ids.length === 1 ? 'item' : 'items'})`,
    after: { count: ids.length, ids },
  });
  return { count: ids.length, sha256s: [...new Set(rows.flatMap((r) => (r.splitFrom ? [r.sha256, r.splitFrom] : [r.sha256])))] };
}

/**
 * Run AFTER the transaction that removed the rows has committed, never inside it. For each fingerprint, in sorted
 * order, a short transaction takes the content lock (see files/lock.ts), checks whether ANY document row in ANY
 * organization still has that content, as its own file or as the original it was split from, and only if none does
 * removes the file. Uploads take the same lock before
 * they check for or write the file, so a row can never be left without its file. A crash or a failed removal can
 * only leave an orphan file. Returns the fingerprints that could not be removed so the caller can log them.
 */
export async function removeUnusedFiles(db: Db, dataDir: string, sha256s: string[]): Promise<string[]> {
  const failed: string[] = [];
  for (const sha of [...new Set(sha256s)].sort()) {
    try {
      await db.transaction(async (tx) => {
        await lockContent(tx, sha);
        // Deliberately not filtered by organization: another organization may hold the same file.
        const [used] = await tx
          .select({ id: documents.id })
          .from(documents)
          .where(or(eq(documents.sha256, sha), eq(documents.splitFromSha256, sha)))
          .limit(1);
        if (!used) await deleteFile(dataDir, sha);
      });
    } catch {
      failed.push(sha);
    }
  }
  return failed;
}
