// Sizes and drawing steps for the scanner (plan 2, D4 and D7). Plain arithmetic: no drawing, no browser.

/** The photo is drawn upright on one surface at most this long (about a 12-megapixel photo; an iPhone allows 16.7). */
export const SCAN_SOURCE_LONG_EDGE = 4000;
/** A scanned page's longer side, at most (about 270 dots per inch for a Letter page filling most of the photo). */
export const SCAN_LONG_EDGE = 3000;
/** The JPEG quality a page is saved at, once. */
export const SCAN_JPEG_QUALITY = 0.85;
/** The longer side of a page's thumbnail in the Pages list. */
export const THUMBNAIL_LONG_EDGE = 240;
/** The longer side of the small grey copy the page finder works on (Task 7). */
export const FIND_LONG_EDGE = 640;

export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
/** A page's four corners: top left, top right, bottom right, bottom left. */
export type Corners = { tl: Point; tr: Point; br: Point; bl: Point };
/** An EXIF orientation tag: 1 is upright; 2 to 8 say how the stored picture must be turned or mirrored (EXIF 2.3). */
export type Orientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

function checkSize(width: number, height: number): void {
  if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) {
    throw new RangeError(`A picture must have a width and a height (got ${width} by ${height}).`);
  }
}

/** The size once the orientation is applied: the sides swap for orientations 5 to 8, which turn by a quarter. */
export function uprightSize(width: number, height: number, orientation: Orientation): Size {
  return orientation >= 5 ? { width: height, height: width } : { width, height };
}

/** Scaled down so the longer side is at most `longEdge`, keeping the proportions; never enlarged. Whole pixels. */
export function scaledSize(width: number, height: number, longEdge: number): Size {
  checkSize(width, height);
  const long = Math.max(width, height);
  if (long <= longEdge) return { width, height };
  const shorter = (side: number) => Math.max(1, Math.round((side * longEdge) / long));
  return width >= height ? { width: longEdge, height: shorter(height) } : { width: shorter(width), height: longEdge };
}

/** The arguments of a canvas `setTransform(a, b, c, d, e, f)`: a point (x, y) is drawn at (a x + c y + e, b x + d y + f). */
export type Transform = { a: number; b: number; c: number; d: number; e: number; f: number };

/**
 * The drawing steps that put a picture upright: after `setTransform(a, b, c, d, e, f)`, `drawImage(picture, 0, 0, width,
 * height)` fills a surface of `uprightSize(width, height, orientation)` with the upright picture. `width` and `height`
 * are the picture's stored sides, at the size it is drawn (it may be drawn smaller than it is).
 */
export function uprightTransform(orientation: Orientation, width: number, height: number): Transform {
  const w = width;
  const h = height;
  switch (orientation) {
    case 1:
      return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    case 2: // mirrored left to right
      return { a: -1, b: 0, c: 0, d: 1, e: w, f: 0 };
    case 3: // upside down
      return { a: -1, b: 0, c: 0, d: -1, e: w, f: h };
    case 4: // mirrored top to bottom
      return { a: 1, b: 0, c: 0, d: -1, e: 0, f: h };
    case 5: // mirrored across the diagonal from top left
      return { a: 0, b: 1, c: 1, d: 0, e: 0, f: 0 };
    case 6: // turned a quarter clockwise to be upright
      return { a: 0, b: 1, c: -1, d: 0, e: h, f: 0 };
    case 7: // mirrored across the other diagonal
      return { a: 0, b: -1, c: -1, d: 0, e: h, f: w };
    case 8: // turned a quarter anticlockwise to be upright
      return { a: 0, b: -1, c: 1, d: 0, e: 0, f: w };
  }
}

/** US Letter in PDF points (1/72 inch): 8.5 by 11 inches. */
const LETTER_SHORT = 612;
const LETTER_LONG = 792;

/**
 * The PDF page for a picture: the picture's own proportions, as large as fits inside a US Letter page of its own
 * direction (612 by 792 points for a tall or square picture, 792 by 612 for a wide one). 1500 by 2000 gives 594 by 792.
 * Rounded to a hundredth of a point.
 */
export function pageBox(width: number, height: number): Size {
  checkSize(width, height);
  const [boxW, boxH] = height >= width ? [LETTER_SHORT, LETTER_LONG] : [LETTER_LONG, LETTER_SHORT];
  const round = (v: number) => Math.round(v * 100) / 100;
  // Whichever side reaches the Letter page first sets the size (multiplying first keeps whole results exact).
  return boxW * height <= boxH * width
    ? { width: boxW, height: round((height * boxW) / width) }
    : { width: round((width * boxH) / height), height: boxH };
}
