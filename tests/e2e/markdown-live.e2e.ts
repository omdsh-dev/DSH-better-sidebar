import type { APIRequestContext } from '@playwright/test'
/**
 * Real-host check for TASK078 (issues #863 / #1390 / #1153): a markdown file
 * opened through the plugin's Files window exposes the third "Live" mode and
 * the preview/edit font stepper in the host header, renders GFM tables and
 * task boxes in place, writes a ticked task back through the existing save
 * path, and returns a clicked table to editable source.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { createHostApi, dismissOnboarding, gotoPage, hostRpc } from './host.ts'

const DOCUMENT = [
  '# 实时渲染演示',
  '',
  '正文 **粗体** 与 *斜体*，还有 `行内代码`。',
  '',
  '> 引用一行',
  '',
  '| 列 A | 列 B |',
  '| --- | :---: |',
  '| 1 | 2 |',
  '',
  '- 项目一',
  '- [ ] 待办',
  '- [x] 已完成',
  '',
  '```ts',
  'const answer = 42',
  '```',
  '',
].join('\n')

let api: APIRequestContext
let workspacePath: string
let filePath: string

test.beforeAll(async () => {
  api = await createHostApi()
  workspacePath = mkdtempSync(join(tmpdir(), 'dsh-md-live-e2e-'))
  filePath = join(workspacePath, 'live-demo.md')
  writeFileSync(filePath, DOCUMENT)
  const workspace = await hostRpc<{ workspace: { workspaceId: string } }>(api, 'workspace.create', { path: workspacePath })
  await hostRpc(api, 'session.create', { workspaceId: workspace.value.workspace.workspaceId })
})

test.afterAll(async () => {
  await api?.dispose()
  rmSync(workspacePath, { recursive: true, force: true })
})

test('markdown Live renders tables/task boxes and the header hosts the font stepper', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error')
      errors.push(message.text())
  })

  await gotoPage(page)
  await dismissOnboarding(page)
  const pane = page.locator('[data-sidebar-right-panel]')
  await page.locator('[data-sidebar-right-expand]').first().click()
  await expect(pane).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-sidebar-right-guide]')).toBeVisible({ timeout: 30_000 })
  await page.locator('[data-sidebar-right-guide-entry="files"]').click()

  const row = pane.locator('[role="button"][title$="live-demo.md"]:visible')
  await expect(row, 'the seeded markdown file appears in the Files tree').toHaveCount(1, { timeout: 30_000 })
  await row.click({
    position: { x: 8, y: 8 },
  })
  const surface = page.locator('[data-sidebar-surface="editor"]:visible').last()
  await expect(surface.locator('[role="tab"]').first(), 'the markdown editor tab opens in Preview').toBeVisible({ timeout: 30_000 })

  // Three tabs, Preview default, and the stepper between path input and tabs.
  const tabLabels = (): Promise<string[]> => surface.locator('[role="tab"]').allTextContents()
  expect(await tabLabels()).toEqual(['Preview', 'Live', 'Edit'])
  const stepper = surface.locator('[data-md-font-stepper]')
  await expect(stepper).toHaveCount(1)
  const order = await surface.evaluate((root) => {
    const path = root.querySelector('input[type="text"]')
    const control = root.querySelector('[data-md-font-stepper]')
    const tabs = root.querySelector('[role="tablist"]')
    if (path === null || control === null || tabs === null)
      return 'missing'
    return (path.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      && (control.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      ? 'ordered'
      : 'wrong'
  })
  expect(order, 'path input -> font stepper -> mode strip').toBe('ordered')
  await expect(stepper.locator('[data-md-font-value]')).toHaveText('13px')

  // Preview size steps to 14px; live/edit start at their own 13px.
  const previewParagraph = surface.locator('[class*="editorMd"] p').first()
  const previewFontBefore = await previewParagraph.evaluate(node => Number.parseFloat(getComputedStyle(node).fontSize))
  await stepper.locator('[data-md-font-action="increase"]').click()
  await expect(stepper.locator('[data-md-font-value]')).toHaveText('14px')
  expect(await previewParagraph.evaluate(node => Number.parseFloat(getComputedStyle(node).fontSize)))
    .toBeGreaterThan(previewFontBefore)
  const liveTab = surface.locator('[role="tab"]').filter({ hasText: /^(Live|实时)$/ })
  await liveTab.click()
  await expect(liveTab).toHaveAttribute('aria-selected', 'true')
  await expect(surface.locator('.cm-editor'), 'the live layer shows the CodeMirror editor').toBeVisible({ timeout: 30_000 })
  await expect(stepper).toHaveAttribute('data-md-font-stepper', 'edit')
  await expect(stepper.locator('[data-md-font-value]')).toHaveText('13px')

  // Render the whole document: caret parked on the trailing empty line.
  const content = surface.locator('.cm-content:visible').first()
  await content.click()
  await page.keyboard.press('ControlOrMeta+End')
  const heading = surface.locator('.cm-line[class*="mdliveH1"]')
  await expect(heading, 'heading renders in place').toContainText('实时渲染演示', { timeout: 10_000 })
  await expect(heading).not.toContainText('# 实时渲染演示')
  await expect(surface.locator('[class*="mdliveTableWrap"] table')).toHaveCount(1)
  const boxes = surface.locator('[class*="mdliveCheck"]')
  await expect(boxes).toHaveCount(2)
  const codeBlock = surface.locator('[class*="mdliveCodeBlock"]')
  await expect(codeBlock).toContainText('ts')
  await expect(codeBlock).toContainText('const answer = 42')
  // The rendered surface uses the preview's sans typography and hides the
  // CodeMirror gutter instead of looking like a source editor.
  expect(await surface.locator('.cm-content').evaluate(node => getComputedStyle(node).fontFamily)).not.toContain('Mono')
  await expect(surface.locator('.cm-gutters')).toBeHidden()
  await expect(boxes.nth(0)).not.toBeChecked()
  await expect(boxes.nth(1)).toBeChecked()

  // Ticking writes `[x]` into the document and the normal save button persists
  // it through fs.write.
  await boxes.nth(0).click()
  await expect(boxes.nth(0)).toBeChecked()
  await surface.getByRole('button', { name: /^(Save|保存)$/ }).click()
  await expect.poll(() => readFileSync(filePath, 'utf8'), { timeout: 10_000 }).toContain('- [x] 待办')
  expect(readFileSync(filePath, 'utf8')).not.toContain('- [ ] 待办')

  // Clicking the rendered table drops the caret onto the block and shows its
  // markdown source again.
  await surface.locator('[class*="mdliveTableWrap"]').click()
  await expect(surface.locator('[class*="mdliveTableWrap"] table')).toHaveCount(0)
  await expect(surface.locator('.cm-content:visible')).toContainText('| --- | :---: |')

  // Live edits the edit-surface size; Preview still remembers 14px.
  await expect(stepper).toHaveAttribute('data-md-font-stepper', 'edit')
  await stepper.locator('[data-md-font-action="increase"]').click()
  await expect(stepper.locator('[data-md-font-value]')).toHaveText('14px')
  await surface.locator('[role="tab"]').filter({ hasText: /^(Preview|预览)$/ }).click()
  await expect(stepper).toHaveAttribute('data-md-font-stepper', 'preview')
  await expect(stepper.locator('[data-md-font-value]')).toHaveText('14px')

  expect(errors, 'no page error or console error during the markdown Live flow').toEqual([])
})
