// Preparing one photo as a scanned page, on the phone (plan 2, D4). Browser drawing: checked in the browser journeys, not
// in Node. One photo at a time; every drawing surface is released at the end, whatever happens.
import { MAX_PHOTO_PIXELS } from '@manila/shared';
import {
  SCAN_JPEG_QUALITY,
  SCAN_LONG_EDGE,
  SCAN_SOURCE_LONG_EDGE,
  THUMBNAIL_LONG_EDGE,
  scaledSize,
  uprightSize,
  uprightTransform,
  type Corners,
  type Size,
} from './geometry.ts';
import { findPageInPhoto } from './findPage.ts';
import type { RgbaImage } from './image.ts';
import { browserTurnsPhotos, orientationToApply, readJpegInfo } from './orientation.ts';
import type { ScanPage } from './makePdf.ts';
import { outputSize, warpInStrips } from './warp.ts';

export class PhotoError extends Error {
  override name = 'PhotoError';
}
const TOO_LARGE = "This photo is too large to prepare on the phone. Take it again with the camera's normal setting.";
const CANNOT_OPEN = 'This photo could not be opened here. Take it again with the camera, or add it with Choose a file instead.';

export type PhotoChoice = { use: 'page' | 'whole'; corners?: Corners | null };

function surface(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new PhotoError(CANNOT_OPEN);
  return ctx;
}

const scaleCorners = (c: Corners, sx: number, sy: number): Corners => {
  const at = (p: { x: number; y: number }) => ({ x: p.x * sx, y: p.y * sy });
  return { tl: at(c.tl), tr: at(c.tr), br: at(c.br), bl: at(c.bl) };
};

function toJpeg(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? blob.arrayBuffer().then((b) => resolve(new Uint8Array(b)), reject) : reject(new PhotoError(CANNOT_OPEN))),
      'image/jpeg',
      SCAN_JPEG_QUALITY,
    );
  });
}

/**
 * Makes a ScanPage from a photo: upright, the page found (or the whole photo), straightened and trimmed, saved once as a
 * JPEG with a small thumbnail. `choice` redoes a page from its photo: with `corners` the search is skipped, and with
 * `use: 'whole'` the whole upright photo is kept. Corners in and out are fractions (0 to 1) of the upright photo.
 */
export async function preparePhoto(file: File, choice?: PhotoChoice): Promise<ScanPage> {
  const surfaces: HTMLCanvasElement[] = [];
  const make = (w: number, h: number) => {
    const c = surface(w, h);
    surfaces.push(c);
    return c;
  };
  let bitmap: ImageBitmap | undefined;
  try {
    // readJpegInfo needs the whole header area, so it gets the whole file.
    const info = readJpegInfo(new Uint8Array(await file.arrayBuffer()));
    if (info && info.width * info.height > MAX_PHOTO_PIXELS) throw new PhotoError(TOO_LARGE);
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw new PhotoError(CANNOT_OPEN);
    }
    if (bitmap.width * bitmap.height > MAX_PHOTO_PIXELS) throw new PhotoError(TOO_LARGE);

    const orientation = orientationToApply(info?.orientation ?? 1, await browserTurnsPhotos());
    const turned = uprightSize(bitmap.width, bitmap.height, orientation);
    const upright: Size = scaledSize(turned.width, turned.height, SCAN_SOURCE_LONG_EDGE);
    // The stored picture's sides at the size it is drawn (they swap for a quarter turn).
    const drawn: Size = orientation >= 5 ? { width: upright.height, height: upright.width } : upright;
    const source = make(upright.width, upright.height);
    const sctx = context(source);
    const t = uprightTransform(orientation, drawn.width, drawn.height);
    sctx.setTransform(t.a, t.b, t.c, t.d, t.e, t.f);
    sctx.drawImage(bitmap, 0, 0, drawn.width, drawn.height);
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    bitmap.close();
    bitmap = undefined;

    const photo = sctx.getImageData(0, 0, upright.width, upright.height) as RgbaImage;
    let corners: Corners | null = null;
    let hint: ScanPage['hint'] = null;
    let use: ScanPage['use'] = choice?.use ?? 'page';
    if (use === 'page') {
      if (choice?.corners) {
        corners = scaleCorners(choice.corners, upright.width, upright.height);
      } else {
        const found = findPageInPhoto(photo);
        corners = found.corners;
        if (!found.corners) {
          hint = found.hint;
          use = 'whole';
        }
      }
    }

    let result: HTMLCanvasElement;
    if (use === 'page' && corners) {
      source.width = 0; // the pixels are copied out; free the big surface before the page is built
      source.height = 0;
      let size: Size;
      let page: RgbaImage;
      try {
        size = outputSize(corners);
        page = await warpInStrips(photo, corners, size);
      } catch (e) {
        if (e instanceof RangeError) throw new PhotoError(CANNOT_OPEN); // corners that make no page
        throw e;
      }
      result = make(size.width, size.height);
      context(result).putImageData(new ImageData(page.data as Uint8ClampedArray<ArrayBuffer>, page.width, page.height), 0, 0);
    } else {
      const size = scaledSize(upright.width, upright.height, SCAN_LONG_EDGE);
      result = size.width === upright.width ? source : make(size.width, size.height);
      if (result !== source) context(result).drawImage(source, 0, 0, size.width, size.height);
    }

    const jpeg = await toJpeg(result);
    const small = scaledSize(result.width, result.height, THUMBNAIL_LONG_EDGE);
    const thumb = make(small.width, small.height);
    context(thumb).drawImage(result, 0, 0, small.width, small.height);
    const fractions = corners && scaleCorners(corners, 1 / upright.width, 1 / upright.height);
    return {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
      source: file,
      jpeg,
      width: result.width,
      height: result.height,
      turn: 0,
      thumbnail: thumb.toDataURL('image/jpeg', 0.7),
      corners: fractions ?? choice?.corners ?? null,
      use,
      hint,
    };
  } finally {
    bitmap?.close();
    for (const c of surfaces) {
      c.width = 0;
      c.height = 0;
    }
  }
}
