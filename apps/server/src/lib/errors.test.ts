import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ERROR_CODES, type ErrorCode } from '@manila/shared';
import { createTestApp } from '../test/helpers.ts';
import { AppError, httpStatus } from './errors.ts';

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

describe('error mapping', () => {
  it('maps every code to the planned HTTP status', () => {
    const expected: Record<ErrorCode, number> = {
      UNAUTHENTICATED: 401,
      FORBIDDEN: 403,
      NOT_FOUND: 404,
      VALIDATION: 400,
      UNSUPPORTED_FILE: 400,
      FILE_TOO_LARGE: 413,
      FOLDER_NOT_EMPTY: 409,
      DUPLICATE_INVOICE: 409,
      MULTIPLE_RECEIPTS: 409,
      RECEIPT_IN_USE: 409,
      MIXED_VENDORS: 409,
      INVOICE_NOT_OPEN: 409,
      YEAR_CLOSED: 409,
      AMOUNT_MISMATCH: 409,
      VENDOR_NOT_FOUND: 409,
      FOLDER_NOT_FOUND: 409,
      FOLDER_ARCHIVED: 409,
      FILE_WITH_AMOUNT: 409,
      BILL_ON_HOLD: 409,
      TOO_MANY_ATTEMPTS: 429,
      SERVICE_BUSY: 503,
      MAILBOX_UNAVAILABLE: 503,
      EMAIL_ALREADY_FILED: 409,
      INTERNAL: 500,
    };
    expect(Object.keys(expected).sort()).toEqual([...ERROR_CODES].sort());
    for (const code of ERROR_CODES) expect(httpStatus(code)).toBe(expected[code]);
  });

  it('maps FOLDER_NOT_EMPTY to 409 with the error body', async () => {
    const t = await createTestApp();
    close = t.close;
    t.app.get('/test/boom', async () => {
      throw new AppError('FOLDER_NOT_EMPTY', 'This folder still has documents.', { count: 3 });
    });
    const res = await t.app.inject({ method: 'GET', url: '/test/boom' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: { code: 'FOLDER_NOT_EMPTY', message: 'This folder still has documents.', details: { count: 3 } },
    });
  });

  it('maps SERVICE_BUSY to 503 with a Retry-After header', async () => {
    const t = await createTestApp();
    close = t.close;
    t.app.get('/test/busy', async () => {
      throw new AppError('SERVICE_BUSY', 'Sign-in is busy right now. Please try again in a moment.');
    });
    const res = await t.app.inject({ method: 'GET', url: '/test/busy' });
    expect(res.statusCode).toBe(503);
    expect(res.headers['retry-after']).toBe('5');
    expect(res.json().error).toMatchObject({ code: 'SERVICE_BUSY', message: 'Sign-in is busy right now. Please try again in a moment.' });
  });

  it('words an oversized JSON body neutrally', async () => {
    const t = await createTestApp();
    close = t.close;
    t.app.post('/test/json', async () => ({ ok: true }));
    const body = JSON.stringify({ pad: 'x'.repeat(1_100_000) });
    const json = await t.app.inject({ method: 'POST', url: '/test/json', payload: body, headers: { 'content-type': 'application/json' } });
    expect(json.statusCode).toBe(413);
    expect(json.json().error).toMatchObject({ code: 'FILE_TOO_LARGE', message: 'That request is too large.' });
  });

  it('answers unknown URLs with the NOT_FOUND envelope', async () => {
    const t = await createTestApp();
    close = t.close;
    const res = await t.app.inject({ method: 'GET', url: '/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: expect.any(String), details: null } });
  });

  it('maps Zod errors to 400 VALIDATION', async () => {
    const t = await createTestApp();
    close = t.close;
    t.app.post('/test/zod', async (req) => z.object({ name: z.string().min(1) }).parse(req.body));
    const res = await t.app.inject({ method: 'POST', url: '/test/zod', payload: { name: '' } });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.error.code).toBe('VALIDATION');
    expect(typeof body.error.message).toBe('string');
    expect(body.error.details).toEqual(expect.any(Array));
  });

  // Relies on Fastify's default 1 MB bodyLimit; revisit if buildApp ever sets its own.
  it("maps Fastify's payload-too-large to 413 FILE_TOO_LARGE", async () => {
    const t = await createTestApp();
    close = t.close;
    t.app.post('/test/big', async () => ({ ok: true }));
    const res = await t.app.inject({
      method: 'POST',
      url: '/test/big',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ x: 'a'.repeat(2 * 1024 * 1024) }),
    });
    expect(res.statusCode).toBe(413);
    expect(res.json().error.code).toBe('FILE_TOO_LARGE');
  });

  it('hides unexpected errors behind a plain 500', async () => {
    const t = await createTestApp();
    close = t.close;
    t.app.get('/test/crash', async () => {
      throw new Error('secret internals');
    });
    const res = await t.app.inject({ method: 'GET', url: '/test/crash' });
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('secret internals');
    expect(res.json().error.code).toBe('INTERNAL');
  });
});
