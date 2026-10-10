import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
