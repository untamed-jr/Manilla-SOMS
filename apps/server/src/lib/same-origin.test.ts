import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readdir } from 'node:fs/promises';
import { documents } from '../db/schema.ts';
import { createTestApp } from '../test/helpers.ts';

type T = Awaited<ReturnType<typeof createTestApp>>;
let t: T;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

const HOST = 'manila.office:3000';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

let invoiceNo = 0;
function upload(headers: Record<string, string>) {
  const boundary = '----guardtest';
  const part = (disp: string, body: Buffer | string, type = '') =>
    Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: ${disp}${type}\r\n\r\n`), Buffer.from(body), Buffer.from('\r\n')]);
  const meta = {
    kind: 'invoice',
    vendorName: 'Palmwood',
    confirmNewVendor: true,
    invoiceNumber: `INV-${++invoiceNo}`,
    invoiceDate: '2026-10-01',
    totalCents: 1000,
    destination: 'open_bills',
  };
  const payload = Buffer.concat([
    part('form-data; name="meta"', JSON.stringify(meta)),
    part('form-data; name="file"; filename="a.pdf"', PDF, '\r\nContent-Type: application/pdf'),
    Buffer.from(`--${boundary}--\r\n`),
  ]);
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, host: HOST, ...headers } };
}

describe('cross-site request guard', () => {
  it('refuses an upload that names another website as its origin, and stores nothing', async () => {
    const a = await t.as('filer');
    for (const origin of ['https://evil.example', 'http://manila.office:4000', 'http://manila.office', 'null']) {
      const res = await a.inject({ method: 'POST', url: '/api/documents', ...upload({ origin }) });
      expect(res.statusCode, origin).toBe(403);
      expect(res.json().error).toMatchObject({ code: 'FORBIDDEN', message: 'This request came from another website.' });
    }
    expect(await t.db.select().from(documents)).toHaveLength(0);
    expect(await readdir(t.dataDir)).toEqual([]);
  });

  it('refuses a browser-declared cross-site request even without an Origin', async () => {
    const a = await t.as('admin');
    const res = await a.inject({
      method: 'POST',
      url: '/api/folders',
      headers: { 'sec-fetch-site': 'cross-site' },
      payload: { year: 2026, title: 'X' },
    });
    expect(res.statusCode).toBe(403);
    expect((await a.inject({ method: 'GET', url: '/api/years/2026/folders' })).json()).toEqual([]);
  });

  it('refuses PATCH and DELETE from another website too, and sign-in', async () => {
    const a = await t.as('admin');
    const headers = { origin: 'https://evil.example' };
    for (const [method, url] of [
      ['PATCH', '/api/folders/00000000-0000-4000-8000-000000000001'],
      ['DELETE', '/api/folders/00000000-0000-4000-8000-000000000001'],
      ['POST', '/api/auth/login'],
    ] as const) {
      expect((await a.inject({ method, url, headers, payload: {} })).statusCode, method + url).toBe(403);
    }
  });

  it('lets same-origin requests, requests without an Origin, and same-origin fetch metadata through', async () => {
    const a = await t.as('filer');
    const same = await a.inject({ method: 'POST', url: '/api/documents', ...upload({ origin: `http://${HOST}` }) });
    expect(same.statusCode).toBe(200);
    expect((await a.inject({ method: 'POST', url: '/api/documents', ...upload({}) })).statusCode).toBe(200);
    const meta = await a.inject({
      method: 'POST',
      url: '/api/documents',
      ...upload({ origin: `http://${HOST}`, 'sec-fetch-site': 'same-origin' }),
    });
    expect(meta.statusCode).toBe(200);
    // The default port is left out of both headers by browsers.
    const plain = await a.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { origin: 'http://manila.office', host: 'manila.office' },
    });
    expect(plain.statusCode).toBe(200);
  });

  it('does not touch reads', async () => {
    const a = await t.as('viewer');
    const res = await a.inject({
      method: 'GET',
      url: '/api/years',
      headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
    });
    expect(res.statusCode).toBe(200);
    expect((await t.app.inject({ method: 'GET', url: '/api/health', headers: { origin: 'https://evil.example' } })).statusCode).toBe(200);
  });
});
