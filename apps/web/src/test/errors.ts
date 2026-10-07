import { HttpResponse } from 'msw';
import type { ApiErrorBody } from '@manila/shared';

/** What the server sends when it refuses something: { error: { code, message, details } }. */
export function errorBody(code: string, message: string, status: number) {
  const body: ApiErrorBody = { error: { code, message, details: null } };
  return HttpResponse.json(body, { status });
}
