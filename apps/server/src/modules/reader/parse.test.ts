import { describe, expect, it } from 'vitest';
import { MAX_CENTS } from '@manila/shared';
import { cleanPo, normalizeLabel, parseAmount, parseDate, parseNumber } from './parse.ts';

const TODAY = '2027-04-01';

describe('parseAmount: amounts to whole cents, by string arithmetic', () => {
  it.each([
    ['$1,234.56', 123456],
    ['1234.56', 123456],
    ['USD 12840.55', 1284055],
    ['$415.00 USD', 41500],
    ['USD $3,418.27', 341827],
    ['$ 512.90', 51290],
    ['$-615.00', -61500],
    ['-$615.00', -61500],
    ['-615.00', -61500],
    ['(61.20)', -6120],
    ['($61.20)', -6120],
    ['61.20-', -6120],
    ['$640', 64000],
    ['640', 64000],
    ['1,475', 147500],
    ['$0.00', 0],
    ['0.07', 7],
    ['  $12.30  ', 1230],
  ])('%s is %i cents', (text, cents) => {
    expect(parseAmount(text)).toBe(cents);
  });

  it.each([
    [''],
    ['$'],
    ['12.3'],
    ['12.345'],
    ['1,23.00'],
    ['12,34'],
    ['--5.00'],
    ['-(5.00)'],
    ['(5.00'],
    ['5.00)'],
    ['$5.00$'],
    ['abc'],
    ['3/9/2027'],
    ['HM-0315'],
    ['5 00'],
    ['$1.000.00'],
    ['21474836.48'],
    ['-21474836.48'],
  ])('%j is not an amount', (text) => {
    expect(parseAmount(text)).toBeNull();
  });

  it('takes the largest amount the database holds, and nothing over it', () => {
    expect(parseAmount('21,474,836.47')).toBe(MAX_CENTS);
    expect(parseAmount('-21,474,836.47')).toBe(-MAX_CENTS);
  });

  it('refuses long text without trying it', () => {
    expect(parseAmount('1'.repeat(41))).toBeNull();
    expect(parseAmount(' '.repeat(30) + '1.00' + ' '.repeat(30))).toBe(100);
  });
});

describe('parseDate: dates to YYYY-MM-DD, month first, without building a Date', () => {
  it.each([
    ['3/9/2027', '2027-03-09'],
    ['03/09/2027', '2027-03-09'],
    ['3/9/27', '2027-03-09'],
    ['3-9-2027', '2027-03-09'],
    ['2027-03-09', '2027-03-09'],
    ['2027-02-14#12:00:00', '2027-02-14'],
    ['09-MAR-27', '2027-03-09'],
    ['09-Mar-2027', '2027-03-09'],
    ['9 Mar 2027', '2027-03-09'],
    ['Mar 9, 2027', '2027-03-09'],
    ['Mar 9 2027', '2027-03-09'],
    ['March 9, 2027', '2027-03-09'],
    ['Sept 21, 2026', '2026-09-21'],
    ['September 21, 2026', '2026-09-21'],
    ['01-Mar-2027 10:15:02 EST', '2027-03-01'],
    ['3/2/2027 09:14:33AM', '2027-03-02'],
    ['3/1/27, 10:15 AM', '2027-03-01'],
    ['2/29/2024', '2024-02-29'],
    ['12/31/1999', '1999-12-31'],
  ])('%s is %s', (text, date) => {
    expect(parseDate(text, TODAY)).toBe(date);
  });

  it.each([
    ['2/30/2027'],
    ['2/29/2027'],
    ['13/1/2027'],
    ['0/1/2027'],
    ['4/31/2027'],
    ['31-FEB-27'],
    ['Foo 9, 2027'],
    ['2027-3-9x'],
    ['3/9/2027 and more'],
    ['3/9'],
    ['3/9/202'],
    ['2027/03/09/01'],
    ['Due 3/9/2027'],
    [''],
  ])('%j is not a date', (text) => {
    expect(parseDate(text, TODAY)).toBeNull();
  });

  it('ignores a date more than a year after today, and keeps one exactly a year ahead', () => {
    expect(parseDate('4/1/2028', TODAY)).toBe('2028-04-01');
    expect(parseDate('4/2/2028', TODAY)).toBeNull();
    expect(parseDate('1/1/2030', TODAY)).toBeNull();
  });

  it('reads two-digit years as 20YY', () => {
    expect(parseDate('12/31/99', '2099-12-31')).toBe('2099-12-31');
    expect(parseDate('1/5/00', TODAY)).toBe('2000-01-05');
  });
});

