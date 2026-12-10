// A corpus of synthetic phone photos for measuring the page finder (tests and scripts/measure-page-finder.ts only;
// never imported by the app). Each scenario draws a random scene from a seed, so the true corners are known, then the
// photo goes through JPEG as a phone saves it and through the whole finder, small copy included.
import type { Corners, Point } from './geometry.ts';
import { findPageInPhoto } from './findPage.ts';
import { cornerError, drawScene, pageCorners, seeded, throughJpeg, type Rgb, type SceneOptions } from './testImages.ts';

/** What the finder should do: find the page, find one of two pages, say it is cut off, or find nothing. */
export type Expect = 'page' | 'one-of-two' | 'cut-off' | 'nothing';
export type Scenario = { name: string; expect: Expect; scene: (rng: () => number, width: number, height: number) => SceneOptions };

const between = (rng: () => number, lo: number, hi: number) => lo + (hi - lo) * rng();
const pick = <T>(rng: () => number, list: readonly T[]): T => list[Math.floor(rng() * list.length)]!;
const grey = (v: number): Rgb => [v, v, v];

/** A random page: its share of the photo, its proportions (long side over short), turned and slanted a little. */
export function randomPage(
  rng: () => number,
  width: number,
  height: number,
  o: { area?: [number, number]; aspect?: [number, number]; turn?: number; skew?: number; margin?: number } = {},
): Corners {
  const [a0, a1] = o.area ?? [0.2, 0.75];
  const [r0, r1] = o.aspect ?? [1.25, 1.45];
  const margin = (o.margin ?? 0.02) * Math.min(width, height);
  for (let attempt = 0; ; attempt++) {
    const area = between(rng, a0, a1) * width * height * Math.pow(0.95, attempt);
    const aspect = between(rng, r0, r1);
    const short = Math.sqrt(area / aspect);
    // Pages are usually held the same way round as the photo.
    const upright = height >= width === rng() < 0.85;
    const [w, h] = upright ? [short, short * aspect] : [short * aspect, short];
    const skewBy = (o.skew ?? 0.06) * short;
    const skew = Object.fromEntries(
      (['tl', 'tr', 'br', 'bl'] as const).map((k) => [k, { x: between(rng, -1, 1) * skewBy, y: between(rng, -1, 1) * skewBy }]),
    );
    const c0 = pageCorners(0, 0, w, h, between(rng, -1, 1) * (o.turn ?? 20), skew);
    const pts = [c0.tl, c0.tr, c0.br, c0.bl];
    const minX = Math.min(...pts.map((p) => p.x)),
      maxX = Math.max(...pts.map((p) => p.x));
    const minY = Math.min(...pts.map((p) => p.y)),
      maxY = Math.max(...pts.map((p) => p.y));
    if (maxX - minX > width - 2 * margin || maxY - minY > height - 2 * margin) continue;
    const dx = between(rng, margin - minX, width - margin - maxX);
    const dy = between(rng, margin - minY, height - margin - maxY);
    const move = (p: Point) => ({ x: p.x + dx, y: p.y + dy });
    return { tl: move(c0.tl), tr: move(c0.tr), br: move(c0.br), bl: move(c0.bl) };
  }
}

const paper = (rng: () => number): Rgb => {
  const v = between(rng, 215, 248);
  return [v, v - between(rng, 0, 6), v - between(rng, 0, 14)]; // white to cream
};
const darkTable = (rng: () => number): SceneOptions['background'] =>
  rng() < 0.5 ? grey(between(rng, 35, 95)) : ([between(rng, 50, 110), between(rng, 35, 80), between(rng, 25, 60)] as Rgb);
const wood = (rng: () => number): SceneOptions['background'] => ({ kind: 'wood', seed: Math.floor(rng() * 1e9) });
const text = (rng: () => number, ink?: number): NonNullable<SceneOptions['text']> => ({
  seed: Math.floor(rng() * 1e9),
  rules: rng() < 0.5,
  ink: ink ?? between(rng, 20, 70),
});
const grain = (rng: () => number, lo = 1.5, hi = 5): SceneOptions['noise'] => ({
  seed: Math.floor(rng() * 1e9),
  sigma: between(rng, lo, hi),
});
const midpoint = (c: Corners, side: number): Point => {
  const ring = [c.tl, c.tr, c.br, c.bl];
  const a = ring[side]!,
    b = ring[(side + 1) % 4]!;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};
