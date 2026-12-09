// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { canny, dilate3, EDGE_FLOOR, erode3, gaussianBlur5, sobel } from './edges.ts';
import type { GrayImage } from './image.ts';
import { drawScene, pageCorners } from './testImages.ts';

const flat = (width: number, height: number, v: number): GrayImage => ({ width, height, data: new Uint8Array(width * height).fill(v) });
const at = (img: { width: number }, x: number, y: number) => y * img.width + x;

/** Distance from a point to the outline of an upright rectangle. */
const toOutline = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) => {
  const inside = x >= x0 && x <= x1 && y >= y0 && y <= y1;
  const dx = Math.max(x0 - x, 0, x - x1),
    dy = Math.max(y0 - y, 0, y - y1);
  return inside ? Math.min(x - x0, x1 - x, y - y0, y1 - y) : Math.hypot(dx, dy);
};

describe('gaussianBlur5', () => {
  it('leaves a flat picture flat and softens a step without moving it', () => {
    expect(gaussianBlur5(flat(9, 7, 123)).data.every((v) => v === 123)).toBe(true);
    const step: GrayImage = { width: 10, height: 3, data: new Uint8Array(30).map((_, i) => (i % 10 < 5 ? 0 : 160)) };
    const row = [...gaussianBlur5(step).data.slice(10, 20)];
    // [1 4 6 4 1] / 16 across the step: 0, 0, 0, 10, 50, 110, 150, 160, ...: halfway (80) between pixels 4 and 5.
    expect(row).toEqual([0, 0, 0, 10, 50, 110, 150, 160, 160, 160]);
  });
});

describe('sobel', () => {
  it('gives the strength and the direction of the change: across for an upright edge, down for a level one', () => {
    const upright: GrayImage = { width: 8, height: 8, data: new Uint8Array(64).map((_, i) => (i % 8 < 4 ? 0 : 100)) };
    const s = sobel(upright);
    expect(s.magnitude[at(upright, 4, 4)]).toBe(400);
    expect(s.direction[at(upright, 4, 4)]).toBe(0); // 0 degrees: the brightness changes across
    const level: GrayImage = { width: 8, height: 8, data: new Uint8Array(64).map((_, i) => (i < 32 ? 0 : 100)) };
    expect(sobel(level).direction[at(level, 4, 4)]).toBe(128); // 90 degrees: it changes downwards
    expect(sobel(flat(8, 8, 50)).magnitude.every((m) => m === 0)).toBe(true);
  });
});

describe('canny', () => {
  it('finds the edges of a light square on a dark background and nothing on a flat picture', () => {
    const { gray } = drawScene({ width: 120, height: 100, corners: pageCorners(60, 50, 60, 40), page: 220, background: 40 });
    const { edges } = canny(gaussianBlur5(gray));
    let count = 0;
    let onOutline = 0;
    for (let y = 0; y < 100; y++) {
      for (let x = 0; x < 120; x++) {
        if (!edges[at(gray, x, y)]) continue;
        count++;
        // Every edge pixel sits on the square's outline (its centre within a pixel of it).
        expect(toOutline(x + 0.5, y + 0.5, 30, 30, 90, 70), `${x},${y}`).toBeLessThanOrEqual(1);
        onOutline++;
      }
    }
    // ... and the outline (200 pixels round) is traced almost all the way round, one pixel thick.
    expect(onOutline).toBe(count);
    expect(count).toBeGreaterThan(190);
    expect(count).toBeLessThan(215);
    expect(canny(gaussianBlur5(flat(50, 40, 90))).edges.every((v) => v === 0)).toBe(true);
  });

  it('ignores a change too faint to trust and keeps one of 25 grey levels', () => {
    const faint = drawScene({ width: 120, height: 100, corners: pageCorners(60, 50, 60, 40), page: 228, background: 220 });
    expect(canny(gaussianBlur5(faint.gray)).edges.some((v) => v === 1)).toBe(false);
    const receipt = drawScene({ width: 120, height: 100, corners: pageCorners(60, 50, 60, 40), page: 235, background: 210 });
    expect(canny(gaussianBlur5(receipt.gray)).edges.filter((v) => v === 1).length).toBeGreaterThan(190);
    // The floor is what separates the two: a step of 8 levels peaks below it, one of 25 well above it.
    expect(EDGE_FLOOR).toBeGreaterThan(8 * 2.5);
    expect(EDGE_FLOOR).toBeLessThan(25 * 2.5 * 0.8);
  });

  it('sets its thresholds from the picture when none are given: the 90th percentile, at least the floor', () => {
    const { gray } = drawScene({ width: 120, height: 100, corners: pageCorners(60, 50, 60, 40), page: 220, background: 40 });
    const blurred = gaussianBlur5(gray);
    expect(canny(blurred).high).toBe(EDGE_FLOOR); // most of this picture is flat
    expect(canny(blurred).low).toBe(EDGE_FLOOR / 2);
    // On a picture with a change everywhere the percentile wins.
    const busy: GrayImage = { width: 40, height: 40, data: new Uint8Array(1600).map((_, i) => ((i % 40) % 4 < 2 ? 0 : 200)) };
    expect(canny(busy).high).toBeGreaterThan(EDGE_FLOOR);
    expect(canny(blurred, 10, 300).high).toBe(300);
  });
});

describe('dilate3 and erode3', () => {
  it('joins a one-pixel gap in an edge', () => {
    const mask = { width: 12, height: 5, data: new Uint8Array(60) };
    for (let x = 1; x < 11; x++) if (x !== 6) mask.data[at(mask, x, 2)] = 1;
    const grown = dilate3(mask);
    expect(grown.data[at(mask, 6, 2)]).toBe(1);
    expect(grown.data[at(mask, 0, 0)]).toBe(0);
    expect(grown.data[at(mask, 0, 1)]).toBe(1);
    expect(mask.data[at(mask, 6, 2)]).toBe(0); // the mask it was given is unchanged
  });

  it('shrinks a shape by one pixel all round, and removes a one-pixel line', () => {
    const mask = { width: 10, height: 10, data: new Uint8Array(100) };
    for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) mask.data[at(mask, x, y)] = 1;
    for (let x = 0; x < 10; x++) mask.data[at(mask, x, 0)] = 1;
    const shrunk = erode3(mask);
    expect(shrunk.data.reduce((n, v) => n + v, 0)).toBe(16);
    expect(shrunk.data[at(mask, 3, 3)]).toBe(1);
    expect(shrunk.data[at(mask, 2, 2)]).toBe(0);
    expect(shrunk.data[at(mask, 5, 0)]).toBe(0);
  });
});
