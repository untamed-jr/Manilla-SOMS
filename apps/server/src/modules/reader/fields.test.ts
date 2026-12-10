// Fast checks of each rule of findFields on words placed by hand: 10 points tall, 6 points per character, one
// 6-point space between the words of a cell, and wide gaps between cells (see layout.ts).
import { describe, expect, it } from 'vitest';
import type { PageWords, Word } from './extract.ts';
import { findFields, type FindContext, type Hint } from './fields.ts';
import { findParts } from './split.ts';

/** A cell of text at (x, y): its words one space apart. */
function cell(text: string, x: number, y: number, page = 1): Word[] {
  const out: Word[] = [];
  let at = x;
  for (const part of text.split(' ')) {
    if (part === '') continue;
    out.push({ page, x: at, y, w: part.length * 6, h: 10, text: part });
    at += part.length * 6 + 6;
  }
  return out;
}
type C = [string, number, number, number?];
function doc(...cells: C[]): PageWords[] {
  const words = cells.flatMap(([text, x, y, page]) => cell(text, x, y, page));
  const pages = [...new Set(words.map((w) => w.page))].sort((a, b) => a - b);
  return pages.map((page) => ({ page, words: words.filter((w) => w.page === page), picture: false }));
}

const CTX: FindContext = {
  vendors: [{ id: 'v1', name: 'Cedar Ridge Supply', spellings: [] }],
  markers: new Map(),
  hints: [],
  orgName: 'Maple Street Clinic',
  today: '2027-04-01',
};
const find = (pages: PageWords[], over: Partial<FindContext> = {}) => findFields(pages, { ...CTX, ...over });
const fields = (...cells: C[]) => find(doc(...cells)).fields;
const INVOICE: C = ['INVOICE', 400, 20];

describe('values beside a label', () => {
  it('reads the rest of the cell, or the next cell, skipping a cell that only says the currency', () => {
    const f = fields(
      INVOICE,
      ['Invoice Number: CR-1', 20, 60],
      ['Invoice Date', 20, 80],
      ['3/9/2027', 200, 80],
      ['Invoice Total :', 20, 100],
      ['USD', 200, 100],
      ['-264.10', 260, 100],
    );
    expect(f).toMatchObject({ number: 'CR-1', date: '2027-03-09', totalCents: -26410 });
  });

  it('a label inside a cell counts only with its value after it in that cell', () => {
    const f = fields(INVOICE, ['Sold to Maple Total: $15.00', 20, 60], ['ACCOUNT 18 - QUOTE THE INVOICE #', 20, 80], ['KLM07', 300, 80]);
    expect(f.totalCents).toBe(1500);
    expect(f.number).toBeNull();
  });

  it('a value that is not right for the detail gives blank, and the next cell is not tried', () => {
    const f = fields(
      INVOICE,
      ['Invoice Number: see below', 20, 60],
      ['CR-1', 200, 60],
      ['Invoice Date: soon', 20, 80],
      ['3/9/2027', 200, 80],
    );
    expect(f.number).toBeNull();
    expect(f.date).toBeNull();
  });

  it('a label followed by another label gives blank', () => {
    expect(fields(INVOICE, ['PO Number:', 20, 60], ['Terms:', 200, 60], ['Net 30', 300, 60]).poNumber).toBeNull();
  });
});

