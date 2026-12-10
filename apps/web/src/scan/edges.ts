// Edges on the grey working copy (plan 2, D11; Task 7): blur, Sobel, Canny, and growing or shrinking a mask by a
// pixel. Plain arithmetic on typed arrays; nothing here changes the picture it is given.
import type { GrayImage } from './image.ts';

/** A picture of 0s and 1s, one byte per pixel. */
export type Mask = { width: number; height: number; data: Uint8Array };

/**
 * Canny's result. `edges` marks the edge pixels (1). `magnitude` is the Sobel strength of the change at every pixel and
 * `direction` its direction in 256 steps over half a turn (0 = the brightness changes across, 128 = it changes down),
 * given wherever the change is at least `low` (0 elsewhere).
 */
export type EdgeMap = {
  width: number;
  height: number;
  edges: Uint8Array;
  magnitude: Float32Array;
  direction: Uint8Array;
  low: number;
  high: number;
};

/**
 * The weakest change that can start an edge. A sharp step of `c` grey levels peaks at about 2.5 c after `gaussianBlur5`
 * and `sobel`, so 30 means about 12 levels. The plan started at 20 (8 levels): measured on the synthetic photos, a page
 * only 8 levels lighter than its table was then found some of the time, and in a real photo shading across a table is
 * often that strong, so an outline that faint is as likely to be a shadow as paper. A receipt 25 levels from its table
 * (about 60) is still well clear.
 */
export const EDGE_FLOOR = 30;
/** The share of pixels whose change is weaker than the starting threshold, when none is given. */
const HIGH_PERCENTILE = 0.9;

/** A 5 by 5 Gaussian blur ([1 4 6 4 1] / 16 each way); pixels beyond the picture repeat its edge. */
export function gaussianBlur5(src: GrayImage): GrayImage {
  const { width: w, height: h, data } = src;
  const across = new Uint16Array(w * h);
  const clampX = (x: number) => (x < 0 ? 0 : x >= w ? w - 1 : x);
  for (let y = 0; y < h; y++) {
    const r = y * w;
    for (let x = 0; x < w; x++) {
      if (x >= 2 && x < w - 2) {
        across[r + x] = data[r + x - 2]! + 4 * data[r + x - 1]! + 6 * data[r + x]! + 4 * data[r + x + 1]! + data[r + x + 2]!;
      } else {
        across[r + x] =
          data[r + clampX(x - 2)]! +
          4 * data[r + clampX(x - 1)]! +
          6 * data[r + x]! +
          4 * data[r + clampX(x + 1)]! +
          data[r + clampX(x + 2)]!;
      }
    }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = (dy: number) => Math.min(h - 1, Math.max(0, y + dy)) * w;
    const [r0, r1, r2, r3, r4] = [row(-2), row(-1), row(0), row(1), row(2)];
    for (let x = 0; x < w; x++) {
      const sum = across[r0 + x]! + 4 * across[r1 + x]! + 6 * across[r2 + x]! + 4 * across[r3 + x]! + across[r4 + x]!;
      out[r2 + x] = (sum + 128) >> 8;
    }
  }
  return { width: w, height: h, data: out };
}

/** The Sobel change across (gx) and down (gy) at each pixel, and its strength; beyond the picture repeats its edge. */
function gradients(src: GrayImage): { gx: Int16Array; gy: Int16Array; magnitude: Float32Array } {
  const { width: w, height: h, data } = src;
  const gx = new Int16Array(w * h);
  const gy = new Int16Array(w * h);
  const magnitude = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const up = (y > 0 ? y - 1 : 0) * w,
      mid = y * w,
      down = (y < h - 1 ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      const l = x > 0 ? x - 1 : 0,
        r = x < w - 1 ? x + 1 : w - 1;
      const ax = data[up + r]! + 2 * data[mid + r]! + data[down + r]! - data[up + l]! - 2 * data[mid + l]! - data[down + l]!;
      const ay = data[down + l]! + 2 * data[down + x]! + data[down + r]! - data[up + l]! - 2 * data[up + x]! - data[up + r]!;
      gx[mid + x] = ax;
      gy[mid + x] = ay;
      magnitude[mid + x] = Math.sqrt(ax * ax + ay * ay);
    }
  }
  return { gx, gy, magnitude };
}

/** The direction of a change, as stored in `EdgeMap`. */
function directionOf(gx: number, gy: number): number {
  let angle = Math.atan2(gy, gx);
  if (angle < 0) angle += Math.PI;
  return Math.round((angle / Math.PI) * 256) & 255;
}

/** The Sobel change at each pixel: its strength, and its direction as described on `EdgeMap`. */
export function sobel(src: GrayImage): { magnitude: Float32Array; direction: Uint8Array } {
  const { gx, gy, magnitude } = gradients(src);
  const direction = new Uint8Array(magnitude.length);
  for (let i = 0; i < magnitude.length; i++) if (magnitude[i]! > 0) direction[i] = directionOf(gx[i]!, gy[i]!);
  return { magnitude, direction };
}

