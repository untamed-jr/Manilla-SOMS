// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRODUCT_NAME } from './config.ts';

const web = join(__dirname, '..');
const read = (path: string) => readFileSync(join(web, path), 'utf8');
const manifest = JSON.parse(read('public/manifest.webmanifest')) as {
  id: string;
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  background_color: string;
  theme_color: string;
  icons: { src: string; sizes: string; type: string; purpose: string }[];
};
const index = read('index.html');
const metaContent = (name: string) => new RegExp(`<meta\\s+name="${name}"\\s+content="([^"]*)"`).exec(index)?.[1];

/** Width and height are the first two numbers after the PNG's IHDR marker. */
function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(join(web, 'public', path));
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe('the app manifest and the home page', () => {
  it('names the app with PRODUCT_NAME, and index.html and the Apple title agree', () => {
    expect(manifest.name).toBe(PRODUCT_NAME);
    expect(manifest.short_name).toBe(PRODUCT_NAME);
    expect(metaContent('apple-mobile-web-app-title')).toBe(PRODUCT_NAME);
    expect(index).toContain(`<title>${PRODUCT_NAME}</title>`);
  });

  it('lists 192, 512 and maskable 512 icons that exist and have those sizes', () => {
    const wanted = [
      { size: 192, purpose: 'any' },
      { size: 512, purpose: 'any' },
      { size: 512, purpose: 'maskable' },
    ];
    for (const { size, purpose } of wanted) {
      const icon = manifest.icons.find((i) => i.sizes === `${size}x${size}` && i.purpose === purpose);
      expect(icon, `${purpose} ${size}`).toBeDefined();
      expect(icon!.type).toBe('image/png');
      expect(existsSync(join(web, 'public', icon!.src))).toBe(true);
      expect(pngSize(icon!.src)).toEqual({ width: size, height: size });
    }
    expect(pngSize('icons/apple-touch-icon.png')).toEqual({ width: 180, height: 180 });
    expect(existsSync(join(web, 'public/icons/favicon.svg'))).toBe(true);
  });

  it('opens full screen, with no outside address and no service worker', () => {
    expect(manifest).toMatchObject({
      id: '/',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      background_color: '#e7e3da',
      theme_color: '#2f363c',
    });
    expect(JSON.stringify(manifest)).not.toMatch(/https?:|serviceworker|shortcuts/i);
    expect(metaContent('apple-mobile-web-app-capable')).toBe('yes');
    expect(metaContent('mobile-web-app-capable')).toBe('yes');
    expect(metaContent('apple-mobile-web-app-status-bar-style')).toBe('black-translucent');
    expect(index).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(index).toContain('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />');
    expect(index).toContain('<link rel="icon" href="/icons/favicon.svg" type="image/svg+xml" />');
    expect(index).not.toMatch(/apple-touch-startup-image|serviceWorker/);
  });

  it('keeps the demo page free of files it will not have, so it stays one file', () => {
    const demo = read('demo.html');
    expect(demo).not.toMatch(/rel="manifest"|href="\/icons\//);
    expect(demo).toContain('name="apple-mobile-web-app-capable"');
  });
});
