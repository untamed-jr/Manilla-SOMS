// @vitest-environment node
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  FIND_LONG_EDGE,
  pageBox,
  SCAN_JPEG_QUALITY,
  SCAN_LONG_EDGE,
  SCAN_SOURCE_LONG_EDGE,
  scaledSize,
  THUMBNAIL_LONG_EDGE,
  uprightSize,
  uprightTransform,
  type Transform,
} from './geometry.ts';
import { readJpegInfo, type Orientation } from './orientation.ts';

const ORIENTATIONS: Orientation[] = [1, 2, 3, 4, 5, 6, 7, 8];
const fixture = (n: number) => readFileSync(new URL(`./fixtures/orientation-${n}.jpg`, import.meta.url));

/**
 * Draws a picture the way a canvas does after `setTransform(a, b, c, d, e, f)` and `drawImage(picture, 0, 0, w, h)`:
 * each pixel of the new surface takes the picture's pixel whose centre lands on it.
 */
function drawLikeCanvas(src: { data: Buffer; width: number; height: number }, t: Transform, out: { width: number; height: number }) {
  const det = t.a * t.d - t.b * t.c;
  const dst = Buffer.alloc(out.width * out.height * 3);
  const filled = new Uint8Array(out.width * out.height);
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      // Back from the surface to the picture: the inverse of the transform.
      const px = x + 0.5 - t.e;
      const py = y + 0.5 - t.f;
      const sx = Math.floor((t.d * px - t.c * py) / det);
      const sy = Math.floor((-t.b * px + t.a * py) / det);
      if (sx < 0 || sy < 0 || sx >= src.width || sy >= src.height) continue;
      src.data.copy(dst, (y * out.width + x) * 3, (sy * src.width + sx) * 3, (sy * src.width + sx) * 3 + 3);
      filled[y * out.width + x] = 1;
    }
  }
  return { data: dst, every: filled.every((f) => f === 1) };
}

