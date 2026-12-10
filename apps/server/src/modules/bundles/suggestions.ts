import { readFile } from 'node:fs/promises';
import { and, asc, eq, isNull, ne } from 'drizzle-orm';
import { normalizeInvoiceNumber } from '@manila/shared';
import type { Db } from '../../db/client.ts';
import { documents } from '../../db/schema.ts';
import { AppError } from '../../lib/errors.ts';
import type { Ctx } from '../../lib/context.ts';
import { requireFiler } from '../documents/service.ts';
import { storedPath } from '../files/store.ts';
import { cachedReading } from '../reader/cache.ts';
import { readDocument } from '../reader/service.ts';

export type Suggestions = { invoiceIds: string[]; creditMemoIds: string[] };
const NONE: Suggestions = { invoiceIds: [], creditMemoIds: [] };

// shortcut: a vendor with more than 30 open invoices or 6 open credit memos gets no suggestion by amount, since a bill
// left out could also fit and "exactly one choice" (spec 5.4) could not be promised; the work grows with the fourth power
// of the count, so raise these only with a cleverer search.
const MAX_INVOICES = 30;
const MAX_CREDITS = 6;
// A number of fewer characters (such as "1") is a common word in a receipt, so it counts only when the reading names it.
const MIN_TEXT_NUMBER = 4;

type Bill = { id: string; type: 'invoice' | 'credit_memo'; key: string; cents: number };

/** Every way to choose 1 to `most` items, as the ids chosen and their total in cents. */
function choices(items: { id: string; cents: number }[], most: number, includeNone: boolean): { ids: string[]; cents: number }[] {
  const out: { ids: string[]; cents: number }[] = includeNone ? [{ ids: [], cents: 0 }] : [];
  const walk = (from: number, ids: string[], cents: number) => {
    if (ids.length > 0) out.push({ ids, cents });
    if (ids.length === most) return;
    for (let i = from; i < items.length; i++) walk(i + 1, [...ids, items[i]!.id], cents + items[i]!.cents);
  };
  walk(0, [], 0);
  return out;
}

/** The one choice of invoices (up to 4) and credit memos (up to 3) that adds up to the amount; nothing if none or several do. */
function byAmount(bills: Bill[], amount: number): Suggestions {
  const invoices = bills.filter((b) => b.type === 'invoice');
  const creditMemos = bills.filter((b) => b.type === 'credit_memo');
  if (invoices.length > MAX_INVOICES || creditMemos.length > MAX_CREDITS) return NONE;
  const credits = choices(creditMemos, 3, true);
  const found: Suggestions[] = [];
  for (const inv of choices(invoices, 4, false)) {
    for (const cm of credits) {
      if (inv.cents + cm.cents === amount && found.push({ invoiceIds: inv.ids, creditMemoIds: cm.ids }) > 1) return NONE;
    }
  }
  return found[0] ?? NONE;
}

/** Every run of one to three words as one number, so "CR 4477" and "CR-4477" both read as one number. */
function numbersIn(words: string[]): Set<string> {
  const keys = new Set<string>();
  // Commas, full stops and brackets around a word are not part of a number: "CR-3001," is CR-3001.
  const clean = words.map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''));
  for (let i = 0; i < clean.length; i++) {
    for (let n = 1; n <= 3 && i + n <= clean.length; n++) keys.add(normalizeInvoiceNumber(clean.slice(i, i + n).join(' ')));
  }
  return keys;
}

/**
 * The open invoices and credit memos of the receipt's vendor that the receipt probably pays (spec 5.4, plan 3 D8): the
 * ones whose number the receipt names, else the one choice of bills that adds up to the receipt amount. Advice only:
 * nothing is changed, written or ticked. The receipt must be this organization's and not in the Trash. `extraText` is the
 * plain text of the email the receipt was filed from (plan D12): its words count like the words of the receipt.
 */
export async function suggestFor(db: Db, ctx: Ctx, dataDir: string, receiptId: string, extraText?: string): Promise<Suggestions> {
  requireFiler(ctx);
  const [receipt] = await db
    .select()
    .from(documents)
    .where(
      and(
        eq(documents.organizationId, ctx.orgId),
        eq(documents.id, receiptId),
        eq(documents.type, 'receipt'),
        ne(documents.location, 'trash'),
      ),
    );
  if (!receipt) throw new AppError('NOT_FOUND', 'That receipt could not be found.');
  if (!receipt.vendorId) return NONE;

  const rows = await db
    .select()
    .from(documents)
    .where(
      and(
        eq(documents.organizationId, ctx.orgId),
        eq(documents.vendorId, receipt.vendorId),
        eq(documents.location, 'open_bills'),
        eq(documents.noPayment, false),
        // A bill on hold (DO NOT PAY) cannot be attached, so it is never suggested.
        isNull(documents.holdAskedBy),
      ),
    )
    .orderBy(asc(documents.docDate), asc(documents.invoiceNumberKey), asc(documents.id));
  const bills: Bill[] = rows.flatMap((d) =>
    (d.type === 'invoice' || d.type === 'credit_memo') && d.totalCents !== null
      ? [{ id: d.id, type: d.type, key: d.invoiceNumberKey ?? '', cents: d.totalCents }]
      : [],
  );
  if (bills.length === 0) return NONE;

  // The kept reading, else the stored file is read again (a restart or 30 quiet minutes has cleared it).
  let reading = cachedReading(ctx.orgId, receipt.sha256, null);
  if (!reading) {
    // A file that cannot be read back is not an error here: the amount alone is still advice.
    const file = await readFile(storedPath(dataDir, receipt.sha256)).catch(() => null);
    if (file) await readDocument(db, ctx, file, { source: receipt.source === 'scan' ? 'scan' : 'upload' });
    reading = cachedReading(ctx.orgId, receipt.sha256, null);
  }
  const named = new Set((reading?.fields.paidInvoiceNumbers ?? []).map(normalizeInvoiceNumber));
  // Each page of the receipt is read on its own (a number does not run from one page to the next), then the email's text.
  const inText = new Set([
    ...(reading?.pages ?? []).flatMap((p) => [...numbersIn(p.words.map((w) => w.text))]),
    ...numbersIn((extraText ?? '').split(/\s+/).filter(Boolean)),
  ]);
  const hits = bills.filter((b) => b.key !== '' && (named.has(b.key) || (b.key.length >= MIN_TEXT_NUMBER && inText.has(b.key))));
  if (hits.length > 0) {
    return {
      invoiceIds: hits.filter((b) => b.type === 'invoice').map((b) => b.id),
      creditMemoIds: hits.filter((b) => b.type === 'credit_memo').map((b) => b.id),
    };
  }
  return receipt.totalCents !== null && receipt.totalCents > 0 ? byAmount(bills, receipt.totalCents) : NONE;
}
