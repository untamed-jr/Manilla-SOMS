// Reading and cleaning a JPEG's own structure, without ever decoding its picture (plan 2, D4 and D7).
//
// A JPEG is a list of segments, each 0xFF, a marker byte and (for most) a two-byte length counting itself. The
// compressed picture follows each start-of-scan segment (0xDA) up to the next real marker; inside it, 0xFF 0x00 is a
// stuffed byte and 0xFFD0 to 0xFFD7 are restart markers, both part of the picture. The file ends at 0xFFD9.
import type { Orientation } from './geometry.ts';

export type JpegHeader = {
  /** The stored size, from the frame header. */
  width: number;
  height: number;
  /** The EXIF orientation tag, 1 when there is none or it cannot be read (as browsers treat it). */
  orientation: Orientation;
  /** The frame marker: 0xC0 baseline, 0xC1 extended, 0xC2 progressive; the others are kinds PDFs do not show. */
  frame: number;
  precision: number;
  components: number;
  /** It carries a colour profile (APP2 ICC_PROFILE). */
  iccProfile: boolean;
  /** It carries Adobe's APP14 block, which says how its colours are stored. */
  adobe: boolean;
};

/**
 * One segment: `start` is its first 0xFF (filler bytes included), `mark` is the 0xFF just before its marker, `body` is
 * just after its length, `end` is past it.
 */
type Segment = { marker: number; start: number; mark: number; body: number; end: number };

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const APP1 = 0xe1;
const APP2 = 0xe2;
const APP14 = 0xee;
const COM = 0xfe;

/** Frame headers: 0xC0 to 0xCF, except 0xC4 (Huffman tables), 0xC8 (reserved) and 0xCC (arithmetic conditioning). */
const isFrame = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
/** Markers that stand alone, with no length: TEM and the restart markers. */
const isStandalone = (m: number) => m === 0x01 || (m >= 0xd0 && m <= 0xd7);

// Past the end, bytes[i] is undefined and never equals a character code.
const startsWith = (bytes: Uint8Array, at: number, text: string) => {
  for (let i = 0; i < text.length; i++) if (bytes[at + i] !== text.charCodeAt(i)) return false;
  return true;
};
const u16 = (bytes: Uint8Array, at: number) => (bytes[at]! << 8) | bytes[at + 1]!;

/** Where the compressed picture that starts at `at` ends: at the next marker that is not part of it, or the end. */
function entropyEnd(bytes: Uint8Array, at: number): number {
  for (let i = at; i + 1 < bytes.length; i++) {
    if (bytes[i] !== 0xff) continue;
    const next = bytes[i + 1]!;
    // A stuffed zero or a restart marker belongs to the picture; 0xFF 0xFF is filler before a marker.
    if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) i++;
    else if (next !== 0xff) return i;
  }
  return bytes.length;
}

/**
 * The segments of a JPEG, in order. With `headersOnly`, it stops at the first picture data, so only the headers are
 * read; otherwise it reads to the end marker and gives the position just after it. Null when it is not a well-formed
 * JPEG (no start marker, a length that runs past the end, a second start marker, or no end marker when one is needed).
 */
function walk(bytes: Uint8Array, headersOnly: boolean): { segments: Segment[]; end: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== SOI) return null;
  const segments: Segment[] = [];
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const start = at;
    while (bytes[at] === 0xff) at++; // filler before a marker
    const mark = at - 1;
    // Past the end, the marker and its length read as nothing, and the length check below refuses it.
    const marker = bytes[at++]!;
    if (marker === EOI)
      return headersOnly ? { segments, end: at } : { segments: [...segments, { marker, start, mark, body: at, end: at }], end: at };
    if (marker === SOI || marker === 0x00) return null;
    if (isStandalone(marker)) {
      segments.push({ marker, start, mark, body: at, end: at });
      continue;
    }
    const length = u16(bytes, at);
    if (length < 2 || at + length > bytes.length) return null;
    const body = at + 2;
    at += length;
    if (marker === SOS) {
      if (headersOnly) return { segments, end: start };
      // With no marker after the picture data, the loop ends here without an end marker: refused below.
      at = entropyEnd(bytes, at);
    }
    segments.push({ marker, start, mark, body, end: at });
  }
  return headersOnly ? { segments, end: at } : null;
}

const ORIENTATIONS: readonly Orientation[] = [1, 2, 3, 4, 5, 6, 7, 8];

/**
 * The orientation in an EXIF block (APP1: "Exif\0\0" then a TIFF header), or 1 when it cannot be read. The block is
 * read through a view of itself alone, so a damaged offset can never reach into the rest of the file: past its end
 * every byte reads as 0, which is never the orientation tag nor a valid value.
 */
