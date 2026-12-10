// Synthetic photos of paper on a table, for the page finder's tests only (never imported by the app).
//
// A picture is drawn from its description, so the true corners of the page are known exactly. Coordinates are
// continuous: pixel (i, j) covers the square from (i, j) to (i + 1, j + 1), so its centre is (i + 0.5, j + 0.5). Edges
// are smooth: each pixel takes the share of its area the shape covers (exact across, 8 samples down).
import type { Corners, Point } from './geometry.ts';
import type { GrayImage, RgbaImage } from './image.ts';

export type Rgb = readonly [number, number, number];
export type Background =
  | number
  | Rgb
  /** A dark wooden table: streaks bent by soft noise, plus grain. */
  | { kind: 'wood'; seed: number; colour?: Rgb }
  /** A busy patterned cloth: crossing stripes of three colours. */
  | { kind: 'cloth'; seed: number }
  /** A light desk with a slow change in shade; `level` is its grey level. */
  | { kind: 'desk'; seed: number; level?: number };

export type SceneOptions = {
  width: number;
  height: number;
  /** The page, or null for a picture with no page. */
  corners: Corners | null;
  background?: Background;
  page?: number | Rgb;
  /**
   * Lines of "text" (and, with `rules`, long thin lines like an invoice's table; with `box`, a printed box round the
   * middle of the page), in the page's own directions.
   */
  text?: { seed: number; ink?: number | Rgb; rules?: boolean; box?: boolean };
  /** Folds across the page (as shares of its height, top to bottom): every other panel is darker by `shade`. */
  creases?: { at: number[]; shade: number };
  /** How far one side bulges out (negative: in), as a share of its length, for a curled page. */
  bow?: number;
  bowSide?: 'top' | 'right' | 'bottom' | 'left';
  /** A bright reflection: an oval centred at (x, y), lightened towards white by `strength` (0 to 1) at its centre. */
  glare?: { x: number; y: number; rx: number; ry: number; strength?: number };
  /** Light that falls off across the whole picture: brightness times `from` on one side, `to` on the other. */
  shading?: { from: number; to: number; angleDeg: number };
  /** A soft-edged shadow (of a phone or a hand) over everything on one side of a line through `through`. */
  shadow?: { through: Point; angleDeg: number; darkness: number; softness: number };
  /** Another page, drawn under the main one. */
  secondPage?: Corners;
  secondPageColour?: number | Rgb;
  /** A hand: a palm centred at `at`, fingers reaching towards `towards`, about `size` pixels across. */
  hand?: { at: Point; towards: Point; size: number };
  /** Soft focus or a slight shake: a Gaussian blur of this spread (standard deviation, in pixels), before the grain. */
  blur?: number;
  /** Grain like a camera's: each colour value plus seeded random noise of this spread (standard deviation). */
  noise?: { seed: number; sigma: number };
};

/** A Gaussian blur of one colour plane, in place (beyond the picture repeats its edge). */
function blurPlane(plane: Float32Array, width: number, height: number, sigma: number): void {
  const radius = Math.ceil(sigma * 3);
  const kernel = Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)));
  const total = kernel.reduce((a, b) => a + b, 0);
  const k = kernel.map((v) => v / total);
  const line = new Float32Array(Math.max(width, height));
  const run = (start: number, step: number, size: number) => {
    for (let i = 0; i < size; i++) line[i] = plane[start + i * step]!;
    for (let i = 0; i < size; i++) {
      let sum = 0;
      for (let d = -radius; d <= radius; d++) sum += k[d + radius]! * line[Math.min(size - 1, Math.max(0, i + d))]!;
      plane[start + i * step] = sum;
    }
  };
  for (let y = 0; y < height; y++) run(y * width, 1, width);
  for (let x = 0; x < width; x++) run(x, width, height);
}

/** A small seeded random number source (mulberry32): the same seed always gives the same numbers. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A normally distributed number (mean 0, spread 1). */
export function normal(rng: () => number): number {
  return Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
}

const rgbOf = (c: number | Rgb): Rgb => (typeof c === 'number' ? [c, c, c] : c);

