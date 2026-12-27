/**
 * Unsupported-file viewer recommendation in the real host: clicking a model
 * file that falls through to the binary download pane must also show the
 * matching catalog plugin with an Install action at the lower-left of the
 * sidebar content area (not only the centered error sentence).
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { createHostApi, dismissOnboarding, gotoPage, hostRpc, sendFirstMessage } from './host.ts'

test('unsupported file shows the matching viewer recommendation at the lower-left of the sidebar', async ({ page }) => {
  test.setTimeout(180_000)
  const folder = join(process.env.DSH_E2E_WORKSPACE ?? tmpdir(), `viewer-recommendation-${Date.now()}`)
  mkdirSync(folder, { recursive: true })
  try {
    // A tiny binary with a glTF header: enough for the binary fallback before
    // any 3D viewer plugin is installed.
    const model = Buffer.alloc(2048, 0x20)
    Buffer.from('glTF').copy(model, 0)
    model.writeUInt32LE(2, 4)
    Buffer.from([0, 1, 2, 3, 0, 0, 0, 0]).copy(model, 16)
    writeFileSync(join(folder, 'robot.glb'), model)

    const api = await createHostApi()
    try {
      const workspace = await hostRpc<{ workspace: { workspaceId: string } }>(api, 'workspace.create', { path: folder })
      await hostRpc(api, 'session.create', { workspaceId: workspace.value.workspace.workspaceId })
    }
    finally {
      await api.dispose()
    }

    await gotoPage(page)
    await expect(page.locator('#root > *')).not.toHaveCount(0, { timeout: 90_000 })
    const sidebar = page.locator('[data-dsh-better-sidebar]')
    await expect(sidebar).toBeAttached({ timeout: 90_000 })
    await dismissOnboarding(page)
    await sendFirstMessage(page)

    const pane = page.locator('[data-sidebar-right-panel]')
    await page.locator('[data-sidebar-right-expand]').first().click()
    await expect(pane).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('[data-sidebar-right-guide]')).toBeVisible({ timeout: 30_000 })
    await page.locator('[data-sidebar-right-guide-entry="files"]').click()

    const row = pane.locator('[role="button"][title$="robot.glb"]:visible')
    await expect(row, 'the seeded model file appears in the explorer').toHaveCount(1, { timeout: 30_000 })
    await row.click({
      position: { x: 8, y: 8 },
    })
    await expect(pane.getByText(/This file type cannot be previewed|此文件类型不支持预览/)).toBeVisible({ timeout: 30_000 })

    const card = pane.locator('[data-viewer-recommendation]')
    await expect(card, 'the matching viewer recommendation card renders').toBeVisible({ timeout: 15_000 })
    const entry = card.locator('[data-viewer-recommendation-entry="@local/dsh-3d-viewer"]')
    await expect(entry).toBeVisible()
    await expect(entry).toContainText(/3D Model Viewer|3D 模型预览/)
    const action = entry.locator('[data-viewer-recommend-action="@local/dsh-3d-viewer"]')
    await expect(action).toBeVisible()
    await expect(action).toHaveText(/^(Install|安装)$/)

    // VS Code-style row footer: no generic icon, the description is one line
    // with ellipsis overflow, and the Install action sits in the footer below
    // it at the right edge of the card. Only the dialog-style close control
    // carries an icon; the plugin row itself shows no plugin icon.
    await expect(entry.locator('svg')).toHaveCount(0)
    const dismiss = card.locator('[data-viewer-recommend-dismiss]')
    await expect(dismiss).toBeVisible()
    await expect(dismiss).toHaveAttribute('aria-label', /^(Close|关闭)$/)
    const description = entry.locator('[data-viewer-recommendation-desc]')
    await expect(description).toBeVisible()
    const descriptionMetrics = await description.evaluate((node) => {
      const style = getComputedStyle(node)
      const box = node.getBoundingClientRect()
      return {
        overflow: style.overflow,
        lineHeight: Number.parseFloat(style.lineHeight),
        textOverflow: style.textOverflow,
        whiteSpace: style.whiteSpace,
        height: box.height,
      }
    })
    expect(descriptionMetrics.overflow).toBe('hidden')
    expect(descriptionMetrics.textOverflow).toBe('ellipsis')
    expect(descriptionMetrics.whiteSpace).toBe('nowrap')
    expect(descriptionMetrics.height).toBeLessThanOrEqual(descriptionMetrics.lineHeight + 1)
    const descriptionBox = await description.boundingBox()
    const actionBox = await action.boundingBox()
    const cardBox = await card.boundingBox()
    const panelBox = await pane.boundingBox()
    expect(descriptionBox).not.toBeNull()
    expect(actionBox).not.toBeNull()
    expect(cardBox).not.toBeNull()
    expect(panelBox).not.toBeNull()
    expect(actionBox!.y).toBeGreaterThanOrEqual(descriptionBox!.y + descriptionBox!.height)
    const actionRightGap = cardBox!.x + cardBox!.width - (actionBox!.x + actionBox!.width)
    expect(actionRightGap).toBeGreaterThanOrEqual(8)
    expect(actionRightGap).toBeLessThan(24)
    expect((await entry.locator('[data-viewer-recommendation-footer]').textContent()) ?? '')
      .toContain('Recommended')
    const dismissBox = await dismiss.boundingBox()
    expect(dismissBox).not.toBeNull()
    expect(dismissBox!.width).toBeLessThanOrEqual(24)
    expect(dismissBox!.height).toBeLessThanOrEqual(24)
    expect(dismissBox!.x).toBeGreaterThan(cardBox!.x + cardBox!.width - 44)
    expect(dismissBox!.y).toBeLessThan(cardBox!.y + 28)
    // Lower-left: inside the panel, close to its left and bottom edges and
    // centred in the lower-left quadrant of the content area.
    expect(cardBox!.x - panelBox!.x).toBeGreaterThanOrEqual(0)
    expect(cardBox!.x - panelBox!.x).toBeLessThan(60)
    const bottomGap = panelBox!.y + panelBox!.height - (cardBox!.y + cardBox!.height)
    expect(bottomGap).toBeGreaterThanOrEqual(0)
    expect(bottomGap).toBeLessThan(80)
    expect(cardBox!.x + cardBox!.width / 2).toBeLessThan(panelBox!.x + panelBox!.width / 2)
    expect(cardBox!.y + cardBox!.height / 2).toBeGreaterThan(panelBox!.y + panelBox!.height / 2)
    await dismiss.click()
    await expect(card).toHaveCount(0)
  }
  finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
