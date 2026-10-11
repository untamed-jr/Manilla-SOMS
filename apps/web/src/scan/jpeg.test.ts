// @vitest-environment node
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { cleanJpeg, fitsScanAsTaken, readJpegHeader } from './jpeg.ts';
import { EOI, exif, headerOnly, join, latin1, orientationEntry, segment, SOI, sof } from './testJpegs.ts';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const has = (hay: Uint8Array, needle: string) => Buffer.from(hay).includes(Buffer.from(needle, 'latin1'));
const pixels = async (jpeg: Uint8Array) => (await sharp(jpeg).raw().toBuffer()).toString('hex');

/** The markers of a JPEG's segments, in order, up to the end marker. */
function markers(jpeg: Uint8Array): number[] {
  const out: number[] = [];
  let at = 2;
  while (at < jpeg.length) {
    const m = jpeg[at + 1]!;
    out.push(m);
    if (m === 0xd9) break;
    at += 2 + ((jpeg[at + 2]! << 8) | jpeg[at + 3]!);
    if (m === 0xda) {
      while (!(jpeg[at] === 0xff && jpeg[at + 1] !== 0 && (jpeg[at + 1]! < 0xd0 || jpeg[at + 1]! > 0xd7))) at++;
    }
  }
  return out;
}

const plainJpeg = (opts: { progressive?: boolean } = {}) =>
  sharp({ create: { width: 64, height: 48, channels: 3, background: '#7a5c3e' } })
    .composite([{ input: Buffer.from('<svg width="64" height="48"><circle cx="20" cy="20" r="14" fill="#1c6"/></svg>'), top: 0, left: 0 }])
    .jpeg({ quality: 85, progressive: opts.progressive ?? false })
    .toBuffer()
    .then((b) => new Uint8Array(b));

