/**
 * The board's view in a real browser (#797): the week on a desktop, the list where fewer than
 * three of its days fit. jsdom has neither media queries nor layout, so this is where the line
 * (frontend/src/boardView.ts) and the week's columns meet a window. The other specs drive the
 * list, 660 px wide (playwright.config.ts); this one sets its own widths, and changes nothing.
 */
import { expect, test } from '@playwright/test'
import { currentIdentity, signInAs } from '../support/identity'

const identity = currentIdentity()

// Set by e2e/live/backend-state.ts for a live run; never set against the Compose stack.
test.skip(() => process.env.LIVE_BACKEND_DOWN === '1', 'the environment is down')

test.use({ viewport: { width: 1280, height: 800 } })

test('shows the week on a desktop, and the list once the window is too narrow for three days', async ({ page }) => {
  await signInAs(page, identity, identity.primary)

  await expect(page.locator('.week')).toBeVisible()
  // Next week, which shows its days from Monday: this one starts from today, so on a weekend it
  // shows fewer than three, however wide the window.
  await page.getByRole('button', { name: 'Next week' }).click()
  await expect.poll(() => page.locator('.week-day').count()).toBeGreaterThanOrEqual(3)
  await expect(page.getByRole('group', { name: 'View' })).toHaveCount(0)

  await page.setViewportSize({ width: 660, height: 800 })

  await expect(page.locator('.week')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Add a task' })).toBeVisible()
})
