/**
 * Settings → Side card wheel scroll chain (#1411).
 *
 * The section mounts into the host settings shell whose options column is a
 * plain block scroller; the plugin pane is height-adaptive there and never
 * overflows. A non-overflowing scroll container carrying
 * `overscroll-behavior: contain` swallowed the wheel instead of chaining to
 * the shell scroller, deadlocking the page. This case pins the chain: with
 * the pane not overflowing and the shell scroller overflowing, a wheel over
 * the pane must scroll the shell scroller. Red without the fix, green with it.
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { createHostApi, dismissOnboarding, gotoPage, hostRpc } from './host.ts'

test('wheel over the side-card settings pane scrolls the shell options column', async ({ page }) => {
  page.setDefaultTimeout(15_000)
  const api = await createHostApi()
  try {
    const path = join(process.env.DSH_E2E_WORKSPACE ?? tmpdir(), `settings-scroll-${Date.now()}`)
    mkdirSync(path, { recursive: true })
    const workspace = await hostRpc<{ workspace: { workspaceId: string } }>(api, 'workspace.create', { path })
    await hostRpc(api, 'session.create', { workspaceId: workspace.value.workspace.workspaceId })
    await gotoPage(page)
    await dismissOnboarding(page)

    await page.getByRole('button', { name: 'Account menu', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: 'Side card', exact: true }).click()
    const settings = page.locator('[data-sidebar-settings]').last()
    await expect(settings).toBeVisible()
    const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
    // Short panel: the section content must overflow the shell scroller.
    await dialog.evaluate((node) => {
      const element = node as HTMLElement
      element.style.height = '320px'
      element.style.maxHeight = 'calc(100vh - 32px)'
    })
    const pane = settings.locator('[role="tabpanel"]').first()
    await expect(pane).toBeVisible()
    const chain = await pane.evaluate((node) => {
      const paneEl = node as HTMLElement
      let scroller = paneEl.parentElement
      while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement
      return {
        paneOverflows: paneEl.scrollHeight > paneEl.clientHeight,
        scrollerOverflows: !!scroller && scroller.scrollHeight > scroller.clientHeight,
      }
    })
    // Precondition of #1411: in the shell mount the pane itself never overflows.
    expect(chain.paneOverflows).toBe(false)
    expect(chain.scrollerOverflows).toBe(true)
    const box = await pane.boundingBox()
    expect(box).not.toBeNull()
    await page.mouse.move(box!.x + box!.width / 2, box!.y + Math.min(box!.height / 2, 200))
    await page.mouse.wheel(0, 300)
    await expect.poll(() => pane.evaluate((node) => {
      let scroller = (node as HTMLElement).parentElement
      while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement
      return scroller ? scroller.scrollTop : 0
    }), { timeout: 5_000 }).toBeGreaterThan(0)
  }
  finally {
    await api.dispose()
  }
})
