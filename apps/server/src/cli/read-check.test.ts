// Plan 3 Task 7: the accuracy check prints only counts. Every document here is invented and drawn by the test.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { drawPages, type Placed } from '../modules/reader/test/fixtures.ts';
import { checkFolder, formatReport, parseAnswers } from './read-check.ts';

const SLOW = { timeout: 120_000 };
const HEADER = ['file', 'pages', 'document_type', 'vendor', 'invoice_or_memo_number', 'date', 'po_number', 'total_dollars'].join('\t');
const row = (...cells: string[]) => cells.join('\t');

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'manila-readcheck-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** An invented invoice whose PO is printed under a label Manila does not know ("Site Tag"). */
const invoicePage = (number: string, po: string, total = '$412.00'): Placed[] => [
  { text: 'Cedar Ridge Supply', x: 72, top: 72, size: 18, bold: true },
  { text: 'INVOICE', x: 72, top: 110, size: 14, bold: true },
  { text: 'Invoice Number:', x: 72, top: 150 },
  { text: number, x: 230, top: 150 },
  { text: 'Invoice Date:', x: 72, top: 170 },
  { text: '3/9/2027', x: 230, top: 170 },
  { text: 'Site Tag:', x: 72, top: 190 },
  { text: po, x: 230, top: 190 },
  { text: 'Total Invoice', x: 72, top: 400, bold: true },
  { text: total, x: 400, top: 400, bold: true },
];
const put = async (name: string, pages: Placed[][]) => writeFileSync(join(dir, name), await drawPages(pages));
const answers = (...rows: string[]) => {
  const file = join(dir, 'answers.tsv');
  writeFileSync(file, [HEADER, ...rows].join('\n'));
  return file;
};

describe('parseAnswers', () => {
  it('reads pages, spellings, the invoices a receipt pays, and ignores extra columns', () => {
    const rows = parseAnswers([HEADER + '\tnote', row('a.pdf', '1-2', 'invoice', 'Acme (Acme Wheels)', 'INV-1', '2027-01-02', 'PO 7', '10.50', 'x'), row('b.pdf', '', 'receipt', 'Acme', 'INV-1, INV-2', '2027-01-05', '', '20.00', 'y'), row('c.pdf', '3', 'other: lease', '', '', '', '', '', '')].join('\n'));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ file: 'a.pdf', first: 1, last: 2, vendors: ['Acme', 'Acme Wheels'], number: 'INV-1', po: 'PO 7', totalCents: 1050 });
    expect(rows[1]).toMatchObject({ first: null, last: null, type: 'receipt', numbers: ['INV-1', 'INV-2'], totalCents: 2000 });
    expect(rows[2]).toMatchObject({ first: 3, last: 3, type: 'other', vendors: [], totalCents: null });
  });

  it('refuses a file without the expected header, in plain words', () => {
    expect(() => parseAnswers('file\tpages\nx\t1')).toThrow('The answers file must start with a header line');
  });
});

describe('checkFolder', () => {
  it('counts what was right, blank and wrong, and names a miss only by its position', async () => {
    await put('b-second.pdf', [invoicePage('CR-3002', 'PINE-4')]);
    await put('a-first.pdf', [invoicePage('CR-3001', 'LAKE-9')]);
    const report = await checkFolder(dir, answers(
      row('a-first.pdf', '', 'invoice', 'Cedar Ridge Supply', 'CR-3001', '2027-03-09', 'LAKE-9', '412.00'),
      row('b-second.pdf', '', 'invoice', 'Cedar Ridge Supply', 'CR-9999', '2027-03-09', 'PINE-4', '412.00'),
    ), { learn: false });
    expect(report.documents).toBe(2);
    const first = report.first!;
    expect(first.details.type).toEqual({ right: 2, blank: 0, wrong: 0 });
    expect(first.details.vendor).toEqual({ right: 2, blank: 0, wrong: 0 });
    expect(first.details.number).toEqual({ right: 1, blank: 0, wrong: 1 });
    expect(first.details.date).toEqual({ right: 2, blank: 0, wrong: 0 });
    expect(first.details.total).toEqual({ right: 2, blank: 0, wrong: 0 });
    expect(first.details.po).toEqual({ right: 0, blank: 2, wrong: 0 }); // "Site Tag" is not a label Manila knows yet
    expect(first.misses).toEqual([{ position: '1', details: ['po'] }, { position: '2', details: ['number', 'po'] }]);
  }, SLOW);

  it('after one correction per vendor, the same label is understood for that vendor\'s other documents', async () => {
    await put('one.pdf', [invoicePage('CR-3001', 'LAKE-9')]);
    await put('two.pdf', [invoicePage('CR-3002', 'PINE-4')]);
    const key = answers(
      row('one.pdf', '', 'invoice', 'Cedar Ridge Supply', 'CR-3001', '2027-03-09', 'LAKE-9', '412.00'),
      row('two.pdf', '', 'invoice', 'Cedar Ridge Supply', 'CR-3002', '2027-03-09', 'PINE-4', '412.00'),
    );
    const report = await checkFolder(dir, key, { learn: true });
    expect(report.first!.details.po).toEqual({ right: 0, blank: 2, wrong: 0 });
    expect(report.second!.details.po).toEqual({ right: 2, blank: 0, wrong: 0 });
    expect(report.second!.misses).toEqual([]);
  }, SLOW);

  it('offers a split for a file holding two documents, counts it right, and gives each document its own details', async () => {
    await put('both.pdf', [invoicePage('CR-4001', 'A-1'), invoicePage('CR-4002', 'B-2')]);
    const report = await checkFolder(dir, answers(
      row('both.pdf', '1', 'invoice', 'Cedar Ridge Supply', 'CR-4001', '2027-03-09', 'A-1', '412.00'),
      row('both.pdf', '2', 'invoice', 'Cedar Ridge Supply', 'CR-4002', '2027-03-09', 'B-2', '412.00'),
    ), { learn: false });
    expect(report.documents).toBe(2);
    expect(report.split).toEqual({ offered: 1, expected: 1, right: 1, unexpected: 0 });
    expect(report.first!.details.number).toEqual({ right: 2, blank: 0, wrong: 0 });
  }, SLOW);

  it('works without an answers file: only the reading counts are given', async () => {
    await put('x.pdf', [invoicePage('CR-1', 'Z-1')]);
    const report = await checkFolder(dir, null, { learn: false });
    expect(report.documents).toBe(1);
    expect(report.first).toBeNull();
    expect(formatReport(report)).not.toContain('right');
  }, SLOW);

  it('prints only counts: never a file name, a word read, a value or an amount', async () => {
    await put('zebra-secret-name.pdf', [invoicePage('CR-7777', 'SECRETPO-1', '$987.65')]);
    const report = await checkFolder(dir, answers(row('zebra-secret-name.pdf', '', 'invoice', 'Cedar Ridge Supply', 'CR-0000', '2027-03-09', 'SECRETPO-1', '111.11')), { learn: true });
    const text = formatReport(report);
    for (const secret of ['zebra', 'secret', 'CR-7777', 'CR-0000', 'SECRETPO', '987', '111.11', 'Cedar', dir]) expect(text.toLowerCase()).not.toContain(secret.toLowerCase());
    expect(text).toContain('Documents read: 1');
    expect(text).toMatch(/document 1: number/);
  }, SLOW);
});