describe('values under a label', () => {
  it('reads a header row over a value row, column by column', () => {
    const f = fields(
      INVOICE,
      ['Customer PO', 20, 60],
      ['Ship Via', 120, 60],
      ['Invoice Date', 220, 60],
      ['Due Date', 320, 60],
      ['SMITH-1', 20, 72],
      ['TRUCK', 120, 72],
      ['03/09/2027', 226, 72],
      ['04/08/2027', 320, 72],
    );
    expect(f).toMatchObject({ poNumber: 'SMITH-1', date: '2027-03-09' });
  });

  it('an empty column in the value row gives blank, not a cell further down', () => {
    const f = fields(INVOICE, ['Purchase Order', 20, 60], ['Customer ID', 140, 60], ['818001', 140, 72], ['Comments', 20, 90]);
    expect(f.poNumber).toBeNull();
  });

  it('a value row may have a cell of two lines a few points apart', () => {
    const f = fields(
      INVOICE,
      ['Cust. PO', 20, 60],
      ['Freight Name', 140, 60],
      ['Freight Lines Inc', 140, 72],
      ['SPR-PROMO', 20, 79],
      ['508812', 140, 85],
    );
    expect(f.poNumber).toBe('SPR-PROMO');
  });

  it('a second header line under the first is skipped', () => {
    const f = fields(
      INVOICE,
      ['PO NUMBER', 20, 60],
      ['SHIP VIA', 120, 60],
      ['ORDER', 220, 60],
      ['DATE', 220, 70],
      ['38110-X', 20, 88],
      ['GROUND', 120, 88],
      ['8/21/2027', 220, 88],
    );
    expect(f.poNumber).toBe('38110-X');
  });

  it('nothing further than 40 points below is taken', () => {
    expect(fields(INVOICE, ['Customer PO', 20, 60], ['Terms', 120, 60], ['RIVER-1', 20, 101]).poNumber).toBeNull();
    expect(fields(INVOICE, ['Customer PO', 20, 60], ['Terms', 120, 60], ['RIVER-1', 20, 99]).poNumber).toBe('RIVER-1');
  });

  it('a label alone on its line reads the value under it, but not a label under it', () => {
    expect(fields(INVOICE, ['Total Due This Invoice', 300, 60], ['$40.00', 330, 72]).totalCents).toBe(4000);
    expect(fields(INVOICE, ['PO#', 300, 60], ['Memo', 300, 70], ['Routine', 400, 70]).poNumber).toBeNull();
    expect(fields(INVOICE, ['PO Number:', 300, 60], ['Service Visit No:', 300, 70], ['1250', 420, 70]).poNumber).toBeNull();
  });

  it('a value under the label must overlap it', () => {
    expect(fields(INVOICE, ['PO#', 300, 60], ['RIVER-1', 330, 72]).poNumber).toBeNull();
    expect(fields(INVOICE, ['PO#', 300, 60], ['RIVER-1', 319, 72]).poNumber).toBe('RIVER-1');
  });

  it('a label in the value row is no value, and the search stops at that row', () => {
    const f = fields(
      INVOICE,
      ['Customer PO', 20, 60],
      ['Terms', 120, 60],
      ['INV:123 PO:', 20, 72],
      ['Net 30', 120, 72],
      ['Shipping', 20, 90],
    );
    expect(f.poNumber).toBeNull();
  });

  it('a cell ending in a label is no value ("Club Account #")', () => {
    expect(fields(INVOICE, ['PO#', 300, 60], ['Club Account #', 300, 72]).poNumber).toBeNull();
    expect(
      fields(INVOICE, ['Customer PO', 20, 60], ['Ship Via', 120, 60], ['Sales Total:', 20, 72], ['TRUCK 2', 120, 72]).poNumber,
    ).toBeNull();
  });

  it('one label beside other text is a header row only when values sit under both', () => {
    expect(fields(INVOICE, ['PO Number', 20, 60], ['Job Name', 120, 60], ['11522', 20, 72], ['Smith Clinic', 120, 72]).poNumber).toBe(
      '11522',
    );
    expect(fields(INVOICE, ['PO Number', 20, 60], ['Job Name', 120, 60]).poNumber).toBe('Job Name');
  });

  it('a label printed over two lines is read as one ("ORDER" over "DATE" is the order date)', () => {
    const f = fields(
      INVOICE,
      ['ORDER', 20, 60],
      ['INVOICE', 120, 60],
      ['DATE', 20, 70],
      ['DATE', 120, 70],
      ['8/21/2027', 20, 88],
      ['7/14/2027', 120, 88],
    );
    expect(f.date).toBe('2027-07-14');
    expect(fields(INVOICE, ['ORDER', 20, 60], ['DATE', 20, 70], ['8/21/2027', 20, 88]).date).toBeNull();
  });
});

