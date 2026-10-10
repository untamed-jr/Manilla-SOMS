// Page layout for the combined PDF. Runs inside the combine worker (pdf-combine.worker.ts): it imports only pdf-lib,
// so Node can load it without a TypeScript loader.
import { rgb, type PDFDocument, type PDFFont } from 'pdf-lib';

export const LETTER_WIDTH = 612;
export const LETTER_HEIGHT = 792;
const MARGIN = 36; // half an inch

/** Where an image of this size goes on a Letter page: one pixel is one point, never enlarged, inside the margins, centred. */
export function fitInsideMargins(width: number, height: number): { x: number; y: number; width: number; height: number } {
  const scale = Math.min(1, (LETTER_WIDTH - 2 * MARGIN) / width, (LETTER_HEIGHT - 2 * MARGIN) / height);
  const w = width * scale;
  const h = height * scale;
  return { x: (LETTER_WIDTH - w) / 2, y: (LETTER_HEIGHT - h) / 2, width: w, height: h };
}

/** Keeps only characters the built-in font can draw; anything else (emoji, Chinese, line breaks) becomes "?". */
function drawable(font: PDFFont, text: string): string {
  const known = new Set(font.getCharacterSet());
  return Array.from(text, (c) => (known.has(c.codePointAt(0)!) ? c : '?')).join('');
}

function wrap(font: PDFFont, text: string, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    // A single word wider than the page is cut into pieces.
    let rest = word;
    while (font.widthOfTextAtSize(rest, size) > maxWidth) {
      let n = rest.length;
      while (n > 1 && font.widthOfTextAtSize(rest.slice(0, n), size) > maxWidth) n--;
      if (line) lines.push(line);
      lines.push(rest.slice(0, n));
      line = '';
      rest = rest.slice(n);
    }
    const next = line ? `${line} ${rest}` : rest;
    if (font.widthOfTextAtSize(next, size) > maxWidth) {
      lines.push(line);
      line = rest;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** A page saying a document could not be included, naming it (`name` is already a clean file name). */
export function addPlaceholder(out: PDFDocument, font: PDFFont, name: string): void {
  const text = `Could not include ${drawable(font, name).slice(0, 120)}: the original is still stored and can be opened on its own.`;
  const page = out.addPage([LETTER_WIDTH, LETTER_HEIGHT]);
  const size = 12;
  wrap(font, text, size, LETTER_WIDTH - 2 * MARGIN).forEach((line, i) =>
    page.drawText(line, { x: MARGIN, y: LETTER_HEIGHT - MARGIN - size - i * 16, size, font, color: rgb(0, 0, 0) }),
  );
}
