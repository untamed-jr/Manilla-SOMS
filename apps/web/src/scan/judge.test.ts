// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { canny, gaussianBlur5 } from './edges.ts';
import type { Corners, Point } from './geometry.ts';
import { judgeCutOff, judgeQuad } from './judge.ts';
import { convexHull } from './outline.ts';
import { drawScene, pageCorners, type SceneOptions } from './testImages.ts';

const W = 400,
  H = 300;
const look = (o: Partial<SceneOptions> & { corners: Corners | null }) => {
  const { gray } = drawScene({ width: W, height: H, page: 230, background: 50, ...o });
  return { gray, map: canny(gaussianBlur5(gray)) };
};
const ring = (c: Corners): Point[] => [c.tl, c.tr, c.br, c.bl];
const area = (c: Corners) => {
  const r = ring(c);
  return r.reduce((s, a, i) => s + a.x * r[(i + 1) % 4]!.y - r[(i + 1) % 4]!.x * a.y, 0) / 2;
};

describe('judgeQuad', () => {
  it('passes a page, scored by its share of the photo times its weakest side', () => {
    const page = pageCorners(200, 150, 180, 220, 4);
    const { gray, map } = look({ corners: page });
    const judged = judgeQuad(page, map, gray)!;
    expect(judged.cutOff).toBe(false);
    expect(judged.corners).toBe(page);
    expect(judged.score).toBeGreaterThan(0.97 * (area(page) / (W * H)));
    expect(judged.score).toBeLessThanOrEqual(area(page) / (W * H) + 1e-9);
  });

  it('calls a page with a corner within 1 per cent of the photo edge cut off, with no corners', () => {
    for (const corner of ['tl', 'tr', 'br', 'bl'] as const) {
      const page = pageCorners(200, 150, 180, 220, 0);
      const moved = { ...page, [corner]: { x: corner === 'tl' || corner === 'bl' ? 3.5 : W - 3.5, y: page[corner].y } };
      const { gray, map } = look({ corners: moved });
      expect(judgeQuad(moved, map, gray), corner).toMatchObject({ corners: null, cutOff: true });
      // 2 per cent in from the edge, it is a page.
      const inside = { ...page, [corner]: { x: corner === 'tl' || corner === 'bl' ? 8 : W - 8, y: page[corner].y } };
      const seen = look({ corners: inside });
      expect(judgeQuad(inside, seen.map, seen.gray), corner).toMatchObject({ corners: inside, cutOff: false });
    }
  });

  it('refuses an outline under 15 per cent of the photo', () => {
    const small = pageCorners(200, 150, 0.14 * W, H, 0); // 14 per cent
    const { gray, map } = look({ corners: small });
    expect(judgeQuad(small, map, gray)).toBeNull();
    const enough = pageCorners(200, 150, 0.16 * W, H * 0.98, 0);
    const seen = look({ corners: enough });
    expect(judgeQuad(enough, seen.map, seen.gray)).not.toBeNull();
  });

  it('refuses a corner sharper than 45 degrees or blunter than 135', () => {
    // A slanted shape: its top and bottom sides level, its left and right sides leaning by `lean` degrees.
    const slanted = (lean: number): Corners => {
      const d = 200 / Math.tan(((90 - lean) * Math.PI) / 180) / 2;
      return { tl: { x: 120 + d, y: 50 }, tr: { x: 280 + d, y: 50 }, br: { x: 280 - d, y: 250 }, bl: { x: 120 - d, y: 250 } };
    };
    for (const [lean, passes] of [
      [40, true],
      [48, false],
    ] as const) {
      const shape = slanted(lean);
      const { gray, map } = look({ corners: shape });
      expect(judgeQuad(shape, map, gray) !== null, `leaning ${lean}`).toBe(passes);
    }
  });

  it('refuses an outline whose side is not on an edge', () => {
    const page = pageCorners(200, 150, 180, 220, 0);
    const { gray, map } = look({ corners: page });
    expect(judgeQuad({ ...page, br: { x: page.br.x + 12, y: page.br.y } }, map, gray)).toBeNull();
  });

  it('refuses a box printed on a page, and one panel of a folded letter', () => {
    const page = pageCorners(200, 150, 240, 270, 0);
    const printed = look({ corners: page, text: { seed: 1, box: true } });
    // The printed box (u 7 to 93 per cent, v 30 to 80 per cent of the page).
    const drawnBox: Corners = {
      tl: { x: 80 + 0.07 * 240, y: 15 + 0.3 * 270 },
      tr: { x: 80 + 0.93 * 240, y: 15 + 0.3 * 270 },
      br: { x: 80 + 0.93 * 240, y: 15 + 0.8 * 270 },
      bl: { x: 80 + 0.07 * 240, y: 15 + 0.8 * 270 },
    };
    expect(judgeQuad(drawnBox, printed.map, printed.gray)).toBeNull();
    expect(judgeQuad(page, printed.map, printed.gray)).not.toBeNull();
    // Folded in three: the top panel's lower side is the fold, a change of only 8 per cent.
    const folded = look({ corners: page, creases: { at: [1 / 3, 2 / 3], shade: 0.08 } });
    const panel: Corners = { tl: page.tl, tr: page.tr, br: { x: page.br.x, y: 15 + 270 / 3 }, bl: { x: page.bl.x, y: 15 + 270 / 3 } };
    expect(judgeQuad(panel, folded.map, folded.gray)).toBeNull();
    // The folded page itself passes: a fold is a change one way, not a gap.
    expect(judgeQuad(page, folded.map, folded.gray)).not.toBeNull();
  });

  it('refuses an outline round two pages side by side with a gap between them', () => {
    for (const gap of [3, 8]) {
      const a = pageCorners(200, 80 - gap / 4, 300, 130 - gap / 2, 0);
      const b = pageCorners(200, 220 + gap / 4, 300, 130 - gap / 2, 0);
      const both: Corners = { tl: a.tl, tr: a.tr, br: b.br, bl: b.bl };
      const { gray, map } = look({ corners: a, secondPage: b });
      expect(judgeQuad(both, map, gray), `gap ${gap}`).toBeNull();
      expect(judgeQuad(a, map, gray), `gap ${gap}`).not.toBeNull();
    }
  });
  it('refuses an outline round two pages that overlap at one end, the gap between them a closing wedge', () => {
    const a = pageCorners(200, 80, 300, 130, 0);
    // The lower page's top-right corner is tucked under the upper page.
    const b: Corners = { tl: { x: 50, y: 175 }, tr: { x: 350, y: 140 }, br: { x: 350, y: 290 }, bl: { x: 50, y: 290 } };
    const { gray, map } = look({ corners: a, secondPage: b });
    expect(judgeQuad({ tl: a.tl, tr: a.tr, br: b.br, bl: b.bl }, map, gray)).toBeNull();
  });
});

