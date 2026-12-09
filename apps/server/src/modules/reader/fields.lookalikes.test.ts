// The reader on invented lookalike documents (test/lookalikes.ts), one per layout pattern of the plan's Task 3:
// each is drawn with pdf-lib, read with extractText, then given to findFields and findParts.
import { beforeAll, describe, expect, it } from 'vitest';
import { extractText, type PageWords } from './extract.ts';
import { findFields, type Hint, type ReadType } from './fields.ts';
import { findParts } from './split.ts';
import { lookalikeBook, LOOKALIKES, type LookalikeName } from './test/lookalikes.ts';

const TODAY = '2027-04-01';
const ORG = 'Maple Street Clinic';
const VENDORS = [
  { id: 'cedar', name: 'Cedar Ridge Supply', spellings: [] },
  { id: 'harbor', name: 'Harbor Mobility', spellings: ['Harbour Mobility Group'] },
  { id: 'northwind', name: 'Northwind Medical', spellings: [] },
  { id: 'bluebird', name: 'Bluebird Hosting', spellings: [] },
  { id: 'alder', name: 'Alder Pest Control', spellings: [] },
  { id: 'juniper', name: 'Juniper Health', spellings: [] },
];
const ctx = (over: Partial<Parameters<typeof findFields>[1]> = {}) => ({
  vendors: VENDORS,
  markers: new Map<string, string>(),
  hints: [] as Hint[],
  orgName: ORG,
  today: TODAY,
  ...over,
});

let pagesOf: (name: LookalikeName, first?: number, last?: number) => PageWords[];

beforeAll(async () => {
  const { pdf, ranges } = await lookalikeBook();
  const total = Object.values(ranges).reduce((n, r) => Math.max(n, r.last), 0);
  const read = await extractText(pdf, { pages: Array.from({ length: total }, (_, i) => i + 1) });
  if ('refused' in read) throw new Error(`refused: ${read.refused}`);
  // Each lookalike's pages, numbered from 1 as in its own file.
  pagesOf = (name, first = 1, last = LOOKALIKES[name].length) => {
    const start = ranges[name].first - 1;
    return read.pages
      .filter((p) => p.page - start >= first && p.page - start <= last)
      .map((p) => ({ ...p, page: p.page - start, words: p.words.map((w) => ({ ...w, page: w.page - start })) }));
  };
}, 60_000);

type Expected = {
  type: ReadType | null;
  vendor: string | null;
  number: string | null;
  date: string | null;
  po: string | null;
  total: number | null;
  paid?: string[];
};

const read = (name: LookalikeName, first?: number, last?: number, over = {}) => findFields(pagesOf(name, first, last), ctx(over));

function check(name: LookalikeName, want: Expected, first?: number, last?: number) {
  const got = read(name, first, last);
  expect({
    type: got.type,
    vendor: got.vendorId,
    number: got.fields.number,
    date: got.fields.date,
    po: got.fields.poNumber,
    total: got.fields.totalCents,
    paid: got.fields.paidInvoiceNumbers,
  }).toEqual({ ...want, paid: want.paid ?? [] });
  if (want.vendor) expect(got.fields.vendorName).toBe(VENDORS.find((v) => v.id === want.vendor)!.name);
  else expect(got.fields.vendorName).toBeNull();
}

