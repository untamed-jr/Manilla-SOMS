import { creditMemoCents, normalizeInvoiceNumber } from '@manila/shared';
import { below, BELOW_PT, buildDoc, FILLER, rightOf, valuesOf, widest, type C, type Doc, type Match } from './cells.ts';
import type { PageWords } from './extract.ts';
import { CURRENCY_ONLY, LABELS, MAX_LABEL_WORDS, NOT_TITLE_WORDS, TITLE_WORDS, type Role } from './labels.ts';
import { cleanPo, normalizeLabel, parseAmount, parseDate, parseMoney, parseNumber } from './parse.ts';
import { findVendor, type KnownVendor } from './vendor.ts';

// Finding the type, vendor, number, date, PO and total in the words read from a document (plan 3, D5). Plain, bounded
// functions: every loop is over the words once, or over a few lines near a label, so 20,000 hostile words take
// milliseconds. A detail that cannot be read for certain is left blank.

export type ReadType = 'invoice' | 'credit_memo' | 'receipt';
export type ReadFields = {
  vendorName: string | null;
  number: string | null;
  date: string | null;
  poNumber: string | null;
  totalCents: number | null;
  paidInvoiceNumbers: string[];
};
/** A learned hint (hints.ts): for this vendor and type of document, `field` is the value right of or below `anchor`. */
export type Hint = {
  vendorId: string;
  docType: ReadType | null;
  field: 'number' | 'date' | 'po' | 'total';
  anchor: string;
  relation: 'right' | 'below';
};
export type FindContext = { vendors: KnownVendor[]; markers: Map<string, string>; hints: Hint[]; orgName: string; today: string };
export type Found = { type: ReadType | null; vendorId: string | null; fields: ReadFields };

/** A number under a title is at most this far below it. */
const TITLE_BELOW_PT = 60;
/** The top half of a letter-size page, where a title is printed. */
const TOP_HALF_PT = 396;
/** The columns that make a header row the head of an item table, whose "Total" column holds lines, not the total. */
const ITEM_COLUMNS = new Set(['qty', 'quantity', 'price', 'unitprice', 'rate', 'description', 'item', 'itemno', 'itemnumber', 'partnumber', 'uom']);
const MONEY_ROLES = new Set<Role>(['total', 'due', 'paid', 'subtotal']);
/** At most this many paid invoices are listed, and amounts weighed with no total label, so hostile text stays cheap. */
const MAX_PAID = 50;
const MAX_FALLBACK_AMOUNTS = 200;

type Cand = { m: Match; text: string; strength: number; li: number; tableColumn: boolean };

const REHAB_PO = /^\d{5}-?[A-Za-z]{2}$/;

/**
 * Reads a document's type, vendor and details from its pages of positioned words. `pages` are the pages of one
 * document (a part of a split file gives only its own pages); the first of them is its first page. Hints are used
 * only once the vendor is known, and only that vendor's for this type of document.
 */
export function findFields(pages: PageWords[], ctx: FindContext): Found {
  const doc = buildDoc(pages.flatMap((p) => p.words));
  const titles = findTitles(doc);
  const kinds = new Set(titles.map((t) => t.kind));
  const type = decideType(doc, kinds);
  const vendorId = findVendor(doc.lines, ctx);
  const vendor = ctx.vendors.find((v) => v.id === vendorId);
  const fields: ReadFields = {
    vendorName: vendor?.name ?? null,
    number: type === 'receipt' ? null : numberOf(doc, type, titles),
    date: best(doc, type === 'receipt' ? ['payDate'] : ['date'], (s) => parseDate(s, ctx.today), 'first'),
    poNumber: best(doc, ['po'], cleanPo, 'first') ?? rehabPo(doc),
    totalCents: type === 'receipt' ? receiptAmount(doc) : invoiceTotal(doc),
    paidInvoiceNumbers: type === 'receipt' ? paidInvoices(doc) : [],
  };
  if (vendorId) applyHints(doc, ctx, vendorId, type, fields);
  if (fields.totalCents !== null && type === 'credit_memo') fields.totalCents = creditMemoCents(fields.totalCents);
  return { type, vendorId, fields };
}

/** For split.ts: the number printed on these pages, and whether they carry a title in the top half of the first. */
export function numberAndTitle(pages: PageWords[]): { number: string | null; titled: boolean } {
  const doc = buildDoc(pages.flatMap((p) => p.words));
  const titles = findTitles(doc);
  return { number: numberOf(doc, 'invoice', titles), titled: titles.length > 0 };
}

