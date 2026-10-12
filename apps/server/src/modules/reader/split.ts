import { normalizeInvoiceNumber } from '@manila/shared';
import type { PageWords } from './extract.ts';
import { numberAndTitle } from './fields.ts';

/**
 * The documents a PDF seems to hold, as page ranges (plan 3, D9); one entry means one document. Each page read gets
 * the document number and title found on it. A new document starts at a page whose number differs from the current
 * document's number and whose top half has a title (invoice, credit memo, credit note, receipt). Pages with no number
 * (fine print, delivery slips, payment stubs, reports) stay with the document before them, so a header repeated on
 * every page with the same number is one document. Page numbers are kept as given.
 */
export function findParts(pages: PageWords[]): { first: number; last: number }[] {
  const parts: { first: number; last: number }[] = [];
  let current: { first: number; last: number; number: string | null } | null = null;
  for (const page of [...pages].sort((a, b) => a.page - b.page)) {
    const { number, titled } = numberAndTitle([page]);
    const key = number === null ? null : normalizeInvoiceNumber(number);
    if (current && key !== null && current.number !== null && key !== current.number && titled) {
      parts.push({ first: current.first, last: current.last });
      current = null;
    }
    if (!current) current = { first: page.page, last: page.page, number: key };
    else {
      current.last = page.page;
      current.number ??= key;
    }
  }
  if (current) parts.push({ first: current.first, last: current.last });
  return parts;
}