const centre = (c: Corners): Point => ({ x: (c.tl.x + c.tr.x + c.br.x + c.bl.x) / 4, y: (c.tl.y + c.tr.y + c.br.y + c.bl.y) / 4 });

/** The ordinary page on a table, for scenarios to change. */
const basic = (rng: () => number, w: number, h: number): SceneOptions => ({
  width: w,
  height: h,
  corners: randomPage(rng, w, h),
  background: darkTable(rng),
  page: paper(rng),
  text: text(rng),
  blur: between(rng, 0.3, 1.6),
  noise: grain(rng),
});

export const SCENARIOS: Scenario[] = [
  { name: 'white page, dark plain table', expect: 'page', scene: basic },
  { name: 'white page, wooden table', expect: 'page', scene: (rng, w, h) => ({ ...basic(rng, w, h), background: wood(rng) }) },
  {
    name: 'light falling off across the photo',
    expect: 'page',
    scene: (rng, w, h) => ({ ...basic(rng, w, h), shading: { from: 1, to: between(rng, 0.45, 0.7), angleDeg: between(rng, 0, 360) } }),
  },
  {
    name: 'shadow of the phone across the page',
    expect: 'page',
    scene: (rng, w, h) => {
      const s = basic(rng, w, h);
      return {
        ...s,
        shadow: {
          through: centre(s.corners!),
          angleDeg: between(rng, 0, 360),
          darkness: between(rng, 0.2, 0.45),
          softness: between(rng, 2, 15),
        },
      };
    },
  },
  {
    name: 'glare across one edge',
    expect: 'page',
    scene: (rng, w, h) => {
      const s = basic(rng, w, h);
      const at = midpoint(s.corners!, Math.floor(rng() * 4));
      const r = between(rng, 0.05, 0.15) * Math.min(w, h);
      return { ...s, glare: { x: at.x, y: at.y, rx: r * between(rng, 0.7, 1.5), ry: r, strength: between(rng, 0.6, 1) } };
    },
  },
  {
    name: 'curled page (one side bowed 1 to 3 per cent)',
    expect: 'page',
    scene: (rng, w, h) => ({
      ...basic(rng, w, h),
      bow: between(rng, 0.01, 0.03) * (rng() < 0.7 ? 1 : -1),
      bowSide: pick(rng, ['top', 'right', 'bottom', 'left'] as const),
    }),
  },
  {
    name: 'hand holding one edge',
    expect: 'page',
    scene: (rng, w, h) => {
      const s = basic(rng, w, h);
      const side = Math.floor(rng() * 4);
      const mid = midpoint(s.corners!, side);
      const c = centre(s.corners!);
      const size = between(rng, 0.12, 0.2) * Math.min(w, h);
      const ux = (mid.x - c.x) / Math.hypot(mid.x - c.x, mid.y - c.y),
        uy = (mid.y - c.y) / Math.hypot(mid.x - c.x, mid.y - c.y);
      const reach = between(rng, 0.2, 0.5) * size;
      return {
        ...s,
        hand: {
          at: { x: mid.x + ux * size * 0.7, y: mid.y + uy * size * 0.7 },
          towards: { x: mid.x - ux * reach, y: mid.y - uy * reach },
          size,
        },
      };
    },
  },
  {
    name: 'grey page with black print',
    expect: 'page',
    scene: (rng, w, h) => ({
      ...basic(rng, w, h),
      page: grey(between(rng, 140, 185)),
      background: grey(between(rng, 30, 70)),
      text: text(rng, between(rng, 0, 30)),
    }),
  },
  {
    name: 'thermal receipt on a lighter table (20 to 40 levels)',
    expect: 'page',
    scene: (rng, w, h) => {
      const p = between(rng, 228, 245);
      return {
        ...basic(rng, w, h),
        corners: randomPage(rng, w, h, { area: [0.16, 0.35], aspect: [2.5, 4], turn: 15 }),
        page: grey(p),
        background: grey(p - between(rng, 20, 40)),
        text: text(rng, between(rng, 90, 150)),
      };
    },
  },
  {
    name: 'busy patterned cloth',
    expect: 'page',
    scene: (rng, w, h) => ({ ...basic(rng, w, h), background: { kind: 'cloth', seed: Math.floor(rng() * 1e9) } }),
  },
  {
    name: 'white page on a light desk (12 to 30 levels)',
    expect: 'page',
    scene: (rng, w, h) => {
      const p = between(rng, 232, 248);
      return {
        ...basic(rng, w, h),
        page: grey(p),
        background: { kind: 'desk', seed: Math.floor(rng() * 1e9), level: p - between(rng, 12, 30) },
      };
    },
  },
  {
    name: 'invoice with a printed box round its table',
    expect: 'page',
    scene: (rng, w, h) => ({ ...basic(rng, w, h), text: { ...text(rng), box: true } }),
  },
  {
    name: 'letter folded in three (creases across the page)',
    expect: 'page',
    scene: (rng, w, h) => ({ ...basic(rng, w, h), creases: { at: [1 / 3, 2 / 3], shade: between(rng, 0.03, 0.12) } }),
  },
  {
    name: 'page on a clipboard (found right, or not found)',
    expect: 'page',
    scene: (rng, w, h) => {
      const s = basic(rng, w, h);
      const page = randomPage(rng, w, h, { area: [0.25, 0.5] });
      const c = centre(page);
      const k = between(rng, 1.1, 1.3);
      const grow = (p: Point) => ({ x: c.x + (p.x - c.x) * k, y: c.y + (p.y - c.y) * k });
      const v = between(rng, 110, 190);
      return {
        ...s,
        corners: page,
        secondPage: { tl: grow(page.tl), tr: grow(page.tr), br: grow(page.br), bl: grow(page.bl) },
        secondPageColour: [v, v * 0.85, v * 0.65],
      };
    },
  },
  {
    name: 'two pages side by side',
    expect: 'one-of-two',
    scene: (rng, w, h) => {
      const across = w >= h;
      const gap = between(rng, 0.02, 0.08);
      const half = (first: boolean) => {
        const span = (1 - 3 * 0.03 - gap) / 2;
        const c = 0.03 + (first ? span / 2 : span * 1.5 + gap);
        const along = between(rng, 0.7, 0.92);
        const [cx, cy, pw, ph] = across ? [c * w, h / 2, span * w, along * h] : [w / 2, c * h, along * w, span * h];
        return pageCorners(cx + between(rng, -0.01, 0.01) * w, cy, pw, ph, between(rng, -4, 4));
      };
      return { ...basic(rng, w, h), corners: half(true), secondPage: half(false), secondPageColour: paper(rng) };
    },
  },
  {
    name: 'a page partly outside the photo',
    expect: 'cut-off',
    scene: (rng, w, h) => {
      const s = basic(rng, w, h);
      const c = randomPage(rng, w, h, { area: [0.3, 0.6] });
      // Moved towards one edge until 2 to 15 per cent of its width or height is outside the photo.
      const pts = [c.tl, c.tr, c.br, c.bl];
      const way = Math.floor(rng() * 4);
      const out = between(rng, 0.02, 0.15);
      const [minX, maxX] = [Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.x))];
      const [minY, maxY] = [Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.y))];
      const dx = way === 0 ? -minX - out * (maxX - minX) : way === 1 ? w - maxX + out * (maxX - minX) : 0;
      const dy = way === 2 ? -minY - out * (maxY - minY) : way === 3 ? h - maxY + out * (maxY - minY) : 0;
      const move = (p: Point) => ({ x: p.x + dx, y: p.y + dy });
      return { ...s, corners: { tl: move(c.tl), tr: move(c.tr), br: move(c.br), bl: move(c.bl) } };
    },
  },
  {
    name: 'no page: an empty table, desk or cloth',
    expect: 'nothing',
    scene: (rng, w, h) => ({
      ...basic(rng, w, h),
      corners: null,
      background: pick(rng, [
        darkTable(rng),
        wood(rng),
        { kind: 'cloth', seed: Math.floor(rng() * 1e9) },
        { kind: 'desk', seed: Math.floor(rng() * 1e9) },
      ] as const),
    }),
  },
  {
    name: 'a page under 13 per cent of the photo',
    expect: 'nothing',
    scene: (rng, w, h) => ({ ...basic(rng, w, h), corners: randomPage(rng, w, h, { area: [0.04, 0.13] }) }),
  },
  {
    name: 'white page on a white table (3 to 8 levels)',
    expect: 'nothing',
    scene: (rng, w, h) => {
      const p = between(rng, 225, 245);
      return { ...basic(rng, w, h), page: grey(p), background: grey(p - between(rng, 3, 8)) };
    },
  },
];