function candidates(doc: Doc, roles: Role[]): Cand[] {
  const out: Cand[] = [];
  for (const m of doc.matches) {
    const strength = Math.max(0, ...roles.map((r) => m.roles[r] ?? 0));
    if (strength === 0) continue;
    const money = roles.some((r) => MONEY_ROLES.has(r));
    for (const value of valuesOf(doc, m))
      if (money || !value.far) out.push({ m, text: value.text, strength, li: m.li, tableColumn: value.below && itemColumn(doc, m) });
  }
  return out;
}

/**
 * The best value read for these roles: the strongest label wins; between labels of the same strength, the first in
 * reading order ('first', for numbers, dates and POs) or the last ('last', for amounts: the later page, then lower).
 */
/**
 * A label heading a column of an item table (a header row of three columns or more, with item columns such as Qty or
 * Price, or with two rows of amounts or more under the label): its amounts are lines, not the document's total.
 */
function itemColumn(doc: Doc, m: Match): boolean {
  const line = doc.lines[m.li]!;
  if (line.cells.length < 3) return false;
  if (line.cells.some((c) => ITEM_COLUMNS.has(normalizeLabel(c.text)))) return true;
  const head = line.cells[m.ci]!;
  let rows = 0;
  let y = line.y;
  for (let j = m.li + 1; j < doc.lines.length && rows < 2; j++) {
    const next = doc.lines[j]!;
    if (next.page !== line.page || next.y - y > BELOW_PT) break;
    y = next.y;
    const c = widest(next, head.x, head.x + head.w);
    if (c && !c.labelLike && parseAmount(c.text) !== null) rows++;
  }
  return rows >= 2;
}

function best<T>(doc: Doc, roles: Role[], parse: (s: string) => T | null, order: 'first' | 'last', keep = (_: Cand) => true): T | null {
  let pick: { value: T; c: Cand } | null = null;
  let done: Cand | null = null;
  for (const c of candidates(doc, roles)) {
    if (done?.m === c.m) continue; // a label's first readable value is its value
    if (!keep(c)) continue;
    const value = parse(c.text);
    if (value === null) continue;
    done = c;
    const better = !pick || c.strength > pick.c.strength || (c.strength === pick.c.strength && order === 'last' && laterThan(doc, c, pick.c));
    if (better) pick = { value, c };
  }
  return pick ? pick.value : null;
}

function laterThan(doc: Doc, a: Cand, b: Cand): boolean {
  const la = doc.lines[a.li]!;
  const lb = doc.lines[b.li]!;
  return la.page !== lb.page ? la.page > lb.page : la.y >= lb.y;
}

// ---- Titles and the type ----

type Title = { kind: 'credit' | 'receipt' | 'invoice'; li: number; ci: number; x0: number; x1: number; number: string | null };

/** Titles on the first page's top half: a short cell (or two cells side by side) naming the type, not inside a table header. */
function findTitles(doc: Doc): Title[] {
  const out: Title[] = [];
  doc.lines.forEach((line, li) => {
    if (line.page !== doc.firstPage || line.y >= TOP_HALF_PT || line.header) return;
    line.cells.forEach((cell, ci) => {
      const tokens = spacedLetters(cell.text).split(/\s+/);
      const digit = tokens.findIndex((t) => /\d/.test(t));
      const head = (digit < 0 ? tokens : tokens.slice(0, digit)).join(' ');
      const kind = titleKind(head);
      if (kind) {
        out.push({ kind, li, ci, x0: cell.x, x1: cell.x + cell.w, number: digit > 0 ? parseNumber(tokens.slice(digit).join(' ')) : null });
        return;
      }
      const next = line.cells[ci + 1];
      const pair = next && digit < 0 && !/\d/.test(next.text) ? titleKind(`${cell.text} ${next.text}`) : null;
      if (pair) out.push({ kind: pair, li, ci: ci + 1, x0: cell.x, x1: next!.x + next!.w, number: null });
    });
  });
  return out;
}

/** "I N V O I C E" is "INVOICE". */
function spacedLetters(text: string): string {
  return /^(?:[A-Za-z] )+[A-Za-z]$/.test(text) ? text.replace(/ /g, '') : text;
}

function titleKind(text: string): Title['kind'] | null {
  if (text === '' || /:\s*$/.test(text) || LABELS.has(normalizeLabel(text))) return null;
  const words = text.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  if (words.length === 0 || words.length > 4 || words.some((w) => NOT_TITLE_WORDS.has(w))) return null;
  const joined = words.join(' ');
  return TITLE_WORDS.find((t) => t.words.test(joined))?.kind ?? null;
}

/**
 * Credit memo by its title, or a total printed below zero; receipt by its title, or (with no invoice title) an amount
 * paid above zero, "Date paid" or a receipt number, unless a balance is due; invoice by its title or an invoice label;
 * otherwise unsure (null), and the person chooses.
 */
