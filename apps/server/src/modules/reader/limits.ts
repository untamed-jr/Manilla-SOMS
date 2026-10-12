import { Slots } from '../files/slots.ts';

/** The numbers that bound how much Manila reads of one document, and how long it may take (plan 3, D3). */

/** Text PDFs: the pages read, counted from the first. */
export const READ_TEXT_PAGES = 30;
/** Pictures: the first two and last two pages are read. */
export const OCR_PAGES = 4;
/** One picture page may take this long to read. */
export const OCR_PAGE_MS = 20_000;
/** All the pages of one picture reading together may take this long, so a hostile scan cannot hold the reader for minutes. */
export const OCR_TOTAL_MS = 60_000;
/** A picture is shrunk to at most this many pixels on its long side before it is read. */
export const MAX_OCR_SIDE = 4000;
/** A reader worker's JavaScript heap, and its own memory (heap plus data held outside it, such as WebAssembly memory). */
export const READER_WORKER_HEAP_MB = 256;
export const READER_WORKER_MEMORY_MB = 768;
/** Words handed back to the main thread, and the longest one; this bounds the work of finding the details. */
export const READ_MAX_WORDS = 20_000;
export const READ_WORD_CHARS = 200;
/** A reading that waits this long for its turn is answered "busy". */
export const READER_QUEUE_WAIT_MS = 30_000;
export const READER_BUSY_MESSAGE = 'Manila is busy reading other documents.';

/** The one line every reading waits in, apart from `pdfSlots`, so reading never delays scans, uploads or combined PDFs. */
export const readerSlots = new Slots(1, READER_QUEUE_WAIT_MS, READER_BUSY_MESSAGE);
