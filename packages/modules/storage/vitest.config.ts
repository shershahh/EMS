// Vitest for @ems/storage (S10-C2; layout from @ems/crypto S05-C1).
//   unit        test/**/*.test.ts (not *.int.test.ts) — no Docker, no network
//   integration test/**/*.int.test.ts — Testcontainers (PostgreSQL 16 + LocalStack S3); needs Docker
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['test/**/*.test.ts'],
          exclude: ['test/**/*.int.test.ts'],
        },
      },
      {
        test: {
          name: 'integration',
          include: ['test/**/*.int.test.ts'],
          // Container start (and a first-time image pull) happens in hooks. Each file starts its own PostgreSQL +
          // LocalStack pair; CI runs several packages at once, so files run one at a time and the hook gets 300 s
          // (a 180 s timeout was hit twice on a loaded runner; the suite takes ~25 s locally).
          hookTimeout: 300_000,
          fileParallelism: false,
          testTimeout: 60_000,
        },
      },
    ],
  },
});