describe('what is ignored', () => {
  it('words drawn twice for bold type are read once', () => {
    const pages = doc(INVOICE, ['Invoice Number:', 20, 60], ['CR-1', 200, 60]);
    pages[0]!.words.push(...cell('Invoice Number:', 20.3, 60.2), ...cell('CR-1', 200.4, 60.1));
    expect(find(pages).fields.number).toBe('CR-1');
  });

  it('a glyph read as no character (a dash in some PDFs) leaves the words around it apart', () => {
    expect(fields(['Invoice number 7C2D11AA \u0000 0007', 20, 60]).number).toBe('7C2D11AA 0007');
    expect(fields(['Invoice number 7C2D11AA\u0000', 20, 60]).number).toBe('7C2D11AA');
  });

  it('an unmasked card number never fills a detail', () => {
    for (const cells of [
      [['PO 4111111111111111', 20, 60]],
      [
        ['PO:', 20, 60],
        ['4111 1111 1111 1111', 200, 60],
      ],
      [
        ['Invoice No:', 20, 60],
        ['4111-1111-1111-1111', 200, 60],
      ],
    ] as C[][]) {
      const f = fields(INVOICE, ...cells);
      expect(f.poNumber).toBeNull();
      expect(f.number).toBeNull();
    }
  });

  it('a masked card line is ignored entirely', () => {
    for (const masked of [
      'Paid \u00b7\u00b7\u00b7\u00b7 9012 Total: $9.00',
      'Card XXXX-XXXX-1234',
      'Paid **** 5678 Total: $9.00',
      'Visa ending in 4321',
      'Card Number: 4321',
    ]) {
      const f = fields(INVOICE, [masked, 20, 60], ['Invoice Number: 98765432', 20, 100]);
      expect(f.totalCents).toBeNull();
      expect(f.number).toBe('98765432');
    }
  });

  it('page numbers, account and customer numbers are not the invoice number', () => {
    const f = fields(
      INVOICE,
      ['Page 1 of 2', 400, 40],
      ['Account Number: 5521', 20, 60],
      ['Customer No: 7720', 20, 80],
      ['Order Number: 8841', 20, 100],
    );
    expect(f.number).toBeNull();
  });

  it('a "PO Box" is not a PO', () => {
    expect(fields(INVOICE, ['PO Box 418', 20, 60], ['P.O. BOX 912,', 20, 80]).poNumber).toBeNull();
  });
});

