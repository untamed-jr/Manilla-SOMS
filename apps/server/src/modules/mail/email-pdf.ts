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
function showable(text: string, font: PDFFont): string {
  const known = new Set(font.getCharacterSet());
  return Array.from(text.replace(/\t/g, '    '), (c) => (known.has(c.codePointAt(0)!) ? c : '?')).join('');
}

/** One paragraph cut into lines that fit the page width; a word too long for a line is cut by characters. */
function wrap(paragraph: string, font: PDFFont): string[] {
  const max = PAGE.width - 2 * MARGIN;
  const fits = (s: string) => font.widthOfTextAtSize(s, SIZE) <= max;
  const lines: string[] = [];
  let line = '';
  for (const word of paragraph.split(' ')) {
    const tried = line === '' ? word : `${line} ${word}`;
    if (fits(tried)) {
      line = tried;
      continue;
    }
    if (line !== '') lines.push(line);
    line = '';
    let rest = word;
    while (!fits(rest)) {
      let n = rest.length - 1;
      while (n > 1 && !fits(rest.slice(0, n))) n--;
      lines.push(rest.slice(0, n));
      rest = rest.slice(n);
    }
    line = rest;
  }
  lines.push(line);
  return lines;
}

/** The email's lines, page by page: the header lines, a blank line, the text; at most EMAIL_PDF_MAX_PAGES pages. */
function pagesOf(e: EmailForPdf, font: PDFFont): string[][] {
  const header = [`From: ${e.from}`, `To: ${e.to.join(', ')}`, `Date: ${shownTime(e.receivedAt)}`, `Subject: ${e.subject}`, ''];
  const paragraphs = [...header, ...e.text.replace(/\r\n?/g, '\n').split('\n')].map((p) => showable(p, font));
  const lines = paragraphs.flatMap((p) => wrap(p, font));
  const room = EMAIL_PDF_MAX_PAGES * LINES_PER_PAGE;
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
