// Vitest for @ems/audit (S04-C2/C3; layout from @ems/eventing).
//   unit        test/**/*.test.ts (not *.int.test.ts) — no Docker, no network
//   integration test/**/*.int.test.ts — Testcontainers (PostgreSQL 16); needs Docker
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