describe('findFields on invented lookalikes', () => {
  it('1. label then value on one line', () => {
    check('cedarRidge', { type: 'invoice', vendor: 'cedar', number: 'CR-2044', date: '2027-03-09', po: 'RIVER-12', total: 41200 });
  });

  it('1, 9. labels in a header row over values, drawn out of order; a name in the PO cell', () => {
    check('harborHeaderRow', { type: 'invoice', vendor: 'harbor', number: 'HM-0290', date: '2027-02-26', po: 'Lindqvist', total: 105000 });
  });

  it('2, 4, 9. the number under the title; "Total" over a "Balance Due" of $0.00; "PO# 4417-3"', () => {
    check('harborTitleNumber', { type: 'invoice', vendor: 'harbor', number: 'HM-0315', date: '2027-03-02', po: '4417-3', total: 41200 });
  });

  it('2. "Document Number", not the account or order numbers', () => {
    check('northwindDocNumber', {
      type: 'invoice',
      vendor: 'northwind',
      number: '4410029',
      date: '2027-03-05',
      po: '4405-1',
      total: 34550,
    });
  });

  it('2, 9. "Reference No." on an invoice; the customer reference and the PO; not the sales order', () => {
    check('juniperReference', { type: 'invoice', vendor: 'juniper', number: 'JH20311', date: '2027-02-11', po: '4613-7', total: 8840 });
  });

  it('3. online billing: invoice number, date of issue (not the date due), the total; no PO', () => {
    check('bluebirdInvoice', { type: 'invoice', vendor: 'bluebird', number: '7C2D11AA-0007', date: '2027-02-14', po: null, total: 27500 });
  });

  it('3. its receipt: the date paid, the amount paid, and the invoice it pays (not its own receipt number)', () => {
    check('bluebirdReceipt', {
      type: 'receipt',
      vendor: 'bluebird',
      number: null,
      date: '2027-02-15',
      po: null,
      total: 27500,
      paid: ['7C2D11AA-0007'],
    });
  });

  it('4, 12. autopay: "Total Charges This Invoice", not the $0.00 "Total Due This Invoice"; a name only in the remit block is not taken', () => {
    check('northwindAutopay', { type: 'invoice', vendor: null, number: 'NM-55210', date: '2027-03-01', po: null, total: 31840 });
  });

  it('5. several totals: "Total Invoice", not the subtotal, freight or an item line; a print stamp is no date', () => {
    check('cedarSeveralTotals', {
      type: 'invoice',
      vendor: 'cedar',
      number: 'CR-6290',
      date: '2027-03-15',
      po: '031527-ANNA',
      total: 85550,
    });
  });

  it('5. a "Total" inside a Charges block on page 1 loses to "Total USD" on page 2', () => {
    check('harborCharges', { type: 'invoice', vendor: 'harbor', number: 'HM-0402', date: '2027-03-12', po: '37422-HM', total: 94815 });
  });

  it('5. "Total due less ... if paid by" and "Total Shipping Charges" are not the total', () => {
    check('alderTotalDueLess', { type: 'invoice', vendor: 'alder', number: '640271', date: '2027-03-08', po: '37530-AP', total: 158320 });
  });

  it('6, 9. a credit memo by its title although its labels say invoice; "INV:12345678 PO:" gives no PO', () => {
    check('juniperCreditMemo', { type: 'credit_memo', vendor: 'juniper', number: '51200044', date: '2027-03-05', po: null, total: -18745 });
  });

  it('6. a credit note: below zero, and its own number, not the original invoice number', () => {
    check('cedarCreditNote', {
      type: 'credit_memo',
      vendor: 'cedar',
      number: 'CRN-5512',
      date: '2027-03-07',
      po: 'SPRING-07',
      total: -61500,
    });
  });

  it('6. a credit memo printed positive is filled in below zero; an empty PO column stays blank', () => {
    check('northwindCreditMemos', {
      type: 'credit_memo',
      vendor: 'northwind',
      number: 'CR00412',
      date: '2027-02-26',
      po: null,
      total: -51290,
    });
  });

  it('7, 12. a payment receipt: the amount received and both invoices of the "Payment for" table; the vendor by a spelling', () => {
    check('harborPaymentReceipt', {
      type: 'receipt',
      vendor: 'harbor',
      number: null,
      date: '2027-03-05',
      po: null,
      total: 124000,
      paid: ['HM-0315', 'HM-0322'],
    });
  });

  it('7. a browser-printed transaction receipt; the masked card number is in no field', () => {
    check('cedarTransactionReceipt', {
      type: 'receipt',
      vendor: 'cedar',
      number: null,
      date: '2027-03-01',
      po: '03/01/27',
      total: 815000,
      paid: ['CR-2101'],
    });
    expect(JSON.stringify(read('cedarTransactionReceipt'))).not.toContain('9876');
  });

  it('7. a cash receipts journal paying two invoices and a credit memo printed "61.20-"', () => {
    check('alderCashJournal', {
      type: 'receipt',
      vendor: 'alder',
      number: null,
      date: '2027-03-02',
      po: null,
      total: 119880,
      paid: ['AP-1001-IN', 'AP-1004-CM', 'AP-1009-IN'],
    });
    expect(JSON.stringify(read('alderCashJournal'))).not.toContain('9876');
  });

  it('8, 9. a "Service Receipt" with a balance due is an invoice; its empty PO cell stays blank', () => {
    check('alderServiceBill', { type: 'invoice', vendor: 'alder', number: 'AP-7745', date: '2027-03-04', po: null, total: 9640 });
  });

  it('8. a "Cash Sale" is an invoice', () => {
    check('juniperCashSale', { type: 'invoice', vendor: 'juniper', number: 'JS-40917', date: '2027-03-06', po: '4407', total: 31075 });
  });

  it('8. a "Retail Sales Order" is unsure, and its order number and order date are not read', () => {
    check('northwindSalesOrder', { type: null, vendor: 'northwind', number: null, date: null, po: null, total: 137500 });
  });

  it('9. "Your Order" is the PO, not "Our Order"; "Total Net", not "Total MSRP" or "Total Discount"', () => {
    check('cedarYourOrder', { type: 'invoice', vendor: 'cedar', number: '771204', date: '2027-03-11', po: '37420-AL', total: 246000 });
  });

  it('9. "Customer P . O ." with broken spaces, on each invoice of a file holding two', () => {
    check(
      'harborTwoInvoices',
      { type: 'invoice', vendor: 'harbor', number: 'HM-5120-IN', date: '2027-03-01', po: '4512-2', total: 204730 },
      1,
      1,
    );
    check(
      'harborTwoInvoices',
      { type: 'invoice', vendor: 'harbor', number: 'HM-5126-IN', date: '2027-03-04', po: '4519-3', total: 61525 },
      2,
      2,
    );
  });

  it('9. a PO in the rehab pattern printed alone, with no label', () => {
    check('northwindRehab', { type: 'invoice', vendor: 'northwind', number: 'NW-88120', date: '2027-03-09', po: '37522-NW', total: 8400 });
  });

  it('10. the invoice date, not the order, ship or due date or a print or run date', () => {
    check('cedarDates', { type: 'invoice', vendor: 'cedar', number: 'CR-2318', date: '2027-03-09', po: null, total: 8400 });
  });

  it('10. an impossible day gives a blank date, not the due date', () => {
    check('cedarBadDate', { type: 'invoice', vendor: 'cedar', number: 'CR-2311', date: null, po: null, total: 8400 });
  });

  it('11. no total label: one amount alone; one amount the sum of the others; two unrelated amounts give blank', () => {
    check('juniperComments', { type: 'invoice', vendor: 'juniper', number: '27031', date: '2027-03-03', po: null, total: 18000 });
    check('juniperNoLabels', { type: 'invoice', vendor: 'juniper', number: '31907', date: '2027-01-20', po: null, total: 64000 });
    check('juniperTwoAmounts', { type: 'invoice', vendor: 'juniper', number: '31908', date: '2027-01-27', po: null, total: null });
  });

  it('12. a vendor printed only as a logo stays blank until its web address is learned', () => {
    check('bluebirdLogo', { type: 'invoice', vendor: null, number: '7C2D11AA-0009', date: '2027-03-14', po: null, total: 27500 });
    const markers = new Map([['bbhost.example', 'bluebird']]);
    expect(read('bluebirdLogo', undefined, undefined, { markers }).vendorId).toBe('bluebird');
  });

  it("12. the organization's own name is never taken, even when it is also a vendor", () => {
    const vendors = [...VENDORS, { id: 'self', name: ORG, spellings: [] }];
    expect(read('bluebirdLogo', undefined, undefined, { vendors }).vendorId).toBeNull();
  });

  it('12. two vendors equally likely give blank', () => {
    expect(read('twoVendors').vendorId).toBeNull();
  });

  it('13. a learned hint reads the number on a layout the general rules miss', () => {
    check('northwindRefCreditMemo', { type: 'credit_memo', vendor: 'northwind', number: null, date: '2027-03-04', po: null, total: -8400 });
    const hints: Hint[] = [{ vendorId: 'northwind', docType: 'credit_memo', field: 'number', anchor: 'referenceno', relation: 'right' }];
    expect(read('northwindRefCreditMemo', undefined, undefined, { hints }).fields.number).toBe('NW-CM-0042');
    // Another vendor's hint, or a hint for another type of document, is not used.
    const others: Hint[] = [
      { ...hints[0]!, vendorId: 'cedar' },
      { ...hints[0]!, docType: 'invoice' },
    ];
    expect(read('northwindRefCreditMemo', undefined, undefined, { hints: others }).fields.number).toBeNull();
  });
});

