import type { Word } from './extract.ts';
import { linesOf } from './layout.ts';
import { CURRENCY_ONLY, LABELS, MAX_LABEL_WORDS, type Roles } from './labels.ts';
import { normalizeLabel } from './parse.ts';

// A document as fields.ts reads it: lines of cells (layout.ts), each cell's words, the labels found in them, and
// where a label's value is: in the rest of its cell, in the next cell, or in the cell under it. Bounded: each cell is
// scanned once, and a value is looked for only a few lines down, by binary search along each line.

/** Cells after a label looked at for its value: the next one, and for an amount a few more ("Total | 12 | $77.00"). */
const MAX_BESIDE = 4;
/** A value under its label is at most this many points below it. */
export const BELOW_PT = 40;
/** A row of values may hold lines up to this far below its first line (a cell printed on two lines). */
const ROW_PT = 12;
/** Two lines this close are one label printed over two lines ("INVOICE" over "DATE"). */
const LABEL_LINES_PT = 14;
/** Cells this close count as overlapping. */
const SLACK_PT = 2;
/** Labels are looked for in at most this many words of a cell. */
const MAX_CELL_TOKENS = 40;
/** At most this many labels are kept, so hostile text stays cheap. */
const MAX_MATCHES = 1000;
const MAX_KEY = Math.max(...[...LABELS.keys()].map((k) => k.length));
/** A line naming a card ("XXXX-XXXX-1234", "····1234", "ending in 4321", "Card Number") is left out entirely. */
const MASKED_CARD = /x{4}|\*{4}|•{4}|·{4}|ending in|card (?:number|no\b|#)/i;
/** A word of punctuation only, passed over between a label and its value. */
export const FILLER = /^[^A-Za-z0-9$(]+$/;

/** A cell: its words, and whether it is a label (never read as a value). */
export type C = { x: number; w: number; text: string; tokens: string[]; labelLike: boolean };
/** A line; `header` when it is a header row, labels over a row of values read column by column. */
export type L = { page: number; y: number; cells: C[]; header: boolean };
/** A label found in cell `ci` of line `li`, words `start` to `end`; `rest` is the rest of the cell up to the next label. */
export type Match = { li: number; ci: number; start: number; end: number; key: string; roles: Roles; rest: string };
/** A place a label's value may be: `far` when it is past the next cell on the line (only an amount is looked for there). */
export type Value = { text: string; below: boolean; far: boolean };
export type Doc = { lines: L[]; matches: Match[]; firstPage: number; values: Map<Match, Value[]> };

/**
 * Builds the document from positioned words: lines and cells (layout.ts), with words drawn twice kept once, glyphs
 * with no character dropped and card lines left out; then the labels in each cell, and which lines are header rows.
 */
export function buildDoc(words: Word[]): Doc {
  const lines: L[] = [];
  for (const line of linesOf(dedupe(words))) {
    const cells = line.cells.map((c) => ({ ...c, text: clean(c.text) })).filter((c) => c.text !== '');
    if (cells.length === 0 || MASKED_CARD.test(cells.map((c) => c.text).join(' '))) continue; // card details never reach a field
    lines.push({
      page: line.page,
      y: line.y,
      header: false,
      cells: cells.map((c) => ({ ...c, tokens: tokensOf(c.text), labelLike: false })),
    });
  }
  const matches: Match[] = [];
  lines.forEach((line, li) => line.cells.forEach((cell, ci) => scanCell(lines, li, ci, cell, matches)));
  lines.forEach((line, li) => (line.header = isHeaderRow(lines, li)));
  return { lines, matches, firstPage: lines.length > 0 ? lines[0]!.page : 1, values: new Map() };
}

/** A glyph read as no character (some PDFs print a dash as one) is dropped, leaving the words around it apart. */
function clean(text: string): string {
  return /[\u0000-\u001f\u007f]/.test(text)
    ? text
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    : text;
}

/** Words drawn twice a fraction of a point apart (fake bold type) are kept once. */
function dedupe(words: Word[]): Word[] {
  // Words in 2-point squares; a twin within a point is in this square or the one next to it on the nearer side.
  const seen = new Map<number, Word[]>();
  const at = (page: number, bx: number, by: number) => (page * 8192 + bx + 2048) * 8192 + by + 2048;
  const twinOf = (w: Word, o: Word) => o.text === w.text && Math.abs(o.x - w.x) <= 1 && Math.abs(o.y - w.y) <= 1;
  const out: Word[] = [];
  for (const w of words) {
    const bx = Math.floor(w.x / 2);
    const by = Math.floor(w.y / 2);
    const nx = w.x - bx * 2 < 1 ? bx - 1 : bx + 1;
    const ny = w.y - by * 2 < 1 ? by - 1 : by + 1;
    const near = [at(w.page, bx, by), at(w.page, nx, by), at(w.page, bx, ny), at(w.page, nx, ny)];
    if (near.some((key) => seen.get(key)?.some((o) => twinOf(w, o)))) continue;
    const list = seen.get(near[0]!);
    if (list) list.push(w);
    else seen.set(near[0]!, [w]);
    out.push(w);
  }
  return out;
}

/** The words of a cell; "INV:1234" is two words, "INV:" and "1234" (a time such as "10:15" stays one). */
function tokensOf(text: string): string[] {
  const out: string[] = [];
  for (const t of text.split(/\s+/)) {
    if (t === '') continue;
    const colon = t.indexOf(':');
    if (colon > 0 && colon < t.length - 1 && /[A-Za-z]/.test(t.slice(0, colon))) out.push(t.slice(0, colon + 1), t.slice(colon + 1));
    else out.push(t);
  }
  return out;
}

/** Finds the labels in one cell: the longest label at each word, and the words after it up to the next label. */
function scanCell(lines: L[], li: number, ci: number, cell: C, matches: Match[]) {
  const above = labelAbove(lines, li, cell);
  if (above) {
    cell.labelLike = true;
    if (!('other' in above.roles) && matches.length < MAX_MATCHES)
      matches.push({ li, ci, start: 0, end: cell.tokens.length, key: above.key, roles: above.roles, rest: '' });
    return;
  }
  // Labels are looked for among the first MAX_CELL_TOKENS words only, each word normalised once, and only from a word
  // starting with a letter (every label does), so a cell of many tiny words stays cheap.
  const keys = cell.tokens.slice(0, MAX_CELL_TOKENS).map(normalizeLabel);
  const found: Match[] = [];
  for (let i = 0; i < keys.length;) {
    if (!/^[a-z]/.test(keys[i]!)) {
      i++;
      continue;
    }
    let bestEnd = -1;
    let key = '';
    for (let k = i; k < Math.min(keys.length, i + MAX_LABEL_WORDS); k++) {
      key += keys[k];
      if (key.length > MAX_KEY) break;
      if (LABELS.has(key)) bestEnd = k + 1;
    }
    if (bestEnd < 0) {
      i++;
      continue;
    }
    const label = keys.slice(i, bestEnd).join('');
    found.push({ li, ci, start: i, end: bestEnd, key: label, roles: LABELS.get(label)!, rest: '' });
    i = bestEnd;
  }
  found.forEach((m, n) => {
    const rest = cell.tokens.slice(m.end, n + 1 < found.length ? found[n + 1]!.start : cell.tokens.length);
    while (rest.length > 0 && (FILLER.test(rest[0]!) || /^\(USD\):?$/i.test(rest[0]!))) rest.shift();
    m.rest = rest.join(' ');
  });
  // A cell ending in a label ("Sales Total:", "Club Account #") is a label, never a value.
  cell.labelLike = /:$/.test(cell.text.trim()) || (found.length > 0 && found[found.length - 1]!.end === cell.tokens.length);
  for (const m of found) if (!('other' in m.roles) && matches.length < MAX_MATCHES) matches.push(m);
}

/** A label printed over two lines: this cell joined with the short cell just above it, when together they are a label. */
function labelAbove(lines: L[], li: number, cell: C): { key: string; roles: Roles } | null {
  if (cell.tokens.length > 3) return null;
  for (let j = li - 1; j >= Math.max(0, li - 2); j--) {
    const up = lines[j]!;
    if (up.page !== lines[li]!.page || lines[li]!.y - up.y > LABEL_LINES_PT) return null;
    const a = widest(up, cell.x, cell.x + cell.w);
    if (!a) continue;
    if (a.tokens.length > 3 || /\d/.test(a.text)) return null;
    const key = normalizeLabel(a.text + cell.text);
    const roles = LABELS.get(key);
    return roles ? { key, roles } : null;
  }
  return null;
}

/** The cell of a line that overlaps the span [x0, x1] the most, or null. Cells of a line are in order and apart. */
export function widest(line: L, x0: number, x1: number): C | null {
  const cells = line.cells;
  let lo = 0;
  let hi = cells.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cells[mid]!.x + cells[mid]!.w < x0 - SLACK_PT) lo = mid + 1;
    else hi = mid;
  }
  let best: C | null = null;
  let most = 0;
  for (let i = lo; i < cells.length && cells[i]!.x <= x1 + SLACK_PT; i++) {
    const c = cells[i]!;
    const overlap = Math.min(c.x + c.w, x1 + SLACK_PT) - Math.max(c.x, x0 - SLACK_PT);
    if (overlap > most) {
      most = overlap;
      best = c;
    }
  }
  return best;
}

