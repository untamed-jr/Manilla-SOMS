import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  crossReferenceStreamDecoy,
  emptyBranches,
  hugePlainArray,
  manyTinyObjects,
  objectStreamBomb,
  pdfWithDeclaredCount,
  selfRepeatingPageTree,
} from '../../test/hostile-pdfs.ts';
import { countPdfPages, PDF_CHECK_TIMEOUT_MS, PdfWorkerFailed, pdfWorkerFiles, runPdfWorker } from './pdf-guard.ts';

const PHOTO = readFileSync(fileURLToPath(new URL('../../test/fixtures/photo.jpg', import.meta.url)));
/** The refusal must come within the time limit plus room for starting and stopping the worker. */
const BOUND_MS = PDF_CHECK_TIMEOUT_MS + 1500;
const SLOW = { timeout: 30_000 };
const SCAN = { scanObjects: 520 };
const realPagesWorker = pdfWorkerFiles.pages;
afterEach(() => {
  pdfWorkerFiles.pages = realPagesWorker;
});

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

/** A scan as Manila's phone makes it: one JPEG per page, saved without object streams. */
async function phoneScan(pages: number, jpeg: Uint8Array = new Uint8Array(PHOTO)): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const page = pdf.addPage([612, 792]);
    page.drawImage(await pdf.embedJpg(jpeg), { x: 0, y: 0, width: 612, height: 792 });
  }
  return Buffer.from(await pdf.save({ useObjectStreams: false }));
}

/** photo.jpg with a comment segment holding `text` right after its start marker: still a valid JPEG. */
function jpegWithComment(text: string): Uint8Array {
  const body = Buffer.from(text, 'latin1');
  const segment = Buffer.concat([Buffer.from([0xff, 0xfe, (body.length + 2) >> 8, (body.length + 2) & 0xff]), body]);
  return new Uint8Array(Buffer.concat([PHOTO.subarray(0, 2), segment, PHOTO.subarray(2)]));
}

/** Message ports still open in this process: a worker left running keeps one. */
const openPorts = () => process.getActiveResourcesInfo().filter((r) => r === 'MessagePort').length;

