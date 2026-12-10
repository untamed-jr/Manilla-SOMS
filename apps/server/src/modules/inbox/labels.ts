import { sql } from 'drizzle-orm';
import { MAIL_LABEL_WORDS, type MailLabel, type MailRef } from '@manila/shared';
import type { Tx } from '../../db/client.ts';
import { mailItems, senderHints } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { recordAudit } from '../audit/service.ts';
import type { SenderHints } from '../classifier/hints.ts';
import { classify } from '../classifier/rules.ts';
import { requireFiler } from '../documents/service.ts';
import type { MailSummary } from '../mail/connector.ts';

/** Audit entries name an email by sender and subject only (plan D6). */
const SUBJECT_IN_AUDIT = 80;

/** What Manila itself says about an email: the rules, from the summary fields only, so listing and opening agree. */
export function manilaLabel(m: MailSummary): MailLabel {
  return classify({ sender: m.from.address, subject: m.subject, text: m.preview, attachments: m.attachments, bulk: m.bulk });
}

/** The label shown: this email's own person label, else the person's earlier choice for this sender and this Manila label, else Manila's. */
export function shownLabel(
  m: MailSummary,
  personLabel: MailLabel | null,
  hints: SenderHints,
): { label: MailLabel; labelBy: 'manila' | 'person' } {
  if (personLabel) return { label: personLabel, labelBy: 'person' };
  const manila = manilaLabel(m);
  const hinted = hints.get(m.from.address.toLowerCase())?.get(manila);
  return hinted ? { label: hinted, labelBy: 'person' } : { label: manila, labelBy: 'manila' };
}

/** In one transaction: this email's label, the sender hint, and the audit entry. The mailbox is never touched. */
export async function setLabel(
  tx: Tx,
  ctx: Ctx,
  input: { ref: MailRef; key: string; sender: string; subject: string; manilaLabel: MailLabel; label: MailLabel },
): Promise<void> {
  requireFiler(ctx);
  const sender = input.sender.toLowerCase();
  // On a conflict only the label changes: folder, uid and any owed move say where the email was filed and must stay as they are.
  const [item] = await tx
    .insert(mailItems)
    .values({
      organizationId: ctx.orgId,
      messageKey: input.key,
      sender,
      folder: input.ref.folder,
      uidValidity: input.ref.uidValidity,
      uid: input.ref.uid,
      label: input.label,
    })
    .onConflictDoUpdate({ target: [mailItems.organizationId, mailItems.messageKey], set: { label: input.label } })
    .returning({ id: mailItems.id });
  await tx
    .insert(senderHints)
    .values({ organizationId: ctx.orgId, sender, manilaLabel: input.manilaLabel, personLabel: input.label, updatedBy: ctx.user.id })
    .onConflictDoUpdate({
      target: [senderHints.organizationId, senderHints.sender, senderHints.manilaLabel],
      set: { personLabel: input.label, updatedBy: ctx.user.id, updatedAt: sql`now()` },
    });
  const subject = Array.from(input.subject).slice(0, SUBJECT_IN_AUDIT).join('');
  await recordAudit(tx, ctx, {
    action: 'mail.label',
    entityType: 'mail_item',
    entityId: item!.id,
    summary: `${ctx.user.name} labelled the email from ${sender} "${subject}" as ${MAIL_LABEL_WORDS[input.label]} (Manila said ${MAIL_LABEL_WORDS[input.manilaLabel]})`,
    after: { sender, label: input.label, manilaLabel: input.manilaLabel },
  });
}
