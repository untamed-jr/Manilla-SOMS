import { describe, expect, it } from 'vitest';
import { normalizeInvoiceNumber, normalizeVendorName } from './normalize.ts';

describe('normalizeVendorName', () => {
  it('normalizes vendor name variants to one key', () => {
    for (const s of [
      'Palmwood',
      'PALMWOOD ',
      ' palmwood',
      'Palmwood, Inc.',
      'Palmwood  Inc',
      'palmwood LLC',
      'Palmwood Corp.',
      'Palmwood Co.',
      'Palmwood,',
    ])
      expect(normalizeVendorName(s)).toBe('palmwood');
  });
  it('collapses inner whitespace and lower-cases', () => {
    expect(normalizeVendorName('  Harbor \t Oaks   Supply ')).toBe('harbor oaks supply');
  });
  it('strips stacked suffixes and trailing punctuation', () => {
    expect(normalizeVendorName('Acme Co., Inc.')).toBe('acme');
    expect(normalizeVendorName('Acme.')).toBe('acme');
  });
  it('only strips a suffix that is a whole word', () => {
    expect(normalizeVendorName('Medico')).toBe('medico');
    expect(normalizeVendorName('Lincoln Corporation')).toBe('lincoln corporation');
  });
  it('never turns a name into an empty string', () => {
    expect(normalizeVendorName('Co')).toBe('co');
    expect(normalizeVendorName('Inc.')).toBe('inc');
    expect(normalizeVendorName('LLC')).toBe('llc');
    expect(normalizeVendorName('Co., Inc.')).not.toBe('');
    expect(normalizeVendorName('...')).not.toBe('');
  });
});

describe('normalizeInvoiceNumber', () => {
  it('treats spacing, case and hyphens as the same invoice number', () => {
    for (const s of ['INV-100', 'inv-100', ' INV-100 ', 'INV 100', 'inv - 100', 'INV\t100', 'INV–100'])
      expect(normalizeInvoiceNumber(s)).toBe('INV100');
  });
  it('folds fullwidth look-alikes to the plain number', () => {
    expect(normalizeInvoiceNumber('ＩＮＶ－１００')).toBe('INV100');
    expect(normalizeInvoiceNumber('ＩＮＶ　100')).toBe('INV100');
  });
  it('keeps numbers that really differ apart', () => {
    expect(normalizeInvoiceNumber('INV-100')).not.toBe(normalizeInvoiceNumber('INV-1000'));
    expect(normalizeInvoiceNumber('A100')).not.toBe(normalizeInvoiceNumber('B100'));
  });
  it('never returns an empty key for a number made only of hyphens', () => {
    expect(normalizeInvoiceNumber(' - ')).toBe('-');
    expect(normalizeInvoiceNumber('   ')).toBe('');
  });
});
