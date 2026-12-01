// The worker that copies whole pages of one untrusted PDF into a new PDF, away from the server's main thread (see
// pdf-guard.ts). Nothing is redrawn: copyPages carries each page's content streams, fonts and pictures over byte for
// byte. No date or producer is written and object streams are not used, so the same original and pages always give the
// same bytes. It imports only pdf-lib and pdf-tree.ts, so Node can load it without a TypeScript loader.
import { parentPort, workerData } from 'node:worker_threads';
import { PDFDocument } from 'pdf-lib';
import { countTreePages } from './pdf-tree.ts';

const { input, first, last } = workerData as { input: Uint8Array; first: number; last: number };

async function split(): Promise<unknown> {
  // Opened even when locked, only to see the /Encrypt entry: a PDF locked with a password is refused, never read.
  const src = await PDFDocument.load(input, { updateMetadata: false, ignoreEncryption: true });
  if (src.isEncrypted) return { refused: 'locked' };
  // The real pages, counted safely first (a looping page tree is refused) before pdf-lib walks the tree itself.
  const counted = countTreePages(src, last);
  if ('refused' in counted) return { refused: 'unreadable' };
  if (counted.pages < last) return { refused: 'pages' };
  const out = await PDFDocument.create({ updateMetadata: false });
  const indices = Array.from({ length: last - first + 1 }, (_, i) => first - 1 + i);
  for (const page of await out.copyPages(src, indices)) out.addPage(page);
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
