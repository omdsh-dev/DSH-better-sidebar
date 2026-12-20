import type { GitStatusResult, SessionScope } from '../../src/client/shell/api.ts'
/** @vitest-environment jsdom */
import { act } from 'react-dom/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { GitLens } from '../../src/client/changes/git-lens.tsx'
import { t } from '../../src/client/locales/index.ts'
import { api } from '../../src/client/shell/api.ts'
import { invalidateGitStatus } from '../../src/client/ui/git-status.ts'
import { renderRoot, setupReactAct } from '../test-utils.ts'

setupReactAct()
afterEach(() => { vi.restoreAllMocks() })
const CWD = 'C:/repo'
/** The unstage artwork the SCM rows draw (the plugin's own inline horizontal half). */
const MINUS_GLYPH = 'M2 8H14'
/**
 * The host's own Plus, a document-sprite reference since DSH 0.2.2 (it used
 *  to be inline `<path>` artwork, so only the sprite id identifies it now).
 */
const PLUS_ICON = '#dsw-icon-plus-outline-regular'
/**
 * One action button's artwork as the DOM carries it: the host's icons are
 *  sprite references (`<use href="#dsw-icon-…">`), the plugin's minus is still
 *  inline artwork, so both shapes have to be readable.
 */
function glyphOf(button: HTMLButtonElement): string {
  const svg = button.querySelector('svg')!
  const sprite = svg.getAttribute('data-icon')
  if (sprite !== null)
    return `#${sprite}`
  return [
    ...svg.querySelectorAll('path'),
  ].map(path => path.getAttribute('d')).join(' ')
}
function tracked(): GitStatusResult {
  return {
    isRepo: true,
    branch: 'main',
    root: CWD,
    upstream: 'origin/main',
    ahead: 1,
    behind: 0,
    entries: [
      { path: 'src/partial.ts', xy: 'MD' },
      { path: 'new.ts', xy: '??' },
    ],
  }
}
async function flush(): Promise<void> { await act(async () => { await Promise.resolve() }) }
async function click(button: HTMLButtonElement): Promise<void> { await act(async () => { button.click() }) }
const input = (container: HTMLElement): HTMLTextAreaElement => container.querySelector<HTMLTextAreaElement>('[data-message-box] textarea')!
async function write(box: HTMLTextAreaElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, value)
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
async function enter(box: HTMLTextAreaElement): Promise<void> {
  await act(async () => {
    box.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    }))
  })
}
async function mount(readStatus: (scope: SessionScope) => GitStatusResult) {
  vi.spyOn(api, 'gitStatus').mockImplementation(async scope => readStatus(scope))
  vi.spyOn(api, 'gitWorktrees').mockResolvedValue([
    {
      path: CWD,
      branch: 'main',
      current: true,
      changes: 2,
    },
  ])
  vi.spyOn(api, 'gitBranch').mockResolvedValue({
    current: 'main',
    names: ['main', 'feature'],
  })
  vi.spyOn(api, 'gitCommitModel').mockResolvedValue({ pinned: false })
  vi.spyOn(api, 'gitGraph').mockResolvedValue({
    isRepo: true,
    root: CWD,
    entries: [
      {
        hash: 'abc1234',
        hashFull: 'a'.repeat(40),
        parents: [],
        subject: 'Initial',
        author: 'Ada',
        date: '2026-10-13',
        refs: ['HEAD', 'main'],
        message: 'Initial\n',
      },
    ],
    branches: [
      {
        ref: 'refs/heads/main',
        name: 'main',
        hashFull: 'a'.repeat(40),
      },
    ],
    authors: [
      { name: 'Author', email: 'author@example.test' },
    ],
    hasMore: false,
    snapshot: 'one',
  })
  const render = (sessionId: string) => (
    <GitLens
      scope={{ sessionId, cwd: CWD }}
      visible
      selectedRef={null}
      onOpenFile={() => {}}
      onPreview={() => {}}
    />
  )
  const view = renderRoot(render('scm-A'))
  await flush()
  await flush()
  return {
    ...view,
    switchTo: async (session: string) => { view.rerender(render(session)); await flush(); await flush() },
  }
}

it('offers initialization only for a non-repository and refreshes after success', async () => {
  let initialized = false
  const init = vi.spyOn(api, 'gitInit').mockImplementation(async () => {
    initialized = true
    return { ok: true }
  })
  const view = await mount(() => initialized
    ? tracked()
    : { isRepo: false, entries: [] })
  try {
    const button = () => [
      ...view.container.querySelectorAll('button'),
    ].find(el => el.textContent === t('initRepo'))
    expect(init).not.toHaveBeenCalled()
    expect(button()).toBeDefined()
    await click(button()!)
    await flush()
    expect(init).toHaveBeenCalledWith({ sessionId: 'scm-A', cwd: CWD })
    expect(button()).toBeUndefined()
    expect(view.container.querySelector('[data-git-footer]')).not.toBeNull()
  }
  finally {
    view.unmount()
  }
})

