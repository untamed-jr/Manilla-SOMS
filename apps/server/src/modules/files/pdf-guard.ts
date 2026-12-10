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
/**
 * How long a worker that says `ready` (see runPdfWorker) may take to start: to load its own libraries, before it has touched
 * the file. A busy machine can take seconds for that, so it is not counted against the file's first step.
 */
export const PDF_WORKER_BOOT_MS = 30_000;
/** The worker's JavaScript memory (V8 heap); going over it stops the worker. */
export const PDF_WORKER_HEAP_MB = 256;
/**
 * The worker's own memory, its heap plus what it holds outside the heap (unpacked data), as the worker itself reports
 * it. Memory used anywhere else in the server never counts against a PDF.
 */
export const PDF_WORKER_MEMORY_MB = 512;
/** PDF jobs that may run at once; the rest wait in line. */
export const PDF_JOBS_AT_ONCE = 2;
/** How long a PDF job may wait in line before the request is refused as busy (503, try again). */
export const PDF_QUEUE_WAIT_MS = 10_000;
export const PDF_BUSY_MESSAGE = 'Manila is busy checking other files. Please try again in a moment.';

const MEMORY_SAMPLE_MS = 20;

/** The one line every PDF job waits in. Each worker run takes a slot and gives it back when it ends. */
export const pdfSlots = new Slots(PDF_JOBS_AT_ONCE, PDF_QUEUE_WAIT_MS, PDF_BUSY_MESSAGE);

/** The worker files. A test may point one at a file that does not exist, to see a failing worker reported. */
export const pdfWorkerFiles = {
  pages: new URL('./pdf-pages.worker.ts', import.meta.url),
  split: new URL('./pdf-split.worker.ts', import.meta.url),
};

/**
 * A worker that crashed or could not start: a fault of the server (for example a Node.js without TypeScript type
 * stripping), never of the file. It reaches the route's error handler, which logs it and answers a plain 500.
 */
