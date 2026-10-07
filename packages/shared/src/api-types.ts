import type { Role } from './roles.ts';

/** Who is signed in, as the server reports it from sign-in and /api/auth/me. */
export type SessionUser = { id: string; displayName: string; role: Role };

/** One drawer of the cabinet, as GET /api/years reports it. */
export type YearSummary = { year: number; status: 'open' | 'closed'; folderCount: number };

/** What every failed API call sends back: { error: { code, message, details } }. */
export type ApiErrorBody = { error: { code: string; message: string; details: unknown } };
