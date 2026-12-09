// The worker that reads the words off one untrusted picture (a photo, or the pictures on the pages of a scan PDF) with
// Tesseract, away from the server's main thread (see files/pdf-guard.ts and extract.ts). Tesseract is the installed
// `tesseract.js-core` (Tesseract 5 as WebAssembly) and its English data from `@tesseract.js-data/eng`, both loaded by file
// path: nothing is fetched. It imports only pdf-lib, sharp, heic-convert, tesseract.js-core, Node built-ins and
// no-network.ts, and the network is blocked before any of them is loaded.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { gunzipSync, inflateSync } from 'node:zlib';
import { parentPort, workerData } from 'node:worker_threads';
import type { PDFDocument as Document, PDFPage, PDFRawStream as RawStream } from 'pdf-lib';
import { blockNetwork } from './no-network.ts';

// Nothing this worker opens may reach the network; this comes before anything else is loaded.
blockNetwork();

const { input, kind, pages, maxWords, maxPixels, maxSide } = workerData as {
  input: Uint8Array;
  kind: 'pdf' | 'jpeg' | 'png' | 'heic';
  pages: number[];
  maxWords: number;
  maxPixels: number;
  maxSide: number;
};
const MAX_WORD_CHARS = 200;
/** A word Tesseract is less sure of than this (out of 100) is dropped. */
const MIN_CONFIDENCE = 40;
/** A photo is given the long side of a Letter page, in points, so every reading has positions of the same scale. */
const PHOTO_LONG_SIDE_POINTS = 792;
const MAX_PICTURES_LOOKED_AT = 200;

const { PDFDocument, PDFName, PDFRawStream, PDFNumber, PDFArray, PDFDict } = await import('pdf-lib');
const sharp = (await import('sharp')).default;
const { default: convertHeic } = await import('heic-convert');
sharp.cache(false);
sharp.concurrency(1);

type Word = { page: number; x: number; y: number; w: number; h: number; text: string };
type Pic = { bytes: Buffer; raw?: { width: number; height: number; channels: 1 | 3 } };

/** The picture on a PDF page that has the most pixels, as bytes sharp can open; 'not read' when it is of a kind not read; null when the page has none. */
function largestPicture(pdf: Document, page: PDFPage): Pic | 'not read' | null {
  const xobjects = page.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  if (!xobjects) return null;
  let best: { stream: RawStream; pixels: number } | null = null;
  for (const [, value] of xobjects.entries().slice(0, MAX_PICTURES_LOOKED_AT)) {
    const stream = pdf.context.lookup(value);
    if (!(stream instanceof PDFRawStream)) continue;
    if (stream.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
    const width = stream.dict.lookupMaybe(PDFName.of('Width'), PDFNumber)?.asNumber() ?? 0;
    const height = stream.dict.lookupMaybe(PDFName.of('Height'), PDFNumber)?.asNumber() ?? 0;
    if (width * height > (best?.pixels ?? 0)) best = { stream, pixels: width * height };
  }
  if (!best) return null;
  const { dict } = best.stream;
  const width = dict.lookupMaybe(PDFName.of('Width'), PDFNumber)!.asNumber();
  const height = dict.lookupMaybe(PDFName.of('Height'), PDFNumber)!.asNumber();
  // Too many pixels: never opened, whatever kind it is.
  if (!Number.isInteger(width) || !Number.isInteger(height) || width * height > maxPixels) return 'not read';
  let filter = dict.get(PDFName.of('Filter'));
  if (filter instanceof PDFArray && filter.size() === 1) filter = filter.lookup(0);
  const contents = Buffer.from(best.stream.contents);
  if (filter === PDFName.of('DCTDecode')) return { bytes: contents };
  if (filter !== PDFName.of('FlateDecode')) return 'not read'; // fax, JBIG2, JPEG 2000 and the rest
  const space = dict.get(PDFName.of('ColorSpace'));
  const channels = space === PDFName.of('DeviceGray') ? 1 : space === PDFName.of('DeviceRGB') ? 3 : 0;
  const bits = dict.lookupMaybe(PDFName.of('BitsPerComponent'), PDFNumber)?.asNumber();
  if (!channels || bits !== 8 || dict.has(PDFName.of('DecodeParms')) || dict.has(PDFName.of('Mask'))) return 'not read';
  const expected = width * height * channels;
  // Never inflates past the size the picture declares, so a small stream cannot unpack into gigabytes.
  let data;
  try {
    data = inflateSync(contents, { maxOutputLength: expected });
  } catch {
    return 'not read';
  }
  if (data.length !== expected) return 'not read';
  return { bytes: data, raw: { width, height, channels } };
}

/** The picture made upright, grey, at most `maxSide` pixels on its long side, as a PNG; and its size in pixels. */
async function preparePicture(
  pic: Pic,
  opts: { orientation: boolean; turn: number },
): Promise<{ png: Buffer; width: number; height: number }> {
  let image = pic.raw ? sharp(pic.bytes, { raw: pic.raw, limitInputPixels: maxPixels }) : sharp(pic.bytes, { limitInputPixels: maxPixels });
  if (opts.orientation) image = image.rotate(); // the photo's own orientation tag
  let out = await image
    .flatten({ background: '#ffffff' })
    .grayscale()
    .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer();
  if (opts.turn) out = await sharp(out, { limitInputPixels: maxPixels }).rotate(opts.turn, { background: '#ffffff' }).png().toBuffer();
  const { width = 0, height = 0 } = await sharp(out).metadata();
  return { png: out, width, height };
}

// ---- Tesseract ----

type Core = {
  TessBaseAPI: new () => {
    Init(path: string, lang: string, oem: number): number;
    SetPageSegMode(mode: number): void;
    SetVariable(name: string, value: string): boolean;
    SetImage(pix: number): void;
    Recognize(monitor: null): number;
    GetTSVText(page: number): string;
    Clear(): void;
  };
  FS: { writeFile(path: string, data: Uint8Array): void };
  HEAPU8: Uint8Array;
  OEM_LSTM_ONLY: number;
  PSM_AUTO: number;
  _malloc(size: number): number;
  _free(ptr: number): void;
  _pixReadMem(ptr: number, size: number): number;
  _pixDestroy(ptrToPtr: number): void;
};

// A WebAssembly program that only runs where the machine has SIMD; the plain build is the fallback.
const SIMD = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);

