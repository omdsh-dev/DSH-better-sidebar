/**
 * Side conversations with the LEGACY official side-chat plugin installed
 * (`@deepseek-ai/dsh-client-ui-sidechat@0.2.3-alpha.3`, which registers the
 * `sidechat` tab type but mounts no `sidechat.fork` Remote). The mount lane's
 * scratch profile does not install any official plugin, so this spec is opt-in:
 *
 *   LEGACY_SIDECHAT=1 DSH_E2E_URL=<url> \
 *     pnpm exec playwright test tests/e2e/legacy-sidechat.e2e.ts
 *
 * CONTRACT PINNED HERE:
 * 1. Clicking our Side Chat card does NOT attempt a fork that the legacy
 *    plugin cannot serve and does NOT show the no-turn notice;
 * 2. the card replaces the guide tab with the hub's `reinstall` state, which
 *    explains the version mismatch and offers the reinstall action;
 * 3. the host's own guide card is only hidden for the compatible plugin
 *    (covered in `tests/sidechat/guide-sidechat.spec.tsx`).
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { createHostApi, dismissOnboarding, gotoPage, hostRpc, sendFirstMessage } from './host.ts'

const WORKSPACE_PATH = join(tmpdir(), 'dsh-legacy-sidechat-workspace')

test.skip(process.env.LEGACY_SIDECHAT !== '1', 'needs a host with the legacy official side-chat plugin installed')

test('clicking Side Chat with the legacy tab-only plugin opens the upgrade guide, not a doomed fork', async ({ page }) => {
  const pluginErrors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes('[dsh-better-sidebar]'))
      pluginErrors.push(message.text())
  })
  mkdirSync(WORKSPACE_PATH, { recursive: true })
  const api = await createHostApi()
  try {
    const workspace = await hostRpc<{ workspace: { workspaceId: string } }>(api, 'workspace.create', { path: WORKSPACE_PATH })
    const session = await hostRpc<{ sessionId: string }>(api, 'session.create', { workspaceId: workspace.value.workspace.workspaceId })
    await gotoPage(page, { session: session.value.sessionId })
    await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached({ timeout: 90_000 })
    await dismissOnboarding(page)
    await sendFirstMessage(page)
    await page.locator('[data-sidebar-right-expand]').first().click()
    await page.locator('[data-sidebar-right-guide-entry="dsh-better-sidebar:sidechat"]').click()

    const hub = page.locator('[data-sidebar-surface="sidechat-hub"]')
    await expect(hub).toBeVisible({ timeout: 30_000 })
    await expect(hub).toHaveAttribute('data-better-sidechat-state', 'reinstall')
    await expect(hub).toContainText(/version mismatch|版本不匹配/)
    await expect(hub).toContainText(/Reinstalling removes|重装会先卸载/)
    await expect(hub.locator('[data-better-sidechat-reinstall]')).toBeVisible()
    await expect(hub.locator('[data-better-sidechat-open-plugins]')).toBeVisible()
    await expect(hub.locator('[data-better-sidechat-new]')).toHaveCount(0)
    await expect(page.locator('[data-better-sidechat-fork-notice]')).toHaveCount(0)
    await expect(page.locator('[data-sidechat][data-sidebar-chat]')).toHaveCount(0)
    expect(pluginErrors, 'the legacy path must not attempt a sidechat fork').toEqual([])
  }
  finally {
    await api.dispose()
  }
})