function exifOrientation(bytes: Uint8Array, seg: Segment): Orientation {
  const tiff = bytes.subarray(seg.body + 6, seg.end);
  const le = startsWith(tiff, 0, 'II');
  if (!le && !startsWith(tiff, 0, 'MM')) return 1;
  const r16 = (at: number) => (le ? tiff[at]! | (tiff[at + 1]! << 8) : (tiff[at]! << 8) | tiff[at + 1]!);
  const r32 = (at: number) => (le ? r16(at) + r16(at + 2) * 65536 : r16(at) * 65536 + r16(at + 2));
  if (r16(2) !== 42) return 1;
  const dir = r32(4);
  const count = r16(dir);
  for (let i = 0; i < count; i++) {
    const entry = dir + 2 + i * 12;
    if (r16(entry) !== 0x0112) continue;
    // Orientation is one SHORT (type 3), held in the first two bytes of the value field.
    if (r16(entry + 2) !== 3 || r32(entry + 4) !== 1) return 1;
    return ORIENTATIONS.find((o) => o === r16(entry + 8)) ?? 1;
  }
  return 1;
}

/** The facts in a JPEG's headers: its stored size, orientation tag, kind and colour markers. Never decodes it. */
export function readJpegHeader(bytes: Uint8Array): JpegHeader | null {
  const walked = walk(bytes, true);
  if (!walked) return null;
  let orientation: Orientation | null = null;
  let iccProfile = false;
  let adobe = false;
  let frame: Pick<JpegHeader, 'width' | 'height' | 'frame' | 'precision' | 'components'> | null = null;
  for (const seg of walked.segments) {
    const body = seg.body;
    if (seg.marker === APP1 && orientation === null && startsWith(bytes, body, 'Exif\0\0')) orientation = exifOrientation(bytes, seg);
    else if (seg.marker === APP2 && startsWith(bytes, body, 'ICC_PROFILE\0')) iccProfile = true;
    else if (seg.marker === APP14 && startsWith(bytes, body, 'Adobe')) adobe = true;
    else if (isFrame(seg.marker) && frame === null) {
      // Precision, height, width, the component count, then three bytes per component.
      if (body + 5 >= seg.end || seg.end - body < 6 + 3 * bytes[body + 5]!) return null;
      frame = {
        frame: seg.marker,
        precision: bytes[body]!,
        height: u16(bytes, body + 1),
        width: u16(bytes, body + 3),
        components: bytes[body + 5]!,
      };
    }
  }
  if (!frame || frame.width === 0 || frame.height === 0) return null;
  return { ...frame, orientation: orientation ?? 1, iccProfile, adobe };
}

/** Whether a segment is kept in a stored scan: the picture and what is needed to show its colours, nothing else. */
function kept(bytes: Uint8Array, seg: Segment): boolean {
  const body = seg.body;
  // Restart and TEM markers mean something only inside the picture data, where they stay; elsewhere pdf-lib, which
  // reads the headers itself, would take them for a segment with a length and fail.
  if (isStandalone(seg.marker)) return false;
  if (seg.marker === APP2) return startsWith(bytes, body, 'ICC_PROFILE\0'); // the colour profile; not MPF or FlashPix
  if (seg.marker === APP14) return startsWith(bytes, body, 'Adobe'); // how the colours are stored
  // Every other application block (EXIF with the GPS position, XMP, IPTC, maker notes) and every comment goes.
  // APP0 (JFIF: pixel density only) is outside this range and stays.
  return !(seg.marker >= APP1 && seg.marker <= 0xef) && seg.marker !== COM;
}

/** A Uint8Array that owns its whole buffer: pdf-lib reads a JPEG through `.buffer` from its very start. */
const own = (bytes: Uint8Array) => (bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice());

/**
 * The JPEG with only its picture: EXIF (and with it any GPS position, camera and time), XMP, IPTC, comments, MPF and
 * anything after the end marker (iPhones put a second picture there) are dropped; the colour profile and Adobe's colour
 * block stay, so the colours read the same. Each marker gets one 0xFF (filler bytes go) and stray stand-alone markers
 * go, so pdf-lib can read the headers. The compressed picture is copied byte for byte and never decoded, so nothing is
 * compressed again. Gives back the same array when there is nothing to drop. Throws when it is not a complete JPEG.
 *
 * Every scan page is already a JPEG the browser drew and saved again, which carries none of this (plan 2, D4); this is
 * the second line of defence, so nothing but the picture reaches the stored original.
 */
export function cleanJpeg(bytes: Uint8Array): Uint8Array {
  const walked = walk(bytes, false);
  if (!walked) throw new Error('This is not a complete JPEG.');
  const keep = walked.segments.filter((s) => kept(bytes, s));
  const tidy = keep.length === walked.segments.length && keep.every((s) => s.mark === s.start);
  if (tidy && walked.end === bytes.length) return own(bytes);
  const out = new Uint8Array(2 + keep.reduce((n, s) => n + s.end - s.mark, 0));
  out[0] = 0xff;
  out[1] = SOI;
  let at = 2;
  for (const s of keep) {
    out.set(bytes.subarray(s.mark, s.end), at);
    at += s.end - s.mark;
  }
  return out;
}

/** The JPEG kinds a PDF shows everywhere: 8-bit baseline, extended or progressive, in grey or colour. */
export function isPlainJpeg(h: JpegHeader): boolean {
  return [0xc0, 0xc1, 0xc2].includes(h.frame) && h.precision === 8 && (h.components === 1 || h.components === 3);
}
