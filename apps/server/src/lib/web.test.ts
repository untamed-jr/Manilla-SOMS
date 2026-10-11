import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.ts';
import { closeTestDb, createTestDb } from '../test/helpers.ts';
import type { Db } from '../db/client.ts';

describe('serving the web app', () => {
  let app: FastifyInstance;
  let db: Db;
  let tmp: string;

  beforeAll(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'manila-web-test-'));
    const webDir = join(tmp, 'dist');
    await mkdir(join(webDir, 'assets'), { recursive: true });
    await writeFile(join(webDir, 'index.html'), '<!doctype html><title>Manila</title><div id="root"></div>');
    await writeFile(join(webDir, 'assets', 'app.js'), 'console.log("app")');
    // The real app files: the build copies apps/web/public into dist, so the real ones are served here.
    const publicDir = fileURLToPath(new URL('../../../web/public', import.meta.url));
    await mkdir(join(webDir, 'icons'), { recursive: true });
    await copyFile(join(publicDir, 'manifest.webmanifest'), join(webDir, 'manifest.webmanifest'));
    await copyFile(join(publicDir, 'icons', 'icon-192.png'), join(webDir, 'icons', 'icon-192.png'));
    await copyFile(join(publicDir, 'icons', 'favicon.svg'), join(webDir, 'icons', 'favicon.svg'));
    db = await createTestDb();
    app = await buildApp({ db, dataDir: join(tmp, 'data'), webDir });
  });
  afterAll(async () => {
    await app.close();
    await closeTestDb(db);
    await rm(tmp, { recursive: true, force: true });
  });

  it('serves the home page', async () => {
    const res = await app.inject({ method: 'GET', url: '/', headers: { accept: 'text/html' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.body).toContain('<div id="root">');
  });

  it('serves built files as they are', async () => {
    const res = await app.inject({ method: 'GET', url: '/assets/app.js' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/javascript/);
    expect(res.body).toBe('console.log("app")');
  });

  it('serves index.html for deep links so a reload on a screen still works', async () => {
    for (const url of ['/folders/123', '/years/2027', '/login']) {
      const res = await app.inject({ method: 'GET', url, headers: { accept: 'text/html,application/xhtml+xml' } });
      expect(res.statusCode, url).toBe(200);
      expect(res.body, url).toContain('<div id="root">');
    }
  });

  it('answers a missing file with the JSON not-found message, not the home page', async () => {
    for (const url of ['/assets/missing.js', '/.env', '/favicon.ico']) {
      const res = await app.inject({ method: 'GET', url, headers: { accept: 'text/html' } });
      expect(res.statusCode, url).toBe(404);
      expect(res.json().error.code, url).toBe('NOT_FOUND');
    }
  });

  it('serves a page address only to a browser asking for HTML', async () => {
    const res = await app.inject({ method: 'GET', url: '/folders/1', headers: { accept: 'application/json' } });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
    expect((await app.inject({ method: 'GET', url: '/folders/1' })).statusCode).toBe(404);
  });

  it('sends security headers, with no HSTS', async () => {
    const res = await app.inject({ method: 'GET', url: '/', headers: { accept: 'text/html' } });
    expect(res.headers['content-security-policy']).toBe(
      "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    );
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('same-origin');
    expect(res.headers['strict-transport-security']).toBeUndefined();
    const api = await app.inject({ method: 'GET', url: '/api/health' });
    expect(api.headers['x-content-type-options']).toBe('nosniff');
  });

  it('keeps built files for a year and re-checks index.html every time', async () => {
    const asset = await app.inject({ method: 'GET', url: '/assets/app.js' });
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    const index = await app.inject({ method: 'GET', url: '/', headers: { accept: 'text/html' } });
    expect(index.headers['cache-control']).toBe('no-cache');
    const deep = await app.inject({ method: 'GET', url: '/folders/1', headers: { accept: 'text/html' } });
    expect(deep.headers['cache-control']).toBe('no-cache');
  });

  it('serves the manifest as application/manifest+json, re-checked every time', async () => {
    const res = await app.inject({ method: 'GET', url: '/manifest.webmanifest' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/manifest\+json/);
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.json()).toMatchObject({ display: 'standalone', start_url: '/' });
    // Asked for as a page, it is still the file and never index.html.
    const asked = await app.inject({ method: 'GET', url: '/manifest.webmanifest', headers: { accept: 'text/html' } });
    expect(asked.json().display).toBe('standalone');
  });

  it('serves the icons with their own types, and answers 404 for /sw.js', async () => {
    const png = await app.inject({ method: 'GET', url: '/icons/icon-192.png' });
    expect(png.statusCode).toBe(200);
    expect(png.headers['content-type']).toBe('image/png');
    expect(png.rawPayload.subarray(1, 4).toString()).toBe('PNG');
    expect(png.headers['cache-control']).toBe('no-cache'); // not in /assets/, so not named by content: re-checked
    const svg = await app.inject({ method: 'GET', url: '/icons/favicon.svg' });
    expect(svg.headers['content-type']).toMatch(/^image\/svg\+xml/);
    const sw = await app.inject({ method: 'GET', url: '/sw.js', headers: { accept: 'text/html' } });
    expect(sw.statusCode).toBe(404);
    expect(sw.json().error.code).toBe('NOT_FOUND');
  });

  it('still answers an unknown /api path with the JSON not-found message', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/unknown' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'That page does not exist.', details: null } });
  });

  it('still serves the real API', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true });
  });

  it('does not turn a missing file into the home page for other methods', async () => {
    const res = await app.inject({ method: 'POST', url: '/folders/123' });
    expect(res.statusCode).toBe(404);
  });
});

describe('without a built web app', () => {
  it('leaves everything outside /api as not found', async () => {
    const db = await createTestDb();
    const app = await buildApp({ db, dataDir: '/nonexistent' });
    expect((await app.inject({ method: 'GET', url: '/folders/1' })).statusCode).toBe(404);
    await app.close();
    await closeTestDb(db);
  });
});
