import type { Locator, Page } from '@playwright/test'
/**
 * T-025 real-host coverage: editor selection deletion, the quote-pill menu
 * (Quote | Quote in sidebar | Translate | Edit), inline edit prompt + chips +
 * diff accept/reject, translation diff-sized panels with compact buttons, and
 * inline loading feedback (no centered mask).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { createHostApi, dismissOnboarding, gotoPage, hostRpc } from './host.ts'

const rootEnv = process.env.DSH_E2E_WORKSPACE
if (!rootEnv)
  throw new Error('DSH_E2E_WORKSPACE is required — run through scripts/e2e-mount.sh')
const ROOT = realpathSync(rootEnv)

async function openCodeEditor(page: Page, name: string, content: string): Promise<{ panel: Locator, code: Locator, sessionId: string }> {
  const root = join(ROOT, `t025-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, name), content)
  const api = await createHostApi()
  let sessionId: string
  try {
    const workspace = await hostRpc<{ workspace: { workspaceId: string } }>(api, 'workspace.create', { path: root })
    const session = await hostRpc<{ sessionId: string }>(api, 'session.create', { workspaceId: workspace.value.workspace.workspaceId })
    sessionId = session.value.sessionId
  }
  finally { await api.dispose() }
  await gotoPage(page)
  await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached({ timeout: 90_000 })
  await dismissOnboarding(page)
  await page.locator(`[data-row-key="session:${sessionId}"]`).click()
  await expect(page.locator('[data-sidebar-right-expand]:visible').first()).toBeVisible({ timeout: 30_000 })
  await page.locator('[data-sidebar-right-expand]:visible').first().click()
  const panel = page.locator(`[data-sidebar-right-panel][data-sidebar-right-session="${sessionId}"]:visible`)
  await expect(panel).toBeVisible({ timeout: 30_000 })
  if (await panel.locator('[data-sidebar-right-guide]').count() === 0)
    await panel.locator('[data-dockkit-add-tab]').first().click()
  await panel.locator('[data-sidebar-right-guide-entry="files"]').click()
  const row = panel.locator(`[role="button"][title$="${name}"]:visible`)
  await expect(row).toHaveCount(1, { timeout: 30_000 })
  await row.click({
    position: { x: 8, y: 8 },
  })
  const code = panel.locator('.cm-content:visible').first()
  await expect(code).toBeVisible({ timeout: 30_000 })
  return { panel, code, sessionId }
}

test('T-025 Backspace and Delete remove a CodeMirror selection and hide the control', async ({ page }) => {
  const name = `t025-delete-${Date.now()}.ts`
  const content = 'alpha beta\ngamma delta\n'
  const { code } = await openCodeEditor(page, name, content)
  await code.click({
    position: { x: 12, y: 10 },
  })
  await page.keyboard.press('ControlOrMeta+a')
  const menu = page.locator('[data-clue-selection-menu]')
  await expect(menu).toBeVisible()
  // Focus stays in CodeMirror when the selection control opens.
  expect(await page.evaluate(() => document.activeElement?.closest('.cm-editor') !== null)).toBe(true)
  await page.keyboard.press('Backspace')
  await expect(menu).toHaveCount(0)
  await expect(code).not.toContainText('alpha beta')
  await expect(code).not.toContainText('gamma delta')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(code).toContainText('alpha beta')
  await code.click({
    position: { x: 12, y: 10 },
  })
  await page.keyboard.press('ControlOrMeta+a')
  await expect(menu).toBeVisible()
  await page.keyboard.press('Delete')
  await expect(menu).toHaveCount(0)
  await expect(code).not.toContainText('alpha beta')
  await expect(code).not.toContainText('gamma delta')
})

test('T-025 shows the quote pill, inline loading, compact result buttons, edit chips and diff accept/reject', async ({ page }) => {
  const name = `t025-edit-${Date.now()}.ts`
  const selected = 'Original selected passage for rewrite'
  const rewritten = 'Rewritten selected passage for review'
  const content = `${selected}\nsecond line context\n`
  const { code } = await openCodeEditor(page, name, content)

  let releaseTranslate!: () => void
  let translateGate: Promise<void> | undefined
  await page.route('**/sidebar/api/selection.translate', async (route) => {
    if (translateGate !== undefined)
      await translateGate
    await route.fulfill({
      json: {
        ok: true,
        value: { text: 'Translated selection paragraph.\n\nSecond paragraph.' },
      },
    })
  })
  let releaseRewrite!: () => void
  let rewriteGate: Promise<void> | undefined
  const rewriteBodies: unknown[] = []
  await page.route('**/sidebar/api/selection.rewrite', async (route) => {
    rewriteBodies.push(route.request().postDataJSON())
    if (rewriteGate !== undefined)
      await rewriteGate
    await route.fulfill({
      json: {
        ok: true,
        value: { text: rewritten },
      },
    })
  })

  // Select line one through the real editor selection gesture.
  const line = code.locator('.cm-line').first()
  const box = (await line.boundingBox())!
  await page.mouse.move(box.x + 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()
  const menu = page.locator('[data-clue-selection-menu]')
  await expect(menu).toBeVisible()

  expect(await menu.locator('[data-clue-selection-action]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-clue-selection-action'))))
    .toEqual([
      'insertMain',
      'insertSide',
      'translate',
      'rewrite',
    ])
  expect(await menu.locator('[data-clue-selection-action]').allTextContents()).toEqual([
    'Quote',
    'Quote in sidebar',
    'Translate',
    'Edit',
  ])
  const pillBox = (await menu.locator('[role="toolbar"]').boundingBox())!
  expect(pillBox.height).toBeLessThanOrEqual(44)

  // Translation loading is inline on the button, never a centered mask.
  translateGate = new Promise<void>((resolve) => { releaseTranslate = resolve })
  await menu.locator('[data-clue-selection-action="translate"]').click()
  await expect(menu.locator('[data-clue-selection-action="translate"]')).toHaveAttribute('aria-busy', 'true')
  await expect(menu.locator('[data-clue-selection-action="translate"] [data-loading-indicator]')).toBeVisible()
  await expect(page.locator('[data-loading-indicator][data-centered]')).toHaveCount(0)
  // Loading uses the official small Button without a border.
  const busyTranslate = menu.locator('[data-clue-selection-action="translate"]')
  const loadingFace = await busyTranslate.evaluate((node) => {
    const style = getComputedStyle(node)
    return {
      borderWidth: Number.parseFloat(style.borderTopWidth),
      height: node.getBoundingClientRect().height,
    }
  })
  expect(loadingFace.borderWidth).toBe(0)
  expect(loadingFace.height).toBeLessThanOrEqual(32)
  releaseTranslate()
  translateGate = undefined
  const translation = menu.locator('[data-selection-translation]')
  await expect(translation).toContainText('Translated selection paragraph.')
  const translationPanel = menu.locator('[data-selection-translation-view]')
  const panelBox = (await translationPanel.boundingBox())!
  const back = menu.locator('[data-selection-translation-back]')
  const copy = menu.locator('[data-selection-translation-copy]')
  const backBox = (await back.boundingBox())!
  const copyBox = (await copy.boundingBox())!
  expect(panelBox.width).toBeLessThanOrEqual(320)
  const expectedRadius = await page.evaluate(() => {
    const probe = document.createElement('div')
    probe.style.position = 'fixed'
    probe.style.borderRadius = 'var(--dsw-radius-lg)'
    document.body.append(probe)
    const value = getComputedStyle(probe).borderTopLeftRadius
    probe.remove()
    return value
  })
  expect(expectedRadius).not.toBe('0px')
  expect(await translationPanel.evaluate(node => getComputedStyle(node).borderTopLeftRadius)).toBe(expectedRadius)
  expect(backBox.height).toBeLessThanOrEqual(32)
  expect(copyBox.height).toBeLessThanOrEqual(32)
  expect(backBox.width).toBeLessThan(panelBox.width / 2)
  expect(copyBox.width).toBeLessThan(panelBox.width / 2)
  const copyFace = await copy.evaluate((node) => {
    const style = getComputedStyle(node)
    return {
      background: style.backgroundColor,
      borderWidth: Number.parseFloat(style.borderTopWidth),
    }
  })
  expect(copyFace.background).not.toBe('rgba(0, 0, 0, 0)')
  expect(copyFace.borderWidth).toBe(0)
  await back.click()
  await expect(menu.locator('[data-clue-selection-action="translate"]')).toBeVisible()

  // Edit prompt: disabled confirm, quick chip enables it, inline loading, diff panel.
  await menu.locator('[data-clue-selection-action="rewrite"]').click()
  const edit = menu.locator('[data-selection-edit]')
  await expect(edit).toBeVisible()
  await expect(edit.locator('[data-selection-edit-input]')).toHaveAttribute('placeholder', 'Describe the edit...')
  const confirm = edit.locator('[data-selection-edit-confirm]')
  await expect(confirm).toBeDisabled()
  expect(await edit.locator('[data-selection-edit-chip]').allTextContents()).toEqual([
    'Expand',
    'Naturalize',
    'Shorten',
    'Continue',
  ])
  const chipNodes = edit.locator('[data-selection-edit-chip]')
  const chipFaces = await chipNodes.evaluateAll(nodes => nodes.map((node) => {
    const style = getComputedStyle(node)
    return {
      borderStyle: style.borderTopStyle,
      borderWidth: Number.parseFloat(style.borderTopWidth),
    }
  }))
  expect(chipFaces.every(face => face.borderStyle === 'solid' && face.borderWidth > 0)).toBe(true)
  const chipBoxes = await Promise.all((await chipNodes.all()).map(async node => (await node.boundingBox())!))
  expect(new Set(chipBoxes.map(box => Math.round(box.y))).size).toBe(1)
  const editBox = (await edit.boundingBox())!
  expect(chipBoxes.every(box => box.x + box.width <= editBox.x + editBox.width)).toBe(true)
  await edit.locator('[data-selection-edit-chip="expand"]').click()
  await expect(edit.locator('[data-selection-edit-chip="expand"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(edit.locator('[data-selection-edit-chip="expand"]')).toHaveAttribute('data-active', 'true')
  expect(await edit.locator('[data-selection-edit-chip="expand"]').evaluate(node => Number.parseFloat(getComputedStyle(node).borderTopWidth))).toBe(0)
  await expect(confirm).toBeEnabled()
  rewriteGate = new Promise<void>((resolve) => { releaseRewrite = resolve })
  await confirm.click()
  await expect(confirm).toHaveAttribute('aria-busy', 'true')
  await expect(edit.locator('[data-loading-indicator]')).toBeVisible()
  await expect(page.locator('[data-loading-indicator][data-centered]')).toHaveCount(0)
  await expect(confirm).toBeDisabled()
  releaseRewrite()
  rewriteGate = undefined
  await expect(rewriteBodies).toHaveLength(1)
  expect(rewriteBodies[0]).toMatchObject({
    text: selected,
    sessionId: expect.any(String),
  })
  expect((rewriteBodies[0] as { instruction: string }).instruction).toContain('Expand the selected passage')
  const diff = menu.locator('[data-selection-diff]')
  await expect(diff).toBeVisible()
  await expect(diff).toContainText(selected)
  await expect(diff).toContainText(rewritten)
  const diffPanel = menu.locator('[data-selection-diff-view]')
  const diffPanelBox = (await diffPanel.boundingBox())!
  expect(await diffPanel.evaluate(node => getComputedStyle(node).borderTopLeftRadius)).toBe(expectedRadius)
  const diffBox = (await diff.boundingBox())!
  const firstDiffRow = (await diff.locator('[data-diff-kind]').first().boundingBox())!
  expect(Math.abs(firstDiffRow.y - diffBox.y)).toBeLessThanOrEqual(1)
  const reject = menu.locator('[data-selection-diff-reject]')
  const accept = menu.locator('[data-selection-diff-accept]')
  const rejectBox = (await reject.boundingBox())!
  const acceptBox = (await accept.boundingBox())!
  expect(await accept.evaluate(node => getComputedStyle(node).backgroundColor)).toBe(copyFace.background)
  expect(diffPanelBox.width).toBeLessThanOrEqual(320)
  expect(rejectBox.height).toBeLessThanOrEqual(32)
  expect(acceptBox.height).toBeLessThanOrEqual(32)
  expect(rejectBox.width).toBeLessThan(diffPanelBox.width / 2)
  expect(acceptBox.width).toBeLessThan(diffPanelBox.width / 2)
  expect(rejectBox.x + rejectBox.width).toBeLessThanOrEqual(acceptBox.x)
  await accept.click()
  await expect(menu).toHaveCount(0)
  await expect(code).toContainText(rewritten)
  await expect(code).not.toContainText(selected)

  // Reject keeps the editor untouched; a typed instruction alone enables Confirm.
  const secondSelected = 'second line'
  const line2 = code.locator('.cm-line').nth(1)
  const box2 = (await line2.boundingBox())!
  await page.mouse.move(box2.x + 2, box2.y + box2.height / 2)
  await page.mouse.down()
  await page.mouse.move(box2.x + box2.width - 2, box2.y + box2.height / 2, { steps: 8 })
  await page.mouse.up()
  await expect(menu).toBeVisible()
  await menu.locator('[data-clue-selection-action="rewrite"]').click()
  const edit2 = menu.locator('[data-selection-edit]')
  await expect(edit2).toBeVisible()
  const input2 = edit2.locator('[data-selection-edit-input]')
  await expect(edit2.locator('[data-selection-edit-confirm]')).toBeDisabled()
  await input2.fill('Make it concise')
  await expect(edit2.locator('[data-selection-edit-confirm]')).toBeEnabled()
  await edit2.locator('[data-selection-edit-confirm]').click()
  await expect(diff).toBeVisible()
  await expect(diff).toContainText(secondSelected)
  await menu.locator('[data-selection-diff-reject]').click()
  await expect(menu).toHaveCount(0)
  await expect(code).toContainText(secondSelected)
})

test('Translate whole file reads unsaved text without selecting or replacing it', async ({ page }) => {
  const { panel, code, sessionId } = await openCodeEditor(page, 'translate.txt', 'First line')
  const requests: unknown[] = []
  await page.route('**/sidebar/api/selection.translate', async (route) => {
    requests.push(route.request().postDataJSON())
    await route.fulfill({
      json: {
        ok: true,
        value: { text: 'Première ligne modifiée' },
      },
    })
  })

  await code.click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' edited')
  await panel.getByRole('button', { name: /Translate whole file|翻译整个文件/ }).click()
  await expect(panel.locator('[data-file-translation] pre')).toHaveText('Première ligne modifiée')
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject({ sessionId, text: 'First line edited' })
  await expect(code).toHaveText('First line edited')
})