describe('countPdfPages: the guarded PDF check', () => {
  it('counts the pages really in the page tree, not the number the file declares', async () => {
    expect(await countPdfPages(pdfWithDeclaredCount(60, 1), 500)).toEqual({ pages: 60 });
    expect(await countPdfPages(pdfWithDeclaredCount(1, 999), 50)).toEqual({ pages: 1 });
  });

  it('stops counting just past the limit', async () => {
    expect(await countPdfPages(pdfWithDeclaredCount(600, 600), 50)).toEqual({ pages: 51 });
  });

  it('walks at most 4 entries per allowed page (plus 64), even when they hold no pages', async () => {
    expect(await countPdfPages(emptyBranches(10), 50)).toEqual({ pages: 0 });
    expect(await countPdfPages(emptyBranches(265), 50)).toEqual({ pages: 51 });
  });

  it('refuses a page tree that lists the same branch twice, at once and without walking millions of pages', async () => {
    const { result, ms } = await withLoopWatch(() => countPdfPages(selfRepeatingPageTree(25), 500));
    expect(result).toEqual({ refused: 'unreadable' });
    expect(ms).toBeLessThan(BOUND_MS);
  });

  it('says a password-locked PDF is locked and a broken one unreadable', async () => {
    const plain = await phoneScan(1);
    const locked = Buffer.from(
      plain.toString('latin1').replace('/Root', '/Encrypt << /Filter /Standard /V 1 /R 2 /O (x) /U (y) /P -1 >> /Root'),
      'latin1',
    );
    expect(await countPdfPages(locked, 50)).toEqual({ refused: 'locked' });
    expect(await countPdfPages(Buffer.from('%PDF-1.4\nthis is not really a pdf\n'), 50)).toEqual({ refused: 'unreadable' });
  });

  it('reads a stored original from its path, so the caller need not hold it in memory', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'manila-guard-'));
    try {
      await writeFile(join(dir, 'a.pdf'), pdfWithDeclaredCount(3, 3));
      expect(await countPdfPages({ path: join(dir, 'a.pdf') }, 50)).toEqual({ pages: 3 });
      expect(await countPdfPages({ path: join(dir, 'missing.pdf') }, 50)).toEqual({ refused: 'unreadable' });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('stops a compressed bomb within the time limit while the server stays responsive', SLOW, async () => {
    const bomb = objectStreamBomb(60); // 60 KB on disk; in-process it took over 10 s and about 2 GB
    const { result, ms, longestPauseMs } = await withLoopWatch(() => countPdfPages(bomb, 500));
    expect(result).toMatchObject({ refused: expect.stringMatching(/^(timeout|memory)$/) });
    expect(ms).toBeLessThan(BOUND_MS);
    expect(longestPauseMs).toBeLessThan(250);
  });

  it("stops a lone bomb of raw memory (spaces) by the worker's own memory", SLOW, async () => {
    const bomb = objectStreamBomb(768, 'spaces'); // under 1 MB on disk, 768 MB once unpacked
    const { result, ms, longestPauseMs } = await withLoopWatch(() => countPdfPages(bomb, 500));
    // Stopped by memory, which comes before the time limit.
    expect(result).toEqual({ refused: 'memory' });
    expect(ms).toBeLessThan(BOUND_MS);
    expect(longestPauseMs).toBeLessThan(250);
  });

  it('does not refuse a good PDF because of memory used elsewhere (another bomb, big uploads held by the server)', SLOW, async () => {
    const bomb = objectStreamBomb(768, 'spaces');
    // A good PDF that takes well under a second to check and uses about 100 MB of its own.
    const good = hugePlainArray(3, 'good');
    const other = countPdfPages(bomb, 500);
    let held: Buffer[] = [];
    // While the good PDF is being checked, the main thread takes 700 MB, as when big uploads arrive together.
    const hold = new Promise<void>((resolve) =>
      setTimeout(() => {
        held = Array.from({ length: 7 }, () => Buffer.alloc(100 * 1024 * 1024, 1));
        resolve();
      }, 100),
    );
    const [mine] = await Promise.all([countPdfPages(good, 50), hold]);
    expect(mine).toEqual({ pages: 1 });
    // The bomb itself is still stopped (by its memory, or by time while the big buffers were being filled).
    expect(await other).toMatchObject({ refused: expect.stringMatching(/^(memory|timeout)$/) });
    expect(held).toHaveLength(7);
    held = [];
  });

  it('stops a file of many tiny objects at the time limit', SLOW, async () => {
    const objects = manyTinyObjects(400_000); // 17 MB; in-process it took about 6 s
    const { result, ms, longestPauseMs } = await withLoopWatch(() => countPdfPages(objects, 500));
    expect(result).toMatchObject({ refused: expect.stringMatching(/^(timeout|memory)$/) });
    expect(ms).toBeLessThan(BOUND_MS);
    expect(longestPauseMs).toBeLessThan(250);
  });

  it('stops a slow file at the time limit, while the server stays responsive', SLOW, async () => {
    const slow = hugePlainArray(30); // in-process it took 5.9 s and about 1 GB
    const { result, ms, longestPauseMs } = await withLoopWatch(() => countPdfPages(slow, 50));
    expect(result).toMatchObject({ refused: expect.stringMatching(/^(timeout|memory)$/) });
    expect(ms).toBeLessThan(BOUND_MS);
    expect(longestPauseMs).toBeLessThan(250);
  });

  it('stops at a shorter limit when the caller has less time left, and says so', SLOW, async () => {
    const t0 = performance.now();
    expect(await countPdfPages(hugePlainArray(30), 50, { limitMs: 500 })).toEqual({ refused: 'budget' });
    expect(performance.now() - t0).toBeLessThan(1500);
  });

  it('leaves no worker running after it stops one', SLOW, async () => {
    const before = openPorts();
    expect(await countPdfPages(manyTinyObjects(400_000), 500)).toMatchObject({ refused: 'timeout' });
    await new Promise((r) => setTimeout(r, 300));
    expect(openPorts()).toBeLessThanOrEqual(before);
  });

  it('checks a normal 50-page scan quickly', SLOW, async () => {
    const scan = await phoneScan(50);
    const { result, ms } = await withLoopWatch(() => countPdfPages(scan, 50, SCAN));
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

  it('reports a worker that cannot start as a server failure, never as an unreadable file', async () => {
    pdfWorkerFiles.pages = new URL('./missing.worker.ts', import.meta.url);
    const failure = await countPdfPages(pdfWithDeclaredCount(1, 1), 50).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(PdfWorkerFailed);
    expect(String((failure as Error).message)).toContain('missing.worker.ts');
  });
});

describe("countPdfPages for a scan: the structure Manila's phone always makes", () => {
  it(
    'refuses object streams and cross-reference streams by their real type, also with escaped names, without unpacking them',
    SLOW,
    async () => {
      for (const bomb of [objectStreamBomb(60), objectStreamBomb(60, 'zeros', { escapedName: true })]) {
        const { result, ms } = await withLoopWatch(() => countPdfPages(bomb, 50, SCAN));
        expect(result).toEqual({ refused: 'structure' });
        expect(ms).toBeLessThan(1500);
      }
      expect(await countPdfPages(crossReferenceStreamDecoy(), 50, SCAN)).toEqual({ refused: 'structure' });
      // The same decoy is an ordinary, readable PDF when it is not a scan.
      expect(await countPdfPages(crossReferenceStreamDecoy(), 50)).toEqual({ pages: 1 });
      const fromOtherApp = await PDFDocument.create();
      fromOtherApp.addPage();
      expect(await countPdfPages(Buffer.from(await fromOtherApp.save()), 50, SCAN)).toEqual({ refused: 'structure' });
    },
  );

  it('refuses a scan with more objects than allowed, stopping as soon as it has too many', SLOW, async () => {
    const stuffed = manyTinyObjects(5000);
    const { result, ms } = await withLoopWatch(() => countPdfPages(stuffed, 50, SCAN));
    expect(result).toEqual({ refused: 'structure' });
    expect(ms).toBeLessThan(1500);
    expect(await countPdfPages(stuffed, 50)).toEqual({ pages: 1 });
    expect(await countPdfPages(manyTinyObjects(500), 50, SCAN)).toEqual({ pages: 1 });
  });

  it('accepts a phone scan whose picture bytes happen to contain /XRef, /ObjStm and over a thousand "obj"', async () => {
    const jpeg = jpegWithComment(`/XRef /ObjStm /X#52ef ${'obj endobj '.repeat(1200)}`);
    expect(await countPdfPages(await phoneScan(2, jpeg), 50, SCAN)).toEqual({ pages: 2 });
  });
});

describe('runPdfWorker: the time of each step', () => {
  const timed = new URL('../../test/timed.worker.ts', import.meta.url);
  const limits = { heapMb: 64, memoryMb: 256 };

  it('gives each step the default time when the caller names none', SLOW, async () => {
    const t0 = performance.now();
    expect(await runPdfWorker(timed, { delaysMs: [100], never: true }, limits)).toEqual({ stopped: 'timeout', step: 0 });
    expect(performance.now() - t0).toBeGreaterThan(PDF_CHECK_TIMEOUT_MS - 200);
    expect(performance.now() - t0).toBeLessThan(BOUND_MS);
  });

  it("stops a step at the caller's own time, shorter than the default", SLOW, async () => {
    const t0 = performance.now();
    expect(await runPdfWorker(timed, { delaysMs: [], never: true }, { ...limits, stepMs: 400 })).toEqual({ stopped: 'timeout', step: 0 });
    expect(performance.now() - t0).toBeLessThan(1500);
  });

  it('lets each step take longer than the default when the caller says so, and restarts the clock at every step', SLOW, async () => {
    // Two steps of 2.2 s are 4.4 s together: more than one default step, but each is within the caller's 3.5 s.
    expect(await runPdfWorker(timed, { delaysMs: [2200, 2200] }, { ...limits, stepMs: 3500 })).toEqual({ done: 'finished' });
    expect(await runPdfWorker(timed, { delaysMs: [100, 200], never: true }, { ...limits, stepMs: 600 })).toEqual({
      stopped: 'timeout',
      step: 1,
    });
  });

  it(
    'does not count the time a worker takes to start (loading its libraries) against the first step, when it says ready',
    SLOW,
    async () => {
      // Starting takes 700 ms here, more than the 300 ms step limit: a slow machine's start-up must not look like a slow file.
      const opts = { ...limits, stepMs: 300, awaitReady: true };
      expect(await runPdfWorker(timed, { bootMs: 700, delaysMs: [100] }, opts)).toEqual({ done: 'finished' });
    },
  );

  it('still stops the first step at its own time once the worker is ready, and a worker that never gets ready', SLOW, async () => {
    const opts = { ...limits, stepMs: 300, awaitReady: true };
    expect(await runPdfWorker(timed, { bootMs: 50, delaysMs: [], never: true }, opts)).toEqual({ stopped: 'timeout', step: 0 });
    const t0 = performance.now();
    // Never starting says nothing about the file: it is a failed worker (PdfWorkerFailed), never a 'timeout' verdict on the file.
    await expect(runPdfWorker(timed, { neverReady: true }, { ...opts, bootMs: 600 })).rejects.toBeInstanceOf(PdfWorkerFailed);
    expect(performance.now() - t0).toBeLessThan(2000);
  });

  it('keeps timing from the start for a worker that does not say ready (the old behaviour)', SLOW, async () => {
    expect(await runPdfWorker(timed, { bootMs: 700, delaysMs: [100] }, { ...limits, stepMs: 300 })).toEqual({
      stopped: 'timeout',
      step: 0,
    });
  });

  it('stops a job whose steps are each fast but together take too long (totalMs)', SLOW, async () => {
    const t0 = performance.now();
    const steps = { delaysMs: [400, 400, 400, 400, 400, 400] };
    expect(await runPdfWorker(timed, steps, { ...limits, stepMs: 1000, totalMs: 1500 })).toMatchObject({ stopped: 'timeout' });
    expect(performance.now() - t0).toBeLessThan(2500);
    expect(await runPdfWorker(timed, { delaysMs: [100, 100] }, { ...limits, stepMs: 1000, totalMs: 1500 })).toEqual({ done: 'finished' });
  });
});
