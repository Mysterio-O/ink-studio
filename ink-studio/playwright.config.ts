import { defineConfig } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { outputFolder: 'output/playwright-report', open: 'never' }]],
  outputDir: 'output/playwright-results',
  use: {
    baseURL: 'http://localhost:8081',
    viewport: { width: 1600, height: 1000 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'off',
    // Local static server, no auth/certs involved.
    ignoreHTTPSErrors: true,
  },
  webServer: {
    // Serve the production build exactly like START_WINDOWS.bat does.
    command: 'python -m http.server 8081 --directory dist',
    url: 'http://localhost:8081/index.html',
    reuseExistingServer: true,
    timeout: 30_000,
    cwd: rootDir,
  },
});