export class PdfWorkerFailed extends Error {
  constructor(file: URL, cause: unknown) {
    super(`The PDF worker ${file.pathname} failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = 'PdfWorkerFailed';
  }
}

export type WorkerLimits = {
  heapMb: number;
  /** The worker's own memory (heap plus outside the heap), not counted while it saves its output. */
  memoryMb: number;
  /** Each step's time (default PDF_CHECK_TIMEOUT_MS). The reader gives a slow step, such as reading a picture, more. */
  stepMs?: number;
  /** The whole job's time, however fast each step is (default: no limit). Going over it is reported as 'timeout'. */
  totalMs?: number;
  /**
   * For a worker that posts `{ ready: true }` once its libraries are loaded and before it reads the file. Until then only the
   * server's own code runs (the file is not touched), so the wait has its own limit (`bootMs`, default PDF_WORKER_BOOT_MS) and the
   * first step's clock starts at `ready`. From then on every limit applies as before, to the file. Without it, the clock starts at once.
   */
  awaitReady?: boolean;
  bootMs?: number;
  /** A shorter time for the first step only; stopping it is reported as 'budget'. */
  firstStepMs?: number;
};

/** Why a worker was stopped, and during which step (the worker reports each step it starts). */
export type Stopped = { stopped: 'timeout' | 'memory' | 'budget'; step: number };

/**
 * Runs one worker to its answer. The worker posts `{ step, save? }` as it starts each step and `{ done }` at the end
 * (and, with `awaitReady`, `{ ready: true }` first).
 * Each step gets `limits.stepMs` (default PDF_CHECK_TIMEOUT_MS; PDF_SAVE_TIMEOUT_MS for the final save). The worker's own memory is sampled
 * while it works and it is stopped above `memoryMb`. A worker that crashes or cannot start rejects with
 * PdfWorkerFailed. The worker is always terminated. The caller must hold a slot (pdfSlots.run).
 */
export function runPdfWorker<T>(file: URL, data: unknown, limits: WorkerLimits): Promise<{ done: T } | Stopped> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(file, {
      workerData: data,
      // Node strips the TypeScript types itself (Node.js 22.18 or later); the worker needs no loader from the parent.
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: limits.heapMb, maxYoungGenerationSizeMb: 32 },
      stdout: true,
      stderr: true,
    });
    let step = 0;
    let saving = false;
    let finished = false;
    let sampling = false;
    let timer: NodeJS.Timeout | undefined;
    const total = limits.totalMs === undefined ? undefined : setTimeout(() => finish({ stopped: 'timeout', step }), limits.totalMs);
    const end = () => {
      finished = true;
      clearTimeout(timer);
      clearTimeout(total);
      clearInterval(watch);
      void worker.terminate();
    };
    const finish = (answer: { done: T } | Stopped) => {
      if (finished) return;
      end();
      resolve(answer);
    };
    const fail = (cause: unknown) => {
      if (finished) return;
      end();
      reject(new PdfWorkerFailed(file, cause));
    };
    const startStep = () => {
      clearTimeout(timer);
      const each = limits.stepMs ?? PDF_CHECK_TIMEOUT_MS;
      const short = step === 0 && !saving && limits.firstStepMs !== undefined && limits.firstStepMs < each;
      const ms = saving ? PDF_SAVE_TIMEOUT_MS : short ? limits.firstStepMs! : each;
      timer = setTimeout(() => finish({ stopped: short ? 'budget' : 'timeout', step }), Math.max(ms, 0));
    };
    // The worker answers how much memory it holds even while it is busy parsing.
    const watch = setInterval(() => {
      if (sampling || saving || finished) return;
      sampling = true;
      worker
        .getHeapStatistics()
        .then((s) => {
          if (s.used_heap_size + s.external_memory > limits.memoryMb * 1024 * 1024) finish({ stopped: 'memory', step });
        })
        .catch(() => {})
        .finally(() => (sampling = false));
    }, MEMORY_SAMPLE_MS);
    if (limits.awaitReady) {
      // Not started in time is the machine's fault, not a verdict on the file: reported as a failed worker, never as 'timeout'.
      timer = setTimeout(() => fail(new Error('it did not start in time')), limits.bootMs ?? PDF_WORKER_BOOT_MS);
    } else startStep();
    worker.on('message', (m: { step?: number; save?: boolean; done?: T; ready?: boolean }) => {
      if (m.ready) {
        if (limits.awaitReady) startStep(); // started: the first step's clock begins now
        return;
      }
      if ('done' in m) return finish({ done: m.done as T });
      step = m.step ?? step;
      saving = m.save === true;
      startStep();
    });
    worker.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ERR_WORKER_OUT_OF_MEMORY') finish({ stopped: 'memory', step });
      else fail(err);
    });
    worker.on('exit', (code) => fail(new Error(`it stopped early (exit code ${code})`)));
  });
}

/** A PDF to open: its bytes, or the path of a stored original (read inside the worker, one at a time). */
export type PdfInput = Uint8Array | { path: string };

export type PageCount =
  | { pages: number }
  /** structure: not shaped like Manila's own scan. budget: the caller's time ran out first (says nothing about the file). */
  | { refused: 'unreadable' | 'locked' | 'timeout' | 'memory' | 'structure' | 'budget' };

/**
 * Opens an untrusted PDF in its own worker and counts the pages really in its page tree (never the /Count it declares),
 * stopping just past `maxPages` (answering `maxPages + 1`). Refused when it cannot be opened, is locked with a password,
 * has a page tree that names a node twice, or takes too long or too much memory.
 *
 * With `scanObjects`, it must also be shaped like Manila's own scan PDF: no object streams and no cross-reference
 * streams (recognised by their real type, before they are unpacked) and at most `scanObjects` objects (stopping as soon
 * as there are more). `limitMs` shortens the time limit when the caller has less time left.
 *
 * Waits in line for a free slot; a long wait throws SERVICE_BUSY. A worker that fails to run throws PdfWorkerFailed.
 */
export async function countPdfPages(
  input: PdfInput,
  maxPages: number,
  opts: { scanObjects?: number; limitMs?: number; workerMs?: (ms: number) => void } = {},
): Promise<PageCount> {
  const outcome = await pdfSlots.run(async () => {
    // Time in the worker only, not in the line: a busy server never uses up a caller's time budget.
    const t0 = performance.now();
    try {
      return await runPdfWorker<PageCount>(
        pdfWorkerFiles.pages,
        { input, maxPages, scanObjects: opts.scanObjects ?? null },
        { heapMb: PDF_WORKER_HEAP_MB, memoryMb: PDF_WORKER_MEMORY_MB, firstStepMs: opts.limitMs, awaitReady: true },
      );
    } finally {
      opts.workerMs?.(performance.now() - t0);
    }
  });
  if ('done' in outcome) return outcome.done;
  return { refused: outcome.stopped };
}

/** A part of a PDF made by makePdfPart, or why it could not be made. `pages`: the PDF has fewer pages than `last`. */
export type PdfPart = { bytes: Uint8Array } | { refused: 'pages' | 'locked' | 'unreadable' | 'timeout' | 'memory' | 'budget' };

/**
 * Makes a new PDF of pages `first` to `last` (counted from 1) of an untrusted PDF, in its own worker: whole pages copied
 * unchanged, the same bytes every time (pdf-split.worker.ts). The original is only read. Waits in line like
 * countPdfPages; a long wait throws SERVICE_BUSY, a worker that fails to run throws PdfWorkerFailed.
 */
export async function makePdfPart(input: Uint8Array, first: number, last: number): Promise<PdfPart> {
  const outcome = await pdfSlots.run(() =>
    runPdfWorker<PdfPart>(
      pdfWorkerFiles.split,
      { input, first, last },
      { heapMb: PDF_WORKER_HEAP_MB, memoryMb: PDF_WORKER_MEMORY_MB, awaitReady: true },
    ),
  );
  if ('done' in outcome) return outcome.done;
  return { refused: outcome.stopped };
}
