import { defineConfig } from '@playwright/test';
import process from 'node:process';

/**
 * The browser smoke test (e2e/): drives the built page, dist/index.html, in Chromium.
 * `npm run test:e2e` builds first. Playwright is pinned to 1.61, whose Chromium is revision 1228.
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  fullyParallel: true,
  reporter: 'list',
  use: {
    browserName: 'chromium',
    viewport: { width: 1400, height: 900 },
    // measuring coverage, the training test serves the coverage build in place of the server's page, which
    // Chromium's local network checks then take for another site's: its live WebSocket would be blocked
    ...(process.env.E2E_COVERAGE ? { launchOptions: { args: ['--disable-features=LocalNetworkAccessChecks'] } } : {}),
  },
});
