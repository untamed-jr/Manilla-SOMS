import { defineConfig } from 'vitest/config';

// Used only by mutation testing (stryker.config.json): just the test files that cover the risky modules,
// so every change Stryker makes is checked against a few minutes of tests, not the whole suite.
export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
    include: [
      'src/modules/bundles/bundles.test.ts',
      'src/modules/documents/{documents,edit,changes,upload}.test.ts',
      'src/modules/auth/{auth,throttle,throttle.slow}.test.ts',
      'src/modules/reader/{parse,fields,fields.lookalikes,split,vendor}.test.ts',
      'src/modules/classifier/rules.test.ts',
      'src/modules/inbox/{file,mover,actions,mail-items,file-guards,mover-guards}.test.ts',
      'src/modules/trash/trash.test.ts',
    ],
  },
});
