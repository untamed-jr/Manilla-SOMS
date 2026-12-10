import { and, eq } from 'drizzle-orm';
import type { SetPermanentInput } from '@manila/shared';
import type { Tx } from '../../db/client.ts';
import { documents } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';
import { auditView, describe, loadDto, requireFiler } from './service.ts';

/**
 * Tags a document Permanent, or removes the tag (spec 5.1a). Admins and filers; only an other document; never one in
 * the Trash. Removing needs `confirmRemovePermanent: true`: the screen sends it only after asking twice, and the server
 * refuses a removal without it, whatever the screen did.
 *
 * This is one of the two changes a closed year still allows (spec 4.4, 11.4; the other is archiving a folder), so it
 * deliberately does NOT call requireYearOpen. It changes nothing else: the file, the details and the folder stay put.
 *
 * Removing records the current year in permanent_until_year, so the document stays visible in the years up to and
 * including this one (spec 5.1a); tagging again clears it. The entry is written in the same transaction.
 */
export async function setPermanent(
  tx: Tx,
  ctx: Ctx,
  id: string,
  input: SetPermanentInput,
): Promise<{ document: Awaited<ReturnType<typeof loadDto>> }> {
  requireFiler(ctx);
  if (!input.permanent && input.confirmRemovePermanent !== true) {
    throw new AppError('VALIDATION', 'Removing the Permanent tag needs both confirmations.');
  }
  const [row] = await tx
    .select()
    .from(documents)
    .where(and(eq(documents.id, id), eq(documents.organizationId, ctx.orgId)))
    .for('update');
  if (!row) throw new AppError('NOT_FOUND', 'That document could not be found.');
  if (row.location === 'trash') throw new AppError('VALIDATION', 'Restore this document from the Trash before changing it.');
  if (row.type !== 'misc') throw new AppError('VALIDATION', 'Only an other document can be marked Permanent.');
  const before = await loadDto(tx, ctx, id);
  if (row.permanent === input.permanent) return { document: before };

  // An instant, so reading its year is safe (a calendar date is never turned into a Date).
  const untilYear = input.permanent ? null : new Date().getFullYear();
  await tx
    .update(documents)
    .set({ permanent: input.permanent, permanentUntilYear: untilYear })
    .where(and(eq(documents.id, id), eq(documents.organizationId, ctx.orgId)));
  const after = await loadDto(tx, ctx, id);
  await recordAudit(tx, ctx, {
    action: input.permanent ? 'document.permanent_on' : 'document.permanent_off',
    vendorId: after.vendorId,
    entityType: 'document',
    entityId: id,
    summary: input.permanent
      ? `${ctx.user.name} marked ${describe(after)} Permanent`
      : `${ctx.user.name} removed the Permanent tag from ${describe(after)}`,
    before: { ...auditView(before), permanentUntilYear: row.permanentUntilYear },
    after: { ...auditView(after), permanentUntilYear: untilYear },
  });
  return { document: after };
}
