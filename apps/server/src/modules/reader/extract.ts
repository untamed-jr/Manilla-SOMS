import { runPdfWorker } from '../files/pdf-guard.ts';
import { READER_WORKER_HEAP_MB, READER_WORKER_MEMORY_MB, READ_MAX_WORDS, READ_TEXT_PAGES, readerSlots } from './limits.ts';

/** One word of a page: points from the page's top left, with the page's rotation applied (so the page is upright). */
export type Word = { page: number; x: number; y: number; w: number; h: number; text: string };
/** `picture`: fewer than 20 characters of text and at least one picture, so the page needs reading as a picture. */
export type PageWords = { page: number; words: Word[]; picture: boolean };

export type Refused = { refused: 'unreadable' | 'locked' | 'timeout' | 'memory' };
export type TextRead = { pageCount: number; pages: PageWords[] };

/** The reader's worker files. A test may point one at another file, to see a stuck reading stopped. */
export const readerWorkerFiles = { text: new URL('./text.worker.ts', import.meta.url) };

/**
 * Takes the words, with positions, out of an untrusted PDF. The PDF is opened only in a guarded worker (time per page,
 * the worker's own memory), one reading at a time in `readerSlots`, which is not the line of `pdfSlots`. `pages` are
 * 1-based page numbers, or 'first30' for pages 1 to READ_TEXT_PAGES. A locked PDF is refused, never read. A reading
 * that waits too long for its turn throws SERVICE_BUSY; a worker that cannot start throws PdfWorkerFailed.
 */
export async function extractText(input: Uint8Array, opts: { pages: number[] | 'first30' }): Promise<TextRead | Refused> {
  const pages = opts.pages === 'first30' ? Array.from({ length: READ_TEXT_PAGES }, (_, i) => i + 1) : [...new Set(opts.pages)].sort((a, b) => a - b);
  const outcome = await readerSlots.run(() =>
    runPdfWorker<TextRead | Refused>(
      readerWorkerFiles.text,
      { input, pages, maxWords: READ_MAX_WORDS },
      { heapMb: READER_WORKER_HEAP_MB, memoryMb: READER_WORKER_MEMORY_MB },
    ),
  );
  if ('done' in outcome) return outcome.done;
  return { refused: outcome.stopped === 'memory' ? 'memory' : 'timeout' };
}
