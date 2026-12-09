// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Corners, Point } from './geometry.ts';
import { bestQuad, components, convexHull, quadArea } from './outline.ts';
import { pageCorners } from './testImages.ts';

const near = (a: Point, b: Point, tolerance: number) => Math.hypot(a.x - b.x, a.y - b.y) <= tolerance;
const KEYS = ['tl', 'tr', 'br', 'bl'] as const;
const expectCorners = (found: Corners | null, truth: Corners, tolerance: number) => {
  expect(found).not.toBeNull();
  for (const k of KEYS)
    expect(near(found![k], truth[k], tolerance), `${k}: ${JSON.stringify(found![k])} vs ${JSON.stringify(truth[k])}`).toBe(true);
};

describe('components', () => {
  it('groups touching pixels, corners included, and drops groups smaller than asked', () => {
    const mask = { width: 6, height: 4, data: new Uint8Array(24) };
    // A diagonal of three pixels (one group, touching at corners), and a single pixel on its own.
    for (const [x, y] of [
      [0, 0],
      [1, 1],
      [2, 2],
      [5, 0],
    ])
      mask.data[y! * 6 + x!] = 1;
    const groups = components(mask, 1);
    expect(groups.map((g) => [...g.pixels].sort((a, b) => a - b))).toEqual([[0, 7, 14], [5]]);
    expect(groups[0]).toMatchObject({ minX: 0, minY: 0, maxX: 2, maxY: 2 });
    expect(components(mask, 2).map((g) => g.pixels.length)).toEqual([3]);
  });
});

describe('convexHull and bestQuad', () => {
  it('finds the convex hull and the four corners of the largest quadrilateral, in order', () => {
    const square = [
      { x: 10, y: 10 },
      { x: 90, y: 12 },
      { x: 88, y: 70 },
      { x: 12, y: 68 },
    ];
    const inside = Array.from({ length: 50 }, (_, i) => ({ x: 20 + ((i * 7) % 60), y: 20 + ((i * 13) % 40) }));
    const hull = convexHull([...inside, ...square, { x: 50, y: 11 }]);
    // Clockwise on the screen, starting anywhere; only the four corners remain (the point on the top side is dropped).
    expect(hull).toHaveLength(4);
    expect(new Set(hull.map((p) => `${p.x},${p.y}`))).toEqual(new Set(square.map((p) => `${p.x},${p.y}`)));
    expect(quadArea(hull)).toBeGreaterThan(0);
    expect(bestQuad(hull)).toEqual({ tl: square[0], tr: square[1], br: square[2], bl: square[3] });
  });

  it('picks the page corners from a rounded outline with many points, for a page turned either way', () => {
    for (const turn of [-30, -10, 0, 15, 40]) {
      const truth = pageCorners(100, 80, 120, 90, turn);
      // A blunted outline: each corner cut off by 3 pixels, with points all along the sides.
      const outline: Point[] = [];
      for (let i = 0; i < 4; i++) {
        const a = truth[KEYS[i]!],
          b = truth[KEYS[(i + 1) % 4]!];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        for (let d = 3; d <= len - 3; d += 2) outline.push({ x: a.x + ((b.x - a.x) * d) / len, y: a.y + ((b.y - a.y) * d) / len });
      }
      expectCorners(bestQuad(convexHull(outline)), truth, 4.5);
    }
    expect(
      bestQuad([
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 0, y: 1 },
      ]),
    ).toBeNull();
  });
});
