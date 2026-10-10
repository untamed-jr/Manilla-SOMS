import { describe, expect, it } from 'vitest';
import { MAX_PHOTO_PIXELS, MAX_SCAN_PAGES, MAX_SCAN_PARTS, MAX_UPLOAD_BYTES } from './limits.ts';
import { MAX_PART_LABEL_LENGTH, partLabel } from './scan-parts.ts';

describe('limits', () => {
  it('holds the numbers the phone and the server share', () => {
    expect(MAX_UPLOAD_BYTES).toBe(50 * 1024 * 1024);
    expect(MAX_SCAN_PAGES).toBe(50);
    expect(MAX_SCAN_PARTS).toBe(2);
    expect(MAX_PHOTO_PIXELS).toBe(100_000_000);
  });
});

describe('partLabel', () => {
  it('names a part "<label>, part 1 of 2" and keeps the longest allowed label within 80 characters', () => {
    expect(partLabel('Statement', { index: 1, of: 2 })).toBe('Statement, part 1 of 2');
    expect(partLabel('  Contract ', { index: 2, of: 2 })).toBe('Contract, part 2 of 2');
    expect(MAX_PART_LABEL_LENGTH).toBe(67);
    const longest = 'x'.repeat(MAX_PART_LABEL_LENGTH);
    expect(partLabel(longest, { index: 9, of: 9 })).toHaveLength(80);
    expect(partLabel(longest, { index: 2, of: 2 }).length).toBeLessThanOrEqual(80);
  });
});
