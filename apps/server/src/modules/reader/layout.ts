import type { Word } from './extract.ts';

/** A piece of a line between two wide gaps: one table cell, or a run of words. */
export type Cell = { x: number; w: number; text: string };
export type Line = { page: number; y: number; cells: Cell[] };

/** A gap wider than this many average characters starts a new cell. */
const CELL_GAP_CHARS = 1.5;

/**
 * Groups positioned words into lines, and each line into cells, the same for text and for pictures. Words are on one
 * line when their middles are within half a word height of the line's middle so far; a new cell starts at a gap wider
 * than 1.5 average character widths. Lines come in page order, top to bottom, cells left to right. Words may arrive
 * in any order (a table printed column by column still gives header rows over value rows).
 */
export function linesOf(words: Word[]): Line[] {
  const byPage = new Map<number, Word[]>();
  for (const word of words) {
    const list = byPage.get(word.page);
    if (list) list.push(word);
    else byPage.set(word.page, [word]);
  }
  const lines: Line[] = [];
  for (const page of [...byPage.keys()].sort((a, b) => a - b)) {
    const middle = (w: Word) => w.y + w.h / 2;
    const sorted = byPage.get(page)!.sort((a, b) => middle(a) - middle(b) || a.x - b.x);
    let group: Word[] = [];
    let sum = 0;
    const flush = () => {
      if (group.length > 0) lines.push(lineOf(page, group));
      group = [];
      sum = 0;
    };
    for (const word of sorted) {
      if (group.length > 0 && Math.abs(middle(word) - sum / group.length) > word.h / 2) flush();
      group.push(word);
      sum += middle(word);
    }
    flush();
  }
  return lines;
}

function lineOf(page: number, group: Word[]): Line {
  const words = group.sort((a, b) => a.x - b.x);
  const chars = words.reduce((n, w) => n + w.text.length, 0);
  const width = words.reduce((n, w) => n + w.w, 0);
  const limit = CELL_GAP_CHARS * (chars > 0 ? width / chars : 0);
  const cells: Cell[] = [];
  let current: { x: number; end: number; parts: string[] } | null = null;
  for (const w of words) {
    if (current && w.x - current.end <= limit) {
      current.parts.push(w.text);
      current.end = Math.max(current.end, w.x + w.w);
    } else {
      if (current) cells.push({ x: current.x, w: current.end - current.x, text: current.parts.join(' ') });
      current = { x: w.x, end: w.x + w.w, parts: [w.text] };
    }
  }
  if (current) cells.push({ x: current.x, w: current.end - current.x, text: current.parts.join(' ') });
  const y = words.reduce((n, w) => n + w.y, 0) / words.length;
  return { page, y, cells };
}
