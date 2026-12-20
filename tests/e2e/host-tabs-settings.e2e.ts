/**
 * Settings → Side card → Sidebar content lists the host's own sidebar pages
 * (#874).
 *
 * The content grid used to enumerate only this plugin's tab registry, so the
 * host's terminal / browser / files pages were invisible there — and so was
 * their absence from the count. This case runs against the real host registry
 * in the mount lane and pins the three things the change promises:
 *
 *  1. the host inventory is FOLDED by default behind one disclosure row;
 *  2. expanding it lists host-owned PAGE types as read-only rows
 *     (`[data-host-tab]`) — no switch is added, and a hint says who owns them;
 *  3. the plugin's own rows keep exactly one toggle each (the switchable-row
 *     contract the rest of this lane relies on).
 *
 * The screenshot is a test artifact of this real host, not a mockup.
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { createHostApi, dismissOnboarding, gotoPage, hostRpc } from './host.ts'

test('settings lists host-registered sidebar pages as read-only rows', async ({ page }, testInfo) => {
  page.setDefaultTimeout(15_000)
  const api = await createHostApi()
  try {
    // A session is what makes the shell draw the sidebar the settings describe.
    const path = join(process.env.DSH_E2E_WORKSPACE ?? tmpdir(), `host-tabs-${Date.now()}`)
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
    // Same geometry for every run: the whole grid has to be on screen for the
    // screenshot to compare before/after honestly.
    await dialog.evaluate((node) => {
      const element = node as HTMLElement
      element.style.width = '1280px'
      element.style.maxWidth = 'calc(100vw - 48px)'
      element.style.height = '980px'
      element.style.maxHeight = 'calc(100vh - 32px)'
    })
    await settings.getByRole('tablist', { name: 'Settings groups', exact: true })
      .getByRole('tab', { name: 'Tabs', exact: true })
      .click()

    // 1. Folded by default: one disclosure row, no host rows on screen.
    const disclosure = settings.locator('[data-host-tabs-toggle]')
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    await expect(settings.locator('[data-host-tab]')).toHaveCount(0)
    await page.mouse.move(0, 0)
    await dialog.screenshot({
      path: testInfo.outputPath('settings-host-tabs-collapsed.png'),
    })

    // 2. Expanding lists the host page types. `terminal` is the one host type
    //    the mount lane pins as mounted everywhere (browser is desktop-only).
    await disclosure.click()
    await expect(disclosure).toHaveAttribute('aria-expanded', 'true')
    const hostRows = settings.locator('[data-host-tab]')
    await expect(hostRows.first()).toBeVisible()
    const hostKinds = await hostRows.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-host-tab')))
    expect(hostKinds).toContain('terminal')
    // 3. Read-only: nothing to flip, and the hint says why.
    for (const row of await hostRows.all()) {
      await expect(row.locator('[role="switch"]')).toHaveCount(0)
    }
    await expect(settings).toContainText('this plugin cannot turn them off here')
    // 4. The plugin's own rows are untouched: exactly one switch each.
    for (const row of await settings.locator('[data-settings-row]').all()) {
      await expect(row.locator('[data-settings-toggle]')).toHaveCount(1)
    }

    await page.mouse.move(0, 0)
    await dialog.screenshot({
      path: testInfo.outputPath('settings-host-tabs.png'),
    })
  }
  finally {
    await api.dispose()
  }
})
