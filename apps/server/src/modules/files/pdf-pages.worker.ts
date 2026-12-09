// The worker that opens one untrusted PDF and counts its pages, away from the server's main thread (see pdf-guard.ts).
// It imports only pdf-lib and pdf-tree.ts, so Node can load it without a TypeScript loader.
import { readFile } from 'node:fs/promises';
import { parentPort, workerData } from 'node:worker_threads';
import { PDFContext, PDFDocument, PDFObjectStreamParser, PDFXRefStreamParser } from 'pdf-lib';
import { countTreePages } from './pdf-tree.ts';

const { input, maxPages, scanObjects } = workerData as {
  input: Uint8Array | { path: string };
  maxPages: number;
  /** Set for a scan: the most objects it may hold, and no object or cross-reference streams. */
  scanObjects: number | null;
};

// Libraries are loaded: tell the guard, so the time spent loading them is not counted against the file (see pdf-guard.ts).
parentPort!.postMessage({ ready: true });

/** Thrown from inside the parser to stop reading a scan that is not shaped like Manila's own. */
class NotManilasScan extends Error {}
let notAScan = false;

if (scanObjects !== null) {
  // Manila's phone saves scans without object streams or cross-reference streams. pdf-lib hands every object whose
  // real /Type (escapes like "/Obj#53tm" already decoded) is ObjStm or XRef to these parsers, which would unpack it;
  // for a scan, each is noted and nothing is unpacked.
  const refuse = () => {
    notAScan = true;
    return { parseIntoContext: () => (notAScan ? Promise.resolve([]) : []) };
  };
  (PDFObjectStreamParser as unknown as { forStream: unknown }).forStream = refuse;
  (PDFXRefStreamParser as unknown as { forStream: unknown }).forStream = refuse;
  // Every object read is stored with assign(): stop as soon as there are more than a scan can have.
  const assign = PDFContext.prototype.assign;
  let objects = 0;
  PDFContext.prototype.assign = function (this: PDFContext, ...args: Parameters<PDFContext['assign']>) {
    if (++objects > scanObjects) {
      notAScan = true;
      throw new NotManilasScan('too many objects');
    }
    return assign.apply(this, args);
  };
}

async function count(): Promise<unknown> {
  const bytes = input instanceof Uint8Array ? input : await readFile(input.path);
  // Opened even when locked, only to see the /Encrypt entry: a PDF locked with a password is refused, never read.
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  if (notAScan) return { refused: 'structure' };
  if (doc.isEncrypted) return { refused: 'locked' };
  return countTreePages(doc, maxPages);
}

let answer: unknown;
try {
  answer = await count();
} catch {
  answer = { refused: notAScan ? 'structure' : 'unreadable' };
}
parentPort!.postMessage({ done: answer });