describe('cleanJpeg', () => {
  it('drops the camera\'s EXIF, GPS position, XMP, MPF header and the second picture after the end', async () => {
    const camera = fixture('camera-gps.jpg');
    // The fixture really carries what a phone adds.
    for (const s of ['Exif\0\0', 'ManilaTestCam', 'ManilaTestCamSecond', 'Testtown', 'MPF\0', 'Testphone']) expect(has(camera, s), s).toBe(true);
    const meta = await sharp(camera).metadata();
    expect(meta.exif).toBeDefined();

    const clean = cleanJpeg(camera);
    for (const s of ['Exif', 'ManilaTestCam', 'Testtown', 'MPF', 'Testphone', 'http://ns.adobe.com']) expect(has(clean, s), s).toBe(false);
    expect(markers(clean)).not.toContain(0xe1);
    expect(markers(clean)).not.toContain(0xe2);
    expect(clean.subarray(-2)).toEqual(new Uint8Array(EOI)); // nothing after the end
    const after = await sharp(clean).metadata();
    expect(after.exif).toBeUndefined();
    expect(after.xmp).toBeUndefined();
    // The picture itself is untouched: the same pixels, from the same compressed data.
    expect(await pixels(clean)).toBe(await pixels(camera));
    const scan = (j: Uint8Array) => Buffer.from(j).subarray(Buffer.from(j).indexOf(Buffer.from([0xff, 0xda])));
    expect(scan(clean).equals(scan(camera).subarray(0, scan(clean).length))).toBe(true);
  });

  it('gives back the same bytes for a JPEG with nothing to drop', async () => {
    for (const jpeg of [await plainJpeg(), await plainJpeg({ progressive: true })]) {
      expect(cleanJpeg(jpeg)).toEqual(jpeg);
    }
  });

  it('keeps every scan of a progressive JPEG while dropping its EXIF', async () => {
    const progressive = new Uint8Array(
      await sharp({ create: { width: 64, height: 48, channels: 3, background: '#335577' } })
        .jpeg({ progressive: true })
        .withExif({ IFD0: { Make: 'ManilaTestCam' } })
        .toBuffer(),
    );
    expect(markers(progressive).filter((m) => m === 0xda).length).toBeGreaterThan(1);
    const clean = cleanJpeg(progressive);
    expect(has(clean, 'ManilaTestCam')).toBe(false);
    expect(markers(clean).filter((m) => m === 0xda).length).toBe(markers(progressive).filter((m) => m === 0xda).length);
    expect(await pixels(clean)).toBe(await pixels(progressive));
  });

  it('keeps the colour profile and the Adobe colour marker, and drops comments and other application blocks', () => {
    const app0 = segment(0xe0, latin1('JFIF\0\x01\x01\0\0\x01\0\x01\0\0'));
    const icc = segment(0xe2, latin1('ICC_PROFILE\0\x01\x01profile'));
    const adobe = segment(0xee, latin1('Adobe\0\x64\0\0\0\0\x01'));
    const drop = [
      exif('MM', [orientationEntry(1)]),
      segment(0xe1, latin1('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta City="Testtown"/>')),
      segment(0xe2, latin1('MPF\0rest')),
      segment(0xe2, latin1('FPXR\0rest')),
      segment(0xed, latin1('Photoshop 3.0\0Testtown')),
      segment(0xe3, latin1('Meta')),
      segment(0xef, latin1('Other')),
      segment(0xfe, latin1('Taken at Testtown')),
    ];
    const tables = segment(0xdb, new Array(65).fill(2));
    const frame = sof(16, 8);
    const sos = join(segment(0xda, [1, 1, 0, 0, 63, 0]), [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xff, 0xd1, 0x78]);
    drop.push(segment(0xee, latin1('NotAdobe')));
    const jpeg = join(SOI, app0, ...drop, icc, adobe, tables, frame, segment(0xdd, [0, 4]), sos, EOI, latin1('trailing Testtown'));
    expect(cleanJpeg(jpeg)).toEqual(join(SOI, app0, icc, adobe, tables, frame, segment(0xdd, [0, 4]), sos, EOI));
  });

  it('reads entropy data through stuffed bytes and restart markers to the real end', () => {
    // 0xFF 0x00 and the restart markers 0xFFD0 to 0xFFD7 belong to the picture data; the next real marker ends it.
    const sos = join(segment(0xda, [1, 1, 0, 0, 63, 0]), [0xff, 0x00, 0xff, 0xd7, 0xff, 0xd0, 0x01]);
    const second = join(segment(0xc4, [0, 1, 2]), segment(0xda, [1, 1, 0, 0, 63, 0]), [0x02, 0xff, 0x00]);
    const jpeg = join(SOI, sof(8, 8), sos, second, EOI, segment(0xe1, latin1('Exif\0\0after the end')));
    expect(cleanJpeg(jpeg)).toEqual(join(SOI, sof(8, 8), sos, second, EOI));
    // Markers that stand alone are kept in place while a comment beside them goes.
    const standalone = join(SOI, [0xff, 0xd0], segment(0xfe, latin1('note')), [0xff, 0x01], sof(8, 8), sos, EOI);
    expect(cleanJpeg(standalone)).toEqual(join(SOI, [0xff, 0xd0], [0xff, 0x01], sof(8, 8), sos, EOI));
  });

  it('gives back a JPEG that owns its whole buffer, even when given a view into a larger one', async () => {
    // pdf-lib reads a JPEG's size through `.buffer` from its very start, so a view would be read wrongly.
    const jpeg = await plainJpeg();
    const big = new Uint8Array(jpeg.length + 64).fill(0xab);
    big.set(jpeg, 32);
    const view = big.subarray(32, 32 + jpeg.length);
    const clean = cleanJpeg(view);
    expect(clean.byteOffset).toBe(0);
    expect(clean.byteLength).toBe(clean.buffer.byteLength);
    expect(clean).toEqual(jpeg);
    // Unchanged and already its own: handed back as it is, with no copy.
    expect(cleanJpeg(jpeg)).toBe(jpeg);
    // A view from the start of a larger buffer is copied too.
    const start = big.slice();
    start.set(jpeg, 0);
    const head = cleanJpeg(start.subarray(0, jpeg.length));
    expect(head.byteLength).toBe(head.buffer.byteLength);
    expect(head).toEqual(jpeg);
  });

  it('refuses something that is not a whole JPEG', async () => {
    const jpeg = await plainJpeg();
    expect(() => cleanJpeg(jpeg.subarray(0, jpeg.length - 2))).toThrow(/not a complete JPEG/);
    expect(() => cleanJpeg(jpeg.subarray(0, 300))).toThrow(/not a complete JPEG/);
    expect(() => cleanJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toThrow(/not a complete JPEG/);
    expect(() => cleanJpeg(join(SOI, sof(8, 8), SOI, EOI))).toThrow(/not a complete JPEG/);
    expect(() => cleanJpeg(join(SOI, [0xff, 0xe1, 0x00, 0x01], EOI))).toThrow(/not a complete JPEG/);
    expect(() => cleanJpeg(join(SOI, [0x00, 0xe1, 0x00, 0x02], EOI))).toThrow(/not a complete JPEG/);
  });
});

describe('readJpegHeader', () => {
  it('reads the frame type, precision, components and colour markers', async () => {
    expect(readJpegHeader(headerOnly(sof(10, 20, { marker: 0xc2, components: 1, precision: 12 })))).toEqual({
      width: 10,
      height: 20,
      orientation: 1,
      frame: 0xc2,
      precision: 12,
      components: 1,
      iccProfile: false,
      adobe: false,
    });
    const p3 = new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: '#e03020' } }).jpeg().withIccProfile('p3').toBuffer());
    expect(readJpegHeader(p3)).toMatchObject({ iccProfile: true, adobe: false, components: 3, frame: 0xc0 });
    expect(readJpegHeader(headerOnly(segment(0xee, latin1('Adobe\0\x64')), sof(8, 8)))).toMatchObject({ adobe: true, iccProfile: false });
    // A table segment is not a frame header (0xC4, 0xC8 and 0xCC share the range).
    expect(readJpegHeader(headerOnly(segment(0xc4, [0, 1, 2, 3, 4, 5, 6, 7]), sof(8, 9)))).toMatchObject({ width: 8, height: 9 });
    expect(readJpegHeader(headerOnly(segment(0xc8, [0, 1, 2, 3, 4, 5, 6, 7]), sof(8, 9)))).toMatchObject({ width: 8, height: 9 });
    expect(readJpegHeader(headerOnly(segment(0xcc, [0, 1, 2, 3, 4, 5, 6, 7]), sof(8, 9)))).toMatchObject({ width: 8, height: 9 });
  });

  it('stops at the picture data and never reads a frame header inside it', () => {
    const jpeg = join(SOI, segment(0xda, [1, 1, 0, 0, 63, 0]), sof(8, 8), EOI);
    expect(readJpegHeader(jpeg)).toBeNull();
  });
});

