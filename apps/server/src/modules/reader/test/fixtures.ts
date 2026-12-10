// Invented lookalike documents for the reader's tests, drawn with pdf-lib. Nothing here is copied from a real document:
// every name, number and amount is made up. The tests generate these files; none is stored in the repository.
import { createHash } from 'node:crypto';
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
  [
    { text: 'Total Invoice', x: 72, top: 100, bold: true },
    { text: '$412.00', x: 400, top: 100, bold: true },
  ],
];

/**
 * Draws pages of placed text into a PDF, one 612 by 792 page each. A piece whose text is `[logo]` is drawn as a
 * picture 120 by 40 points (a vendor's name printed only as a logo, which has no text to read).
 */
export async function drawPages(pages: Placed[][]): Promise<Buffer> {
  const { pdf, regular, bold } = await newDoc();
  const logo = await pdf.embedJpg(new Uint8Array(PHOTO));
  for (const items of pages) {
    const page = pdf.addPage([612, 792]);
    for (const it of items.filter((i) => i.text === '[logo]'))
      page.drawImage(logo, { x: it.x, y: 792 - it.top - 40, width: 120, height: 40 });
    draw(
      page,
      { regular, bold },
      items.filter((i) => i.text !== '[logo]'),
    );
  }
  return Buffer.from(await pdf.save());
}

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
  for (let i = 0; i < count; i += perLine)
    lines.push(Array.from({ length: Math.min(perLine, count - i) }, (_, j) => `w${i + j}`).join(' '));
  lines.forEach((line, i) => page.drawText(line, { x: 10, y: 780 - (i % 90) * 8, size: 4, font: regular }));
  return Buffer.from(await pdf.save());
}

/** The invented invoice with a password lock (the /Encrypt entry that a locked file carries). */
export async function lockedPdf(): Promise<Buffer> {
  const plain = await threePageInvoice();
  const text = plain.toString('latin1').replace('/Root', '/Encrypt << /Filter /Standard /V 1 /R 2 /O (x) /U (y) /P -1 >> /Root');
  return Buffer.from(text, 'latin1');
}

const PAD = Buffer.from('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A', 'hex');
function rc4(key: Buffer, data: Buffer): Buffer {
  const s = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i]! + key[i % key.length]!) & 255;
    [s[i], s[j]] = [s[j]!, s[i]!];
  }
  const out = Buffer.alloc(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255;
    j = (j + s[i]!) & 255;
    [s[i], s[j]] = [s[j]!, s[i]!];
    out[n] = data[n]! ^ s[(s[i]! + s[j]!) & 255]!;
  }
  return out;
}
const md5 = (...parts: Buffer[]) => createHash('md5').update(Buffer.concat(parts)).digest();

/**
 * An invented one-page PDF locked with an owner password only (40-bit RC4, empty user password), written by hand:
 * anyone can open it without a password, but it carries /Encrypt, so Manila must still refuse it as locked.
 */
export function ownerPasswordOnlyPdf(): Buffer {
  const id = Buffer.from('0123456789abcdef');
  const o = rc4(md5(PAD).subarray(0, 5), PAD);
  const p = Buffer.alloc(4);
  p.writeInt32LE(-4);
  const key = md5(PAD, o, p, id).subarray(0, 5);
  const u = rc4(key, PAD);
  const objectKey = md5(key, Buffer.from([4, 0, 0, 0, 0])).subarray(0, 10); // object 4, generation 0
  const content = rc4(objectKey, Buffer.from('BT /F1 12 Tf 72 700 Td (Hello) Tj ET'));
  const hex = (b: Buffer) => `<${b.toString('hex')}>`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    Buffer.concat([Buffer.from(`<< /Length ${content.length} >>\nstream\n`), content, Buffer.from('\nendstream')]),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Filter /Standard /V 1 /R 2 /O ${hex(o)} /U ${hex(u)} /P -4 >>`,
  ];
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')];
  const offsets: number[] = [];
  let at = parts[0]!.length;
  objects.forEach((body, i) => {
    offsets.push(at);
    const chunk = Buffer.concat([
      Buffer.from(`${i + 1} 0 obj\n`),
      Buffer.isBuffer(body) ? body : Buffer.from(body),
      Buffer.from('\nendobj\n'),
    ]);
    parts.push(chunk);
    at += chunk.length;
  });
  const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((x) => `${String(x).padStart(10, '0')} 00000 n \n`).join('')}`;
  parts.push(
    Buffer.from(
      `${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Encrypt 6 0 R /ID [${hex(id)} ${hex(id)}] >>\nstartxref\n${at}\n%%EOF\n`,
    ),
  );
  return Buffer.concat(parts);
}
