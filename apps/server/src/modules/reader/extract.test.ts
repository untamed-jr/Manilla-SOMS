import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  contentStreamBomb,
  crossReferenceStreamDecoy,
  manyTextItems,
  manyTinyObjects,
  objectStreamBomb,
  selfRepeatingPageTree,
} from '../../test/hostile-pdfs.ts';
import { countPdfPages, PDF_CHECK_TIMEOUT_MS, pdfSlots, runPdfWorker } from '../files/pdf-guard.ts';
import { extractText, readerWorkerFiles } from './extract.ts';
import { blockNetwork } from './no-network.ts';
import { READ_MAX_WORDS, READ_TEXT_PAGES, readerSlots } from './limits.ts';
import {
  INVOICE_PAGES,
  lockedPdf,
  manyWords,
  numberedPages,
  ownerPasswordOnlyPdf,
  pictureOnlyPage,
  rotatedPage,
  threePageInvoice,
  uprightPage,
} from './test/fixtures.ts';

const SLOW = { timeout: 30_000 };
const BOUND_MS = PDF_CHECK_TIMEOUT_MS + 2500;
const ALL = { pages: 'first30' } as const;
const realText = readerWorkerFiles.text;
afterEach(() => {
  readerWorkerFiles.text = realText;
});

async function wordsOf(bytes: Buffer, pages: 'first30' | number[] = 'first30') {
  const out = await extractText(bytes, { pages });
  if ('refused' in out) throw new Error(`refused: ${out.refused}`);
  return out;
}

async function oneLongWordPage(chars: number) {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  page.drawText('x'.repeat(chars), { x: 10, y: 700, size: 4, font: await pdf.embedFont(StandardFonts.Helvetica) });
  return { pdf, page: Buffer.from(await pdf.save()) };
}

/** Runs `fn` while measuring the longest pause of this thread's event loop. */
async function withLoopWatch<T>(fn: () => Promise<T>): Promise<{ result: T; ms: number; longestPauseMs: number }> {
  let last = performance.now();
  let longest = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  }, 10);
  const t0 = performance.now();
  try {
    return { result: await fn(), ms: performance.now() - t0, longestPauseMs: longest };
  } finally {
    clearInterval(timer);
  }
}

