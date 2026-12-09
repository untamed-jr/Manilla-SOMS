// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { FIND_LONG_EDGE } from './geometry.ts';
import { toPhotoCorners, toWorkingGray, type RgbaImage } from './image.ts';

function rgba(width: number, height: number, at: (x: number, y: number) => [number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data.set([...at(x, y), 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

describe('toWorkingGray', () => {
  it('turns colour into grey by luminance (0.299 R + 0.587 G + 0.114 B) and keeps a small picture at its size', () => {
    const pic = rgba(
      3,
      1,
      (x) =>
        (
          [
            [255, 0, 0],
            [0, 255, 0],
            [0, 0, 255],
          ] as [number, number, number][]
        )[x]!,
    );
    const { gray, scale } = toWorkingGray(pic);
    expect(scale).toBe(1);
    expect(gray).toEqual({ width: 3, height: 1, data: Uint8Array.from([76, 150, 29]) });
  });

  it('averages whole blocks of pixels when the scale is a whole number', () => {
    // 8 by 4 down to 4 by 2: each grey pixel is the mean of its own 2 by 2 block.
    const pic = rgba(8, 4, (x, y) => {
      const v = x * 10 + y * 40;
      return [v, v, v];
    });
    const { gray, scale } = toWorkingGray(pic, 4);
    expect(scale).toBe(2);
    expect(gray.width).toBe(4);
    expect(gray.height).toBe(2);
    expect([...gray.data]).toEqual([25, 45, 65, 85, 105, 125, 145, 165]);
  });

  it('shares a pixel between two blocks when the scale is not a whole number', () => {
    // 5 by 1 down to 2 by 1 (scale 2.5): block 0 is pixels 0, 1 and half of 2; block 1 is the other half of 2, then 3, 4.
    const pic = rgba(5, 1, (x) => {
      const v = [0, 100, 200, 40, 80][x]!;
      return [v, v, v];
    });
    const { gray, scale } = toWorkingGray(pic, 2);
    expect(scale).toBe(2.5);
    expect([...gray.data]).toEqual([Math.round((0 + 100 + 100) / 2.5), Math.round((100 + 40 + 80) / 2.5)]);
  });

  it('uses one scale for both directions, so a point maps back exactly, whatever the sides', () => {
    for (const [w, h] of [
      [4032, 3024],
      [3000, 2001],
      [1999, 1333],
      [3024, 4032],
      [1000, 37],
      [641, 480],
    ] as const) {
      const pic = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
      const { gray, scale } = toWorkingGray(pic);
      expect(Math.max(gray.width, gray.height), `${w} by ${h}`).toBe(FIND_LONG_EDGE);
      expect(scale).toBeCloseTo(Math.max(w, h) / FIND_LONG_EDGE, 12);
      // Every working pixel lies on the photo, and together they cover all of it.
      expect(gray.width * scale).toBeGreaterThanOrEqual(w - 1e-6);
      expect((gray.width - 1) * scale).toBeLessThan(w);
      expect(gray.height * scale).toBeGreaterThanOrEqual(h - 1e-6);
      expect((gray.height - 1) * scale).toBeLessThan(h);
    }
  });

  it('puts a sharp edge of the photo at the matching place in the working copy', () => {
    // A dark left part and a light right part meeting at x = 1250 of 2000 (scale 3.125): working x = 400.
    const pic = rgba(2000, 100, (x) => (x < 1250 ? [0, 0, 0] : [250, 250, 250]));
    const { gray, scale } = toWorkingGray(pic);
    expect(scale).toBe(3.125);
    const row = [...gray.data.slice(0, gray.width)];
    expect(row[399]).toBe(0);
    expect(row[400]).toBe(250);
    // Working pixel 400 covers photo x from 1250 to 1253.125: pixels 1250, 1251 and 1252 whole, and an eighth of 1253.
    const mixed = toWorkingGray(rgba(2000, 10, (x) => (x <= 1250 ? [0, 0, 0] : x === 1251 ? [140, 140, 140] : [250, 250, 250])));
    expect(mixed.gray.data[400]).toBe(Math.round((0 + 140 + 250 + 250 * 0.125) / 3.125));
    expect(mixed.gray.data[401]).toBe(250);
  });

  it('only reads the photo', () => {
    const pic = rgba(50, 30, (x, y) => [x * 5, y * 8, 100]);
    const before = pic.data.slice();
    toWorkingGray(pic, 20);
    expect(pic.data).toEqual(before);
  });
});

describe('toPhotoCorners', () => {
  it('maps corners found on the working copy back onto the photo', () => {
    const c = { tl: { x: 10, y: 20 }, tr: { x: 600.5, y: 22 }, br: { x: 590, y: 470.25 }, bl: { x: 0, y: 480 } };
    expect(toPhotoCorners(c, 6.3)).toEqual({
      tl: { x: 63, y: 126 },
      tr: { x: 600.5 * 6.3, y: 22 * 6.3 },
      br: { x: 590 * 6.3, y: 470.25 * 6.3 },
      bl: { x: 0, y: 480 * 6.3 },
    });
    expect(toPhotoCorners(c, 1)).toEqual(c);
  });
});
