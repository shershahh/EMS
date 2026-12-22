// Vite config used only by tools/dev/dev-run.mjs: same React and Tailwind plugins as apps/web/vite.config.ts plus a dev proxy so
// the browser talks to the API on the web origin (the API sends no CORS headers; its refresh cookie is same-origin).
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const webDir = fileURLToPath(new URL('../../apps/web/', import.meta.url));
const req = createRequire(pathToFileURL(`${webDir}package.json`).href);
const react = (await import(pathToFileURL(req.resolve('@vitejs/plugin-react')).href)).default;
const tailwind = (await import(pathToFileURL(req.resolve('@tailwindcss/vite')).href)).default;

export default {
  root: webDir,
  plugins: [react(), tailwind()],
  server: {
    host: 'localhost',
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:3000' } },
  },
};