function decideType(doc: Doc, kinds: Set<Title['kind']>): ReadType | null {
  if (kinds.has('credit')) return 'credit_memo';
  const total = invoiceTotal(doc);
  if (total !== null && total < 0) return 'credit_memo';
  const due = best(doc, ['due'], parseMoney, 'last');
  const paid = best(doc, ['paid'], parseMoney, 'last', (c) => c.strength >= 3);
  const receiptLabel = doc.matches.some((m) => m.key === 'datepaid' || ('billNumber' in m.roles && m.start === 0));
  const looksPaid = kinds.has('receipt') || (!kinds.has('invoice') && ((paid !== null && paid > 0) || receiptLabel));
  if (looksPaid) return due !== null && due > 0 ? 'invoice' : 'receipt';
  if (kinds.has('invoice') || doc.matches.some((m) => m.start === 0 && m.key.includes('invoice'))) return 'invoice';
  return null;
}

// ---- Each detail ----

/** The document's number: by its label, or else printed after or under the title. */
function numberOf(doc: Doc, type: ReadType | null, titles: Title[]): string | null {
  const roles: Role[] = ['number', 'billNumber'];
  if (type === 'invoice') roles.push('refNumber');
  const labelled = best(doc, roles, parseNumber, 'first');
  if (labelled) return labelled;
  for (const t of titles) {
    if (t.kind === 'receipt') continue;
    const n = t.number ?? titleNeighbour(doc, t);
    if (n) return n;
  }
  return null;
}

function titleNeighbour(doc: Doc, t: Title): string | null {
  const line = doc.lines[t.li]!;
  const right = rightOf(line, t.ci);
  const beside = right && !right.labelLike ? parseNumber(right.text) : null;
  if (beside) return beside;
  for (let j = t.li + 1; j < doc.lines.length; j++) {
    const next = doc.lines[j]!;
    if (next.page !== line.page || next.y - line.y > TITLE_BELOW_PT) break;
    const c = widest(next, t.x0, t.x1);
    if (c) return c.labelLike ? null : parseNumber(c.text);
  }
  return null;
}

/** With no PO label read: a value in the rehab pattern (spec 6.4) printed alone, if only one such value is printed. */
function rehabPo(doc: Doc): string | null {
  let found: string | null = null;
  for (const line of doc.lines)
    for (const c of line.cells) {
      const t = c.text.trim();
      if (!REHAB_PO.test(t)) continue;
      if (found !== null && found.replace('-', '').toUpperCase() !== t.replace('-', '').toUpperCase()) return null;
      found ??= t;
    }
  return found;
}

/** The total (owner decision 2: the total, not the balance due); a due amount only when no total is printed. */
function invoiceTotal(doc: Doc): number | null {
  const keep = (c: Cand) => !c.tableColumn && !inChargesBlock(doc, c);
  // On a statement (a balance carried over is printed), the amount due is a running balance: only new charges count.
  if (doc.matches.some((m) => 'priorBalance' in m.roles)) return best(doc, ['total'], parseMoney, 'last', (c) => keep(c) && c.strength >= 3);
  const total = best(doc, ['total'], parseMoney, 'last', keep) ?? best(doc, ['due'], parseMoney, 'last', keep);
  if (total !== null) return total;
  return doc.matches.some((m) => 'total' in m.roles || 'due' in m.roles) ? null : unlabelledTotal(doc);
}

/** A receipt's amount: amount paid or received, then a total, then a subtotal. */
function receiptAmount(doc: Doc): number | null {
  const amount = best(doc, ['paid'], parseMoney, 'last', (c) => !c.tableColumn) ?? best(doc, ['subtotal'], parseMoney, 'last');
  if (amount !== null) return amount;
  return doc.matches.some((m) => 'paid' in m.roles || 'subtotal' in m.roles) ? null : unlabelledTotal(doc);
}

/** A plain "Total" just under a "Charges" heading totals the charges (freight), not the invoice. */
function inChargesBlock(doc: Doc, c: Cand): boolean {
  if (c.m.key !== 'total') return false;
  const line = doc.lines[c.li]!;
  for (let j = c.li - 1; j >= Math.max(0, c.li - 3); j--) {
    const up = doc.lines[j]!;
    if (up.page !== line.page || line.y - up.y > BELOW_PT) break;
    if (normalizeLabel(up.cells[0]!.text) === 'charges') return true;
  }
  return false;
}

/**
 * With no total label at all: of the amounts printed as money ("$", cents, or after a "$" or "USD" cell), the one
 * that is the sum of all the others; or the only one. Otherwise blank.
 */
