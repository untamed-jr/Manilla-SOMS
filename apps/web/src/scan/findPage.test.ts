// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Corners } from './geometry.ts';
import { findPage, findPageInPhoto, type PageFound } from './findPage.ts';
import { cornerError, drawScene, pageCorners, type SceneOptions } from './testImages.ts';

const KEYS = ['tl', 'tr', 'br', 'bl'] as const;
const SIZES = [
  [640, 480],
  [480, 640],
] as const;

/** A page filling about half of a width-by-height picture, centred, turned and slanted as asked. */
function page(width: number, height: number, turn = 0, slant = 0): Corners {
  const tall = height > width;
  const [w, h] = tall ? [width * 0.62, height * 0.6] : [width * 0.48, height * 0.8];
  const s = slant * Math.min(width, height);
  return pageCorners(width / 2, height / 2, w, h, turn, { tl: { x: s, y: 0 }, tr: { x: -s, y: s * 0.3 }, bl: { x: -s * 0.4, y: 0 } });
}

const found = (result: ReturnType<typeof findPage>): PageFound => {
  if (!result.corners) throw new Error(`expected a page, got ${result.hint}`);
  return result;
};

/** Found and right (every corner within 3 per cent of the diagonal of the true one), or not found: never wrong. */
function expectRightOrNotFound(result: ReturnType<typeof findPage>, truth: Corners, width: number, height: number) {
  if (result.corners) expect(cornerError(result.corners, truth, width, height)).toBeLessThanOrEqual(0.03);
}

const scene = (width: number, height: number, extra: Partial<SceneOptions> & { corners: Corners | null }) =>
  drawScene({ width, height, background: 55, page: 232, noise: { seed: width + height, sigma: 2 }, ...extra });

