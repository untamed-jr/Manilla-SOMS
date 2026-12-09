// @vitest-environment node
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { measureTurning, orientationToApply, readJpegInfo, TURN_TEST_JPEG, type Orientation } from './orientation.ts';
import { exif, headerOnly, latin1, orientationEntry, segment, sof } from './testJpegs.ts';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('readJpegInfo', () => {
  it('reads the size and orientation of a tagged JPEG in either byte order', () => {
    for (const order of ['II', 'MM'] as const) {
      for (const n of [1, 2, 3, 4, 5, 6, 7, 8] as Orientation[]) {
        const other = { tag: 0x010f, type: 2, count: 4, value: 0x41424300 }; // Make, before the orientation
        const jpeg = headerOnly(exif(order, [other, orientationEntry(n)]), sof(4032, 3024));
        expect(readJpegInfo(jpeg), `${order} ${n}`).toEqual({ width: 4032, height: 3024, orientation: n });
      }
    }
    // The first directory placed further into the block, and the frame header after other segments.
    const later = headerOnly(
      segment(0xe0, latin1('JFIF\0\x01\x01')),
      exif('MM', [orientationEntry(8)], { firstAt: 40 }),
      segment(0xdb, new Array(65).fill(1)),
      sof(3024, 4032),
    );
    expect(readJpegInfo(later)).toEqual({ width: 3024, height: 4032, orientation: 8 });
    // Progressive and extended frames carry their size the same way.
    expect(readJpegInfo(headerOnly(sof(640, 480, { marker: 0xc2 })))).toEqual({ width: 640, height: 480, orientation: 1 });
    expect(readJpegInfo(headerOnly(sof(640, 480, { marker: 0xc1 })))).toEqual({ width: 640, height: 480, orientation: 1 });
  });

  it('reads orientation 1 when there is no tag, and null for a PNG', async () => {
    expect(readJpegInfo(headerOnly(sof(100, 50)))).toEqual({ width: 100, height: 50, orientation: 1 });
    expect(readJpegInfo(headerOnly(exif('II', [{ tag: 0x010f, type: 2, count: 4, value: 0 }]), sof(100, 50)))).toEqual({
      width: 100,
      height: 50,
      orientation: 1,
    });
    const png = new Uint8Array(
      await sharp({ create: { width: 4, height: 3, channels: 3, background: '#fff' } })
        .png()
        .toBuffer(),
    );
    expect(readJpegInfo(png)).toBeNull();
  });

  it('reads null for a PDF and a HEIC photo, which is never decoded here', () => {
    expect(readJpegInfo(new TextEncoder().encode('%PDF-1.7\n%%EOF\n'))).toBeNull();
    // A real HEIC photo (a copy of apps/server/src/test/fixtures/real-photo.heic).
    const heic = fixture('photo.heic');
    expect(new TextDecoder().decode(heic.subarray(4, 8))).toBe('ftyp');
    expect(readJpegInfo(heic)).toBeNull();
  });

  it('reads a JPEG as a camera writes it, with EXIF, GPS, XMP and a second picture after the end', async () => {
    const photo = fixture('camera-gps.jpg');
    const meta = await sharp(photo).metadata();
    expect(readJpegInfo(photo)).toEqual({ width: meta.width, height: meta.height, orientation: 1 });
    expect([meta.width, meta.height]).toEqual([120, 90]);
  });

  it('reads the size of a huge photo from its header alone, without its picture', () => {
    // 12000 by 9000 is 108 megapixels: the header says so in a few bytes, so it can be refused before decoding.
    const huge = headerOnly(exif('MM', [orientationEntry(6)]), sof(12000, 9000));
    expect(huge.length).toBeLessThan(100);
    expect(readJpegInfo(huge)).toEqual({ width: 12000, height: 9000, orientation: 6 });
  });

  it('treats a damaged or unknown orientation tag as no tag', () => {
    const at = (entries: Parameters<typeof exif>[1], opts?: Parameters<typeof exif>[2]) =>
      readJpegInfo(headerOnly(exif('II', entries, opts), sof(10, 20)))!.orientation;
    expect(at([orientationEntry(0)])).toBe(1);
    expect(at([orientationEntry(9)])).toBe(1);
    expect(at([{ tag: 0x0112, type: 4, count: 1, value: 6 }])).toBe(1); // not a SHORT
    expect(at([{ tag: 0x0112, type: 3, count: 2, value: 6 }])).toBe(1); // more than one value
    expect(at([orientationEntry(6)], { magic: 43 })).toBe(1); // not a TIFF block
    // A directory said to lie past the end of the block.
    const broken = exif('MM', [orientationEntry(6)]);
    broken[17] = 0xff; // the first directory's offset, low byte
    expect(readJpegInfo(headerOnly(broken, sof(10, 20)))).toEqual({ width: 10, height: 20, orientation: 1 });
    // A block too short to hold its directory.
    const short = segment(0xe1, [...latin1('Exif\0\0'), ...latin1('MM'), 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12]);
    expect(readJpegInfo(headerOnly(short, sof(10, 20)))).toEqual({ width: 10, height: 20, orientation: 1 });
  });

  it('reads only the first EXIF block', () => {
    const jpeg = headerOnly(exif('II', [orientationEntry(3)]), exif('II', [orientationEntry(6)]), sof(10, 20));
    expect(readJpegInfo(jpeg)!.orientation).toBe(3);
  });

  it('answers null for something that is not a whole JPEG header', () => {
    expect(readJpegInfo(new Uint8Array())).toBeNull();
    expect(readJpegInfo(new Uint8Array([0xff, 0xd8]))).toBeNull();
    expect(readJpegInfo(headerOnly(segment(0xdb, [1, 2, 3])))).toBeNull(); // no frame header
    expect(readJpegInfo(headerOnly(sof(0, 20)))).toBeNull();
    expect(readJpegInfo(headerOnly(sof(20, 0)))).toBeNull();
    const full = headerOnly(sof(100, 50));
    expect(readJpegInfo(full.subarray(0, full.length - 6))).toBeNull(); // cut off inside the frame header
    const badLength = headerOnly(segment(0xe0, [1, 2, 3]), sof(100, 50));
    badLength[5] = 1; // a length below 2
    expect(readJpegInfo(badLength)).toBeNull();
    const notMarker = headerOnly(sof(100, 50));
    notMarker[2] = 0x00;
    expect(readJpegInfo(notMarker)).toBeNull();
  });

  it('reads the frame header that comes after the EXIF block, inside a larger buffer', () => {
    const jpeg = headerOnly(exif('MM', [orientationEntry(5)]), sof(300, 200));
    const big = new Uint8Array(jpeg.length + 20);
    big.set(jpeg, 10);
    expect(readJpegInfo(big.subarray(10, 10 + jpeg.length))).toEqual({ width: 300, height: 200, orientation: 5 });
  });
});

