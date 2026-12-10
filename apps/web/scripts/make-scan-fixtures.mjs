// Draws the photos the phone journeys use (e2e/fixtures). Run by hand: pnpm --filter @manila/web scan-fixtures
// The files are committed; a build never runs this. The drawing is its own small inverse-perspective routine in plain
// JavaScript, independent of scan/warp.ts, so the tests do not check the scanner with itself.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'e2e', 'fixtures');
await mkdir(out, { recursive: true });

const W = 1500;
const H = 2000;

// 5 by 7 letters for the big "PAGE n".
const GLYPHS = {
  P: ['1111.', '1...1', '1...1', '1111.', '1....', '1....', '1....'],
  A: ['.111.', '1...1', '1...1', '11111', '1...1', '1...1', '1...1'],
  G: ['.1111', '1....', '1....', '1.111', '1...1', '1...1', '.1111'],
  E: ['11111', '1....', '1....', '1111.', '1....', '1....', '11111'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
  1: ['..1..', '.11..', '..1..', '..1..', '..1..', '..1..', '.111.'],
  2: ['.111.', '1...1', '....1', '...1.', '..1..', '.1...', '11111'],
  3: ['1111.', '....1', '....1', '.111.', '....1', '....1', '1111.'],
};

/** The 3 by 3 matrix taking the unit square to the quad (corners in order tl, tr, br, bl). */
function squareToQuad([p0, p1, p2, p3]) {
  const dx1 = p1.x - p2.x,
    dx2 = p3.x - p2.x,
    dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y,
    dy2 = p3.y - p2.y,
    dy3 = p0.y - p1.y + p2.y - p3.y;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / den;
  const h = (dx1 * dy3 - dx3 * dy1) / den;
  return [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h, 1];
}
function invert(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h,
    B = -(d * i - f * g),
    C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
}

/** What the page shows at (u, v) in 0..1: white paper with big lettering and lines of "text". */
function paper(u, v, label) {
  const chars = [...label];
  const cell = 0.78 / (chars.length * 6);
  if (v > 0.07 && v < 0.07 + 7 * cell * 0.66) {
    const col = Math.floor((u - 0.11) / cell),
      row = Math.floor((v - 0.07) / (cell * 0.66));
    const ch = chars[Math.floor(col / 6)];
    if (col >= 0 && col % 6 < 5 && ch && GLYPHS[ch]?.[row]?.[col % 6] === '1') return 20;
  }
  for (let k = 0; k < 22; k++) {
    const top = 0.3 + k * 0.03;
    if (v > top && v < top + 0.011 && u > 0.1 && u < 0.9 - ((k * 37) % 5) * 0.06) return 90;
  }
  return 255;
}

/** A grey-scale-looking colour photo: the table, and the page where the quad covers it. */
function photo(quad, label, table = [58, 48, 42]) {
  const inv = invert(squareToQuad(quad));
  const raw = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const w = inv[6] * x + inv[7] * y + inv[8];
      const u = (inv[0] * x + inv[1] * y + inv[2]) / w;
      const v = (inv[3] * x + inv[4] * y + inv[5]) / w;
      const o = (y * W + x) * 3;
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
        const s = label === null ? 255 : paper(u, v, label);
        raw[o] = s;
        raw[o + 1] = s;
        raw[o + 2] = s;
      } else {
        // a little wood grain so the table is not flat
        const n = table[0] > 200 ? 0 : ((x * 7 + y * 13) % 11) - 5;
        raw[o] = table[0] + n;
        raw[o + 1] = table[1] + n;
        raw[o + 2] = table[2] + n;
      }
    }
  }
  return raw;
}
const jpeg = (raw) => sharp(raw, { raw: { width: W, height: H, channels: 3 } });

// The corners in the upright 1500 by 2000 picture, about Letter proportions (8.5 by 11) with a mild slant.
const Q1 = [
  { x: 250, y: 260 },
  { x: 1250, y: 300 },
  { x: 1215, y: 1640 },
  { x: 205, y: 1590 },
];
const Q2 = [
  { x: 230, y: 300 },
  { x: 1240, y: 250 },
  { x: 1270, y: 1620 },
  { x: 260, y: 1680 },
];
const Q3 = [
  { x: 280, y: 240 },
  { x: 1260, y: 270 },
  { x: 1240, y: 1600 },
  { x: 240, y: 1570 },
];

const corners = {};
const record = (name, q) => (corners[name] = { tl: q[0], tr: q[1], br: q[2], bl: q[3] });

await jpeg(photo(Q1, 'PAGE 1')).jpeg({ quality: 90 }).toFile(join(out, 'table-page-1.jpg'));
record('table-page-1.jpg', Q1);
await jpeg(photo(Q2, 'PAGE 2')).jpeg({ quality: 90 }).toFile(join(out, 'table-page-2.jpg'));
record('table-page-2.jpg', Q2);

// Stored sideways (2000 by 1500) and tagged orientation 6, as a phone held upright stores a photo.
await jpeg(photo(Q3, 'PAGE 3')).rotate(270).withMetadata({ orientation: 6 }).jpeg({ quality: 90 }).toFile(join(out, 'table-exif6.jpg'));
record('table-exif6.jpg', Q3); // in the upright picture

// A blank white page on a white table: no edge to find.
const WQ = [
  { x: 250, y: 260 },
  { x: 1250, y: 260 },
  { x: 1250, y: 1540 },
  { x: 250, y: 1540 },
];
await jpeg(photo(WQ, null, [254, 254, 254]))
  .jpeg({ quality: 90 })
  .toFile(join(out, 'white-on-white.jpg'));

// 8000 by 6000 drawn in plain shapes, so the file stays small.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="8000" height="6000"><rect width="8000" height="6000" fill="#3a302a"/><polygon points="1600,700 6500,900 6300,5200 1500,5000" fill="#fff"/><rect x="2200" y="1400" width="3200" height="300" fill="#222"/></svg>`;
await sharp(Buffer.from(svg)).jpeg({ quality: 80 }).toFile(join(out, 'page-huge.jpg'));

await writeFile(join(out, 'corners.json'), JSON.stringify(corners, null, 2) + '\n');
console.log('Wrote', Object.keys(corners).join(', '), 'white-on-white.jpg, page-huge.jpg');
