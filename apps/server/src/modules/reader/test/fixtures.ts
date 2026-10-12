// Invented lookalike documents for the reader's tests, drawn with pdf-lib. Nothing here is copied from a real document:
// every name, number and amount is made up. The tests generate these files; none is stored in the repository.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { degrees, PDFDocument, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';

const PHOTO = readFileSync(fileURLToPath(new URL('../../../test/fixtures/photo.jpg', import.meta.url)));

export type Placed = { text: string; x: number; top: number; size?: number; bold?: boolean };

async function newDoc() {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  return { pdf, regular, bold };
}

function draw(page: PDFPage, fonts: { regular: PDFFont; bold: PDFFont }, items: Placed[]) {
  const height = page.getHeight();
  for (const it of items) {
    const size = it.size ?? 11;
    page.drawText(it.text, { x: it.x, y: height - it.top, size, font: it.bold ? fonts.bold : fonts.regular });
  }
}

/** Where each piece of text of the invented invoice is drawn: `top` is the baseline, measured down from the page top. */
export const INVOICE_PAGES: Placed[][] = [
  [
    { text: 'Cedar Ridge Supply', x: 72, top: 72, size: 18, bold: true },
    { text: 'INVOICE', x: 72, top: 110, size: 14, bold: true },
    { text: 'Invoice Number:', x: 72, top: 150 },
    { text: 'CR-2044', x: 230, top: 150 },
    { text: 'Invoice Date:', x: 72, top: 170 },
    { text: '3/9/2027', x: 230, top: 170 },
    { text: 'Customer PO:', x: 72, top: 190 },
    { text: 'RIVER-12', x: 230, top: 190 },
  ],
  [
    { text: 'Gauze pads, box of 200', x: 72, top: 100 },
    { text: 'Nitrile gloves, medium', x: 72, top: 120 },
    { text: '112.50', x: 400, top: 120 },
  ],
  [{ text: 'Total Invoice', x: 72, top: 100, bold: true }, { text: '$412.00', x: 400, top: 100, bold: true }],
];

/** A three-page invented invoice with ordinary text. */
export async function threePageInvoice(): Promise<Buffer> {
  const { pdf, regular, bold } = await newDoc();
  for (const items of INVOICE_PAGES) draw(pdf.addPage([612, 792]), { regular, bold }, items);
  return Buffer.from(await pdf.save());
}

/**
 * One line of text seen upright at `(x, top)` on a page that is turned a quarter turn with /Rotate 90: the text is
 * drawn sideways in the file, as a scanner or a printer driver would, and the page's rotation makes it upright.
 */
export async function rotatedPage(text: string, x: number, top: number): Promise<Buffer> {
  const { pdf, regular } = await newDoc();
  const page = pdf.addPage([612, 792]);
  page.setRotation(degrees(90));
  // Turned clockwise by 90 degrees, the file's x runs down the screen and the file's y runs across it.
  page.drawText(text, { x: top, y: x, size: 11, font: regular, rotate: degrees(90) });
  return Buffer.from(await pdf.save());
}

/** The same text on an ordinary upright page, for comparing with `rotatedPage`. */
export async function uprightPage(text: string, x: number, top: number): Promise<Buffer> {
  const { pdf, regular } = await newDoc();
  const page = pdf.addPage([792, 612]);
  page.drawText(text, { x, y: 612 - top, size: 11, font: regular });
  return Buffer.from(await pdf.save());
}

/** A page with a picture and no text (a scan), preceded or not by a page with text. */
export async function pictureOnlyPage(withTextPage = false): Promise<Buffer> {
  const { pdf, regular, bold } = await newDoc();
  if (withTextPage) draw(pdf.addPage([612, 792]), { regular, bold }, [{ text: 'A page with some words on it', x: 72, top: 100 }]);
  const page = pdf.addPage([612, 792]);
  page.drawImage(await pdf.embedJpg(new Uint8Array(PHOTO)), { x: 0, y: 0, width: 612, height: 792 });
  return Buffer.from(await pdf.save({ useObjectStreams: false }));
}

/** `count` pages, page n holding the single word `Page<n>`. */
export async function numberedPages(count: number): Promise<Buffer> {
  const { pdf, regular, bold } = await newDoc();
  for (let n = 1; n <= count; n++) draw(pdf.addPage([612, 792]), { regular, bold }, [{ text: `Page${n}`, x: 72, top: 100 }]);
  return Buffer.from(await pdf.save());
}

/** One page of `count` short words in a grid, for the cap on words handed back. */
export async function manyWords(count: number): Promise<Buffer> {
  const { pdf, regular } = await newDoc();
  const page = pdf.addPage([612, 792]);
  const perLine = 20;
  const lines: string[] = [];
  for (let i = 0; i < count; i += perLine) lines.push(Array.from({ length: Math.min(perLine, count - i) }, (_, j) => `w${i + j}`).join(' '));
  lines.forEach((line, i) => page.drawText(line, { x: 10, y: 780 - (i % 90) * 8, size: 4, font: regular }));
  return Buffer.from(await pdf.save());
}

/** The invented invoice with a password lock (the /Encrypt entry that a locked file carries). */
export async function lockedPdf(): Promise<Buffer> {
  const plain = await threePageInvoice();
  const text = plain.toString('latin1').replace('/Root', '/Encrypt << /Filter /Standard /V 1 /R 2 /O (x) /U (y) /P -1 >> /Root');
  return Buffer.from(text, 'latin1');
}