export type Trial = {
  outcome: 'right' | 'wrong' | 'not-found' | 'cut-off';
  /** Corner error as a share of the diagonal, when a page was given (the nearer page for two pages). */
  error: number | null;
  /** True when the outline was right but its corners were named from another corner (the page would come out turned). */
  turned: boolean;
  ms: number;
};

/** The error of an outline whatever corner it starts from, and whether its corners are named as the truth's are. */
function outlineError(found: Corners, truth: Corners, w: number, h: number): { error: number; turned: boolean } {
  const keys = ['tl', 'tr', 'br', 'bl'] as const;
  let best = { error: Infinity, turned: false };
  for (let shift = 0; shift < 4; shift++) {
    const named = Object.fromEntries(keys.map((k, i) => [k, found[keys[(i + shift) % 4]!]])) as Corners;
    const error = cornerError(named, truth, w, h);
    if (error < best.error) best = { error, turned: shift !== 0 };
  }
  return best;
}

/** The largest error allowed for an outline to count as right: 3 per cent of the diagonal (the plan's Review Focus 3). */
export const RIGHT_WITHIN = 0.03;

/** The scene for a seed (a portrait photo 7 times in 10) and the JPEG quality it is saved at (75 to 92). */
export function sceneFor(s: Scenario, seed: number, size: { width: number; height: number }): { options: SceneOptions; quality: number } {
  const rng = seeded(seed);
  const [long, short] = [Math.max(size.width, size.height), Math.min(size.width, size.height)];
  const [w, h] = rng() < 0.7 ? [short, long] : [long, short];
  const options = s.scene(rng, w, h);
  return { options, quality: Math.round(between(rng, 75, 92)) };
}

