import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * The clickable demo ships as ONE html file, so it can be hosted anywhere as a static page: scripts, styles and fonts
 * all go inside it. Only the Latin fonts in the modern format are kept, to keep the file small.
 */
function singleFileDemo(): Plugin {
  return {
    name: 'manila-single-file-demo',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const page = bundle['demo.html'];
        if (!page || page.type !== 'asset') throw new Error('The demo page was not built.');
        const textOf = (name: string) => {
          const file = bundle[name];
          if (!file) throw new Error(`Missing ${name} in the demo build.`);
          delete bundle[name];
          return file.type === 'chunk' ? file.code : String(file.source);
        };
        let html = String(page.source);
        html = html.replace(/<link rel="stylesheet"[^>]*href="\/?([^"]+)"[^>]*>/g, (_m, name: string) => {
          const css = textOf(name).replace(/,\s*url\([^)]*\)\s*format\("woff"\)/g, '');
          return `<style>${css}</style>`;
        });
        // Dropped on purpose: the page needs no preload hints once everything is inside it.
        html = html.replace(/<link rel="modulepreload"[^>]*>/g, '');
        html = html.replace(/<script type="module"[^>]*src="\/?([^"]+)"[^>]*><\/script>/g, (_m, name: string) => {
          // A script may not contain a closing script tag, so any inside the code is written in a form that reads the same.
          return `<script type="module">${textOf(name).replace(/<\/script/gi, '<\\/script')}</script>`;
        });
        delete bundle['demo.html'];
        this.emitFile({ type: 'asset', fileName: 'index.html', source: html });
      },
    },
  };
}

/**
 * The demo is one file with no folder beside it, so its Home Screen icon goes inside it as a data address. (The real
 * app links the icon file from index.html and serves it from the public folder.)
 */
function demoHomeScreenIcon(): Plugin {
  return {
    name: 'manila-demo-home-screen-icon',
    transformIndexHtml() {
      const png = readFileSync(new URL('./public/icons/apple-touch-icon.png', import.meta.url)).toString('base64');
      return [{ tag: 'link', attrs: { rel: 'apple-touch-icon', href: `data:image/png;base64,${png}` }, injectTo: 'head' }];
    },
  };
}

export default defineConfig(({ mode }) => {
  const demo = mode === 'demo';
  return {
    plugins: [react(), ...(demo ? [demoHomeScreenIcon(), singleFileDemo()] : [])],
    // The demo is one file: the manifest and icons of the real app are not copied beside it.
    publicDir: demo ? false : 'public',
    server: { proxy: { '/api': 'http://localhost:3000' } },
    ...(demo
      ? {
          build: {
            outDir: 'dist-demo',
            emptyOutDir: true,
            assetsInlineLimit: Number.MAX_SAFE_INTEGER,
            cssCodeSplit: false,
            modulePreload: false,
            // One file: the Scan pages screen, the scanner and pdf-lib are folded in rather than fetched later.
            rollupOptions: { input: 'demo.html', output: { inlineDynamicImports: true } },
          },
        }
      : {}),
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      testTimeout: 30_000,
    },
  };
});
