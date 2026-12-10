import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { server } from './server.ts';

// How long a `findBy…` or `waitFor` waits for something that needs the mock server. The library's own 1 second is too short
// for the first wait of a test: opening a page there is a sign-in check plus several mock-server round trips, then a
// role query over the whole page, and on a busy machine that took 1.0 to 1.7 seconds (measured; it made the first test of
// Inbox.file.test.tsx fail now and then). A wait that succeeds still ends the moment the thing appears, so a passing run is no slower.
configure({ asyncUtilTimeout: 5000 });

// Node's fetch cannot resolve '/api/...' on its own; the browser would resolve it against the page address.
const realFetch = globalThis.fetch;

// The browser-like FormData and File here are jsdom's, which Node's fetch cannot send. Copy an upload into Node's own kinds.
const readBytes = (blob: Blob) =>
  new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });

async function nativeForm(form: FormData): Promise<FormData> {
  const empty = new Response('a=1', { headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  const NativeFormData = (await empty.formData()).constructor as typeof FormData;
  const NativeFile = (await import('node:buffer')).File;
  const copy = new NativeFormData();
  for (const [key, value] of form.entries()) {
    if (typeof value === 'string') copy.append(key, value);
    else copy.append(key, new NativeFile([new Uint8Array(await readBytes(value))], value.name, { type: value.type }) as unknown as Blob);
  }
  return copy;
}

// Sent as plain bytes: a form body streamed through the mock server never finishes arriving.
async function asBytes(init: RequestInit, form: FormData): Promise<RequestInit> {
  const packed = new Request('http://localhost/', { method: 'POST', body: await nativeForm(form) });
  return { ...init, body: new Uint8Array(await packed.arrayBuffer()), headers: { 'Content-Type': packed.headers.get('content-type')! } };
}

globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) =>
  realFetch(typeof input === 'string' && input.startsWith('/') ? new URL(input, window.location.origin) : input, init);

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  // After the mock server has taken over fetch, so an upload is already plain bytes when the mock server sees it.
  const mocked = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) =>
    mocked(input, init?.body instanceof FormData ? await asBytes(init, init.body) : init);
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());

// jsdom has no scrolling and only complains when asked to. The screens scroll to the top on every move.
if (typeof window !== 'undefined') window.scrollTo = (() => {}) as typeof window.scrollTo;