/**
 * The cell under a label (`li`, `cell`). Under a header row: in the first row below it, within BELOW_PT, with
 * anything under its labels (lines holding only labels are skipped, and a row may span lines ROW_PT apart, for a cell
 * printed on two lines); an empty place, or a label, in that row gives null, never a cell further down. Under a label
 * alone on its line: the first cell below it, unless that cell is another label.
 */
export function below(doc: Doc, li: number, cell: C): C | null {
  const line = doc.lines[li]!;
  if (line.header) {
    let found: C | null = null;
    for (const next of rowBelow(doc.lines, li)) found ??= widest(next, cell.x, cell.x + cell.w);
    return found && !found.labelLike ? found : null;
  }
  for (let j = li + 1; j < doc.lines.length; j++) {
    const next = doc.lines[j]!;
    if (next.page !== line.page || next.y - line.y > BELOW_PT) break;
    const c = widest(next, cell.x, cell.x + cell.w);
    if (c) return c.labelLike ? null : c;
  }
  return null;
}

/** The lines of the row under line `li`: from the first line within BELOW_PT with anything under its cells, not only labels, to ROW_PT below that. */
function rowBelow(lines: L[], li: number): L[] {
  const line = lines[li]!;
  const row: L[] = [];
  for (let j = li + 1; j < lines.length; j++) {
    const next = lines[j]!;
    if (next.page !== line.page || next.y - line.y > BELOW_PT || (row.length > 0 && next.y - row[0]!.y > ROW_PT)) break;
    if (row.length === 0 && (next.cells.every((c) => c.labelLike) || !line.cells.some((s) => widest(next, s.x, s.x + s.w)))) continue;
    row.push(next);
  }
  return row;
}

