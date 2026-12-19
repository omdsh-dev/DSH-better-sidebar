import type { Locator, Page } from '@playwright/test'
/**
 * #1371 / #1443: discarding unstaged worktree changes, end to end.
 *
 * The requirement has three parts that only a real host can prove together:
 *
 * 1. the row's actions are the Source Control pair — discard on the LEFT, stage
 *    on the right (the boxes, not just the DOM order),
 * 2. discarding is destructive and unrecoverable, so it asks FIRST (the file is
 *    untouched while the dialog is open, and Cancel keeps it),
 * 3. it discards only the WORKTREE half: the backend restores the path from the
 *    index, so a file that was staged and then edited again keeps its staged
 *    content and its staged row, and only the unstaged row disappears.
 *
 * An untracked file is a worktree-only change too, but it has no index entry to
 * restore from — it gets no button, which the assertion below also pins.
 *
 * #1443 adds the folder-row discard and the unstaged group's discard-all:
 * both must touch only tracked, non-conflict worktree changes under their own
 * scope, keep staged content and untracked files intact, and confirm first.
 *
 * The fixture is a throwaway repository; waits are locator/poll based.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { createHostApi, dismissOnboarding, gotoPage, hostRpc, sendFirstMessage } from './host.ts'

/**
 * The button's accessible name in either shipped builtin language: the mount
 *  lane does not pin the host's UI language, so the spec reads whichever the
 *  panel rendered instead of assuming one.
 */
const DISCARD_LABELS = ['Discard changes', '放弃更改']
const DISCARD_ALL_LABELS = ['Discard all', '全部放弃']
const STAGE_LABELS = ['Stage', '暂存']
const STAGE_ALL_LABELS = ['Stage all', '全部暂存']
const UNSTAGE_ALL_LABELS = ['Unstage all', '全部取消暂存']
const CANCEL_LABELS = ['Cancel', '取消']

const BASE_BODY = 'export const util = 1\n'
const STAGED_BODY = 'export const util = 2\n'
const DIRTY_BODY = 'export const util = 3\n'
const BASE_HELPER = 'export const helper = 1\n'
const DIRTY_HELPER = 'export const helper = 2\n'
const BASE_FEATURE = 'export const feature = 1\n'
const DIRTY_FEATURE = 'export const feature = 2\n'

function buildFixture(): {
  root: string
  util: string
  helper: string
  feature: string
  temp: string
  added: string
  status: string[]
} {
  const root = mkdtempSync(join(tmpdir(), 'sidebar-git-discard-'))
  const git = (...args: string[]): string => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
  git('init', '-b', 'main')
  git('config', 'user.name', 'Discard fixture')
  git('config', 'user.email', 'discard@example.invalid')
  mkdirSync(join(root, 'src/app'), { recursive: true })
  mkdirSync(join(root, 'src/feature'), { recursive: true })
  mkdirSync(join(root, 'docs'), { recursive: true })
  const util = join(root, 'src/app/util.ts')
  const helper = join(root, 'src/app/helper.ts')
  const feature = join(root, 'src/feature/index.ts')
  const temp = join(root, 'src/app/temp.ts')
  const added = join(root, 'src/app/added.ts')
  writeFileSync(util, BASE_BODY)
  writeFileSync(helper, BASE_HELPER)
  writeFileSync(feature, BASE_FEATURE)
  git('add', '.')
  git('commit', '-m', 'base')
  // util.ts is STAGED and then edited again ('MM'): the row whose staged half
  // must survive the discard.
  writeFileSync(util, STAGED_BODY)
  git('add', 'src/app/util.ts')
  writeFileSync(util, DIRTY_BODY)
  // A staged-only addition in the same folder: neither bulk discard may touch it.
  writeFileSync(added, 'export const added = 1\n')
  git('add', 'src/app/added.ts')
  // Another tracked file in the same folder and one in a sibling folder: the
  // folder discard must take the first and leave the sibling alone.
  writeFileSync(helper, DIRTY_HELPER)
  writeFileSync(feature, DIRTY_FEATURE)
  // Untracked paths are worktree-only too, but there is no index entry to
  // restore them from: they must not offer a discard and must survive both
  // bulk actions.
  writeFileSync(join(root, 'docs/notes.md'), 'notes\n')
  writeFileSync(temp, 'export const temp = 1\n')
  // `-uall`: a directory holding one untracked file must be reported as that
  // file's path, which is the row path the panel shows.
  return {
    root,
    util,
    helper,
    feature,
    temp,
    added,
    status: git('status', '--porcelain', '--untracked-files=all').split('\n'),
  }
}

