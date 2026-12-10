import { describe, expect, it } from 'vitest';
import { linesOf } from './layout.ts';
import type { Word } from './extract.ts';

/** A word 10 points tall and 6 points per character wide. */
const w = (text: string, x: number, y: number, page = 1): Word => ({ page, x, y, w: text.length * 6, h: 10, text });

describe('linesOf', () => {
  it('puts words whose middles are within half a word height on one line, in left to right order', () => {
    const lines = linesOf([w('Number:', 50, 100), w('Invoice', 0, 102), w('CR-1', 120, 98)]);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.cells.map((c) => c.text)).toEqual(['Invoice Number:', 'CR-1']);
  });

  it('starts a new line when the words are more than half a word height apart', () => {
    const lines = linesOf([w('Top', 0, 100), w('Below', 0, 106)]);
    expect(lines.map((l) => l.cells[0]!.text)).toEqual(['Top', 'Below']);
  });

  it('starts a new cell at a gap wider than 1.5 average characters, and keeps single spaces together', () => {
    // "Invoice Number:" is 7 and 7 characters at 6 points, one 6-point space between; the value starts 30 points later.
    const lines = linesOf([w('Invoice', 0, 100), w('Number:', 48, 100), w('CR-2044', 120, 100)]);
    expect(lines[0]!.cells).toEqual([
      { x: 0, w: 90, text: 'Invoice Number:' },
      { x: 120, w: 42, text: 'CR-2044' },
    ]);
    // A gap of exactly 1.5 characters (9 points) stays in the same cell; just past it splits.
    expect(linesOf([w('ab', 0, 0), w('cd', 21, 0)])[0]!.cells).toHaveLength(1);
    expect(linesOf([w('ab', 0, 0), w('cd', 21.5, 0)])[0]!.cells).toHaveLength(2);
  });

  it('builds a header row over a value row, even when the words arrive out of order', () => {
    const lines = linesOf([w('CR-2044', 0, 130), w('3/9/2027', 150, 130), w('Invoice', 0, 100), w('Number', 50, 100), w('Date', 150, 100)]);
    expect(lines.map((l) => l.cells.map((c) => c.text))).toEqual([
      ['Invoice Number', 'Date'],
      ['CR-2044', '3/9/2027'],
    ]);
    expect(lines[0]!.cells.map((c) => c.x)).toEqual([0, 150]);
    expect(lines[1]!.cells.map((c) => c.x)).toEqual([0, 150]);
  });

  it('keeps pages apart and in page order', () => {
    const lines = linesOf([w('Second', 0, 10, 2), w('First', 0, 500, 1)]);
    expect(lines.map((l) => [l.page, l.cells[0]!.text])).toEqual([
      [1, 'First'],
      [2, 'Second'],
    ]);
  });

  it('handles no words, and 20,000 words, quickly', () => {
    expect(linesOf([])).toEqual([]);
    const many = Array.from({ length: 20_000 }, (_, i) => w('x', (i % 100) * 7, Math.floor(i / 100) * 12));
    const t0 = performance.now();
    expect(linesOf(many)).toHaveLength(200);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});
