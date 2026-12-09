// The scanner's orientation rules in a real browser (plan 2, D7; Task 6). Chromium decodes the photo fixtures with
// createImageBitmap and draws them with a canvas, as the scanner will (Task 8), using Manila's own steps: the photo
// comes out upright exactly once, whether the browser applies the orientation tag itself or not.
//
// Current Chromium always applies the tag (its `imageOrientation: 'none'` now means the same as the default), so an
// older browser that ignores the tag is stood in for by decoding the same photo with its EXIF removed: exactly the
// stored pixels, which is what such a browser draws. The tag is still read from the photo as taken.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { scaledSize, uprightSize, uprightTransform, type Transform } from '../apps/web/src/scan/geometry.ts';
import { cleanJpeg } from '../apps/web/src/scan/jpeg.ts';
import { orientationToApply, readJpegInfo, TURN_TEST_JPEG, type Orientation } from '../apps/web/src/scan/orientation.ts';

const fixture = (n: number) => [...readFileSync(new URL(`../apps/web/src/scan/fixtures/orientation-${n}.jpg`, import.meta.url))];
/** The upright picture's four quarters (scripts/make-orientation-fixtures.mjs). */
const QUARTERS = { tl: [220, 30, 30], tr: [30, 170, 30], bl: [30, 30, 220], br: [230, 210, 30] };
/** 'turns': this browser as it is. 'ignores': a browser that does not apply the tag (see the top of this file). */
type Mode = 'turns' | 'ignores';
const asDecoded = (bytes: number[], mode: Mode) => (mode === 'turns' ? bytes : [...cleanJpeg(new Uint8Array(bytes))]);

/** The size createImageBitmap, called with no options as the scanner calls it, gives the picture. */
function decodedSize(page: Page, photo: number[], mode: Mode) {
  return page.evaluate(
    async ({ bytes }) => {
      const blob = new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' });
      const bitmap = await createImageBitmap(blob);
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      return size;
    },
    { bytes: asDecoded(photo, mode) },
  );
}

/** Decodes, draws on a canvas with `setTransform` and `drawImage` at the given size, and reads the four quarters. */
function drawAndRead(
  page: Page,
  photo: number[],
  mode: Mode,
  t: Transform,
  drawn: { width: number; height: number },
  out: { width: number; height: number },
) {
  return page.evaluate(
    async ({ bytes, t, drawn, out }) => {
      const blob = new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' });
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = out.width;
      canvas.height = out.height;
      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(t.a, t.b, t.c, t.d, t.e, t.f);
      ctx.drawImage(bitmap, 0, 0, drawn.width, drawn.height);
      bitmap.close();
      const at = (fx: number, fy: number) => [
        ...ctx.getImageData(Math.floor(out.width * fx), Math.floor(out.height * fy), 1, 1).data.slice(0, 3),
      ];
      const quarters = { tl: at(0.25, 0.25), tr: at(0.75, 0.25), bl: at(0.25, 0.75), br: at(0.75, 0.75) };
      canvas.width = 0;
      canvas.height = 0;
      return quarters;
    },
    { bytes: asDecoded(photo, mode), t, drawn, out },
  );
}

test('the built-in test picture tells whether this browser turns photos itself', async ({ page }) => {
  const bytes = [...TURN_TEST_JPEG];
  // Chromium decodes the tiny picture and applies its tag; without the tag it stays 2 by 1.
  expect(await decodedSize(page, bytes, 'turns')).toEqual({ width: 1, height: 2 });
  expect(await decodedSize(page, bytes, 'ignores')).toEqual({ width: 2, height: 1 });
});

test('every one of the eight orientations comes out upright exactly once, whether or not the browser turns it', async ({ page }) => {
  for (const mode of ['turns', 'ignores'] as Mode[]) {
    // The browser's answer for the test picture under this way of decoding, as browserTurnsPhotos measures it.
    const turns = (await decodedSize(page, [...TURN_TEST_JPEG], mode)).height === 2;
    expect(turns).toBe(mode === 'turns');
    for (let n = 1; n <= 8; n++) {
      const bytes = fixture(n);
      const tag = readJpegInfo(new Uint8Array(bytes))!.orientation;
      expect(tag).toBe(n as Orientation);
      const decoded = await decodedSize(page, bytes, mode);
      const apply = orientationToApply(tag, turns);
      // Drawn smaller than stored, as the scanner draws a large photo at most 4000 pixels long.
      const drawn = scaledSize(decoded.width, decoded.height, 64);
      const out = uprightSize(drawn.width, drawn.height, apply);
      expect(out, `orientation ${n}, ${mode}`).toEqual({ width: 48, height: 64 });
      const quarters = await drawAndRead(page, bytes, mode, uprightTransform(apply, drawn.width, drawn.height), drawn, out);
      for (const [name, colour] of Object.entries(QUARTERS)) {
        const got = quarters[name as keyof typeof quarters];
        expect(
          got.every((v, i) => Math.abs(v - colour[i]!) <= 30),
          `orientation ${n}, ${mode}: ${name} is ${got.join(',')}`,
        ).toBe(true);
      }
    }
  }
});
