import { fileWithAmountMessage, noPaymentReason, type NoPaymentReason } from '@manila/shared';
import { AppError } from '../../lib/errors.ts';

/** The answers to "Are you sure?" and "Why?" (spec 5.5), as a request may carry them. */
export type NoPaymentAnswers = { confirmFileWithAmount?: boolean | undefined; noPaymentReason?: NoPaymentReason | undefined };

/** The reason as the database keeps it: a code, and the words only for "other". */
export function reasonColumns(reason: NoPaymentReason | null) {
  return { noPaymentReasonCode: reason?.code ?? null, noPaymentReason: reason?.code === 'other' ? reason.text : null };
}

/**
 * Filing away an invoice or credit memo whose total is not $0.00 needs both answers, sent together: yes to "Are you sure?"
 * and a valid reason. Without them it asks (FILE_WITH_AMOUNT). Returns the reason to keep, or null for a $0.00 invoice,
 * which is filed without the questions and keeps no reason.
 */
export function requireNoPaymentAnswers(
  type: 'invoice' | 'credit_memo',
  totalCents: number,
  answers: NoPaymentAnswers,
): NoPaymentReason | null {
  if (totalCents === 0) return null;
  // Checked here as well as by Zod, so a caller that skips the route (the Inbox tray, later) cannot store a bad reason.
  const reason = noPaymentReason.safeParse(answers.noPaymentReason);
  if (answers.confirmFileWithAmount !== true || !reason.success) {
    throw new AppError('FILE_WITH_AMOUNT', fileWithAmountMessage(type), { type, totalCents });
  }
  return reason.data;
}

/** ": refunded to our credit card", or ": " and the reason in the person's words, for the audit summary. */
export function reasonInWords(reason: NoPaymentReason | null): string {
  if (!reason) return '';
  return `: ${reason.code === 'card_refund' ? 'refunded to our credit card' : reason.text}`;
}
