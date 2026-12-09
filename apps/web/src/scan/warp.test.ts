import { describe, expect, it, vi } from 'vitest';
import type { Corners } from './geometry.ts';
import type { RgbaImage } from './image.ts';
import { homography, outputSize, warpInStrips, type Matrix3 } from './warp.ts';
import { seeded } from './testImages.ts';

function apply(m: Matrix3, x: number, y: number): [number, number] {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}

// An independent forward renderer: a page is the square (u, v) in 0..1, seen through a perspective camera
// x = (a u + b v + c) / (g u + h v + 1), y = (d u + e v + f) / (g u + h v + 1). A photo pixel is traced back to (u, v) with the
// inverse matrix (worked out here by cofactors) and painted by `paint`; each pixel averages 3 by 3 samples.
const CAM = { a: 400, b: 60, c: 100, d: 30, e: 560, f: 80, g: 0.0005, h: 0.0003 };
function camera(): {
  corners: Corners;
  render: (w: number, h: number, paint: (u: number, v: number) => [number, number, number]) => RgbaImage;
} {
  const { a, b, c, d, e, f, g, h } = CAM;
  const fwd = (u: number, v: number) => {
    const s = g * u + h * v + 1;
    return { x: (a * u + b * v + c) / s, y: (d * u + e * v + f) / s };
  };
  // Inverse of [[a b c],[d e f],[g h 1]].
  const m = [a, b, c, d, e, f, g, h, 1];
  const det = m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) - m[1]! * (m[3]! * m[8]! - m[5]! * m[6]!) + m[2]! * (m[3]! * m[7]! - m[4]! * m[6]!);
  const inv = [
    m[4]! * m[8]! - m[5]! * m[7]!,
    m[2]! * m[7]! - m[1]! * m[8]!,
    m[1]! * m[5]! - m[2]! * m[4]!,
    m[5]! * m[6]! - m[3]! * m[8]!,
    m[0]! * m[8]! - m[2]! * m[6]!,
    m[2]! * m[3]! - m[0]! * m[5]!,
    m[3]! * m[7]! - m[4]! * m[6]!,
    m[1]! * m[6]! - m[0]! * m[7]!,
    m[0]! * m[4]! - m[1]! * m[3]!,
  ].map((x) => x / det);
  const back = (x: number, y: number) => {
    const s = inv[6]! * x + inv[7]! * y + inv[8]!;
    return { u: (inv[0]! * x + inv[1]! * y + inv[2]!) / s, v: (inv[3]! * x + inv[4]! * y + inv[5]!) / s };
  };
  const corners: Corners = { tl: fwd(0, 0), tr: fwd(1, 0), br: fwd(1, 1), bl: fwd(0, 1) };
  const render = (w: number, ht: number, paint: (u: number, v: number) => [number, number, number]): RgbaImage => {
    const data = new Uint8ClampedArray(w * ht * 4);
    for (let y = 0; y < ht; y++) {
      for (let x = 0; x < w; x++) {
        const sum = [0, 0, 0];
        for (let sy = 0; sy < 3; sy++) {
          for (let sx = 0; sx < 3; sx++) {
            const { u, v } = back(x + (sx + 0.5) / 3, y + (sy + 0.5) / 3);
            const col = u >= 0 && u <= 1 && v >= 0 && v <= 1 ? paint(u, v) : ([30, 30, 30] as [number, number, number]);
            for (let k = 0; k < 3; k++) sum[k]! += col[k]!;
          }
        }
        const i = (y * w + x) * 4;
        for (let k = 0; k < 3; k++) data[i + k] = Math.round(sum[k]! / 9);
        data[i + 3] = 255;
      }
    }
    return { width: w, height: ht, data };
  };
  return { corners, render };
}

const grid = (u: number, v: number): [number, number, number] => {
  const line = (t: number) => Math.abs(t * 8 - Math.round(t * 8)) < 0.012;
  return line(u) || line(v) ? [20, 20, 20] : [220, 220, 220];
};
const at = (img: RgbaImage, x: number, y: number) => {
  const i = (y * img.width + x) * 4;
  return [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!];
};

describe('homography', () => {
  it('maps the four corners exactly', () => {
    const { corners } = camera();
    const m = homography(corners, 500, 700);
    const pairs: [number, number, keyof Corners][] = [
      [0, 0, 'tl'],
      [500, 0, 'tr'],
      [500, 700, 'br'],
      [0, 700, 'bl'],
    ];
    for (const [x, y, k] of pairs) {
      const [px, py] = apply(m, x, y);
      expect(px).toBeCloseTo(corners[k].x, 6);
      expect(py).toBeCloseTo(corners[k].y, 6);
    }
  });
});

describe('outputSize', () => {
  const rect = (w: number, h: number): Corners => ({ tl: { x: 0, y: 0 }, tr: { x: w, y: 0 }, br: { x: w, y: h }, bl: { x: 0, y: h } });
  it('takes the longer of each pair of sides', () => {
    // top 100, bottom 130 (so 130 wide); left 200, right sqrt(30^2 + 200^2) = 202.2 (so 202 tall)
    const c: Corners = { tl: { x: 0, y: 0 }, tr: { x: 100, y: 0 }, br: { x: 130, y: 200 }, bl: { x: 0, y: 200 } };
    expect(outputSize(c)).toEqual({ width: 130, height: 202 });
  });
  it('caps the longer side at 3000 and keeps the proportions', () => {
    expect(outputSize(rect(6000, 4500))).toEqual({ width: 3000, height: 2250 });
  });
  it('never enlarges a small page', () => {
    expect(outputSize(rect(300, 400))).toEqual({ width: 300, height: 400 });
  });
  it('caps at the given long edge', () => {
    expect(outputSize(rect(1000, 500), 200)).toEqual({ width: 200, height: 100 });
  });
});

