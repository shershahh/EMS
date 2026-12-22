// Vitest for @ems/contracts (S03-C2a). Unit only: no Docker, no network.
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
      { test: { name: 'integration', include: ['test/**/*.int.test.ts'] } },
    ],
  },
});
