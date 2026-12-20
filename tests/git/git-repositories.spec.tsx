import type { GitRepository, GitStatusEntry, GitStatusResult, SessionScope } from '../../src/client/shell/api.ts'
/**
 * The Source Control Repositories disclosure in the Git lens: VS Code's
 * collapsible repository tree between Changes and Graph.
 *
 * Contract:
 * - The section sits between Changes and Graph and nests submodules by
 *   parentRoot; top-level repositories start expanded and child repositories
 *   start collapsed, with disclosure buttons toggling their children.
 * - Each row shows the repository kind (plain/selected, archive for a
 *   submodule, worktree glyph), name, HEAD (branch, tag or 8-char commit),
 *   HEAD icon and the trailing sync/publish action. There is NO per-row
 *   ellipsis menu.
 * - Clicking a repository row re-pins the lens through chooseRepo with that
 *   repository's repoRoot. Clicking the HEAD opens a host Menu populated from
 *   that repository's own `git.branch` call; picking a branch checks it out
 *   with that repoRoot without changing the active repository.
 * - Sync pulls then pushes the clicked repository; Publish calls git.publish;
 *   detached-commit and tag rows keep VS Code's disabled trailing affordance.
 * - The snapshot's flat repository list is the fallback while the richer
 *   inventory is loading or unavailable, so switching never disappears.
 */
// @vitest-environment jsdom
import { act } from 'react-dom/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { GitLens } from '../../src/client/changes/git-lens.tsx'
import { t } from '../../src/client/locales/index.ts'
import { api } from '../../src/client/shell/api.ts'
import { renderRoot, setupReactAct } from '../test-utils.ts'

setupReactAct()

const ROOT = 'C:/ws/app'
const SUB = 'C:/ws/app/libs/runtime'
const GRAND = 'C:/ws/app/libs/runtime/vendor/electron'
const SIBLING = 'C:/ws/app/libs/other'
const LOCAL = 'C:/ws/app/libs/local'

const hash = (char: string): string => char.repeat(40)
const defaultRepositories: GitRepository[] = [
  {
    root: ROOT,
    name: 'app',
    kind: 'repository',
    head: {
      type: 'branch',
      name: 'main',
      hash: hash('a'),
    },
    upstream: 'origin/main',
    ahead: 0,
    behind: 0,
    hasRemotes: true,
  },
  {
    root: SUB,
    name: 'runtime',
    kind: 'submodule',
    parentRoot: ROOT,
    head: {
      type: 'branch',
      name: 'feat/nested',
      hash: hash('b'),
    },
    hasRemotes: true,
  },
  {
    root: GRAND,
    name: 'electron',
    kind: 'submodule',
    parentRoot: SUB,
    head: {
      type: 'tag',
      name: 'v45.0.0',
      hash: hash('c'),
    },
    hasRemotes: true,
  },
  {
    root: SIBLING,
    name: 'other',
    kind: 'submodule',
    parentRoot: ROOT,
    head: {
      type: 'commit',
      name: 'd8d0c111',
      hash: hash('d'),
    },
    hasRemotes: true,
  },
  {
    root: LOCAL,
    name: 'local',
    kind: 'submodule',
    parentRoot: ROOT,
    head: {
      type: 'branch',
      name: 'local-only',
      hash: hash('e'),
    },
    hasRemotes: false,
  },
]

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!()
  vi.restoreAllMocks()
})

async function flush(): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    await act(async () => { await Promise.resolve() })
  }
}
async function click(element: HTMLElement): Promise<void> {
  await act(async () => { element.click() })
  await flush()
}

