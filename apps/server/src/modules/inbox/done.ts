import { and, eq } from 'drizzle-orm';
import { EMAIL_MOVED_MESSAGE, type AttachmentsFiled, type EmailAfterFiling, type MailRef } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { mailItems } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { AppError } from '../../lib/errors.ts';
import { recordAudit } from '../audit/service.ts';
import { requireFiler } from '../documents/service.ts';
import type { MailConnector } from '../mail/connector.ts';
import {
  attachmentsFiled,
  decideMove,
  findMailItem,
  liveFilings,
  lockMailItem,
  moveTarget,
  owe,
  upsertMailItem,
  type OwedMove,
} from './mail-items.ts';
import { afterFiling, MOVE_AFTER_FILING_MS, runOwedMove } from './mover.ts';
import { mailboxDeadline, viaMailbox } from './service.ts';

/**
 * "Done with this email" (owner's answer 3): a person says the attachments not filed are not needed, so the email may
 * move. Recorded once, with its own audit entry. Manila moves an email only after a filing: with nothing filed this only
 * records it, and the next filing moves the email. Pressing it again changes nothing.
 */
export async function markEmailDone(
  db: Db,
  ctx: Ctx,
  mail: MailConnector,
  ref: MailRef,
): Promise<{ email: EmailAfterFiling; attachments: AttachmentsFiled }> {
  requireFiler(ctx);
  const left = mailboxDeadline();
  const m = await viaMailbox(() => mail.open(ref), left());
  if (!m) throw new AppError('NOT_FOUND', EMAIL_MOVED_MESSAGE);
  const target = await moveTarget(db, ctx, mail, m.ref, left);

  const { itemId, owed, counts } = await db.transaction(async (tx) => {
    await lockMailItem(tx, ctx, m.key);
    const known = await findMailItem(tx, ctx.orgId, m.key);
    if (known?.doneAt) {
      const live = await liveFilings(tx, ctx.orgId, known.id);
      return { itemId: known.id, owed: known.moveTo !== null, counts: attachmentsFiled(m.attachments, live) };
    }
    const item = await upsertMailItem(tx, ctx, m);
    const live = await liveFilings(tx, ctx.orgId, item.id);
    const counts = attachmentsFiled(m.attachments, live);
    const move = decideMove(item, live, true, target);
    await tx
      .update(mailItems)
      .set({ doneBy: ctx.user.id, doneAt: new Date() })
      .where(and(eq(mailItems.id, item.id), eq(mailItems.organizationId, ctx.orgId)));
    if (move) await owe(tx, ctx, item.id, move, item);
    await recordAudit(tx, ctx, {
      action: 'mail.done',
      entityType: 'mail_item',
      entityId: item.id,
      summary: doneSummary(ctx, item.sender, item.subject ?? '', counts, move),
      after: { from: item.sender, subject: item.subject, attachments: counts, move },
    });
    return { itemId: item.id, owed: move !== null, counts };
  });
  const moved = owed ? await runOwedMove(db, mail, ctx.orgId, itemId, { limitMs: MOVE_AFTER_FILING_MS }) : null;
  return { email: afterFiling(moved), attachments: counts };
}

function doneSummary(ctx: Ctx, sender: string, subject: string, counts: AttachmentsFiled, move: OwedMove | null): string {
  const left = counts.total - counts.filed;
  const notNeeded =
    left === 0
      ? 'every attachment is filed'
      : `${left} attachment${left === 1 ? '' : 's'} not filed ${left === 1 ? 'is' : 'are'} not needed`;
  return `${ctx.user.name} is done with the email from ${sender} "${subject}": ${notNeeded}${move ? `; it moves to ${move.to}${move.when === 'attached' ? ' once its receipt is attached' : ''}` : ''}`;
}
