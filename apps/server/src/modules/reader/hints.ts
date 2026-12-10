import { eq, sql } from 'drizzle-orm';
import { normalizeVendorName, type DocumentDto } from '@manila/shared';
import type { Db, Tx } from '../../db/client.ts';
import { organizations, vendorReadingHints } from '../../db/schema.ts';
import type { Ctx } from '../../lib/context.ts';
import { cachedReading, type CachedReading } from './cache.ts';
import { buildDoc, FILLER, widest, type Doc } from './cells.ts';
import type { Hint, ReadType } from './fields.ts';
import { CURRENCY_ONLY, MAX_LABEL_WORDS } from './labels.ts';
import { domainsIn } from './vendor.ts';
import { cleanPo, normalizeLabel, parseDate, parseMoney, parseNumber } from './parse.ts';

// Learning from corrections (plan 3, D6): when a document is saved, the details the person changed, or filled in after a
// blank, teach Manila which label sits beside or above that vendor's value. Only the confirm moment teaches.

export type DetailName = 'number' | 'date' | 'po' | 'total';
const DETAILS: DetailName[] = ['number', 'date', 'po', 'total'];
/** A hint's label is this long at most, and never holds a run of this many digits (an account or card number). */
const MAX_ANCHOR = 40;
const DIGIT_RUN = /\d{4}/;
const MAX_MARKERS = 3;
/** A date is matched against what was saved, which the server has already accepted, so no "too far ahead" cutoff applies. */
const NO_LIMIT = '9998-12-31';

/** The details as saved. A detail the document does not have is null. */
export type SavedDetails = {
  type: ReadType;
  vendorId: string;
  number: string | null;
  date: string | null;
  poNumber: string | null;
  totalCents: number | null;
};
export type LearnedHint = { docType: ReadType; field: DetailName; anchor: string; relation: 'right' | 'below' };
export type Learning = { hints: LearnedHint[]; markers: string[]; filled: string[]; corrected: string[]; learned: string[] };

/** Does this text read as the saved value of `field`? */
function matcher(field: DetailName, saved: SavedDetails): ((text: string) => boolean) | null {
  if (field === 'number') return saved.number === null ? null : (s) => parseNumber(s) === saved.number!.trim();
  if (field === 'date') return saved.date === null ? null : (s) => parseDate(s, NO_LIMIT) === saved.date;
  if (field === 'po') return saved.poNumber === null || saved.poNumber.trim() === '' ? null : (s) => cleanPo(s) === saved.poNumber!.trim();
  return saved.totalCents === null
    ? null
    : (s) => {
        const cents = parseMoney(s);
        return cents !== null && Math.abs(cents) === Math.abs(saved.totalCents!);
      };
}

/** A label as stored: normalised, 1 to 40 characters, with a letter, never a run of 4 digits. */
function usableAnchor(text: string, words: number): string | null {
  const anchor = normalizeLabel(text);
  if (words > MAX_LABEL_WORDS || anchor.length < 1 || anchor.length > MAX_ANCHOR || DIGIT_RUN.test(anchor) || !/[a-z]/.test(anchor))
    return null;
  return anchor;
}

