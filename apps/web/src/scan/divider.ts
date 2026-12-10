// Whether an outline holds two pages rather than one (plan 2, D11; Task 7). Two pages side by side whose outer sides
// line up make one four-sided outline round both, every side on a real edge; what gives them away is the gap between
// them, running right across the outline. Pure functions on the Canny result and the grey working copy.
import type { EdgeMap } from './edges.ts';
import type { Corners } from './geometry.ts';
import type { GrayImage } from './image.ts';
import { components } from './outline.ts';

/** Edges this close to the outline's sides (a share of its width or height) are not looked at. */
const BAND = 0.03;
/**
 * An edge inside the outline that reaches this close to a side, and runs at least `HALF` of the way across, crosses it.
 * A rule printed on a page stops at the page's margins (about 7 per cent), so it never crosses. (The plan's first idea,
 * an edge reaching two opposite sides, missed two pages that overlap at one end: measured on the synthetic photos, the
 * gap between them was a wedge that closed 90 per cent of the way across.)
 */
const REACH = 0.05;
const HALF = 0.5;
/** Two crossing edges this close together (a share of the outline's height or width) are one band. */
const PAIR_GAP = 0.08;
/** How far either side of an edge pixel the shade is read to tell which way it changes (pixels). */
const AROUND = 2;

/** A side's line as `nx x + ny y = c`, with (nx, ny) the unit direction into the outline. */
type Line = { nx: number; ny: number; c: number };
type Crossing = { across: boolean; at: number; lighterAfter: number };

/**
 * Whether the outline holds a band from one side at least half way across: one crossing edge whose shade changes both
 * ways along it, or two close crossing edges changing opposite ways. That is the gap between two pages (darker table between lighter paper),
 * or a printed line right across. A single change one way, such as a fold in the paper or a shadow across it, is not.
 */
export function dividesInTwo(q: Corners, map: EdgeMap, gray: GrayImage): boolean {
  const { width: w, height: h, edges } = map;
  // The outline runs clockwise on the screen, so the inside is to the right of each side.
  const [top, right, bottom, left] = [
    [q.tl, q.tr],
    [q.tr, q.br],
    [q.br, q.bl],
    [q.bl, q.tl],
  ].map(([a, b]) => {
    const len = Math.hypot(b!.x - a!.x, b!.y - a!.y);
    const nx = -(b!.y - a!.y) / len,
      ny = (b!.x - a!.x) / len;
    return { nx, ny, c: nx * a!.x + ny * a!.y };
  }) as [Line, Line, Line, Line];
  const from = (s: Line, x: number, y: number) => (x + 0.5) * s.nx + (y + 0.5) * s.ny - s.c;
  const shade = (x: number, y: number) =>
    gray.data[Math.min(h - 1, Math.max(0, Math.floor(y))) * w + Math.min(w - 1, Math.max(0, Math.floor(x)))]!;
  // Only the box round the outline is looked at: its own small arrays, with x0, y0 at their top left.
  const xs = [q.tl.x, q.tr.x, q.br.x, q.bl.x],
    ys = [q.tl.y, q.tr.y, q.br.y, q.bl.y];
  const x0 = Math.max(0, Math.floor(Math.min(...xs))),
    x1 = Math.min(w, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys))),
    y1 = Math.min(h, Math.ceil(Math.max(...ys)));
  const bw = x1 - x0,
    bh = y1 - y0;
  if (bw <= 0 || bh <= 0) return false;
  const u = new Float32Array(bw * bh),
    v = new Float32Array(bw * bh);
  // Whether the shade gets lighter going down (towards the bottom side), and going across (towards the right side).
  const lighterDown = new Uint8Array(bw * bh),
    lighterAcross = new Uint8Array(bw * bh);
  const mask = new Uint8Array(bw * bh);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (!edges[y * w + x]) continue;
      const t = from(top, x, y),
        r = from(right, x, y),
        b = from(bottom, x, y),
        l = from(left, x, y);
      if (t <= 0 || r <= 0 || b <= 0 || l <= 0) continue;
      const k = (y - y0) * bw + (x - x0);
      u[k] = l / (l + r);
      v[k] = t / (t + b);
      if (u[k]! <= BAND || u[k]! >= 1 - BAND || v[k]! <= BAND || v[k]! >= 1 - BAND) continue;
      mask[k] = 1;
      const cx = x + 0.5,
        cy = y + 0.5;
      lighterDown[k] = shade(cx + top.nx * AROUND, cy + top.ny * AROUND) > shade(cx - top.nx * AROUND, cy - top.ny * AROUND) ? 1 : 0;
      lighterAcross[k] = shade(cx + left.nx * AROUND, cy + left.ny * AROUND) > shade(cx - left.nx * AROUND, cy - left.ny * AROUND) ? 1 : 0;
    }
  }
  const crossings: Crossing[] = [];
  for (const g of components({ width: bw, height: bh, data: mask }, 10)) {
    let [u0, u1, v0, v1] = [1, 0, 1, 0];
    for (const k of g.pixels) {
      ((u0 = Math.min(u0, u[k]!)), (u1 = Math.max(u1, u[k]!)));
      ((v0 = Math.min(v0, v[k]!)), (v1 = Math.max(v1, v[k]!)));
    }
    const share = (flags: Uint8Array) => g.pixels.reduce((n, k) => n + flags[k]!, 0) / g.pixels.length;
    const mean = (at: Float32Array) => g.pixels.reduce((n, k) => n + at[k]!, 0) / g.pixels.length;
    if ((u0 <= REACH || u1 >= 1 - REACH) && u1 - u0 >= HALF)
      crossings.push({ across: true, at: mean(v), lighterAfter: share(lighterDown) });
    if ((v0 <= REACH || v1 >= 1 - REACH) && v1 - v0 >= HALF)
      crossings.push({ across: false, at: mean(u), lighterAfter: share(lighterAcross) });
  }
  const oneWay = (c: Crossing) => c.lighterAfter <= 0.25 || c.lighterAfter >= 0.75;
  if (crossings.some((c) => !oneWay(c))) return true;
  return crossings.some((a) =>
    crossings.some(
      (b) => a !== b && a.across === b.across && Math.abs(a.at - b.at) <= PAIR_GAP && a.lighterAfter >= 0.75 !== b.lighterAfter >= 0.75,
    ),
  );
}