/** The engine or its data could not be loaded: a fault of the server, never of the file, so the worker fails loudly. */
class EngineError extends Error {}
/** A picture on a page that is of a kind Manila does not read. */
class NotRead extends Error {}

let engine: { core: Core; api: InstanceType<Core['TessBaseAPI']> } | null = null;
async function startEngine() {
  if (engine) return engine;
  try {
    engine = await loadEngine();
  } catch (error) {
    throw new EngineError('Tesseract could not start.', { cause: error });
  }
  return engine;
}
async function loadEngine() {
  const require = createRequire(import.meta.url);
  const coreDir = dirname(require.resolve('tesseract.js-core/package.json'));
  const dataDir = dirname(require.resolve('@tesseract.js-data/eng/package.json'));
  const factory = require(join(coreDir, WebAssembly.validate(SIMD) ? 'tesseract-core-simd-lstm.js' : 'tesseract-core-lstm.js')) as (
    init: object,
  ) => Promise<Core>;
  const core = await factory({});
  core.FS.writeFile('/eng.traineddata', gunzipSync(readFileSync(join(dataDir, '4.0.0_best_int', 'eng.traineddata.gz'))));
  const api = new core.TessBaseAPI();
  if (api.Init('/', 'eng', core.OEM_LSTM_ONLY) !== 0) throw new Error('The English data could not be loaded.');
  api.SetPageSegMode(core.PSM_AUTO);
  api.SetVariable('user_defined_dpi', '300');
  return { core, api };
}

