import { expect, test } from '@playwright/test'
import { dismissOnboarding, gotoPage } from './host.ts'

test('task sidebar auto-collapse can be enabled and persists', async ({ page }, testInfo) => {
  await gotoPage(page)
  await dismissOnboarding(page)

  const openTaskSettings = async () => {
    await page.getByRole('button', { name: 'Account menu', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: 'Side card', exact: true }).click()
    return page.getByRole('switch', { name: 'Collapse sidebar when tasks finish', exact: true })
  }

  const setCollapse = async (setting: Awaited<ReturnType<typeof openTaskSettings>>, enabled: boolean) => {
    const saved = page.waitForResponse(response =>
      new URL(response.url()).pathname.endsWith('/sidebar/api/settings.update')
        && response.request().method() === 'POST',
    )
    await setting.click()
    const response = await saved
    expect(response.ok()).toBe(true)
    await expect(setting).toHaveAttribute('aria-checked', String(enabled))
  }

  const setting = await openTaskSettings()
  await expect(setting).toHaveAttribute('aria-checked', 'false')
  await setCollapse(setting, true)
  await page.reload()
  await dismissOnboarding(page)
  const saved = await openTaskSettings()
  await expect(saved).toHaveAttribute('aria-checked', 'true')
  await saved.scrollIntoViewIfNeeded()
  await page.getByRole('dialog').filter({ has: saved }).last().screenshot({
    path: testInfo.outputPath('task-auto-collapse-settings.png'),
    animations: 'disabled',
  })
  await setCollapse(saved, false)
})
