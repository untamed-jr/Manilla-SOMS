// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as viteBuild } from 'vite';
import { afterAll, describe, expect, it } from 'vitest';

function filesIn(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesIn(path) : [path];
  });
}

// github.com/Hopding/pdf-lib: pdf-lib's default "made by" text, which Manila replaces with "Manila" in every scan.
const ALLOWED = /^https?:\/\/(www\.w3\.org|github\.com\/facebook\/react|github\.com\/Hopding\/pdf-lib$|tanstack\.com|reactrouter\.com|react\.dev|reactjs\.org)/;

/** Every outside address in the built files, except the libraries' own help links inside their messages. */
function outsideAddresses(files: string[]): string[] {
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
  return hits;
}

/** The script index.html starts: the one every visit loads. */
function mainScript(dir: string): string {
  const src = /<script type="module"[^>]*src="\/([^"]+)"/.exec(readFileSync(join(dir, 'index.html'), 'utf8'))?.[1];
  if (!src) throw new Error('index.html names no script');
  return join(dir, src);
}

/** The main script stays small: about 300 KB now, so pdf-lib (about 450 KB) could never slip into it unnoticed. */
const MAIN_SCRIPT_MAX_BYTES = 400_000;
/** The plan's budget for the page finder (D11): about 15 to 25 KB of script expected, 40 KB at most. */
const PAGE_FINDER_MAX_BYTES = 40 * 1024;
/** The plan's budget for the whole scanner (Task 8): 40 KB at most, the page finder included. */
const SCANNER_MAX_BYTES = 40 * 1024;
/** The plain string scan/scanner.ts exports to tell its built file apart. */
const SCANNER_MARK = 'manila-scanner-1';