describe('the number', () => {
  it('a labelled number wins over a number under the title, and the first in reading order wins', () => {
    const f = fields(['INVOICE', 400, 20], ['# T-1', 400, 32], ['Invoice No: A-200', 20, 60], ['Invoice No: B-300', 20, 80]);
    expect(f.number).toBe('A-200');
  });

  it('a number after the title, in its cell or the next one', () => {
    expect(fields(['Invoice 0005513', 380, 20]).number).toBe('0005513');
    expect(fields(['Invoice', 380, 20], ['QX5521', 460, 20]).number).toBe('QX5521');
    expect(fields(['Invoice', 380, 20], ['Invoice Date', 460, 20], ['3/9/2027', 460, 32]).number).toBeNull();
  });

  it('a phone number under the title is not the number', () => {
    expect(fields(['Invoice', 400, 20], ['800-555-0142', 400, 40]).number).toBeNull();
    expect(fields(['Invoice', 400, 20], ['(800) 555-0142', 400, 40]).number).toBeNull();
  });

  it('a number under the title is read up to 60 points below it, skipping lines beside it', () => {
    expect(fields(['Invoice', 400, 20], ['12 Main St', 20, 40], ['#QS-47', 410, 79]).number).toBe('QS-47');
    expect(fields(['Invoice', 400, 20], ['#QS-47', 410, 81]).number).toBeNull();
  });

  it('"Reference No." is read only on an invoice, "Receipt No" only on a bill that is not a receipt', () => {
    expect(fields(INVOICE, ['Reference No.: R-77', 20, 60]).number).toBe('R-77');
    expect(fields(['CREDIT MEMO', 400, 20], ['Reference No.: R-77', 20, 60]).number).toBeNull();
    const bill = fields(['Service Receipt', 400, 20], ['Receipt No: SR-9', 20, 60], ['Balance Due: 9.00', 20, 80]);
    expect(bill.number).toBe('SR-9');
    const receipt = fields(['Receipt', 400, 20], ['Receipt No: SR-9', 20, 60], ['Amount paid: 9.00', 20, 80]);
    expect(receipt.number).toBeNull();
  });

  it('a strong label wins over "Reference No." and "Receipt No" printed above it', () => {
    expect(fields(INVOICE, ['Reference No.: R-77', 20, 60], ['Invoice No: A-200', 20, 80]).number).toBe('A-200');
  });
});

describe('the date', () => {
  it('"Invoice Date" wins over a plain "Date" above it; due, order and print dates are never taken', () => {
    expect(fields(INVOICE, ['Date: 1/2/2027', 20, 50], ['Invoice Date: 3/9/2027', 20, 60]).date).toBe('2027-03-09');
    expect(fields(INVOICE, ['Date: 1/2/2027', 20, 50], ['Date: 3/9/2027', 20, 60]).date).toBe('2027-01-02');
    expect(
      fields(INVOICE, ['Due Date: 1/2/2027', 20, 50], ['Order Date 1/3/2027', 20, 60], ['Printed on: 1/4/2027', 20, 70]).date,
    ).toBeNull();
  });

  it('a receipt takes the payment date, not the date of the invoice it pays', () => {
    const f = fields(
      ['Receipt', 400, 20],
      ['Invoice Date: 1/2/2027', 20, 50],
      ['Date: 1/3/2027', 20, 60],
      ['Date paid: 1/9/2027', 20, 70],
      ['Amount paid: 5.00', 20, 80],
    );
    expect(f.date).toBe('2027-01-09');
    expect(fields(['Receipt', 400, 20], ['Invoice Date: 1/2/2027', 20, 50], ['Amount paid: 5.00', 20, 80]).date).toBeNull();
  });
});

describe('the PO', () => {
  it('a PO label wins over "Your Order", and a PO longer than 40 characters is blank', () => {
    expect(fields(INVOICE, ['Your Order: Y-1', 20, 50], ['Customer PO: C-1', 20, 60]).poNumber).toBe('C-1');
    expect(fields(INVOICE, ['Your Order: Y-1', 20, 50]).poNumber).toBe('Y-1');
    expect(fields(INVOICE, ['PO: ' + 'A'.repeat(41), 20, 50]).poNumber).toBeNull();
  });

  it('a value in the rehab pattern alone is used only when no PO is labelled, and only if it is the only one', () => {
    expect(fields(INVOICE, ['12345-PM', 20, 50]).poNumber).toBe('12345-PM');
    expect(fields(INVOICE, ['12345PM', 20, 50], ['12345PM', 20, 70]).poNumber).toBe('12345PM');
    expect(fields(INVOICE, ['12345-PM', 20, 50], ['54321-PM', 20, 70]).poNumber).toBeNull();
    expect(fields(INVOICE, ['12345-PM', 20, 50], ['PO: C-1', 20, 70]).poNumber).toBe('C-1');
    expect(fields(INVOICE, ['Ref 12345-PM', 20, 50], ['123456-PM', 20, 70], ['1234-PM', 20, 90]).poNumber).toBeNull();
  });
});