it('orders distinct conflict/index/worktree groups, folds independently, and keeps the footer', async () => {
  const snapshot = {
    ...tracked(),
    operation: 'merge' as const,
    entries: [
      ...tracked().entries,
      { path: 'conflict.ts', xy: 'UU' },
    ],
  }
  const view = await mount(() => snapshot)
  const stage = vi.spyOn(api, 'gitStage').mockResolvedValue({ ok: true })
  try {
    const { container } = view
    expect([
      ...container.querySelectorAll<HTMLElement>('[data-group]'),
    ].map(el => el.dataset.group)).toEqual(['merge', 'staged', 'unstaged'])
    expect([
      ...container.querySelectorAll('[data-group] h3 [data-count]'),
    ].map(el => el.textContent)).toEqual(['1', '1', '2'])
    expect(container.querySelector('[data-group="staged"] [data-path="src/partial.ts"] [data-tone]')!.textContent).toBe('M')
    expect(container.querySelector('[data-group="unstaged"] [data-path="src/partial.ts"] [data-tone]')!.textContent).toBe('D')
    const group = (name: string): HTMLElement => container.querySelector<HTMLElement>(`[data-group="${name}"]`)!
    const disclosure = (name: string): HTMLButtonElement => group(name).querySelector<HTMLButtonElement>('h3 > button[aria-expanded]')!
    for (const [name, count] of [
      ['merge', '1'],
      ['staged', '1'],
      ['unstaged', '2'],
    ] as const) {
      expect(group(name).querySelector('[data-count]')!.getAttribute('data-count')).toBe(count)
      expect(disclosure(name).textContent).toContain(count)
    }
    await click(disclosure('staged'))
    expect(disclosure('staged').getAttribute('aria-expanded')).toBe('false')
    expect(group('staged').querySelector('[data-path]')).toBeNull()
    expect(group('staged').querySelector('[data-count]')!.getAttribute('data-count')).toBe('1')
    expect(group('unstaged').querySelector('[data-path="src/partial.ts"]')).not.toBeNull()
    await click(disclosure('unstaged'))
    expect(disclosure('unstaged').getAttribute('aria-expanded')).toBe('false')
    expect(group('unstaged').querySelector('[data-path]')).toBeNull()
    expect(group('merge').querySelector('[data-path="conflict.ts"]')).not.toBeNull()
    await click(disclosure('staged'))
    expect(disclosure('staged').getAttribute('aria-expanded')).toBe('true')
    expect(group('staged').querySelector('[data-path="src/partial.ts"]')).not.toBeNull()
    expect(disclosure('unstaged').getAttribute('aria-expanded')).toBe('false')
    await click(disclosure('unstaged'))
    expect(disclosure('unstaged').getAttribute('aria-expanded')).toBe('true')
    const footer = container.querySelector('[data-git-footer]')!
    expect(footer.textContent).toContain('main*+!')
    expect(container.querySelector('[data-git-scroll]')!.contains(footer)).toBe(false)
    const changes = container.querySelector<HTMLButtonElement>('[data-scm-section="changes"] button[aria-expanded]')!
    const graph = container.querySelector<HTMLButtonElement>('[data-scm-section="graph"] button[aria-expanded]')!
    await write(input(container), 'kept draft')
    await click(changes)
    expect(input(container)).toBeNull()
    expect(container.querySelector('[data-graph-commit]')).not.toBeNull()
    await click(graph)
    expect(container.querySelector('[data-graph-commit]')).toBeNull()
    expect(footer.querySelector('button[aria-haspopup="menu"]')).not.toBeNull()
    await click(changes)
    expect(input(container).value).toBe('kept draft')
    await click(container.querySelector<HTMLButtonElement>(`[data-group="unstaged"] button[aria-label="${t('stageAll')}"]`)!)
    expect(stage.mock.calls.map(call => call[1])).toEqual(['src/partial.ts', 'new.ts'])
    expect(changes.getAttribute('aria-expanded')).toBe('true')
    expect(disclosure('unstaged').getAttribute('aria-expanded')).toBe('true')
    expect(group('unstaged').querySelector('[data-path="src/partial.ts"]')).not.toBeNull()
  }
  finally { view.unmount() }
})