describe('the built-in test picture', () => {
  it('knows the built-in test picture is tagged 6 and is 2 by 1', async () => {
    expect(readJpegInfo(TURN_TEST_JPEG)).toEqual({ width: 2, height: 1, orientation: 6 });
    // A real JPEG: libvips decodes it to 2 by 1, and to 1 by 2 once it applies the tag.
    const stored = await sharp(TURN_TEST_JPEG).raw().toBuffer({ resolveWithObject: true });
    expect([stored.info.width, stored.info.height]).toEqual([2, 1]);
    const turned = await sharp(TURN_TEST_JPEG).rotate().raw().toBuffer({ resolveWithObject: true });
    expect([turned.info.width, turned.info.height]).toEqual([1, 2]);
  });
});

describe('whether the browser turns photos itself', () => {
  const bitmap = (width: number, height: number) => ({ width, height, close: vi.fn() });

  it('answers true when the test picture comes out 1 by 2, and closes it', async () => {
    const b = bitmap(1, 2);
    const decode = vi.fn(async () => b);
    expect(await measureTurning(decode)).toBe(true);
    expect(b.close).toHaveBeenCalledOnce();
    const blob = decode.mock.calls[0] as unknown as [Blob];
    expect(new Uint8Array(await blob[0].arrayBuffer())).toEqual(TURN_TEST_JPEG);
    expect(blob[0].type).toBe('image/jpeg');
  });

  it('answers false when it comes out 2 by 1, when it cannot be decoded, and without a decoder', async () => {
    const b = bitmap(2, 1);
    expect(await measureTurning(async () => b)).toBe(false);
    expect(b.close).toHaveBeenCalledOnce();
    expect(await measureTurning(async () => bitmap(2, 2))).toBe(false);
    expect(await measureTurning(async () => bitmap(1, 1))).toBe(false);
    expect(await measureTurning(async () => Promise.reject(new Error('cannot decode')))).toBe(false);
    expect(await measureTurning(undefined)).toBe(false);
  });

  it('decodes the test picture once and keeps the answer', async () => {
    const createImageBitmap = vi.fn(async () => bitmap(1, 2));
    vi.stubGlobal('createImageBitmap', createImageBitmap);
    const { browserTurnsPhotos } = await import('./orientation.ts');
    expect(await browserTurnsPhotos()).toBe(true);
    expect(await browserTurnsPhotos()).toBe(true);
    expect(createImageBitmap).toHaveBeenCalledOnce();
  });

  it('answers false where there is no way to decode a picture', async () => {
    vi.stubGlobal('createImageBitmap', undefined);
    const { browserTurnsPhotos } = await import('./orientation.ts');
    expect(await browserTurnsPhotos()).toBe(false);
  });

  it('applies the tag only when the browser did not, so a photo is never turned twice', () => {
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8] as Orientation[]) {
      expect(orientationToApply(n, true)).toBe(1);
      expect(orientationToApply(n, false)).toBe(n);
    }
  });
});
