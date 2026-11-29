import { defineConfig } from '@playwright/test';

/**
 * The browser smoke test (e2e/): drives the built page, dist/index.html, in Chromium.
 * `npm run test:e2e` builds first. Playwright is pinned to 1.61, whose Chromium is revision 1228.
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  fullyParallel: true,
  reporter: 'list',
  use: { browserName: 'chromium', viewport: { width: 1400, height: 900 } },
});
