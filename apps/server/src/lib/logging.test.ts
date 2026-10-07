import { Writable } from 'node:stream';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { loggerOptions } from './logging.ts';

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, done) {
      lines.push(String(chunk));
      done();
    },
  });
  return { lines, stream };
}

describe('loggerOptions', () => {
  it('defaults to info and takes the level from the setting', () => {
    expect(loggerOptions(undefined).level).toBe('info');
    expect(loggerOptions('').level).toBe('info');
    expect(loggerOptions('warn').level).toBe('warn');
  });

  it('hides cookies, Authorization and Set-Cookie wherever the logger writes them', async () => {
    const { lines, stream } = capture();
    // Serializers that pass everything through, so only the redaction setting stands between a secret and the log.
    const passThrough = (value: object) => value as Record<string, unknown>;
    const app = Fastify({ logger: { ...loggerOptions('info'), serializers: { req: passThrough, res: passThrough }, stream } });
    app.log.info(
      {
        req: { headers: { cookie: 'manila_session=SECRET-COOKIE', authorization: 'Bearer SECRET-AUTH', accept: 'text/html' } },
        res: { headers: { 'set-cookie': 'manila_session=SECRET-SET' } },
      },
      'check',
    );
    await app.close();
    const log = lines.join('');
    expect(log).toContain('"msg":"check"');
    expect(log).toContain('[hidden]');
    expect(log).toContain('text/html'); // other headers are kept
    for (const secret of ['SECRET-COOKIE', 'SECRET-AUTH', 'SECRET-SET']) expect(log).not.toContain(secret);
  });

  it('does not put cookies or bodies in the normal request lines', async () => {
    const { lines, stream } = capture();
    const app = Fastify({ logger: { ...loggerOptions('info'), stream } });
    app.post('/x', async () => ({}));
    await app.inject({ method: 'POST', url: '/x', headers: { cookie: 'manila_session=SECRET-COOKIE' }, payload: { a: 'SECRET-BODY' } });
    await app.close();
    expect(lines.join('')).not.toMatch(/SECRET/);
  });

  it('logs requests when the level is info', async () => {
    const { lines, stream } = capture();
    const app = Fastify({ logger: { ...loggerOptions('info'), stream } });
    app.get('/x', async () => ({}));
    await app.inject({ url: '/x' });
    await app.close();
    expect(lines.join('')).toContain('"msg":"incoming request"');
  });
});