describe('warpInStrips', () => {
  it('returns the same pixels for a page that already fills the picture square-on', async () => {
    const rng = seeded(5);
    const src: RgbaImage = { width: 37, height: 29, data: new Uint8ClampedArray(37 * 29 * 4) };
    for (let i = 0; i < src.data.length; i++) src.data[i] = Math.floor(rng() * 256);
    const full: Corners = { tl: { x: 0, y: 0 }, tr: { x: 37, y: 0 }, br: { x: 37, y: 29 }, bl: { x: 0, y: 29 } };
    const out = await warpInStrips(src, full, { width: 37, height: 29 }, 64, async () => {});
    expect(Array.from(out.data)).toEqual(Array.from(src.data));
  });

  it('straightens a slanted page so its grid lines come out straight', async () => {
    const { corners, render } = camera();
    const photo = render(620, 700, grid);
    const size = outputSize(corners);
    const out = await warpInStrips(photo, corners, size, 64, async () => {});
    expect(out.width).toBe(size.width);
    // Where the dark of the vertical line k/8 sits (centre of darkness within a window), on rows well clear of the horizontal lines.
    const rows = [0.05, 0.2, 0.4, 0.6, 0.8, 0.95]
      .map((t) => Math.round(t * (out.height - 1)))
      .filter((y) => Math.abs((((y / out.height) * 8) % 1) - 0) > 0.08 && Math.abs((((y / out.height) * 8) % 1) - 1) > 0.08);
    expect(rows.length).toBeGreaterThanOrEqual(4);
    for (const k of [2, 4, 6]) {
      const want = (k / 8) * out.width;
      const found = rows.map((y) => {
        let sw = 0,
          sx = 0;
        for (let x = Math.round(want - 0.04 * out.width); x <= Math.round(want + 0.04 * out.width); x++) {
          const dark = 255 - at(out, x, y)[0]!;
          sw += dark;
          sx += dark * (x + 0.5);
        }
        return sx / sw;
      });
      expect(Math.max(...found) - Math.min(...found)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(found[0]! - want)).toBeLessThanOrEqual(2);
    }
  });

  it('keeps colours: red, blue and yellow patches keep their colour and a grey page stays grey', async () => {
    const { corners, render } = camera();
    const patches: [number, number, [number, number, number]][] = [
      [0.2, 0.2, [200, 30, 40]],
      [0.7, 0.3, [30, 50, 190]],
      [0.45, 0.7, [230, 210, 20]],
    ];
    const colourPaint = (u: number, v: number): [number, number, number] => {
      for (const [pu, pv, col] of patches) if (Math.abs(u - pu) < 0.1 && Math.abs(v - pv) < 0.08) return col;
      return [235, 235, 235];
    };
    const size = outputSize(corners);
    const out = await warpInStrips(render(620, 700, colourPaint), corners, size, 64, async () => {});
    for (const [pu, pv, col] of patches) {
      const centre = at(out, Math.round(pu * out.width), Math.round(pv * out.height));
      centre.forEach((value, k) => expect(Math.abs(value - col[k]!)).toBeLessThanOrEqual(2));
    }
    const grey = await warpInStrips(render(620, 700, grid), corners, size, 64, async () => {});
    for (let i = 0; i < grey.data.length; i += 4) {
      expect(Math.abs(grey.data[i]! - grey.data[i + 1]!)).toBeLessThanOrEqual(1);
      expect(Math.abs(grey.data[i]! - grey.data[i + 2]!)).toBeLessThanOrEqual(1);
    }
  });

  it("never makes a value outside the photo's own range, and leaves the photo untouched", async () => {
    const rng = seeded(9);
    const src: RgbaImage = { width: 80, height: 60, data: new Uint8ClampedArray(80 * 60 * 4) };
    for (let i = 0; i < src.data.length; i++) src.data[i] = i % 4 === 3 ? 255 : 90 + Math.floor(rng() * 61); // 90 to 150
    const before = Uint8ClampedArray.from(src.data);
    const slanted: Corners = { tl: { x: 5, y: 8 }, tr: { x: 70, y: 2 }, br: { x: 78, y: 55 }, bl: { x: 2, y: 58 } };
    const out = await warpInStrips(src, slanted, { width: 90, height: 70 }, 64, async () => {});
    for (let i = 0; i < out.data.length; i += 4) {
      for (let k = 0; k < 3; k++) {
        expect(out.data[i + k]!).toBeGreaterThanOrEqual(90);
        expect(out.data[i + k]!).toBeLessThanOrEqual(150);
      }
    }
    expect(out.data).not.toBe(src.data);
    expect(Array.from(src.data)).toEqual(Array.from(before));
  });

  it('pauses between strips', async () => {
    const src: RgbaImage = { width: 10, height: 10, data: new Uint8ClampedArray(400).fill(128) };
    const full: Corners = { tl: { x: 0, y: 0 }, tr: { x: 10, y: 0 }, br: { x: 10, y: 10 }, bl: { x: 0, y: 10 } };
    const pause = vi.fn(async () => {});
    await warpInStrips(src, full, { width: 10, height: 200 }, 64, pause);
    expect(pause).toHaveBeenCalledTimes(Math.ceil(200 / 64) - 1);
    const none = vi.fn(async () => {});
    await warpInStrips(src, full, { width: 10, height: 64 }, 64, none);
    expect(none).not.toHaveBeenCalled();
  });
});
