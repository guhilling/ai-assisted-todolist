import { defineConfig, devices } from '@playwright/test'

// The only identity a deployed environment has; set here, so a run without it does not go looking
// for a Keycloak button on qa.
process.env.E2E_IDENTITY ??= 'cognito'
// And a live run, which is what tells the scenarios that CloudFront is in front of them.
process.env.LIVE_BASE_URL ??= 'https://taskfest-qa.cloud.hilling.de'

/**
 * The signed-in scenarios (tests/login.spec.ts, and tests/attachments.spec.ts, which uploads to the
 * environment's real attachment bucket) against a deployed environment, with its test
 * accounts (#144).
 *
 * The same tests the Compose suite runs, signed in as qa's Cognito test accounts instead of the local
 * Keycloak ones: E2E_IDENTITY=cognito, and the passwords the live-test job has just set, in
 * E2E_PASSWORD_ONE and E2E_PASSWORD_TWO. Before and after, the accounts' tasks are cleared; while the
 * environment is down, everything skips (live/backend-state.ts).
 *
 * Serial, as against the Compose stack: the scenarios share the two accounts. No retries, for the
 * same reason as the smoke checks -- a flaky live run is a finding.
 *
 * Every scenario is recorded, and in CI a JSON report says which video is whose:
 * collect-live-videos.py names them, and the newest run's are published on the site under
 * `videos/` for the documentation to link to. A video shows the test accounts and their tasks; the
 * passwords go into a password field, as dots, and are new on every run.
 *
 * Not tests/shortcut-badge.spec.ts (#386): it checks a stylesheet, which a deployment cannot
 * change, and would only add two sign-ins and two videos of a key badge to every run.
 *
 * No traces, unlike the Compose suite: a trace records what each `fill` typed and every request's
 * body, so the sign-in -- the typed password, and the form Cognito's login page posts -- would put
 * this run's passwords into the report a failed run uploads. The video and the screenshots show
 * what went wrong without them.
 */
export default defineConfig({
  testDir: './tests',
  testIgnore: 'shortcut-badge.spec.ts',
  globalSetup: ['./live/backend-state.ts', './live/test-accounts.ts'],
  globalTeardown: './live/test-accounts.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI
    ? [
        ['html', { open: 'never', outputFolder: 'playwright-report-live-signed-in' }],
        ['json', { outputFile: 'live-videos/report.json' }],
        ['list'],
      ]
    : 'list',
  timeout: 60_000,
  use: {
    baseURL: process.env.LIVE_BASE_URL,
    trace: 'off',
    screenshot: 'only-on-failure',
    video: 'on',
  },
  // A desktop browser just narrower than the week needs (frontend/src/boardView.ts, #797): the
  // specs drive the list -- its inline editor, its sections -- which is the board only where fewer
  // than three of the week's days fit. 660 px is still wider than the list's own 640 px.
  projects: [{ name: 'live-signed-in', use: { ...devices['Desktop Chrome'], viewport: { width: 660, height: 720 } } }],
})
