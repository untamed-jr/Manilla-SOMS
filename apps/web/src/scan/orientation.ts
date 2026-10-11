// Which way up a photo is (plan 2, D7). Phones usually store a photo as the sensor saw it and add an orientation tag
// saying how to turn it. Current browsers apply the tag themselves when they decode a picture; older ones do not. The
// tag is applied only when the browser did not, so a photo is never turned twice.
import type { Orientation } from './geometry.ts';
import { readJpegHeader } from './jpeg.ts';

export type { Orientation };
export type JpegInfo = { width: number; height: number; orientation: Orientation };

/**
 * The stored size (from the frame header) and the EXIF orientation tag (1 when there is none) of a JPEG, in either byte
 * order. Reads only the headers and never decodes the picture, so a huge photo can be refused before it uses any
 * memory. Null for anything that is not a JPEG (a PNG, a HEIC photo, a PDF).
 */
export function readJpegInfo(bytes: Uint8Array): JpegInfo | null {
  const h = readJpegHeader(bytes);
  return h && { width: h.width, height: h.height, orientation: h.orientation };
}

/**
 * A real 2 by 1 pixel JPEG tagged orientation 6, made by scripts/make-orientation-fixtures.mjs. A browser that applies
 * the tag decodes it as 1 by 2.
 */
export const TURN_TEST_JPEG = Uint8Array.from(
  atob(
    '/9j/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/wAALCAABAAIBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP//Z',
  ),
  (c) => c.charCodeAt(0),
);

/** What the browser's picture decoder hands back: a size, and memory to give back. */
type Bitmap = { width: number; height: number; close(): void };
type Decode = (picture: Blob) => Promise<Bitmap>;

/**
 * Whether this decoder applies a photo's orientation tag: it decodes TURN_TEST_JPEG and answers true when the result
 * is 1 by 2. False when it cannot decode it at all. The test picture's memory is given back at once.
 */
export async function measureTurning(decode: Decode | undefined): Promise<boolean> {
  if (!decode) return false;
  try {
    const bitmap = await decode(new Blob([TURN_TEST_JPEG], { type: 'image/jpeg' }));
    try {
      return bitmap.width === 1 && bitmap.height === 2;
    } finally {
      bitmap.close();
    }
  } catch {
    return false;
  }
}

let answer: Promise<boolean> | undefined;

/**
 * Whether this browser's `createImageBitmap(file)`, called with no options as the scanner calls it, already turns
 * photos upright by their tag. Measured once; the answer is kept for as long as the page is open.
 */
export function browserTurnsPhotos(): Promise<boolean> {
  const create = (globalThis as { createImageBitmap?: Decode }).createImageBitmap;
  answer ??= measureTurning(create?.bind(globalThis));
  return answer;
}

/** The orientation still to apply to a decoded photo: none when the browser applied the tag itself. */
export function orientationToApply(tag: Orientation, browserTurns: boolean): Orientation {
  return browserTurns ? 1 : tag;
}
