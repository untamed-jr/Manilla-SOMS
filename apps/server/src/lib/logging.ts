import type { FastifyServerOptions } from 'fastify';

/**
 * Settings for the server's log (pino, built into Fastify). One line per request: method, address, status and time.
 * Request bodies are never logged, and the cookie, Authorization and Set-Cookie headers are blanked if they are ever
 * logged, so a sign-in session can never leak into a log file.
 */
export function loggerOptions(
  level: string | undefined = process.env.LOG_LEVEL,
): Exclude<FastifyServerOptions['logger'], boolean | undefined> {
  return {
    level: level?.trim() || 'info',
    redact: {
      paths: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
      censor: '[hidden]',
    },
  };
}