/** The words Tesseract finds in one PNG, in the picture's own pixels. */
async function recognise(png: Buffer): Promise<{ x: number; y: number; w: number; h: number; text: string }[]> {
  const { core, api } = await startEngine();
  const ptr = core._malloc(png.length);
  core.HEAPU8.set(png, ptr);
  const pix = core._pixReadMem(ptr, png.length);
  core._free(ptr);
  if (!pix) throw new Error('Tesseract could not open the picture.');
  try {
    api.SetImage(pix);
    api.Recognize(null);
    const words: { x: number; y: number; w: number; h: number; text: string }[] = [];
    for (const row of api.GetTSVText(0).split('\n')) {
      const c = row.split('\t');
      if (c.length < 12 || c[0] !== '5') continue;
      const text = c.slice(11).join('\t').trim();
      const [x, y, w, h, conf] = c.slice(6, 11).map(Number) as [number, number, number, number, number];
      if (text === '' || !(conf >= MIN_CONFIDENCE) || ![x, y, w, h].every(Number.isFinite)) continue;
      words.push({ x, y, w, h, text: text.slice(0, MAX_WORD_CHARS) });
    }
    return words;
  } finally {
    api.Clear();
    // _pixDestroy wants the address of the pointer.
    const slot = core._malloc(4);
    new DataView(core.HEAPU8.buffer).setUint32(slot, pix, true);
    core._pixDestroy(slot);
    core._free(slot);
  }
}

// ---- The job ----

// NOTE: for a scan PDF, positions assume the picture fills the page's MediaBox (as in Manila's own scan PDFs): the
// picture's pixels are stretched to the page size. A picture covering only part of a page gets positions off by that
// stretch; the layout step only compares positions, so this is accepted.
/** Reads one prepared picture as a page of words in points: `pageW` by `pageH` is the size the picture is shown at. */
async function readPage(
  number: number,
  picture: { png: Buffer; width: number; height: number },
  pageW: number,
  pageH: number,
  budget: number,
) {
  const found = await recognise(picture.png);
  const words: Word[] = [];
  const sx = pageW / picture.width;
  const sy = pageH / picture.height;
  for (const f of found) {
    if (words.length >= budget) break;
    words.push({ page: number, x: f.x * sx, y: f.y * sy, w: f.w * sx, h: f.h * sy, text: f.text });
  }
  return { page: number, words, picture: true };
}

async function readPhoto(): Promise<unknown> {
  let bytes = Buffer.from(input);
  if (kind === 'heic') {
    // The decoder holds the whole raw picture in memory, so its header is looked at first.
    const { width = 0, height = 0 } = await sharp(bytes).metadata();
    if (width <= 0 || height <= 0 || width * height > maxPixels / 2) return { refused: 'unreadable' };
    bytes = Buffer.from(await convertHeic({ buffer: bytes, format: 'JPEG', quality: 0.9 }));
  }
  const picture = await preparePicture({ bytes }, { orientation: true, turn: 0 });
  const scale = PHOTO_LONG_SIDE_POINTS / Math.max(picture.width, picture.height);
  return { pages: [await readPage(1, picture, picture.width * scale, picture.height * scale, maxWords)] };
}

async function readScan(): Promise<unknown> {
  // Opened even when it needs no password, only to see the /Encrypt entry: any locked PDF is refused, never read.
  let pdf;
  try {
    pdf = await PDFDocument.load(input, { updateMetadata: false, ignoreEncryption: true });
  } catch {
    return { refused: 'unreadable' };
  }
  if (pdf.isEncrypted) return { refused: 'locked' };
  const count = pdf.getPageCount();
  const out: { page: number; words: Word[]; picture: boolean }[] = [];
  let total = 0;
  let step = 0;
  for (const number of pages) {
    if (number < 1 || number > count) continue;
    parentPort!.postMessage({ step: ++step });
    const page = pdf.getPage(number - 1);
    let read: { page: number; words: Word[]; picture: boolean } = { page: number, words: [], picture: false };
    try {
      const pic = largestPicture(pdf, page);
      if (pic) {
        read = { page: number, words: [], picture: true };
        if (pic === 'not read') throw new NotRead();
        const angle = ((page.getRotation().angle % 360) + 360) % 360;
        const picture = await preparePicture(pic, { orientation: false, turn: angle });
        const { width, height } = page.getSize();
        const sideways = angle === 90 || angle === 270;
        read = await readPage(number, picture, sideways ? height : width, sideways ? width : height, maxWords - total);
      }
    } catch (error) {
      if (error instanceof EngineError) throw error;
      // A picture that cannot be read leaves its page "not read".
    }
    total += read.words.length;
    out.push(read);
  }
  return { pages: out };
}

let answer: unknown;
try {
  parentPort!.postMessage({ step: 0 });
  answer = kind === 'pdf' ? await readScan() : await readPhoto();
} catch (error) {
  if (error instanceof EngineError) throw error;
  answer = { refused: 'unreadable' };
}
parentPort!.postMessage({ done: answer });
