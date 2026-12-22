// Vitest for @ems/ui: unit only (node environment; components are rendered with react-dom/server).
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [{ test: { name: 'unit', include: ['test/**/*.test.ts', 'test/**/*.test.tsx'] } }],
  },
});
