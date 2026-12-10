import type { ApiErrorBody } from '@manila/shared';

/** What the server sends when it refuses something: { error: { code, message, details } }. */
export class ApiError extends Error {
  readonly code: string;
  readonly details: unknown;
  readonly status: number;

  constructor(code: string, message: string, details: unknown, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.details = details;
    this.status = status;
  }
}

/** Retry only when the server could not be reached. Any answer from it, even a refusal or a strange one, is final. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  return !(error instanceof ApiError && error.status > 0) && failureCount < 2;
}

// These two answer 401 as part of normal business: the session query reads it as "nobody is signed in", and a wrong
// password is shown on the form. Neither should end a session that may have just begun.
const NO_SESSION_RESET = new Set(['/api/auth/login', '/api/auth/me']);
let unauthorizedHandler: (() => void) | null = null;

/** The session registers here, so a 401 from any call ends the session and sends the person to sign in. */
export function onUnauthorized(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function errorFrom(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as Partial<ApiErrorBody>;
    const e = body.error;
    if (e && typeof e.code === 'string' && typeof e.message === 'string') {
      return new ApiError(e.code, e.message, e.details ?? null, res.status);
    }
  } catch {
    // The body was not JSON; fall through to the plain message.
  }
  return new ApiError('INTERNAL', 'Something went wrong on the server. Please try again.', null, res.status);
}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    // A form (a file upload) goes as it is, so the browser adds the boundary the server needs to read it.
    const isForm = body instanceof FormData;
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      signal,
      headers: body === undefined || isForm ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('NETWORK', 'Manila could not reach the server. Check your connection and try again.', null, 0);
  }
  if (!res.ok) {
    const error = await errorFrom(res);
    if (res.status === 401 && !NO_SESSION_RESET.has(path)) unauthorizedHandler?.();
    throw error;
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  try {
    return (text ? JSON.parse(text) : undefined) as T;
  } catch {
    // A page or proxy answered instead of the server: say so plainly rather than show a parser message.
    throw new ApiError('BAD_RESPONSE', 'The server sent an unexpected answer. Please try again.', null, res.status);
  }
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown, signal?: AbortSignal) => request<T>('POST', path, body, signal),
  /** An upload: a form with the file and its details. */
  postForm: <T>(path: string, form: FormData, signal?: AbortSignal) => request<T>('POST', path, form, signal),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string, body?: unknown) => request<T>('DELETE', path, body),
};