/**
 * A header row: labels over a row of values, read column by column. A line with no digits whose cells are mostly
 * labels (two at least); or a label beside other text, when the row below has values under the label and under
 * another of its cells ("Cust. PO || Freight Name" over "SPR-PROMO || Freight Lines").
 */
function isHeaderRow(lines: L[], li: number): boolean {
  const cells = lines[li]!.cells;
  const labelled = cells.filter((c) => c.labelLike).length;
  if (labelled === 0 || cells.length < 2 || cells.some((c) => /\d/.test(c.text))) return false;
  if (labelled >= 2 && labelled * 2 >= cells.length) return true;
  const row = rowBelow(lines, li);
  const valued = cells.filter((c) => row.some((r) => (widest(r, c.x, c.x + c.w)?.labelLike ?? true) === false));
  return valued.length >= 2 && valued.some((c) => c.labelLike);
}

/** The next cell after `ci` on the line, passing over a cell that only says the currency. */
export function rightOf(line: L, ci: number): C | null {
  for (let i = ci + 1; i < line.cells.length; i++) if (!CURRENCY_ONLY.test(line.cells[i]!.text.trim())) return line.cells[i]!;
  return null;
}

/**
 * Where a label's value may be, in order: the rest of its cell (and only there, when the cell holds more); else the
 * cells after it on a line that is not a header row (the next one, then for an amount the ones after, up to another
 * label), then the cell under the label.
 */
export function valuesOf(doc: Doc, m: Match): Value[] {
  let out = doc.values.get(m);
  if (out) return out;
  out = [];
  doc.values.set(m, out);
  if (m.rest !== '') out.push({ text: m.rest, below: false, far: false });
  if (m.rest !== '' || m.start > 0) return out; // only its own cell; or a label inside a sentence, with nothing after it
  const line = doc.lines[m.li]!;
  if (!line.header) {
    // The cells after the label, up to the next label; a cell that only says the currency is put before the next one.
    let currency = '';
    for (let i = m.ci + 1; i < Math.min(line.cells.length, m.ci + 1 + MAX_BESIDE); i++) {
      const c = line.cells[i]!;
      if (CURRENCY_ONLY.test(c.text.trim())) {
        currency = `${c.text.trim()} `;
        continue;
      }
      if (c.labelLike) break;
      out.push({ text: currency + c.text, below: false, far: out.length > 0 });
      currency = '';
    }
  }
  const under = below(doc, m.li, line.cells[m.ci]!);
  if (under) out.push({ text: under.text, below: true, far: false });
  return out;
}
