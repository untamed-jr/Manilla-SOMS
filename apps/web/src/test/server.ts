import { setupServer } from 'msw/node';
import { buildFakeApi, type FakeOptions } from './fakeApi.ts';

export const server = setupServer();

export { makeUser, type FakeOptions, type TestUser, type TestYear } from './fakeApi.ts';
export { errorBody } from './errors.ts';

/** Puts the stand-in for the server's /api routes in place for one test. Returns what the screens sent, for checking. */
export function useFakeApi(opts: FakeOptions = {}) {
  const { handlers, sent } = buildFakeApi(opts);
  server.use(...handlers);
  return sent;
}
