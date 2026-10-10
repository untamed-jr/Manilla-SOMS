import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Each test builds a fresh in-memory database, which can be slow on first run.
  test: { testTimeout: 30_000, hookTimeout: 30_000 },
});