function sectionOf(container: HTMLElement): HTMLElement {
  const section = container.querySelector<HTMLElement>('[data-scm-section="repositories"]')
  if (section === null)
    throw new Error('Repositories section missing')
  return section
}
function rowsOf(container: HTMLElement): HTMLElement[] {
  return [
    ...sectionOf(container).querySelectorAll<HTMLElement>('[data-scm-repo-row]'),
  ]
}
function rowOf(container: HTMLElement, root: string): HTMLElement {
  const row = sectionOf(container).querySelector<HTMLElement>(`[data-scm-repo-row="${root}"]`)
  if (row === null)
    throw new Error(`repository row missing: ${root}`)
  return row
}
function rowMain(container: HTMLElement, root: string): HTMLButtonElement {
  return rowOf(container, root).querySelector<HTMLButtonElement>(`button[title="${root}"]`)!
}
function branchButton(container: HTMLElement, root: string): HTMLButtonElement {
  return rowOf(container, root).querySelector<HTMLButtonElement>(`[data-repo-branch="${root}"]`)!
}
function menuItem(label: string): HTMLButtonElement {
  const item = [
    ...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
  ]
    .find(button => button.textContent?.trim() === label)
  if (item === undefined)
    throw new Error(`menu item missing: ${label}`)
  return item
}

async function mount(options: {
  sessionId?: string
  repositories?: GitRepository[] | Promise<GitRepository[]>
  statusRepositories?: string[]
  resolvedRoot?: (scope: SessionScope) => string
  branchFor?: (scope: SessionScope) => { current: string, names: string[] }
  entries?: GitStatusEntry[]
} = {}) {
  const statusScopes: SessionScope[] = []
  const branchScopes: SessionScope[] = []
  const statusRepositories = options.statusRepositories ?? defaultRepositories.map(repo => repo.root)
  vi.spyOn(api, 'gitStatus').mockImplementation(async (scope) => {
    statusScopes.push(scope)
    const root = options.resolvedRoot?.(scope) ?? scope.repoRoot ?? ROOT
    const snapshot: GitStatusResult = {
      isRepo: true,
      branch: root === SUB
        ? 'feat/nested'
        : 'main',
      root,
      entries: options.entries ?? [],
      repositories: statusRepositories,
    }
    return snapshot
  })
  const repoSpy = vi.spyOn(api, 'gitRepositories')
  if (options.repositories === undefined)
    repoSpy.mockResolvedValue(defaultRepositories)
  else if (Array.isArray(options.repositories))
    repoSpy.mockResolvedValue(options.repositories)
  else repoSpy.mockImplementation(() => options.repositories as Promise<GitRepository[]>)
  const branchSpy = vi.spyOn(api, 'gitBranch').mockImplementation(async (scope) => {
    branchScopes.push(scope)
    if (options.branchFor !== undefined)
      return options.branchFor(scope)
    if (scope.repoRoot === SUB) {
      return {
        current: 'feat/nested',
        names: ['main', 'feat/nested', 'release'],
      }
    }
    if (scope.repoRoot === GRAND) {
      return {
        current: '',
        names: ['main', 'next'],
      }
    }
    return {
      current: 'main',
      names: ['main', 'dev'],
    }
  })
  vi.spyOn(api, 'gitWorktrees').mockResolvedValue([
    {
      path: ROOT,
      branch: 'main',
      current: true,
      changes: 0,
    },
  ])
  vi.spyOn(api, 'gitCommitModel').mockResolvedValue({ pinned: false })
  vi.spyOn(api, 'gitGraph').mockResolvedValue({
    isRepo: true,
    root: ROOT,
    entries: [],
    branches: [],
    authors: [],
    hasMore: false,
    snapshot: 'one',
  })
  const checkout = vi.spyOn(api, 'gitCheckout').mockResolvedValue({ ok: true })
  const pull = vi.spyOn(api, 'gitPull').mockResolvedValue({ ok: true })
  const push = vi.spyOn(api, 'gitPush').mockResolvedValue({ ok: true })
  const publish = vi.spyOn(api, 'gitPublish').mockResolvedValue({ ok: true })
  const view = renderRoot(
    <GitLens
      scope={{ sessionId: options.sessionId ?? 'scm-repositories', cwd: ROOT }}
      visible
      selectedRef={null}
      onOpenFile={() => {}}
      onPreview={() => {}}
    />,
  )
  cleanups.push(() => { view.unmount() })
  await flush()
  await flush()
  return {
    ...view,
    statusScopes,
    branchScopes,
    repoSpy,
    branchSpy,
    checkout,
    pull,
    push,
    publish,
  }
}

