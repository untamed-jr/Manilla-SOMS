import { and, eq } from 'drizzle-orm';
import { noTotalMessage, type DocumentDto, type FileDirectlyInput } from '@manila/shared';
import type { Tx } from '../../db/client.ts';
import { documents } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';
import { requireYearOpen, resolveVendorFolder } from '../folders/service.ts';
import { NO_HOLD } from './hold.ts';
import { reasonColumns, reasonInWords, requireNoPaymentAnswers } from './no-payment.ts';
import { auditView, describe, loadDto, requireFiler } from './service.ts';

/**
 * One-click File directly of a bill or credit memo waiting in Open Bills (spec 4.1, 5.5): into the vendor's folder for the
 * year of its date, marked No payment. Asks, in order, about filing away a dollar amount, then about the folder.
 * A held bill (DO NOT PAY) first needs how the hold was settled, like Clear hold; the hold then ends here and the audit
 * entry says so. `howSettled` is ignored for a bill that is not held (a screen may still show a hold cleared meanwhile).
 * Lock order: the document row, then the vendor-folder lock and folder rows (inside resolveVendorFolder).
 */
export async function fileDirectly(
  tx: Tx,
  ctx: Ctx,
  id: string,
  input: FileDirectlyInput,
): Promise<{ document: DocumentDto; folder: { id: string; title: string; year: number } }> {
  requireFiler(ctx);
  const [row] = await tx
    .select()
    .from(documents)
    .where(and(eq(documents.id, id), eq(documents.organizationId, ctx.orgId)))
    .for('update');
  if (!row) throw new AppError('NOT_FOUND', 'That document could not be found.');
  if ((row.type !== 'invoice' && row.type !== 'credit_memo') || row.location !== 'open_bills') {
    throw new AppError(
      'INVOICE_NOT_OPEN',
      'Only an invoice or credit memo waiting in Open Bills can be filed directly. Refresh and try again.',
      {
        invoiceIds: [id],
      },
    );
  }
  const before = await loadDto(tx, ctx, id);
  // Rows made before totals were required: a missing amount is never taken as $0.00.
  if (row.totalCents === null) throw new AppError('VALIDATION', noTotalMessage({ ...row, vendorName: before.vendorName }));
  if (row.docDate === null || row.vendorId === null) {
    throw new AppError('VALIDATION', 'This bill needs its vendor and date before it can be filed. Add them with Edit details.');
  }
  // The year is read from the text; a calendar date never becomes a Date.
  const year = Number(row.docDate.slice(0, 4));
  await requireYearOpen(tx, ctx, year);
  const howSettled = row.holdAskedBy !== null ? input.howSettled : undefined;
  if (row.holdAskedBy !== null && howSettled === undefined) {
    throw new AppError('VALIDATION', 'This bill is on hold (DO NOT PAY). Say how the hold was settled before filing it.');
  }
  const reason = requireNoPaymentAnswers(row.type, row.totalCents, input);
  const folder = await resolveVendorFolder(tx, ctx, row.vendorId, year, input);

  await tx
    .update(documents)
    .set({ location: 'folder', folderId: folder.id, noPayment: true, ...reasonColumns(reason), ...NO_HOLD })
    .where(and(eq(documents.id, id), eq(documents.organizationId, ctx.orgId)));
  const after = await loadDto(tx, ctx, id);
  await recordAudit(tx, ctx, {
    action: 'document.file_directly',
    vendorId: after.vendorId,
    entityType: 'document',
    entityId: id,
    summary:
      `${ctx.user.name} filed ${describe(after)} directly, no payment${reasonInWords(reason)}` +
      (howSettled === undefined ? '' : `. The DO NOT PAY hold asked for by ${row.holdAskedBy} ended: ${howSettled}`),
    before: auditView(before),
    after: howSettled === undefined ? auditView(after) : { ...auditView(after), howSettled },
  });
  return { document: after, folder: { id: folder.id, title: folder.title, year } };
}