/** The neighbour along a direction: 0 across, 1 down to the right, 2 down, 3 down to the left. */
export const STEP_X = [1, 1, 0, -1] as const;
export const STEP_Y = [0, 1, 1, 1] as const;
/** Which of those four a direction (as stored in `EdgeMap`) is closest to. */
export const sectorOf = (direction: number) => ((direction + 32) >> 6) & 3;

/** The given share of pixels have a change at most this strong (to the nearest whole number). */
function percentile(magnitude: Float32Array, share: number): number {
  const counts = new Uint32Array(2048);
  for (let i = 0; i < magnitude.length; i++) {
    const bin = Math.min(2047, magnitude[i]! | 0);
    counts[bin] = counts[bin]! + 1;
  }
  const wanted = share * magnitude.length;
  for (let v = 0, seen = 0; v < 2048; v++) {
    seen += counts[v]!;
    if (seen >= wanted) return v;
  }
  return 2047;
}

/**
 * Canny edges of an (already blurred) picture: Sobel, thinning to the strongest pixel across each edge, then keeping
 * the pixels at least `high`, and those at least `low` joined to them. Without thresholds, `high` is the 90th percentile
 * of the change, at least `EDGE_FLOOR`, and `low` is half of it.
 */
export function canny(src: GrayImage, low?: number, high?: number): EdgeMap {
  const { width: w, height: h } = src;
  const { gx, gy, magnitude } = gradients(src);
  const hi = high ?? Math.max(EDGE_FLOOR, percentile(magnitude, HIGH_PERCENTILE));
  const lo = low ?? hi / 2;
  // Directions are only ever needed where the change is at least `low` (measured: atan2 everywhere took half the time).
  const direction = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (magnitude[i]! >= lo && magnitude[i]! > 0) direction[i] = directionOf(gx[i]!, gy[i]!);
  // 2: strong, 1: weak, 0: none. Pixels on the picture's border are never edges.
  const state = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const m = magnitude[i]!;
      if (m < lo) continue;
      const s = sectorOf(direction[i]!);
      const step = STEP_Y[s] * w + STEP_X[s];
      // Thin: keep the pixel only where the change peaks across the edge (ties go to the first of the two).
      if (!(m > magnitude[i - step]! && m >= magnitude[i + step]!)) continue;
      state[i] = m >= hi ? 2 : 1;
      if (m >= hi) stack.push(i);
    }
  }
  const edges = new Uint8Array(w * h);
  const around = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1];
  while (stack.length > 0) {
    const i = stack.pop()!;
    if (edges[i]) continue;
    edges[i] = 1;
    for (let k = 0; k < 8; k++) {
      const j = i + around[k]!;
      if (state[j] && !edges[j]) stack.push(j);
    }
  }
  return { width: w, height: h, edges, magnitude, direction, low: lo, high: hi };
}

/** Grows a mask by one pixel all round (a 3 by 3 maximum), which joins one-pixel gaps. */
export function dilate3(mask: Mask): Mask {
  return morph(mask, true, 1);
}

/** Shrinks a mask by one pixel all round (a 3 by 3 minimum), which removes specks and threads one or two pixels wide. */
export function erode3(mask: Mask): Mask {
  return morph(mask, false, 1);
}

/** Removes set areas narrower than `2 * radius + 1` pixels, keeping the rest as it was (shrink, then grow back). */
export function open(mask: Mask, radius: number): Mask {
  return morph(morph(mask, false, radius), true, radius);
}

/**
 * Grows (the maximum) or shrinks (the minimum) a mask over a square `2 * radius + 1` pixels wide: across first, then
 * down, counting the set pixels in a window that slides along each row (and, for all columns at once, down the rows).
 * Beyond the picture counts as unset when growing and as set when shrinking, so neither invents nor eats anything at
 * the picture's border.
 */
function morph(mask: Mask, grow: boolean, radius: number): Mask {
  const { width: w, height: h, data } = mask;
  const outside = grow ? 0 : 1;
  const full = 2 * radius + 1;
  // Set when any pixel of the window is set (growing), or all of them are (shrinking).
  const above = grow ? 0 : full - 1;
  const across = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const r = y * w;
    let count = outside * radius;
    for (let d = 0; d <= radius; d++) count += d < w ? data[r + d]! : outside;
    for (let x = 0; x < w; x++) {
      across[r + x] = count > above ? 1 : 0;
      const gone = x - radius,
        next = x + radius + 1;
      count += (next < w ? data[r + next]! : outside) - (gone >= 0 ? data[r + gone]! : outside);
    }
  }
  const out = new Uint8Array(w * h);
  const counts = new Int32Array(w).fill(outside * radius);
  for (let d = 0; d <= radius; d++) for (let x = 0; x < w; x++) counts[x]! += d < h ? across[d * w + x]! : outside;
  for (let y = 0; y < h; y++) {
    const r = y * w,
      gone = (y - radius) * w,
      next = (y + radius + 1) * w;
    for (let x = 0; x < w; x++) {
      out[r + x] = counts[x]! > above ? 1 : 0;
      counts[x]! += (y + radius + 1 < h ? across[next + x]! : outside) - (y - radius >= 0 ? across[gone + x]! : outside);
    }
  }
  return { width: w, height: h, data: out };
}
