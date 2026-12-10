import { ApiError } from './api.ts';

/**
 * The words to show for a refused request. A refusal for a badly filled-in form carries its detailed reasons in `details`;
 * the one rule worded for people is the password length, so that reason is shown instead of the general message.
 */
export function refusalText(error: unknown): string {
  if (!(error instanceof Error)) return 'Something went wrong. Please try again.';
  if (error instanceof ApiError && error.code === 'VALIDATION' && Array.isArray(error.details)) {
    const reasons = error.details
      .filter(
        (d): d is { path: unknown[]; message: string } =>
          !!d &&
          typeof d === 'object' &&
          Array.isArray((d as { path?: unknown }).path) &&
          typeof (d as { message?: unknown }).message === 'string',
      )
      .filter((d) => d.path[0] === 'password')
      .map((d) => d.message);
    if (reasons.length > 0) return [...new Set(reasons)].join(' ');
  }
  return error.message;
}
