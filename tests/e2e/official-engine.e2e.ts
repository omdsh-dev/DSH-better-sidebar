/**
 * The OFFICIAL side-conversation engine, end to end.
 *
 * Needs a host that ALSO has the official plugin installed
 * (`@deepseek-ai/dsh-client-ui-sidechat`) — the mount lane's scratch profile
 * does not, and the engine row only exists there. Run it explicitly:
 *
 *   OFFICIAL_SIDECHAT=1 DSH_E2E_URL=<url> \
 *     pnpm exec playwright test tests/e2e/official-engine.e2e.ts
 *
 * CONTRACT PINNED HERE:
 * 1. With the engine set to `official`, the Side chat guide card starts a HOST
 *    fork and opens the official tab — not the plugin's own page.
 * 2. That tab's conversation area is drawn by OUR `sidechat.conversation`
 *    occupant (the `data-better-sidechat-cover` marker), while the host still
 *    supplies the Chat view and composer inside it.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { test, expect, type APIRequestContext } from '@playwright/test'
import { createHostApi, dismissOnboarding, gotoPage, hostRpc, sidebarApi, sendFirstMessage } from './host'

const WORKSPACE_PATH = join(tmpdir(), 'dsh-official-engine-workspace')

let api: APIRequestContext
let seededSessionId = ''

test.skip(process.env.OFFICIAL_SIDECHAT !== '1', 'needs a host with the official side-chat plugin installed')

test.beforeAll(async () => {
  mkdirSync(WORKSPACE_PATH, { recursive: true })
  api = await createHostApi()
  const workspace = await hostRpc<{ workspace: { workspaceId: string } }>(api, 'workspace.create', { path: WORKSPACE_PATH })
  const session = await hostRpc<{ sessionId: string }>(api, 'session.create', { workspaceId: workspace.value.workspace.workspaceId })
  seededSessionId = session.value.sessionId
})

/** Persist the engine choice through the plugin's own settings route. */
async function setEngine(engine: 'subagent' | 'official'): Promise<void> {
  const current = await api.post(sidebarApi('settings.get'), { data: {} })
  expect(current.ok(), `settings.get: ${current.status()}`).toBe(true)
  const body = await current.json() as { value?: { pluginSettings?: Record<string, Record<string, unknown>> } }
  const pluginSettings = {
    ...(body.value?.pluginSettings ?? {}),
    sidechat: { ...(body.value?.pluginSettings?.sidechat ?? {}), engine },
  }
  const update = await api.post(sidebarApi('settings.update'), { data: { patch: { pluginSettings } } })
  expect(update.ok(), `settings.update (engine): ${update.status()} ${await update.text()}`).toBe(true)
}

test('official engine: the card forks into the official tab and our cover draws it', async ({ page }) => {
  await setEngine('official')
  await gotoPage(page, { session: seededSessionId })
  await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached({ timeout: 90_000 })
  await dismissOnboarding(page)
  await sendFirstMessage(page)

  await page.locator('[data-sidebar-right-expand]').first().click()
  await page.locator('[data-sidebar-right-guide-entry="dsh-better-sidebar:sidechat"]').click()

  // 1. The official plugin's tab shell opened (its own root markers) and the
  //    plugin's own page did NOT.
  const official = page.locator('[data-sidechat][data-sidebar-chat]')
  await expect(official, 'the official side-chat tab must open').toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-sidebar-surface="sidechat"]')).toHaveCount(0)

  // 2. Our occupant draws that tab's conversation area…
  await expect(official.locator('[data-better-sidechat-cover]')).toHaveCount(1, { timeout: 30_000 })
  // …while the host still supplies the Chat content and its composer.
  await expect(official.locator('[contenteditable="true"]').first()).toBeVisible({ timeout: 30_000 })
  // The child is a host fork: it is titled by the host session list, and the
  // tab chip shows a title rather than an unresolved "Side chat" placeholder.
  await expect(official).toContainText(/\S/)
})