/** Open the Git guide entry and wait for the SCM body. */
async function openGitPage(page: Page): Promise<void> {
  await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached({ timeout: 90_000 })
  await dismissOnboarding(page)
  await sendFirstMessage(page)
  await page.locator('[data-sidebar-right-expand]').first().click()
  await page.locator('[data-sidebar-right-guide-entry="git"]').click()
  await expect(page.locator('[data-scm-section="changes"]')).toBeVisible({ timeout: 30_000 })
}

/**
 * One row's direct action buttons, in DOM order. The row's main button carries
 *  `data-path` and no label, so only the actions answer here.
 */
function labelsOf(row: Locator): Promise<(string | null)[]> {
  return row.locator('button[aria-label]').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')))
}

const namePattern = (labels: string[]): RegExp => new RegExp(`^(${labels.join('|')})$`)

test('the unstaged row discards only its worktree change, and only after confirming', async ({ page }) => {
  const { root, util, status } = buildFixture()
  expect(status).toContain('MM src/app/util.ts')
  expect(status).toContain('?? docs/notes.md')

  const api = await createHostApi()
  const pageErrors: string[] = []
  page.on('pageerror', (error) => { pageErrors.push(String(error)) })
  try {
    const workspace = await hostRpc<{ workspace: { workspaceId: string } }>(api, 'workspace.create', { path: root })
    const session = await hostRpc<{ sessionId: string }>(api, 'session.create', { workspaceId: workspace.value.workspace.workspaceId })
    expect(session.value.sessionId).toBeTruthy()
    await gotoPage(page)
    await openGitPage(page)

    const row = page.locator('[data-group="unstaged"] [data-row="src/app/util.ts"]')
    await expect(row).toBeVisible()

    // 1. The action pair, in the Source Control order — measured, not assumed.
    const actions = row.locator('button[aria-label]')
    await expect(actions).toHaveCount(2)
    const [discardLabel, stageLabel] = await labelsOf(row)
    expect(DISCARD_LABELS).toContain(discardLabel)
    expect(STAGE_LABELS).toContain(stageLabel)
    const discardBox = await actions.first().boundingBox()
    const stageBox = await actions.last().boundingBox()
    expect(discardBox, 'the discard button has no box').not.toBeNull()
    expect(stageBox, 'the stage button has no box').not.toBeNull()
    expect(discardBox!.x + discardBox!.width, 'discard must sit left of stage').toBeLessThanOrEqual(stageBox!.x)
    expect(Math.abs(discardBox!.y - stageBox!.y), 'the pair shares one band').toBeLessThan(2)
    // One cluster, not two controls: the pair closes the row's 6px flex gap to
    // 2px (a stale 6px is what the review flagged), and both 20px boxes match.
    expect(stageBox!.x - (discardBox!.x + discardBox!.width), 'the pair must read as one cluster').toBeLessThanOrEqual(3)
    expect(Math.abs(discardBox!.width - stageBox!.width), 'both actions keep the same box').toBeLessThan(1)

    // The untracked row keeps its single stage action.
    const untracked = page.locator('[data-group="unstaged"] [data-row="docs/notes.md"]')
    await expect(untracked).toBeVisible()
    expect(await labelsOf(untracked)).toEqual([stageLabel])

    // 2. It asks first; the file is untouched while the dialog is up.
    const dialog = page.getByRole('dialog')
    await actions.first().click()
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('src/app/util.ts')
    expect(readFileSync(util, 'utf8')).toBe(DIRTY_BODY)
    // The dialog's own close control also carries the Cancel label, so the
    // footer's two actions are addressed by their shared footer class.
    const footer = dialog.locator('button[class*="confirmAction"]')
    await expect(footer).toHaveCount(2)
    expect(await footer.first().innerText()).toMatch(namePattern(CANCEL_LABELS))
    expect(await footer.last().innerText()).toMatch(namePattern(DISCARD_LABELS))
    await footer.first().click()
    await expect(dialog).toBeHidden()
    expect(readFileSync(util, 'utf8'), 'Cancel must keep the change').toBe(DIRTY_BODY)

    // 3. Confirm discards the worktree half only: the file returns to the STAGED
    //    content, and the same path keeps its staged row.
    await actions.first().click()
    await expect(dialog).toBeVisible()
    await footer.last().click()
    await expect(dialog).toBeHidden()
    await expect.poll(() => readFileSync(util, 'utf8')).toBe(STAGED_BODY)
    expect(execFileSync('git', ['-C', root, 'status', '--porcelain'], { encoding: 'utf8' }))
      .toContain('M  src/app/util.ts')
    await expect(page.locator('[data-group="staged"] [data-row="src/app/util.ts"]')).toBeVisible()
    await expect(page.locator('[data-group="unstaged"] [data-row="src/app/util.ts"]')).toHaveCount(0)

    expect(pageErrors).toEqual([])
  }
  finally {
    await api.dispose()
  }
})

