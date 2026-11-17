import { delay, http, HttpResponse } from 'msw';
import type { Reading } from '@manila/shared';
import { errorBody } from './errors.ts';

export type ReaderFake = {
  /** What the reader answers, or a function of the file name. Without it the reader finds nothing. */
  answer?: Reading | ((fileName: string) => Reading);
  /** Holds every answer until released, to look at the screen while Manila is still reading. */
  hold?: Promise<void>;
  /** What GET /api/receipts/:id/suggestions answers, by receipt id, or '*' for any receipt (default: nothing), or 'fail' for a server error. */
  suggestions?: Record<string, { invoiceIds: string[]; creditMemoIds: string[] }> | 'fail';
  /** Refuses with this status (for example 403 for a Viewer, 500 for a failure). */
  fail?: number;
};

/** A stand-in for POST /api/reader/read. `reads` lists every request, with the file name and the source sent. */
export function readerHandlers(opts: ReaderFake = {}) {
  const reads: { name: string; source: string | undefined }[] = [];
  /** Names of files whose request the screen cancelled while it was still waiting. */
  const cancelled: string[] = [];
  const handlers = [
    http.get('/api/receipts/:id/suggestions', ({ params }) => {
      if (opts.suggestions === 'fail') return errorBody('INTERNAL', 'Something went wrong on the server.', 500);
      return HttpResponse.json(opts.suggestions?.[String(params.id)] ?? opts.suggestions?.['*'] ?? { invoiceIds: [], creditMemoIds: [] });
    }),
    http.post('/api/reader/read', async ({ request }) => {
      const form = await request.formData();
      const file = form.get('file');
      const meta = JSON.parse(String(form.get('meta') ?? '{}')) as { source?: string };
      const name = file !== null && typeof file !== 'string' ? file.name : '';
      reads.push({ name, source: meta.source });
      request.signal.addEventListener('abort', () => cancelled.push(name));
      if (opts.hold) await opts.hold;
      else await delay(0);
      if (opts.fail) return errorBody('INTERNAL', 'Something went wrong on the server.', opts.fail);
      const a = opts.answer ?? { status: 'nothing' as const };
      return HttpResponse.json(typeof a === 'function' ? a(name) : a);
    }),
  ];
  return { handlers, reads, cancelled };
}
