// How well an outline's sides lie on real edges, and the final fit of each side to its edge (plan 2, D11; Task 7).
// Pure functions on the Canny result.
import { sectorOf, STEP_X, STEP_Y, type EdgeMap } from './edges.ts';
import type { Corners, Point } from './geometry.ts';
import type { GrayImage } from './image.ts';
import { sidesOf } from './outline.ts';

/** An edge counts for a side when its direction is within 30 degrees of the side's own (256 steps per half turn). */
const ANGLE_TOLERANCE = Math.round((30 / 180) * 256);
/**
 * How far a side's edge may bow out from the straight side at its middle, as a share of the side's length: a curled
 * page (the plan's case is 2 per cent). At the corners the edge must still be within 2 pixels, so the corners are
 * pinned; in between, the edge is followed as it bends, a pixel at a time, never further out than this.
 */
const BOW_ALLOWANCE = 0.03;
/**
 * How far it may bow in. A page's edge that curls up towards the camera looks bowed out; measured on the synthetic
 * photos, two pages that touch make an outline whose sides dip in where the pages meet, which an inward allowance of
 * 3 per cent accepted as one page. So inward only a little is allowed, for the camera lens; a page bowed in further
 * is not found rather than risk an outline round two pages.
 */
const INWARD_BOW_ALLOWANCE = 0.005;

/** The direction, as stored in `EdgeMap`, in which the brightness changes across a side from a to b. */
function normalDirection(a: Point, b: Point): number {
  let angle = Math.atan2(b.x - a.x, -(b.y - a.y));
  if (angle < 0) angle += Math.PI;
  return Math.round((angle / Math.PI) * 256) & 255;
}

function alongSide(direction: number, normal: number): boolean {
  const d = Math.abs(direction - normal) & 255;
  return Math.min(d, 256 - d) <= ANGLE_TOLERANCE;
}

/** Points within `band` pixels across (x) or down (y) of the photo's edge are not counted along a side. */
export type Band = { x: number; y: number };

/** How far either side of an edge its two shades are compared (pixels): past the edge's own blur, and past a line
 * printed on the paper up to 4 pixels thick. */
const STEP_OFFSET = 6;

/**
 * What lies along a side: how many of its points were looked at (`counted`), at how many an edge running along the
 * side was found (`hits`), and, when `gray` is given, `step`: the typical difference in shade between just inside and
 * just outside that edge, where it was found (the median, so text near a side does not count). Points within `band`
 * of the photo's edge are not counted: the photo's own edge has no edge pixels to lie on.
 */
export type Evidence = { hits: number; counted: number; step: number };

/** The median of some numbers (0 for none). */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((p, q) => p - q);
  return sorted[sorted.length >> 1]!;
}

/** `Evidence` for the side from a to b (an outline running clockwise on the screen, so its inside is to the right). */
export function segmentEvidence(a: Point, b: Point, map: EdgeMap, band: Band = { x: 0, y: 0 }, gray?: GrayImage): Evidence {
  const { width: w, height: h, edges, direction } = map;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.max(2, Math.ceil(len));
  const nx = -(b.y - a.y) / len,
    ny = (b.x - a.x) / len;
  const normal = normalDirection(a, b);
  /** The offset across the side of an edge pixel running along it, in the 3 by 3 pixels at (px, py) + d n, if any. */
  const edgeAt = (px: number, py: number, d: number): number | null => {
    const cx = Math.floor(px + d * nx),
      cy = Math.floor(py + d * ny);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = cx + dx,
          y = cy + dy;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = y * w + x;
        if (edges[i] && alongSide(direction[i]!, normal)) return (x + 0.5 - px) * nx + (y + 0.5 - py) * ny;
      }
    }
    return null;
  };
  let hits = 0,
    counted = 0,
    offset = 0;
  const steps: number[] = [];
  for (let k = 0; k < n; k++) {
    const t = (k + 0.5) / n;
    const px = a.x + (b.x - a.x) * t,
      py = a.y + (b.y - a.y) * t;
    if (px < band.x || py < band.y || px > w - band.x || py > h - band.y) continue;
    counted++;
    // Outlines run clockwise on the screen, so a positive offset is into the outline and a negative one out of it.
    const bow = len * 4 * t * (1 - t);
    offset = Math.max(-BOW_ALLOWANCE * bow, Math.min(INWARD_BOW_ALLOWANCE * bow, offset));
    // Where the edge was last seen first, then a pixel either side: the edge may drift slowly, never jump.
    const seen = edgeAt(px, py, offset) ?? edgeAt(px, py, offset - 1) ?? edgeAt(px, py, offset + 1);
    if (seen === null) continue;
    hits++;
    offset = seen;
    if (gray) {
      const inside = shadeAt(gray, px + nx * (seen + STEP_OFFSET), py + ny * (seen + STEP_OFFSET));
      const outside = shadeAt(gray, px + nx * (seen - STEP_OFFSET), py + ny * (seen - STEP_OFFSET));
      if (inside !== null && outside !== null) steps.push(inside - outside);
    }
  }
  return { hits, counted, step: Math.abs(median(steps)) };
}