describe('reading the structure', () => {
  const frame89 = sof(8, 9);

  it('skips markers that stand alone and reserved segments, and reads the first frame header', () => {
    // TEM and the restart markers have no length.
    expect(readJpegHeader(join(SOI, [0xff, 0x01], [0xff, 0xd0], [0xff, 0xd7], frame89, EOI))).toMatchObject({ width: 8, height: 9 });
    // A reserved marker below the frame range is a segment with a length, never a frame header.
    expect(readJpegHeader(join(SOI, segment(0xbf, [8, 0, 1, 0, 1, 3]), frame89, EOI))).toMatchObject({ width: 8, height: 9 });
    expect(readJpegHeader(join(SOI, sof(5, 6, { marker: 0xcf }), EOI))).toMatchObject({ width: 5, height: 6, frame: 0xcf });
    expect(readJpegHeader(join(SOI, frame89, sof(100, 200), EOI))).toMatchObject({ width: 8, height: 9 });
    // Filler bytes before a marker.
    expect(readJpegHeader(join(SOI, [0xff, 0xff], frame89, EOI))).toMatchObject({ width: 8, height: 9 });
  });

  it('reads a header that ends right after its last segment, and an empty segment', () => {
    expect(readJpegHeader(join(SOI, frame89))).toMatchObject({ width: 8, height: 9 });
    expect(readJpegHeader(join(SOI, frame89, segment(0xfe, [])))).toMatchObject({ width: 8, height: 9 });
  });

  it('refuses a wrong start, a second start, a zero marker, a short length, a cut-off length and a short frame header', () => {
    const good = join(SOI, frame89, EOI);
    for (const [at, value] of [[0, 0x00], [1, 0xd9]] as const) {
      const bad = good.slice();
      bad[at] = value;
      expect(readJpegHeader(bad), `byte ${at}`).toBeNull();
      expect(() => cleanJpeg(bad)).toThrow(/not a complete JPEG/);
    }
    for (const bad of [
      join(SOI, [0xff, 0xd8, 0x00, 0x02], frame89, EOI), // a second start, even with a sensible length after it
      join(SOI, [0xff, 0x00, 0x00, 0x02], frame89, EOI),
      join(SOI, [0xff, 0xfe, 0x00, 0x01, 0x00], frame89, EOI), // a length below 2
      join(SOI, frame89, [0xff, 0xfe, 0x00]), // a length cut off
      join(SOI, frame89, [0xff]),
    ]) {
      expect(readJpegHeader(bad)).toBeNull();
      expect(() => cleanJpeg(bad)).toThrow(/not a complete JPEG/);
    }
    // A frame header too short to hold its component count, or the three bytes of each component.
    expect(readJpegHeader(join(SOI, segment(0xc0, [8, 0, 1, 0, 1]), EOI))).toBeNull();
    expect(readJpegHeader(join(SOI, segment(0xc0, [8, 0, 1, 0, 1, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11]), EOI))).toBeNull();
    expect(readJpegHeader(join(SOI, segment(0xc0, [8, 0, 1, 0, 1, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]), EOI))).toMatchObject({ components: 3 });
    // A stray byte where a marker should start, even one followed by a sensible length.
    expect(readJpegHeader(join(SOI, [0x12, 0x00, 0x02], frame89, EOI))).toBeNull();
    // Picture data with a length that cannot hold its own header, and picture data with no end marker after it.
    expect(() => cleanJpeg(join(SOI, frame89, [0xff, 0xda, 0x00, 0x01, 0x12, 0x34], EOI))).toThrow(/not a complete JPEG/);
    expect(() => cleanJpeg(join(SOI, frame89, segment(0xda, [1, 1, 0, 0, 63, 0]), [0x12, 0x34]))).toThrow(/not a complete JPEG/);
  });

  it('takes the orientation only from an EXIF block, never from XMP, a comment or another segment', () => {
    const xmp = segment(0xe1, latin1('http://ns.adobe.com/xap/1.0/\0MM\0*\0\0\0\x08'));
    const exifLike = exif('MM', [orientationEntry(6)]).slice(4); // the same bytes, inside a comment
    expect(readJpegHeader(join(SOI, xmp, exif('MM', [orientationEntry(3)]), frame89, EOI))!.orientation).toBe(3);
    expect(readJpegHeader(join(SOI, segment(0xfe, exifLike), exif('MM', [orientationEntry(3)]), frame89, EOI))!.orientation).toBe(3);
    expect(readJpegHeader(join(SOI, segment(0xe0, exifLike), frame89, EOI))!.orientation).toBe(1);
    // A block in neither byte order.
    const neither = exif('MM', [orientationEntry(6)]);
    neither[10] = 0x58;
    neither[11] = 0x58; // "XX"
    expect(readJpegHeader(join(SOI, neither, frame89, EOI))!.orientation).toBe(1);
    // Colour markers count only in their own segments.
    const notColour = join(SOI, segment(0xfe, latin1('ICC_PROFILE\0')), segment(0xfe, latin1('Adobe')), segment(0xee, latin1('Other')), frame89, EOI);
    expect(readJpegHeader(notColour)).toMatchObject({ iccProfile: false, adobe: false });
  });

  it('never reads an orientation from beyond the EXIF block or a directory it does not point to', () => {
    // The first directory's offset with its high half set points far past the block.
    const far = exif('MM', [orientationEntry(6)]);
    far[14] = 0x00;
    far[15] = 0x01; // offset 0x00010008
    expect(readJpegHeader(join(SOI, far, frame89, EOI))!.orientation).toBe(1);
    // A block cut off inside the entry: the rest of the entry is not read from what follows.
    const whole = exif('MM', [orientationEntry(6)]);
    const cut = join(segment(0xe1, whole.slice(4, whole.length - 8)), segment(0xfe, whole.slice(whole.length - 8)));
    expect(readJpegHeader(join(SOI, cut, frame89, EOI))!.orientation).toBe(1);
    // An explicit "upright" tag.
    expect(readJpegHeader(join(SOI, exif('II', [orientationEntry(1)]), frame89, EOI))!.orientation).toBe(1);
  });
});

