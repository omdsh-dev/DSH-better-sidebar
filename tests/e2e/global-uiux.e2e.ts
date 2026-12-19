import type { Locator, Page, TestInfo } from '@playwright/test'
import type { WorkflowRunView } from '../../src/shared/workflow-runs.ts'
/**
 * Acceptance against the officially installed candidate, never a component mock.
 * A private local repository supplies Files/editor/Git; Tasks shows its real root
 * session, and Side chat keeps an unsent draft. Only the commit-message response
 * is controlled to observe pending/error states without invoking a model.
 * Screenshots and computed style JSON are evidence from the served client bundle.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { createHostApi, dismissOnboarding, gotoPage, hostRpc, sendFirstMessage } from './host.ts'
import { clueView, expectNoOverflow, floatClueWindow, selectClueSource, setTheme } from './ui-helpers.ts'

async function openGuide(page: Page, kind: string): Promise<void> {
  const panel = page.locator('[data-sidebar-right-panel]:visible')
  if (await panel.locator('[data-sidebar-right-guide]').count() === 0)
    await panel.locator('[data-dockkit-add-tab]').first().click()
  await panel.locator(`[data-sidebar-right-guide-entry="${kind}"]`).click()
}

async function controlStyle(control: Locator) {
  return control.evaluate((node) => {
    const s = getComputedStyle(node)
    return {
      fontSize: s.fontSize,
      lineHeight: s.lineHeight,
      minHeight: s.minHeight,
      borderWidth: s.borderWidth,
      borderStyle: s.borderStyle,
      borderRadius: s.borderRadius,
      boxShadow: s.boxShadow,
      backgroundImage: s.backgroundImage,
      padding: s.padding,
      color: s.color,
      backgroundColor: s.backgroundColor,
    }
  })
}

async function screenshotMatrix(page: Page, surface: Locator, name: string, info: TestInfo): Promise<void> {
  const layouts: unknown[] = []
  const recordLayout = async (theme: 'light' | 'dark'): Promise<void> => {
    layouts.push({
      theme,
      viewport: page.viewportSize(),
      surface: await surface.evaluate((node) => {
        const rect = node.getBoundingClientRect()
        return {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          clientWidth: node.clientWidth,
          scrollWidth: node.scrollWidth,
        }
      }),
    })
  }
  try {
    for (const theme of ['light', 'dark'] as const) {
      await setTheme(page, theme)
      await page.setViewportSize({ width: 1440, height: 900 })
      await recordLayout(theme)
      await expectNoOverflow(surface)
      await surface.screenshot({
        animations: 'disabled',
        path: info.outputPath(`${name}-${theme}.png`),
      })
    }
    await page.setViewportSize({ width: 390, height: 844 })
    for (const theme of ['light', 'dark'] as const) {
      await setTheme(page, theme)
      await recordLayout(theme)
      await expectNoOverflow(surface)
      const box = (await surface.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(-1)
      expect(box.x + box.width).toBeLessThanOrEqual(391)
      await surface.screenshot({
        animations: 'disabled',
        path: info.outputPath(`${name}-${theme}-390.png`),
      })
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await setTheme(page, 'light')
  }
  finally {
    const path = info.outputPath(`${name}-layout.json`)
    writeFileSync(path, JSON.stringify(layouts, null, 2))
    await info.attach(`${name}-layout.json`, { path, contentType: 'application/json' })
  }
}

async function keyboardFocus(page: Page, control: Locator): Promise<void> {
  await control.focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(control).toBeFocused()
  const focus = await control.evaluate(node => ({
    visible: node.matches(':focus-visible'),
    width: getComputedStyle(node).outlineWidth,
    style: getComputedStyle(node).outlineStyle,
  }))
  expect(focus.visible).toBe(true)
  expect(Number.parseFloat(focus.width)).toBeGreaterThanOrEqual(1)
  expect(focus.style).toBe('solid')
}

for (const touch of [false, true]) {
  test(`all main surfaces share controls and fit themes and mobile${touch ? ' with touch' : ''}`, async ({ browser }, info) => {
    test.setTimeout(240_000)
    const context = await browser.newContext({
      hasTouch: touch,
      viewport: { width: 1440, height: 900 },
    })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    const api = await createHostApi()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const root = mkdtempSync(join(process.env.DSH_E2E_WORKSPACE ?? tmpdir(), 'uiux-global-'))
    const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
    git('init', '-b', 'main')
    git('config', 'user.name', 'UI fixture')
    git('config', 'user.email', 'ui@example.invalid')
    writeFileSync(join(root, 'acceptance.md'), '# Browser acceptance\n\nLocal document for preview and keyboard editing.\n')
    writeFileSync(join(root, 'acceptance.html'), '<!doctype html><html><body><h1>Local sandbox preview</h1></body></html>')
    writeFileSync(join(root, 'sample.ts'), 'export const value = 1\n')
    mkdirSync(join(root, 'folder'))
    writeFileSync(join(root, 'folder', 'nested.md'), '# Nested local content\n')
    git('add', '.')
    git('commit', '-m', 'Acceptance baseline')
    git('branch', 'review')
    writeFileSync(join(root, 'sample.ts'), 'export const value = 2\n')
    const before = {
      head: git('rev-parse', 'HEAD'),
      refs: git('show-ref'),
      status: git('status', '--porcelain'),
    }
    const metrics: Record<string, unknown> = { touch }
    try {
      const workspace = await hostRpc<{ workspace: { workspaceId: string } }>(api, 'workspace.create', { path: root })
      await hostRpc(api, 'session.create', { workspaceId: workspace.value.workspace.workspaceId })
      await gotoPage(page)
      await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached({ timeout: 90_000 })
      await dismissOnboarding(page)
      await sendFirstMessage(page)
      await page.locator('[data-sidebar-right-expand]:visible').first().click()
      const panel = page.locator('[data-sidebar-right-panel]:visible')

      await openGuide(page, 'files')
      const files = panel.locator('[data-sidebar-surface="files"]:visible').first()
      const row = panel.locator('[role="button"][title$="acceptance.md"]:visible')
      await expect(row).toBeVisible()
      await screenshotMatrix(page, files, 'files', info)
      await row.click({
        position: { x: 8, y: 8 },
      })
      const editor = panel.locator('[data-sidebar-surface="editor"]:visible')
      const modes = editor.getByRole('tablist', { name: 'Preview / Live / Edit', exact: true })
      const previewTab = modes.getByRole('tab', { name: 'Preview', exact: true })
      const liveTab = modes.getByRole('tab', { name: 'Live', exact: true })
      const editTab = modes.getByRole('tab', { name: 'Edit', exact: true })
      await expect(editor.getByRole('heading', { name: 'Browser acceptance', exact: true })).toBeVisible()
      await keyboardFocus(page, previewTab)
      await page.keyboard.press('ArrowRight')
      await expect(liveTab).toBeFocused()
      await page.keyboard.press('ArrowRight')
      await expect(editTab).toBeFocused()
      await expect(editTab).toHaveAttribute('aria-selected', 'true')
      await expect(previewTab).toHaveAttribute('tabindex', '-1')
      await expect(editor.locator('.cm-editor')).toBeVisible()
      await screenshotMatrix(page, editor, 'markdown-edit', info)
      await editTab.press('Home')
      await expect(previewTab).toBeFocused()
      await screenshotMatrix(page, editor, 'markdown-preview', info)
      metrics.editorTab = await controlStyle(previewTab)
      for (const [filename, name] of [
        ['sample.ts', 'code-editor'],
        ['acceptance.html', 'html-preview'],
      ] as const) {
        await openGuide(page, 'files')
        await panel.locator(`[role="button"][title$="${filename}"]:visible`).click({
          position: { x: 8, y: 8 },
        })
        await expect(editor).toBeVisible()
        await expect(editor.locator(filename.endsWith('.html')
          ? 'iframe'
          : '.cm-editor')).toBeVisible()
        await screenshotMatrix(page, editor, name, info)
      }

      await openGuide(page, 'git')
      const gitRoot = panel.locator('[data-git-root]:visible')
      const changedFile = gitRoot.locator('[data-row="sample.ts"]')
      const changesTabs = panel.getByRole('tablist', { name: 'Git', exact: true })
      const gitTab = changesTabs.getByRole('tab', { name: 'Git', exact: true })
      // The first Git status adds controls after the tab. Wait for the fixture
      // change so Tab and Shift+Tab traverse the same set of controls.
      await expect(changedFile).toBeVisible()
      await keyboardFocus(page, gitTab)
      await gitTab.press('ArrowRight')
      const sessionTab = changesTabs.getByRole('tab', { name: 'Session', exact: true })
      await expect(sessionTab).toBeFocused()
      await expect(gitRoot).toBeHidden()
      await screenshotMatrix(page, sessionTab.locator('xpath=../..'), 'session-files', info)
      await sessionTab.press('Home')
      await expect(gitRoot).toBeVisible()
      await expect(changedFile).toBeVisible()
      await screenshotMatrix(page, gitRoot, 'git', info)
      await changedFile.locator('[data-path="sample.ts"]').click()
      await expect(panel.locator('[class*="diffPane"]')).toBeVisible()
      await screenshotMatrix(page, changesTabs.locator('xpath=../..'), 'git-diff', info)
      metrics.gitTab = await controlStyle(gitTab)
      // The branch filter is the Graph header's picker now (#1370); the lens
      // renders no native select.
      await expect(gitRoot.locator('select')).toHaveCount(0)
      const branchFilter = gitRoot.locator('[data-graph-branch-trigger]').first()
      await expect(branchFilter).toBeVisible()
      metrics.gitSelect = await controlStyle(branchFilter)
      const branchPicker = page.locator('[role="dialog"][aria-label="Branch filter"]')
      await branchFilter.click()
      await branchPicker.getByText('review', { exact: true }).click()
      await branchPicker.getByRole('button', { name: 'Confirm', exact: true }).click()
      await expect(branchFilter).toContainText('review')
      await branchFilter.click()
      await branchPicker.getByText('Auto', { exact: true }).click()
      await branchPicker.getByRole('button', { name: 'Confirm', exact: true }).click()
      const commit = gitRoot.getByRole('button', { name: 'Commit', exact: true })
      await expect(commit).toBeDisabled()
      metrics.disabled = await controlStyle(commit)
      expect(Number.parseFloat((metrics.disabled as { opacity?: string }).opacity ?? await commit.evaluate(node => getComputedStyle(node).opacity))).toBeLessThan(1)

      // Hold a real user action at its response boundary, without calling a model.
      let release!: () => void
      const gate = new Promise<void>((resolve) => { release = resolve })
      await page.route('**/sidebar/api/git.suggest-message', async (route) => {
        await gate
        await route.fulfill({
          status: 500,
          json: {
            ok: false,
            error: { code: 'request-failed', message: 'Acceptance fixture: model unavailable' },
          },
        })
      })
      const generate = gitRoot.getByRole('button', { name: /^Generate commit message/ })
      await generate.click()
      await expect(generate).toHaveAttribute('aria-busy', 'true')
      await expect(generate).toBeDisabled()
      await expect(gitRoot.locator('[data-message-box] textarea')).toHaveAttribute('aria-busy', 'true')
      await expect(gitRoot.getByRole('status').filter({ hasText: 'Generating commit message…' })).toBeVisible()
      await gitRoot.screenshot({
        path: info.outputPath('git-busy.png'),
      })
      release()
      await expect(gitRoot.getByRole('alert')).toContainText('Acceptance fixture: model unavailable')
      await gitRoot.screenshot({
        path: info.outputPath('git-error.png'),
      })
      await expect(generate).toBeEnabled()
      await page.unroute('**/sidebar/api/git.suggest-message')

      // A completed readonly DTO drives the actual Tasks graph/tree without
      // starting subagents or asking a model. The normal keyless session is empty.
      let workflowReads = 0
      await page.route('**/sidebar/api/workflows.list', async (route) => {
        const { rootSessionId } = route.request().postDataJSON() as { rootSessionId: string }
        const run: WorkflowRunView = {
          runId: 'uiux-review',
          name: 'Local UI review',
          originSessionId: rootSessionId,
          status: 'completed',
          stopReason: 'completed',
          startedSeq: 1,
          startedAt: 1_793_894_400_000,
          finishedAt: 1_793_894_410_000,
          phases: [
            {
              title: 'Review',
              members: [
                {
                  seq: 1,
                  label: 'Inspect controls',
                  childId: 'uiux-controls',
                  outcome: 'completed',
                },
                {
                  seq: 2,
                  label: 'Check keyboard access',
                  childId: 'uiux-keyboard',
                  outcome: 'failed',
                },
              ],
            },
          ],
        }
        workflowReads += 1
        await route.fulfill({
          json: {
            ok: true,
            value: {
              runs: [run],
            },
          },
        })
      })
      await openGuide(page, 'subagent')
      const tasks = panel.locator('[data-sidebar-surface="tasks"]:visible')
      await expect(tasks).toBeVisible()
      const graphSwitch = tasks.getByRole('button', { name: 'Switch to the workflow graph', exact: true })
      if (await graphSwitch.isVisible())
        await graphSwitch.click()
      await expect(tasks.getByRole('group', { name: 'Workflow graph', exact: true })).toBeVisible()
      await screenshotMatrix(page, tasks, 'tasks-graph', info)
      await tasks.getByRole('button', { name: 'Switch to the tree', exact: true }).click()
      await expect(tasks.locator('[data-tasks-row]').first()).toBeVisible()
      await screenshotMatrix(page, tasks, 'tasks-tree', info)
      // Measure the two text lines, not the full row height: running tasks
      // can have additional activity lines, and touch controls may be taller.
      const workflow = tasks.locator('[data-tree-node="run:uiux-review"]')
      const spacing = await workflow.getByText('Local UI review', { exact: true }).evaluate((title) => {
        const row = title.closest('[data-tasks-row]')!.getBoundingClientRect()
        const label = title.getBoundingClientRect()
        const status = title.nextElementSibling!.getBoundingClientRect()
        return { above: label.top - row.top, between: status.top - label.bottom, below: row.bottom - status.bottom }
      })
      expect(spacing.above).toBeGreaterThanOrEqual(3)
      expect(spacing.between).toBeGreaterThanOrEqual(2)
      expect(spacing.below).toBeGreaterThanOrEqual(3)
      expect(workflowReads).toBeGreaterThan(0)
      metrics.workflowFixtureReads = workflowReads

      await openGuide(page, 'dsh-better-sidebar:sidechat')
      const hub = panel.locator('[data-sidebar-surface="sidechat-hub"]:visible')
      await expect(hub).toBeVisible({ timeout: 30_000 })
      // This lane has no official side-chat plugin, so the hub must show the
      // one action that installs/enables it instead of a second composer.
      await expect(hub.getByRole('button', { name: 'Install and enable', exact: true })).toBeVisible()
      await screenshotMatrix(page, hub, 'sidechat', info)

      await openGuide(page, 'clues')
      const clues = panel.locator('[data-clue-tab]:visible')
      // The explorer remembers its layout across visits; this surface always
      // starts from the resources pane.
      await clueView(clues, 'browse')
      const sourceNavigation = clues.locator('[data-clue-source-navigation]')
      await expect(sourceNavigation).toBeVisible({ timeout: 30_000 })
      // Exercise the compact menu in a narrow column regardless of the
      // native panel's starting width.
      await clues.evaluate((node) => { node.style.maxWidth = '390px' })
      const sourceSelect = sourceNavigation.getByRole('button', { name: 'Source', exact: true })
      await expect(sourceSelect).toBeVisible()
      // The host remembers the last source. This fixture uses acceptance.md.
      await selectClueSource(clues, 'builtin.files')
      metrics.cluesTab = await controlStyle(sourceSelect)
      await sourceSelect.focus()
      await expect(sourceSelect).toBeFocused()
      await sourceSelect.press('Enter')
      await expect(page.getByRole('menu')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menu')).toHaveCount(0)
      await expect(sourceSelect).toBeFocused()
      await expect(sourceNavigation).toHaveAttribute('data-clue-active-source', 'builtin.files')
      await clues.evaluate((node) => { node.style.maxWidth = '' })
      const resourceRow = clues.locator('[data-clue-browser-state="page"] li').filter({
        has: page.getByRole('button', { name: 'acceptance.md', exact: true }),
      }).first()
      await expect(resourceRow).toBeVisible()
      // The actual context handler receives four viewport corners; placement may
      // flip but every menu item must remain visible and hit-testable.
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 844 })
        for (const reducedMotion of ['no-preference', 'reduce'] as const) {
          await page.emulateMedia({ reducedMotion })
          const viewport = page.viewportSize()!
          for (const [corner, x, y] of [
            ['tl', 1, 1],
            ['tr', viewport.width - 1, 1],
            ['bl', 1, viewport.height - 1],
            ['br', viewport.width - 1, viewport.height - 1],
          ] as const) {
            await resourceRow.evaluate((node) => {
              node.addEventListener('contextmenu', (event) => {
                const pointer = event as MouseEvent
              ;(node as HTMLElement).dataset.e2eMenuPoint = JSON.stringify({ constructor: event.constructor.name, x: pointer.clientX, y: pointer.clientY })
              }, { once: true })
            })
            // contextmenu needs MouseEvent coordinates; Playwright's generic
            // dispatchEvent constructor does not provide clientX/clientY here.
            await resourceRow.evaluate((node, point) => {
              node.dispatchEvent(new MouseEvent('contextmenu', {
                button: 2,
                clientX: point.x,
                clientY: point.y,
                bubbles: true,
                cancelable: true,
              }))
            }, { x, y })
            const menu = page.getByRole('menu')
            await expect(menu).toBeVisible()
            const bounds = (await menu.boundingBox())!
            metrics[`${width}-${reducedMotion}-${corner}`] = {
              requested: { x, y },
              event: JSON.parse((await resourceRow.getAttribute('data-e2e-menu-point'))!),
              bounds,
              placement: await menu.evaluate((node) => {
                const chain = []
                for (let current: Element | null = node; current !== null && chain.length < 4; current = current.parentElement) {
                  const style = getComputedStyle(current)
                  chain.push({
                    className: current.className,
                    position: style.position,
                    left: style.left,
                    top: style.top,
                    transform: style.transform,
                  })
                }
                return chain
              }),
              style: await controlStyle(menu),
            }
            expect(bounds.x).toBeGreaterThanOrEqual(0)
            expect(bounds.y).toBeGreaterThanOrEqual(0)
            expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width)
            expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height)
            await expect.poll(async () => {
              const placed = (await menu.boundingBox())!
              const horizontalGap = corner.endsWith('r')
                ? viewport.width - placed.x - placed.width
                : placed.x
              const verticalGap = corner.startsWith('b')
                ? viewport.height - placed.y - placed.height
                : placed.y
              return Math.max(horizontalGap, verticalGap)
            }, { message: `the menu must remain anchored near the requested ${corner} corner` }).toBeLessThanOrEqual(24)
            for (const item of await menu.getByRole('menuitem').all()) {
              expect(await item.evaluate((node) => { const r = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) })).toBe(true)
            }
            await page.screenshot({
              path: info.outputPath(`menu-${width}-${reducedMotion}-${corner}.png`),
            })
            await page.keyboard.press('Escape')
            await expect(menu).toHaveCount(0)
          }
        }
      }
      await page.setViewportSize({ width: 1440, height: 900 })
      await resourceRow.getByRole('button', { name: 'acceptance.md', exact: true }).click()
      const detail = await floatClueWindow(page, page.locator('[data-window-document-preview]'))
      await expect(detail.locator('[data-window-document-preview]')).toContainText('Browser acceptance')
      await screenshotMatrix(page, detail, 'resource-window', info)
      metrics.windowTab = await controlStyle(detail.locator('[data-window-mode-tab="preview"]'))
      await detail.getByRole('button', { name: 'Close', exact: true }).click()
      await clueView(clues, 'browse')
      await clues.getByRole('button', { name: 'Open clue source settings', exact: true }).click()
      const sourceSettings = await floatClueWindow(page, page.locator('[data-sidebar-settings]'))
      await expect(sourceSettings).toBeVisible()
      await expect(sourceSettings).toContainText('Sidebar settings')
      const sourceSettingsTabs = sourceSettings.getByRole('tablist', { name: 'Settings groups', exact: true })
      const sourceSettingsRail = sourceSettingsTabs.getByRole('tab')
      if (await sourceSettingsRail.count() > 0) {
        await expect(sourceSettingsRail).toHaveCount(7)
        await expect(sourceSettingsTabs.getByRole('tab', { name: 'Clue sources', exact: true })).toHaveAttribute('aria-selected', 'true')
      }
      else {
        // A narrow settings window replaces the rail with one group select.
        const groupSelect = sourceSettings.getByRole('button', { name: 'Settings groups', exact: true })
        await expect(groupSelect).toBeVisible()
        await expect(groupSelect).toContainText('Clue sources')
      }
      await expect(sourceSettings.locator('[data-clue-source]')).toHaveCount(5)
      await expect(sourceSettings.locator('[data-clue-source-status="unchecked"]')).toHaveCount(0, { timeout: 30_000 })
      await sourceSettings.locator('[data-clue-advanced] > summary').click()
      await screenshotMatrix(page, sourceSettings, 'clue-settings-window', info)
      await sourceSettings.getByRole('button', { name: 'Close', exact: true }).click()

      await page.getByRole('button', { name: 'Account menu', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
      await page.getByRole('button', { name: 'Side card', exact: true }).click()
      const settings = page.locator('[data-sidebar-settings]:visible')
      const settingsTabs = settings.getByRole('tablist', { name: 'Settings groups', exact: true })
      const settingsRail = settingsTabs.getByRole('tab')
      if (await settingsRail.count() > 0) {
        await expect(settingsRail).toHaveCount(7)
        const firstSettingsTab = settingsTabs.getByRole('tab', { name: 'General', exact: true })
        metrics.settingsTab = await controlStyle(firstSettingsTab)
        for (const group of [
          'General',
          'Tabs',
          'Start page',
          'Selection actions',
          'File viewers',
          'Clue sources',
          'Appearance',
        ]) {
          const groupTab = settingsTabs.getByRole('tab', { name: group, exact: true })
          await groupTab.click()
          await expect(groupTab).toHaveAttribute('aria-selected', 'true')
          await expect(settings.locator('select')).toHaveCount(0)
          if (group === 'Clue sources')
            await settings.locator('[data-clue-advanced] > summary').click()
          await screenshotMatrix(page, settings, `settings-${group.toLowerCase().replaceAll(' ', '-')}`, info)
        }
      }
      else {
        // Narrow form: one select at the top of the same continuous rows.
        const groupSelect = settings.getByRole('button', { name: 'Settings groups', exact: true })
        await expect(groupSelect).toBeVisible()
        metrics.settingsTab = await controlStyle(groupSelect)
        for (const group of [
          'General',
          'Tabs',
          'Start page',
          'Selection actions',
          'File viewers',
          'Clue sources',
          'Appearance',
        ]) {
          await groupSelect.click()
          await page.getByRole('menuitem', { name: group, exact: true }).click()
          await expect(groupSelect).toContainText(group)
          await expect(settings.locator('select')).toHaveCount(0)
          if (group === 'Clue sources')
            await settings.locator('[data-clue-advanced] > summary').click()
          await screenshotMatrix(page, settings, `settings-${group.toLowerCase().replaceAll(' ', '-')}`, info)
        }
      }
      expect(metrics.gitSelect).toMatchObject({
        minHeight: touch ? '44px' : '22px',
        borderWidth: '1px',
        borderStyle: 'solid',
        boxShadow: 'none',
        backgroundImage: 'none',
      })
      // The plugin's own tab strips share ONE control; the changes lens's Git /
      // session switch is upstream's conversation-page underline strip (#1236)
      // and deliberately keeps its own shape, so it is held to the invariants
      // every surface must meet (no shadow, no image) instead of the equality.
      const tabStyles = [metrics.editorTab, metrics.windowTab]
      for (const style of tabStyles) {
        expect(style).toEqual(tabStyles[0])
        expect(style).toMatchObject({
          minHeight: touch ? '44px' : '26px',
          boxShadow: 'none',
          backgroundImage: 'none',
        })
      }
      expect(metrics.gitTab).toMatchObject({ boxShadow: 'none', backgroundImage: 'none' })
      for (const style of [metrics.cluesTab, metrics.settingsTab]) {
        expect(Number.parseFloat((style as { minHeight: string }).minHeight)).toBeGreaterThanOrEqual(touch ? 44 : 26)
        expect(style).toMatchObject({ boxShadow: 'none', backgroundImage: 'none' })
      }
      expect({
        head: git('rev-parse', 'HEAD'),
        refs: git('show-ref'),
        status: git('status', '--porcelain'),
      }).toEqual(before)
      expect(errors).toEqual([])
    }
    finally {
      const measurements = info.outputPath('computed-controls.json')
      writeFileSync(measurements, JSON.stringify(metrics, null, 2))
      await info.attach('computed-controls.json', { path: measurements, contentType: 'application/json' })
      await api.dispose()
      await context.close()
    }
  })
}
