import { describe, expect, it } from 'vitest';
import type { PageWords, Word } from './extract.ts';
import { findParts } from './split.ts';

function at(text: string, x: number, y: number, page: number): Word[] {
  let pos = x;
  return text.split(' ').map((part) => {
    const word = { page, x: pos, y, w: part.length * 6, h: 10, text: part };
    pos += part.length * 6 + 6;
    return word;
  });
}
/** A page with a title (or none) at the top and a numbered label, or only some text. */
function page(n: number, title: string | null, number: string | null, extra = 'Some words'): PageWords {
  const words = [
    ...(title ? at(title, 400, 20, n) : []),
    ...(number ? at(`Invoice Number: ${number}`, 20, 60, n) : []),
    ...at(extra, 20, 300, n),
  ];
  return { page: n, words, picture: false };
}

describe('findParts', () => {
  it('one page, or no pages, is one document', () => {
    expect(findParts([page(1, 'INVOICE', 'A-1')])).toEqual([{ first: 1, last: 1 }]);
    expect(findParts([])).toEqual([]);
  });

  it('a new document starts at a titled page with a different number', () => {
    expect(findParts([page(1, 'INVOICE', 'A-1'), page(2, 'INVOICE', 'A-2'), page(3, 'CREDIT MEMO', 'C-9')])).toEqual([
      { first: 1, last: 1 },
      { first: 2, last: 2 },
      { first: 3, last: 3 },
    ]);
  });

  it('the same number on every page, with spaces or dashes printed differently, is one document', () => {
    expect(findParts([page(1, 'INVOICE', 'A-1'), page(2, 'INVOICE', 'a 1'), page(3, 'INVOICE', 'A1')])).toEqual([{ first: 1, last: 3 }]);
  });

  it('pages with no number, or a different number but no title, stay with the document before them', () => {
    expect(findParts([page(1, 'INVOICE', 'A-1'), page(2, null, null), page(3, null, 'B-7'), page(4, 'Report', null)])).toEqual([
      { first: 1, last: 4 },
    ]);
  });

  it('a title low on the page does not start a document', () => {
    const low: PageWords = { page: 2, words: [...at('INVOICE', 400, 500, 2), ...at('Invoice Number: A-2', 20, 520, 2)], picture: false };
    expect(findParts([page(1, 'INVOICE', 'A-1'), low])).toEqual([{ first: 1, last: 2 }]);
  });

  it('a first page with no number takes the first number found after it', () => {
    expect(findParts([page(1, 'INVOICE', null), page(2, 'INVOICE', 'A-1'), page(3, 'INVOICE', 'A-2')])).toEqual([
      { first: 1, last: 2 },
      { first: 3, last: 3 },
    ]);
  });

  it('keeps the page numbers it was given (a long PDF read on its first and last pages)', () => {
    expect(findParts([page(1, 'INVOICE', 'A-1'), page(2, null, null), page(39, 'INVOICE', 'A-2'), page(40, null, null)])).toEqual([
      { first: 1, last: 2 },
      { first: 39, last: 40 },
    ]);
  });
});