describe('the total', () => {
  it('the strongest label wins: "Invoice Total" over "Total" over "Amount Due"; never a subtotal', () => {
    const top: C[] = [INVOICE, ['Subtotal: 900.00', 20, 50], ['Amount Due: 5.00', 20, 60]];
    expect(fields(...top).totalCents).toBe(500);
    expect(fields(...top, ['Total: 950.00', 20, 70]).totalCents).toBe(95000);
    expect(fields(...top, ['Invoice Total: 960.00', 20, 40], ['Total: 950.00', 20, 70]).totalCents).toBe(96000);
  });

  it('a bare number beside a total label is a quantity, not dollars', () => {
    expect(fields(INVOICE, ['Total', 20, 60], ['12', 120, 60], ['$77.00', 200, 60]).totalCents).toBe(7700);
    expect(fields(INVOICE, ['Total', 20, 60], ['12', 120, 60]).totalCents).toBeNull();
    expect(fields(INVOICE, ['Total: 12', 20, 60]).totalCents).toBeNull();
    expect(fields(INVOICE, ['Total', 20, 60], ['$', 120, 60], ['640', 140, 60]).totalCents).toBe(64000);
    expect(fields(INVOICE, ['Total', 20, 60], ['USD 640', 120, 60]).totalCents).toBe(64000);
  });

  it('a total of a statement is the new charges, never a balance carried over', () => {
    const statement: C[] = [
      INVOICE,
      ['Previous Balance', 20, 60],
      ['$100.00', 200, 60],
      ['Total Amount Due', 20, 100],
      ['$140.00', 200, 100],
    ];
    expect(fields(...statement).totalCents).toBeNull();
    expect(fields(...statement, ['New Charges', 20, 80], ['$40.00', 200, 80]).totalCents).toBe(4000);
    expect(fields(...statement, ['Current Charges', 20, 80], ['$40.00', 200, 80]).totalCents).toBe(4000);
    expect(fields(INVOICE, ['Total Amount Due', 20, 100], ['$140.00', 200, 100]).totalCents).toBe(14000);
  });

  it('with labels of the same strength, the later page wins, then the lower one on the page', () => {
    expect(find(doc(INVOICE, ['Total: 1.00', 20, 500], ['Total: 9.00', 20, 100, 2])).fields.totalCents).toBe(900);
    expect(fields(INVOICE, ['Total: 2.00', 20, 500], ['Total: 1.00', 20, 100]).totalCents).toBe(200);
  });

  it('a "Total" under a "Charges" heading is not the total', () => {
    const f = fields(
      INVOICE,
      ['Total', 300, 300],
      ['$90.00', 400, 300],
      ['Charges', 20, 400],
      ['Freight', 20, 412],
      ['1.00', 120, 412],
      ['Total', 20, 424],
      ['1.00', 120, 424],
    );
    expect(f.totalCents).toBe(9000);
    expect(fields(INVOICE, ['Charges', 20, 380], ['Total', 20, 424], ['1.00', 120, 424]).totalCents).toBe(100);
  });

  it('the "Total" column of an item table of three columns or more, with two rows or more, is not the total', () => {
    const table: C[] = [
      ['Item', 20, 100],
      ['Qty', 200, 100],
      ['Price', 260, 100],
      ['Total', 340, 100],
      ['Bolt', 20, 112],
      ['2', 200, 112],
      ['$4.00', 260, 112],
      ['$8.00', 340, 112],
      ['Nut', 20, 124],
      ['3', 200, 124],
      ['$1.00', 260, 124],
      ['$3.00', 340, 124],
    ];
    expect(fields(INVOICE, ...table, ['Amount Due', 300, 300], ['$11.00', 400, 300]).totalCents).toBe(1100);
    expect(fields(INVOICE, ...table).totalCents).toBeNull();
    expect(fields(INVOICE, ...table.slice(0, 8), ['Amount Due', 300, 300], ['$9.00', 400, 300]).totalCents).toBe(900);
    expect(
      fields(
        INVOICE,
        ['Date', 20, 100],
        ['PO', 200, 100],
        ['Total', 340, 100],
        ['3/9/2027', 20, 112],
        ['A-1', 200, 112],
        ['$8.00', 340, 112],
      ).totalCents,
    ).toBe(800);
  });

  it('a "Total" column of an item table is not the total', () => {
    const items: C[] = [
      ['Ln', 20, 100],
      ['Item', 60, 100],
      ['Qty', 200, 100],
      ['Price', 260, 100],
      ['Total', 340, 100],
      ['1', 20, 112],
      ['Bolt', 60, 112],
      ['2', 200, 112],
      ['$4.00', 260, 112],
      ['$8.00', 340, 112],
    ];
    expect(fields(INVOICE, ...items, ['Amount Due', 300, 300], ['$9.00', 400, 300]).totalCents).toBe(900);
    expect(fields(INVOICE, ['Qty', 200, 100], ['Total', 340, 100], ['2', 200, 112], ['$8.00', 340, 112]).totalCents).toBe(800);
  });

  it('a credit memo is filled in below zero whatever the sign printed; a negative total makes a credit memo', () => {
    expect(find(doc(['Credit Memo', 400, 20], ['Total: 5.00', 20, 60]))).toMatchObject({
      type: 'credit_memo',
      fields: { totalCents: -500 },
    });
    expect(find(doc(INVOICE, ['Total: (5.00)', 20, 60]))).toMatchObject({ type: 'credit_memo', fields: { totalCents: -500 } });
    expect(find(doc(['Credit Memo', 400, 20], ['Total: 0.00', 20, 60])).fields.totalCents).toBe(0);
  });

  it('with no total label: amounts that look like money only, the one that is the sum of the others, or the only one', () => {
    expect(
      fields(INVOICE, ['Item', 20, 60], ['$', 200, 60], ['250', 230, 60], ['Fee', 20, 80], ['390.00', 230, 80], ['$640', 230, 100])
        .totalCents,
    ).toBe(64000);
    expect(
      fields(INVOICE, ['Thanks', 20, 60], ['$180.00', 230, 60], ['27031', 230, 80], ['USD', 200, 100], ['12', 230, 100]).totalCents,
    ).toBeNull();
    expect(fields(INVOICE, ['Thanks', 20, 60], ['$180.00', 230, 60], ['27031', 230, 80]).totalCents).toBe(18000);
    expect(fields(INVOICE, ['$180.00', 230, 60], ['$80.00', 230, 80]).totalCents).toBeNull();
    expect(fields(INVOICE).totalCents).toBeNull();
  });

  it('a total label whose value cannot be read gives blank, without guessing from other amounts', () => {
    expect(fields(INVOICE, ['Total: see attached', 20, 60], ['$180.00', 230, 80]).totalCents).toBeNull();
  });
});

