// Straightening and trimming a page (plan 2, D4 step 5 and D5). Plain arithmetic on arrays: no drawing, no browser.
//
// The colour rule (D5) is this file's contract: the only thing ever done to a colour is the weighted average of the four
// nearest photo pixels (bilinear sampling, which is what any resize does). No curve, filter, contrast, brightness,
// white balance, sharpening, shadow or glare change, and nothing is turned grey or black and white.
//
// Coordinates are continuous, as in image.ts: pixel (i, j) covers the square from (i, j) to (i + 1, j + 1) and its
// centre is (i + 0.5, j + 0.5).
import { SCAN_LONG_EDGE, scaledSize, type Corners, type Point, type Size } from './geometry.ts';
import type { RgbaImage } from './image.ts';

/** A 3 by 3 matrix, row by row. */
export type Matrix3 = readonly [number, number, number, number, number, number, number, number, number];

/** Solves the square system `a x = b` (Gaussian elimination with the largest pivot); `a` and `b` are changed. */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r]![col]!) > Math.abs(a[pivot]![col]!)) pivot = r;
    if (Math.abs(a[pivot]![col]!) < 1e-12) throw new RangeError('The four corners do not make a page.');
    [a[col], a[pivot]] = [a[pivot]!, a[col]!];
    [b[col], b[pivot]] = [b[pivot]!, b[col]!];
    for (let r = col + 1; r < n; r++) {
      const k = a[r]![col]! / a[col]![col]!;
      for (let c = col; c < n; c++) a[r]![c]! -= k * a[col]![c]!;
      b[r]! -= k * b[col]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r]!;
    for (let c = r + 1; c < n; c++) s -= a[r]![c]! * x[c]!;
    x[r] = s / a[r]![r]!;
  }
  return x;
}

/**
 * The mapping from the output rectangle (0, 0) to (toWidth, toHeight) onto the page's four corners in the photo, for
 * inverse mapping: each output point is looked up in the photo. (x, y) goes to ((m0 x + m1 y + m2) / w, (m3 x + m4 y + m5) / w)
 * where w = m6 x + m7 y + m8.
 */
export function homography(from: Corners, toWidth: number, toHeight: number): Matrix3 {
  const rect: Point[] = [
    { x: 0, y: 0 },
    { x: toWidth, y: 0 },
    { x: toWidth, y: toHeight },
    { x: 0, y: toHeight },
  ];
  const quad: Point[] = [from.tl, from.tr, from.br, from.bl];
  const a: number[][] = [];
  const b: number[] = [];
  rect.forEach(({ x, y }, i) => {
    const { x: X, y: Y } = quad[i]!;
    a.push([x, y, 1, 0, 0, 0, -x * X, -y * X]);
    b.push(X);
    a.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]);
    b.push(Y);
  });
  const h = solve(a, b);
  return [h[0]!, h[1]!, h[2]!, h[3]!, h[4]!, h[5]!, h[6]!, h[7]!, 1];
}

/**
 * The page's size: the longer of the top and bottom sides wide, the longer of the left and right sides tall, measured in
 * photo pixels, then scaled down so the longer side is at most `longEdge`. Never enlarged.
 */
export function outputSize(corners: Corners, longEdge = SCAN_LONG_EDGE): Size {
  const side = (p: Point, q: Point) => Math.hypot(q.x - p.x, q.y - p.y);
  const width = Math.max(side(corners.tl, corners.tr), side(corners.bl, corners.br));
  const height = Math.max(side(corners.tl, corners.bl), side(corners.tr, corners.br));
  return scaledSize(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)), longEdge);
}

/**
 * The straightened page: `size` pixels, each sampled from `src` where the homography says it comes from. Rows are filled
 * in strips of `yieldEvery`, with `pause()` awaited between strips so the screen can update. `src` is only read, and one
 * output array is made.
 */
export async function warpInStrips(
  src: RgbaImage,
  corners: Corners,
  size: Size,
  yieldEvery = 64,
  pause: () => Promise<void> = () => new Promise<void>((r) => setTimeout(r, 0)),
): Promise<RgbaImage> {
  const { width: W, height: H, data: s } = src;
  const { width: w, height: h } = size;
  const m = homography(corners, w, h);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    if (y > 0 && y % yieldEvery === 0) await pause();
    const py = y + 0.5;
    for (let x = 0; x < w; x++) {
      const px = x + 0.5;
      const d = m[6] * px + m[7] * py + m[8];
      // Photo pixel centres sit at half-integers; the position is clamped to the photo's edge pixels.
      const fx = Math.min(W - 1, Math.max(0, (m[0] * px + m[1] * py + m[2]) / d - 0.5));
      const fy = Math.min(H - 1, Math.max(0, (m[3] * px + m[4] * py + m[5]) / d - 0.5));
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(W - 1, x0 + 1);
      const y1 = Math.min(H - 1, y0 + 1);
      const tx = fx - x0;
      const ty = fy - y0;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      const i00 = (y0 * W + x0) * 4;
      const i10 = (y0 * W + x1) * 4;
      const i01 = (y1 * W + x0) * 4;
      const i11 = (y1 * W + x1) * 4;
      const o = (y * w + x) * 4;
      for (let k = 0; k < 4; k++) out[o + k] = s[i00 + k]! * w00 + s[i10 + k]! * w10 + s[i01 + k]! * w01 + s[i11 + k]! * w11;
    }
  }
  return { width: w, height: h, data: out };
}