/** The share of each pixel covered by a polygon (even-odd rule): exact across each row, 8 samples down each pixel. */
export function polygonCoverage(poly: Point[], width: number, height: number): Float32Array {
  const cov = new Float32Array(width * height);
  const SUB = 8;
  const ys = poly.map((p) => p.y);
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const y1 = Math.min(height - 1, Math.floor(Math.max(...ys)));
  const xs: number[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let s = 0; s < SUB; s++) {
      const sy = y + (s + 0.5) / SUB;
      xs.length = 0;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i]!;
        const b = poly[(i + 1) % poly.length]!;
        if (a.y <= sy !== b.y <= sy) xs.push(a.x + ((sy - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) addSpan(cov, y * width, width, xs[k]!, xs[k + 1]!, 1 / SUB);
    }
  }
  return cov;
}

function addSpan(cov: Float32Array, row: number, width: number, from: number, to: number, w: number): void {
  const x0 = Math.max(0, Math.min(width, from));
  const x1 = Math.max(0, Math.min(width, to));
  if (x1 <= x0) return;
  const i0 = Math.floor(x0);
  const i1 = Math.floor(x1);
  if (i0 === i1) {
    cov[row + i0]! += (x1 - x0) * w;
    return;
  }
  cov[row + i0]! += (i0 + 1 - x0) * w;
  for (let i = i0 + 1; i < i1; i++) cov[row + i]! += w;
  if (i1 < width) cov[row + i1]! += (x1 - i1) * w;
}

/** The page's outline: its four sides, one of them bowed (a curve through its middle, `bow` of its length out). */
export function pageOutline(c: Corners, bow = 0, side: SceneOptions['bowSide'] = 'right'): Point[] {
  const ring = [c.tl, c.tr, c.br, c.bl];
  const bowed = { top: 0, right: 1, bottom: 2, left: 3 }[side];
  const centre = { x: (c.tl.x + c.tr.x + c.br.x + c.bl.x) / 4, y: (c.tl.y + c.tr.y + c.br.y + c.bl.y) / 4 };
  const out: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % 4]!;
    out.push(a);
    if (i !== bowed || bow === 0) continue;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    let nx = (b.y - a.y) / len;
    let ny = -(b.x - a.x) / len;
    if (nx * (mid.x - centre.x) + ny * (mid.y - centre.y) < 0) [nx, ny] = [-nx, -ny];
    // A quadratic curve whose middle is `bow * len` from the straight side: its control point is twice as far out.
    const ctrl = { x: mid.x + 2 * bow * len * nx, y: mid.y + 2 * bow * len * ny };
    for (let k = 1; k < 32; k++) {
      const t = k / 32;
      const u = 1 - t;
      out.push({ x: u * u * a.x + 2 * u * t * ctrl.x + t * t * b.x, y: u * u * a.y + 2 * u * t * ctrl.y + t * t * b.y });
    }
  }
  return out;
}

/** Maps the unit square onto the quadrilateral (0,0 → tl, 1,0 → tr, 1,1 → br, 0,1 → bl); returns the way back. */
function unitSquareInverse(c: Corners): (x: number, y: number) => Point {
  const { tl: p0, tr: p1, br: p2, bl: p3 } = c;
  const dx1 = p1.x - p2.x,
    dx2 = p3.x - p2.x,
    dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y,
    dy2 = p3.y - p2.y,
    dy3 = p0.y - p1.y + p2.y - p3.y;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / den;
  const h = (dx1 * dy3 - dx3 * dy1) / den;
  const a = p1.x - p0.x + g * p1.x,
    b = p3.x - p0.x + h * p3.x,
    cc = p0.x;
  const d = p1.y - p0.y + g * p1.y,
    e = p3.y - p0.y + h * p3.y,
    f = p0.y;
  // Inverse of [[a b c] [d e f] [g h 1]] by its adjugate.
  const A = e - f * h,
    B = cc * h - b,
    C = b * f - cc * e;
  const D = f * g - d,
    E = a - cc * g,
    F = cc * d - a * f;
  const G = d * h - e * g,
    H = b * g - a * h,
    I = a * e - b * d;
  return (x, y) => {
    const w = G * x + H * y + I;
    return { x: (A * x + B * y + C) / w, y: (D * x + E * y + F) / w };
  };
}