it('renders a collapsible Repositories section between Changes and Graph with nested rows and no row ellipsis menu', async () => {
  const view = await mount()
  const sections = [
    ...view.container.querySelectorAll<HTMLElement>('[data-git-scroll] [data-scm-section]'),
  ]
  expect(sections.map(section => section.dataset.scmSection)).toEqual(['changes', 'repositories', 'graph'])
  expect(sectionOf(view.container).querySelector('h3')!.textContent).toContain(t('gitRepositories'))
  expect(view.container.querySelector('[data-scm-repos]')).toBeNull()
  expect(view.container.querySelectorAll('select')).toHaveLength(0)

  // Top-level repositories start open; the nested runtime submodule starts
  // collapsed, hiding its electron child until the disclosure is clicked.
  expect(rowsOf(view.container).map(row => row.dataset.repoRoot)).toEqual([ROOT, SUB, SIBLING, LOCAL])
  expect(rowOf(view.container, SUB).dataset.repoDepth).toBe('1')
  expect(rowOf(view.container, SUB).querySelector('[data-repo-disclosure]')).not.toBeNull()
  expect(rowOf(view.container, LOCAL).querySelector('button[data-repo-disclosure]')).toBeNull()
  expect(rowOf(view.container, SIBLING).textContent).toContain('d8d0c111')
  expect(rowOf(view.container, SIBLING).querySelector('[data-repo-branch]')!.getAttribute('data-head-type')).toBe('commit')
  expect(rowOf(view.container, SIBLING).querySelector('[data-repo-branch]')!.getAttribute('aria-label')).toContain('d8d0c111')

  await click(rowOf(view.container, SUB).querySelector<HTMLButtonElement>('[data-repo-disclosure]')!)
  expect(rowsOf(view.container).map(row => row.dataset.repoRoot)).toEqual([ROOT, SUB, GRAND, SIBLING, LOCAL])
  expect(rowOf(view.container, GRAND).textContent).toContain('electron')
  expect(rowOf(view.container, GRAND).textContent).toContain('v45.0.0')
  expect(rowOf(view.container, GRAND).querySelector('[data-repo-branch]')!.getAttribute('data-head-type')).toBe('tag')
  expect(rowOf(view.container, GRAND).dataset.repoDepth).toBe('2')

  await click(rowOf(view.container, ROOT).querySelector<HTMLButtonElement>('[data-repo-disclosure]')!)
  expect(rowsOf(view.container).map(row => row.dataset.repoRoot)).toEqual([ROOT])
  await click(rowOf(view.container, ROOT).querySelector<HTMLButtonElement>('[data-repo-disclosure]')!)
  // Re-expanding the parent preserves the child disclosure state the user set.
  expect(rowsOf(view.container).map(row => row.dataset.repoRoot)).toEqual([ROOT, SUB, GRAND, SIBLING, LOCAL])

  // No per-repository "..." menu: the only menu triggers inside rows are the
  // HEAD branch buttons.
  const menuTriggers = [
    ...sectionOf(view.container).querySelectorAll<HTMLButtonElement>('button[aria-haspopup="menu"]'),
  ]
  expect(menuTriggers.length).toBe(5)
  expect(menuTriggers.every(button => button.hasAttribute('data-repo-branch'))).toBe(true)
  const ellipsis = [
    ...sectionOf(view.container).querySelectorAll<HTMLButtonElement>('button'),
  ]
    .filter(button => /^(?:\.\.\.|…)$/.test(button.textContent?.trim() ?? '') || (button.getAttribute('aria-label') ?? '').includes(t('gitMoreActions')))
  expect(ellipsis).toEqual([])
})

