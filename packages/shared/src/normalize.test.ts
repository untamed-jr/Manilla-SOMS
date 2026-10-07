import { describe, expect, it } from 'vitest';
import { normalizeVendorName } from './normalize.ts';

describe('normalizeVendorName', () => {
  it('normalizes vendor name variants to one key', () => {
    for (const s of ['Permobil', 'PERMOBIL ', ' permobil', 'Permobil, Inc.', 'Permobil  Inc', 'permobil LLC', 'Permobil Corp.', 'Permobil Co.', 'Permobil,'])
      expect(normalizeVendorName(s)).toBe('permobil');
  });
  it('collapses inner whitespace and lower-cases', () => {
    expect(normalizeVendorName('  Sherman \t Oaks   Supply ')).toBe('sherman oaks supply');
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
