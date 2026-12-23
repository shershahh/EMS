// Vitest for @ems/control-plane (S02-C2a; layout from @ems/kernel S01-C3).
//   unit        test/**/*.test.ts (not *.int.test.ts) — no Docker, no network
//   integration test/**/*.int.test.ts — Testcontainers (PostgreSQL 16 + redis-control); needs Docker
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
