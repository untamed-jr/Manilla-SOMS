// Finding the page in a photo (plan 2, D11 and D12; Task 7). Works on the small grey working copy; holds no state, so
// the live camera of a later plan can call it on every frame. When nothing looks enough like a page, it says so
// rather than guess: the person then sees "Use the whole photo" or "Retake", and no part of the page is cut off.
import { canny, dilate3, gaussianBlur5, open, type EdgeMap, type Mask } from './edges.ts';
import type { Corners, Point } from './geometry.ts';
import { toPhotoCorners, toWorkingGray, type GrayImage, type RgbaImage } from './image.ts';
import { judgeCutOff, judgeQuad, MIN_AREA_SHARE, type Judged } from './judge.ts';
import { bestQuad, components, convexHull, quadArea, type Group } from './outline.ts';
import { fitSides } from './sides.ts';

/**
 * The page's corners, and how sure the finder is: `score` is the page's share of the photo times the share of its
 * weakest side that lies on an edge (0 to 1; a page filling half the photo with clean edges scores about 0.5). Every
 * corner is at least 1 per cent of the photo's width or height inside its edges.
 */
export type PageFound = { corners: Corners; score: number };
/** `cut-off`: the page seems to go outside the photo. `not-found`: nothing looked enough like a page. */
export type PageNotFound = { corners: null; hint: 'not-found' | 'cut-off' };

/** Bright specks and threads up to this many pixels wide are removed before the bright area is looked for. */
const OPEN_RADIUS = 2;

/** The pixels on the outside of a group: the first and last in each of its rows, at their centres. */
function rowEnds(group: Group, w: number): Point[] {
  const rows = group.maxY - group.minY + 1;
  const first = new Int32Array(rows).fill(w);
  const last = new Int32Array(rows).fill(-1);
  for (const i of group.pixels) {
    const x = i % w,
      r = (i - x) / w - group.minY;
    if (x < first[r]!) first[r] = x;
    if (x > last[r]!) last[r] = x;
  }
  const out: Point[] = [];
  for (let r = 0; r < rows; r++) {
    if (last[r]! < 0) continue;
    out.push({ x: first[r]! + 0.5, y: group.minY + r + 0.5 }, { x: last[r]! + 0.5, y: group.minY + r + 0.5 });
  }
  return out;
}

/** Otsu's threshold: the grey level that best splits the picture into a darker and a lighter part. */
function otsu(gray: GrayImage): number {
  const hist = new Float64Array(256);
  for (const v of gray.data) hist[v] = hist[v]! + 1;
  const total = gray.data.length;
  let sumAll = 0;
  for (let v = 0; v < 256; v++) sumAll += v * hist[v]!;
  let best = 0,
    bestBetween = -1,
    below = 0,
    sumBelow = 0;
  for (let t = 0; t < 256; t++) {
    below += hist[t]!;
    sumBelow += t * hist[t]!;
    const above = total - below;
    if (below === 0 || above === 0) continue;
    const between = below * above * (sumBelow / below - (sumAll - sumBelow) / above) ** 2;
    if (between > bestBetween) [bestBetween, best] = [between, t];
  }
  return best;
}

/**
 * The areas the edges close in around the middle of the photo, where the page usually is: everything reached from a
 * few points near the middle without crossing an edge. Text makes islands inside the page, and however busy the table
 * is, the page's own outline is the wall. (Not in the plan's first version: measured on the synthetic photos, it finds
 * pages on busy cloth whose outline joins the cloth's own edges.)
 */
function middleAreas(walls: Mask): Group[] {
  const { width: w, height: h, data } = walls;
  const inside = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) inside[i] = data[i] ? 0 : 1;
  const filled = new Uint8Array(w * h);
  const groups: Group[] = [];
  for (const [fx, fy] of [
    [0.5, 0.5],
    [0.4, 0.4],
    [0.6, 0.4],
    [0.4, 0.6],
    [0.6, 0.6],
  ] as const) {
    const seed = Math.floor(fy * h) * w + Math.floor(fx * w);
    if (!inside[seed] || filled[seed]) continue;
    const group = components({ width: w, height: h, data: inside }, 1, seed, filled)[0];
    if (group) groups.push(group);
  }
  return groups;
}