describe('sizes', () => {
  it('scales 4032 by 3024 to 3000 by 2250 and never enlarges 1200 by 900', () => {
    expect(scaledSize(4032, 3024, SCAN_LONG_EDGE)).toEqual({ width: 3000, height: 2250 });
    expect(scaledSize(3024, 4032, SCAN_LONG_EDGE)).toEqual({ width: 2250, height: 3000 });
    expect(scaledSize(1200, 900, SCAN_LONG_EDGE)).toEqual({ width: 1200, height: 900 });
    expect(scaledSize(3000, 2000, SCAN_LONG_EDGE)).toEqual({ width: 3000, height: 2000 });
    expect(scaledSize(3001, 2000, SCAN_LONG_EDGE)).toEqual({ width: 3000, height: 1999 });
    expect(scaledSize(4000, 3001, SCAN_LONG_EDGE)).toEqual({ width: 3000, height: 2251 }); // 2250.75 rounds up
    expect(scaledSize(3001, 4000, SCAN_LONG_EDGE)).toEqual({ width: 2251, height: 3000 });
    // Rounded, never zero: a long thin strip keeps a side of at least one pixel.
    expect(scaledSize(4033, 3025, 4032)).toEqual({ width: 4032, height: 3024 });
    expect(scaledSize(20000, 2, 640)).toEqual({ width: 640, height: 1 });
  });

  it('makes a 48-megapixel photo a page of at most 3000 pixels and a surface the iPhone can hold', () => {
    expect(scaledSize(8064, 6048, SCAN_LONG_EDGE)).toEqual({ width: 3000, height: 2250 });
    expect(scaledSize(8064, 6048, SCAN_SOURCE_LONG_EDGE)).toEqual({ width: 4000, height: 3000 });
    // An iPhone refuses a drawing surface over about 16.7 million pixels; even a square photo at the cap fits.
    const square = scaledSize(9000, 9000, SCAN_SOURCE_LONG_EDGE);
    expect(square.width * square.height).toBeLessThanOrEqual(16_777_216);
  });

  it('keeps the agreed sizes and quality', () => {
    expect({ SCAN_SOURCE_LONG_EDGE, SCAN_LONG_EDGE, SCAN_JPEG_QUALITY, THUMBNAIL_LONG_EDGE, FIND_LONG_EDGE }).toEqual({
      SCAN_SOURCE_LONG_EDGE: 4000,
      SCAN_LONG_EDGE: 3000,
      SCAN_JPEG_QUALITY: 0.85,
      THUMBNAIL_LONG_EDGE: 240,
      FIND_LONG_EDGE: 640,
    });
  });

  it('refuses a size that is not a picture', () => {
    expect(() => scaledSize(0, 10, 100)).toThrow(/must have a width and a height/);
    expect(() => scaledSize(10, 0, 100)).toThrow(RangeError);
    expect(() => scaledSize(Number.POSITIVE_INFINITY, 10, 100)).toThrow(RangeError);
    expect(() => pageBox(10, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => scaledSize(10, Number.NaN, 100)).toThrow(RangeError);
    expect(() => pageBox(-1, 10)).toThrow(RangeError);
  });

  it('swaps the sides for orientations 5 to 8 only', () => {
    for (const n of ORIENTATIONS) {
      expect(uprightSize(4032, 3024, n), `orientation ${n}`).toEqual(
        n >= 5 ? { width: 3024, height: 4032 } : { width: 4032, height: 3024 },
      );
    }
  });
});

describe('page sizes', () => {
  it('fits a tall picture in a tall Letter page and a wide one in a wide page', () => {
    expect(pageBox(1500, 2000)).toEqual({ width: 594, height: 792 });
    expect(pageBox(2000, 1500)).toEqual({ width: 792, height: 594 });
  });

  it("keeps the picture's own proportions, filling the Letter page on one side", () => {
    expect(pageBox(2550, 3300)).toEqual({ width: 612, height: 792 }); // a Letter page
    expect(pageBox(3000, 2250)).toEqual({ width: 792, height: 594 });
    expect(pageBox(1000, 3000)).toEqual({ width: 264, height: 792 }); // a long receipt
    expect(pageBox(3000, 1000)).toEqual({ width: 792, height: 264 });
    expect(pageBox(3000, 1500)).toEqual({ width: 792, height: 396 });
    expect(pageBox(2000, 2000)).toEqual({ width: 612, height: 612 });
    expect(pageBox(1300, 1000)).toEqual({ width: 792, height: 609.23 }); // a little wider than Letter: fills the width
    expect(pageBox(1000, 1300)).toEqual({ width: 609.23, height: 792 });
    expect(pageBox(1200, 1000)).toEqual({ width: 734.4, height: 612 }); // squarer than Letter: fills the height
    for (const [w, h] of [
      [2250, 3000],
      [1234, 2999],
      [2999, 17],
      [640, 641],
    ] as const) {
      const box = pageBox(w, h);
      // The same proportions, to within the rounding to a hundredth of a point.
      expect(Math.abs(box.width / box.height / (w / h) - 1)).toBeLessThan(0.002);
      expect(Math.max(box.width, box.height)).toBeLessThanOrEqual(792);
      expect(Math.min(box.width, box.height)).toBeLessThanOrEqual(612);
    }
  });
});

describe('upright', () => {
  it("reads every fixture's orientation and stored size from its header", () => {
    for (const n of ORIENTATIONS) {
      expect(readJpegInfo(fixture(n)), `orientation ${n}`).toEqual({
        orientation: n,
        ...(n >= 5 ? { width: 128, height: 96 } : { width: 96, height: 128 }),
      });
    }
  });

  it('puts every one of the eight orientations upright exactly as libvips does, filling the whole surface', async () => {
    for (const n of ORIENTATIONS) {
      // The stored pixels, as a browser that does not apply the tag decodes them.
      const raw = await sharp(fixture(n)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      // The upright picture, as libvips (independent of Manila) makes it from the tag.
      const expected = await sharp(fixture(n)).rotate().removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const size = uprightSize(raw.info.width, raw.info.height, n);
      expect(size, `orientation ${n}`).toEqual({ width: 96, height: 128 });
      const drawn = drawLikeCanvas(
        { data: raw.data, width: raw.info.width, height: raw.info.height },
        uprightTransform(n, raw.info.width, raw.info.height),
        size,
      );
      expect(drawn.every, `orientation ${n} leaves part of the surface empty`).toBe(true);
      expect(drawn.data.equals(expected.data), `orientation ${n}`).toBe(true);
    }
  });

  it('puts a picture upright while drawing it smaller', () => {
    // The steps work in the drawn size: a 4032 by 3024 photo tagged 6, drawn at 4000 by 3000, fills 3000 by 4000.
    const t = uprightTransform(6, 4000, 3000);
    const at = (x: number, y: number) => ({ x: t.a * x + t.c * y + t.e, y: t.b * x + t.d * y + t.f });
    expect(at(0, 0)).toEqual({ x: 3000, y: 0 });
    expect(at(4000, 3000)).toEqual({ x: 0, y: 4000 });
    expect(uprightSize(4000, 3000, 6)).toEqual({ width: 3000, height: 4000 });
  });

  it('leaves an untagged picture as it is', () => {
    expect(uprightTransform(1, 4000, 3000)).toEqual({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
  });
});