/** The grey level of the pixel at (x, y), or null beyond the picture. */
function shadeAt(gray: GrayImage, x: number, y: number): number | null {
  const ix = Math.floor(x),
    iy = Math.floor(y);
  return ix < 0 || iy < 0 || ix >= gray.width || iy >= gray.height ? null : gray.data[iy * gray.width + ix]!;
}

/** `segmentEvidence` for each side of an outline: top, right, bottom, left. */
export function sideEvidence(q: Corners, map: EdgeMap, band?: Band, gray?: GrayImage): Evidence[] {
  return sidesOf(q).map(([a, b]) => segmentEvidence(a, b, map, band, gray));
}

/** For each side (top, right, bottom, left): the share of points along it that lie on an edge running along it. */
export function edgeSupport(q: Corners, map: EdgeMap): [number, number, number, number] {
  return sideEvidence(q, map).map((e) => (e.counted ? e.hits / e.counted : 0)) as [number, number, number, number];
}

type Line = { p: Point; u: Point };

/** The edge points near a side, each placed where the change peaks between pixel centres (a parabola through 3). */
function edgePointsNear(a: Point, b: Point, map: EdgeMap, reach: number): Point[] {
  const { width: w, height: h, edges, magnitude, direction } = map;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const ux = (b.x - a.x) / len,
    uy = (b.y - a.y) / len;
  const normal = normalDirection(a, b);
  const x0 = Math.max(1, Math.floor(Math.min(a.x, b.x) - reach)),
    x1 = Math.min(w - 2, Math.ceil(Math.max(a.x, b.x) + reach));
  const y0 = Math.max(1, Math.floor(Math.min(a.y, b.y) - reach)),
    y1 = Math.min(h - 2, Math.ceil(Math.max(a.y, b.y) + reach));
  const out: Point[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * w + x;
      if (!edges[i] || !alongSide(direction[i]!, normal)) continue;
      const s = sectorOf(direction[i]!);
      const step = STEP_Y[s] * w + STEP_X[s];
      const m0 = magnitude[i]!,
        before = magnitude[i - step]!,
        after = magnitude[i + step]!;
      const curve = before - 2 * m0 + after;
      const off = curve < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (before - after)) / curve)) : 0;
      const p = { x: x + 0.5 + off * STEP_X[s], y: y + 0.5 + off * STEP_Y[s] };
      const t = ((p.x - a.x) * ux + (p.y - a.y) * uy) / len;
      // The ends of a side are left out: there the edge turns the corner.
      if (t > 0.05 && t < 0.95 && Math.abs((p.x - a.x) * -uy + (p.y - a.y) * ux) <= reach) out.push(p);
    }
  }
  return out;
}

/** The straight line closest to the points (least squares, measured square to the line). */
function fitLine(points: Point[]): Line {
  let mx = 0,
    my = 0;
  for (const p of points) ((mx += p.x), (my += p.y));
  mx /= points.length;
  my /= points.length;
  let sxx = 0,
    sxy = 0,
    syy = 0;
  for (const p of points) {
    const dx = p.x - mx,
      dy = p.y - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { p: { x: mx, y: my }, u: { x: Math.cos(angle), y: Math.sin(angle) } };
}

function meet(l1: Line, l2: Line): Point | null {
  const det = l1.u.x * l2.u.y - l1.u.y * l2.u.x;
  if (Math.abs(det) < 1e-6) return null;
  const t = ((l2.p.x - l1.p.x) * l2.u.y - (l2.p.y - l1.p.y) * l2.u.x) / det;
  return { x: l1.p.x + l1.u.x * t, y: l1.p.y + l1.u.y * t };
}

/** Edge points along a side needed to refit it: a third of its length, and at least 8. */
const MIN_FIT_SHARE = 1 / 3;
/**
 * How close to the line, in pixels, the points used for each successive fit must be. The plan started at 3 pixels:
 * measured on the synthetic photos, the corners of an outline taken from the edge pixels' hull sit up to 4 pixels
 * inside the page's rounded corners, so a side can start 4 pixels off its edge at one end. Starting wider and
 * narrowing in finds the edge from there, and the last fits use only the points right on it.
 */
const FIT_REACH = [6, 3, 1.5, 1];

/**
 * Each side refitted as the straight line through the edge points near it (least squares, closing in as `FIT_REACH`
 * says), and each corner where neighbouring lines meet. A side with too few edge points near it keeps its line (or
 * its last good fit), and a corner whose lines do not meet keeps its place.
 */
export function fitSides(q: Corners, map: EdgeMap): Corners {
  const lines = sidesOf(q).map(([a, b]): Line => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    let line: Line = { p: a, u: { x: (b.x - a.x) / len, y: (b.y - a.y) / len } };
    const points = edgePointsNear(a, b, map, FIT_REACH[0]!);
    const enough = Math.max(8, len * MIN_FIT_SHARE);
    for (const reach of FIT_REACH) {
      const l = line;
      const near = points.filter((p) => Math.abs((p.x - l.p.x) * -l.u.y + (p.y - l.p.y) * l.u.x) <= reach);
      if (near.length < enough) break;
      line = fitLine(near);
    }
    return line;
  });
  const corner = (i: number, fallback: Point) => meet(lines[(i + 3) % 4]!, lines[i]!) ?? fallback;
  return { tl: corner(0, q.tl), tr: corner(1, q.tr), br: corner(2, q.br), bl: corner(3, q.bl) };
}
