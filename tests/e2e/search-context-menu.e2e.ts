import type { APIRequestContext } from '@playwright/test'
/**
 * Real-host E2E verification for issue #1266:
 * right-clicking a file or directory hit in the Files panel search results
 * opens the shared portal context menu, keeps it visible while the FileTree
 * is parked (`hidden`), and reveals the parent directory when choosing Rename.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { createHostApi, dismissOnboarding, gotoPage, hostRpc, sendFirstMessage } from './host.ts'

const WORKSPACE_PATH = process.env.DSH_E2E_WORKSPACE ?? join(tmpdir(), 'dsh-e2e-workspace')
const GUIDE = '[data-sidebar-right-panel]:visible [data-sidebar-right-guide]'
const GUIDE_FILES = '[data-sidebar-right-panel]:visible [data-sidebar-right-guide-entry="files"]'

let api: APIRequestContext

test.describe('search result context menu (#1266)', () => {
  test.beforeAll(async () => {
    mkdirSync(join(WORKSPACE_PATH, 'ctxdir'), { recursive: true })
    writeFileSync(join(WORKSPACE_PATH, 'ctxdir', 'needle-hit.txt'), 'hello search context menu\n')
    api = await createHostApi()
    const ws = await hostRpc<{ workspace: { workspaceId: string } }>(api, 'workspace.create', { path: WORKSPACE_PATH })
    await hostRpc<{ sessionId: string }>(api, 'session.create', { workspaceId: ws.value.workspace.workspaceId })
  })

  test.afterAll(async () => {
    await api?.dispose()
  })

  test('right-clicking file and directory search hits opens the shared menu and stays open', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', err => errors.push(err.message))

    await gotoPage(page)
    await expect(page.locator('#root > *')).not.toHaveCount(0, { timeout: 60_000 })
    await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached({ timeout: 60_000 })
    await dismissOnboarding(page)
    await sendFirstMessage(page)

    // Open the Files tab in the right sidebar via the host's expand control + guide.
    const searchInput = page.locator('input[class*="editorSearchInput"]:visible').first()
    if (!(await searchInput.isVisible().catch(() => false))) {
      const filesEntry = page.locator(GUIDE_FILES).first()
      if (!(await filesEntry.isVisible().catch(() => false))) {
        await page.locator('[data-sidebar-right-expand]:visible').first().click()
        await page.locator(GUIDE).first().waitFor({ state: 'visible', timeout: 20_000 })
      }
      await filesEntry.click()
    }
    await expect(searchInput).toBeVisible({ timeout: 20_000 })

    // Baseline check: compare normal tree row menu placement vs search hit menu placement.
    const normalRow = page.locator('[class*="explorerBody"]:visible [role="button"]', { hasText: 'ctxdir' }).first()
    await expect(normalRow).toBeVisible({ timeout: 15_000 })
    const normalHitBox = await normalRow.boundingBox()
    await normalRow.click({ button: 'right' })
    await page.waitForTimeout(200)
    const normalMenu = page.locator('[role="menu"]:visible').first()
    const normalMenuBox = await normalMenu.boundingBox()
    await page.keyboard.press('Escape')
    await expect(normalMenu).toBeHidden({ timeout: 5_000 })

    // 1. Search for the seeded file and right-click the search result row.
    await searchInput.fill('needle-hit')
    const fileHit = page.locator('button[class*="editorSearchResult"]:visible', { hasText: 'needle-hit.txt' }).first()
    await expect(fileHit).toBeVisible({ timeout: 15_000 })
    await fileHit.click({ button: 'right' })

    // Allow the host Menu's MutationObserver a brief settle window so any false
    // [hidden] auto-dismiss would fire before asserting visibility.
    await page.waitForTimeout(300)
    const menu = page.locator('[role="menu"]:visible').first()
    await expect(menu).toBeVisible({ timeout: 5_000 })
    const hitBox = await fileHit.boundingBox()
    const menuBox = await menu.boundingBox()
    expect(hitBox).not.toBeNull()
    expect(menuBox).not.toBeNull()
    // Menu placement must match the existing FileTree context menu on this DSH host.
    if (normalMenuBox !== null && normalHitBox !== null) {
      expect(Math.abs((menuBox!.y - hitBox!.y) - (normalMenuBox.y - normalHitBox.y))).toBeLessThan(80)
    }
    const fileMenuItems = (await menu.locator('[role="menuitem"]').allTextContents()).map(s => s.trim())
    expect(fileMenuItems.some(t => /^Download$|^下载$/i.test(t))).toBe(true)
    expect(fileMenuItems.some(t => /Rename|重命名/i.test(t))).toBe(true)
    expect(fileMenuItems.some(t => /Delete|删除/i.test(t))).toBe(true)
    expect(fileMenuItems.some(t => /New folder|新建文件夹/i.test(t))).toBe(false)

    // Dismiss and verify directory search result hit.
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden({ timeout: 5_000 })

    await searchInput.fill('ctxdir')
    const dirHit = page.locator('button[class*="editorSearchResult"][data-dsh-search-dir="true"]:visible', { hasText: 'ctxdir' }).first()
    await expect(dirHit).toBeVisible({ timeout: 15_000 })
    await dirHit.click({ button: 'right' })
    // Allow any false [hidden] auto-dismiss observer to fire.
    await page.waitForTimeout(300)
    await expect(menu).toBeVisible({ timeout: 5_000 })
    const dirMenuItems = (await menu.locator('[role="menuitem"]').allTextContents()).map(s => s.trim())
    expect(dirMenuItems.some(t => /New folder|新建文件夹/i.test(t))).toBe(true)
    expect(dirMenuItems.some(t => /New file|新建文件/i.test(t))).toBe(true)
    expect(dirMenuItems.some(t => /Zip and download|打包下载/i.test(t))).toBe(true)
    expect(dirMenuItems.some(t => /^Download$|^下载$/i.test(t))).toBe(false)

    // 2. Verify inline action (Rename) from a file hit un-parks the tree and clears search.
    await page.keyboard.press('Escape')
    await searchInput.fill('needle-hit')
    await expect(fileHit).toBeVisible({ timeout: 15_000 })
    await fileHit.click({ button: 'right' })
    await expect(menu).toBeVisible({ timeout: 5_000 })
    await menu.locator('[role="menuitem"]', { hasText: /Rename|重命名/i }).first().click()
    await expect(searchInput).toHaveValue('', { timeout: 5_000 })

    expect(errors).toEqual([])
  })
})
