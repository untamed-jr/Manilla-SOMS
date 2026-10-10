import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  hugePlainArray,
  manyTinyObjects,
  objectStreamBomb,
  pdfWithDeclaredCount,
  selfRepeatingPageTree,
} from '../../test/hostile-pdfs.ts';
import { countPdfPages, PDF_CHECK_TIMEOUT_MS } from './pdf-guard.ts';

const PHOTO = readFileSync(fileURLToPath(new URL('../../test/fixtures/photo.jpg', import.meta.url)));
/** The refusal must come within the time limit plus room for starting and stopping the worker. */
const BOUND_MS = PDF_CHECK_TIMEOUT_MS + 1500;
const SLOW = { timeout: 30_000 };

/** Runs `fn` while measuring the longest pause of this thread's event loop (a frozen loop shows as one long pause). */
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
    const result = await fn();
    return { result, ms: performance.now() - t0, longestPauseMs: longest };
  } finally {
    clearInterval(timer);
  }
}

describe('countPdfPages: the guarded PDF check', () => {
  it('counts the pages really in the page tree, not the number the file declares', async () => {
    expect(await countPdfPages(pdfWithDeclaredCount(60, 1), 500)).toEqual({ pages: 60 });
    expect(await countPdfPages(pdfWithDeclaredCount(1, 999), 50)).toEqual({ pages: 1 });
  });

  it('stops counting just past the limit', async () => {
    expect(await countPdfPages(pdfWithDeclaredCount(600, 600), 50)).toEqual({ pages: 51 });
  });

  it('refuses a page tree that lists the same branch twice, at once and without walking millions of pages', async () => {
    const { result, ms } = await withLoopWatch(() => countPdfPages(selfRepeatingPageTree(25), 500));
    expect(result).toEqual({ refused: 'unreadable' });
    expect(ms).toBeLessThan(BOUND_MS);
  });

  it('says a password-locked PDF is locked and a broken one unreadable', async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const plain = Buffer.from(await pdf.save({ useObjectStreams: false }));
    const locked = Buffer.from(plain.toString('latin1').replace('/Root', '/Encrypt << /Filter /Standard /V 1 /R 2 /O (x) /U (y) /P -1 >> /Root'), 'latin1');
    expect(await countPdfPages(locked, 50)).toEqual({ refused: 'locked' });
    expect(await countPdfPages(Buffer.from('%PDF-1.4\nthis is not really a pdf\n'), 50)).toEqual({ refused: 'unreadable' });
  });

  it('stops a compressed bomb within the time limit while the server stays responsive', SLOW, async () => {
    const bomb = objectStreamBomb(60); // 60 KB on disk; in-process it took over 10 s and about 2 GB
    const { result, ms, longestPauseMs } = await withLoopWatch(() => countPdfPages(bomb, 500));
    expect(result).toMatchObject({ refused: expect.stringMatching(/^(timeout|memory)$/) });
    expect(ms).toBeLessThan(BOUND_MS);
    expect(longestPauseMs).toBeLessThan(250);
  });

  it('stops a bomb of raw memory (spaces) by its memory, not only by time', SLOW, async () => {
    const bomb = objectStreamBomb(768, 'spaces'); // under 1 MB on disk, 768 MB once unpacked
    const { result, ms, longestPauseMs } = await withLoopWatch(() => countPdfPages(bomb, 500));
    expect(result).toEqual({ refused: 'memory' });
    expect(ms).toBeLessThan(PDF_CHECK_TIMEOUT_MS);
    expect(longestPauseMs).toBeLessThan(250);
  });

  it('stops a file of many tiny objects at the time limit', SLOW, async () => {
    const objects = manyTinyObjects(400_000); // 17 MB; in-process it took about 6 s
    const { result, ms, longestPauseMs } = await withLoopWatch(() => countPdfPages(objects, 500));
    expect(result).toMatchObject({ refused: expect.stringMatching(/^(timeout|memory)$/) });
    expect(ms).toBeLessThan(BOUND_MS);
    expect(longestPauseMs).toBeLessThan(250);
  });

  it('stops a slow file that passes every byte check, while the server stays responsive', SLOW, async () => {
    const slow = hugePlainArray(30); // in-process it took 5.9 s and about 1 GB
    const { result, ms, longestPauseMs } = await withLoopWatch(() => countPdfPages(slow, 50));
    expect(result).toMatchObject({ refused: expect.stringMatching(/^(timeout|memory)$/) });
    expect(ms).toBeLessThan(BOUND_MS);
    expect(longestPauseMs).toBeLessThan(250);
  });

  it('checks a normal 50-page scan quickly', SLOW, async () => {
    const pdf = await PDFDocument.create();
    for (let i = 0; i < 50; i++) {
      const page = pdf.addPage([612, 792]);
      page.drawImage(await pdf.embedJpg(new Uint8Array(PHOTO)), { x: 0, y: 0, width: 612, height: 792 });
    }
    const scan = Buffer.from(await pdf.save({ useObjectStreams: false }));
    const { result, ms } = await withLoopWatch(() => countPdfPages(scan, 50));
    expect(result).toEqual({ pages: 50 });
    expect(ms).toBeLessThan(1500);
  });

  it('runs two checks at once without mixing up their answers', SLOW, async () => {
    const [a, b, c] = await Promise.all([
      countPdfPages(pdfWithDeclaredCount(3, 3), 50),
      countPdfPages(selfRepeatingPageTree(10), 50),
      countPdfPages(pdfWithDeclaredCount(7, 1), 50),
    ]);
    expect([a, b, c]).toEqual([{ pages: 3 }, { refused: 'unreadable' }, { pages: 7 }]);
  });
});
