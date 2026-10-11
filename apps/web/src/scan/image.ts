// Pictures as plain arrays, and the small grey working copy the page finder looks at (plan 2, D4 step 4; Task 7).
//
// Coordinates are continuous: pixel (i, j) covers the square from (i, j) to (i + 1, j + 1). Working pixel i covers
// photo x from i * scale to (i + 1) * scale, so a point (u, v) on the working copy is (u * scale, v * scale) on the
// photo, exactly, in both directions.
import { FIND_LONG_EDGE, type Corners } from './geometry.ts';

/** One byte per pixel, row by row. */
export type GrayImage = { width: number; height: number; data: Uint8Array };
/** Four bytes per pixel (red, green, blue, alpha), row by row, as a canvas's `ImageData`. */
export type RgbaImage = { width: number; height: number; data: Uint8ClampedArray };

/** For each photo column (or row): the working pixel it starts in, and the share of it that falls there. */
function bins(size: number, scale: number, count: number): { bin: Int32Array; share: Float32Array } {
  const bin = new Int32Array(size);
  const share = new Float32Array(size);
  for (let x = 0; x < size; x++) {
    const b = Math.floor(x / scale);
    bin[x] = b;
    // A photo pixel crosses into the next working pixel when that pixel starts inside it (scale is at least 1). The
    // last working pixel keeps all of its photo pixels, whatever rounding says.
    share[x] = b + 1 >= count ? 1 : Math.min(1, (b + 1) * scale - x);
  }
  return { bin, share };
}

/**
 * The grey working copy: at most `longEdge` pixels on the longer side (never enlarged), each the average luminance
 * (0.299 R + 0.587 G + 0.114 B) of the photo's pixels under it, weighted by how much of each lies under it. `scale` is
 * how many photo pixels one working pixel spans, the same across and down. It only reads `rgba`.
 */
export function toWorkingGray(rgba: RgbaImage, longEdge = FIND_LONG_EDGE): { gray: GrayImage; scale: number } {
  const { width: W, height: H, data: src } = rgba;
  const scale = Math.max(1, Math.max(W, H) / longEdge);
  // Rounding guards against 479.99999...: whole-number sizes must not gain an empty row.
  const sizeOf = (side: number) => Math.max(1, Math.ceil(Math.round((side / scale) * 1e6) / 1e6));
  const w = sizeOf(W);
  const h = sizeOf(H);
  const cols = bins(W, scale, w);
  const rows = bins(H, scale, h);
  const sums = new Float64Array(w * h);
  const row = new Float64Array(w + 1);
  for (let y = 0; y < H; y++) {
    row.fill(0);
    for (let x = 0, i = y * W * 4; x < W; x++, i += 4) {
      const lum = 0.299 * src[i]! + 0.587 * src[i + 1]! + 0.114 * src[i + 2]!;
      const b = cols.bin[x]!;
      const s = cols.share[x]!;
      if (s === 1) {
        row[b]! += lum;
      } else {
        row[b]! += lum * s;
        row[b + 1]! += lum * (1 - s);
      }
    }
    const b = rows.bin[y]!;
    const s = rows.share[y]!;
    const top = b * w;
    for (let x = 0; x < w; x++) sums[top + x]! += row[x]! * s;
    if (s < 1) for (let x = 0; x < w; x++) sums[top + w + x]! += row[x]! * (1 - s);
  }
  // Each working pixel's area on the photo (the last row and column may be cut short by the photo's edge).
  const span = (i: number, side: number) => Math.min(side, (i + 1) * scale) - i * scale;
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = span(y, H);
    for (let x = 0; x < w; x++) data[y * w + x] = Math.round(sums[y * w + x]! / (sy * span(x, W)));
  }
  return { gray: { width: w, height: h, data }, scale };
}

/** Corners found on the working copy, as points on the photo it was made from. */
export function toPhotoCorners(c: Corners, scale: number): Corners {
  const at = (p: { x: number; y: number }) => ({ x: p.x * scale, y: p.y * scale });
  return { tl: at(c.tl), tr: at(c.tr), br: at(c.br), bl: at(c.bl) };
}