/** Outlines to try (as convex hulls): one per large group of edge pixels, around the largest bright area, and around
 * the areas the edges close in near the middle. */
function candidates(blurred: GrayImage, map: EdgeMap): Point[][] {
  const { width: w, height: h } = map;
  // A group whose box is smaller than the smallest page allowed cannot hold one.
  const large = (g: Group) => (g.maxX - g.minX + 1) * (g.maxY - g.minY + 1) >= MIN_AREA_SHARE * w * h;
  const walls = dilate3({ width: w, height: h, data: map.edges });
  const hulls = [...components(walls, 20), ...middleAreas(walls)].filter(large).map((g) => convexHull(rowEnds(g, w)));
  // Paper is almost always lighter than the table: the largest bright area, once specks and threads are removed.
  const t = otsu(blurred);
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = blurred.data[i]! > t ? 1 : 0;
  const groups = components(open({ width: w, height: h, data: mask }, OPEN_RADIUS), 1);
  const largest = groups.reduce<Group | null>((a, b) => (!a || b.pixels.length > a.pixels.length ? b : a), null);
  if (largest && large(largest)) hulls.push(convexHull(rowEnds(largest, w)));
  return hulls;
}

/** An outline inside another one this much smaller than it is a different outline, not the same page found twice. */
const SAME_PAGE_AREA = 0.85;

/** Every corner of `inner` inside `outer` (or within 2 pixels of it). */
function inside(inner: Corners, outer: Corners): boolean {
  const ring = [outer.tl, outer.tr, outer.br, outer.bl];
  return [inner.tl, inner.tr, inner.br, inner.bl].every((p) =>
    ring.every((a, i) => {
      const b = ring[(i + 1) % 4]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      // The outline runs clockwise on the screen, so its inside is to the right of each side.
      return ((p.x - a.x) * -(b.y - a.y) + (p.y - a.y) * (b.x - a.x)) / len >= -2;
    }),
  );
}

/** Finds the page on the grey working copy. Corners are in the working copy's coordinates. */
export function findPage(gray: GrayImage): PageFound | PageNotFound {
  const blurred = gaussianBlur5(gray);
  const map = canny(blurred);
  const passed: Judged[] = [];
  for (const hull of candidates(blurred, map)) {
    const quad = bestQuad(hull);
    // The side fit is more accurate; the outline as found is the fallback when the fit no longer passes.
    const judged = quad ? (judgeQuad(fitSides(quad, map), map, gray) ?? judgeQuad(quad, map, gray)) : null;
    for (const j of [judged, judgeCutOff(hull, map)]) if (j) passed.push(j);
  }
  if (passed.length === 0) return { corners: null, hint: 'not-found' };
  const best = passed.reduce((a, b) => (b.score > a.score ? b : a));
  if (best.cutOff) return { corners: null, hint: 'cut-off' };
  // One page outline clearly inside another (a page on a clipboard, a folder or a tray, or one of two pages inside an
  // outline round both): either could be the page, so it is not guessed. (A box printed on a page is never an outline:
  // it has paper on both sides, see judge.ts.)
  const pages = passed.filter((j): j is Judged & { cutOff: false } => !j.cutOff);
  const area = (c: Corners) => quadArea([c.tl, c.tr, c.br, c.bl]);
  for (const a of pages) {
    for (const b of pages) {
      if (a !== b && inside(b.corners, a.corners) && area(b.corners) < SAME_PAGE_AREA * area(a.corners))
        return { corners: null, hint: 'not-found' };
    }
  }
  return { corners: best.corners, score: best.score };
}

/**
 * Finds the page in an upright photo (an `ImageData`): on its small grey working copy, with the corners given back in
 * the photo's own pixels (continuous: (0, 0) is the photo's top-left corner, (width, height) its bottom-right one).
 */
export function findPageInPhoto(photo: RgbaImage): PageFound | PageNotFound {
  const { gray, scale } = toWorkingGray(photo);
  const found = findPage(gray);
  return found.corners ? { corners: toPhotoCorners(found.corners, scale), score: found.score } : found;
}
