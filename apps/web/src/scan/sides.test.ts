// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { canny, gaussianBlur5, type EdgeMap } from './edges.ts';
import type { Corners, Point } from './geometry.ts';
import { edgeSupport, fitSides, sideEvidence } from './sides.ts';
import { drawScene, pageCorners } from './testImages.ts';

const near = (a: Point, b: Point, tolerance: number) => Math.hypot(a.x - b.x, a.y - b.y) <= tolerance;
const KEYS = ['tl', 'tr', 'br', 'bl'] as const;
const expectCorners = (found: Corners | null, truth: Corners, tolerance: number) => {
  expect(found).not.toBeNull();
  for (const k of KEYS)
    expect(near(found![k], truth[k], tolerance), `${k}: ${JSON.stringify(found![k])} vs ${JSON.stringify(truth[k])}`).toBe(true);
};
const edgesOf = (corners: Corners, width = 200, height = 160, bow = 0): EdgeMap =>
  canny(gaussianBlur5(drawScene({ width, height, corners, page: 225, background: 50, bow }).gray));

describe('edgeSupport', () => {
  it('measures how much of each side lies on an edge', () => {
    const truth = pageCorners(100, 80, 120, 90, 8);
    const map = edgesOf(truth);
    for (const s of edgeSupport(truth, map)) expect(s).toBeGreaterThan(0.95);
    // A quadrilateral 6 pixels outside the page has almost nothing under it.
    const outside = pageCorners(100, 80, 132, 102, 8);
    for (const s of edgeSupport(outside, map)) expect(s).toBeLessThan(0.1);
    // Remove the edge pixels along the lower half of the right side: that side is half supported.
    const cut = { ...map, edges: map.edges.slice() };
    const mid = { x: (truth.tr.x + truth.br.x) / 2, y: (truth.tr.y + truth.br.y) / 2 };
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const nearRight = Math.abs((x - mid.x) * Math.cos((8 * Math.PI) / 180) + (y - mid.y) * Math.sin((8 * Math.PI) / 180)) < 4;
        if (nearRight && y > mid.y) cut.edges[y * map.width + x] = 0;
      }
    }
    const [top, right, bottom, left] = edgeSupport(truth, cut);
    expect(right).toBeGreaterThan(0.4);
    expect(right).toBeLessThan(0.6);
    expect(Math.min(top, bottom, left)).toBeGreaterThan(0.95);
  });

  it('counts only edges that run along the side, not edges that cross it', () => {
    // Upright stripes 4 pixels apart: edges everywhere along a level line, but all of them cross it.
    const width = 80,
      height = 40;
    const gray = { width, height, data: new Uint8Array(width * height).map((_, i) => ((i % width) % 8 < 4 ? 40 : 200)) };
    const map = canny(gaussianBlur5(gray));
    const level = { tl: { x: 10, y: 10 }, tr: { x: 70, y: 10 }, br: { x: 70, y: 30 }, bl: { x: 10, y: 30 } };
    const [top, right, bottom, left] = edgeSupport(level, map);
    expect(top).toBe(0);
    expect(bottom).toBe(0);
    expect(Math.min(right, left)).toBeGreaterThan(0.95);
  });
});

describe('fitSides', () => {
  it('refits a side to its edge pixels for a more accurate corner', () => {
    const truth = pageCorners(100.3, 79.6, 121.4, 88.7, 11);
    const map = edgesOf(truth);
    const rough: Corners = {
      tl: { x: truth.tl.x + 2, y: truth.tl.y - 1.5 },
      tr: { x: truth.tr.x - 1.5, y: truth.tr.y - 2 },
      br: { x: truth.br.x + 1.8, y: truth.br.y + 1 },
      bl: { x: truth.bl.x - 1, y: truth.bl.y + 2 },
    };
    expectCorners(fitSides(rough, map), truth, 0.3);
  });

  it('finds the edge from an outline whose corner is 4 pixels inside the page, as the hull of the edge pixels gives', () => {
    const truth = pageCorners(150.4, 119.7, 201.3, 151.8, -14);
    const map = edgesOf(truth, 300, 240);
    // The bottom side moved into the page: 4 pixels at the bottom-right corner and 2.5 at the bottom-left one.
    const len = Math.hypot(truth.br.x - truth.bl.x, truth.br.y - truth.bl.y);
    const up = { x: (truth.br.y - truth.bl.y) / len, y: -(truth.br.x - truth.bl.x) / len };
    const rough: Corners = {
      ...truth,
      br: { x: truth.br.x + up.x * 4, y: truth.br.y + up.y * 4 },
      bl: { x: truth.bl.x + up.x * 2.5, y: truth.bl.y + up.y * 2.5 },
    };
    expect(up.y).toBeLessThan(0); // into the page
    expect(edgeSupport(rough, map)[2]).toBeLessThan(0.6);
    expectCorners(fitSides(rough, map), truth, 0.3);
  });

  it('keeps a side as it was when too few edge pixels lie along it', () => {
    const truth = pageCorners(100, 80, 120, 90, 0);
    const map = edgesOf(truth);
    // Nothing along the bottom side.
    const cut = { ...map, edges: map.edges.map((v, i) => (Math.floor(i / map.width) > 115 ? 0 : v)) };
    const rough: Corners = { ...truth, br: { x: truth.br.x, y: truth.br.y + 3 }, bl: { x: truth.bl.x, y: truth.bl.y + 3 } };
    const fitted = fitSides(rough, cut);
    // The left and right sides are refitted; the bottom corners stay on the old bottom side, where it meets them.
    expect(fitted.bl.y).toBeCloseTo(truth.bl.y + 3, 6);
    expect(fitted.br.y).toBeCloseTo(truth.br.y + 3, 6);
    expect(near(fitted.tl, truth.tl, 0.3)).toBe(true);
    expect(near(fitted.tr, truth.tr, 0.3)).toBe(true);
    expect(Math.abs(fitted.bl.x - truth.bl.x)).toBeLessThan(0.3);
  });
});

