// Vitest for @ems/web: unit tests only (node environment, no jsdom). The client is tested through a stubbed
// `fetch`; components are tested with react-dom/server. Browser flows are exercised against the local stack.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
        },
      },
    ],
  },
});