function unlabelledTotal(doc: Doc): number | null {
  const amounts: number[] = [];
  for (const line of doc.lines)
    line.cells.forEach((c, i) => {
      const t = c.text.trim();
      const money = t.includes('$') || /\.\d{2}\)?-?$/.test(t) || (i > 0 && CURRENCY_ONLY.test(line.cells[i - 1]!.text.trim()));
      const cents = money ? parseAmount(t) : null;
      if (cents !== null) amounts.push(cents);
    });
  if (amounts.length === 0 || amounts.length > MAX_FALLBACK_AMOUNTS) return null;
  const sum = amounts.reduce((a, b) => a + b, 0);
  const sums = new Set(amounts.filter((a) => a * 2 === sum));
  if (sums.size === 1) return [...sums][0]!;
  return amounts.length === 1 ? amounts[0]! : null;
}

/** The invoices a receipt pays: beside an "Invoice Number" or "Payment for" label, or in the column under it. */
function paidInvoices(doc: Doc): string[] {
  const out = new Map<string, string>();
  const take = (text: string) => {
    for (const part of text.split(/[,;]/)) {
      const n = parseNumber(part);
      if (n && out.size < MAX_PAID) out.set(normalizeInvoiceNumber(n), n);
    }
  };
  const heads: { li: number; ci: number; m: Match | null }[] = doc.matches.filter((m) => 'paidInvoice' in m.roles).map((m) => ({ li: m.li, ci: m.ci, m }));
  doc.lines.forEach((line, li) =>
    line.cells.forEach((c, ci) => {
      if (normalizeLabel(c.text) === 'invoice' && line.header) heads.push({ li, ci, m: null });
    }),
  );
  for (const { li, ci, m } of heads) {
    if (m && m.rest !== '') take(m.rest);
    else if (m && m.start > 0) continue;
    else {
      const line = doc.lines[li]!;
      const right = rightOf(line, ci);
      const before = out.size;
      if (right && !right.labelLike && !line.header) take(right.text);
      if (out.size === before) column(doc, li, line.cells[ci]!, take);
    }
  }
  return [...out.values()];
}

/** Each number in the column under a header cell, down to a gap of more than BELOW_PT between lines. */
function column(doc: Doc, li: number, head: C, take: (text: string) => void) {
  let y = doc.lines[li]!.y;
  for (let j = li + 1; j < doc.lines.length; j++) {
    const line = doc.lines[j]!;
    if (line.page !== doc.lines[li]!.page || line.y - y > BELOW_PT) return;
    y = line.y;
    const c = widest(line, head.x, head.x + head.w);
    if (c && !c.labelLike && parseNumber(c.text)) take(c.text);
  }
}

// ---- Learned hints ----

/** Fills each detail a hint finds for this vendor and type; a hint that finds nothing leaves the general reading. */
function applyHints(doc: Doc, ctx: FindContext, vendorId: string, type: ReadType | null, fields: ReadFields) {
  for (const hint of ctx.hints) {
    if (hint.vendorId !== vendorId || (hint.docType !== null && hint.docType !== type)) continue;
    if (hint.field === 'number' && type !== 'receipt') fields.number = hinted(doc, hint, parseNumber) ?? fields.number;
    if (hint.field === 'date') fields.date = hinted(doc, hint, (s) => parseDate(s, ctx.today)) ?? fields.date;
    if (hint.field === 'po') fields.poNumber = hinted(doc, hint, cleanPo) ?? fields.poNumber;
    if (hint.field === 'total') fields.totalCents = hinted(doc, hint, parseMoney) ?? fields.totalCents;
  }
}

/** The first value, in reading order, beside or under a cell labelled with the hint's anchor. */
function hinted<T>(doc: Doc, hint: Hint, parse: (s: string) => T | null): T | null {
  for (let li = 0; li < doc.lines.length; li++) {
    const line = doc.lines[li]!;
    for (let ci = 0; ci < line.cells.length; ci++) {
      const cell = line.cells[ci]!;
      let text: string | null = null;
      if (hint.relation === 'below') {
        if (normalizeLabel(cell.text) === hint.anchor) text = below(doc, li, cell)?.text ?? null;
      } else {
        let key = '';
        for (let k = 0; k < Math.min(cell.tokens.length, MAX_LABEL_WORDS) && text === null; k++) {
          key += normalizeLabel(cell.tokens[k]!);
          if (key !== hint.anchor) continue;
          const rest = cell.tokens.slice(k + 1).filter((t, i) => i > 0 || !FILLER.test(t));
          text = rest.length > 0 ? rest.join(' ') : (rightOf(line, ci)?.text ?? null);
        }
      }
      const value = text === null ? null : parse(text);
      if (value !== null) return value;
    }
  }
  return null;
}
