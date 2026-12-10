// From edge pixels to a page outline (plan 2, D11; Task 7): groups of pixels, their convex hull and the best four
// corners. How well each side lies on an edge, and the final fit of the sides, are in sides.ts. Pure functions.
import type { Mask } from './edges.ts';
import type { Corners, Point } from './geometry.ts';

/** A group of touching pixels: their indices (y * width + x) and the box around them. */
export type Group = { pixels: Int32Array; minX: number; minY: number; maxX: number; maxY: number };

/**
 * Groups of set pixels that touch (corners included), in the order they are first met; smaller ones are dropped. With
 * `only`, just the group holding that pixel; `seen` marks the pixels already grouped (and may be shared between calls).
 */
export function components(mask: Mask, minPixels: number, only?: number, seen = new Uint8Array(mask.width * mask.height)): Group[] {
  const { width: w, height: h, data } = mask;
  const groups: Group[] = [];
  // Each group's pixels are queued one after another in one array, so a group is a view of its own part of it.
  const queue = new Int32Array(w * h);
  let tail = 0;
  for (let start = only ?? 0; start < (only === undefined ? w * h : only + 1); start++) {
    if (!data[start] || seen[start]) continue;
    const first = tail;
    queue[tail++] = start;
    seen[start] = 1;
    let minX = w,
      minY = h,
      maxX = 0,
      maxY = 0;
    for (let head = first; head < tail; head++) {
      const i = queue[head]!;
      const x = i % w,
        y = (i - x) / w;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const j = ny * w + nx;
          if (nx < 0 || nx >= w || seen[j] || !data[j]) continue;
          seen[j] = 1;
          queue[tail++] = j;
        }
      }
    }
    if (tail - first >= minPixels) groups.push({ pixels: queue.subarray(first, tail), minX, minY, maxX, maxY });
  }
  return groups;
}

const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** The convex hull (Andrew's monotone chain), clockwise as seen on the screen, without points along its sides. */
export function convexHull(points: Point[]): Point[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2]!, out[out.length - 1]!, p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(pts), ...half(pts.reverse())];
}

/** A polygon's area: positive when its points go clockwise on the screen (y downwards). */
export function quadArea(poly: Point[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!,
      b = poly[(i + 1) % poly.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

/** At most this many hull points are tried as corners (12 choose 4 is 495 quadrilaterals). */
const HULL_POINTS = 12;

/**
 * The four hull points that enclose the largest area, as corners: top left (the one pointing most nearly up and to
 * the left from the middle) first, then clockwise. The hull is first thinned to 12 points by dropping, one at a time,
 * the point whose removal loses the least area. Null for fewer than four points.
 */
export function bestQuad(hull: Point[]): Corners | null {
  const pts = [...hull];
  while (pts.length > HULL_POINTS) {
    let drop = 0,
      least = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const loss = Math.abs(cross(pts[(i + pts.length - 1) % pts.length]!, pts[i]!, pts[(i + 1) % pts.length]!));
      if (loss < least) [least, drop] = [loss, i];
    }
    pts.splice(drop, 1);
  }
  if (pts.length < 4) return null;
  let best: Point[] = [];
  let bestArea = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      for (let k = j + 1; k < n; k++)
        for (let l = k + 1; l < n; l++) {
          const quad = [pts[i]!, pts[j]!, pts[k]!, pts[l]!];
          const area = quadArea(quad);
          if (area > bestArea) [bestArea, best] = [area, quad];
        }
  if (best.length < 4) return null;
  const cx = best.reduce((s, p) => s + p.x, 0) / 4,
    cy = best.reduce((s, p) => s + p.y, 0) / 4;
  const offUpLeft = (p: Point) => Math.abs(((Math.atan2(p.y - cy, p.x - cx) + (3 * Math.PI) / 4 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
  let first = 0;
  for (let i = 1; i < 4; i++) if (offUpLeft(best[i]!) < offUpLeft(best[first]!)) first = i;
  const at = (k: number) => best[(first + k) % 4]!;
  return { tl: at(0), tr: at(1), br: at(2), bl: at(3) };
}

/** The sides in order: top (tl to tr), right, bottom, left. */
export const sidesOf = (q: Corners): [Point, Point][] => [
  [q.tl, q.tr],
  [q.tr, q.br],
  [q.br, q.bl],
  [q.bl, q.tl],
];
