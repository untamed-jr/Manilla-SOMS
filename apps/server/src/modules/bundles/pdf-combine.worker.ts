// The worker that builds a bundle's combined PDF, away from the server's main thread (see files/pdf-guard.ts). It reports
// each document it starts, so the server can stop it on a hostile PDF, replace that one with a placeholder page and try
// again. It imports only pdf-lib and worker-safe files, so Node can load it without a TypeScript loader.
import { readFile } from 'node:fs/promises';
import { parentPort, workerData } from 'node:worker_threads';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { countTreePages } from '../files/pdf-tree.ts';
import { addPlaceholder, fitInsideMargins, LETTER_HEIGHT, LETTER_WIDTH } from './pdf-layout.ts';

/**
 * One document's contribution, in bundle order. A PDF is read here from its stored path, one at a time, so the server
 * never holds them; pictures arrive already turned into a JPEG by the server.
 */
export type CombinePart =
  | { kind: 'pdf'; path: string; name: string }
  | { kind: 'jpeg'; bytes: Uint8Array; width: number; height: number; name: string }
  | { kind: 'placeholder'; name: string };
export type CombineAnswer = { bytes: Uint8Array } | { tooManyPages: true };

const { parts, maxPages } = workerData as { parts: CombinePart[]; maxPages: number };
const port = parentPort!;

async function combine(): Promise<CombineAnswer> {
  const out = await PDFDocument.create();
  const font = await out.embedFont(StandardFonts.Helvetica);
  let pages = 0;
  for (const [step, part] of parts.entries()) {
    port.postMessage({ step });
    if (part.kind === 'pdf') {
      let src: PDFDocument | undefined;
      let count = 0;
      try {
        src = await PDFDocument.load(await readFile(part.path), { updateMetadata: false });
        // The real pages, counted safely first (a looping page tree is refused) before pdf-lib walks the tree itself.
        const counted = countTreePages(src, maxPages - pages);
        if ('refused' in counted) src = undefined;
        else count = counted.pages;
      } catch {
        src = undefined;
      }
      if (src) {
        if (pages + count > maxPages) return { tooManyPages: true };
        const copied = await out.copyPages(src, src.getPageIndices());
        if (pages + copied.length > maxPages) return { tooManyPages: true };
        for (const page of copied) out.addPage(page);
        pages += copied.length;
        continue;
      }
    } else if (part.kind === 'jpeg') {
      if (pages + 1 > maxPages) return { tooManyPages: true };
      const image = await out.embedJpg(part.bytes);
      out.addPage([LETTER_WIDTH, LETTER_HEIGHT]).drawImage(image, fitInsideMargins(part.width, part.height));
      pages += 1;
      continue;
    }
    if (pages + 1 > maxPages) return { tooManyPages: true };
    addPlaceholder(out, font, part.name);
    pages += 1;
  }
  port.postMessage({ step: parts.length, save: true });
  return { bytes: await out.save() };
}

const answer = await combine();
port.postMessage({ done: answer }, 'bytes' in answer ? [answer.bytes.buffer as ArrayBuffer] : []);
