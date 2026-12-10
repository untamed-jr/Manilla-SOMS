// The worker that copies whole pages of one untrusted PDF into a new PDF, away from the server's main thread (see
// pdf-guard.ts). Nothing is redrawn: copyPages carries each page's content streams, fonts and pictures over byte for
// byte. No date or producer is written and object streams are not used, so the same original and pages always give the
// same bytes. It imports only pdf-lib and pdf-tree.ts, so Node can load it without a TypeScript loader.
import { parentPort, workerData } from 'node:worker_threads';
import { PDFArray, PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { countTreePages } from './pdf-tree.ts';

const { input, first, last } = workerData as { input: Uint8Array; first: number; last: number };

// Libraries are loaded: tell the guard, so the time spent loading them is not counted against the file (see pdf-guard.ts).
parentPort!.postMessage({ ready: true });

/** A link or annotation that jumps to somewhere inside the PDF (a destination or a GoTo action). */
function jumpsInside(annot: PDFDict | undefined): boolean {
  if (!annot) return false;
  if (annot.has(PDFName.of('Dest'))) return true;
  return annot.lookupMaybe(PDFName.of('A'), PDFDict)?.get(PDFName.of('S')) === PDFName.of('GoTo');
}

async function split(): Promise<unknown> {
  // Opened even when locked, only to see the /Encrypt entry: a PDF locked with a password is refused, never read.
  const src = await PDFDocument.load(input, { updateMetadata: false, ignoreEncryption: true });
  if (src.isEncrypted) return { refused: 'locked' };
  // The real pages, counted safely first (a looping page tree is refused) before pdf-lib walks the tree itself.
  const counted = countTreePages(src, last);
  if ('refused' in counted) return { refused: 'unreadable' };
  if (counted.pages < last) return { refused: 'pages' };
  // copyPages follows every reference out of a page, so a link to another page would carry that page into the part
  // (hidden: the part would show its own pages but its file would hold the sibling's). Such jumps are left out of the
  // in-memory copy being read; ordinary web links stay. The original file itself is never touched.
  for (let i = first - 1; i < last; i++) {
    const page = src.getPage(i);
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (!annots) continue;
    const kept = [];
    for (let k = 0; k < annots.size(); k++) if (!jumpsInside(annots.lookupMaybe(k, PDFDict))) kept.push(annots.get(k));
    if (kept.length !== annots.size()) page.node.set(PDFName.of('Annots'), src.context.obj(kept));
  }
  const out = await PDFDocument.create({ updateMetadata: false });
  const indices = Array.from({ length: last - first + 1 }, (_, i) => first - 1 + i);
  for (const page of await out.copyPages(src, indices)) out.addPage(page);
  // A last check that nothing but the asked-for pages came along.
  const carried = out.context
    .enumerateIndirectObjects()
    .filter(([, o]) => o instanceof PDFDict && o.get(PDFName.of('Type')) === PDFName.of('Page'));
  if (carried.length !== indices.length) return { refused: 'unreadable' };
  parentPort!.postMessage({ step: 1, save: true });
  return { bytes: await out.save({ useObjectStreams: false }) };
}

let answer: unknown;
try {
  answer = await split();
} catch {
  answer = { refused: 'unreadable' };
}
parentPort!.postMessage({ done: answer });
