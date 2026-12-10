// Makes the photo fixtures for the scan's orientation and EXIF tests. Run by hand from apps/web after changing it:
//   node scripts/make-orientation-fixtures.mjs
// The JPEGs are committed; a build or a test never runs this. It also prints TURN_TEST_JPEG for src/scan/orientation.ts.
//
// orientation-<n>.jpg (n = 1 to 8): one upright picture, 96 wide by 128 tall, made of four coloured quarters (red top
// left, green top right, blue bottom left, yellow bottom right), stored turned or mirrored the way a camera stores it
// and tagged with EXIF orientation n, so that applying the tag gives the upright picture back. Every one of the eight is
// checked here against sharp's own reading of the tag (libvips, an implementation independent of Manila's).
//
// camera-gps.jpg: an upright 120 by 90 photo carrying what a phone adds: EXIF with a camera name and a GPS position,
// XMP naming a town, an MPF header, and a second picture after the end of the first (as iPhones store a depth or HDR
// map), which has its own EXIF. None of it may reach a stored scan.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'scan', 'fixtures');
await mkdir(out, { recursive: true });

const QUARTERS = { tl: [220, 30, 30], tr: [30, 170, 30], bl: [30, 30, 220], br: [230, 210, 30] };
const W = 96;
const H = 128;

function upright() {
  const px = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const c = QUARTERS[(y < H / 2 ? 't' : 'b') + (x < W / 2 ? 'l' : 'r')];
      px.set(c, (y * W + x) * 3);
    }
  }
  return px;
}

// Where stored pixel (x, y) of a picture stored sw by sh ends up once orientation n is applied (EXIF 2.3, tag 0x0112).
const UPRIGHT = {
  1: (x, y) => [x, y],
  2: (x, y, sw) => [sw - 1 - x, y],
  3: (x, y, sw, sh) => [sw - 1 - x, sh - 1 - y],
  4: (x, y, sw, sh) => [x, sh - 1 - y],
  5: (x, y) => [y, x],
  6: (x, y, sw, sh) => [sh - 1 - y, x],
  7: (x, y, sw, sh) => [sh - 1 - y, sw - 1 - x],
  8: (x, y, sw) => [y, sw - 1 - x],
};

function stored(n) {
  const u = upright();
  const [sw, sh] = n >= 5 ? [H, W] : [W, H];
  const px = Buffer.alloc(sw * sh * 3);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const [ux, uy] = UPRIGHT[n](x, y, sw, sh);
      u.copy(px, (y * sw + x) * 3, (uy * W + ux) * 3, (uy * W + ux) * 3 + 3);
    }
  }
  return { px, sw, sh };
}

const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 24);

for (let n = 1; n <= 8; n++) {
  const { px, sw, sh } = stored(n);
  const jpeg = await sharp(px, { raw: { width: sw, height: sh, channels: 3 } })
    .jpeg({ quality: 95, chromaSubsampling: '4:4:4' })
    .withMetadata({ orientation: n })
    .toBuffer();
  // libvips applies the tag: the result must be the upright picture.
  const { data, info } = await sharp(jpeg).rotate().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== W || info.height !== H) throw new Error(`orientation ${n}: libvips made ${info.width} by ${info.height}`);
  for (const [name, [cx, cy]] of Object.entries({ tl: [24, 32], tr: [72, 32], bl: [24, 96], br: [72, 96] })) {
    const at = (cy * W + cx) * info.channels;
    if (!near([data[at], data[at + 1], data[at + 2]], QUARTERS[name])) throw new Error(`orientation ${n}: ${name} is wrong`);
  }
  await writeFile(join(out, `orientation-${n}.jpg`), jpeg);
  console.log(`orientation-${n}.jpg  stored ${sw} by ${sh}, ${jpeg.length} bytes`);
}

// The phone's extras, all made up: no real place or camera.
const XMP =
  '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
  '<rdf:Description xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" photoshop:City="Testtown"/></rdf:RDF></x:xmpmeta>';
const exif = (make) => ({
  IFD0: { Make: make, Model: 'Testphone 1' },
  IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '34/1 9/1 7/1', GPSLongitudeRef: 'W', GPSLongitude: '118/1 26/1 5/1' },
});
const photo = await sharp({ create: { width: 120, height: 90, channels: 3, background: '#d8c8a0' } })
  .jpeg({ quality: 90 })
  .withExif(exif('ManilaTestCam'))
  .withXmp(XMP)
  .toBuffer();
const second = await sharp({ create: { width: 30, height: 20, channels: 3, background: '#404040' } })
  .jpeg({ quality: 50 })
  .withExif(exif('ManilaTestCamSecond'))
  .toBuffer();
// An APP2 "MPF" header right after the start, as a phone writes it (its contents do not matter here).
const mpfBody = Buffer.concat([Buffer.from('MPF\0', 'latin1'), Buffer.alloc(24)]);
const mpf = Buffer.concat([Buffer.from([0xff, 0xe2, 0, mpfBody.length + 2]), mpfBody]);
const camera = Buffer.concat([photo.subarray(0, 2), mpf, photo.subarray(2), second]);
const meta = await sharp(camera).metadata();
if (meta.orientation !== undefined && meta.orientation !== 1) throw new Error('camera-gps.jpg must be upright');
if (!meta.exif || !meta.xmp) throw new Error('camera-gps.jpg lost its EXIF or XMP');
await writeFile(join(out, 'camera-gps.jpg'), camera);
console.log(`camera-gps.jpg  120 by 90, ${camera.length} bytes`);

// The picture browserTurnsPhotos decodes: 2 by 1 grey pixels with a hand-made EXIF block holding orientation 6 only.
const grey = await sharp({ create: { width: 2, height: 1, channels: 3, background: '#808080' } })
  .toColourspace('b-w')
  .jpeg({ quality: 50, optimiseCoding: true })
  .toBuffer();
const tiff = Buffer.from([
  0x4d,
  0x4d,
  0x00,
  0x2a,
  0x00,
  0x00,
  0x00,
  0x08, // big-endian TIFF header, first directory at 8
  0x00,
  0x01, // one entry
  0x01,
  0x12,
  0x00,
  0x03,
  0x00,
  0x00,
  0x00,
  0x01,
  0x00,
  0x06,
  0x00,
  0x00, // Orientation, SHORT, 1 value: 6
  0x00,
  0x00,
  0x00,
  0x00, // no next directory
]);
const app1Body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0, app1Body.length + 2]), app1Body]);
const turnTest = Buffer.concat([grey.subarray(0, 2), app1, grey.subarray(2)]);
const tm = await sharp(turnTest).metadata();
if (tm.width !== 2 || tm.height !== 1 || tm.orientation !== 6) throw new Error('the turn test picture is wrong');
console.log(`TURN_TEST_JPEG (${turnTest.length} bytes):\n${turnTest.toString('base64')}`);