/** One trial: draws the scene for this seed, saves it as a JPEG, and runs the finder on it. */
export async function runTrial(s: Scenario, seed: number, size: { width: number; height: number }): Promise<Trial> {
  const { options, quality } = sceneFor(s, seed, size);
  const { width: w, height: h } = options;
  const photo = await throughJpeg(drawScene(options).rgba, quality);
  const start = performance.now();
  const result = findPageInPhoto(photo);
  const ms = performance.now() - start;
  if (!result.corners) return { outcome: result.hint, error: null, turned: false, ms };
  const truths = [options.corners, s.expect === 'one-of-two' ? options.secondPage : null].filter((c): c is Corners => !!c);
  const errors = truths.map((t) => outlineError(result.corners, t, w, h)).sort((a, b) => a.error - b.error);
  const nearest = errors[0];
  const right = (s.expect === 'page' || s.expect === 'one-of-two') && !!nearest && nearest.error <= RIGHT_WITHIN;
  return { outcome: right ? 'right' : 'wrong', error: nearest?.error ?? null, turned: nearest?.turned ?? false, ms };
}

export type Summary = {
  name: string;
  expect: Expect;
  trials: number;
  right: number;
  wrong: number;
  notFound: number;
  cutOff: number;
  turned: number;
  meanError: number | null;
  p95Error: number | null;
  worstWrong: number | null;
  meanMs: number;
};

/** Runs `trials` seeded trials of a scenario (seeds `firstSeed`, `firstSeed + 1`, ...) and sums them up. */
export async function measure(s: Scenario, trials: number, firstSeed: number, size = { width: 960, height: 720 }): Promise<Summary> {
  const results: Trial[] = [];
  for (let i = 0; i < trials; i++) results.push(await runTrial(s, firstSeed + i, size));
  const count = (o: Trial['outcome']) => results.filter((r) => r.outcome === o).length;
  const rightErrors = results
    .filter((r) => r.outcome === 'right')
    .map((r) => r.error!)
    .sort((a, b) => a - b);
  const wrongErrors = results.filter((r) => r.outcome === 'wrong').map((r) => r.error ?? Infinity);
  return {
    name: s.name,
    expect: s.expect,
    trials,
    right: count('right'),
    wrong: count('wrong'),
    notFound: count('not-found'),
    cutOff: count('cut-off'),
    turned: results.filter((r) => r.outcome === 'right' && r.turned).length,
    meanError: rightErrors.length ? rightErrors.reduce((a, b) => a + b, 0) / rightErrors.length : null,
    p95Error: rightErrors.length ? rightErrors[Math.min(rightErrors.length - 1, Math.floor(rightErrors.length * 0.95))]! : null,
    worstWrong: wrongErrors.length ? Math.max(...wrongErrors) : null,
    meanMs: results.reduce((a, r) => a + r.ms, 0) / trials,
  };
}
