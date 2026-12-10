// Draws one invented invoice page picture for the OCR tests (run by hand: node apps/server/scripts/make-ocr-fixture.mjs).
// Nothing here is a real document: the vendor, number, date, PO and amounts are made up.
// Writes src/modules/reader/test/ocr-page.png and ocr-page.json (the words the picture truly holds).
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const out = (name) => fileURLToPath(new URL(`../src/modules/reader/test/${name}`, import.meta.url));

const lines = [
  { y: 130, size: 54, weight: 'bold', text: 'Cedar Ridge Supply' },
  { y: 230, size: 40, weight: 'bold', text: 'INVOICE' },
  { y: 330, size: 34, text: 'Invoice Number: CR-20441' },
  { y: 400, size: 34, text: 'Invoice Date: 03/09/2027' },
  { y: 470, size: 34, text: 'PO Number: 7731-B' },
  {
    y: 590,
    size: 34,
    text: 'Gauze pads, box of 200',
    more: [
      [1000, '12'],
      [1250, '148.50'],
    ],
  },
  {
    y: 660,
    size: 34,
    text: 'Exam gloves, medium',
    more: [
      [1000, '30'],
      [1250, '262.00'],
    ],
  },
  {
    y: 730,
    size: 34,
    text: 'Shipping and handling',
    more: [
      [1000, '1'],
      [1250, '18.75'],
    ],
  },
  { y: 850, size: 38, weight: 'bold', text: 'Total: $429.25' },
  { y: 960, size: 30, text: 'Thank you for your business' },
];

const WIDTH = 1700;
const HEIGHT = 1100;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
<rect width="100%" height="100%" fill="white"/>
${lines
  .flatMap((l) =>
    [[100, l.text], ...(l.more ?? [])].map(
      ([x, text]) =>
        `<text x="${x}" y="${l.y}" font-family="DejaVu Sans, Arial, sans-serif" font-size="${l.size}" font-weight="${l.weight ?? 'normal'}" fill="black">${esc(text)}</text>`,
    ),
  )
  .join('\n')}
</svg>`;

// Turned slightly, as a hand-held scan would be, and saved as a plain grey PNG.
await sharp(Buffer.from(svg))
  .rotate(1.2, { background: '#ffffff' })
  .flatten({ background: '#ffffff' })
  .grayscale()
  .png({ compressionLevel: 9, palette: true, colours: 16 })
  .toFile(out('ocr-page.png'));

const words = lines.flatMap((l) => [l.text, ...(l.more ?? []).map((m) => m[1])].flatMap((t) => t.split(/\s+/)));
writeFileSync(
  out('ocr-page.json'),
  JSON.stringify({ words, number: 'CR-20441', date: '03/09/2027', po: '7731-B', total: '$429.25' }, null, 2) + '\n',
);
console.log('wrote ocr-page.png and ocr-page.json');
