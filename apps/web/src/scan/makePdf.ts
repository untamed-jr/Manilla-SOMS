// The scan PDF: the file the server stores, unchanged, as the original (plan 2, D3 and D4). pdf-lib is fetched with
// import() only when a scan is made, so the main script never carries it.
import { MAX_SCAN_PAGES } from '@manila/shared';
import { pageBox, SCAN_LONG_EDGE, type Corners } from './geometry.ts';
import { cleanJpeg, isPlainJpeg, readJpegHeader } from './jpeg.ts';

/** One scanned page while the Scan pages step is open. Kept only in the dialog's memory (owner decision 5). */
export type ScanPage = {
  id: string;
  /** The photo it was made from, so it can be made again from the found page or the whole photo. */
  source: File;
  /** The page as a JPEG: upright, at most SCAN_LONG_EDGE on its longer side, compressed once. */
  jpeg: Uint8Array;
  width: number;
  height: number;
  /** Turn: how far the page is shown turned clockwise. Stored as the PDF page's rotation, never by redrawing. */
  turn: 0 | 90 | 180 | 270;
  /** A small picture for the Pages list, as a data: address. */
  thumbnail: string;
  /** The found corners, as fractions (0 to 1) of the upright photo; null when the page was not found. */
  corners: Corners | null;
  use: 'page' | 'whole';
  hint: 'not-found' | 'cut-off' | null;
};

type PdfPage = Pick<ScanPage, 'jpeg' | 'width' | 'height' | 'turn'>;

const TURNS: readonly number[] = [0, 90, 180, 270];

/**
 * The page's JPEG as it goes into the PDF, after checking it can be shown as it is: a plain JPEG, upright as stored
 * (a PDF ignores an orientation tag, so a tagged photo would show sideways), of the size the page says, and at most
 * SCAN_LONG_EDGE. Only its hidden details are dropped (cleanJpeg); the picture data is kept byte for byte.
 */
function pageJpeg(p: PdfPage, n: number): Uint8Array {
  const h = readJpegHeader(p.jpeg);
  if (!h || !isPlainJpeg(h)) throw new Error(`Page ${n} is not a JPEG a PDF can show.`);
  if (h.orientation !== 1) throw new Error(`Page ${n} must be drawn upright before it goes into the scan.`);
  if (h.width !== p.width || h.height !== p.height) throw new Error(`Page ${n} is ${h.width} by ${h.height}, not the size given.`);
  if (Math.max(h.width, h.height) > SCAN_LONG_EDGE) throw new Error(`Page ${n} is longer than ${SCAN_LONG_EDGE} pixels.`);
  if (!TURNS.includes(p.turn)) throw new Error(`Page ${n} has a turn of ${p.turn} degrees.`);
  return cleanJpeg(p.jpeg);
}

/**
 * Makes the scan PDF: one page per picture, in order. Each JPEG is embedded as it is (pdf-lib's embedJpg copies the
 * bytes and never compresses them again), on a page of the picture's own proportions (pageBox) that it fills, with the
 * page's rotation set to its Turn. Titled "Scan <takenAt>", made by Manila; no text, no fonts. Saved without object
 * streams, in three objects per page plus three, because the server refuses a scan shaped any other way
 * (apps/server/src/modules/documents/scan.ts). Throws for no pages or more than MAX_SCAN_PAGES.
 */
export async function makeScanPdf(pages: PdfPage[], takenAt: string): Promise<Uint8Array> {
  if (pages.length < 1 || pages.length > MAX_SCAN_PAGES)
    throw new Error(`A scan PDF has 1 to ${MAX_SCAN_PAGES} pages (got ${pages.length}).`);
  // Every page is checked before pdf-lib is even fetched.
  const jpegs = pages.map((p, i) => pageJpeg(p, i + 1));
  const { PDFDocument, degrees } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Scan ${takenAt}`);
  pdf.setProducer('Manila');
  pdf.setCreator('Manila');
  for (const [i, p] of pages.entries()) {
    const picture = await pdf.embedJpg(jpegs[i]!);
    const box = pageBox(p.width, p.height);
    const page = pdf.addPage([box.width, box.height]);
    page.drawImage(picture, { x: 0, y: 0, width: box.width, height: box.height });
    page.setRotation(degrees(p.turn));
  }
  return pdf.save({ useObjectStreams: false });
}

const two = (n: number) => String(n).padStart(2, '0');

/** "2027-01-14 10.32": when the scan was made, on the phone's own clock. A moment, not a calendar date. */
export function scanTakenAt(now: Date): string {
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}`;
}

/** "Scan 2027-01-14 10.32.pdf", or "Scan 2027-01-14 10.32, part 1 of 2.pdf" for a part of a long scan. */
export function scanFileName(now: Date, part?: { index: number; of: number }): string {
  const suffix = part && part.of > 1 ? `, part ${part.index} of ${part.of}` : '';
  return `Scan ${scanTakenAt(now)}${suffix}.pdf`;
}