describe('the type', () => {
  const type = (...cells: C[]) => find(doc(...cells)).type;

  it('credit memo by its title, over invoice labels', () => {
    expect(type(['CREDIT MEMO', 400, 20], ['Invoice Number: 1001', 20, 60])).toBe('credit_memo');
    expect(type(['Credit Note', 400, 20])).toBe('credit_memo');
    expect(type(['Credit Memos', 400, 20])).toBe('credit_memo');
  });

  it('receipt by its title or by an amount paid above zero, unless a balance is due', () => {
    expect(type(['PAYMENT RECEIPT', 300, 200])).toBe('receipt');
    expect(type(['Cash Receipts Journal', 20, 20])).toBe('receipt');
    expect(type(['Amount Paid: 5.00', 20, 60])).toBe('receipt');
    expect(type(['Amount Paid: 0.00', 20, 60])).toBeNull();
    expect(type(['Service Receipt', 300, 20], ['Balance Due: 96.40', 20, 60])).toBe('invoice');
    expect(type(['Service Receipt', 300, 20], ['Balance Due: 0.00', 20, 60])).toBe('receipt');
    expect(type(INVOICE, ['Amount Paid: 5.00', 20, 60])).toBe('invoice');
  });

  it('a title counts only in the top half of the first page, and not inside a sentence', () => {
    expect(type(['Receipt', 300, 420])).toBeNull();
    expect(type(['Terms:', 300, 60], ['Due on Receipt', 400, 60])).toBeNull();
    expect(type(['Pay upon receipt', 300, 60])).toBeNull();
    expect(find(doc(['Notes', 20, 20], ['Receipt', 300, 20, 2])).type).toBeNull();
  });

  it('invoice by its title, a "Cash Sale", or an invoice label; otherwise unsure', () => {
    expect(type(['Sales Invoice', 400, 20])).toBe('invoice');
    expect(type(['I N V O I C E', 400, 20])).toBe('invoice');
    expect(type(['Cash', 400, 20], ['Sale', 460, 20])).toBe('invoice');
    expect(type(['Invoice #: 77', 20, 60])).toBe('invoice');
    expect(type(['Retail Sales Order', 400, 20], ['Order No.: SO-1', 20, 60])).toBeNull();
    expect(type(['Statement', 400, 20])).toBeNull();
  });
});

