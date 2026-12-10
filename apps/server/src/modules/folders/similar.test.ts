import { describe, expect, it } from 'vitest';
import { editDistance, suggestVendors } from './similar.ts';

const v = (id: string, name: string, ...aliases: string[]) => ({ id, name, keys: [name.toLowerCase(), ...aliases] });

describe('editDistance', () => {
  it('counts insertions, deletions, changes and swapped neighbours as one step each', () => {
    expect(editDistance('palmwood', 'palmwood')).toBe(0);
    expect(editDistance('palmwodo', 'palmwood')).toBe(1); // two letters swapped
    expect(editDistance('palmwod', 'palmwood')).toBe(1);
    expect(editDistance('palmwoode', 'palmwood')).toBe(1);
    expect(editDistance('palnwood', 'palmwood')).toBe(1);
    expect(editDistance('', 'abc')).toBe(3);
    expect(editDistance('abc', '')).toBe(3);
    expect(editDistance('marlowe', 'ironbark')).toBeGreaterThan(3);
  });
});

describe('suggestVendors', () => {
  const vendors = [v('1', 'Palmwood'), v('2', 'Ironbark'), v('3', 'Palmwoode'), v('4', 'Marlowe'), v('5', 'Sunrise Medical', 'srm')];

  it('suggests close spellings, closest first, then A to Z', () => {
    expect(suggestVendors('palmwodo', vendors)).toEqual([
      { id: '1', name: 'Palmwood' },
      { id: '3', name: 'Palmwoode' },
    ]);
    expect(suggestVendors('palmwoo', vendors)).toEqual([
      { id: '1', name: 'Palmwood' },
      { id: '3', name: 'Palmwoode' },
    ]);
  });

  it('allows two steps for a short name and three for one longer than 8 characters', () => {
    expect(suggestVendors('mrlwe', [v('4', 'Marlowe')])).toEqual([{ id: '4', name: 'Marlowe' }]); // 2 steps
    expect(suggestVendors('mrlw', [v('4', 'Marlowe')])).toEqual([]); // 3 steps, short name
    expect(suggestVendors('irnbrk', [v('2', 'Ironbark')])).toEqual([{ id: '2', name: 'Ironbark' }]); // 2 steps
    expect(suggestVendors('sunrse medcl', [v('5', 'Sunrise Medical')])).toEqual([{ id: '5', name: 'Sunrise Medical' }]); // 3 steps, long name
    expect(suggestVendors('snrse mdcl', [v('5', 'Sunrise Medical')])).toEqual([]); // 5 steps
  });

  it('suggests a vendor whose name starts with what was typed, or the other way round, from 3 characters', () => {
    expect(suggestVendors('sunrise', vendors)).toEqual([{ id: '5', name: 'Sunrise Medical' }]);
    expect(suggestVendors('marlowe industries', vendors)).toEqual([{ id: '4', name: 'Marlowe' }]);
    expect(suggestVendors('me', [v('4', 'Marlowe')])).toEqual([]);
  });

  it('matches through an alias, and lists each vendor once with its best spelling', () => {
    expect(suggestVendors('srn', vendors)).toEqual([{ id: '5', name: 'Sunrise Medical' }]);
    expect(suggestVendors('palmwood', [v('1', 'Palmwood', 'palmwood usa', 'palmwod')])).toEqual([{ id: '1', name: 'Palmwood' }]);
  });

  it('never suggests a short name that shares no letter with what was typed', () => {
    const short = [v('1', '3M'), v('2', 'BD'), v('3', 'GE Healthcare', 'gea'), v('4', 'GF')];
    expect(suggestVendors('ge', short)).toEqual([
      { id: '3', name: 'GE Healthcare' },
      { id: '4', name: 'GF' },
    ]);
    expect(suggestVendors('xy', short)).toEqual([]);
    expect(suggestVendors('3n', short)).toEqual([{ id: '1', name: '3M' }]);
  });

  it('gives at most three, and nothing when nothing is close', () => {
    const many = [v('a', 'Acme'), v('b', 'Acne'), v('c', 'Acma'), v('d', 'Acmee'), v('e', 'Acm')];
    const got = suggestVendors('acme', many);
    expect(got).toHaveLength(3);
    expect(got[0]).toEqual({ id: 'a', name: 'Acme' });
    expect(suggestVendors('zzzzzz', vendors)).toEqual([]);
    expect(suggestVendors('acme', many, 1)).toEqual([{ id: 'a', name: 'Acme' }]);
  });
});
