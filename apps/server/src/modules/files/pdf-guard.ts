import { Worker } from 'node:worker_threads';
import { Slots } from './slots.ts';

/**
 * Untrusted PDFs are never opened on the server's main thread. A crafted PDF of a few kilobytes can make a PDF library
 * work for many seconds or fill gigabytes of memory, which would freeze every other request. So each PDF job runs in a
 * worker thread that is stopped hard when it runs too long or uses too much memory, and only a few run at once.
 * Every caller that opens a PDF someone uploaded (scans, combined bundle PDFs, the reader in Plan 3) goes through here.
 */

/** How long one PDF may take to open and be counted (and, in a combined PDF, each document in it). */
export const PDF_CHECK_TIMEOUT_MS = 3000;
/** How long writing out a combined PDF may take once every document is in it. */
export const PDF_SAVE_TIMEOUT_MS = 30_000;
/** The worker's JavaScript memory (V8 heap); going over it stops the worker. */
export const PDF_WORKER_HEAP_MB = 256;
/** Raw memory (outside the heap, such as unpacked data) the whole server may grow by while one PDF is opened. */
export const PDF_WORKER_MEMORY_GROWTH_MB = 512;
/** PDF jobs that may run at once; the rest wait in line. */
export const PDF_JOBS_AT_ONCE = 2;
/** How long a PDF job may wait in line before the request is refused as busy. */
export const PDF_QUEUE_WAIT_MS = 10_000;
export const PDF_BUSY_MESSAGE = 'Manila is busy checking other files. Please try again in a moment.';

const MEMORY_SAMPLE_MS = 20;

/** The one line every PDF job waits in. */
export const pdfSlots = new Slots(PDF_JOBS_AT_ONCE, PDF_QUEUE_WAIT_MS, PDF_BUSY_MESSAGE);

/** Why a worker was stopped, and during which step (the worker reports each step it starts). */
export type Stopped = { stopped: 'timeout' | 'memory' | 'crash'; step: number };

/**
 * Runs one worker to its answer. The worker posts `{ step, save? }` as it starts each step and `{ done }` at the end.
 * Each step gets PDF_CHECK_TIMEOUT_MS (PDF_SAVE_TIMEOUT_MS when it is the final save) and may grow the server's memory
 * by at most PDF_WORKER_MEMORY_GROWTH_MB (not checked while saving, which legitimately builds the whole output).
 * The caller must hold a slot (pdfSlots.run).
 */
export function runPdfWorker<T>(file: URL, data: unknown, heapMb: number): Promise<{ done: T } | Stopped> {
  return new Promise((resolve) => {
    const worker = new Worker(file, {
      workerData: data,
      // Node strips the TypeScript types itself; the worker needs no loader from the parent.
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: heapMb, maxYoungGenerationSizeMb: 32 },
      stdout: true,
      stderr: true,
    });
    let step = 0;
    let saving = false;
    let baseline = process.memoryUsage.rss();
    let finished = false;
    let timer: NodeJS.Timeout;
    const finish = (answer: { done: T } | Stopped) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearInterval(watch);
      void worker.terminate();
      resolve(answer);
    };
    const startStep = () => {
      clearTimeout(timer);
      baseline = process.memoryUsage.rss();
      timer = setTimeout(() => finish({ stopped: 'timeout', step }), saving ? PDF_SAVE_TIMEOUT_MS : PDF_CHECK_TIMEOUT_MS);
    };
    const watch = setInterval(() => {
      if (!saving && process.memoryUsage.rss() - baseline > PDF_WORKER_MEMORY_GROWTH_MB * 1024 * 1024) finish({ stopped: 'memory', step });
    }, MEMORY_SAMPLE_MS);
    startStep();
    worker.on('message', (m: { step?: number; save?: boolean; done?: T }) => {
      if ('done' in m) return finish({ done: m.done as T });
      step = m.step ?? step;
      saving = m.save === true;
      startStep();
    });
    worker.on('error', (err: NodeJS.ErrnoException) => finish({ stopped: err.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'memory' : 'crash', step }));
    worker.on('exit', () => finish({ stopped: 'crash', step }));
  });
}

export type PageCount = { pages: number } | { refused: 'unreadable' | 'locked' | 'timeout' | 'memory' };

const pagesWorker = new URL('./pdf-pages.worker.ts', import.meta.url);

/**
 * Opens an untrusted PDF in a worker and counts the pages really in its page tree (never the /Count it declares),
 * stopping just past `maxPages` (answering `maxPages + 1`). Refused when it cannot be opened, is locked with a password,
 * has a page tree that names a node twice, or takes too long or too much memory. Waits in line for a free slot; a long
 * wait throws SERVICE_BUSY. Only reads the bytes: the worker gets its own copy.
 */
export async function countPdfPages(bytes: Uint8Array, maxPages: number): Promise<PageCount> {
  const outcome = await pdfSlots.run(() => runPdfWorker<PageCount>(pagesWorker, { bytes, maxPages }, PDF_WORKER_HEAP_MB));
  if ('done' in outcome) return outcome.done;
  return { refused: outcome.stopped === 'crash' ? 'unreadable' : outcome.stopped };
}
