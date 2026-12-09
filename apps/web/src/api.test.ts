import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, onUnauthorized, shouldRetry } from './api.ts';
import { server } from './test/server.ts';

describe('api client', () => {
  afterEach(() => onUnauthorized(null));

  it('returns the JSON body of a successful call', async () => {
    server.use(http.get('/api/things', () => HttpResponse.json([{ id: 1 }])));
    expect(await api.get<{ id: number }[]>('/api/things')).toEqual([{ id: 1 }]);
  });

  it('sends the body as JSON with each write method', async () => {
    const seen: string[] = [];
    server.use(
      http.all('/api/things', async ({ request }) => {
        seen.push(`${request.method} ${request.headers.get('content-type')} ${await request.text()}`);
        return HttpResponse.json({ ok: true });
      }),
    );
    await api.post('/api/things', { a: 1 });
    await api.patch('/api/things', { a: 2 });
    await api.put('/api/things', { a: 3 });
    expect(seen).toEqual(['POST application/json {"a":1}', 'PATCH application/json {"a":2}', 'PUT application/json {"a":3}']);
  });

  it('sends an upload as a form, with no JSON header, so the file and its details arrive', async () => {
    let seen = '';
    server.use(
      http.post('/api/things', async ({ request }) => {
        const form = await request.formData();
        const file = form.get('file') as File;
        seen = `${request.headers.get('content-type')?.split(';')[0]} ${file.name} ${await file.text()} ${String(form.get('meta'))}`;
        return HttpResponse.json({ ok: true });
      }),
    );
    const form = new FormData();
    form.append('file', new File(['hello'], 'a.pdf', { type: 'application/pdf' }));
    form.append('meta', '{"kind":"misc"}');
    await api.postForm('/api/things', form);
    expect(seen).toBe('multipart/form-data a.pdf hello {"kind":"misc"}');
  });

  it('deletes without a body and copes with an empty reply', async () => {
    server.use(http.delete('/api/things/1', () => new HttpResponse(null, { status: 204 })));
    await expect(api.del('/api/things/1')).resolves.toBeUndefined();
  });

  it('turns the server error body into an ApiError', async () => {
    server.use(
      http.get('/api/things', () =>
        HttpResponse.json(
          { error: { code: 'FOLDER_NOT_EMPTY', message: 'That folder still has documents.', details: { n: 2 } } },
          { status: 409 },
        ),
      ),
    );
    const err = await api.get('/api/things').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      code: 'FOLDER_NOT_EMPTY',
      message: 'That folder still has documents.',
      details: { n: 2 },
      status: 409,
    });
  });

  it('gives a plain message when the error body is not JSON', async () => {
    server.use(http.get('/api/things', () => new HttpResponse('<html>Bad gateway</html>', { status: 502 })));
    const err = (await api.get('/api/things').catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(502);
    expect(err.code).toBe('INTERNAL');
    expect(err.message).toMatch(/something went wrong/i);
  });

  it('gives a plain message when the server cannot be reached', async () => {
    server.use(http.get('/api/things', () => HttpResponse.error()));
    const err = (await api.get('/api/things').catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(0);
    expect(err.message).toMatch(/could not reach/i);
  });

  it('tells the session handler about a 401, except from the sign-in call', async () => {
    const handler = vi.fn();
    onUnauthorized(handler);
    server.use(
      http.get('/api/things', () =>
        HttpResponse.json({ error: { code: 'UNAUTHENTICATED', message: 'Please sign in.', details: null } }, { status: 401 }),
      ),
      http.post('/api/auth/login', () =>
        HttpResponse.json({ error: { code: 'UNAUTHENTICATED', message: 'Wrong.', details: null } }, { status: 401 }),
      ),
    );
    await expect(api.get('/api/things')).rejects.toBeInstanceOf(ApiError);
    expect(handler).toHaveBeenCalledTimes(1);
    await expect(api.post('/api/auth/login', { username: 'a', password: 'b' })).rejects.toMatchObject({ message: 'Wrong.' });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('gives a plain message when a good status comes with a body that is not JSON', async () => {
    server.use(http.get('/api/things', () => new HttpResponse('<html>Login portal</html>', { status: 200 })));
    const err = (await api.get('/api/things').catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.message).toBe('The server sent an unexpected answer. Please try again.');
    expect(err.status).toBe(200);
  });

  it('retries only when the server could not be reached', () => {
    expect(shouldRetry(0, new ApiError('NETWORK', 'x', null, 0))).toBe(true);
    expect(shouldRetry(2, new ApiError('NETWORK', 'x', null, 0))).toBe(false);
    expect(shouldRetry(0, new ApiError('BAD_RESPONSE', 'x', null, 200))).toBe(false);
    expect(shouldRetry(0, new ApiError('FORBIDDEN', 'x', null, 403))).toBe(false);
  });
});
