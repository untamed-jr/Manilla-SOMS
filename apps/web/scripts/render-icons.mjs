// Draws the Home Screen icons from icons/icon.svg. Run by hand after the drawing changes: pnpm --filter @manila/web icons
// The PNGs are committed; a build never runs this.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const svg = await readFile(join(web, 'icons', 'icon.svg'));
const out = join(web, 'public', 'icons');
await mkdir(out, { recursive: true });

// The drawing fills the whole square, as the iPhone and the maskable icon need (the phone rounds the corners itself).
const SIZES = {
  'apple-touch-icon.png': 180,
  'icon-192.png': 192,
  'icon-512.png': 512,
  'icon-maskable-512.png': 512,
};
for (const [name, size] of Object.entries(SIZES)) {
  // density keeps the vector sharp at every size; flatten removes any transparency (the iPhone paints it black).
  const png = await sharp(svg, { density: (72 * size) / 512 })
    .resize(size, size)
    .flatten({ background: '#2F363C' })
    .png({ compressionLevel: 9 })
    .toBuffer();
  await writeFile(join(out, name), png);
  console.log(`${name}  ${size} x ${size}`);
}
// The browser-tab icon is the drawing itself with softened corners.
const tab = svg
  .toString()
  .replace('<rect width="512" height="512" fill="#2F363C"/>', '<rect width="512" height="512" rx="96" fill="#2F363C"/>');
await writeFile(join(out, 'favicon.svg'), tab);
console.log('favicon.svg');
