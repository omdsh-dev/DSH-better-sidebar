import { expect, test } from '@playwright/test'
import { dismissOnboarding } from './host'

test('the shell stays reachable when Get started opens after the preview notice closes', async ({ page }) => {
  await page.setContent(`
    <button onclick="this.textContent = 'Session opened'">New session</button>
    <dialog aria-label="Preview Notice" open>
      <button onclick="this.closest('dialog').close()">Continue</button>
    </dialog>
    <dialog aria-label="Get started">
      <button onclick="this.closest('dialog').close()">Close</button>
    </dialog>
  `)
  await dismissOnboarding(page)

  // The host finishes loading its provider list after the first dialog closes.
  await page.locator('dialog[aria-label="Get started"]').evaluate((dialog: HTMLDialogElement) => dialog.showModal())
  await page.getByRole('button', { name: 'New session' }).click({ timeout: 5_000 })
  await expect(page.getByRole('button', { name: 'Session opened' })).toBeVisible()
})