describe('findPage', () => {
  it('finds a white page on a dark table, slanted by perspective, within 1.5 pixels', () => {
    for (const [w, h] of SIZES) {
      const truth = page(w, h, 3, 0.06);
      const result = found(findPage(scene(w, h, { corners: truth, text: { seed: 3, rules: true } }).gray));
      for (const k of KEYS)
        expect(Math.hypot(result.corners[k].x - truth[k].x, result.corners[k].y - truth[k].y), `${w}x${h} ${k}`).toBeLessThanOrEqual(1.5);
      expect(result.score).toBeGreaterThan(0.3);
      expect(result.score).toBeLessThanOrEqual(1);
    }
  });

  it('finds a page turned 20 degrees, and one on a noisy wood texture', () => {
    for (const [w, h] of SIZES) {
      for (const turn of [20, -20]) {
        const truth = page(w, h, turn);
        const result = found(findPage(scene(w, h, { corners: truth, text: { seed: 4 } }).gray));
        expect(cornerError(result.corners, truth, w, h)).toBeLessThan(0.005);
      }
      const truth = page(w, h, -7, 0.04);
      const wood = scene(w, h, { corners: truth, background: { kind: 'wood', seed: 11 }, text: { seed: 5 }, noise: { seed: 2, sigma: 4 } });
      expect(cornerError(found(findPage(wood.gray)).corners, truth, w, h)).toBeLessThan(0.005);
    }
  });

  it('gives the corners in order round the page, top left first, however the page is turned', () => {
    for (const turn of [-40, -25, 0, 25, 40]) {
      const truth = pageCorners(320, 240, 230, 290, turn);
      const { corners } = found(findPage(scene(640, 480, { corners: truth }).gray));
      expect(cornerError(corners, truth, 640, 480), `turned ${turn}`).toBeLessThan(0.005);
    }
  });

  it('finds a page with glare across one edge, or says not found; never wrong', () => {
    let foundCount = 0;
    for (const [w, h] of SIZES) {
      const truth = page(w, h, 5);
      const right = { x: (truth.tr.x + truth.br.x) / 2, y: (truth.tr.y + truth.br.y) / 2 };
      for (const [strength, size] of [
        [0.6, 0.1],
        [0.9, 0.15],
        [1, 0.25],
      ] as const) {
        const r = size * Math.min(w, h);
        const result = findPage(
          scene(w, h, { corners: truth, text: { seed: 6 }, glare: { x: right.x, y: right.y, rx: r, ry: r * 1.4, strength } }).gray,
        );
        expectRightOrNotFound(result, truth, w, h);
        if (result.corners) foundCount++;
      }
    }
    expect(foundCount).toBeGreaterThanOrEqual(4); // mild glare is no obstacle
  });

  it('finds a curled page (one side bowed by 2 per cent) by its corners', () => {
    for (const [w, h] of SIZES) {
      for (const side of ['top', 'right', 'bottom', 'left'] as const) {
        const truth = page(w, h, 4);
        const result = found(findPage(scene(w, h, { corners: truth, bow: 0.02, bowSide: side, text: { seed: 7 } }).gray));
        expect(cornerError(result.corners, truth, w, h), side).toBeLessThan(0.01);
      }
      // Bowed in, it is not taken for a page (two touching pages dip in like this), and never given wrong.
      const truth = page(w, h, 4);
      expectRightOrNotFound(findPage(scene(w, h, { corners: truth, bow: -0.02, bowSide: 'right', text: { seed: 7 } }).gray), truth, w, h);
    }
  });

  it('says cut-off when a corner of the page is outside the photo', () => {
    for (const [w, h] of SIZES) {
      // Moved right until its right corners are 5 per cent outside the picture.
      const inside = page(w, h, 6);
      const shift = w * 1.05 - Math.max(inside.tr.x, inside.br.x);
      const out = Object.fromEntries(KEYS.map((k) => [k, { x: inside[k].x + shift, y: inside[k].y }])) as Corners;
      expect(findPage(scene(w, h, { corners: out, text: { seed: 8 } }).gray)).toEqual({ corners: null, hint: 'cut-off' });
      // One corner just inside, less than 1 per cent from the edge, counts as cut off too.
      const touching = { ...inside, bl: { x: w * 0.25, y: h * 0.996 } };
      expect(findPage(scene(w, h, { corners: touching, text: { seed: 9 } }).gray)).toEqual({ corners: null, hint: 'cut-off' });
    }
  });

  it('picks one of two separate pages, or says not found; never an outline around both', () => {
    for (const [w, h] of SIZES) {
      const wide = w > h;
      const a = wide ? pageCorners(w * 0.27, h * 0.5, w * 0.4, h * 0.82, 2) : pageCorners(w * 0.5, h * 0.27, w * 0.82, h * 0.4, 2);
      const b = wide ? pageCorners(w * 0.73, h * 0.5, w * 0.38, h * 0.8, -1) : pageCorners(w * 0.5, h * 0.73, w * 0.8, h * 0.38, -1);
      const result = findPage(scene(w, h, { corners: a, secondPage: b, text: { seed: 10 } }).gray);
      if (result.corners) {
        const errA = cornerError(result.corners, a, w, h);
        const errB = cornerError(result.corners, b, w, h);
        expect(Math.min(errA, errB)).toBeLessThanOrEqual(0.03);
      }
    }
  });

  it('never gives an outline round two pages that line up, a few pixels apart or touching at a corner', () => {
    for (const [w, h] of SIZES) {
      const wide = w > h;
      for (const gap of [2, 6]) {
        // Two equal pages whose outer sides line up exactly, `gap` pixels apart.
        const span = ((wide ? w : h) * 0.9 - gap) / 2;
        const at = (k: number) => (wide ? w : h) * 0.05 + span / 2 + k * (span + gap);
        const [a, b] = [0, 1].map((k) => (wide ? pageCorners(at(k), h / 2, span, h * 0.8) : pageCorners(w / 2, at(k), w * 0.8, span)));
        const result = findPage(scene(w, h, { corners: a!, secondPage: b!, text: { seed: 30 + gap } }).gray);
        if (result.corners)
          expect(Math.min(cornerError(result.corners, a!, w, h), cornerError(result.corners, b!, w, h)), `gap ${gap}`).toBeLessThanOrEqual(
            0.03,
          );
      }
      // Turned against each other so that they touch at one corner: the outline round both dips in where they meet.
      const a = wide ? pageCorners(w * 0.27, h / 2, w * 0.42, h * 0.8, 3) : pageCorners(w / 2, h * 0.27, w * 0.8, h * 0.42, 3);
      const b = wide ? pageCorners(w * 0.72, h / 2, w * 0.42, h * 0.8, -3) : pageCorners(w / 2, h * 0.72, w * 0.8, h * 0.42, -3);
      const result = findPage(scene(w, h, { corners: a, secondPage: b, text: { seed: 33 } }).gray);
      if (result.corners)
        expect(Math.min(cornerError(result.corners, a, w, h), cornerError(result.corners, b, w, h))).toBeLessThanOrEqual(0.03);
    }
  });

  it('does not guess between a page and a larger board under it', () => {
    for (const [w, h] of SIZES) {
      // A page on a clipboard: a lighter board, a little larger than the page, on a dark table.
      const truth = page(w, h, 3);
      const c = { x: w / 2, y: h / 2 };
      const grow = (p: { x: number; y: number }) => ({ x: c.x + (p.x - c.x) * 1.12, y: c.y + (p.y - c.y) * 1.12 });
      const board = { tl: grow(truth.tl), tr: grow(truth.tr), br: grow(truth.br), bl: grow(truth.bl) };
      const result = findPage(scene(w, h, { corners: truth, secondPage: board, secondPageColour: 150, text: { seed: 34 } }).gray);
      expect(result).toEqual({ corners: null, hint: 'not-found' });
    }
  });

  it('finds a page with a box printed on it, never the box', () => {
    for (const [w, h] of SIZES) {
      // The box: four printed lines, half the page's size, like the table on an invoice.
      const truth = page(w, h, 5);
      const { gray } = scene(w, h, { corners: truth, text: { seed: 35 } });
      const toPage = (u: number, v: number) => {
        const top = { x: truth.tl.x + (truth.tr.x - truth.tl.x) * u, y: truth.tl.y + (truth.tr.y - truth.tl.y) * u };
        const bottom = { x: truth.bl.x + (truth.br.x - truth.bl.x) * u, y: truth.bl.y + (truth.br.y - truth.bl.y) * u };
        return { x: top.x + (bottom.x - top.x) * v, y: top.y + (bottom.y - top.y) * v };
      };
      for (let k = 0; k <= 400; k++) {
        const s = 0.15 + (0.7 * k) / 400;
        for (const p of [
          toPage(s, 0.2),
          toPage(s, 0.85),
          toPage(0.15, 0.2 + (s - 0.15) * (0.65 / 0.7)),
          toPage(0.85, 0.2 + (s - 0.15) * (0.65 / 0.7)),
        ]) {
          for (const [dx, dy] of [
            [0, 0],
            [1, 0],
            [0, 1],
            [1, 1],
          ])
            gray.data[(Math.floor(p.y) + dy!) * w + Math.floor(p.x) + dx!] = 30;
        }
      }
      expect(cornerError(found(findPage(gray)).corners, truth, w, h)).toBeLessThan(0.005);
    }
  });

  it('finds a long, narrow receipt on a lighter table when the contrast allows (25 levels)', () => {
    for (const [w, h] of SIZES) {
      const tall = h > w;
      const truth = pageCorners(w / 2, h / 2, (tall ? h : w) * 0.3, (tall ? h : w) * 0.9 * (tall ? 1 : 0.75), 3);
      // Thermal paper (235) on a light table (210), with faint grey print.
      const receipt = scene(w, h, { corners: truth, page: 235, background: 210, text: { seed: 12, ink: 120 } });
      expect(cornerError(found(findPage(receipt.gray)).corners, truth, w, h)).toBeLessThan(0.01);
    }
  });

  it('says not found for a white page on a white table (8 levels), a blank picture and noise only', () => {
    for (const [w, h] of SIZES) {
      const white = scene(w, h, { corners: page(w, h, 4), page: 230, background: 222, text: { seed: 13 } });
      expect(findPage(white.gray)).toEqual({ corners: null, hint: 'not-found' });
      const blank = scene(w, h, { corners: null, background: 128, noise: undefined });
      expect(findPage(blank.gray)).toEqual({ corners: null, hint: 'not-found' });
      const noise = scene(w, h, { corners: null, background: 128, noise: { seed: 14, sigma: 40 } });
      expect(findPage(noise.gray)).toEqual({ corners: null, hint: 'not-found' });
    }
  });

  it('says not found for a page smaller than 15 per cent of the photo', () => {
    for (const [w, h] of SIZES) {
      // 13 per cent of the picture: clear edges, but too small to be a photo of the page.
      const side = Math.sqrt(0.13 * w * h);
      const small = scene(w, h, { corners: pageCorners(w / 2, h / 2, side * 0.8, side / 0.8, 3), text: { seed: 15 } });
      expect(findPage(small.gray)).toEqual({ corners: null, hint: 'not-found' });
      // And 18 per cent is found.
      const big = Math.sqrt(0.18 * w * h);
      const truth = pageCorners(w / 2, h / 2, big * 0.8, big / 0.8, 3);
      expect(cornerError(found(findPage(scene(w, h, { corners: truth, text: { seed: 15 } }).gray)).corners, truth, w, h)).toBeLessThan(
        0.005,
      );
    }
  });

  it('leaves the picture it was given unchanged and gives the same answer twice', () => {
    const { gray } = scene(640, 480, { corners: page(640, 480, 9, 0.05), background: { kind: 'wood', seed: 3 }, text: { seed: 16 } });
    const before = gray.data.slice();
    const first = findPage(gray);
    expect(gray.data).toEqual(before);
    expect(findPage(gray)).toEqual(first);
    expect(first.corners).not.toBeNull();
  });

  it('takes under 300 ms for a 640 by 480 picture', () => {
    const { gray } = scene(640, 480, {
      corners: page(640, 480, 9, 0.05),
      background: { kind: 'wood', seed: 5 },
      text: { seed: 17, rules: true },
    });
    findPage(gray); // the first call also compiles the code
    const times = Array.from({ length: 5 }, () => {
      const start = performance.now();
      findPage(gray);
      return performance.now() - start;
    });
    expect(Math.min(...times)).toBeLessThan(300);
  });
});