describe('a receipt: the invoices it pays', () => {
  const rec: C = ['Receipt', 400, 20];

  it('lists the values beside the label, separated by commas', () => {
    expect(fields(rec, ['Invoices: A-100, A-101 ; A-102', 20, 60]).paidInvoiceNumbers).toEqual(['A-100', 'A-101', 'A-102']);
  });

  it('lists a column of numbers, skipping other cells, until a gap of more than 40 points', () => {
    const f = fields(
      rec,
      ['Invoice Number', 20, 100],
      ['Bank: B', 20, 112],
      ['A-100', 24, 124],
      ['3/9/2027', 20, 136],
      ['$5.00', 20, 148],
      ['A-100', 24, 160],
      ['A-101', 24, 172],
      ['A-102', 24, 213],
    );
    expect(f.paidInvoiceNumbers).toEqual(['A-100', 'A-101']);
  });

  it('reads the column of a plain "Invoice" header, and never the receipt number or a reference', () => {
    const f = fields(
      ['Receipt', 400, 20],
      ['Receipt Number: R-55', 20, 50],
      ['Reference: R-99', 20, 60],
      ['INVOICE', 20, 100],
      ['AMOUNT', 300, 100],
      ['61208', 20, 112],
      ['$8.00', 300, 112],
    );
    expect(f.paidInvoiceNumbers).toEqual(['61208']);
  });

  it('an invoice lists no paid invoices', () => {
    expect(fields(INVOICE, ['Invoices: A-100', 20, 60]).paidInvoiceNumbers).toEqual([]);
  });

  it('the amount: "Amount Paid" over "Payment Amount" over "Total" over "Subtotal"', () => {
    expect(fields(rec, ['Subtotal: 1.00', 20, 50]).totalCents).toBe(100);
    expect(fields(rec, ['Subtotal: 1.00', 20, 50], ['Total: 2.00', 20, 60]).totalCents).toBe(200);
    expect(fields(rec, ['Payment Amount: 3.00', 20, 40], ['Subtotal: 1.00', 20, 50], ['Total: 2.00', 20, 60]).totalCents).toBe(300);
    expect(fields(rec, ['Amount Received: 4.00', 20, 30], ['Payment Amount: 3.00', 20, 40], ['Total: 2.00', 20, 60]).totalCents).toBe(400);
  });
});

