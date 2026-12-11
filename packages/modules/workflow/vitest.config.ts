// Vitest for @ems/workflow (S12-C2a; layout from @ems/notification S11-C2a).
//   unit        test/**/*.test.ts (not *.int.test.ts) — no Docker, no network
//   integration test/**/*.int.test.ts — none in S12-C2a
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
          // Container start (and a first-time image pull) happens in hooks.
          hookTimeout: 180_000,
          testTimeout: 60_000,
        },
      },
    ],
  },
});
