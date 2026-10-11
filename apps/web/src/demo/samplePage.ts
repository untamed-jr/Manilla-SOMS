/** Invented text for the demo's sample page. No real company, plain letters only. */
export const SAMPLE_PAGE_LINES = [
  'Cedar Ridge Supply',
  'Invoice CR-2044',
  'Invoice date 2027-01-11',
  'PO 30215-PM',
  'Total $318.40',
] as const;

const TABLE_WIDTH = 1600;
const TABLE_HEIGHT = 1200;

/**
 * Draws a white page, turned slightly, on a dark "table", and returns it as a photo (sample-page.jpg), so the scanner has
 * a page to find and straighten without a camera. Nothing is fetched; no picture file is part of the build.
 */
export async function drawSamplePage(): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = TABLE_WIDTH;
  canvas.height = TABLE_HEIGHT;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('Drawing is not available here.');
  g.fillStyle = '#26211c';
  g.fillRect(0, 0, TABLE_WIDTH, TABLE_HEIGHT);
  g.save();
  g.translate(TABLE_WIDTH / 2, TABLE_HEIGHT / 2);
  g.rotate((-5 * Math.PI) / 180);
  const w = 800;
  const h = 1035; // Letter proportions, a little under the photo's height
  g.shadowColor = 'rgba(0,0,0,0.5)';
  g.shadowBlur = 24;
  g.fillStyle = '#fbfbf8';
  g.fillRect(-w / 2, -h / 2, w, h);
  g.shadowColor = 'transparent';
  g.fillStyle = '#1d1d1d';
  g.textBaseline = 'top';
  SAMPLE_PAGE_LINES.forEach((line, i) => {
    g.font = i === 0 ? 'bold 56px sans-serif' : '40px sans-serif';
    g.fillText(line, -w / 2 + 70, -h / 2 + 90 + i * 100);
  });
  g.fillStyle = '#9a9a9a';
  for (let i = 0; i < 12; i++) g.fillRect(-w / 2 + 70, -h / 2 + 640 + i * 28, i % 3 === 2 ? 360 : 640, 10);
  g.restore();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
  if (!blob) throw new Error('Drawing is not available here.');
  return new File([blob], 'sample-page.jpg', { type: 'image/jpeg' });
}
