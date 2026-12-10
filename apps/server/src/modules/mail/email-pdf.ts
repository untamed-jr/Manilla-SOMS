import { PDFDocument, StandardFonts, type PDFFont } from 'pdf-lib';
import { EMAIL_PDF_CUT_LINE } from '@manila/shared';

// A receipt that is only the email's text is saved as a PDF (spec 6.3, plan D4). It is made on the server, once per
// request, and always gives the same bytes for the same email, because the request repeats after every question.

export const EMAIL_PDF_MAX_PAGES = 20;
const PAGE = { width: 612, height: 792 }; // US Letter
const MARGIN = 54;
const SIZE = 10;
const LEADING = 13;
const LINES_PER_PAGE = Math.floor((PAGE.height - 2 * MARGIN) / LEADING);

export type EmailForPdf = { from: string; to: string[]; receivedAt: string; subject: string; text: string };

/** "2027-01-14 10:32 UTC" from the ISO timestamp text, never through a Date; any other text is shown as it is. */
function shownTime(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso) && iso.endsWith('Z') ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : iso;
}

/** The text with every character the standard font cannot show written as `?` (a whole emoji is one `?`). */
function showable(text: string, known: Set<number>): string {
  return Array.from(text.replace(/\t/g, '    '), (c) => (known.has(c.codePointAt(0)!) ? c : '?')).join('');
}

/**
 * Measures text on the page. Every character's width is looked up once; a line's width is first estimated as the sum
 * of its characters (one pass), and only a line that may fit is measured exactly (kerning included), so a hostile text,
 * one very long word or a great many lines, costs time in proportion to its length and no more.
 */
function measurer(font: PDFFont) {
  const max = PAGE.width - 2 * MARGIN;
  const widths = new Map<string, number>();
  const width = (c: string) => {
    let w = widths.get(c);
    if (w === undefined) widths.set(c, (w = font.widthOfTextAtSize(c, SIZE)));
    return w;
  };
  const estimate = (s: string) => {
    let w = 0;
    for (const c of s) w += width(c);
    return w;
  };
  // Kerning only ever narrows a line of these fonts a little; an estimate this far over cannot fit.
  const mayFit = (estimated: number) => estimated <= max * 1.1;
  const fits = (s: string, estimated: number) => mayFit(estimated) && font.widthOfTextAtSize(s, SIZE) <= max;
  /** How many characters of `chars`, from `from`, fit on one line (at least one). */
  const fitting = (chars: string[], from: number) => {
    let end = from;
    let w = 0;
    while (end < chars.length && w + width(chars[end]!) <= max) w += width(chars[end++]!);
    while (end > from + 1 && font.widthOfTextAtSize(chars.slice(from, end).join(''), SIZE) > max) end--;
    return Math.max(end - from, 1);
  };
  return { width, estimate, mayFit, fits, fitting };
}

/** One paragraph cut into lines that fit the page width, at most `room` of them; a word too long for a line is cut by characters. */
function wrap(paragraph: string, m: ReturnType<typeof measurer>, room: number): string[] {
  const space = m.width(' ');
  const lines: string[] = [];
  let line = '';
  let lineWidth = 0;
  for (const word of paragraph.split(' ')) {
    if (lines.length >= room) return lines;
    const wordWidth = m.estimate(word);
    const tried = line === '' ? word : `${line} ${word}`;
    const triedWidth = line === '' ? wordWidth : lineWidth + space + wordWidth;
    if (m.fits(tried, triedWidth)) {
      line = tried;
      lineWidth = triedWidth;
      continue;
    }
    if (line !== '') lines.push(line);
    const chars = Array.from(word);
    let at = 0;
    let restWidth = wordWidth;
    while (lines.length < room) {
      // The rest is joined into a string only once it is short enough that it may fit.
      const rest = m.mayFit(restWidth) ? chars.slice(at).join('') : null;
      if (rest !== null && m.fits(rest, restWidth)) {
        line = rest;
        lineWidth = restWidth;
        break;
      }
      const n = m.fitting(chars, at);
      const cut = chars.slice(at, at + n).join('');
      lines.push(cut);
      restWidth -= m.estimate(cut);
      at += n;
    }
  }
  lines.push(line);
  return lines;
}

/** The email's lines, page by page: the header lines, a blank line, the text; at most EMAIL_PDF_MAX_PAGES pages. */
function pagesOf(e: EmailForPdf, font: PDFFont): string[][] {
  const known = new Set(font.getCharacterSet());
  const m = measurer(font);
  const header = [`From: ${e.from}`, `To: ${e.to.join(', ')}`, `Date: ${shownTime(e.receivedAt)}`, `Subject: ${e.subject}`, ''];
  const room = EMAIL_PDF_MAX_PAGES * LINES_PER_PAGE;
  const lines: string[] = [];
  // Wrapping stops once the pages are full and one line more shows that something is left out.
  for (const p of [...header, ...e.text.replace(/\r\n?/g, '\n').split('\n')]) {
    if (lines.length > room) break;
    lines.push(...wrap(showable(p, known), m, room + 1 - lines.length));
  }
  const kept = lines.length > room ? [...lines.slice(0, room - 1), EMAIL_PDF_CUT_LINE] : lines;
  const pages: string[][] = [];
  for (let i = 0; i < kept.length; i += LINES_PER_PAGE) pages.push(kept.slice(i, i + LINES_PER_PAGE));
  return pages;
}

/**
 * The email as a PDF: Helvetica on Letter pages, no dates or other details in the PDF's own metadata, saved without object
 * streams. The same email always gives the same bytes.
 */
export async function emailPdf(e: EmailForPdf): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pagesOf(e, font)) {
    const page = doc.addPage([PAGE.width, PAGE.height]);
    lines.forEach((text, i) => {
      if (text !== '') page.drawText(text, { x: MARGIN, y: PAGE.height - MARGIN - SIZE - i * LEADING, size: SIZE, font });
    });
  }
  return doc.save({ useObjectStreams: false });
}

/** "Email from billing@cedar-ridge.example 2027-01-14.pdf": the day is cut from the timestamp text, never through a Date. */
export function emailPdfName(sender: string, receivedAt: string): string {
  return `Email from ${sender} ${receivedAt.slice(0, 10)}.pdf`;
}
