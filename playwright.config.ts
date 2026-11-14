import { defineConfig, devices } from '@playwright/test';

/**
 * Browser-Tests (Ende-zu-Ende). Lokal: `npm run e2e` (startet bei Bedarf den
 * Entwicklungsserver). Zeitabhängige Abläufe (minütliche Sicherung und
 * Synchronisation) werden mit der Uhr-Simulation von Playwright beschleunigt.
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'off',
    viewport: { width: 1440, height: 900 },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: 'npm run dev -- --port 5173 --strictPort',
    url: 'http://localhost:5173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