/** Lines of words on a page, as [v from, v to, then u from, u to pairs] in page fractions. */
function textLines(seed: number, rules: boolean): { v0: number; v1: number; words: number[] }[] {
  const rng = seeded(seed);
  const lines: { v0: number; v1: number; words: number[] }[] = [];
  for (let v = 0.07 + rng() * 0.03; v < 0.9; v += 0.03 + rng() * 0.025) {
    if (rules && rng() < 0.15) {
      lines.push({ v0: v, v1: v + 0.003, words: [0.07, 0.93] });
      continue;
    }
    const words: number[] = [];
    const end = 0.3 + rng() * 0.63;
    for (let u = 0.07 + (rng() < 0.3 ? 0.4 : 0); u < end;) {
      const len = 0.02 + rng() * 0.09;
      words.push(u, Math.min(end, u + len));
      u += len + 0.012 + rng() * 0.01;
    }
    lines.push({ v0: v, v1: v + 0.009 + rng() * 0.008, words });
  }
  return lines;
}

/** Smooth seeded noise between 0 and 1 (random values on a grid, blended smoothly between grid points). */
function valueNoise(seed: number): (x: number, y: number) => number {
  const N = 256;
  const rng = seeded(seed);
  const table = Float32Array.from({ length: N * N }, rng);
  const at = (i: number, j: number) => table[((j & (N - 1)) * N + (i & (N - 1))) >>> 0]!;
  const smooth = (t: number) => t * t * (3 - 2 * t);
  return (x, y) => {
    const i = Math.floor(x),
      j = Math.floor(y);
    const u = smooth(x - i),
      v = smooth(y - j);
    const top = at(i, j) + (at(i + 1, j) - at(i, j)) * u;
    const bottom = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * u;
    return top + (bottom - top) * v;
  };
}

function backgroundPainter(bg: Background, width: number, height: number): (x: number, y: number, out: number[]) => void {
  if (typeof bg === 'number' || Array.isArray(bg)) {
    const c = rgbOf(bg as number | Rgb);
    return (_x, _y, out) => {
      ((out[0] = c[0]), (out[1] = c[1]), (out[2] = c[2]));
    };
  }
  const spec = bg as Exclude<Background, number | Rgb>;
  const rng = seeded(spec.seed);
  const noise = valueNoise(spec.seed + 1);
  const scale = Math.max(width, height) / 640;
  if (spec.kind === 'wood') {
    const c = spec.colour ?? [70 + rng() * 40, 45 + rng() * 25, 25 + rng() * 20];
    const turn = (rng() - 0.5) * 0.6;
    const cos = Math.cos(turn),
      sin = Math.sin(turn);
    const period = (14 + rng() * 16) * scale;
    return (x, y, out) => {
      const along = (x * cos + y * sin) / scale,
        across = (-x * sin + y * cos) / scale;
      const t = (across * scale) / period + 2.5 * noise(along / 90, across / 25);
      const streak = 0.5 + 0.5 * Math.sin(2 * Math.PI * t);
      const k = 0.7 + 0.3 * streak + 0.25 * (noise(along / 4 + 50, across / 1.5) - 0.5);
      ((out[0] = c[0] * k), (out[1] = c[1] * k), (out[2] = c[2] * k));
    };
  }
  if (spec.kind === 'cloth') {
    const colours: Rgb[] = [0, 1, 2].map(() => [40 + rng() * 200, 40 + rng() * 200, 40 + rng() * 200] as const);
    const turn = rng() * Math.PI;
    const cos = Math.cos(turn),
      sin = Math.sin(turn);
    const p1 = (10 + rng() * 25) * scale,
      p2 = (10 + rng() * 25) * scale;
    return (x, y, out) => {
      const a = Math.sin((2 * Math.PI * (x * cos + y * sin)) / p1) > 0.2 ? 1 : 0;
      const b = Math.sin((2 * Math.PI * (-x * sin + y * cos)) / p2) > 0.4 ? 1 : 0;
      const c = colours[a + b]!;
      const k = 0.9 + 0.2 * noise(x / (6 * scale), y / (6 * scale));
      ((out[0] = c[0] * k), (out[1] = c[1] * k), (out[2] = c[2] * k));
    };
  }
  const level = spec.level ?? 215;
  return (x, y, out) => {
    const v = level * (0.94 + 0.08 * noise(x / (200 * scale), y / (200 * scale)));
    ((out[0] = v), (out[1] = v * 0.99), (out[2] = v * 0.97));
  };
}