describe('fitsScanAsTaken', () => {
  const base = { width: 3000, height: 2250, orientation: 1 as const, frame: 0xc0, precision: 8, components: 3, iccProfile: false, adobe: false };

  it('keeps an upright, plain JPEG of at most 3000 pixels as it was taken', async () => {
    expect(fitsScanAsTaken(base)).toBe(true);
    expect(fitsScanAsTaken({ ...base, frame: 0xc2 })).toBe(true);
    expect(fitsScanAsTaken({ ...base, frame: 0xc1 })).toBe(true);
    expect(fitsScanAsTaken({ ...base, components: 1 })).toBe(true);
    expect(fitsScanAsTaken({ ...base, width: 2250, height: 3000 })).toBe(true);
    expect(fitsScanAsTaken(readJpegHeader(fixture('camera-gps.jpg'))!)).toBe(true);
  });

  it('redraws one that is turned, too large, colour-profiled, Adobe-marked or of an unusual kind', () => {
    for (const n of [2, 3, 4, 5, 6, 7, 8] as const) expect(fitsScanAsTaken({ ...base, orientation: n }), `orientation ${n}`).toBe(false);
    expect(fitsScanAsTaken({ ...base, width: 3001 })).toBe(false);
    expect(fitsScanAsTaken({ ...base, width: 2250, height: 3001 })).toBe(false);
    // A colour profile (an iPhone photo is Display P3) would be ignored inside a PDF and the colours would shift;
    // drawing it in the browser converts it properly.
    expect(fitsScanAsTaken({ ...base, iccProfile: true })).toBe(false);
    expect(fitsScanAsTaken({ ...base, adobe: true })).toBe(false);
    expect(fitsScanAsTaken({ ...base, components: 4 })).toBe(false);
    expect(fitsScanAsTaken({ ...base, components: 2 })).toBe(false);
    expect(fitsScanAsTaken({ ...base, precision: 12 })).toBe(false);
    for (const frame of [0xc3, 0xc5, 0xc9, 0xca, 0xcf]) expect(fitsScanAsTaken({ ...base, frame }), frame.toString(16)).toBe(false);
  });
});
