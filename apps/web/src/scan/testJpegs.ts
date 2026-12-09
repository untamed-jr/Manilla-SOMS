// JPEG headers built byte by byte, for tests only (never imported by the app).

const bytes = (...parts: (Uint8Array | number[])[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

export const SOI = [0xff, 0xd8];
export const EOI = [0xff, 0xd9];

/** One marker segment: 0xFF, the marker, the length (counting itself) and the body. */
export function segment(marker: number, body: Uint8Array | number[]): Uint8Array {
  const len = body.length + 2;
  return bytes([0xff, marker, len >> 8, len & 0xff], body);
}

const latin1 = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

/** A frame header (SOF): precision 8, then the height, the width and the components. */
export function sof(width: number, height: number, opts: { marker?: number; components?: number; precision?: number } = {}): Uint8Array {
  const nf = opts.components ?? 3;
  const comps = Array.from({ length: nf }, (_, i) => [i + 1, 0x11, 0]).flat();
  return segment(opts.marker ?? 0xc0, [opts.precision ?? 8, height >> 8, height & 0xff, width >> 8, width & 0xff, nf, ...comps]);
}

type Entry = { tag: number; type: number; count: number; value: number };

/**
 * An APP1 EXIF segment whose first directory holds these entries, in the given byte order. `firstAt` moves the first
 * directory further into the block (after some filler), as cameras often do.
 */
export function exif(order: 'II' | 'MM', entries: Entry[], opts: { firstAt?: number; magic?: number } = {}): Uint8Array {
  const le = order === 'II';
  const u16 = (v: number) => (le ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff]);
  const u32 = (v: number) =>
    le ? [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24] : [v >>> 24, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
  const firstAt = opts.firstAt ?? 8;
  const tiff = [
    ...latin1(order),
    ...u16(opts.magic ?? 42),
    ...u32(firstAt),
    ...new Array<number>(Math.max(0, firstAt - 8)).fill(0),
    ...u16(entries.length),
    // A SHORT value sits in the first two bytes of the four-byte value field.
    ...entries.flatMap((e) => [...u16(e.tag), ...u16(e.type), ...u32(e.count), ...(e.type === 3 ? [...u16(e.value), 0, 0] : u32(e.value))]),
    ...u32(0),
  ];
  return segment(0xe1, bytes(latin1('Exif\0\0'), tiff));
}

export const orientationEntry = (value: number): Entry => ({ tag: 0x0112, type: 3, count: 1, value });

/** A JPEG made only of headers: the start, the given segments, and the end. Enough for reading its size. */
export function headerOnly(...segments: Uint8Array[]): Uint8Array {
  return bytes(SOI, ...segments, EOI);
}

/** Joins byte arrays. */
export const join = bytes;
export { latin1 };