it('pins the lens to the clicked repository row and marks it active with the selected icon', async () => {
  const view = await mount()
  expect(rowOf(view.container, ROOT).dataset.active).toBe('true')
  expect(rowOf(view.container, ROOT).getAttribute('aria-selected')).toBe('true')
  expect(rowOf(view.container, ROOT).querySelector('[data-selected="true"]')).not.toBeNull()
  expect(rowOf(view.container, SUB).dataset.active).toBeUndefined()

  await click(rowMain(view.container, SUB))
  expect(view.statusScopes.at(-1)?.repoRoot).toBe(SUB)
  expect(rowOf(view.container, SUB).dataset.active).toBe('true')
  expect(rowOf(view.container, SUB).querySelector('[data-selected="true"]')).not.toBeNull()
  expect(rowOf(view.container, ROOT).dataset.active).toBeUndefined()

  await click(rowMain(view.container, ROOT))
  expect(view.statusScopes.at(-1)?.repoRoot).toBe(ROOT)
  expect(rowOf(view.container, ROOT).dataset.active).toBe('true')
})

it('opens a host Menu of the child repository branches and checks out the picked branch in that repository only', async () => {
  const view = await mount()
  const updated = defaultRepositories.map(repo => repo.root === SUB
    ? {
        ...repo,
        head: {
          type: 'branch' as const,
          name: 'release',
          hash: hash('b'),
        },
      }
    : repo)
  view.repoSpy.mockResolvedValue(updated)

  await click(branchButton(view.container, SUB))
  expect(view.branchSpy).toHaveBeenCalledWith(expect.objectContaining({ repoRoot: SUB }), undefined, expect.any(AbortSignal))
  expect(view.branchScopes.at(-1)).toMatchObject({ sessionId: 'scm-repositories', cwd: ROOT, repoRoot: SUB })
  expect([
    ...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
  ].map(item => item.textContent?.trim()))
    .toEqual(['main', 'feat/nested', 'release'])
  expect(rowOf(view.container, SUB).querySelector('[data-repo-branch]')!.getAttribute('aria-expanded')).toBe('true')

  await click(menuItem('release'))
  expect(view.checkout).toHaveBeenCalledTimes(1)
  expect(view.checkout.mock.calls[0]).toEqual([
    { sessionId: 'scm-repositories', cwd: ROOT, repoRoot: SUB },
    'release',
  ])
  // The active repository was the root before and after; the refresh never
  // repinned status to the checked-out child.
  expect(view.statusScopes.at(-1)?.repoRoot).toBeUndefined()
  expect(rowOf(view.container, ROOT).dataset.active).toBe('true')
  expect(rowOf(view.container, SUB).textContent).toContain('release')
  expect(document.querySelector('[role="menuitem"]')).toBeNull()

  // Selecting the current branch closes the Menu without a checkout.
  view.branchSpy.mockImplementation(async scope => scope.repoRoot === SUB
    ? {
        current: 'release',
        names: ['main', 'feat/nested', 'release'],
      }
    : {
        current: 'main',
        names: ['main', 'dev'],
      })
  await click(branchButton(view.container, SUB))
  await click(menuItem('release'))
  expect(view.checkout).toHaveBeenCalledTimes(1)
})

it('shows loading, empty and failed branch lookups in the branch Menu', async () => {
  let resolveBranches!: (value: { current: string, names: string[] }) => void
  const pending = new Promise<{ current: string, names: string[] }>((resolve) => { resolveBranches = resolve })
  const view = await mount({
    branchFor: () => pending as never,
  })
  await act(async () => { branchButton(view.container, SUB).click() })
  await flush()
  expect(menuItem(t('loading')).disabled || menuItem(t('loading')).getAttribute('aria-disabled') === 'true').toBe(true)
  resolveBranches({ current: 'feat/nested', names: [] })
  await flush()
  expect(menuItem(t('gitBranchesUnavailable'))).toBeDefined()
  act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  view.unmount()
  document.body.innerHTML = ''

  const failed = await mount({
    branchFor: () => { throw new Error('branch lookup failed') },
  })
  await click(branchButton(failed.container, SUB))
  expect(menuItem(t('error'))).toBeDefined()
})