/** The label of the first cell, in reading order, whose value is `matches`: beside it (right of), or above it (below). */
function findLabel(doc: Doc, matches: (text: string) => boolean): { anchor: string; relation: 'right' | 'below' } | null {
  for (let li = 0; li < doc.lines.length; li++) {
    const line = doc.lines[li]!;
    for (let ci = 0; ci < line.cells.length; ci++) {
      const cell = line.cells[ci]!;
      // The label may share the cell with its value ("Customer Ref: HARBOR-7").
      for (let s = 1; s <= Math.min(MAX_LABEL_WORDS, cell.tokens.length - 1); s++) {
        if (!matches(cell.tokens.slice(s).join(' '))) continue;
        const prefix = cell.tokens.slice(0, s).filter((t) => !FILLER.test(t));
        const anchor = usableAnchor(prefix.join(' '), prefix.length);
        if (anchor) return { anchor, relation: 'right' };
      }
      if (!matches(cell.text)) continue;
      // The cell to its left on the line (passing over a cell that only says the currency).
      let left = ci - 1;
      while (left >= 0 && CURRENCY_ONLY.test(line.cells[left]!.text.trim())) left--;
      const beside = left >= 0 ? line.cells[left]! : null;
      const besideAnchor = beside ? usableAnchor(beside.text, beside.tokens.length) : null;
      if (besideAnchor) return { anchor: besideAnchor, relation: 'right' };
      // Otherwise the cell above it, in the same column.
      for (let j = li - 1; j >= 0; j--) {
        const above = doc.lines[j]!;
        if (above.page !== line.page || line.y - above.y > 40) break;
        const over = widest(above, cell.x, cell.x + cell.w);
        if (!over) continue;
        const overAnchor = usableAnchor(over.text, over.tokens.length);
        if (overAnchor) return { anchor: overAnchor, relation: 'below' };
        break;
      }
    }
  }
  return null;
}

/**
 * What the saved details teach (pure). For each of number, date, PO and total (a receipt: date and amount) that the
 * person changed, or filled in after a blank, whose saved value appears in the words read, the label next to it is a hint.
 * `filled` names the details Manila read and the person kept, `corrected` the ones the person changed or typed, and
 * `learned` the ones that taught Manila something (`vendor` when web or email addresses were remembered). Names only,
 * never the words read.
 */
export function learnHints(reading: CachedReading, saved: SavedDetails, orgName = ''): Learning {
  const out: Learning = { hints: [], markers: [], filled: [], corrected: [], learned: [] };
  const doc = buildDoc(reading.pages.flatMap((p) => p.words));
  const read: Record<DetailName, string | number | null> = {
    number: reading.fields.number,
    date: reading.fields.date,
    po: reading.fields.poNumber,
    total: reading.fields.totalCents,
  };
  const savedValue: Record<DetailName, string | number | null> = {
    number: saved.number,
    date: saved.date,
    po: saved.poNumber,
    total: saved.totalCents,
  };
  for (const field of DETAILS) {
    if (saved.type === 'receipt' && (field === 'number' || field === 'po')) continue;
    const matches = matcher(field, saved);
    if (!matches) continue;
    const value = savedValue[field];
    if (read[field] !== null && String(read[field]).trim() === String(value).trim()) {
      out.filled.push(field);
      continue;
    }
    out.corrected.push(field);
    const label = findLabel(doc, matches);
    if (!label) continue;
    out.hints.push({ docType: saved.type, field, ...label });
    out.learned.push(field);
  }
  // A vendor Manila could not tell, typed by the person, or one the person changed from the vendor Manila filled: the
  // document's web and email addresses are remembered. In the second case an address Manila had tied to the wrong vendor
  // is now seen for two vendors, and the rule that such an address fills neither takes it out of use. The organization's
  // own address (on every bill it receives) is never remembered.
  if (reading.fields.vendorName === null || reading.vendorId !== saved.vendorId) {
    const text = doc.lines.map((l) => l.cells.map((c) => c.text).join(' ')).join(' ');
    const own = normalizeVendorName(orgName).replace(/\s+/g, '');
    const isOwn = (d: string) => own.length >= 4 && d.replace(/[^a-z0-9]/g, '').includes(own);
    out.markers = domainsIn(text)
      .filter((d) => d.length <= MAX_ANCHOR && !isOwn(d))
      .slice(0, MAX_MARKERS);
    if (out.markers.length > 0) out.learned.push('vendor');
  }
  return out;
}