describe('findParts on invented lookalikes', () => {
  it('14. two invoices on pages 1 and 2', () => {
    expect(findParts(pagesOf('harborTwoInvoices'))).toEqual([
      { first: 1, last: 1 },
      { first: 2, last: 2 },
    ]);
  });

  it('14. a credit memo on pages 1 to 2 (fine print on page 2), then an invoice on pages 3 to 4', () => {
    const memo = pagesOf('juniperCreditMemo');
    const invoice = pagesOf('juniperInvoiceAfterMemo').map((p) => ({
      ...p,
      page: p.page + 2,
      words: p.words.map((w) => ({ ...w, page: w.page + 2 })),
    }));
    expect(findParts([...memo, ...invoice])).toEqual([
      { first: 1, last: 2 },
      { first: 3, last: 4 },
    ]);
    expect(findFields(invoice, ctx())).toMatchObject({
      type: 'invoice',
      fields: { number: '51200061', date: '2027-03-04', poNumber: '030427WREN', totalCents: 145600 },
    });
  });

  it('14. an eight-page invoice with its header on every page, plus fine print, is one document', () => {
    expect(findParts(pagesOf('cedarLongInvoice'))).toEqual([{ first: 1, last: 9 }]);
    check('cedarLongInvoice', { type: 'invoice', vendor: 'cedar', number: '42100007', date: '2027-01-29', po: null, total: 841260 });
  });

  it('14. a five-page service bill whose later pages are reports with no number is one document', () => {
    expect(findParts(pagesOf('alderServiceBill'))).toEqual([{ first: 1, last: 5 }]);
  });
});