it('maps sync/publish actions per repository and calls them with that repoRoot', async () => {
  const view = await mount()
  // Root: upstream branch -> Sync.
  expect(rowOf(view.container, ROOT).querySelector('[data-repo-action="sync"]')).not.toBeNull()
  // Runtime: branch without upstream but with a remote -> Publish.
  expect(rowOf(view.container, SUB).querySelector('[data-repo-action="publish"]')).not.toBeNull()
  // Local: branch, no upstream and no remote -> no trailing action.
  expect(rowOf(view.container, LOCAL).querySelector('[data-repo-action]')).toBeNull()
  // Detached commit -> disabled Sync affordance (VS Code keeps the icon).
  expect(rowOf(view.container, SIBLING).querySelector<HTMLButtonElement>('[data-repo-action="sync"]')!.disabled).toBe(true)

  await click(rowOf(view.container, ROOT).querySelector<HTMLButtonElement>('[data-repo-action="sync"]')!)
  expect(view.pull.mock.calls[0]?.[0]).toEqual({ sessionId: 'scm-repositories', cwd: ROOT, repoRoot: ROOT })
  expect(view.push.mock.calls[0]?.[0]).toEqual({ sessionId: 'scm-repositories', cwd: ROOT, repoRoot: ROOT })
  expect(view.pull.mock.invocationCallOrder[0]!).toBeLessThan(view.push.mock.invocationCallOrder[0]!)

  await click(rowOf(view.container, SUB).querySelector<HTMLButtonElement>('[data-repo-action="publish"]')!)
  expect(view.publish).toHaveBeenCalledWith({ sessionId: 'scm-repositories', cwd: ROOT, repoRoot: SUB })
  expect(view.pull).toHaveBeenCalledTimes(1)
  expect(view.push).toHaveBeenCalledTimes(1)

  await click(rowOf(view.container, SUB).querySelector<HTMLButtonElement>('[data-repo-disclosure]')!)
  expect(rowOf(view.container, GRAND).querySelector<HTMLButtonElement>('[data-repo-action="publish"]')!.disabled).toBe(true)

  // A failed pull surfaces on the shared footer status line and never pushes.
  view.pull.mockRejectedValueOnce(new Error('diverged branch'))
  await click(rowOf(view.container, ROOT).querySelector<HTMLButtonElement>('[data-repo-action="sync"]')!)
  expect(view.container.textContent).toContain('diverged branch')
  expect(view.push).toHaveBeenCalledTimes(1)
})

it('falls back to snapshot repositories when the inventory route fails and still renders a single repository', async () => {
  const failed = await mount({
    repositories: Promise.reject(new Error('route offline')),
  })
  expect(rowsOf(failed.container).map(row => row.dataset.repoRoot)).toEqual(defaultRepositories.map(repo => repo.root))
  expect(rowOf(failed.container, ROOT).textContent).toContain('app')
  // Without host summaries there is no HEAD button; the row still switches.
  expect(rowOf(failed.container, SUB).querySelector('[data-repo-branch]')).toBeNull()
  await click(rowMain(failed.container, SUB))
  expect(failed.statusScopes.at(-1)?.repoRoot).toBe(SUB)
  failed.unmount()
  document.body.innerHTML = ''

  const single = await mount({
    repositories: [defaultRepositories[0]!],
    statusRepositories: [ROOT],
  })
  expect(rowsOf(single.container).map(row => row.dataset.repoRoot)).toEqual([ROOT])
  expect(rowOf(single.container, ROOT).querySelector('[data-repo-branch]')!.textContent).toContain('main')
  expect(rowOf(single.container, ROOT).querySelector('[data-repo-action="sync"]')).not.toBeNull()
})

it('does not expose the former Repository submenu in More Actions', async () => {
  const view = await mount()
  const trigger = view.container.querySelector<HTMLButtonElement>(`button[aria-label="${t('gitMoreActions')}"]`)!
  await click(trigger)
  const labels = [
    ...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
  ].map(item => item.textContent?.trim())
  expect(labels).toContain(t('pull'))
  expect(labels).toContain(t('push'))
  expect(labels).not.toContain(t('gitRepository'))
})