describe('normalizeLabel', () => {
  it('ignores case, spaces, dots and colons', () => {
    expect(normalizeLabel('Customer P .O.')).toBe('customerpo');
    expect(normalizeLabel('  INVOICE NO. : ')).toBe('invoiceno');
    expect(normalizeLabel('PO #:')).toBe('po#');
    expect(normalizeLabel('Date/Time')).toBe('date/time');
  });
});

describe('parseNumber: a document number as printed', () => {
  it.each([
    ['CR-2044', 'CR-2044'],
    ['# HM-0315', 'HM-0315'],
    ['#JS-40917', 'JS-40917'],
    ['No. 4410029', '4410029'],
    ['7C2D11AA 0007', '7C2D11AA 0007'],
    ['  0000412  ', '0000412'],
    ['AP-1004-CM', 'AP-1004-CM'],
  ])('%j is %j', (text, number) => {
    expect(parseNumber(text)).toBe(number);
  });

  it.each([
    [''],
    ['#'],
    ['INVOICE'],
    ['12'],
    ['3/9/2027'],
    ['$412.00'],
    ['412.00'],
    ['1,240'],
    ['Page 1 of 2'],
    ['a b c d'],
    ['X'.repeat(31)],
    ['CR-2044:'],
    ['INV:12345678 PO:'],
    ['800-555-0142'],
    ['800.555.0142'],
    ['4111-1111-1111-1111'],
    ['400000000002'],
    ['INV-1234 5678 9015'],
    ['4111111111111'],
  ])('%j is not a number', (text) => {
    expect(parseNumber(text)).toBeNull();
  });
});

describe('cleanPo: a PO as printed', () => {
  it.each([
    ['RIVER-12', 'RIVER-12'],
    ['PO# 4417-3', '4417-3'],
    ['PO#051427LINDQ', '051427LINDQ'],
    ['PO 4407', '4407'],
    ['P.O. 4407', '4407'],
    ['Lindqvist', 'Lindqvist'],
    ['37420-AL', '37420-AL'],
    ['03/01/27', '03/01/27'],
  ])('%j is %j', (text, po) => {
    expect(cleanPo(text)).toBe(po);
  });

  it('a number of 11 digits, or of 12 that fails the card check (Luhn), is still a number; a card number never is', () => {
    expect(parseNumber('41111111111')).toBe('41111111111');
    expect(cleanPo('PO 41111111111')).toBe('41111111111');
    expect(parseNumber('411111111111')).toBe('411111111111');
    expect(parseNumber('1234-5678-9012')).toBe('1234-5678-9012');
    expect(cleanPo('PO 123456789012')).toBe('123456789012');
    expect(parseNumber('400000000002')).toBeNull();
    expect(cleanPo('123456789015')).toBeNull();
    expect(parseNumber('4111111111112')).toBeNull();
  });

  it.each([
    ['4111111111111111'],
    ['4111 1111 1111 1111'],
    ['4111-1111-1111-1111'],
    ['PO# 4000-0000-0002'],
    ['4111111111111'],
    [''],
    ['PO#'],
    ['PO:'],
    ['INV:12345678 PO:'],
    ['Service Visit No:'],
    ['x'.repeat(41)],
  ])('%j gives blank', (text) => {
    expect(cleanPo(text)).toBeNull();
  });
});
