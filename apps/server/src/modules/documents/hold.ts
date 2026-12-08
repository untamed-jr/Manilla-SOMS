import { and, eq } from 'drizzle-orm';
import type { ClearHoldInput, DocumentDto, SetHoldInput } from '@manila/shared';
import type { Tx } from '../../db/client.ts';
import { documents } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';
import { auditView, describe, loadDto, requireFiler } from './service.ts';

export const ON_HOLD_MESSAGE = 'This bill is on hold (DO NOT PAY). Clear the hold first.';

/** Every hold column empty: a bill with no hold, or one whose hold has ended (cleared, or filed directly). */
export const NO_HOLD = { holdAskedBy: null, holdNotes: null, holdBy: null, holdByName: null, holdAt: null } as const;

/** For tests only: runs right after the bill row is locked. */
export const testHooks: { afterLock?: ((tx: Tx) => Promise<void>) | undefined } = {};

/**
 * Locks the bill row; it must be an invoice or credit memo waiting in Open Bills, like File directly asks. A held bill in
 * the Trash keeps its hold but it can be neither set nor cleared there.
 */
async function lockOpenBill(tx: Tx, ctx: Ctx, id: string) {
  const [row] = await tx
    .select()
    .from(documents)
    .where(and(eq(documents.id, id), eq(documents.organizationId, ctx.orgId)))
    .for('update');
  await testHooks.afterLock?.(tx);
  if (!row) throw new AppError('NOT_FOUND', 'That document could not be found.');
  if ((row.type !== 'invoice' && row.type !== 'credit_memo') || row.location !== 'open_bills') {
    throw new AppError('INVOICE_NOT_OPEN', 'This is no longer an invoice or credit memo waiting in Open Bills. Refresh and try again.', {
      invoiceIds: [id],
    });
  }
  return row;
}

/**
 * Marks a bill DO NOT PAY (amendment of November 17, 2026). Admins and filers. Locking the row makes a hold and a bundle of
 * the same bill take turns: whichever comes second sees the first one's change and is refused.
 */
export async function setHold(tx: Tx, ctx: Ctx, id: string, input: SetHoldInput): Promise<{ document: DocumentDto }> {
  requireFiler(ctx);
  const row = await lockOpenBill(tx, ctx, id);
  if (row.holdAskedBy !== null) throw new AppError('BILL_ON_HOLD', 'This bill is already on hold (DO NOT PAY).');
  const before = await loadDto(tx, ctx, id);
  await tx
    .update(documents)
    .set({ holdAskedBy: input.askedBy, holdNotes: input.notes ?? null, holdBy: ctx.user.id, holdByName: ctx.user.name, holdAt: new Date() })
    .where(and(eq(documents.id, id), eq(documents.organizationId, ctx.orgId)));
  const after = await loadDto(tx, ctx, id);
  await recordAudit(tx, ctx, {
    action: 'document.hold_on',
    vendorId: after.vendorId,
    entityType: 'document',
    entityId: id,
    summary: `${ctx.user.name} marked ${describe(after)} DO NOT PAY, asked for by ${input.askedBy}`,
    before: auditView(before),
    after: auditView(after),
  });
  return { document: after };
}

/** Clears the hold with how it was settled, which is kept in the audit entry. The bill is a normal open bill again. */
export async function clearHold(tx: Tx, ctx: Ctx, id: string, input: ClearHoldInput): Promise<{ document: DocumentDto }> {
  requireFiler(ctx);
  const row = await lockOpenBill(tx, ctx, id);
  if (row.holdAskedBy === null) throw new AppError('VALIDATION', 'This bill is not on hold.');
  const before = await loadDto(tx, ctx, id);
  await tx
    .update(documents)
    .set(NO_HOLD)
    .where(and(eq(documents.id, id), eq(documents.organizationId, ctx.orgId)));
  const after = await loadDto(tx, ctx, id);
  await recordAudit(tx, ctx, {
    action: 'document.hold_off',
    vendorId: after.vendorId,
    entityType: 'document',
    entityId: id,
    summary: `${ctx.user.name} cleared the DO NOT PAY hold on ${describe(after)}: ${input.howSettled}`,
    before: auditView(before),
    after: { ...auditView(after), howSettled: input.howSettled },
  });
  return { document: after };
}