describe('judgeCutOff', () => {
  it('calls the visible part of a page cut off when it meets the photo edge and its other sides are on edges', () => {
    // The page's top-right corner is outside the photo: five corners seen.
    const page = pageCorners(300, 150, 240, 220, 8);
    const { map } = look({ corners: page });
    const edgePoints: Point[] = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (map.edges[y * W + x]) edgePoints.push({ x: x + 0.5, y: y + 0.5 });
    const judged = judgeCutOff(convexHull(edgePoints), map);
    expect(judged).toMatchObject({ corners: null, cutOff: true });
    expect(judged!.score).toBeGreaterThan(0.2);
  });

  it('says nothing for an outline away from the photo edge, or with only two sides seen', () => {
    const inside = pageCorners(200, 150, 200, 220, 3);
    const seen = look({ corners: inside });
    expect(judgeCutOff(ring(inside), seen.map)).toBeNull();
    // A page taller than the photo: only its left and right sides are seen.
    const tall = pageCorners(200, 150, 200, 400, 0);
    const two = look({ corners: tall });
    expect(
      judgeCutOff(
        [
          { x: 100, y: 0 },
          { x: 300, y: 0 },
          { x: 300, y: H },
          { x: 100, y: H },
        ],
        two.map,
      ),
    ).toBeNull();
  });
});
