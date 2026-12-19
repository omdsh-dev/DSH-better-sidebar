import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { createHostApi, dismissOnboarding, gotoPage, hostRpc, sendFirstMessage } from './host.ts'

/**
 * The Source Control Repositories disclosure, mounted in the real host: a
 * workspace repository with nested submodules (mirroring VS Code's reference
 * screenshot) shows the repository tree between Changes and Graph, has no
 * per-row ellipsis menu, opens a host Menu with the clicked sub-repository's
 * branches, and checks the picked branch out in THAT submodule only.
 */

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Repositories fixture',
  GIT_AUTHOR_EMAIL: 'repositories@example.invalid',
  GIT_COMMITTER_NAME: 'Repositories fixture',
  GIT_COMMITTER_EMAIL: 'repositories@example.invalid',
}

/** Run one git command; failures throw with git's stderr. */
function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      ...IDENTITY,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function tryGit(cwd: string, args: string[]): void {
  try { git(cwd, args) }
  catch { /* optional fixture adjustment */ }
}

interface RepositoriesFixture {
  scratch: string
  desktop: string
  runtime: string
  electron: string
  tauri: string
  electronRs: string
  deepseek: string
  notifications: string
}

/** Seed a two-level submodule workspace using only local bare/source repos. */
function buildFixture(): RepositoriesFixture {
  const scratch = mkdtempSync(join(tmpdir(), 'sidebar-repositories-e2e-'))
  const sources = join(scratch, 'sources')
  const makeSource = (name: string, branch: string, file: string, tag?: string): string => {
    const dir = join(sources, name)
    mkdirSync(dir, { recursive: true })
    git(dir, ['init', '-q', '-b', branch])
    writeFileSync(join(dir, file), `${name}\n`)
    git(dir, ['add', '-A'])
    git(dir, [
      'commit',
      '-q',
      '-m',
      `${name} initial`,
    ])
    if (tag !== undefined)
      git(dir, ['tag', tag])
    return dir
  }
  const electronSource = makeSource('electron', 'main', 'index.js', 'v45.0.0')
  const tauriSource = makeSource('tauri', 'main', 'main.rs')
  const electronRsSource = makeSource('electron-rs', 'main', 'lib.rs')
  const deepseekSource = makeSource('deepseek-harness', 'main', 'README.md', 'dsh-v0.2.1-rc.5')
  const notificationsSource = makeSource('tauri-plugin-notifications', 'main', 'lib.rs')

  // Runtime: main branch plus a feature branch that owns two nested submodules.
  const runtimeSource = join(sources, 'runtime')
  mkdirSync(runtimeSource, { recursive: true })
  git(runtimeSource, ['init', '-q', '-b', 'main'])
  writeFileSync(join(runtimeSource, 'README.md'), 'runtime\n')
  git(runtimeSource, ['add', '-A'])
  git(runtimeSource, ['commit', '-q', '-m', 'runtime base'])
  git(runtimeSource, [
    'checkout',
    '-q',
    '-b',
    'feat/windows-foreground-handoff',
  ])
  git(runtimeSource, [
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'add',
    '-q',
    electronSource,
    'electron',
  ])
  git(runtimeSource, [
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'add',
    '-q',
    tauriSource,
    'tauri',
  ])
  git(runtimeSource, [
    'commit',
    '-q',
    '-m',
    'runtime submodules',
  ])

  const desktop = join(scratch, 'deepseek-harness-desktop')
  mkdirSync(desktop, { recursive: true })
  git(desktop, ['init', '-q', '-b', 'main'])
  writeFileSync(join(desktop, 'README.md'), 'desktop\n')
  git(desktop, ['add', '-A'])
  git(desktop, ['commit', '-q', '-m', 'desktop base'])
  git(desktop, [
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'add',
    '-q',
    runtimeSource,
    'tauri-runtime-electron',
  ])
  git(desktop, [
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'add',
    '-q',
    electronRsSource,
    'electron-rs',
  ])
  git(desktop, [
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'add',
    '-q',
    deepseekSource,
    'deepseek-harness',
  ])
  git(desktop, [
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'add',
    '-q',
    notificationsSource,
    'tauri-plugin-notifications',
  ])
  git(desktop, [
    'commit',
    '-q',
    '-m',
    'desktop submodules',
  ])
  git(desktop, [
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'update',
    '--init',
    '--recursive',
  ])

  // Root has an upstream (Sync); runtime carries an unpushed feature branch
  // (Publish); electron and deepseek sit on tags; the remaining rows are
  // detached commits (VS Code keeps their trailing icon disabled).
  const origin = join(scratch, 'origin.git')
  git(scratch, ['init', '-q', '--bare', origin])
  git(desktop, ['remote', 'add', 'origin', origin])
  git(desktop, ['push', '-q', '-u', 'origin', 'main'])

  const runtime = join(desktop, 'tauri-runtime-electron')
  git(runtime, [
    'checkout',
    '-q',
    '-B',
    'feat/windows-foreground-handoff',
  ])
  tryGit(runtime, ['branch', '--unset-upstream'])
  tryGit(runtime, ['branch', 'main'])
  const electron = join(runtime, 'electron')
  git(electron, [
    'checkout',
    '-q',
    '--detach',
    'v45.0.0',
  ])
  const tauri = join(runtime, 'tauri')
  git(tauri, ['checkout', '-q', '--detach', 'HEAD'])
  const electronRs = join(desktop, 'electron-rs')
  git(electronRs, ['checkout', '-q', '--detach', 'HEAD'])
  const deepseek = join(desktop, 'deepseek-harness')
  git(deepseek, [
    'checkout',
    '-q',
    '--detach',
    'dsh-v0.2.1-rc.5',
  ])
  const notifications = join(desktop, 'tauri-plugin-notifications')
  git(notifications, ['checkout', '-q', '--detach', 'HEAD'])
  return {
    scratch,
    desktop,
    runtime,
    electron,
    tauri,
    electronRs,
    deepseek,
    notifications,
  }
}