it('keeps directory/all actions inside their group, including Merge directory folding', async () => {
  const snapshot = {
    ...tracked(),
    entries: [
      { path: 'src/conflict.ts', xy: 'UU' },
      { path: 'src/partial.ts', xy: 'MM' },
      { path: 'new.ts', xy: '??' },
    ],
  }
  const stage = vi.spyOn(api, 'gitStage').mockResolvedValue({ ok: true })
  const unstage = vi.spyOn(api, 'gitUnstage').mockResolvedValue({ ok: true })
  const view = await mount(() => snapshot)
  const group = (name: string): HTMLElement => view.container.querySelector<HTMLElement>(`[data-group="${name}"]`)!
  const dir = (name: string): HTMLButtonElement => group(name).querySelector<HTMLButtonElement>('[data-dir="src"]')!
  const dirAction = (name: string): HTMLButtonElement => dir(name).parentElement!.querySelector<HTMLButtonElement>(`button[aria-label="${t('stageAll')}"]`)!
  try {
    const rows = [
      ...view.container.querySelectorAll('[data-row]'),
    ]
    expect(rows).toHaveLength(7)
    for (const directory of view.container.querySelectorAll('[data-dir]')) expect(directory.closest('[data-row]')!.querySelector('[data-count]')).toBeNull()
    for (const row of rows) {
      // The trailing action is the LAST direct button: an unstaged tracked
      // file — and the unstaged folder row whose subtree holds one — carries a
      // discard button to its left (#1371, #1443); every other row only the
      // one stage action.
      const buttons = [
        ...row.querySelectorAll<HTMLButtonElement>(':scope > button[aria-label]'),
      ]
      const action = buttons.at(-1)!
      expect(row.lastElementChild).toBe(action)
      const discard = row.querySelector<HTMLButtonElement>(`:scope > button[aria-label="${t('discard')}"]`)
      const discardable = row.closest('[data-group]')!.getAttribute('data-group') === 'unstaged'
        && (row.getAttribute('data-row') === 'src/partial.ts' || row.getAttribute('data-row') === 'src')
      expect(discard === null).toBe(!discardable)
      if (discardable) {
        const isFolder = row.querySelector('button[data-dir]') !== null
        expect(buttons.map(button => button.getAttribute('aria-label')))
          .toEqual([
            t('discard'),
            t(isFolder ? 'stageAll' : 'stage'),
          ])
      }
      else {
        expect(buttons).toHaveLength(1)
      }
      expect(action.querySelector('svg')!.getAttribute('width')).toBe('12')
      expect(action.querySelector('svg')!.getAttribute('height')).toBe('12')
      // Staging and unstaging must not share artwork: a staged row's action
      // unstages (the plugin's minus), every other row's stages (the host's
      // Plus sprite).
      const stagedRow = row.closest('[data-group]')!.getAttribute('data-group') === 'staged'
      expect(glyphOf(action)).toBe(stagedRow ? MINUS_GLYPH : PLUS_ICON)
    }
    for (const name of ['merge', 'staged', 'unstaged']) {
      const headerButtons = [
        ...group(name).firstElementChild!.firstElementChild!.querySelectorAll<HTMLButtonElement>('button[aria-label]'),
      ]
      expect(headerButtons.map(button => button.getAttribute('aria-label'))).toEqual(
        name === 'unstaged'
          ? [
              t('discardAll'),
              t('stageAll'),
            ]
          : [
              t(name === 'staged'
                ? 'unstageAll'
                : 'stageAll'),
            ],
      )
      const headerAction = headerButtons.at(-1)!
      expect(headerAction.querySelector('svg')!.getAttribute('width')).toBe('12')
      expect(headerAction.querySelector('svg')!.getAttribute('height')).toBe('12')
      expect(glyphOf(headerAction)).toBe(name === 'staged'
        ? MINUS_GLYPH
        : PLUS_ICON)
    }
    await click(dir('merge'))
    expect(dir('merge').getAttribute('aria-expanded')).toBe('false')
    expect(group('merge').querySelector('[data-path="src/conflict.ts"]')).toBeNull()
    expect(group('unstaged').querySelector('[data-path="src/partial.ts"]')).not.toBeNull()
    await click(dirAction('unstaged'))
    expect(stage.mock.calls.map(call => call[1])).toEqual(['src/partial.ts'])
    expect(dir('unstaged').getAttribute('aria-expanded')).toBe('true')
    expect(group('unstaged').querySelector('[data-path="src/partial.ts"]')).not.toBeNull()
    await click(dirAction('merge'))
    expect(stage.mock.calls.map(call => call[1])).toEqual(['src/partial.ts', 'src/conflict.ts'])
    expect(dir('merge').getAttribute('aria-expanded')).toBe('false')
    expect(group('merge').querySelector('[data-path="src/conflict.ts"]')).toBeNull()
    await click(group('staged').querySelector<HTMLButtonElement>(`button[aria-label="${t('unstageAll')}"]`)!)
    expect(unstage.mock.calls.map(call => call[1])).toEqual(['src/partial.ts'])
    expect(group('staged').querySelector('button[aria-expanded]')!.getAttribute('aria-expanded')).toBe('true')
    expect(dir('staged').getAttribute('aria-expanded')).toBe('true')
    expect(group('staged').querySelector('[data-path="src/partial.ts"]')).not.toBeNull()
    await click(group('staged').querySelector<HTMLButtonElement>(`[data-row="src/partial.ts"] > button[aria-label="${t('unstage')}"]`)!)
    expect(unstage.mock.calls.map(call => call[1])).toEqual(['src/partial.ts', 'src/partial.ts'])
    expect(dir('staged').getAttribute('aria-expanded')).toBe('true')
    expect(group('staged').querySelector('button[aria-expanded]')!.getAttribute('aria-expanded')).toBe('true')
  }
  finally { view.unmount() }
})