describe('sideEvidence', () => {
  it('follows a side that bows out by up to 3 per cent, but not one bowed in, or whose corner is wrong', () => {
    const truth = pageCorners(150, 120, 200, 160, 6);
    for (const bow of [0.01, 0.02, 0.03]) {
      const [top, right, bottom, left] = edgeSupport(truth, edgesOf(truth, 300, 240, bow));
      expect(right, `bow ${bow}`).toBeGreaterThan(0.9);
      expect(Math.min(top, bottom, left)).toBeGreaterThan(0.95);
    }
    // A bow of 6 per cent is too much, and so is 2 per cent inwards (the dip where two touching pages meet).
    expect(edgeSupport(truth, edgesOf(truth, 300, 240, 0.06))[1]).toBeLessThan(0.6);
    // (On a side 320 pixels long, 2 per cent is 6.4 pixels.)
    const large = pageCorners(300, 240, 400, 320, 6);
    expect(edgeSupport(large, edgesOf(large, 600, 480, -0.02))[1]).toBeLessThan(0.6);
    // A dip of 1.6 pixels (half a per cent) is still the side.
    expect(edgeSupport(large, edgesOf(large, 600, 480, -0.005))[1]).toBeGreaterThan(0.9);
    // A straight page, but the outline's bottom-right corner 3 per cent of the side's length (6 pixels) too low.
    const straight = edgesOf(truth, 300, 240);
    const wrong = { ...truth, br: { x: truth.br.x, y: truth.br.y + 6 } };
    const [, right, bottom] = edgeSupport(wrong, straight);
    expect(Math.min(right, bottom)).toBeLessThan(0.6);
  });

  it('measures the change in shade across each side where its edge is, paper against table, not a printed line', () => {
    const truth = pageCorners(150, 120, 200, 160, 6);
    const { gray } = drawScene({ width: 300, height: 240, corners: truth, page: 225, background: 50, bow: 0.03, bowSide: 'right' });
    const map = canny(gaussianBlur5(gray));
    // Every side, the bowed one included (its shade is read either side of the edge as it bends), steps by 175.
    for (const e of sideEvidence(truth, map, undefined, gray)) expect(Math.abs(e.step - 175)).toBeLessThan(3);
    // Without the picture, no step is measured.
    expect(sideEvidence(truth, map).map((e) => e.step)).toEqual([0, 0, 0, 0]);
    // A box printed on the paper: paper on both sides of its lines.
    const paper = { width: 300, height: 240, data: new Uint8Array(300 * 240).fill(225) };
    const box = pageCorners(150, 120, 160, 120, 0);
    for (let x = 70; x < 230; x++) for (const y of [60, 61, 179, 180]) paper.data[y * 300 + x] = 30;
    for (let y = 60; y < 181; y++) for (const x of [70, 71, 229, 230]) paper.data[y * 300 + x] = 30;
    const boxEdges = canny(gaussianBlur5(paper));
    for (const e of sideEvidence(box, boxEdges, undefined, paper)) {
      expect(e.hits / e.counted).toBeGreaterThan(0.9);
      expect(e.step).toBeLessThan(2);
    }
  });

  it('does not count the points along the edge of the photo', () => {
    // A page whose right side is beyond the photo: the outline's right side runs down the photo's edge.
    const truth = pageCorners(250, 120, 200, 160, 0);
    const map = edgesOf(truth, 300, 240);
    const seen: Corners = { tl: truth.tl, tr: { x: 300, y: truth.tr.y }, br: { x: 300, y: truth.br.y }, bl: truth.bl };
    const plain = sideEvidence(seen, map);
    expect(plain[1]!.hits).toBe(0);
    expect(plain[1]!.counted).toBeGreaterThan(150);
    const banded = sideEvidence(seen, map, { x: 3, y: 2.4 });
    expect(banded[1]).toEqual({ hits: 0, counted: 0, step: 0 });
    // The top and bottom sides are counted up to the band, and lie on their edges.
    for (const side of [banded[0]!, banded[2]!]) {
      expect(side.counted).toBeGreaterThan(140);
      expect(side.counted).toBeLessThan(150);
      expect(side.hits / side.counted).toBeGreaterThan(0.95);
    }
  });
});
