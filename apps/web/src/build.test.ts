// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { afterAll, describe, expect, it } from 'vitest';

function filesIn(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesIn(path) : [path];
  });
}

const ALLOWED = /^https?:\/\/(www\.w3\.org|github\.com\/facebook\/react|tanstack\.com|reactrouter\.com|react\.dev|reactjs\.org)/;

describe('built web app', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'manila-web-'));
  afterAll(() => rmSync(outDir, { recursive: true, force: true }));

  it('refers to no outside address: fonts and scripts all come from the server', async () => {
    await build({ logLevel: 'silent', build: { outDir, emptyOutDir: true } });
    const files = filesIn(outDir);
    expect(files.some((f) => f.endsWith('.woff2'))).toBe(true); // fonts are bundled
    const hits: string[] = [];
    for (const file of files.filter((f) => /\.(html|css|js|webmanifest|json)$/.test(f))) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/https?:\/\/[^\s"'`)\\<>]+/g)) {
        // Only the libraries' own help links, which sit inside warning messages and are never fetched, and the
        // SVG namespace name are allowed. Anything in the page or the styles must stay on the server.
        const isText = file.endsWith('.js') && ALLOWED.test(m[0]);
        if (!isText) hits.push(`${file}: ${m[0]}`);
      }
    }
    expect(hits).toEqual([]);
  }, 120_000);
});