/** A built script and every script it loads with a plain `import` (not `import()`, which waits until it is called). */
function staticallyLoaded(file: string): string[] {
  const seen = new Set<string>([file]);
  const queue = [file];
  while (queue.length > 0) {
    const code = readFileSync(queue.pop()!, 'utf8');
    for (const m of code.matchAll(/(?:\bimport|\bexport)\s*(?:[\w$*{}\s,]*?\bfrom\s*)?["']\.{1,2}\/([^"']+\.js)["']/g)) {
      const path = join(file, '..', m[1]!.replace(/^.*\//, ''));
      if (!seen.has(path)) {
        seen.add(path);
        queue.push(path);
      }
    }
  }
  return [...seen];
}

/** Messages found only inside pdf-lib's own code, which survive minifying (Manila's code names its parts too). */
const PDF_LIB = /SOI not found in JPEG|Hopding\/pdf-lib/;

/**
 * Builds as `pnpm build` does. Vitest sets NODE_ENV to "test", which makes the React plugin compile JSX in its
 * development form (with each file's full path written in), so the main script would grow with the folder the code
 * sits in. NODE_ENV is "production" while the build runs, so the test measures what ships.
 */
async function productionBuild(build: NonNullable<Parameters<typeof viteBuild>[0]>['build'], mode?: 'demo') {
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await viteBuild({ logLevel: 'silent', mode, build });
  } finally {
    process.env.NODE_ENV = before;
  }
}

describe('built web app', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'manila-web-'));
  afterAll(() => rmSync(outDir, { recursive: true, force: true }));

  it('refers to no outside address: fonts and scripts all come from the server', async () => {
    await productionBuild({ outDir, emptyOutDir: true });
    const files = filesIn(outDir);
    expect(files.some((f) => f.endsWith('.woff2'))).toBe(true); // fonts are bundled
    expect(outsideAddresses(files)).toEqual([]);
    expect(readFileSync(mainScript(outDir), 'utf8')).not.toMatch(PDF_LIB);
    expect(statSync(mainScript(outDir)).size).toBeLessThanOrEqual(MAIN_SCRIPT_MAX_BYTES);
  }, 120_000);

  it('loads pdf-lib as its own file, only when the scan PDF is made, and keeps it out of the main script', async () => {
    // Until the Scan pages screen uses it (plan Task 9), the scan PDF maker is built here as a second entry, the way
    // that screen will load it: pdf-lib must still come out as a separate file fetched on demand.
    const dir = mkdtempSync(join(tmpdir(), 'manila-web-pdf-'));
    const web = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
    try {
      await productionBuild({
        outDir: dir,
        emptyOutDir: true,
        // Keep the second entry's exports, as an app build would otherwise drop an entry nothing calls.
        rollupOptions: { input: { index: web('index.html'), scanPdf: web('src/scan/makePdf.ts') }, preserveEntrySignatures: 'exports-only' },
      });
      const scripts = filesIn(dir).filter((f) => f.endsWith('.js'));
      const main = mainScript(dir);
      const entry = scripts.find((f) => /\/scanPdf-[^/]+\.js$/.test(f))!;
      expect(entry).toBeDefined();
      const withPdfLib = scripts.filter((f) => PDF_LIB.test(readFileSync(f, 'utf8')));
      expect(withPdfLib).toHaveLength(1);
      expect(withPdfLib[0]).not.toBe(main);
      expect(withPdfLib[0]).not.toBe(entry);
      // The maker fetches it with import() when called, not when the maker itself is loaded.
      const pdfLibFile = withPdfLib[0]!.slice(withPdfLib[0]!.lastIndexOf('/') + 1);
      expect(readFileSync(entry, 'utf8')).toMatch(new RegExp(`import\\([^)]*${pdfLibFile.replace('.', '\\.')}`));
      expect(readFileSync(entry, 'utf8')).not.toMatch(new RegExp(`^import[^(]*${pdfLibFile.replace('.', '\\.')}`, 'm'));
      expect(readFileSync(main, 'utf8')).not.toMatch(PDF_LIB);
      expect(readFileSync(main, 'utf8')).not.toContain(pdfLibFile);
      expect(statSync(main).size).toBeLessThanOrEqual(MAIN_SCRIPT_MAX_BYTES);
      expect(outsideAddresses(filesIn(dir))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it('builds the page finder as its own files, under 40 KB, none of them part of the main script', async () => {
    // Until the scanner entry loads it (plan Task 8), the page finder is built here as a second entry, as that entry
    // will load it: none of its files may be the main script or a file the main script imports.
    const dir = mkdtempSync(join(tmpdir(), 'manila-web-finder-'));
    const web = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
    try {
      await productionBuild({
        outDir: dir,
        emptyOutDir: true,
        rollupOptions: { input: { index: web('index.html'), pageFinder: web('src/scan/findPage.ts') }, preserveEntrySignatures: 'exports-only' },
      });
      const scripts = filesIn(dir).filter((f) => f.endsWith('.js'));
      const entry = scripts.find((f) => /\/pageFinder-[^/]+\.js$/.test(f))!;
      expect(entry).toBeDefined();
      const finder = staticallyLoaded(entry);
      const main = staticallyLoaded(mainScript(dir));
      expect(finder.filter((f) => main.includes(f))).toEqual([]);
      const bytes = finder.reduce((n, f) => n + statSync(f).size, 0);
      expect(bytes).toBeGreaterThan(5_000); // the finder really is in these files
      expect(bytes).toBeLessThanOrEqual(PAGE_FINDER_MAX_BYTES);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it('builds the scanner as its own files, under 40 KB, apart from the main script and pdf-lib', async () => {
    // Until the Scan pages screen loads it with import() (plan Task 9), the scanner is built here as a second entry.
    const dir = mkdtempSync(join(tmpdir(), 'manila-web-scanner-'));
    const web = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
    try {
      await productionBuild({
        outDir: dir,
        emptyOutDir: true,
        rollupOptions: { input: { index: web('index.html'), scanner: web('src/scan/scanner.ts') }, preserveEntrySignatures: 'exports-only' },
      });
      const scripts = filesIn(dir).filter((f) => f.endsWith('.js'));
      const main = mainScript(dir);
      const scannerFiles = scripts.filter((f) => readFileSync(f, 'utf8').includes(SCANNER_MARK));
      expect(scannerFiles).toHaveLength(1);
      expect(scannerFiles[0]).not.toBe(main);
      const loaded = staticallyLoaded(scannerFiles[0]!);
      expect(loaded.filter((f) => staticallyLoaded(main).includes(f))).toEqual([]);
      expect(loaded.reduce((n, f) => n + statSync(f).size, 0)).toBeLessThanOrEqual(SCANNER_MAX_BYTES);
      expect(readFileSync(main, 'utf8')).not.toContain(SCANNER_MARK);
      expect(readFileSync(main, 'utf8')).not.toMatch(PDF_LIB);
      for (const f of loaded) expect(readFileSync(f, 'utf8')).not.toMatch(PDF_LIB);
      expect(outsideAddresses(filesIn(dir))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it('ships the manifest and the icons, and builds no service worker and registers none', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'manila-web-sw-'));
    try {
      await productionBuild({ outDir: dir, emptyOutDir: true });
      const files = filesIn(dir).map((f) => f.slice(dir.length + 1));
      for (const name of ['manifest.webmanifest', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/favicon.svg']) {
        expect(files, name).toContain(name);
      }
      expect(files.filter((f) => /(^|\/)(sw|service-worker|workbox[^/]*)\.js$/.test(f))).toEqual([]);
      for (const file of filesIn(dir).filter((f) => /\.(html|js)$/.test(f))) {
        expect(readFileSync(file, 'utf8'), file).not.toMatch(/serviceWorker/);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it('builds the demo as one file with nothing from the public folder beside it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'manila-demo-'));
    try {
      await productionBuild({ outDir: dir, emptyOutDir: true }, 'demo');
      expect(filesIn(dir).map((f) => f.slice(dir.length + 1))).toEqual(['index.html']);
      // The plan's cap for the one-file demo (Task 10 adds the scanner and pdf-lib to it).
      expect(statSync(join(dir, 'index.html')).size).toBeLessThan(2 * 1024 * 1024);
      const html = readFileSync(join(dir, 'index.html'), 'utf8');
      expect(html).toContain('name="apple-mobile-web-app-capable"');
      expect(html).toMatch(/<link rel="apple-touch-icon" href="data:image\/png;base64,/);
      expect(html).not.toMatch(/rel="manifest"|serviceWorker/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