describe('learned hints', () => {
  const layout: C[] = [
    INVOICE,
    ['Cedar Ridge Supply', 20, 20],
    ['Ticket', 20, 60],
    ['Visit', 120, 60],
    ['TK-501', 20, 72],
    ['3/9/2027', 120, 72],
    ['Charge: 12.50', 20, 100],
    ['Job: J-7', 20, 120],
  ];
  const hint = (field: Hint['field'], anchor: string, relation: Hint['relation'], docType: Hint['docType'] = 'invoice'): Hint => ({
    vendorId: 'v1',
    docType,
    field,
    anchor,
    relation,
  });

  it('reads each detail by the label the person taught, beside or under it', () => {
    const hints = [
      hint('number', 'ticket', 'below'),
      hint('date', 'visit', 'below'),
      hint('total', 'charge', 'right'),
      hint('po', 'job', 'right', null),
    ];
    expect(find(doc(...layout), { hints }).fields).toMatchObject({
      number: 'TK-501',
      date: '2027-03-09',
      totalCents: 1250,
      poNumber: 'J-7',
    });
    expect(find(doc(...layout)).fields).toMatchObject({ number: null, date: null, poNumber: null });
  });

  it('a hint that finds nothing leaves the general rules', () => {
    const f = find(doc(...layout, ['Invoice No: A-200', 20, 140]), {
      hints: [hint('number', 'nothere', 'right'), hint('number', 'job', 'below')],
    }).fields;
    expect(f.number).toBe('A-200');
  });

  it('a hint is used only once the vendor is known', () => {
    const noVendor = layout.filter(([t]) => t !== 'Cedar Ridge Supply');
    expect(find(doc(...noVendor), { hints: [hint('number', 'ticket', 'below')] }).fields.number).toBeNull();
  });
});

/**
 * The quickest of three runs, in milliseconds: the time on a running server, not the first run's compiling, and not
 * held up by other test files running in parallel on the same machine.
 */
function fastestMs(run: () => unknown): number {
  let fastest = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    run();
    fastest = Math.min(fastest, performance.now() - t0);
  }
  return fastest;
}

describe('hostile text', () => {
  it('20,000 words of repeated symbols, in 200-character cells, are handled in in well under a second', () => {
    const symbols = ['$', '(', ')', '-', ':', '#', '.', ',', '/', '*', 'X', '0', '1'];
    // Every seventh word a label, so every rule runs on every line.
    const labels = ['Total', 'Date', 'PO', 'Invoice', 'Customer PO', 'Amount Due'];
    const words: Word[] = [];
    for (let i = 0; i < 20_000; i++) {
      const text = i % 7 === 0 ? labels[i % labels.length]! : symbols[i % symbols.length]!.repeat(i % 3 === 0 ? 200 : 1 + (i % 7));
      words.push({ page: 1 + (i % 3), x: (i % 40) * 14, y: Math.floor(i / 40) % 700, w: 12, h: 10, text });
    }
    const pages = [1, 2, 3].map((page) => ({ page, words: words.filter((w) => w.page === page), picture: false }));
    expect(fastestMs(() => (find(pages), findParts(pages)))).toBeLessThan(500);
  });

  it('20,000 words in cells of 180 to 200 characters made of many tiny words are handled in in well under a second', () => {
    const texts = [
      '9 '.repeat(95).trim(),
      'a:a:'.repeat(48),
      'Mar 1 '.repeat(32).trim(),
      'Total Date PO '.repeat(14).trim(),
      '$ 1 '.repeat(48).trim(),
      '# - '.repeat(48).trim(),
    ];
    const words: Word[] = [];
    for (let i = 0; words.length < 20_000; i++) {
      const page = 1 + (i % 3);
      for (const w of cell(texts[i % texts.length]!, (i % 2) * 300, (Math.floor(i / 6) * 12) % 720, page))
        if (words.length < 20_000) words.push(w);
    }
    const pages = [1, 2, 3].map((page) => ({ page, words: words.filter((w) => w.page === page), picture: false }));
    expect(fastestMs(() => (find(pages), findParts(pages)))).toBeLessThan(500);
  });
});
