// The worker that opens one untrusted PDF and counts its pages, away from the server's main thread (see pdf-guard.ts).
// It imports only pdf-lib and pdf-tree.ts, so Node can load it without a TypeScript loader.
import { parentPort, workerData } from 'node:worker_threads';
import { PDFDocument } from 'pdf-lib';
import { countTreePages } from './pdf-tree.ts';

const { bytes, maxPages } = workerData as { bytes: Uint8Array; maxPages: number };
let answer: unknown;
try {
  // Opened even when locked, only to see the /Encrypt entry: a PDF locked with a password is refused, never read.
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  answer = doc.isEncrypted ? { refused: 'locked' } : countTreePages(doc, maxPages);
} catch {
  answer = { refused: 'unreadable' };
}
parentPort!.postMessage({ done: answer });
