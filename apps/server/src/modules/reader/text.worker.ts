// The worker that takes the words, with positions, out of one untrusted PDF with PDF.js, away from the server's main
// thread (see files/pdf-guard.ts and extract.ts). It imports only pdfjs-dist, pdf-lib, Node built-ins and no-network.ts.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { PDFDocument } from 'pdf-lib';
import { blockNetwork } from './no-network.ts';

// Nothing this worker opens may reach the network; this comes before anything is loaded.
blockNetwork();

const { input, pages, maxWords } = workerData as { input: Uint8Array; pages: number[]; maxWords: number };
const MAX_WORD_CHARS = 200;
/** A page with fewer characters than this and a picture on it is a picture page. */
const PICTURE_PAGE_CHARS = 20;

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
// PDF.js is loaded: tell the guard, so the time spent loading it is not counted against the file (see files/pdf-guard.ts).
parentPort!.postMessage({ ready: true });

type Item = { str: string; transform: number[]; width: number };
type Word = { page: number; x: number; y: number; w: number; h: number; text: string };

const IMAGE_OPS = new Set<number>(
  [
    pdfjs.OPS.paintImageXObject,
    pdfjs.OPS.paintInlineImageXObject,
    pdfjs.OPS.paintImageXObjectRepeat,
    pdfjs.OPS.paintImageMaskXObject,
  ].filter((op): op is number => typeof op === 'number'),
);

/** The words of one text item: its characters laid along the item's width, a word getting the span of its characters. */
function wordsOfItem(page: number, item: Item, viewTransform: number[]): Word[] {
  if (item.str.trim() === '') return [];
  const t = pdfjs.Util.transform(viewTransform, item.transform) as number[];
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = t;
  const along = Math.hypot(a, b) || 1;
  // The item's width is in page units along the text direction; on screen that direction is (a, b) / along.
  const dx = a / along;
  const dy = b / along;
  const level = Math.abs(dy) < 0.05;
  const height = Math.hypot(c, d);
  const perChar = item.width / item.str.length;
  const out: Word[] = [];
  for (const m of item.str.matchAll(/\S+/g)) {
    const start = m.index * perChar;
    const length = m[0].length * perChar;
    const x0 = e + dx * start;
    const x1 = e + dx * (start + length);
    const y0 = f + dy * start;
    const y1 = f + dy * (start + length);
    const x = Math.min(x0, x1);
    const w = Math.abs(x1 - x0);
    // Text running up or down a page (a sideways page that is not marked turned) is stood on its end: a thin box.
    const top = Math.min(y0, y1) - (level ? height : 0);
    const h = level ? height : Math.abs(y1 - y0);
    if (![x, top, w, h].every(Number.isFinite)) continue;
    out.push({ page, x, y: top, w, h, text: m[0].slice(0, MAX_WORD_CHARS) });
  }
  return out;
}

async function read(): Promise<unknown> {
  // Opened even when it needs no password, only to see the /Encrypt entry: any locked PDF is refused, never read
  // (owner-password-only files open without a password, and still say their owner does not want them copied).
  try {
    const lock = await PDFDocument.load(input, { updateMetadata: false, ignoreEncryption: true });
    if (lock.isEncrypted) return { refused: 'locked' };
  } catch {
    return { refused: 'unreadable' };
  }
  let doc;
  try {
    doc = await pdfjs.getDocument({
      data: new Uint8Array(input),
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      enableXfa: false,
      useWorkerFetch: false,
      cMapUrl: join(root, 'cmaps') + '/',
      cMapPacked: true,
      standardFontDataUrl: join(root, 'standard_fonts') + '/',
      wasmUrl: join(root, 'wasm') + '/',
      iccUrl: join(root, 'iccs') + '/',
      verbosity: 0,
    }).promise;
  } catch (error) {
    return { refused: (error as { name?: string }).name === 'PasswordException' ? 'locked' : 'unreadable' };
  }
  if (doc.isPureXfa) return { refused: 'unreadable' };
  const result: { page: number; words: Word[]; picture: boolean }[] = [];
  let total = 0;
  let step = 0;
  for (const number of pages) {
    if (number < 1 || number > doc.numPages) continue;
    parentPort!.postMessage({ step: step++ });
    const page = await doc.getPage(number);
    const view = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const words: Word[] = [];
    let characters = 0;
    for (const item of content.items) {
      if (!('str' in item)) continue;
      characters += item.str.trim().length;
      if (total + words.length >= maxWords) continue;
      for (const word of wordsOfItem(number, item as Item, view.transform)) {
        if (total + words.length >= maxWords) break;
        words.push(word);
      }
    }
    let picture = false;
    if (characters < PICTURE_PAGE_CHARS) {
      const ops = await page.getOperatorList();
      picture = ops.fnArray.some((op: number) => IMAGE_OPS.has(op));
    }
    total += words.length;
    result.push({ page: number, words, picture });
    page.cleanup();
  }
  return { pageCount: doc.numPages, pages: result };
}

let answer: unknown;
try {
  answer = await read();
} catch {
  answer = { refused: 'unreadable' };
}
parentPort!.postMessage({ done: answer });
