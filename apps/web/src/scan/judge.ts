// The checks every outline must pass to count as the page, or as a page cut off by the photo's edge (plan 2, D11;
// Task 7). The plan's starting values (size, corner angles, support, the photo's edge) were kept after measuring on the
// synthetic photos (testCorpus.ts); the checks the plan did not have were added after measuring, each with its reason.
import type { EdgeMap } from './edges.ts';
import type { Corners, Point } from './geometry.ts';
import type { GrayImage } from './image.ts';
import { dividesInTwo } from './divider.ts';
import { quadArea } from './outline.ts';
import { segmentEvidence, type Band } from './sides.ts';

/** The page must cover at least this share of the photo (the screen asks people to fill the photo with the page). */
export const MIN_AREA_SHARE = 0.15;
/** Every corner's angle must lie between these (degrees): a page seen at a slant is still roughly rectangular. */
const MIN_ANGLE = 45;
const MAX_ANGLE = 135;
/** Each side must lie on a real edge for at least this share of its length. */
const MIN_SUPPORT = 0.6;
/** A corner this close to the photo's edge (a share of its width or height) means the page may go beyond it. */
const BORDER_SHARE = 0.01;
/** A side with fewer of its points counted than this share runs along the photo's edge, and is left out. */
const MIN_COUNTED = 0.2;
/** Sides shorter than this share of the photo's diagonal (a rounded corner of a cut-off outline) are left out. */
const MIN_SIDE = 0.03;

/** An outline that passed: a page (with its corners), or a page cut off by the photo (no corners to give). */
export type Judged = { corners: Corners; score: number; cutOff: false } | { corners: null; score: number; cutOff: true };

const bandOf = (map: EdgeMap): Band => ({ x: map.width * BORDER_SHARE, y: map.height * BORDER_SHARE });
const nearBorder = (p: Point, map: EdgeMap) =>
  p.x <= map.width * BORDER_SHARE ||
  p.y <= map.height * BORDER_SHARE ||
  p.x >= map.width * (1 - BORDER_SHARE) ||
  p.y >= map.height * (1 - BORDER_SHARE);

/** The angle at `at` between the sides to `prev` and `next`, in degrees. */
function angleAt(prev: Point, at: Point, next: Point): number {
  const ax = prev.x - at.x,
    ay = prev.y - at.y,
    bx = next.x - at.x,
    by = next.y - at.y;
  return (Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by))))) * 180) / Math.PI;
}

/** Clockwise on the screen and convex: every turn from one side to the next is to the right. */
function convexClockwise(ring: Point[]): boolean {
  return ring.every((at, i) => {
    const prev = ring[(i + ring.length - 1) % ring.length]!,
      next = ring[(i + 1) % ring.length]!;
    return (at.x - prev.x) * (next.y - at.y) - (at.y - prev.y) * (next.x - at.x) > 0;
  });
}

/**
 * Each side must separate two different shades by at least this many grey levels (typically, along its edge): paper
 * and table. A line printed on the page (the box round an invoice's table, say) has paper on both sides, so it is never
 * a page's side.
 */
const MIN_STEP = 8;
/**
 * And no side's step may be weaker than this share of the strongest side's. Measured on the synthetic photos: a letter
 * folded in three has a fold right across it, a small change in shade, which with the page's own sides made an
 * outline round one panel of the letter. Light falling off across the photo, or a shadow over one side, still leaves
 * the weakest side about half as strong as the strongest.
 */
const STEP_BALANCE = 0.25;

/**
 * Checks the sides of an outline: those with enough points counted (the rest run along the photo's edge) must each
 * lie on a real edge, and every corner between two such sides must be square-ish. Gives the weakest side's support
 * and each counted side's shade step (when `gray` is given), or null when a check fails or fewer than `minSides`
 * sides were counted.
 */
function checkSides(ring: Point[], map: EdgeMap, minSides: number, gray?: GrayImage): { weakest: number; steps: number[] } | null {
  const counted: boolean[] = [];
  const steps: number[] = [];
  let weakest = 1;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!,
      b = ring[(i + 1) % ring.length]!;
    const e = segmentEvidence(a, b, map, bandOf(map), gray);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    counted.push(len >= MIN_SIDE * Math.hypot(map.width, map.height) && e.counted >= MIN_COUNTED * len);
    if (!counted[i]) continue;
    weakest = Math.min(weakest, e.hits / e.counted);
    steps.push(e.step);
  }
  if (counted.filter(Boolean).length < minSides || weakest < MIN_SUPPORT) return null;
  for (let i = 0; i < ring.length; i++) {
    const before = (i + ring.length - 1) % ring.length;
    if (!counted[before] || !counted[i]) continue;
    const angle = angleAt(ring[before]!, ring[i]!, ring[(i + 1) % ring.length]!);
    if (angle < MIN_ANGLE || angle > MAX_ANGLE) return null;
  }
  return { weakest, steps };
}

/**
 * A four-cornered outline. Inside the photo: convex, square-ish corners, at least 15 per cent of the photo, every side
 * on an edge with a different shade either side (in `gray`, the working copy as given), and not two pages in one; its
 * score is its share of the photo times its weakest side's support. With a corner at the photo's edge, it is a page
 * cut off by the photo when its other sides pass.
 */
export function judgeQuad(q: Corners, map: EdgeMap, gray: GrayImage): Judged | null {
  const ring = [q.tl, q.tr, q.br, q.bl];
  if (!convexClockwise(ring)) return null;
  const share = quadArea(ring) / (map.width * map.height);
  if (share < MIN_AREA_SHARE) return null;
  const cutOff = ring.some((p) => nearBorder(p, map));
  const sides = checkSides(ring, map, cutOff ? 3 : 4, gray);
  if (!sides) return null;
  const score = share * sides.weakest;
  if (cutOff) return { corners: null, score, cutOff };
  const weakestStep = Math.min(...sides.steps);
  if (weakestStep < MIN_STEP || weakestStep < STEP_BALANCE * Math.max(...sides.steps)) return null;
  return dividesInTwo(q, map, gray) ? null : { corners: q, score, cutOff };
}

/**
 * The outline with each point dropped that lies within 2 pixels of the line through its neighbours, nearest first.
 * (Not more: the corner where a page leaves the photo can be only a few pixels out of line.)
 */
function simplify(hull: Point[]): Point[] {
  const ring = [...hull];
  for (;;) {
    let drop = -1,
      closest = 2;
    for (let i = 0; i < ring.length && ring.length > 3; i++) {
      const prev = ring[(i + ring.length - 1) % ring.length]!,
        at = ring[i]!,
        next = ring[(i + 1) % ring.length]!;
      const len = Math.hypot(next.x - prev.x, next.y - prev.y);
      const off = Math.abs((at.x - prev.x) * (next.y - prev.y) - (at.y - prev.y) * (next.x - prev.x)) / len;
      if (off <= closest) [closest, drop] = [off, i];
    }
    if (drop < 0) return ring;
    ring.splice(drop, 1);
  }
}

/**
 * The outline of the visible part of a page that goes beyond the photo: any number of corners, at least one of them at
 * the photo's edge, at least 15 per cent of the photo, and every side not along the photo's edge on a real edge.
 */
export function judgeCutOff(hull: Point[], map: EdgeMap): Judged | null {
  const ring = simplify(hull);
  if (!ring.some((p) => nearBorder(p, map))) return null;
  const share = quadArea(ring) / (map.width * map.height);
  if (share < MIN_AREA_SHARE) return null;
  const sides = checkSides(ring, map, 3);
  return sides && { corners: null, score: share * sides.weakest, cutOff: true };
}