/** This organization's hints and learned addresses, as the finder uses them. An address that points at two vendors is left out. */
export async function loadHints(db: Db | Tx, ctx: Ctx): Promise<{ hints: Hint[]; markers: Map<string, string> }> {
  const rows = await db.select().from(vendorReadingHints).where(eq(vendorReadingHints.organizationId, ctx.orgId));
  const hints: Hint[] = [];
  const markers = new Map<string, string>();
  for (const r of rows) {
    if (r.relation === 'domain') {
      if (r.vendorId) markers.set(r.anchor, r.vendorId);
    } else if (r.vendorId && r.docType && r.field !== 'vendor' && (r.relation === 'right' || r.relation === 'below')) {
      hints.push({ vendorId: r.vendorId, docType: r.docType, field: r.field, anchor: r.anchor, relation: r.relation });
    }
  }
  return { hints, markers };
}

/**
 * Writes what was learned, in the caller's transaction. One hint per organization, vendor, type and detail: a newer
 * correction replaces the older. An address learned for a second vendor makes that address unusable for both. Rows are
 * written in a fixed order (details by name, then addresses by name), and these are the last rows of the lock order.
 */
export async function saveHints(tx: Tx, ctx: Ctx, vendorId: string, learning: Learning): Promise<void> {
  const base = { organizationId: ctx.orgId, updatedBy: ctx.user.id };
  for (const h of [...learning.hints].sort((a, b) => DETAILS.indexOf(a.field) - DETAILS.indexOf(b.field))) {
    await tx
      .insert(vendorReadingHints)
      .values({ ...base, vendorId, docType: h.docType, field: h.field, anchor: h.anchor, relation: h.relation })
      .onConflictDoUpdate({
        target: [vendorReadingHints.organizationId, vendorReadingHints.vendorId, vendorReadingHints.docType, vendorReadingHints.field],
        targetWhere: sql`${vendorReadingHints.relation} <> 'domain'`,
        set: { anchor: h.anchor, relation: h.relation, updatedBy: ctx.user.id, updatedAt: sql`now()` },
      });
  }
  for (const domain of [...learning.markers].sort()) {
    await tx
      .insert(vendorReadingHints)
      .values({ ...base, vendorId, docType: null, field: 'vendor', anchor: domain, relation: 'domain' })
      .onConflictDoUpdate({
        target: [vendorReadingHints.organizationId, vendorReadingHints.anchor],
        targetWhere: sql`${vendorReadingHints.relation} = 'domain'`,
        // The same vendor again keeps it; a different vendor (or one already unusable) leaves it with no vendor.
        set: {
          vendorId: sql`case when ${vendorReadingHints.vendorId} = excluded.vendor_id then ${vendorReadingHints.vendorId} else null end`,
          updatedBy: ctx.user.id,
          updatedAt: sql`now()`,
        },
      });
  }
}

/**
 * Called by createDocument, in its transaction, after the row exists and before its audit entry. Looks up the reading
 * kept for this organization, file and page range; with none (a restart, or a file added without a reading) nothing is
 * learned and null is returned. Otherwise returns the names of what was filled, corrected and learned, for the audit
 * entry's `after.reading`.
 */
export async function learnFromReading(
  tx: Tx,
  ctx: Ctx,
  sha256: string,
  pages: { first: number; last: number } | null,
  saved: DocumentDto,
): Promise<{ filled: string[]; corrected: string[]; learned: string[] } | null> {
  const reading = cachedReading(ctx.orgId, sha256, pages);
  if (!reading || saved.vendorId === null || saved.type === 'misc') return null;
  const [org] = await tx.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, ctx.orgId));
  const learning = learnHints(
    reading,
    {
      type: saved.type,
      vendorId: saved.vendorId,
      number: saved.invoiceNumber,
      date: saved.docDate,
      poNumber: saved.poNumber,
      totalCents: saved.totalCents,
    },
    org?.name ?? '',
  );
  await saveHints(tx, ctx, saved.vendorId, learning);
  return { filled: learning.filled, corrected: learning.corrected, learned: learning.learned };
}