test('folder rows and the group header discard their own tracked worktree changes', async ({ page }) => {
  const { root, util, helper, feature, temp, added, status } = buildFixture()
  expect(status).toContain('MM src/app/util.ts')
  expect(status).toContain(' M src/app/helper.ts')
  expect(status).toContain('A  src/app/added.ts')
  expect(status).toContain(' M src/feature/index.ts')
  expect(status).toContain('?? src/app/temp.ts')
  expect(status).toContain('?? docs/notes.md')

  const api = await createHostApi()
  const pageErrors: string[] = []
  page.on('pageerror', (error) => { pageErrors.push(String(error)) })
  try {
    const workspace = await hostRpc<{ workspace: { workspaceId: string } }>(api, 'workspace.create', { path: root })
    const session = await hostRpc<{ sessionId: string }>(api, 'session.create', { workspaceId: workspace.value.workspace.workspaceId })
    expect(session.value.sessionId).toBeTruthy()
    await gotoPage(page)
    await openGitPage(page)

    const unstaged = page.locator('[data-group="unstaged"]')
    const staged = page.locator('[data-group="staged"]')
    const folder = unstaged.locator('[data-row="src/app"]')
    await expect(folder).toBeVisible()

    // 1. The folder row carries the same discard/stage pair as a file row.
    const folderActions = folder.locator('button[aria-label]')
    await expect(folderActions).toHaveCount(2)
    const [discardLabel, stageAllLabel] = await labelsOf(folder)
    expect(DISCARD_LABELS).toContain(discardLabel)
    expect(STAGE_ALL_LABELS).toContain(stageAllLabel)
    const discardBox = await folderActions.first().boundingBox()
    const stageBox = await folderActions.last().boundingBox()
    expect(discardBox, 'the folder discard button has no box').not.toBeNull()
    expect(stageBox, 'the folder stage button has no box').not.toBeNull()
    expect(discardBox!.x + discardBox!.width, 'folder discard sits left of stage').toBeLessThanOrEqual(stageBox!.x)
    expect(Math.abs(discardBox!.y - stageBox!.y), 'the folder pair shares one band').toBeLessThan(2)
    expect(stageBox!.x - (discardBox!.x + discardBox!.width), 'the folder pair reads as one cluster').toBeLessThanOrEqual(3)
    // A staged folder in the same tree keeps only its unstage action.
    await expect(staged.locator('[data-row="src/app"] button[aria-label]')).toHaveCount(1)
    expect(UNSTAGE_ALL_LABELS).toContain(await staged.locator('[data-row="src/app"] button[aria-label]').getAttribute('aria-label'))

    // 2. The group header carries discard-all left of stage-all.
    const headerActions = await unstaged.locator('button[aria-label]').evaluateAll(nodes =>
      nodes.filter(node => node.closest('[data-row]') === null).map((node) => {
        const rect = node.getBoundingClientRect()
        return {
          label: node.getAttribute('aria-label'),
          x: rect.x,
          y: rect.y,
          width: rect.width,
        }
      }))
    expect(headerActions).toHaveLength(2)
    expect(DISCARD_ALL_LABELS).toContain(headerActions[0]!.label)
    expect(STAGE_ALL_LABELS).toContain(headerActions[1]!.label)
    const discardAllButton = unstaged.getByRole('button', {
      name: namePattern(DISCARD_ALL_LABELS),
    })
    const [discardAllBox, stageAllBox] = headerActions
    expect(discardAllBox!.width, 'the discard-all button has a box').toBeGreaterThan(0)
    expect(stageAllBox!.width, 'the stage-all button has a box').toBeGreaterThan(0)
    expect(discardAllBox!.x + discardAllBox!.width, 'discard-all sits left of stage-all').toBeLessThanOrEqual(stageAllBox!.x)
    expect(Math.abs(discardAllBox!.y - stageAllBox!.y), 'both header actions share one band').toBeLessThan(2)

    // 3. Folder discard asks first; Cancel keeps every file.
    const dialog = page.getByRole('dialog')
    const footer = dialog.locator('button[class*="confirmAction"]')
    await folderActions.first().click()
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('src/app')
    await expect(dialog).toContainText('2')
    expect(readFileSync(util, 'utf8')).toBe(DIRTY_BODY)
    expect(readFileSync(helper, 'utf8')).toBe(DIRTY_HELPER)
    await expect(footer).toHaveCount(2)
    await footer.first().click()
    await expect(dialog).toBeHidden()
    expect(readFileSync(util, 'utf8'), 'Cancel must keep the folder change').toBe(DIRTY_BODY)
    expect(readFileSync(helper, 'utf8'), 'Cancel must keep the folder change').toBe(DIRTY_HELPER)

    // 4. Confirm discards the tracked worktree changes under src/app only:
    //    the staged half survives, untracked files stay, and the sibling folder
    //    is untouched.
    await folderActions.first().click()
    await expect(dialog).toBeVisible()
    await footer.last().click()
    await expect(dialog).toBeHidden()
    await expect.poll(() => readFileSync(util, 'utf8')).toBe(STAGED_BODY)
    await expect.poll(() => readFileSync(helper, 'utf8')).toBe(BASE_HELPER)
    expect(readFileSync(feature, 'utf8')).toBe(DIRTY_FEATURE)
    expect(readFileSync(temp, 'utf8')).toBe('export const temp = 1\n')
    expect(readFileSync(added, 'utf8')).toBe('export const added = 1\n')
    const afterFolder = execFileSync('git', [
      '-C',
      root,
      'status',
      '--porcelain',
      '--untracked-files=all',
    ], { encoding: 'utf8' })
    expect(afterFolder).toContain('M  src/app/util.ts')
    expect(afterFolder).toContain('A  src/app/added.ts')
    expect(afterFolder).not.toContain('src/app/helper.ts')
    expect(afterFolder).toContain('?? src/app/temp.ts')
    expect(afterFolder).toContain(' M src/feature/index.ts')
    await expect(unstaged.locator('[data-row="src/app/util.ts"]')).toHaveCount(0)
    await expect(unstaged.locator('[data-row="src/app/helper.ts"]')).toHaveCount(0)
    await expect(unstaged.locator('[data-row="src/app/temp.ts"]')).toBeVisible()
    await expect(staged.locator('[data-row="src/app/util.ts"]')).toBeVisible()
    await expect(staged.locator('[data-row="src/app/added.ts"]')).toBeVisible()
    await expect(unstaged.locator('[data-row="src/feature/index.ts"]')).toBeVisible()

    // 5. Discard-all asks first; Cancel keeps the remaining unstaged change.
    await discardAllButton.click()
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('1')
    expect(readFileSync(feature, 'utf8')).toBe(DIRTY_FEATURE)
    await expect(footer).toHaveCount(2)
    await footer.first().click()
    await expect(dialog).toBeHidden()
    expect(readFileSync(feature, 'utf8'), 'Cancel must keep the remaining change').toBe(DIRTY_FEATURE)

    // 6. Confirm discards every remaining tracked unstaged change; staged rows
    //    and untracked files survive, and the discard-all entry disappears once
    //    nothing discardable is left.
    await discardAllButton.click()
    await expect(dialog).toBeVisible()
    await footer.last().click()
    await expect(dialog).toBeHidden()
    await expect.poll(() => readFileSync(feature, 'utf8')).toBe(BASE_FEATURE)
    expect(readFileSync(temp, 'utf8')).toBe('export const temp = 1\n')
    expect(readFileSync(join(root, 'docs/notes.md'), 'utf8')).toBe('notes\n')
    expect(readFileSync(added, 'utf8')).toBe('export const added = 1\n')
    const afterAll = execFileSync('git', [
      '-C',
      root,
      'status',
      '--porcelain',
      '--untracked-files=all',
    ], { encoding: 'utf8' })
    expect(afterAll).toContain('M  src/app/util.ts')
    expect(afterAll).toContain('A  src/app/added.ts')
    expect(afterAll).toContain('?? src/app/temp.ts')
    expect(afterAll).toContain('?? docs/notes.md')
    expect(afterAll).not.toContain('src/feature/index.ts')
    await expect(unstaged.locator('[data-row="src/feature/index.ts"]')).toHaveCount(0)
    await expect(unstaged.locator('[data-row="src/app/temp.ts"]')).toBeVisible()
    await expect(unstaged.locator('[data-row="docs/notes.md"]')).toBeVisible()
    await expect(unstaged.getByRole('button', {
      name: namePattern(DISCARD_ALL_LABELS),
    })).toHaveCount(0)
    await expect(staged.locator('[data-row="src/app/util.ts"]')).toBeVisible()
    await expect(staged.locator('[data-row="src/app/added.ts"]')).toBeVisible()

    expect(pageErrors).toEqual([])
  }
  finally {
    await api.dispose()
  }
})