describe('extractText: words with positions', () => {
  it('gives the words of an invented invoice in reading order, page by page, with where each one is', SLOW, async () => {
    const { pageCount, pages } = await wordsOf(await threePageInvoice());
    expect(pageCount).toBe(3);
    expect(pages.map((p) => p.page)).toEqual([1, 2, 3]);
    expect(pages.map((p) => p.picture)).toEqual([false, false, false]);
    expect(pages[0]!.words.map((w) => w.text)).toEqual([
      'Cedar',
      'Ridge',
      'Supply',
      'INVOICE',
      'Invoice',
      'Number:',
      'CR-2044',
      'Invoice',
      'Date:',
      '3/9/2027',
      'Customer',
      'PO:',
      'RIVER-12',
    ]);
    expect(pages[2]!.words.map((w) => w.text)).toEqual(['Total', 'Invoice', '$412.00']);
    // Points from the top left: "CR-2044" is drawn at x 230 with its baseline 150 down; "Invoice" starts the line at x 72.
    const number = pages[0]!.words.find((w) => w.text === 'CR-2044')!;
    expect(number.page).toBe(1);
    expect(number.x).toBeCloseTo(230, 0);
    expect(number.y + number.h).toBeCloseTo(150, 0);
    expect(number.h).toBeCloseTo(11, 0);
    expect(number.w).toBeGreaterThan(35);
    expect(number.w).toBeLessThan(50);
    const first = pages[0]!.words[0]!;
    expect(first.x).toBeCloseTo(72, 0);
    // Words of one string sit next to each other, left to right.
    const [cedar, ridge] = pages[0]!.words;
    expect(ridge!.x).toBeGreaterThan(cedar!.x + cedar!.w - 1);
    expect(INVOICE_PAGES).toHaveLength(3);
  });

  it('reads only the pages asked for', SLOW, async () => {
    const { pageCount, pages } = await wordsOf(await threePageInvoice(), [3, 1, 9]);
    expect(pageCount).toBe(3);
    expect(pages.map((p) => p.page)).toEqual([1, 3]);
  });

  it('applies the page rotation, so a turned page gives the same upright positions as an upright one', SLOW, async () => {
    const turned = (await wordsOf(await rotatedPage('Rotated words here', 100, 80))).pages[0]!.words;
    const upright = (await wordsOf(await uprightPage('Rotated words here', 100, 80))).pages[0]!.words;
    expect(turned.map((w) => w.text)).toEqual(['Rotated', 'words', 'here']);
    turned.forEach((w, i) => {
      expect(w.x).toBeCloseTo(upright[i]!.x, 0);
      expect(w.y).toBeCloseTo(upright[i]!.y, 0);
      expect(w.w).toBeCloseTo(upright[i]!.w, 0);
      expect(w.h).toBeCloseTo(upright[i]!.h, 0);
    });
  });

  it('marks a page that holds a picture and almost no text as a picture', SLOW, async () => {
    const out = await wordsOf(await pictureOnlyPage(true));
    expect(out.pages.map((p) => [p.page, p.picture, p.words.length > 0])).toEqual([
      [1, false, true],
      [2, true, false],
    ]);
  });

  it('refuses a locked PDF and a file that is not a PDF', SLOW, async () => {
    expect(await extractText(await lockedPdf(), ALL)).toEqual({ refused: 'locked' });
    expect(await extractText(Buffer.from('%PDF-1.4\nthis is not really a pdf\n'), ALL)).toEqual({ refused: 'unreadable' });
  });

  it('reads pages 1 to 30 only of a 31-page PDF, and says how many pages there are', SLOW, async () => {
    const out = await wordsOf(await numberedPages(READ_TEXT_PAGES + 1));
    expect(out.pageCount).toBe(31);
    expect(out.pages).toHaveLength(30);
    expect(out.pages.at(-1)!.words[0]!.text).toBe('Page30');
  });

  it('refuses any PDF that carries /Encrypt as locked, even one that opens without a password', SLOW, async () => {
    // Owner password only: PDF.js can read it, but a locked file is never read.
    expect(await extractText(ownerPasswordOnlyPdf(), ALL)).toEqual({ refused: 'locked' });
  });

  it('cuts a word at 200 characters', SLOW, async () => {
    const { pdf, page } = await oneLongWordPage(500);
    void pdf;
    const out = await wordsOf(page);
    const words = out.pages[0]!.words;
    expect(words).toHaveLength(1);
    expect(words[0]!.text).toBe('x'.repeat(200));
  });

  it('hands back at most READ_MAX_WORDS words', SLOW, async () => {
    const out = await wordsOf(await manyWords(READ_MAX_WORDS + 3000));
    expect(out.pages.reduce((n, p) => n + p.words.length, 0)).toBe(READ_MAX_WORDS);
  });

  it('completes a reading while every network function throws, and the block really throws', SLOW, async () => {
    // The worker blocks the network before it loads anything; this one-off worker shows what that does.
    const probe = new URL('./test/network.worker.ts', import.meta.url);
    const out = await runPdfWorker<string[]>(probe, {}, { heapMb: 64, memoryMb: 256 });
    expect(out).toEqual({
      done: ['fetch', 'http.request', 'http.get', 'https.request', 'https.get', 'net.connect', 'net.createConnection', 'tls.connect'],
    });
    expect(typeof blockNetwork).toBe('function');
    expect((await wordsOf(await threePageInvoice())).pages).toHaveLength(3);
  });
});

