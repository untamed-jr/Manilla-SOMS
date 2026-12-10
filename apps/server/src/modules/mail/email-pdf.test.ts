import { afterEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { EMAIL_PDF_CUT_LINE } from '@manila/shared';
import { extractText } from '../reader/extract.ts';
import { emailPdf, emailPdfName, EMAIL_PDF_MAX_PAGES } from './email-pdf.ts';

const SLOW = 60_000;
const EMAIL = {
  from: 'billing@cedar-ridge.example',
  to: ['accounting@example.com'],
  receivedAt: '2027-01-14T10:32:00.000Z',
  subject: 'Payment receipt 2044',
  text: 'Thank you for your payment.\nAmount paid: $120.00\nInvoice 2044',
};

/** The words of each page, joined by spaces, read back with the reader's own text worker. */
async function pageTexts(pdf: Uint8Array): Promise<string[]> {
  const read = await extractText(pdf, { pages: 'first30' });
  if ('refused' in read) throw new Error(`could not read: ${read.refused}`);
  return read.pages.map((p) =>
    p.words
      .map((w) => w.text)
      .join(' ')
      .replace(/\s+/g, ' '),
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe('the email saved as a PDF (plan D4)', () => {
  it('is the same, byte for byte, whenever it is made, so a repeated request saves the same file', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-14T10:40:00Z'));
    const first = await emailPdf(EMAIL);
    vi.setSystemTime(new Date('2031-06-02T23:59:58Z'));
    const second = await emailPdf(EMAIL);
    expect(Buffer.from(second).equals(Buffer.from(first))).toBe(true);
    // No dates in the PDF's own details, and no object streams (as the phone's scans).
    const text = Buffer.from(first).toString('latin1');
    expect(text).not.toMatch(/CreationDate|ModDate/);
    expect(text).not.toMatch(/\/ObjStm/);
    expect(text.startsWith('%PDF-')).toBe(true);
  });

  it(
    'shows From, To, Date and Subject, then the text, on Letter pages',
    async () => {
      const pdf = await emailPdf(EMAIL);
      const doc = await PDFDocument.load(pdf);
      expect(doc.getPageCount()).toBe(1);
      expect(doc.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
      const [page] = await pageTexts(pdf);
      expect(page).toContain('From: billing@cedar-ridge.example');
      expect(page).toContain('To: accounting@example.com');
      expect(page).toContain('Date: 2027-01-14 10:32 UTC');
      expect(page).toContain('Subject: Payment receipt 2044');
      expect(page).toContain('Amount paid: $120.00');
      expect(page!.indexOf('Subject:')).toBeLessThan(page!.indexOf('Thank you'));
    },
    SLOW,
  );

  it(
    'writes characters the standard font cannot show as ?',
    async () => {
      const pdf = await emailPdf({ ...EMAIL, subject: 'Zahlung ✓ 東京 café', text: 'Paid 💳 in full — thanks' });
      const [page] = await pageTexts(pdf);
      expect(page).toContain('Subject: Zahlung ? ?? café');
      // The dash is in the font's own character set; the card emoji (two UTF-16 units) is one ?.
      expect(page).toContain('Paid ? in full — thanks');
    },
    SLOW,
  );

  it(
    'stops after 20 pages with a last line saying the rest is not included',
    async () => {
      const lines = Array.from({ length: 21 * 60 }, (_, i) => `Line ${i + 1} of a very long email`);
      const pdf = await emailPdf({ ...EMAIL, text: lines.join('\n') });
      const doc = await PDFDocument.load(pdf);
      expect(EMAIL_PDF_MAX_PAGES).toBe(20);
      expect(doc.getPageCount()).toBe(20);
      const pages = await pageTexts(pdf);
      expect(pages).toHaveLength(20);
      expect(pages[19]!.trim().endsWith(EMAIL_PDF_CUT_LINE)).toBe(true);
      expect(pages.join(' ')).not.toContain(`Line ${21 * 60} of`);
      // A text that fits says nothing of the kind.
      expect((await pageTexts(await emailPdf(EMAIL)))[0]).not.toContain(EMAIL_PDF_CUT_LINE);
    },
    SLOW,
  );

  it(
    'wraps long lines and long words inside the page',
    async () => {
      const word = 'x'.repeat(400);
      const pdf = await emailPdf({ ...EMAIL, text: `${'word '.repeat(300)}\n${word}` });
      const read = await extractText(pdf, { pages: 'first30' });
      if ('refused' in read) throw new Error('unread');
      const xs = read.pages.flatMap((p) => p.words).filter((w) => /^x+$/.test(w.text));
      expect(xs.length).toBeGreaterThan(1); // the long word was cut across lines
      expect(xs.map((w) => w.text).join('')).toHaveLength(400);
      for (const w of read.pages.flatMap((p) => p.words)) expect(w.x + w.w).toBeLessThanOrEqual(612 - 36);
    },
    SLOW,
  );

  it('is named after the sender and the day it arrived, cut from the timestamp text', () => {
    expect(emailPdfName('billing@cedar-ridge.example', '2027-01-14T23:59:00.000Z')).toBe(
      'Email from billing@cedar-ridge.example 2027-01-14.pdf',
    );
  });

  it(
    'stays quick on a hostile text: a 256K-character word, or 256K empty lines, takes well under a second',
    async () => {
      for (const text of ['x'.repeat(256 * 1024), '\n'.repeat(256 * 1024)]) {
        const t0 = performance.now();
        const first = await emailPdf({ ...EMAIL, text });
        expect(performance.now() - t0).toBeLessThan(1000);
        expect(Buffer.from(await emailPdf({ ...EMAIL, text })).equals(Buffer.from(first))).toBe(true);
        expect((await PDFDocument.load(first)).getPageCount()).toBe(EMAIL_PDF_MAX_PAGES);
      }
    },
    SLOW,
  );
});