describe('findPageInPhoto', () => {
  it('finds the page on the small copy and gives its corners on the photo itself, whatever its size', () => {
    for (const [w, h] of [
      [2016, 1512],
      [1500, 2000],
      [1999, 1333],
      [641, 480],
      [600, 400],
    ] as const) {
      const k = Math.max(w, h) / 640;
      const truth = page(w, h, 7, 0.05);
      const photo = drawScene({
        width: w,
        height: h,
        corners: truth,
        background: { kind: 'wood', seed: 21 },
        page: 235,
        text: { seed: 22 },
        noise: { seed: 23, sigma: 3 },
      });
      const result = findPageInPhoto(photo.rgba);
      if (!result.corners) throw new Error(`${w}x${h}: ${result.hint}`);
      // About one pixel of the working copy, measured on the photo.
      for (const key of KEYS) {
        expect(
          Math.hypot(result.corners[key].x - truth[key].x, result.corners[key].y - truth[key].y),
          `${w}x${h} ${key}`,
        ).toBeLessThanOrEqual(1.5 * Math.max(1, k));
      }
    }
  });

  it('passes on not found and cut-off', () => {
    const blank = drawScene({ width: 1200, height: 900, corners: null, background: 90 });
    expect(findPageInPhoto(blank.rgba)).toEqual({ corners: null, hint: 'not-found' });
    // Its bottom side below the photo: three sides seen, the fourth cut off.
    const cut = drawScene({ width: 1200, height: 900, corners: pageCorners(700, 520, 700, 900, 0), background: 60, page: 230 });
    expect(findPageInPhoto(cut.rgba)).toEqual({ corners: null, hint: 'cut-off' });
    // Taller than the photo: only its left and right sides are seen, which could as well be anything long and
    // straight, so there is no hint.
    const tall = drawScene({ width: 1200, height: 900, corners: pageCorners(700, 450, 700, 1000, 0), background: 60, page: 230 });
    expect(findPageInPhoto(tall.rgba)).toEqual({ corners: null, hint: 'not-found' });
  });
});