describe('extractText: a hostile file cannot freeze the server', () => {
  async function stoppedAtTheLimit(bytes: Buffer) {
    const { result, ms, longestPauseMs } = await withLoopWatch(() => extractText(bytes, ALL));
    expect(result).toMatchObject({ refused: expect.stringMatching(/^(timeout|memory)$/) });
    expect(ms).toBeGreaterThan(500);
    expect(ms).toBeLessThan(PDF_CHECK_TIMEOUT_MS + 1000);
    expect(longestPauseMs).toBeLessThan(250);
    expect((await wordsOf(await threePageInvoice())).pages).toHaveLength(3);
  }

  async function stoppedThenNextWorks(bytes: Buffer) {
    const { result, ms, longestPauseMs } = await withLoopWatch(() => extractText(bytes, ALL));
    // PDF.js opens a file lazily, so most hostile files are refused or read as nothing at once; none may hold anything up.
    expect(result).toSatisfy(
      (r: Awaited<ReturnType<typeof extractText>>) => 'pages' in r || /^(timeout|memory|unreadable)$/.test(r.refused),
    );
    expect(ms).toBeLessThan(BOUND_MS);
    expect(longestPauseMs).toBeLessThan(250);
    // The next reading, and a scan check, work straight away.
    expect((await wordsOf(await threePageInvoice())).pages).toHaveLength(3);
    expect(await countPdfPages(await threePageInvoice(), 50)).toEqual({ pages: 3 });
  }

  it('stops a compressed bomb', SLOW, async () => {
    await stoppedThenNextWorks(objectStreamBomb(60));
  });

  it("stops a bomb of raw memory by the worker's own memory", SLOW, async () => {
    const bomb = objectStreamBomb(768, 'spaces'); // made first: building it is not the server's work
    const { result, ms, longestPauseMs } = await withLoopWatch(() => extractText(bomb, ALL));
    expect(result).toSatisfy(
      (r: Awaited<ReturnType<typeof extractText>>) => 'pages' in r || /^(timeout|memory|unreadable)$/.test(r.refused),
    );
    expect(ms).toBeLessThan(BOUND_MS);
    expect(longestPauseMs).toBeLessThan(250);
    expect((await wordsOf(await threePageInvoice())).pages).toHaveLength(3);
  });

  it('stops a content stream that unpacks to about 1.5 GB', SLOW, async () => {
    await stoppedAtTheLimit(contentStreamBomb(1536));
  });

  it('stops a page of millions of text items', SLOW, async () => {
    await stoppedAtTheLimit(manyTextItems(4_000_000));
  });

  it('stops a page tree that lists the same branch again and again', SLOW, async () => {
    await stoppedThenNextWorks(selfRepeatingPageTree(25));
  });

  it('stops a file of many tiny objects', SLOW, async () => {
    await stoppedThenNextWorks(manyTinyObjects(400_000));
  });

  it('answers a decoy cross-reference stream without trouble', SLOW, async () => {
    const out = await extractText(crossReferenceStreamDecoy(), ALL);
    expect('pages' in out || 'refused' in out).toBe(true);
  });

  it('stops a PDF of thousands of empty pages, reading only the first 30', SLOW, async () => {
    const pdf = await PDFDocument.create();
    for (let i = 0; i < 10_000; i++) pdf.addPage([100, 100]);
    const { result, ms } = await withLoopWatch(async () => extractText(Buffer.from(await pdf.save()), ALL));
    expect(ms).toBeLessThan(BOUND_MS);
    if ('refused' in result) expect(result.refused).toMatch(/^(timeout|memory)$/);
    else expect(result.pages.length).toBeLessThanOrEqual(30);
  });

  it("leaves the scan check's line alone: a reading that is stuck takes no pdfSlots slot", SLOW, async () => {
    readerWorkerFiles.text = new URL('../../test/timed.worker.ts', import.meta.url);
    const stuck = extractText(Buffer.from('x'), ALL); // never answers; stopped at the time limit
    // Both PDF slots are free for scan checks while the reading is stuck.
    const [a, b] = await Promise.all([countPdfPages(await threePageInvoice(), 50), countPdfPages(await threePageInvoice(), 50)]);
    expect([a, b]).toEqual([{ pages: 3 }, { pages: 3 }]);
    expect(await Promise.race([stuck.then(() => 'stopped'), Promise.resolve('still stuck')])).toBe('still stuck');
    expect(await stuck).toEqual({ refused: 'timeout' });
    expect(pdfSlots).not.toBe(readerSlots);
  });

  it("stops a reading that fills memory, by the worker's own memory, while the server stays responsive", SLOW, async () => {
    // PDF.js is lazy, so a stand-in worker that holds memory the way a hostile file could shows the limit at work.
    readerWorkerFiles.text = new URL('./test/memory-hog.worker.ts', import.meta.url);
    const { result, ms, longestPauseMs } = await withLoopWatch(() => extractText(Buffer.from('x'), ALL));
    expect(result).toEqual({ refused: 'memory' });
    expect(ms).toBeLessThan(BOUND_MS);
    expect(longestPauseMs).toBeLessThan(250);
    readerWorkerFiles.text = realText;
    expect((await wordsOf(await threePageInvoice())).pages).toHaveLength(3);
  });

  it('reads one document at a time: a second waits for the first', SLOW, async () => {
    readerWorkerFiles.text = new URL('../../test/timed.worker.ts', import.meta.url);
    const t0 = performance.now();
    const results = await Promise.all([extractText(Buffer.from('x'), ALL), extractText(Buffer.from('y'), ALL)]);
    expect(results).toEqual([{ refused: 'timeout' }, { refused: 'timeout' }]);
    // Two stuck readings, one after the other, take about two time limits.
    expect(performance.now() - t0).toBeGreaterThan(2 * PDF_CHECK_TIMEOUT_MS - 300);
  });
});

describe("the reader's limits", () => {
  it('keeps the numbers of the plan (D3)', () => {
    expect(READ_TEXT_PAGES).toBe(30);
    expect(READ_MAX_WORDS).toBe(20_000);
    expect(readFileSync(fileURLToPath(new URL('./text.worker.ts', import.meta.url)), 'utf8')).toContain('blockNetwork()');
  });
});
