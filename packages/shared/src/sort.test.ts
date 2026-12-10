import { describe, expect, it } from 'vitest';
import { compareOpenBillRows, compareOpenBills, naturalCompare } from './sort.ts';

const b = (vendorName: string | null, docDate: string | null, invoiceNumber: string | null) => ({ vendorName, docDate, invoiceNumber });
const label = (r: { vendorName: string | null; invoiceNumber: string | null }) => `${r.vendorName}:${r.invoiceNumber}`;

describe('naturalCompare', () => {
  it('compares digit runs as numbers', () => {
    expect(['INV-100', 'INV-99', 'INV-7'].sort(naturalCompare)).toEqual(['INV-7', 'INV-99', 'INV-100']);
    expect(['a10b2', 'a10b10', 'a9b99'].sort(naturalCompare)).toEqual(['a9b99', 'a10b2', 'a10b10']);
  });
  it('sorts accented letters with their base letter, not after Z', () => {
    expect(['Zeta Parts', 'Össur', 'Émile Medical', 'Marlowe', 'Apex'].sort(naturalCompare)).toEqual([
      'Apex',
      'Émile Medical',
      'Marlowe',
      'Össur',
      'Zeta Parts',
    ]);
    expect(naturalCompare('e', 'é')).not.toBe(0);
    expect(naturalCompare('é', 'e')).toBe(-naturalCompare('e', 'é'));
  });
  it('ignores letter case but is still a total order', () => {
    expect(naturalCompare('abc', 'ABD')).toBeLessThan(0);
    expect(naturalCompare('a', 'A')).not.toBe(0);
    expect(naturalCompare('A', 'a')).toBe(-naturalCompare('a', 'A'));
    expect(naturalCompare('same', 'same')).toBe(0);
  });
  it('handles huge numbers, leading zeros and empty text without crashing', () => {
    expect(naturalCompare('9'.repeat(40), '1' + '0'.repeat(40))).toBeLessThan(0);
    expect(naturalCompare('007', '7')).not.toBe(0);
    expect(naturalCompare('', 'a')).toBeLessThan(0);
    expect(naturalCompare('', '')).toBe(0);
  });
});

describe('compareOpenBills', () => {
  it('orders by vendor, then date, then natural invoice number', () => {
    const rows = [
      b('palmwood', '2027-01-08', '100'),
      b('Ironbark', '2027-01-10', '7'),
      b('Palmwood', '2027-01-08', '99'),
      b('Ironbark', '2027-01-03', '12'),
    ];
    expect(rows.sort(compareOpenBills).map(label)).toEqual(['Ironbark:12', 'Ironbark:7', 'Palmwood:99', 'palmwood:100']);
  });
  it('puts missing values last, consistently', () => {
    const rows = [
      b(null, null, null),
      b('Zed', null, '1'),
      b('Zed', '2027-01-01', null),
      b('Zed', '2027-01-01', '2'),
      b('Acme', '2027-02-02', '5'),
    ];
    expect(rows.sort(compareOpenBills).map((r) => `${r.vendorName}|${r.docDate}|${r.invoiceNumber}`)).toEqual([
      'Acme|2027-02-02|5',
      'Zed|2027-01-01|2',
      'Zed|2027-01-01|null',
      'Zed|null|1',
      'null|null|null',
    ]);
  });
});

describe('compareOpenBillRows', () => {
  const r = (vendorName: string, type: 'invoice' | 'credit_memo', docDate: string | null, invoiceNumber: string | null) => ({
    vendorName,
    type,
    docDate,
    invoiceNumber,
  });
  it("puts a vendor's credit memos before its invoices, each by date then number", () => {
    const rows = [
      r('Palmwood', 'invoice', '2027-01-03', '7'),
      r('Palmwood', 'credit_memo', '2027-01-05', 'CM-2'),
      r('Ironbark', 'invoice', '2027-01-01', '1'),
      r('Palmwood', 'credit_memo', '2027-01-02', 'CM-10'),
    ];
    expect(rows.sort(compareOpenBillRows).map((x) => x.invoiceNumber)).toEqual(['1', 'CM-10', 'CM-2', '7']);
  });
  it('sorts credit memos of one date by natural number, and still orders vendors first', () => {
    const rows = [
      r('b', 'credit_memo', '2027-01-02', 'CM-10'),
      r('a', 'invoice', '2027-05-05', '1'),
      r('b', 'credit_memo', '2027-01-02', 'CM-9'),
    ];
    expect(rows.sort(compareOpenBillRows).map((x) => `${x.vendorName}:${x.invoiceNumber}`)).toEqual(['a:1', 'b:CM-9', 'b:CM-10']);
  });
});