/** A palm (an oval) and four fingers (long ovals) reaching towards a point: a hand holding the page. */
function handShapes(hand: NonNullable<SceneOptions['hand']>): Point[][] {
  const { at, towards, size } = hand;
  const len = Math.hypot(towards.x - at.x, towards.y - at.y);
  const ux = (towards.x - at.x) / len,
    uy = (towards.y - at.y) / len;
  const oval = (cx: number, cy: number, along: number, across: number) =>
    Array.from({ length: 24 }, (_, k) => {
      const t = (2 * Math.PI * k) / 24;
      const a = Math.cos(t) * along,
        b = Math.sin(t) * across;
      return { x: cx + a * ux - b * uy, y: cy + a * uy + b * ux };
    });
  const shapes = [oval(at.x, at.y, size * 0.45, size * 0.5)];
  for (let f = 0; f < 4; f++) {
    const off = (f - 1.5) * size * 0.22;
    const reach = len - size * 0.1 + (f === 1 || f === 2 ? size * 0.08 : 0);
    const cx = at.x + ux * (reach / 2) - uy * off,
      cy = at.y + uy * (reach / 2) + ux * off;
    shapes.push(oval(cx, cy, reach / 2 + size * 0.05, size * 0.09));
  }
  return shapes;
}

/** Draws the scene. The same options always give the same picture. */
export function drawScene(o: SceneOptions): { gray: GrayImage; rgba: RgbaImage; corners: Corners | null } {
  const { width, height } = o;
  const n = width * height;
  const r = new Float32Array(n),
    g = new Float32Array(n),
    b = new Float32Array(n);
  const paint = backgroundPainter(o.background ?? 60, width, height);
  const px = [0, 0, 0];
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      paint(x + 0.5, y + 0.5, px);
      ((r[i] = px[0]!), (g[i] = px[1]!), (b[i] = px[2]!));
    }
  }
  const lay = (cov: Float32Array, colourAt: (x: number, y: number, out: number[]) => void) => {
    for (let i = 0; i < n; i++) {
      const a = Math.min(1, cov[i]!);
      if (a <= 0) continue;
      colourAt((i % width) + 0.5, Math.floor(i / width) + 0.5, px);
      r[i] = r[i]! + (px[0]! - r[i]!) * a;
      g[i] = g[i]! + (px[1]! - g[i]!) * a;
      b[i] = b[i]! + (px[2]! - b[i]!) * a;
    }
  };
  const flat = (c: Rgb) => (_x: number, _y: number, out: number[]) => {
    ((out[0] = c[0]), (out[1] = c[1]), (out[2] = c[2]));
  };
  if (o.secondPage) lay(polygonCoverage(pageOutline(o.secondPage), width, height), flat(rgbOf(o.secondPageColour ?? o.page ?? 235)));
  if (o.corners) {
    const paper = rgbOf(o.page ?? 235);
    const ink = rgbOf(o.text?.ink ?? 35);
    const lines = o.text ? textLines(o.text.seed, o.text.rules ?? false) : [];
    const toPage = unitSquareInverse(o.corners);
    lay(polygonCoverage(pageOutline(o.corners, o.bow ?? 0, o.bowSide), width, height), (x, y, out) => {
      const p = toPage(x, y);
      let inked = false;
      for (const line of lines) {
        if (p.y < line.v0 || p.y >= line.v1) continue;
        for (let k = 0; k < line.words.length && !inked; k += 2) inked = p.x >= line.words[k]! && p.x < line.words[k + 1]!;
        break;
      }
      if (o.text?.box) {
        const near = (v: number, at: number) => Math.abs(v - at) < 0.002;
        const across = p.x > 0.07 && p.x < 0.93,
          down = p.y > 0.3 && p.y < 0.8;
        inked ||= (across && (near(p.y, 0.3) || near(p.y, 0.8))) || (down && (near(p.x, 0.07) || near(p.x, 0.93)));
      }
      const c = inked ? ink : paper;
      const panel = o.creases ? o.creases.at.filter((v) => p.y > v).length : 0;
      const k = panel % 2 ? 1 - o.creases!.shade : 1;
      ((out[0] = c[0] * k), (out[1] = c[1] * k), (out[2] = c[2] * k));
    });
  }
  if (o.hand) {
    const skin = [205, 150, 120] as const;
    for (const shape of handShapes(o.hand)) lay(polygonCoverage(shape, width, height), flat(skin));
  }
  if (o.blur) for (const plane of [r, g, b]) blurPlane(plane, width, height, o.blur);
  const rng = o.noise ? seeded(o.noise.seed) : null;
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      let k = 1;
      if (o.shading) {
        const t = o.shading.angleDeg * (Math.PI / 180);
        const span = Math.abs(width * Math.cos(t)) + Math.abs(height * Math.sin(t));
        const along = ((x + 0.5 - width / 2) * Math.cos(t) + (y + 0.5 - height / 2) * Math.sin(t)) / span + 0.5;
        k *= o.shading.from + (o.shading.to - o.shading.from) * along;
      }
      if (o.shadow) {
        const t = o.shadow.angleDeg * (Math.PI / 180);
        const d = (x + 0.5 - o.shadow.through.x) * -Math.sin(t) + (y + 0.5 - o.shadow.through.y) * Math.cos(t);
        k *= 1 - o.shadow.darkness / (1 + Math.exp(-d / Math.max(0.01, o.shadow.softness)));
      }
      let R = r[i]! * k,
        G = g[i]! * k,
        B = b[i]! * k;
      if (o.glare) {
        const dx = (x + 0.5 - o.glare.x) / o.glare.rx,
          dy = (y + 0.5 - o.glare.y) / o.glare.ry;
        const a = (o.glare.strength ?? 0.9) * Math.exp(-2 * (dx * dx + dy * dy));
        ((R += (255 - R) * a), (G += (255 - G) * a), (B += (255 - B) * a));
      }
      if (rng) {
        const s = o.noise!.sigma;
        ((R += normal(rng) * s), (G += normal(rng) * s), (B += normal(rng) * s));
      }
      ((r[i] = R), (g[i] = G), (b[i] = B));
    }
  }
  const rgba = new Uint8ClampedArray(n * 4);
  const gray = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    ((rgba[i * 4] = r[i]!), (rgba[i * 4 + 1] = g[i]!), (rgba[i * 4 + 2] = b[i]!), (rgba[i * 4 + 3] = 255));
    gray[i] = Math.round(0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!);
  }
  return { gray: { width, height, data: gray }, rgba: { width, height, data: rgba }, corners: o.corners };
}

