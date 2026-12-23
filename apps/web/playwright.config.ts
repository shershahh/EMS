// E2E suite for the console (R0 LLD §12 / TEST-070, TEST-071). It drives the REAL local stack (pnpm dev:up,
// dev:bootstrap, dev:run: web :5173, API :3000, worker, dev IdP :4010) and uses only roles and labels, so it is
// independent of how the UI is implemented. Run: pnpm --filter @ems/web test:e2e
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { defineConfig } from '@playwright/test';

/** PW_CHROMIUM_PATH wins; otherwise reuse a Chromium already installed by Playwright (any revision). */
function chromium(): string | undefined {
  if (process.env['PW_CHROMIUM_PATH']) return process.env['PW_CHROMIUM_PATH'];
  const bases = [
    join(homedir(), 'AppData', 'Local', 'ms-playwright'),
    join(homedir(), '.cache', 'ms-playwright'),
    join(homedir(), 'Library', 'Caches', 'ms-playwright'),
  ];
  for (const base of bases) {
    if (!existsSync(base)) continue;
    for (const d of readdirSync(base)
      .filter((x) => x.startsWith('chromium-'))
      .sort()
      .reverse())
      for (const rel of [
        'chrome-win64/chrome.exe',
        'chrome-win/chrome.exe',
        'chrome-linux64/chrome',
        'chrome-linux/chrome',
        'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
      ])
        if (existsSync(join(base, d, rel))) return join(base, d, rel);
  }
  return undefined;
}

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    baseURL: process.env['E2E_BASE_URL'] ?? 'http://localhost:5173',
    viewport: { width: 1440, height: 900 },
    launchOptions: { ...(chromium() ? { executablePath: chromium() as string } : {}) },
    trace: 'off',
  },
});
