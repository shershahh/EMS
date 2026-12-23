// Vitest for the TEST-ONLY ADR-004 spike (AD-01). Run with `pnpm --filter @ems/adr-004-spike spike`.
// Not part of `test`, `test:unit` or `test:integration`, so CI does not run it; it needs Docker.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.spike.test.ts'],
    hookTimeout: 300_000,
    testTimeout: 180_000,
    fileParallelism: false,
  },
});
