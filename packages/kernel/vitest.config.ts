// Vitest for @ems/kernel (S01-C3; layout from @ems/db S00-C5).
//   unit        **/test/**/*.test.ts (not *.int.test.ts) — no Docker, no network
//   integration **/test/**/*.int.test.ts — Testcontainers (PostgreSQL 16 + PgBouncer); needs Docker
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['**/test/**/*.test.ts'],
          exclude: ['**/test/**/*.int.test.ts', '**/node_modules/**', 'dist/**'],
        },
      },
      {
        test: {
          name: 'integration',
          include: ['**/test/**/*.int.test.ts'],
          exclude: ['**/node_modules/**', 'dist/**'],
          // Container start (and a first-time image pull) happens in hooks.
          hookTimeout: 180_000,
          testTimeout: 60_000,
        },
      },
    ],
  },
});
