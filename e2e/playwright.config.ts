import { defineConfig, devices } from '@playwright/test'

/**
 * Playwright configuration for the browser end-to-end suite.
 *
 * There is deliberately no `webServer` block: the stack is owned by
 * deployment/docker/docker-compose.e2e.serverless.yml, so bring the containers up first and run
 * these tests against them. The suite is serial
 * because the tests share one database.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['html', { open: 'never' }], ['list']] : 'list',
  timeout: 60_000,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // A desktop browser just narrower than the week needs (frontend/src/boardView.ts, #797): the
  // specs drive the list -- its inline editor, its sections -- which is the board only where fewer
  // than three of the week's days fit. 660 px is still wider than the list's own 640 px.
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 660, height: 720 } } }],
})
