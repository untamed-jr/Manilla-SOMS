import type { FastifyError, FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import type { ErrorCode } from '@manila/shared';

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
  }
}

const STATUS: Partial<Record<ErrorCode, number>> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION: 400,
  UNSUPPORTED_FILE: 400,
  FILE_TOO_LARGE: 413,
  TOO_MANY_ATTEMPTS: 429,
  SERVICE_BUSY: 503,
  MAILBOX_UNAVAILABLE: 503,
  INTERNAL: 500,
};

/** Every code not listed above is a rule conflict: 409. */
export function httpStatus(code: ErrorCode): number {
  return STATUS[code] ?? 409;
}

/** Registered once, in buildApp. Every failure leaves the server as { error: { code, message, details } }. */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setNotFoundHandler((_req, reply) =>
    reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'That page does not exist.', details: null } }),
  );
  app.setErrorHandler((error: FastifyError, req, reply) => {
    if (error instanceof AppError) {
      const retry = (error.details as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
      if (error.code === 'TOO_MANY_ATTEMPTS' && typeof retry === 'number') reply.header('Retry-After', String(retry));
      if (error.code === 'SERVICE_BUSY') reply.header('Retry-After', '5');
      if (error.code === 'MAILBOX_UNAVAILABLE') reply.header('Retry-After', '30');
      return reply
        .status(httpStatus(error.code))
        .send({ error: { code: error.code, message: error.message, details: error.details ?? null } });
    }
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: { code: 'VALIDATION', message: 'Some of the information is missing or not valid.', details: error.issues },
      });
    }
    // Too many parts, files or fields in an upload is a badly shaped request, not a file that is too big.
    if (typeof error.code === 'string' && ['FST_PARTS_LIMIT', 'FST_FILES_LIMIT', 'FST_FIELDS_LIMIT'].includes(error.code)) {
      return reply.status(400).send({ error: { code: 'VALIDATION', message: 'Upload exactly one file.', details: null } });
    }
    if (error.statusCode === 413) {
      // A file over the limit uses the file store's wording (MAX_UPLOAD_BYTES); any other oversized request stays neutral.
      const isFile = error.code === 'FST_REQ_FILE_TOO_LARGE';
      return reply.status(413).send({
        error: {
          code: 'FILE_TOO_LARGE',
          message: isFile ? 'That file is too large (limit 50 MB).' : 'That request is too large.',
          details: null,
        },
      });
    }
    // Malformed requests rejected by Fastify itself (bad JSON, empty body, and so on).
    if (typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 500) {
      return reply.status(400).send({ error: { code: 'VALIDATION', message: 'The request could not be read.', details: null } });
    }
    req.log.error(error);
    const code: ErrorCode = 'INTERNAL';
    return reply.status(httpStatus(code)).send({ error: { code, message: 'Something went wrong on the server.', details: null } });
  });
}
