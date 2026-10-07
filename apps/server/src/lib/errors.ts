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
      return reply
        .status(httpStatus(error.code))
        .send({ error: { code: error.code, message: error.message, details: error.details ?? null } });
    }
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: { code: 'VALIDATION', message: 'Some of the information is missing or not valid.', details: error.issues },
      });
    }
    if (error.statusCode === 413) {
      return reply
        .status(413)
        .send({ error: { code: 'FILE_TOO_LARGE', message: 'That upload is too large.', details: null } });
    }
    // Malformed requests rejected by Fastify itself (bad JSON, empty body, and so on).
    if (typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 500) {
      return reply
        .status(400)
        .send({ error: { code: 'VALIDATION', message: 'The request could not be read.', details: null } });
    }
    req.log.error(error);
    return reply
      .status(500)
      .send({ error: { code: 'INTERNAL', message: 'Something went wrong on the server.', details: null } });
  });
}