it('puts discard to the LEFT of stage on an unstaged row, behind one confirmation', async () => {
  // #1371: the row's actions are the Source Control pair — discard on the left,
  // stage on the right — and the destructive half asks first, because the
  // worktree write is not recoverable. Untracked and unmerged paths get no
  // discard at all: the backend restores from the INDEX, and neither has an
  // index entry to restore.
  const snapshot = () => ({
    ...tracked(),
    entries: [
      { path: 'src/partial.ts', xy: 'MD' },
      { path: 'new.ts', xy: '??' },
      { path: 'conflict.ts', xy: 'UU' },
    ],
  })
  const discard = vi.spyOn(api, 'gitDiscard').mockResolvedValue({ ok: true })
  const stage = vi.spyOn(api, 'gitStage').mockResolvedValue({ ok: true })
  const view = await mount(snapshot)
  const row = (group: string, path: string): HTMLElement =>
    view.container.querySelector<HTMLElement>(`[data-group="${group}"] [data-row="${path}"]`)!
  const actions = (group: string, path: string): HTMLButtonElement[] =>
    [
      ...row(group, path).querySelectorAll<HTMLButtonElement>(':scope > button[aria-label]'),
    ]
  const dialog = (): HTMLElement | null => document.querySelector('[role="dialog"]')
  const dialogButton = (label: string): HTMLButtonElement =>
    [
      ...dialog()!.querySelectorAll('button'),
    ].find(button => button.textContent === label)!
  try {
    // DOM order IS the visual order: discard first, then stage. The buttons are
    // addressed by their action attribute and accessible name, never by the
    // artwork inside them: the glyph is decoration the icon set may redraw, so
    // pinning its path would turn any icon update into a false failure.
    const pair = actions('unstaged', 'src/partial.ts')
    expect(pair.map(button => button.getAttribute('data-action'))).toEqual(['discard', 'stage'])
    expect(pair.map(button => button.getAttribute('aria-label'))).toEqual([
      t('discard'),
      t('stage'),
    ])
    // A glyph alone says nothing to a screen reader (or to a hover): the name and
    // the title both carry the action.
    expect(pair[0]!.getAttribute('title')).toBe(t('discard'))
    expect(pair[0]!.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')
    // The stage side keeps its own artwork: adding a neighbour never re-labels it.
    expect(glyphOf(pair[1]!)).toBe(PLUS_ICON)

    // No discard where there is nothing to restore from the index.
    expect(actions('unstaged', 'new.ts').map(button => button.getAttribute('aria-label'))).toEqual([
      t('stage'),
    ])
    expect(actions('merge', 'conflict.ts').map(button => button.getAttribute('aria-label'))).toEqual([
      t('stage'),
    ])
    expect(actions('staged', 'src/partial.ts').map(button => button.getAttribute('aria-label'))).toEqual([
      t('unstage'),
    ])

    // One click asks; nothing is written yet.
    await click(actions('unstaged', 'src/partial.ts')[0]!)
    expect(discard).not.toHaveBeenCalled()
    expect(dialog()!.textContent).toContain(t('discardTitle'))
    expect(dialog()!.textContent).toContain('src/partial.ts')
    // Cancel keeps the file.
    await click(dialogButton(t('cancel')))
    expect(discard).not.toHaveBeenCalled()
    expect(dialog()).toBeNull()

    // Confirm runs the WORKTREE-ONLY discard of that path — no stage/unstage
    // call rides along, so a partly staged file keeps its staged half.
    await click(actions('unstaged', 'src/partial.ts')[0]!)
    await click(dialogButton(t('discard')))
    await flush()
    await flush()
    expect(discard).toHaveBeenCalledExactlyOnceWith({ sessionId: 'scm-A', cwd: CWD }, 'src/partial.ts', CWD)
    expect(stage).not.toHaveBeenCalled()
  }
  finally { view.unmount() }
})

it('discards only the tracked worktree changes under one unstaged folder row, after confirming', async () => {
  // #1443: the folder row carries the same discard/stage pair as a file row.
  // Its discard action covers every discardable leaf beneath that folder only
  // — never a sibling folder, an untracked leaf, or the staged/merge groups.
  const snapshot = () => ({
    ...tracked(),
    entries: [
      { path: 'src/app/one.ts', xy: 'MD' },
      { path: 'src/app/two.ts', xy: ' M' },
      { path: 'src/app/new.ts', xy: '??' },
      { path: 'src/other/three.ts', xy: ' M' },
      { path: 'src/conflict.ts', xy: 'UU' },
      { path: 'staged-only.ts', xy: 'A ' },
      { path: 'untracked-dir/fresh.ts', xy: '??' },
    ],
  })
  const discard = vi.spyOn(api, 'gitDiscard').mockResolvedValue({ ok: true })
  const stage = vi.spyOn(api, 'gitStage').mockResolvedValue({ ok: true })
  const view = await mount(snapshot)
  const row = (group: string, path: string): HTMLElement =>
    view.container.querySelector<HTMLElement>(`[data-group="${group}"] [data-row="${path}"]`)!
  const labels = (group: string, path: string): (string | null)[] =>
    [
      ...row(group, path).querySelectorAll<HTMLButtonElement>(':scope > button[aria-label]'),
    ]
      .map(button => button.getAttribute('aria-label'))
  const dialog = (): HTMLElement | null => document.querySelector('[role="dialog"]')
  const dialogButton = (label: string): HTMLButtonElement =>
    [
      ...dialog()!.querySelectorAll('button'),
    ].find(button => button.textContent === label)!
  try {
    // Only the unstaged group's folder rows with a discardable leaf get the
    // pair. A folder holding only untracked files, a staged folder and a merge
    // folder keep their single stage/unstage action.
    expect(labels('unstaged', 'src/app')).toEqual([
      t('discard'),
      t('stageAll'),
    ])
    expect(labels('unstaged', 'src')).toEqual([
      t('discard'),
      t('stageAll'),
    ])
    expect(labels('unstaged', 'src/other')).toEqual([
      t('discard'),
      t('stageAll'),
    ])
    expect(labels('unstaged', 'untracked-dir')).toEqual([
      t('stageAll'),
    ])
    expect(labels('staged', 'src/app')).toEqual([
      t('unstageAll'),
    ])
    expect(labels('merge', 'src')).toEqual([
      t('stageAll'),
    ])

    await click(row('unstaged', 'src/app').querySelector<HTMLButtonElement>(`:scope > button[aria-label="${t('discard')}"]`)!)
    expect(discard).not.toHaveBeenCalled()
    expect(dialog()!.textContent).toContain(t('discardTitle'))
    expect(dialog()!.textContent).toContain(t('discardFolderDesc', { path: 'src/app', count: 2 }))
    await click(dialogButton(t('cancel')))
    expect(discard).not.toHaveBeenCalled()
    expect(dialog()).toBeNull()

    // The folder action is a sibling of the disclosure button: clicking it
    // never folds the folder.
    await click(row('unstaged', 'src/app').querySelector<HTMLButtonElement>(`:scope > button[aria-label="${t('discard')}"]`)!)
    expect(row('unstaged', 'src/app').querySelector('button[aria-expanded]')!.getAttribute('aria-expanded')).toBe('true')
    await click(dialogButton(t('discard')))
    await flush()
    await flush()
    expect(discard.mock.calls.map(call => call[1])).toEqual(['src/app/one.ts', 'src/app/two.ts'])
    for (const call of discard.mock.calls) {
      expect(call[0]).toEqual({ sessionId: 'scm-A', cwd: CWD })
      expect(call[2]).toBe(CWD)
    }
    expect(stage).not.toHaveBeenCalled()
  }
  finally { view.unmount() }
})

it('discards every discardable unstaged change from the group header, after confirming', async () => {
  // #1443: the expanded changes group's header gets a discard-all action left
  // of stage-all. It covers exactly the rows that offer a per-file discard:
  // tracked, non-conflict worktree changes — not untracked files, staged-only
  // entries, conflicts, or anything outside the unstaged group.
  const snapshot = () => ({
    ...tracked(),
    entries: [
      { path: 'src/a.ts', xy: ' M' },
      { path: 'src/b.ts', xy: 'MD' },
      { path: 'docs/c.md', xy: 'D ' },
      { path: 'new.ts', xy: '??' },
      { path: 'conflict.ts', xy: 'UU' },
      { path: 'staged-only.ts', xy: 'A ' },
    ],
  })
  const discard = vi.spyOn(api, 'gitDiscard').mockResolvedValue({ ok: true })
  const stage = vi.spyOn(api, 'gitStage').mockResolvedValue({ ok: true })
  const view = await mount(snapshot)
  const group = (name: string): HTMLElement => view.container.querySelector<HTMLElement>(`[data-group="${name}"]`)!
  const headerButtons = (name: string): HTMLButtonElement[] =>
    [
      ...group(name).firstElementChild!.firstElementChild!.querySelectorAll<HTMLButtonElement>('button[aria-label]'),
    ]
  const dialog = (): HTMLElement | null => document.querySelector('[role="dialog"]')
  const dialogButton = (label: string): HTMLButtonElement =>
    [
      ...dialog()!.querySelectorAll('button'),
    ].find(button => button.textContent === label)!
  try {
    // Header actions come in Source Control order: discard-all, then stage-all.
    expect(headerButtons('unstaged').map(button => button.getAttribute('aria-label'))).toEqual([
      t('discardAll'),
      t('stageAll'),
    ])
    expect(headerButtons('unstaged')[0]!.getAttribute('data-action')).toBe('discard-all')
    expect(headerButtons('unstaged')[0]!.getAttribute('title')).toBe(t('discardAll'))
    expect(headerButtons('staged').map(button => button.getAttribute('aria-label'))).toEqual([
      t('unstageAll'),
    ])
    expect(headerButtons('merge').map(button => button.getAttribute('aria-label'))).toEqual([
      t('stageAll'),
    ])

    await click(headerButtons('unstaged')[0]!)
    expect(discard).not.toHaveBeenCalled()
    expect(dialog()!.textContent).toContain(t('discardTitle'))
    expect(dialog()!.textContent).toContain(t('discardAllDesc', { count: 2 }))
    expect(dialogButton(t('discardAll')).textContent).toBe(t('discardAll'))
    await click(dialogButton(t('cancel')))
    expect(discard).not.toHaveBeenCalled()
    expect(dialog()).toBeNull()

    await click(headerButtons('unstaged')[0]!)
    await click(dialogButton(t('discardAll')))
    await flush()
    await flush()
    expect(discard.mock.calls.map(call => call[1])).toEqual(['src/a.ts', 'src/b.ts'])
    for (const call of discard.mock.calls) {
      expect(call[0]).toEqual({ sessionId: 'scm-A', cwd: CWD })
      expect(call[2]).toBe(CWD)
    }
    expect(stage).not.toHaveBeenCalled()
  }
  finally { view.unmount() }
})

it('offers no discard-all action when the unstaged group has nothing discardable', async () => {
  const discard = vi.spyOn(api, 'gitDiscard').mockResolvedValue({ ok: true })
  const view = await mount(() => ({
    ...tracked(),
    entries: [
      { path: 'new.ts', xy: '??' },
      { path: 'conflict.ts', xy: 'UU' },
    ],
  }))
  const group = (name: string): HTMLElement => view.container.querySelector<HTMLElement>(`[data-group="${name}"]`)!
  try {
    expect([
      ...group('unstaged').firstElementChild!.firstElementChild!.querySelectorAll<HTMLButtonElement>('button[aria-label]'),
    ]
      .map(button => button.getAttribute('aria-label'))).toEqual([
      t('stageAll'),
    ])
    expect(group('unstaged').querySelector(`button[aria-label="${t('discardAll')}"]`)).toBeNull()
    expect(group('unstaged').querySelector(`button[aria-label="${t('discard')}"]`)).toBeNull()
    expect(discard).not.toHaveBeenCalled()
  }
  finally { view.unmount() }
})

it('does not erase a newer draft when an old commit finishes after a scope round trip', async () => {
  let done!: (value: { ok: true }) => void
  vi.spyOn(api, 'gitCommit').mockReturnValueOnce(new Promise((resolve) => { done = resolve }))
  const view = await mount(() => tracked())
  try {
    await write(input(view.container), 'old A')
    await enter(input(view.container))
    await view.switchTo('scm-B')
    await view.switchTo('scm-A')
    await write(input(view.container), 'new A')
    await act(async () => { done({ ok: true }); await Promise.resolve() })
    expect(input(view.container).value).toBe('new A')
  }
  finally { view.unmount() }
})

it('applies the same commit guard to keyboard and button, without auto-staging', async () => {
  let snapshot = {
    ...tracked(),
    entries: [
      { path: 'new.ts', xy: '??' },
    ],
  }
  const commit = vi.spyOn(api, 'gitCommit').mockResolvedValue({ ok: true })
  const stage = vi.spyOn(api, 'gitStage').mockResolvedValue({ ok: true })
  const view = await mount(() => snapshot)
  const refresh = async () => { await act(async () => { invalidateGitStatus('scm-A') }); await flush() }
  try {
    await write(input(view.container), 'feat: multiline\n\nbody')
    await enter(input(view.container))
    expect(commit).not.toHaveBeenCalled()
    snapshot = {
      ...tracked(),
      entries: [
        { path: 'ready.ts', xy: 'M ' },
        { path: 'conflict.ts', xy: 'UU' },
      ],
    }
    await refresh()
    await enter(input(view.container))
    expect(commit).not.toHaveBeenCalled()
    snapshot = {
      ...tracked(),
      entries: [
        { path: 'ready.ts', xy: 'M ' },
      ],
    }
    await refresh()
    await write(input(view.container), '  ')
    await enter(input(view.container))
    expect(commit).not.toHaveBeenCalled()
    await write(input(view.container), 'feat: multiline\n\nbody')
    await enter(input(view.container))
    expect(commit).toHaveBeenCalledExactlyOnceWith({ sessionId: 'scm-A', cwd: CWD }, 'feat: multiline\n\nbody', CWD)
    expect(stage).not.toHaveBeenCalled()
  }
  finally { view.unmount() }
})

it('isolates late generation, failure and busy state across scopes, while preserving drafts', async () => {
  let resolveA!: (value: { message: string, provider: string, model: string }) => void
  let resolveB!: (value: { message: string, provider: string, model: string }) => void
  const suggest = vi.spyOn(api, 'gitSuggestMessage')
    .mockReturnValueOnce(new Promise((resolve) => { resolveA = resolve }))
    .mockReturnValueOnce(new Promise((resolve) => { resolveB = resolve }))
    .mockRejectedValueOnce(new Error('temporary outage'))
    .mockResolvedValueOnce({ message: 'retry draft', provider: 'test', model: 'test' })
  const commit = vi.spyOn(api, 'gitCommit').mockResolvedValue({ ok: true })
  const view = await mount(() => tracked())
  const generate = (): HTMLButtonElement => view.container.querySelector<HTMLButtonElement>('button[aria-label^="Generate commit message"]')!
  try {
    await write(input(view.container), 'A draft')
    await click(generate())
    expect(input(view.container).disabled).toBe(true)
    await view.switchTo('scm-B')
    expect(input(view.container).disabled).toBe(false)
    await write(input(view.container), 'B draft')
    await click(generate())
    await act(async () => { resolveA({ message: 'late A', provider: 'test', model: 'test' }); await Promise.resolve() })
    expect(input(view.container).value).toBe('B draft')
    expect(input(view.container).disabled).toBe(true)
    await act(async () => { resolveB({ message: 'generated B', provider: 'test', model: 'test' }); await Promise.resolve() })
    expect(input(view.container).value).toBe('generated B')
    expect(commit).not.toHaveBeenCalled()
    await view.switchTo('scm-A')
    expect(input(view.container).value).toBe('A draft')
    await click(generate())
    expect(view.container.textContent).toContain('temporary outage')
    await click(generate())
    expect(input(view.container).value).toBe('retry draft')
    expect(view.container.textContent).not.toContain('temporary outage')
    expect(suggest).toHaveBeenCalledTimes(4)
  }
  finally { view.unmount() }
})

it('shows genuine upstream counts, syncs Pull then Push, and never pushes after a failed Pull', async () => {
  let snapshot = tracked()
  const order: string[] = []
  const pull = vi.spyOn(api, 'gitPull').mockImplementation(async () => { order.push('pull'); return { ok: true } })
  const push = vi.spyOn(api, 'gitPush').mockImplementation(async () => { order.push('push'); return { ok: true } })
  const view = await mount(() => snapshot)
  const sync = (): HTMLButtonElement => view.container.querySelector<HTMLButtonElement>(`[data-git-footer] button[aria-label^="${t('gitSync')}"]`)!
  try {
    expect(sync().textContent).toContain('0↓ 1↑')
    expect(sync().title).toContain('origin/main')
    await click(sync())
    expect(order).toEqual(['pull', 'push'])
    pull.mockRejectedValueOnce(new Error('diverged'))
    await click(sync())
    expect(push).toHaveBeenCalledTimes(1)
    expect(view.container.textContent).toContain('diverged')
    snapshot = {
      ...tracked(),
      ahead: 2,
      behind: 3,
    }
    await act(async () => { invalidateGitStatus('scm-A') }); await flush()
    expect(sync().textContent).toContain('3↓ 2↑')
    const statusCalls = vi.mocked(api.gitStatus).mock.calls.length
    push.mockRejectedValueOnce(new Error('push denied'))
    await click(sync())
    expect(view.container.textContent).toContain('push denied')
    expect(vi.mocked(api.gitStatus).mock.calls.length).toBeGreaterThan(statusCalls)
    snapshot = {
      ...tracked(),
      upstream: undefined,
      ahead: undefined,
      behind: undefined,
    }
    await act(async () => { invalidateGitStatus('scm-A') }); await flush()
    expect(view.container.querySelector<HTMLButtonElement>('[data-git-footer] button[aria-label="No upstream"]')!.disabled).toBe(true)
    snapshot = { ...snapshot, branch: '', detached: true }
    await act(async () => { invalidateGitStatus('scm-A') }); await flush()
    expect(view.container.querySelector<HTMLButtonElement>('[data-git-footer] button[aria-label="Detached HEAD"]')!.disabled).toBe(true)
  }
  finally { view.unmount() }
})

it('checks out a plain branch and refreshes placeholder, resources, graph and footer together', async () => {
  let snapshot = tracked()
  const checkout = vi.spyOn(api, 'gitCheckout').mockImplementation(async (_scope, branch) => {
    snapshot = {
      ...tracked(),
      branch,
      entries: [],
      ahead: 0,
      behind: 2,
      upstream: 'origin/feature',
    }
    return { ok: true }
  })
  const view = await mount(() => snapshot)
  try {
    expect(input(view.container).placeholder).toBe('Message (Ctrl+Enter to commit on "main")')
    const graphCalls = vi.mocked(api.gitGraph).mock.calls.length
    await click(view.container.querySelector<HTMLButtonElement>('[data-git-footer] button[aria-haspopup="menu"]')!)
    const feature = [
      ...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ].find(button => button.textContent === 'feature')!
    await click(feature)
    await flush()
    expect(checkout).toHaveBeenCalledExactlyOnceWith({ sessionId: 'scm-A', cwd: CWD }, 'feature', CWD)
    expect(input(view.container).placeholder).toBe('Message (Ctrl+Enter to commit on "feature")')
    expect(view.container.querySelectorAll('[data-group]')).toHaveLength(0)
    expect(view.container.querySelector('[data-git-footer]')!.textContent).toContain('2↓ 0↑')
    expect(vi.mocked(api.gitGraph).mock.calls.length).toBeGreaterThan(graphCalls)
  }
  finally { view.unmount() }
})

it('stacks Changes and Graph behind one draggable sash and drops it when a section folds', async () => {
  const view = await mount(() => tracked())
  try {
    const { container } = view
    const separators = (): HTMLElement[] => [
      ...container.querySelectorAll<HTMLElement>('[role="separator"]'),
    ]
    expect(separators()).toHaveLength(1)
    const sash = separators()[0]!
    expect(sash.getAttribute('aria-orientation')).toBe('horizontal')
    const [topId, bottomId] = sash.getAttribute('aria-controls')!.split(' ')
    const top = document.getElementById(topId!)!
    const bottom = document.getElementById(bottomId!)!
    expect(top.contains(container.querySelector('[data-scm-section="changes"]'))).toBe(true)
    expect(bottom.contains(container.querySelector('[data-scm-section="graph"]'))).toBe(true)
    const grow = (el: HTMLElement): number => Number.parseFloat(el.style.flexGrow)
    const before = grow(top)
    act(() => { sash.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })) })
    // The sash hands the next slice of the pair to the pane below it.
    expect(grow(top)).toBeGreaterThan(before)
    expect(grow(bottom)).toBeLessThan(grow(top))
    // One open section leaves nothing to divide: the sash goes away with it.
    const graph = container.querySelector<HTMLButtonElement>('[data-scm-section="graph"] button[aria-expanded]')!
    await click(graph)
    expect(separators()).toHaveLength(0)
  }
  finally { view.unmount() }
})