test('Repositories disclosure mirrors VS Code and switches a submodule branch through a host Menu', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const fixture = buildFixture()
  const api = await createHostApi()
  const errors: string[] = []
  page.on('pageerror', (error) => { errors.push(String(error)) })
  try {
    const workspace = await hostRpc<{ workspace: { workspaceId: string } }>(api, 'workspace.create', { path: fixture.desktop })
    const session = await hostRpc<{ sessionId: string }>(api, 'session.create', { workspaceId: workspace.value.workspace.workspaceId })
    expect(session.value.sessionId).toBeTruthy()
    await gotoPage(page)
    await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached({ timeout: 90_000 })
    await dismissOnboarding(page)
    await sendFirstMessage(page)
    await page.locator('[data-sidebar-right-expand]').first().click()
    await page.locator('[data-sidebar-right-guide-entry="git"]').click()
    await expect(page.locator('[data-scm-section="changes"]')).toBeVisible({ timeout: 30_000 })

    const repositories = page.locator('[data-scm-section="repositories"]')
    await expect(repositories).toBeVisible({ timeout: 30_000 })
    await expect(repositories.locator('h3')).toContainText('Repositories')
    const row = (name: string) => repositories.locator(`[data-scm-repo-row][data-repo-name="${name}"]`)
    await expect(repositories.locator('[data-scm-repo-row]')).toHaveCount(5)
    await expect(row('tauri-runtime-electron')).toHaveAttribute('data-repo-depth', '1')
    await expect(row('tauri-runtime-electron').locator('[data-repo-branch]')).toContainText('feat/windows-foreground-handoff')
    await expect(row('tauri-runtime-electron').locator('[data-repo-action]')).toHaveAttribute('data-repo-action', 'publish')
    await expect(row('deepseek-harness-desktop').locator('[data-repo-action]')).toHaveAttribute('data-repo-action', 'sync')
    await expect(row('electron-rs').locator('[data-repo-branch]')).toHaveAttribute('data-head-type', 'commit')
    await expect(row('electron-rs').locator('[data-repo-action]')).toBeDisabled()

    // Expand the nested runtime repository; its two child submodules appear
    // indented under it while the sibling rows stay at depth 1.
    await row('tauri-runtime-electron').locator('[data-repo-disclosure]').click()
    await expect(repositories.locator('[data-scm-repo-row]')).toHaveCount(7)
    await expect(row('electron')).toHaveAttribute('data-repo-depth', '2')
    await expect(row('electron').locator('[data-repo-branch]')).toContainText('v45.0.0')
    await expect(row('electron').locator('[data-repo-branch]')).toHaveAttribute('data-head-type', 'tag')
    await expect(row('electron').locator('[data-repo-action]')).toHaveAttribute('data-repo-action', 'publish')
    await expect(row('electron').locator('[data-repo-action]')).toBeDisabled()
    await expect(row('tauri').locator('[data-repo-branch]')).toHaveAttribute('data-head-type', 'commit')
    await expect(row('tauri').locator('[data-repo-action]')).toBeDisabled()
    await expect(row('deepseek-harness').locator('[data-repo-branch]')).toContainText('dsh-v0.2.1-rc.5')
    await expect(row('deepseek-harness').locator('[data-repo-branch]')).toHaveAttribute('data-head-type', 'tag')

    // No per-repository "..." menu: only the branch buttons are menu triggers.
    const triggers = repositories.locator('button[aria-haspopup="menu"]')
    expect(await triggers.count()).toBe(7)
    expect(await repositories.locator('button').evaluateAll(buttons => buttons
      .filter(button => /^(?:\.\.\.|…)$/.test((button.textContent ?? '').trim())
        || /more actions/i.test(button.getAttribute('aria-label') ?? ''))
      .length)).toBe(0)

    // Mirror the reference scene: Changes and Graph folded, Repositories open.
    await page.locator('[data-scm-section="changes"] button[aria-expanded]').first().click()
    await expect(page.locator('[data-scm-section="changes"] button[aria-expanded]').first()).toHaveAttribute('aria-expanded', 'false')
    await page.locator('[data-scm-section="graph"] button[aria-expanded]').first().click()
    await expect(page.locator('[data-scm-section="graph"] button[aria-expanded]').first()).toHaveAttribute('aria-expanded', 'false')
    await page.screenshot({
      path: testInfo.outputPath('repositories-after.png'),
      fullPage: true,
    })

    // Clicking the runtime HEAD opens a host Menu with the branches of THAT
    // submodule, not of the active root repository.
    await row('tauri-runtime-electron').locator('[data-repo-branch]').click()
    const menu = page.locator('[role="menu"]:visible')
    await expect(menu).toBeVisible({ timeout: 10_000 })
    await expect(menu.getByRole('menuitem', { name: 'main', exact: true })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: 'feat/windows-foreground-handoff', exact: true })).toBeVisible()
    await page.screenshot({
      path: testInfo.outputPath('repositories-branch-menu-after.png'),
      fullPage: true,
    })

    await menu.getByRole('menuitem', { name: 'main', exact: true }).click()
    await expect(row('tauri-runtime-electron').locator('[data-repo-branch]')).toContainText('main', { timeout: 20_000 })
    await expect(row('tauri-runtime-electron').locator('[data-repo-branch]')).toHaveAttribute('data-head-type', 'branch')
    expect(git(fixture.runtime, ['symbolic-ref', '--short', 'HEAD'])).toBe('main')
    expect(git(fixture.desktop, ['symbolic-ref', '--short', 'HEAD'])).toBe('main')
    // The active repository stays the root row.
    await expect(row('deepseek-harness-desktop')).toHaveAttribute('data-active', 'true')
    await expect(row('tauri-runtime-electron')).not.toHaveAttribute('data-active', 'true')
    await page.screenshot({
      path: testInfo.outputPath('repositories-branch-switched-after.png'),
      fullPage: true,
    })
    expect(errors).toEqual([])
  }
  finally {
    await api.dispose()
    rmSync(fixture.scratch, { recursive: true, force: true })
  }
})