/** A rectangle-ish page: `w` by `h`, centred at (cx, cy), turned by `turnDeg`, each corner then moved by `skew`. */
export function pageCorners(
  cx: number,
  cy: number,
  w: number,
  h: number,
  turnDeg = 0,
  skew: Partial<Record<keyof Corners, Point>> = {},
): Corners {
  const t = (turnDeg * Math.PI) / 180;
  const at = (dx: number, dy: number, k: keyof Corners): Point => ({
    x: cx + dx * Math.cos(t) - dy * Math.sin(t) + (skew[k]?.x ?? 0),
    y: cy + dx * Math.sin(t) + dy * Math.cos(t) + (skew[k]?.y ?? 0),
  });
  return { tl: at(-w / 2, -h / 2, 'tl'), tr: at(w / 2, -h / 2, 'tr'), br: at(w / 2, h / 2, 'br'), bl: at(-w / 2, h / 2, 'bl') };
}

/** The largest distance between a found corner and the true one, as a share of the picture's diagonal. */
export function cornerError(found: Corners, truth: Corners, width: number, height: number): number {
  const d = (k: keyof Corners) => Math.hypot(found[k].x - truth[k].x, found[k].y - truth[k].y);
  return Math.max(d('tl'), d('tr'), d('br'), d('bl')) / Math.hypot(width, height);
}

/** The picture after a round trip through JPEG at the given quality, as a phone's camera would save it. */
export async function throughJpeg(rgba: RgbaImage, quality: number): Promise<RgbaImage> {
  const sharp = (await import('sharp')).default;
  const raw = { width: rgba.width, height: rgba.height, channels: 4 as const };
  const jpeg = await sharp(Buffer.from(rgba.data.buffer, rgba.data.byteOffset, rgba.data.byteLength), { raw })
    .jpeg({ quality })
    .toBuffer();
  const { data, info } = await sharp(jpeg).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
}
