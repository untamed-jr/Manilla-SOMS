import { describe, expect, it } from 'vitest';
import { isRehabPo, rehabSubject } from './rehab.ts';

describe('isRehabPo (spec 6.4)', () => {
  it.each(['12345-PM', '12345PM', ' 12345-pm ', '00000-aB', '\t98765XY\n'])('accepts %j', (po) => expect(isRehabPo(po)).toBe(true));
  it.each(['1234-PM', '123456-PM', '12345-P', '12345-PMX', '12345 PM', '12345--PM', '1234A-PM', '12345-P1', '', '   ', '12345-ÀB'])(
    'refuses %j',
    (po) => expect(isRehabPo(po)).toBe(false),
  );
  it('refuses a missing PO', () => expect(isRehabPo(null)).toBe(false));
  it('matches the whole PO, not a part of it', () => {
    expect(isRehabPo('PO 12345-PM')).toBe(false);
    expect(isRehabPo('12345-PM please')).toBe(false);
    expect(isRehabPo('12345-PM\n12345-PM')).toBe(false);
  });
});

describe('rehabSubject (spec 6.4, amended December 8, 2026)', () => {
  it('is VENDOR INVOICE # <number> in capitals', () => {
    expect(rehabSubject('Palmwood', '123456')).toBe('PALMWOOD INVOICE # 123456');
    expect(rehabSubject('Cedar Ridge Supply', 'inv-77a')).toBe('CEDAR RIDGE SUPPLY INVOICE # INV-77A');
  });
});
