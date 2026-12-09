// Plan 3 Task 4: what Manila learns from a person's corrections (D6), on words placed by hand: 10 points tall, 6 points
// per character, one 6-point space between the words of a cell and wide gaps between cells.
import { describe, expect, it } from 'vitest';
import type { PageWords, Word } from './extract.ts';
import type { CachedReading } from './cache.ts';
import { learnHints, type SavedDetails } from './hints.ts';

function cell(text: string, x: number, y: number, page = 1): Word[] {
  const out: Word[] = [];
  let at = x;
  for (const part of text.split(' ')) {
    out.push({ page, x: at, y, w: part.length * 6, h: 10, text: part });
    at += part.length * 6 + 6;
  }
  return out;
}
type C = [string, number, number];
function pagesOf(...cells: C[]): PageWords[] {
  return [{ page: 1, words: cells.flatMap(([text, x, y]) => cell(text, x, y)), picture: false }];
}
const NONE = { vendorName: null, number: null, date: null, poNumber: null, totalCents: null, paidInvoiceNumbers: [] };
function reading(pages: PageWords[], fields: Partial<CachedReading['fields']> = {}): CachedReading {
  return { pages, type: 'invoice', vendorId: 'v1', fields: { ...NONE, vendorName: 'Cedar Ridge Supply', ...fields } };
}
const SAVED: SavedDetails = { type: 'invoice', vendorId: 'v1', number: 'CR-2044', date: '2027-03-09', poNumber: null, totalCents: 41200 };

describe('learnHints', () => {
  it('learns the label to the left of a corrected value, and the label above a value in a column', () => {
    const pages = pagesOf(['Bill No', 20, 60], ['CR-2044', 200, 60], ['Issued', 20, 100], ['3/9/2027', 20, 120]);
    const out = learnHints(reading(pages, { number: 'CR-9999', date: null }), { ...SAVED, totalCents: null });
    expect(out.hints).toEqual(
      expect.arrayContaining([
        { docType: 'invoice', field: 'number', anchor: 'billno', relation: 'right' },
        { docType: 'invoice', field: 'date', anchor: 'issued', relation: 'below' },
      ]),
    );
    expect(out.corrected.sort()).toEqual(['date', 'number']);
    expect(out.learned.sort()).toEqual(['date', 'number']);
  });

  it('learns the label when it shares a cell with the value, and from a typed amount', () => {
    const pages = pagesOf(['Customer Ref: HARBOR-7', 20, 60], ['Amount Owed', 20, 80], ['$412.00', 200, 80]);
    const out = learnHints(reading(pages), { ...SAVED, number: null, date: null, poNumber: 'HARBOR-7' });
    expect(out.hints).toEqual(
      expect.arrayContaining([
        { docType: 'invoice', field: 'po', anchor: 'customerref', relation: 'right' },
        { docType: 'invoice', field: 'total', anchor: 'amountowed', relation: 'right' },
      ]),
    );
  });

  it('teaches nothing from a detail the person left as read, and says it was filled', () => {
    const pages = pagesOf(['Invoice No', 20, 60], ['CR-2044', 200, 60]);
    const out = learnHints(reading(pages, { number: 'CR-2044' }), { ...SAVED, date: null, totalCents: null });
    expect(out.hints).toEqual([]);
    expect(out.filled).toEqual(['number']);
    expect(out.corrected).toEqual([]);
  });

  it('counts a corrected value that is not in the words as corrected but not learned', () => {
    const out = learnHints(reading(pagesOf(['Invoice No', 20, 60], ['CR-2044', 200, 60]), { number: 'CR-2044' }), {
      ...SAVED,
      number: 'ZZ-1',
      date: null,
      totalCents: null,
    });
    expect(out.corrected).toEqual(['number']);
    expect(out.learned).toEqual([]);
    expect(out.hints).toEqual([]);
  });

  it('never keeps a label with a run of 4 digits, or one longer than 40 characters', () => {
    const digits = learnHints(reading(pagesOf(['Account 12345 ref', 20, 60], ['CR-2044', 200, 60])), {
      ...SAVED,
      date: null,
      totalCents: null,
    });
    expect(digits.hints).toEqual([]);
    const long = learnHints(reading(pagesOf(['Please quote this number on every payment you make', 20, 60], ['CR-2044', 400, 60])), {
      ...SAVED,
      date: null,
      totalCents: null,
    });
    expect(long.hints).toEqual([]);
    const ok = learnHints(reading(pagesOf(['Ref 123', 20, 60], ['CR-2044', 200, 60])), { ...SAVED, date: null, totalCents: null });
    expect(ok.hints).toHaveLength(1);
  });

  it('learns a credit memo total from the printed amount, whatever its sign', () => {
    const out = learnHints(reading(pagesOf(['Credit Amount', 20, 60], ['$25.00', 200, 60])), {
      ...SAVED,
      type: 'credit_memo',
      number: null,
      date: null,
      totalCents: -2500,
    });
    expect(out.hints).toEqual([{ docType: 'credit_memo', field: 'total', anchor: 'creditamount', relation: 'right' }]);
  });

  it('a receipt learns only its date and amount', () => {
    const out = learnHints(reading(pagesOf(['Paid On', 20, 60], ['3/9/2027', 200, 60], ['Paid', 20, 80], ['$412.00', 200, 80])), {
      ...SAVED,
      type: 'receipt',
      number: 'IGNORED',
      poNumber: 'X-1',
    });
    expect(out.hints.map((h) => h.field).sort()).toEqual(['date', 'total']);
  });

  it('remembers up to 3 web and email domains when the vendor was not read, and none when it was', () => {
    const pages = pagesOf(
      ['Pay at www.Harbor-Mobility.example or ap@harbor-mobility.example', 20, 700],
      ['a.example b.example c.example d.example', 20, 720],
    );
    const unread = learnHints(reading(pages, { vendorName: null }), SAVED);
    expect(unread.markers).toEqual(['harbor-mobility.example', 'a.example', 'b.example']);
    expect(unread.learned).toContain('vendor');
    expect(learnHints(reading(pages), SAVED).markers).toEqual([]);
  });
});

describe('web addresses learned for a vendor', () => {
  const printed = pagesOf(['Pay at www.alder.example', 20, 40], ['Bill to Maple Clinic billing@maple-clinic.example', 20, 80]);

  it("never remembers the organization's own address, so a logo-only invoice is not tied to a vendor by it", () => {
    const unread = learnHints(reading(printed, { vendorName: null }), SAVED, 'Maple Clinic Inc.');
    expect(unread.markers).toEqual(['alder.example']);
  });

  it("when the person changes the vendor Manila filled, the document's addresses are learned for the corrected vendor too, so an address now seen for two vendors fills neither", () => {
    // Manila read vendor v1 (by an address); the person saved the document for vendor v2.
    const out = learnHints(reading(printed), { ...SAVED, vendorId: 'v2' }, 'Other Company');
    expect(out.markers).toEqual(['alder.example', 'maple-clinic.example']);
    expect(out.learned).toContain('vendor');
    // Kept as read, nothing is learned about addresses.
    expect(learnHints(reading(printed), SAVED, 'Other Company').markers).toEqual([]);
  });
});
