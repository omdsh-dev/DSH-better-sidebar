import type { Root } from 'react-dom/client'
import type { GitGraphEntry, GitStatusEntry, GitStatusResult, GitWorktree } from '../../src/client/shell/api.ts'
import type { SidebarTab } from '../../src/client/shell/state.ts'
import type { Context } from '../../src/shared/context-types.ts'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act, Simulate } from 'react-dom/test-utils'
/**
 * The unified changes tab shell: the 36px header's lens switcher swaps the
 * Git lens for the session lens, a Git-lens file row opens the shared preview
 * pane (loaded through the mocked git API, rendered by the shared DiffFiles
 * stack), and the session ops ride the mocked `changes.ops` poll — the event
 * poll, the op fold and the badge cache all live in the tab. The Git Graph's
 * commit selection turns that SAME pane into the tabbed bottom region (the
 * `details` card + the diff), which the last describe covers.
 *
 * The copy assertions below pin the zh strings (the test environment's
 * navigator may be a real Node one with an en locale), so a bare substring
 * check cannot accidentally pass on a different message.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChangesTab, CommitDetailsBody, opCountOf } from '../../src/client/changes/changes-tab.tsx'
import { t } from '../../src/client/locales/index.ts'
import { api } from '../../src/client/shell/api.ts'
import { createSidebarStore } from '../../src/client/shell/state.ts'

import { setupReactAct } from '../test-utils.ts'

setupReactAct()

const MAIN = 'C:/repo/main'

/** The unstage artwork the SCM rows draw (the horizontal half of the host's Plus). */
const MINUS_GLYPH = 'M2 8H14'
/**
 * The host's own Plus, a document-sprite reference since DSH 0.2.2 (it used
 *  to be inline `<path>` artwork, so only the sprite id identifies it now).
 */
const PLUS_ICON = '#dsw-icon-plus-outline-regular'

/** One synthetic tool/call + tool/result pair (write of one file). */
function writeEvents(seq: number, path: string): Array<{ type: string, seq: number, time: number, data: Record<string, unknown> }> {
  return [
    {
      type: 'tool/call',
      seq,
      time: seq,
      data: {
        name: 'write',
        callId: `w${seq}`,
        arguments: JSON.stringify({ file_path: path, content: 'body' }),
      },
    },
    {
      type: 'tool/result',
      seq: seq + 1,
      time: seq + 1,
      data: {
        message: {
          source: { kind: 'tool', callId: `w${seq}` },
          content: [
            { type: 'text', text: 'ok' },
          ],
        },
      },
    },
  ]
}

function fakeContext(): Context {
  return {
    get: () => undefined,
  } as unknown as Context
}

function mount(root: Root, tab: SidebarTab = { id: 'git', type: 'git', title: 'Changes' }, ctx: Context = fakeContext()): void {
  act(() => {
    root.render(createElement(ChangesTab, {
      ctx,
      store: createSidebarStore(),
      scope: { sessionId: 'session', cwd: MAIN },
      tab,
      visible: true,
      onOpenFile: () => {},
      onOpenDiff: () => {},
    }))
  })
}

/**
 * A tab context whose `betterSidebar.updateTab` is observable: the pane tab
 *  choice is persisted through it, exactly like `lens` / `previewH`.
 */
function metaContext(updateTab: (id: string, patch: unknown, sessionId?: string) => void): Context {
  return {
    get: (name: string) => (name === 'betterSidebar'
      ? { updateTab }
      : undefined),
  } as unknown as Context
}

function mockGit(entries: GitStatusEntry[]): void {
  vi.spyOn(api, 'gitWorktrees').mockResolvedValue([
    {
      path: MAIN,
      branch: 'main',
      current: true,
      changes: entries.length,
    },
  ] as GitWorktree[])
  vi.spyOn(api, 'gitStatus').mockResolvedValue({
    isRepo: true,
    branch: 'main',
    entries,
  } as GitStatusResult)
  vi.spyOn(api, 'gitBranch').mockResolvedValue({
    current: 'main',
    names: ['main'],
  })
  vi.spyOn(api, 'gitLog').mockResolvedValue([])
}

/** One lens tab rendered by the header's underline strip. */
function lensTab(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [
    ...container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  ]
    .find(tab => tab.textContent === label)
}

async function flushEffects(): Promise<void> {
  await act(async () => { await Promise.resolve() })
  await act(async () => { await Promise.resolve() })
}

// ── The Git Graph fixtures driving the tabbed bottom region ───────────────
/**
 * A real 40-char SHA-1: the details card's chip renders the full hash while
 *  the row and the commit badge carry 7 chars, so the length itself is the
 *  evidence the card is the one on screen.
 */
const GRAPH_HASH = 'a1'.repeat(20)
const GRAPH_SUBJECT = 'graph commit subject'
const GRAPH_MESSAGE = 'graph commit subject\n\n## Retry loop\n\n- bullet'
const COMMIT_DIFF = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1 +1 @@',
  '-old line',
  '+graph-only-diff-line',
  'diff --git a/docs/b.md b/docs/b.md',
  '--- a/docs/b.md',
  '+++ b/docs/b.md',
  '@@ -1,1 +1,2 @@',
  ' kept',
  '+doc-only-line',
  '',
].join('\n')
/** What `git show <hash>:<path>` answers for the mocked commit. */
const COMMIT_FILE_BODY = 'graph commit file body\nsecond line'
/**
 * The child repository a container workspace previews (the session cwd is the
 *  aggregate repo; commits live in the child).
 */
const CHILD = 'C:/repo/main/child'
/** A commit that only DELETES a file: the content view reads the parent. */
const DELETED_DIFF = [
  'diff --git a/src/gone.ts b/src/gone.ts',
  'deleted file mode 100644',
  '--- a/src/gone.ts',
  '+++ /dev/null',
  '@@ -1,2 +0,0 @@',
  '-line one',
  '-line two',
  '',
].join('\n')
const DELETED_PARENT_BODY = 'line one\nline two'
const WORKTREE_DIFF = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1 +1 @@',
  '-old line',
  '+worktree-only-diff-line',
  '',
].join('\n')

function graphEntry(): GitGraphEntry {
  return {
    hash: GRAPH_HASH.slice(0, 7),
    hashFull: GRAPH_HASH,
    parents: [],
    subject: GRAPH_SUBJECT,
    author: 'Ada',
    date: '2026-01-01',
    refs: ['HEAD', 'origin/main', 'topic'],
    message: GRAPH_MESSAGE,
  }
}

/**
 * The graph page the graph lens loads, plus the commit patch its diff tab
 *  renders. `branches` carries the remote ref so the card's pill tones are
 *  observable end to end (the set is derived from this inventory).
 */
function mockGraph(): void {
  vi.spyOn(api, 'gitGraph').mockResolvedValue({
    isRepo: true,
    root: MAIN,
    entries: [
      graphEntry(),
    ],
    branches: [
      { ref: 'refs/heads/main', name: 'main', hashFull: GRAPH_HASH },
      { ref: 'refs/remotes/origin/main', name: 'origin/main', hashFull: GRAPH_HASH },
    ],
    authors: [
      { name: 'Ada', email: 'ada@example.test' },
    ],
    hasMore: false,
    snapshot: 'one',
  })
  vi.spyOn(api, 'gitCommitDiff').mockResolvedValue({ diff: COMMIT_DIFF })
  vi.spyOn(api, 'gitShow').mockResolvedValue({ content: COMMIT_FILE_BODY })
}

/** A repository with history: the Graph section renders its own empty state. */
function mockGraphEmpty(): void {
  vi.spyOn(api, 'gitGraph').mockResolvedValue({
    isRepo: true,
    root: MAIN,
    entries: [],
    branches: [],
    authors: [],
    hasMore: false,
    snapshot: 'one',
  })
}

/**
 * The bottom pane's own resize handle. The Git lens stacks Changes and Graph
 *  behind a section sash, so a bare `[role="separator"]` query would now hit
 *  that sash first: the section sash carries `aria-controls`, the pane handle
 *  does not, which is what tells them apart.
 */
const PREVIEW_HANDLE = '[role="separator"]:not([aria-controls])'

/** The open bottom pane's frame: the drag handle's parent (the pane root). */
function paneOf(container: HTMLElement): HTMLElement {
  const handle = container.querySelector<HTMLElement>(PREVIEW_HANDLE)
  expect(handle, 'the bottom pane frame is open').not.toBeNull()
  return handle!.parentElement as HTMLElement
}

/**
 * The pane's OWN strip tabs. Scoped through the frame on purpose: the
 *  header's lens SegmentedControl is also a `role="tablist"`, so an unscoped
 *  query would let it satisfy the assertion.
 */
function paneTabs(container: HTMLElement): HTMLButtonElement[] {
  return [
    ...paneOf(container).querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  ]
}

/**
 * The graph section reports its selection one effect after the row click, so
 *  a commit needs a couple of flushes to settle.
 */
async function settle(): Promise<void> {
  await flushEffects()
  await flushEffects()
}

/**
 * Select the one commit the graph SECTION renders: the Graph area lives inside
 *  the Git lens (unfolded by default), so the row is on screen after mount.
 */
async function openGraphCommit(container: HTMLElement): Promise<void> {
  const row = container.querySelector<HTMLButtonElement>(`[data-graph-commit="${GRAPH_HASH}"]`)
  expect(row, 'the mocked graph page rendered its commit row').not.toBeNull()
  await act(async () => { row!.click() })
  await settle()
}

beforeEach(() => {
  Object.defineProperty(globalThis.navigator, 'language', { value: 'zh-CN', configurable: true })
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('changesTab', () => {
  it('renders the underline lens tabs with keyboard navigation, persisted lens and refresh', async () => {
    mockGit([])
    const ops = vi.spyOn(api, 'changesOps').mockResolvedValue({ events: [], lastSeq: 0 })
    const updateTab = vi.fn()
    const ctx = {
      get: () => ({ updateTab }),
    } as unknown as Context
    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root, {
        id: 'git',
        type: 'git',
        title: 'Changes',
        meta: { lens: 'session', previewH: 240 },
      }, ctx)
      await flushEffects()

      const tabs = container.querySelector<HTMLElement>('[role="tablist"]')!
      const git = lensTab(container, t('changesGitLens'))!
      const session = lensTab(container, t('changesSessionLens'))!
      expect(tabs.getAttribute('aria-label')).toBe(t('changes'))
      // The strip is the plugin's OWN underline tabs (the host conversation
      // page's look, theme tokens in changes.module.css) — never the host's
      // private hashed classes, which go stale on every host upgrade (#1098).
      expect(tabs.className).toContain('lensTabs')
      expect(tabs.className).not.toContain('wSkVaW')
      expect(tabs.dataset.variant).toBe('underline')
      expect(git.className).toContain('tabUnderline')
      const panels = (): HTMLElement[] => [
        ...container.querySelectorAll<HTMLElement>('[role="tabpanel"]'),
      ]
      const selected = (button: HTMLButtonElement): void => {
        expect(button.getAttribute('aria-selected')).toBe('true')
        expect(button.getAttribute('aria-controls')).toBe(`${button.id}-panel`)
        expect(button.tabIndex).toBe(0)
        // Both lenses own a panel (they stay mounted and swap `hidden`), so the
        // tab points at ITS panel, that panel points back, and exactly one of
        // them is on screen.
        const own = panels().find(node => node.id === button.getAttribute('aria-controls'))!
        expect(own, 'the tab points at a panel that exists').toBeDefined()
        expect(own.getAttribute('aria-labelledby')).toBe(button.id)
        expect(panels().filter(node => !node.hidden)).toEqual([own])
      }
      selected(session)
      expect(git.tabIndex).toBe(-1)
      session.focus()
      const key = async (button: HTMLButtonElement, name: string): Promise<void> => {
        const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })
        await act(async () => { button.dispatchEvent(event) })
        expect(event.defaultPrevented).toBe(true)
      }
      await key(session, 'ArrowRight') // wraps to the first tab
      selected(git)
      expect(document.activeElement).toBe(git)
      expect(session.getAttribute('aria-selected')).toBe('false')
      expect(updateTab).toHaveBeenLastCalledWith('git', {
        meta: { lens: 'git', previewH: 240 },
      }, 'session')
      await key(git, 'ArrowLeft') // wraps to the last tab
      selected(session)
      await key(session, 'Home')
      selected(git)
      await key(git, 'End')
      selected(session)
      expect(updateTab).toHaveBeenLastCalledWith('git', {
        meta: { lens: 'session', previewH: 240 },
      }, 'session')

      const calls = ops.mock.calls.length
      await act(async () => { container.querySelector<HTMLButtonElement>(`button[aria-label="${t('refresh')}"]`)!.click() })
      await flushEffects()
      expect(ops).toHaveBeenCalledTimes(calls + 1)
      const source = readFileSync('src/client/changes/changes-tab.tsx', 'utf8')
      const sheet = readFileSync('src/client/changes/changes.module.css', 'utf8')
      expect(source).not.toContain('wSkVaW')
      expect(sheet).not.toContain('wSkVaW')
      // The underline itself: the selected tab paints a 2px bar in the brand
      // ink over the header rule, and the idle ink is the tertiary label.
      expect(sheet).toMatch(/\.lensTab::after\s*\{[^}]*height: 2px/)
      expect(sheet).toMatch(/\.lensTab\[aria-selected='true'\]::after\s*\{\s*background: var\(--dsw-alias-state-business-primary\)/)
      expect(sheet).toContain('color: var(--dsw-alias-label-tertiary)')
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('renders the git lens by default and previews a file row in the pane', async () => {
    mockGit([
      { path: 'src/a.ts', xy: ' M' },
    ])
    vi.spyOn(api, 'gitDiff').mockResolvedValue({
      diff: [
        'diff --git a/src/a.ts b/src/a.ts',
        '--- a/src/a.ts',
        '+++ b/src/a.ts',
        '@@ -1 +1 @@',
        '-old',
        '+new',
      ].join('\n'),
    })

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()

      // Git lens: the change reads as a TREE — the directory row owns the
      // path segment, the file row its own name, its porcelain letter and the
      // host's file artwork.
      const dir = container.querySelector<HTMLButtonElement>('button[data-dir="src"]')
      expect(dir).not.toBeNull()
      expect(dir!.getAttribute('aria-expanded')).toBe('true')
      const row = container.querySelector<HTMLButtonElement>('button[data-path="src/a.ts"]')
      expect(row).not.toBeNull()
      expect(row!.textContent).toContain('a.ts')
      expect(row!.textContent).toContain('M')
      expect(row!.querySelector('svg')).not.toBeNull()

      // Clicking the row previews inline (no diff tab minted): the shared
      // renderer draws the added row.
      await act(async () => { row!.click() })
      await flushEffects()
      expect(container.textContent).toContain('new')

      // The preview survives a lens switch (it is a dock, not lens state).
      const sessionTab = lensTab(container, t('changesSessionLens'))
      expect(sessionTab).toBeDefined()
      await act(async () => { sessionTab!.click() })
      expect(container.textContent).toContain('src/a.ts')
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  /**
   * Issue #131, appearance half: a pure rename is `0 0` in numstat, so its row
   * prints no numbers — and a group whose ONLY changes are renames used to
   * render an empty `+N −M` cluster in its header, because the total counted
   * the (numberless) rename row as a contributor. The contrast case is the
   * other half of the gate: with one row that really has numbers, the cluster
   * is back and carries exactly those numbers.
   */
  it('renders no count cluster for a group whose only changes are pure renames (#131)', async () => {
    mockGit([
      {
        path: 'renamed.ts',
        xy: 'R ',
        staged: { additions: 0, deletions: 0 },
      },
      {
        path: 'moved.md',
        xy: ' R',
        unstaged: { additions: 0, deletions: 0 },
      },
    ])

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()

      const staged = container.querySelector<HTMLElement>('[data-group="staged"]')
      const unstaged = container.querySelector<HTMLElement>('[data-group="unstaged"]')
      // Both groups really rendered their rename row, so the absence asserted
      // below is the counts cluster's, not the whole group's.
      expect(staged!.querySelectorAll('button[data-path]')).toHaveLength(1)
      expect(unstaged!.querySelectorAll('button[data-path]')).toHaveLength(1)
      expect(staged!.querySelector('[data-lines="group"]')).toBeNull()
      expect(unstaged!.querySelector('[data-lines="group"]')).toBeNull()
      // The renames are still listed with their count pill (the FILE count).
      expect(staged!.querySelector('[data-count]')!.textContent).toBe('1')
      expect(unstaged!.querySelector('[data-count]')!.textContent).toBe('1')
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('keeps the group total when a row in the group really has numbers (#131)', async () => {
    mockGit([
      {
        path: 'mode-only.ts',
        xy: ' M',
        unstaged: { additions: 0, deletions: 0 },
      },
      {
        path: 'edited.ts',
        xy: ' M',
        unstaged: { additions: 3, deletions: 1 },
      },
    ])

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()

      const unstaged = container.querySelector<HTMLElement>('[data-group="unstaged"]')
      const cluster = unstaged!.querySelector<HTMLElement>('[data-lines="group"]')
      expect(cluster).not.toBeNull()
      expect(cluster!.getAttribute('data-added')).toBe('3')
      expect(cluster!.getAttribute('data-deleted')).toBe('1')
      expect(cluster!.textContent).toContain('+3')
      // The cluster is not merely present — it carries text (an EMPTY cluster
      // is exactly the artifact this pair of cases is about).
      expect(cluster!.textContent).not.toBe('')
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('sizes the count cluster from a font token, never from a bare px (#131)', () => {
    // Skin contract (guide §12): visual values ride `--dsw-font-*` / `--ds-*`
    // tokens. The row/band cluster is the one place in this sheet that used a
    // literal `font-size: 10px`, two pixels off the smallest host token.
    const sheet = readFileSync('src/client/changes/changes.module.css', 'utf8')
    const block = sheet.match(/\n\.lineCounts \{([\s\S]*?)\n\}/)?.[1]
    expect(block, 'the .lineCounts rule must exist in changes.module.css').toBeDefined()
    expect(block!).toContain('font: var(--dsw-font-')
    expect(block!).toContain('font-family: var(--ds-font-family-code')
    expect(block!).not.toMatch(/font-size:\s*[\d.]+px/)
  })

  it('folds the polled session events into session-lens rows and the badge cache', async () => {
    mockGit([])
    const ops = vi.spyOn(api, 'changesOps')
      .mockResolvedValue({
        events: [
          ...writeEvents(1, 'src/a.ts'),
          ...writeEvents(3, 'src/b.ts'),
        ],
        lastSeq: 4,
      })

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()

      // Opening the tab pulls once and publishes the op count (the tab-strip
      // badge reads this cache).
      expect(ops).toHaveBeenCalled()
      expect(opCountOf('session')).toBe(2)

      const sessionTab = lensTab(container, t('changesSessionLens'))
      await act(async () => { sessionTab!.click() })
      // Two operation rows, newest first; the write chip carries its count.
      expect(container.textContent).toContain('src/b.ts')
      expect(container.textContent).toContain('src/a.ts')
      const chips = [
        ...container.querySelectorAll('button[aria-pressed]'),
      ]
      expect(chips.some(chip => /写入\s*2|Write\s*2/.test(chip.textContent ?? ''))).toBe(true)
      // The Git lens (including its footer branch menu) is RETAINED behind the
      // switch: hidden, state intact, and no longer fetching.
      const gitRoot = container.querySelector<HTMLElement>('[data-git-root]')!
      expect(gitRoot).not.toBeNull()
      expect((gitRoot.closest('[role="tabpanel"]') as HTMLElement).hidden).toBe(true)
      expect(gitRoot.querySelector('[data-git-footer]')).not.toBeNull()
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('lists interleaved operations without file groups and keeps filtering and previews', async () => {
    mockGit([])
    const path = 'D:\\projects\\cc-switch\\test-01.txt'
    vi.spyOn(api, 'changesOps').mockResolvedValue({
      events: [
        {
          type: 'tool/call',
          seq: 1,
          time: 1,
          data: {
            name: 'read',
            callId: 'r1',
            arguments: JSON.stringify({ file_path: path }),
          },
        },
        {
          type: 'tool/result',
          seq: 2,
          time: 2,
          data: {
            message: {
              source: { kind: 'tool', callId: 'r1' },
              content: [
                { type: 'text', text: '<content>1: earlier read</content>' },
              ],
            },
          },
        },
        ...writeEvents(3, 'src/other.txt'),
        {
          type: 'tool/call',
          seq: 5,
          time: 5,
          data: {
            name: 'edit',
            callId: 'e5',
            arguments: JSON.stringify({
              file_path: path,
              old_string: 'old',
              new_string: 'x'.repeat(103),
            }),
          },
        },
        {
          type: 'tool/result',
          seq: 6,
          time: 6,
          data: {
            message: {
              source: { kind: 'tool', callId: 'e5' },
              content: [
                { type: 'text', text: 'ok' },
              ],
            },
          },
        },
        {
          type: 'tool/call',
          seq: 7,
          time: 7,
          data: {
            name: 'read',
            callId: 'r7',
            arguments: JSON.stringify({ file_path: path }),
          },
        },
      ],
      lastSeq: 7,
    })

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root, {
        id: 'git',
        type: 'git',
        title: 'Changes',
        meta: { lens: 'session' },
      })
      await flushEffects()
      const rows = [
        ...container.querySelectorAll<HTMLButtonElement>('button[data-op-kind]'),
      ]
      expect(rows.map(row => row.dataset.opKind)).toEqual(['read', 'edit', 'write', 'read'])
      // A relative tool path reaches the row resolved against the session cwd
      // (#875); an absolute one keeps its own spelling.
      expect(rows.map(row => row.querySelector('[title]')?.getAttribute('title')))
        .toEqual([
          path,
          path,
          'C:/repo/main/src/other.txt',
          path,
        ])
      expect(rows[0]!.textContent).toContain(t('changesRunning'))
      for (const row of rows) {
        // Rows are direct siblings, not nested inside per-file wrappers.
        expect(row.parentElement).toBe(rows[0]!.parentElement)
        const label = row.querySelector('[data-tone]')!
        const filePath = row.querySelector('[title]')!
        expect(filePath.textContent).toBe(filePath.getAttribute('title'))
        expect(label.compareDocumentPosition(filePath) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        expect(row.lastElementChild).toBe(filePath.nextElementSibling)
      }
      expect([...rows[0]!.parentElement!.children]).toEqual(rows)
      expect(rows[1]!.lastElementChild!.firstElementChild!.textContent).toBe('103 B')

      await act(async () => { rows[1]!.click() })
      await flushEffects()
      expect(rows[1]!.dataset.selected).toBe('true')
      expect(container.textContent).toContain('x'.repeat(103))

      const readChip = [
        ...container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'),
      ]
        .find(chip => chip.textContent === `${t('changesRead')}2`)
      expect(readChip).toBeDefined()
      await act(async () => { readChip!.click() })
      const reads = [
        ...container.querySelectorAll<HTMLButtonElement>('button[data-op-kind]'),
      ]
      expect(reads.map(row => row.dataset.opKind)).toEqual(['read', 'read'])
      expect(reads.map(row => row.querySelector('[title]')?.textContent)).toEqual([path, path])
      await act(async () => { reads[1]!.click() })
      await flushEffects()
      expect(reads[1]!.dataset.selected).toBe('true')
      expect(container.textContent).toContain('earlier read')
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('shows apply_patch file changes as split session rows with per-file previews', async () => {
    mockGit([])
    const input = [
      '*** Begin Patch',
      '*** Add File: added.ts',
      '+added line',
      '*** Update File: changed.ts',
      '@@',
      '-changed old',
      '+changed new',
      '*** Delete File: deleted.ts',
      '*** End Patch',
    ].join('\n')
    vi.spyOn(api, 'changesOps').mockResolvedValue({
      events: [
        {
          type: 'tool/call',
          seq: 1,
          time: 1,
          data: {
            name: 'apply_patch',
            callId: 'p1',
            arguments: JSON.stringify({ input }),
          },
        },
        {
          type: 'tool/result',
          seq: 2,
          time: 2,
          data: {
            message: {
              role: 'tool',
              source: { kind: 'tool', callId: 'p1' },
              content: [
                { type: 'text', text: 'Success. Updated the following files:\nA added.ts\nM changed.ts\nD deleted.ts' },
              ],
            },
            meta: {
              diffs: [
                { path: 'C:/repo/main/changed.ts', oldText: 'changed old', newText: 'changed new' },
                { path: 'C:/repo/main/deleted.ts', oldText: 'deleted line', newText: '' },
              ],
            },
          },
        },
      ],
      lastSeq: 2,
    })

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root, {
        id: 'git',
        type: 'git',
        title: 'Changes',
        meta: { lens: 'session' },
      })
      await flushEffects()

      const rows = (): HTMLButtonElement[] => [
        ...container.querySelectorAll<HTMLButtonElement>('button[data-op-kind]'),
      ]
      expect(rows().map(row => [
        row.dataset.opKind,
        row.querySelector('[title]')?.getAttribute('title'),
      ])).toEqual([
        ['write', 'C:/repo/main/added.ts'],
        ['edit', 'C:/repo/main/changed.ts'],
        ['edit', 'C:/repo/main/deleted.ts'],
      ])
      const chips = [
        ...container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'),
      ]
      expect(chips.some(chip => new RegExp(`^${t('changesWrite')}\\s*1$`).test(chip.textContent ?? ''))).toBe(true)
      expect(chips.some(chip => new RegExp(`^${t('changesEdit')}\\s*2$`).test(chip.textContent ?? ''))).toBe(true)

      await act(async () => { rows()[1]!.click() })
      await flushEffects()
      expect(rows()[1]!.dataset.selected).toBe('true')
      expect(rows()[0]!.dataset.selected).toBeUndefined()
      expect(container.textContent).toContain('changed old')
      expect(container.textContent).toContain('changed new')

      await act(async () => { rows()[0]!.click() })
      await flushEffects()
      expect(container.textContent).toContain('added line')

      await act(async () => { rows()[2]!.click() })
      await flushEffects()
      expect(container.textContent).toContain('deleted line')
      expect(rows()[2]!.dataset.selected).toBe('true')
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('keeps operation paths and metadata on one line under width pressure', () => {
    const sheet = readFileSync('src/client/changes/changes.module.css', 'utf8')
    const pathRule = sheet.match(/\n\.filePath \{([^}]+)\}/)?.[1]
    expect(pathRule).toContain('flex: 1')
    expect(pathRule).toContain('min-width: 0')
    expect(pathRule).toContain('overflow: hidden')
    expect(pathRule).toContain('text-overflow: ellipsis')
    expect(pathRule).toContain('white-space: nowrap')
    expect(sheet.match(/\n\.opMeta \{([^}]+)\}/)?.[1]).toContain('white-space: nowrap')
  })

  it('renders a .md read op in reading mode through the shared MarkdownText', async () => {
    mockGit([])
    const md = [
      '# Title',
      '',
      '| A | B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      '![pic](./img.png)',
      '',
    ].join('\n')
    const numbered = md.split('\n').map((line, i) => `${String(i + 1)}: ${line}`).join('\n')
    const envelope = `<content>\n${numbered}\n</content>`
    vi.spyOn(api, 'changesOps').mockResolvedValue({
      events: [
        {
          type: 'tool/call',
          seq: 1,
          time: 1,
          data: {
            name: 'read',
            callId: 'r1',
            arguments: JSON.stringify({ file_path: 'C:/repo/main/notes.md' }),
          },
        },
        {
          type: 'tool/result',
          seq: 2,
          time: 2,
          data: {
            message: {
              source: { kind: 'tool', callId: 'r1' },
              content: [
                { type: 'text', text: envelope },
              ],
            },
          },
        },
      ],
      lastSeq: 2,
    })

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()

      // Session lens: open the read op's preview. A read has no diff, so the
      // pane's only view is `content` — no strip, no mixing into a diff view.
      const sessionTab = lensTab(container, t('changesSessionLens'))
      await act(async () => { sessionTab!.click() })
      const row = container.querySelector<HTMLButtonElement>('button[data-op-kind="read"]')
      expect(row).toBeDefined()
      expect(container.textContent).toContain('notes.md')
      await act(async () => { row!.click() })
      await flushEffects()

      // Rendered GFM immediately (the plugin's renderer is the point of the
      // content tab) — no raw detour first.
      expect(container.querySelector('h1')?.textContent).toContain('Title')
      expect(container.querySelector('table')).not.toBeNull()
      // The local image destination was rewritten to the media route.
      const img = container.querySelector('img')
      expect(img?.getAttribute('src')).toContain('/sidebar/file?')
      // The source toggle lives on the content view; flipping it shows the
      // line-numbered source, flipping back re-renders.
      const rawToggle = [
        ...container.querySelectorAll<HTMLButtonElement>('button'),
      ]
        .find(button => (button.textContent ?? '').match(/原文|Raw/))
      expect(rawToggle).toBeDefined()
      await act(async () => { rawToggle!.click() })
      await flushEffects()
      expect(container.querySelector('h1')).toBeNull()
      const readingToggle = [
        ...container.querySelectorAll<HTMLButtonElement>('button'),
      ]
        .find(button => (button.textContent ?? '').match(/阅读|Reading/))
      await act(async () => { readingToggle!.click() })
      await flushEffects()
      expect(container.querySelector('h1')?.textContent).toContain('Title')
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('renders exactly one clean empty state, and the graph has its own', async () => {
    mockGit([])
    mockGraphEmpty()
    vi.spyOn(api, 'changesOps').mockResolvedValue({ events: [], lastSeq: 0 })

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      // Two passes: the Graph section answers on its OWN route, so its empty
      // state lands one flush after the status store's.
      await settle()

      // A clean repository says it ONCE: both sections (unstaged/staged) used
      // to print their own "no changes" line under the same message. The Graph
      // area says its own (it is a separate section, with its own route).
      const gitLens = container.querySelector<HTMLElement>('[data-git-root]')!
      const empties = [
        ...gitLens.querySelectorAll<HTMLElement>('[data-kind="empty"]'),
      ]
        .map(node => node.textContent)
      expect(empties).toEqual([
        t('changesClean'),
      ])
      expect(container.querySelector('[aria-labelledby$="-session"]')!.textContent).toContain(t('changesSessionEmpty'))
      expect(container.querySelector('[data-scm-section="graph"]')!.textContent).toContain(t('graphEmpty'))
      // No resource group or tree row is rendered when nothing changed.
      expect(container.querySelectorAll('[data-group]')).toHaveLength(0)
      expect(container.querySelectorAll('[data-path]')).toHaveLength(0)
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('reports a failed stage action in the footer and catches it (no unhandled rejection)', async () => {
    mockGraphEmpty()
    mockGit([
      { path: 'src/a.ts', xy: ' M' },
    ])
    vi.spyOn(api, 'gitStage').mockRejectedValue(new Error('index.lock exists'))

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()

      const stage = container.querySelector<HTMLButtonElement>(`button[aria-label="${t('stage')}"]`)
      expect(stage).not.toBeNull()
      await act(async () => { stage!.click() })
      await flushEffects()

      const alerts = [
        ...container.querySelectorAll<HTMLElement>('[role="alert"]'),
      ]
      const alert = alerts.find(node => (node.textContent ?? '').includes(t('changesStageFailed', { message: 'index.lock exists' })))
      expect(alert).toBeDefined()
      // Exactly ONE alert reports the stage failure (the graph area has its own
      // channel and is quiet here).
      expect(alerts.filter(node => (node.textContent ?? '').includes(t('changesStageFailed', { message: 'index.lock exists' }))))
        .toHaveLength(1)
      // The ONE action status line stays visible with the checkout/sync footer.
      const footer = container.querySelector('[data-git-footer]')
      const input = container.querySelector('[data-message-box] textarea')
      expect(input).not.toBeNull()
      expect(alert!.parentElement).toBe(footer)
      expect(alert!.nextElementSibling).toBe(footer!.querySelector('[data-footer-row]'))
      expect(container.querySelector('[data-git-scroll]')!.contains(alert!)).toBe(false)
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('draws stage as a plus and unstage as a minus, like the Source Control view', async () => {
    mockGit([
      { path: 'src/a.ts', xy: ' M' },
      { path: 'src/b.ts', xy: 'M ' },
    ])

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()

      const iconOf = (label: string): string => {
        const button = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
        expect(button, label).not.toBeNull()
        return button!.querySelector('svg')!.innerHTML
      }
      // A stage affordance that drew the unstage glyph is the #941 regression:
      // the two directions must not share artwork (vscode: $(add) vs $(remove)).
      // Unstage is the plugin's own horizontal half; staging is the host's Plus
      // sprite — the two directions must not share one glyph.
      const stage = iconOf(t('stage'))
      const unstage = iconOf(t('unstage'))
      expect(unstage).toContain(MINUS_GLYPH)
      expect(unstage).not.toContain(PLUS_ICON)
      expect(stage).toContain(PLUS_ICON)
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('hangs every tree row on the Source Control indent guides', async () => {
    mockGit([
      { path: 'src/a.ts', xy: ' M' },
    ])

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()

      const guides = (row: string): string[] => [
        ...container.querySelector(`[data-row="${row}"]`)!
          .querySelectorAll<HTMLElement>('[data-guide]'),
      ].map(node => node.style.left)
      // A group's own column carries no line; each level below adds one, in the
      // column the pre-SCM nested tree drew it (17px, +12 per level).
      expect(guides('src')).toEqual([])
      expect(guides('src/a.ts')).toEqual(['17px'])
      // The guides are decoration: the row's own indent is untouched.
      expect(container.querySelector<HTMLElement>('[data-row="src/a.ts"]')!.style.paddingLeft).toBe('20px')
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('keeps Git refresh in Changes and re-derives the session preview on manual refresh', async () => {
    mockGit([])
    const ops = vi.spyOn(api, 'changesOps')
      // The call starts running: no result yet, so the write has no payload.
      .mockResolvedValueOnce({
        events: [
          {
            type: 'tool/call',
            seq: 1,
            time: 1,
            data: {
              name: 'write',
              callId: 'w1',
              arguments: JSON.stringify({ file_path: 'notes.txt' }),
            },
          },
        ],
        lastSeq: 1,
      })
      // The result lands in a later delta and settles the same callId.
      .mockResolvedValueOnce({
        events: [
          {
            type: 'tool/result',
            seq: 2,
            time: 2,
            data: {
              message: {
                source: { kind: 'tool', callId: 'w1' },
                content: [
                  { type: 'text', text: 'settled-body' },
                ],
              },
            },
          },
        ],
        lastSeq: 2,
      })
      .mockResolvedValue({ events: [], lastSeq: 2 })

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()
      const refreshSelector = `button[aria-label="${t('refresh')}"]`
      const head = container.querySelector('[role="tablist"]')!.parentElement!
      const gitPanel = (): HTMLElement => [
        ...container.querySelectorAll<HTMLElement>('[role="tabpanel"]'),
      ]
        .find(node => node.id.endsWith('-git-panel'))!
      // Git has one refresh, inside Changes rather than beside the lens tabs;
      // the session lens's own action lives in the header instead.
      expect(head.querySelector(refreshSelector)).toBeNull()
      expect(gitPanel().querySelectorAll(refreshSelector)).toHaveLength(1)
      expect(container.querySelector(`[data-scm-section="changes"] ${refreshSelector}`)).not.toBeNull()
      const sessionTab = lensTab(container, t('changesSessionLens'))
      await act(async () => { sessionTab!.click() })

      const row = container.querySelector<HTMLButtonElement>('button[data-op-kind="write"]')
      expect(row).toBeDefined()
      await act(async () => { row!.click() })
      await flushEffects()
      expect(container.textContent).toContain(t('changesPriorUnknown'))
      expect(container.textContent).not.toContain('settled-body')

      // The header's refresh pulls the delta; the SAME preview must pick the
      // settled payload up without the user re-clicking the row.
      const refresh = head.querySelector<HTMLButtonElement>(refreshSelector)
      expect(refresh).not.toBeNull()
      // The header carries the session lens's action, and only one of it (the
      // Git lens keeps its own inside the retained panel above).
      expect(head.querySelectorAll(refreshSelector)).toHaveLength(1)
      expect(ops).toHaveBeenCalledTimes(1)
      await act(async () => { refresh!.click() })
      await flushEffects()
      expect(ops).toHaveBeenLastCalledWith({ sessionId: 'session', cwd: MAIN }, 1, undefined, true)
      expect(container.textContent).toContain('settled-body')
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('shows a graph failure instead of claiming there are no commits', async () => {
    mockGit([])
    vi.spyOn(api, 'gitGraph').mockRejectedValue(new Error('bad object'))

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()

      expect(container.textContent).toContain(t('graphLoadError'))
      expect(container.textContent).not.toContain(t('graphEmpty'))
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('keeps the preview redaction toggle working (a secret file masks by default)', async () => {
    mockGit([])
    localStorage.removeItem('dsh-sidebar:v1:redaction')
    vi.spyOn(api, 'changesOps').mockResolvedValue({
      events: [
        {
          type: 'tool/call',
          seq: 1,
          time: 1,
          data: {
            name: 'read',
            callId: 'r1',
            arguments: JSON.stringify({ file_path: 'C:/repo/main/.env' }),
          },
        },
        {
          type: 'tool/result',
          seq: 2,
          time: 2,
          data: {
            message: {
              source: { kind: 'tool', callId: 'r1' },
              content: [
                { type: 'text', text: '<content>1: OPENAI_API_KEY=sk-abcdefghijklmnop</content>' },
              ],
            },
          },
        },
      ],
      lastSeq: 2,
    })

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()
      const sessionTab = lensTab(container, t('changesSessionLens'))
      await act(async () => { sessionTab!.click() })
      const row = container.querySelector<HTMLButtonElement>('button[data-op-kind="read"]')
      await act(async () => { row!.click() })
      await flushEffects()

      // Redaction is on by default: the secret never reaches the DOM.
      expect(container.textContent).toContain('[REDACTED]')
      expect(container.textContent).not.toContain('sk-abcdefghijklmnop')

      // The kit toggle (a Chip) turns it off, and only then does the raw value
      // render; toggling back masks it again.
      const byLabel = (label: string): HTMLButtonElement | undefined =>
        [
          ...container.querySelectorAll<HTMLButtonElement>('button'),
        ]
          .find(button => (button.textContent ?? '') === label)
      const on = byLabel(t('changesRedactOnLabel'))
      expect(on).toBeDefined()
      await act(async () => { on!.click() })
      await flushEffects()
      expect(container.textContent).toContain('sk-abcdefghijklmnop')
      const off = byLabel(t('changesRedactOffLabel'))
      expect(off).toBeDefined()
      await act(async () => { off!.click() })
      await flushEffects()
      expect(container.textContent).not.toContain('sk-abcdefghijklmnop')
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
      localStorage.removeItem('dsh-sidebar:v1:redaction')
    }
  })

  it('clamps the restored preview height to the pane bounds', async () => {
    mockGit([
      { path: 'src/a.ts', xy: ' M' },
    ])
    vi.spyOn(api, 'gitDiff').mockResolvedValue({
      diff: 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n',
    })

    /** Open the pane with one persisted height and read back the rendered one. */
    const paneHeightFor = async (previewH: number): Promise<string | undefined> => {
      const container = document.createElement('div')
      document.body.append(container)
      const root: Root = createRoot(container)
      try {
        mount(root, {
          id: 'git',
          type: 'git',
          title: 'Changes',
          meta: { previewH },
        })
        await flushEffects()
        const row = container.querySelector<HTMLButtonElement>('button[data-path="src/a.ts"]')
        expect(row).not.toBeNull()
        await act(async () => { row!.click() })
        await flushEffects()
        return container.querySelector<HTMLElement>(PREVIEW_HANDLE)?.parentElement?.style.height
      }
      finally {
        act(() => { root.unmount() })
        container.remove()
      }
    }

    // A height saved under a taller window cannot open past the pane's cap...
    expect(await paneHeightFor(5000)).toBe(`${String(Math.round(window.innerHeight * 0.7))}px`)
    // ...and an unusably small one is raised to the content minimum.
    expect(await paneHeightFor(50)).toBe('140px')
  })

  /**
   * Issue #194's single-scroller frame survives #941: Message, groups and Graph
   * now scroll together, while the checkout/sync footer stays docked outside.
   * The old selector band and bottom commit bar are intentionally gone.
   */
  it('scrolls Message, change groups and Graph together with the footer outside (#194, #941)', async () => {
    mockGit([
      { path: 'src/a.ts', xy: ' M' },
    ])
    // The Graph section reads its own bounded route (#969): one commit page.
    mockGraph()

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()

      const frame = container.querySelector<HTMLElement>('[data-git-root]')
      const scroller = container.querySelector<HTMLElement>('[data-git-scroll]')
      const footer = container.querySelector<HTMLElement>('[data-git-footer]')
      expect(frame).not.toBeNull()
      expect(scroller).not.toBeNull()
      expect(footer).not.toBeNull()
      expect(frame!.hasAttribute('data-git-scroll')).toBe(false)
      expect(container.querySelectorAll('[data-git-scroll]')).toHaveLength(1)
      expect(scroller!.parentElement).toBe(frame)
      expect(footer!.parentElement).toBe(frame)
      expect(scroller!.contains(footer!)).toBe(false)
      expect(scroller!.compareDocumentPosition(footer!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(footer!.querySelector('[data-footer-row] button[aria-haspopup="menu"]')).not.toBeNull()
      expect(container.querySelector('[data-git-head]')).toBeNull()
      expect(container.querySelector('[data-commit-bar]')).toBeNull()

      const changes = scroller!.querySelector('[data-scm-section="changes"]')
      const graph = scroller!.querySelector('[data-scm-section="graph"]')
      // The branch filter became a header picker (#1370 follow-up): the lens
      // no longer renders a native select anywhere.
      expect(container.querySelectorAll('select')).toHaveLength(0)
      expect(graph!.querySelector('[data-graph-branch-trigger]')).not.toBeNull()
      expect(graph!.querySelector('[data-graph-author-trigger]')).not.toBeNull()
      const message = changes!.querySelector('[data-message-box]')
      const unstaged = changes!.querySelector('[data-group="unstaged"]')
      expect(message!.querySelector('textarea')).not.toBeNull()
      expect(unstaged!.querySelector('[data-path="src/a.ts"]')).not.toBeNull()
      expect(changes!.querySelector('[data-group="staged"]')).toBeNull()
      expect(message!.compareDocumentPosition(unstaged!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(changes!.compareDocumentPosition(graph!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      const graphRow = graph!.querySelector<HTMLElement>('[data-graph-commit]')
      expect(graphRow).not.toBeNull()
      expect(graphRow!.textContent).toContain(GRAPH_SUBJECT)
      expect(footer!.querySelector('textarea')).toBeNull()
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('keeps one inner scroller and pins the footer to the bottom (#194, #941)', () => {
    // jsdom has no layout engine, so the sheet itself is the docking evidence.
    const sheet = readFileSync('src/client/changes/changes.module.css', 'utf8')
    const rule = (selector: string): string => {
      const block = sheet.match(new RegExp(`\\n\\${selector} \\{([^}]+)\\}`))?.[1]
      expect(block, `the ${selector} rule must exist in changes.module.css`).toBeDefined()
      return block!
    }

    expect(rule('.git')).not.toContain('overflow')
    expect(rule('.git')).toContain('display: flex')
    expect(rule('.gitScroll')).toContain('overflow-y: auto')
    expect(rule('.gitScroll')).toContain('overflow-x: hidden')
    expect(rule('.gitScroll')).toContain('flex: 1')
    expect(rule('.gitScroll')).toContain('flex-direction: column')
    // The two sections now share one stack: each fills the height the sash
    // hands it, while .gitScroll stays the panel's single scroller for notices.
    expect(rule('.changesSection')).toContain('flex: 1')
    expect(rule('.graphSection')).toContain('flex: 1')
    expect(rule('.graphArea')).toContain('flex: 1')
    expect(rule('.graphArea')).not.toContain('height: min(')
    // Docked by flex, and sticky so a host-scrolled tab body cannot carry the
    // branch control off the bottom of the pane either.
    expect(rule('.gitFooter')).toContain('flex: none')
    expect(rule('.gitFooter')).toContain('position: sticky')
    expect(rule('.gitFooter')).toContain('bottom: 0')
    expect(rule('.gitFooter')).not.toContain('overflow')
    expect(rule('.messageBox')).not.toMatch(/position|sticky|overflow/)
    expect(sheet).not.toMatch(/\.(?:selectors|select|branchLabel|commitBar|commitRow)\s*\{/)
    // The retained group headers still park on the inner body's top edge.
    const groupHeader = rule('.group .groupHeader')
    expect(groupHeader).toContain('position: sticky')
    expect(groupHeader).toContain('top: 0')
  })

  it('sizes the group count pill from its digits (#1370)', () => {
    // jsdom has no layout engine, so the sheet and the component's binding are
    // the contract. A fixed width is exactly what made a three-digit count
    // press against the padding, and a missing class leaves the count as a bare
    // number (the 0.34 section-stack refactor's regression).
    // Normalize CRLF: the Windows CI checkout writes the sheet with CRLF, and
    // the multi-line rule regexes below must match there too.
    const sheet = readFileSync('src/client/changes/changes.module.css', 'utf8').replace(/\r\n/g, '\n')
    const block = sheet.match(/\n\.countPill \{([^}]+)\}/)?.[1]
    expect(block, 'the .countPill rule must exist in changes.module.css').toBeDefined()
    // `min-width` is allowed; a plain `width` is the regression.
    expect(block).not.toMatch(/(?:^|[^-])width:/)
    expect(block).toContain('min-width: 20px')
    expect(block).toContain('height: 20px')
    // 4px each side = (20px header icon button - 12px glyph) / 2, the breathing
    // room the count shares with the neighbouring header controls.
    expect(block).toContain('padding: 0 4px')
    expect(block).toContain('display: inline-flex')
    expect(block).toContain('align-items: center')
    expect(block).toContain('justify-content: center')

    const lens = readFileSync('src/client/changes/git-lens.tsx', 'utf8')
    expect(lens).toContain('className={css.countPill} data-count={rows.length}')
    // The header face is the v0.33 one: no band border, no hover fill, 12px
    // strong primary ink; only the rows inside the section react to hover.
    expect(lens).toContain('headerClassName={css.groupHeader}')
    expect(lens).toContain('headerClassName={css.scmHeader}')
    expect(sheet).not.toMatch(/\n\.group \.groupHeader:hover \{/)
    const scm = sheet.match(/\n\.scmHeader \{([^}]+)\}/)?.[1]
    expect(scm, 'the .scmHeader rule must exist').toBeDefined()
    expect(scm).toContain('border-top: 0')
    const face = sheet.match(/\n\.scmHeader h3 button,\n\.group \.groupHeader h3 button \{([^}]+)\}/)?.[1]
    expect(face, 'the header face rule must exist').toBeDefined()
    expect(face).toContain('font: var(--dsw-font-xxs-strong-12)')
    // The commit frame owns its focus affordance; the textarea must not paint
    // the kit's ring inside it.
    const inputFocus = sheet.match(/\n\.commitInputWrap \.commitInput:focus-visible \{([^}]+)\}/)?.[1]
    expect(inputFocus, 'the commit input focus override must exist').toBeDefined()
    expect(inputFocus).toContain('outline: none')
  })

  it('polls the session events only while the session lens is on screen', async () => {
    vi.useFakeTimers()
    mockGit([])
    const ops = vi.spyOn(api, 'changesOps').mockResolvedValue({ events: [], lastSeq: 0 })

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()
      // Opening the tab is one catch-up pull (the badge count follows it).
      expect(ops).toHaveBeenCalledTimes(1)
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
      // The git lens has no use for the session event log: no cadence at all.
      expect(ops).toHaveBeenCalledTimes(1)

      const sessionTab = lensTab(container, t('changesSessionLens'))
      await act(async () => { sessionTab!.click() })
      await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
      // On screen: the 2.5s delta cadence runs.
      expect(ops.mock.calls.length).toBeGreaterThan(1)
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
      vi.useRealTimers()
    }
  })
})

/**
 * The bottom region's tab strip. The set is PINNED to the same three views for
 * every preview and every lens — `details` (the selected commit), `content`
 * (the file itself, rendered for md/html/pdf) and `diff` (the patch) — so the
 * panel above which lens is active is always the same one; a view with nothing
 * to show renders its empty state rather than vanishing. The choice persists
 * as `meta.paneTab` beside `lens` / `previewH`.
 */
describe('changesTab bottom pane tabs', () => {
  it('opens ONE pane whose tablist is the same [details, content, diff] everywhere, details active by default', async () => {
    mockGit([])
    mockGraph()

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()
      await openGraphCommit(container)

      // ONE region: a single drag handle, and the strip row is its sibling
      // INSIDE that same frame (the header's lens control is outside it). The
      // row carries the tablist and the pane's close button.
      expect(container.querySelectorAll(PREVIEW_HANDLE)).toHaveLength(1)
      const pane = paneOf(container)
      expect(pane.children[0]!.getAttribute('role')).toBe('separator')
      expect(pane.children[1]!.querySelector('[role="tablist"]')).not.toBeNull()
      const tabs = paneTabs(container)
      expect(tabs.map(tab => tab.textContent)).toEqual([
        t('graphDetails'),
        t('changesContentTab'),
        t('changesDiffTab'),
      ])
      // Details is the default for the FIRST graph selection; roving tabIndex
      // makes it the only tab stop.
      expect(tabs.map(tab => tab.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false'])
      expect(tabs.map(tab => tab.tabIndex)).toEqual([0, -1, -1])

      // The card lives inside the pane frame, NOT inside the graph lens.
      const details = pane.querySelector<HTMLElement>(`section[aria-label="${t('graphDetails')}"]`)
      expect(details).not.toBeNull()
      expect(container.querySelector('[data-git-graph]')!.contains(details!)).toBe(false)
      expect(details!.querySelector('strong')!.textContent).toBe(GRAPH_SUBJECT)
      // Full 40-char hash chip, and the message as MARKDOWN in its own block:
      // the raw body's first line (the subject) was split off, so the body
      // carries only the heading + the list — and never a duplicated title.
      expect(details!.querySelector('code')!.textContent).toBe(GRAPH_HASH)
      const body = details!.querySelector<HTMLElement>('[class*="messageBody"]')!
      expect(body).not.toBeNull()
      expect(body.querySelector('h2')!.textContent).toContain('Retry loop')
      expect(body.querySelector('li')!.textContent).toContain('bullet')
      expect(body.textContent).not.toContain(GRAPH_SUBJECT)
      expect(details!.querySelector('pre')).toBeNull()
      // The lens's remote inventory reached the card, so origin/main reads muted
      // rather than local, and HEAD folded into the current branch's pill (the
      // emphasised tone + the current marker) instead of a pill of its own.
      const tones = [
        ...details!.querySelectorAll<HTMLElement>('[data-tone]'),
      ]
      expect(tones.map(pill => [
        pill.textContent,
        pill.getAttribute('data-tone'),
        pill.getAttribute('data-current'),
      ])).toEqual([
        ['origin/main', 'remote', null],
        ['topic', 'head', 'true'],
      ])
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('swaps the pane head/body for the active tab and restores the card on the way back', async () => {
    mockGit([])
    mockGraph()

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    const detailsSelector = `section[aria-label="${t('graphDetails')}"]`
    try {
      mount(root)
      await flushEffects()
      await openGraphCommit(container)
      expect(paneOf(container).querySelector(detailsSelector)).not.toBeNull()

      // The CONTENT tab of a commit target now shows a FILE OF THAT REVISION:
      // the pane reads the first text file through `git.show <hash>:<path>`
      // and names it in its own head, instead of the empty state.
      await act(async () => { paneTabs(container)[1]!.click() })
      await settle()
      expect(paneOf(container).querySelector(detailsSelector)).toBeNull()
      expect(paneOf(container).textContent).toContain('src/a.ts')
      // ReadRows renders a line-number gutter beside each line, so the body is
      // asserted line by line rather than as one joined string.
      expect(paneOf(container).textContent).toContain('graph commit file body')
      expect(paneOf(container).textContent).toContain('second line')
      expect(paneOf(container).textContent).not.toContain(t('changesNoContent'))

      // The diff tab renders the pane's OWN head and body for the commit.
      await act(async () => { paneTabs(container)[2]!.click() })
      await settle()
      const pane = paneOf(container)
      expect(paneTabs(container).map(tab => tab.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true'])
      expect(pane.querySelector(detailsSelector)).toBeNull()
      // The head carries the short hash + subject, the body the loaded patch.
      expect(pane.textContent).toContain(GRAPH_SUBJECT)
      expect(pane.textContent).toContain('graph-only-diff-line')
      // The full hash is the details card's chip only.
      expect(pane.textContent).not.toContain(GRAPH_HASH)

      // Back to details: the card returns, the diff body is gone.
      await act(async () => { paneTabs(container)[0]!.click() })
      await settle()
      expect(paneOf(container).querySelector(detailsSelector)).not.toBeNull()
      expect(paneOf(container).textContent).not.toContain('graph-only-diff-line')
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('shows the SAME pinned strip for a Git-lens file preview (content + diff, no commit selected)', async () => {
    mockGit([
      { path: 'src/a.ts', xy: ' M' },
    ])
    vi.spyOn(api, 'gitDiff').mockResolvedValue({ diff: WORKTREE_DIFF })

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()
      const row = container.querySelector<HTMLButtonElement>('button[data-path="src/a.ts"]')!
      await act(async () => { row.click() })
      await flushEffects()

      expect(container.querySelectorAll(PREVIEW_HANDLE)).toHaveLength(1)
      const pane = paneOf(container)
      // Same strip as everywhere else — the lens above does not change it.
      expect(paneTabs(container).map(tab => tab.textContent)).toEqual([
        t('graphDetails'),
        t('changesContentTab'),
        t('changesDiffTab'),
      ])
      // …landing on the diff, because that is what clicking a file means.
      expect(paneTabs(container).map(tab => tab.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true'])
      expect(pane.textContent).toContain('src/a.ts')
      expect(pane.textContent).toContain('worktree-only-diff-line')
      // With no commit selected the details view explains itself.
      await act(async () => { paneTabs(container)[0]!.click() })
      await settle()
      expect(paneOf(container).textContent).toContain(t('changesNoCommit'))
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('renders the FILE ITSELF on the content tab of a git worktree target (fs.read, no diff)', async () => {
    mockGit([
      { path: 'src/notes.md', xy: ' M' },
    ])
    vi.spyOn(api, 'gitDiff').mockResolvedValue({ diff: WORKTREE_DIFF })
    const read = vi.spyOn(api, 'fsRead').mockResolvedValue({
      kind: 'text',
      content: '# Live file\n\nbody line\n',
      size: 26,
    })

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()
      const row = container.querySelector<HTMLButtonElement>('button[data-path="src/notes.md"]')!
      await act(async () => { row.click() })
      await flushEffects()

      // Opening the file for its DIFF must not pull the document: the content
      // loader is deferred until that view is the one on screen.
      expect(read).not.toHaveBeenCalled()
      expect(paneOf(container).textContent).toContain('worktree-only-diff-line')

      // The content view reads the live file and renders markdown (the plugin
      // renderer), not a diff and not a <pre>.
      await act(async () => { paneTabs(container)[1]!.click() })
      await settle()
      expect(read).toHaveBeenCalledTimes(1)
      await settle()
      const pane = paneOf(container)
      expect(pane.querySelector('h1')?.textContent).toContain('Live file')
      expect(pane.textContent).toContain('body line')
      expect(pane.textContent).not.toContain('worktree-only-diff-line')
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('restores a persisted diff tab and writes the chosen tab back through the meta', async () => {
    mockGit([])
    mockGraph()
    const updateTab = vi.fn()

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    const detailsSelector = `section[aria-label="${t('graphDetails')}"]`
    try {
      mount(root, {
        id: 'git',
        type: 'git',
        title: 'Changes',
        meta: { paneTab: 'diff' },
      }, metaContext(updateTab))
      await flushEffects()
      await openGraphCommit(container)

      // Restored, not re-defaulted to details.
      expect(paneTabs(container).map(tab => tab.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true'])
      expect(paneOf(container).querySelector(detailsSelector)).toBeNull()
      expect(paneOf(container).textContent).toContain('graph-only-diff-line')
      // The only meta write so far is the lens switch, and it carried the
      // restored `diff` — nothing re-defaulted the pane tab to `details`.
      expect(updateTab.mock.calls.every(call =>
        (call[1] as { meta: { paneTab?: string } }).meta.paneTab === 'diff')).toBe(true)

      // Choosing a tab persists it beside lens / previewH, on the tab meta.
      await act(async () => { paneTabs(container)[0]!.click() })
      await settle()
      expect(paneOf(container).querySelector(detailsSelector)).not.toBeNull()
      expect(updateTab).toHaveBeenLastCalledWith('git', {
        meta: { paneTab: 'details' },
      }, 'session')
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('keeps the details tab when the lens switches — the bottom pane is ONE shared region', async () => {
    mockGit([])
    mockGraph()

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    const detailsSelector = `section[aria-label="${t('graphDetails')}"]`
    try {
      mount(root)
      await flushEffects()
      await openGraphCommit(container)
      expect(paneTabs(container)).toHaveLength(3)
      expect(paneOf(container).querySelector(detailsSelector)).not.toBeNull()

      // The pane below is independent of the lens above: switching to the
      // session lens must NOT disarm the strip or drop the commit card — the
      // selection lives until the graph itself loses the commit (or the tab
      // goes away), not until the lens hides.
      await act(async () => { lensTab(container, t('changesSessionLens'))!.click() })
      await settle()
      const pane = paneOf(container)
      expect(pane.querySelector('[role="tablist"]')).not.toBeNull()
      expect(paneTabs(container).map(tab => tab.textContent)).toEqual([
        t('graphDetails'),
        t('changesContentTab'),
        t('changesDiffTab'),
      ])
      expect(pane.querySelector(detailsSelector)).not.toBeNull()
      // The graph's own diff preview is still the diff tab's body.
      await act(async () => { paneTabs(container)[2]!.click() })
      await flushEffects()
      expect(pane.textContent).toContain('graph-only-diff-line')
      // … and the details card comes back without any graph round-trip.
      await act(async () => { paneTabs(container)[0]!.click() })
      await flushEffects()
      expect(pane.querySelector(detailsSelector)).not.toBeNull()
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('moves the active tab with ArrowLeft / ArrowRight / Home / End', async () => {
    mockGit([])
    mockGraph()

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()
      await openGraphCommit(container)
      const selected = (): (string | null)[] =>
        paneTabs(container).map(tab => tab.getAttribute('aria-selected'))
      const press = async (index: number, key: string): Promise<void> => {
        await act(async () => { Simulate.keyDown(paneTabs(container)[index]!, { key }) })
      }
      expect(selected()).toEqual(['true', 'false', 'false'])
      await press(0, 'ArrowRight')
      expect(selected()).toEqual(['false', 'true', 'false'])
      await press(1, 'ArrowRight')
      expect(selected()).toEqual(['false', 'false', 'true'])
      await press(2, 'ArrowLeft')
      expect(selected()).toEqual(['false', 'true', 'false'])
      // End / Home jump to the last / first tab.
      await press(1, 'End')
      expect(selected()).toEqual(['false', 'false', 'true'])
      await press(2, 'Home')
      expect(selected()).toEqual(['true', 'false', 'false'])
      // The roving tabIndex followed the selection all the way back.
      expect(paneTabs(container).map(tab => tab.tabIndex)).toEqual([0, -1, -1])
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  /**
   * The pane's exit is ONE control on the strip row, not a per-view action.
   * Before #991 the only X lived in the diff/content head — below the tabs, and
   * absent entirely on the details tab, so closing the pane meant switching
   * views first. Now the strip row's right end carries it on every tab, and no
   * view body renders a second one.
   */
  it('keeps ONE close button at the right end of the strip row on every tab, and it closes the pane', async () => {
    mockGit([])
    mockGraph()

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    const closeLabel = t('changesClosePreview')
    /** The row the tablist and the close button share. */
    const stripRow = (): HTMLElement =>
      paneOf(container).querySelector<HTMLElement>('[role="tablist"]')!.parentElement as HTMLElement
    const closeButtons = (): HTMLButtonElement[] =>
      [
        ...paneOf(container).querySelectorAll<HTMLButtonElement>(`button[aria-label="${closeLabel}"]`),
      ]
    try {
      mount(root)
      await flushEffects()
      await openGraphCommit(container)

      for (const index of [0, 1, 2]) {
        await act(async () => { paneTabs(container)[index]!.click() })
        await settle()
        const buttons = closeButtons()
        // Exactly one exit in the whole pane: no second one in the view head.
        expect(buttons).toHaveLength(1)
        // It rides the strip row, AFTER the tablist (the row's right end).
        expect(buttons[0]!.parentElement).toBe(stripRow())
        expect(stripRow().firstElementChild!.getAttribute('role')).toBe('tablist')
        expect(stripRow().lastElementChild).toBe(buttons[0])
      }

      // The details tab — the view that had no exit at all — closes the pane.
      await act(async () => { paneTabs(container)[0]!.click() })
      await settle()
      expect(paneOf(container).querySelector(`section[aria-label="${t('graphDetails')}"]`)).not.toBeNull()
      await act(async () => { closeButtons()[0]!.click() })
      await settle()
      expect(container.querySelector(PREVIEW_HANDLE)).toBeNull()
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })
})

/**
 * The details card's completeness: the commit's changed files (with counts) and
 * the row click that opens one of them at that revision, plus the fetch path
 * for a commit the graph page did not carry.
 */
describe('commit details: changed files and commit file content', () => {
  it('lists every changed file with its counts, and opens one at that revision', async () => {
    mockGit([])
    mockGraph()

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()
      await openGraphCommit(container)

      const details = paneOf(container).querySelector<HTMLElement>(`section[aria-label="${t('graphDetails')}"]`)!
      // The summary row is the card's own count, off the SAME patch the diff
      // renders: one file each, +1 −1 and +1 −0.
      expect(details.textContent).toContain(t('commitFiles', { count: 2 }))
      const rows = [
        ...details.querySelectorAll<HTMLButtonElement>('[class*="detailFileRow"]'),
      ]
      expect(rows.map(row => row.textContent)).toEqual([
        expect.stringContaining('src/a.ts'),
        expect.stringContaining('docs/b.md'),
      ])
      // Per-file counts are on the row, not just in the total.
      expect(rows[0]!.textContent).toContain('+1')
      expect(rows[1]!.textContent).toContain('+1')

      // The FIRST text file is what the content tab opens by default.
      await act(async () => { paneTabs(container)[1]!.click() })
      await settle()
      expect(vi.mocked(api.gitShow).mock.calls.at(-1)?.[2]).toBe('src/a.ts')

      // A file row switches the content tab to THAT file's blob.
      await act(async () => { paneTabs(container)[0]!.click() })
      await settle()
      const docRow = [
        ...paneOf(container).querySelectorAll<HTMLButtonElement>('[class*="detailFileRow"]'),
      ]
        .find(row => row.textContent?.includes('docs/b.md'))
      expect(docRow).not.toBeUndefined()
      await act(async () => { docRow!.click() })
      await settle()
      expect(paneTabs(container)[1]!.getAttribute('aria-selected')).toBe('true')
      expect(vi.mocked(api.gitShow).mock.calls.at(-1)?.[2]).toBe('docs/b.md')
      expect(paneOf(container).textContent).toContain('docs/b.md')
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('fetches the commit itself when the graph page did not carry it', async () => {
    const fetched: GitGraphEntry = {
      ...graphEntry(),
      message: 'graph commit subject\n\nfetched details body',
    }
    const info = vi.spyOn(api, 'gitCommitInfo').mockResolvedValue(fetched)
    const openFile = vi.fn()

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      act(() => {
        root.render(createElement(CommitDetailsBody, {
          scope: { sessionId: 'session', cwd: MAIN },
          commitRef: {
            kind: 'commit',
            hash: GRAPH_HASH.slice(0, 7),
            hashFull: GRAPH_HASH,
            subject: GRAPH_SUBJECT,
          },
          graph: null,
          files: [
            {
              path: 'src/a.ts',
              additions: 2,
              deletions: 1,
              binary: false,
              deleted: false,
            },
          ],
          selectedPath: '',
          onOpenFile: openFile,
        }))
      })
      await flushEffects()

      expect(info).toHaveBeenCalledTimes(1)
      const card = container.querySelector<HTMLElement>(`section[aria-label="${t('graphDetails')}"]`)!
      expect(card.querySelector('strong')!.textContent).toBe(GRAPH_SUBJECT)
      expect(card.textContent).toContain('fetched details body')
      const row = card.querySelector<HTMLButtonElement>('[class*="detailFileRow"]')!
      expect(row.textContent).toContain('src/a.ts')
      act(() => { row.click() })
      expect(openFile).toHaveBeenCalledWith('src/a.ts')
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })
})

/**
 * The commit content view's two scoping rules, both regressions from the first
 * cut:
 *  - the blob must be read in the COMMIT's repository (a container workspace
 *    previews child-repo commits, and reading the container repo made every
 *    file look deleted);
 *  - a file the commit deleted is read from the PARENT, not answered with an
 *    empty state.
 */
describe('commit file content: repository scope and deletions', () => {
  it('reads the blob in the commit repository, not the container workspace', async () => {
    mockGit([])
    vi.spyOn(api, 'gitGraph').mockResolvedValue({
      isRepo: true,
      root: CHILD,
      entries: [
        graphEntry(),
      ],
      branches: [
        { ref: 'refs/heads/main', name: 'main', hashFull: GRAPH_HASH },
      ],
      authors: [
        { name: 'Ada', email: 'ada@example.test' },
      ],
      hasMore: false,
      snapshot: 'one',
    })
    vi.spyOn(api, 'gitCommitDiff').mockResolvedValue({ diff: COMMIT_DIFF })
    vi.spyOn(api, 'gitShow').mockResolvedValue({ content: COMMIT_FILE_BODY })

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      act(() => {
        root.render(createElement(ChangesTab, {
          ctx: fakeContext(),
          store: createSidebarStore(),
          // The session lives in the aggregate repo; the graph shows a child.
          scope: { sessionId: 'session', cwd: MAIN },
          tab: { id: 'git', type: 'git', title: 'Changes' },
          visible: true,
          onOpenFile: () => {},
          onOpenDiff: () => {},
        }))
      })
      await flushEffects()
      await openGraphCommit(container)
      await act(async () => { paneTabs(container)[1]!.click() })
      await settle()

      const call = vi.mocked(api.gitShow).mock.calls.at(-1)
      expect(call?.[0]).toMatchObject({ cwd: MAIN, repoRoot: CHILD })
      expect(call?.[1]).toBe(GRAPH_HASH)
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('shows the pre-deletion content of a file the commit removed', async () => {
    mockGit([])
    vi.spyOn(api, 'gitGraph').mockResolvedValue({
      isRepo: true,
      root: MAIN,
      entries: [
        graphEntry(),
      ],
      branches: [
        { ref: 'refs/heads/main', name: 'main', hashFull: GRAPH_HASH },
      ],
      authors: [
        { name: 'Ada', email: 'ada@example.test' },
      ],
      hasMore: false,
      snapshot: 'one',
    })
    vi.spyOn(api, 'gitCommitDiff').mockResolvedValue({ diff: DELETED_DIFF })
    vi.spyOn(api, 'gitShow').mockResolvedValue({ content: DELETED_PARENT_BODY })

    const container = document.createElement('div')
    document.body.append(container)
    const root: Root = createRoot(container)
    try {
      mount(root)
      await flushEffects()
      await openGraphCommit(container)

      // The details row marks the deletion.
      const row = paneOf(container).querySelector<HTMLButtonElement>('[class*="detailFileRow"]')!
      expect(row.textContent).toContain('src/gone.ts')
      expect(row.textContent).toContain(t('diffDeleted'))

      await act(async () => { paneTabs(container)[1]!.click() })
      await settle()

      // The read targets the PARENT revision, and the pane says why.
      const call = vi.mocked(api.gitShow).mock.calls.at(-1)
      expect(call?.[1]).toBe(`${GRAPH_HASH}^`)
      expect(call?.[2]).toBe('src/gone.ts')
      const pane = paneOf(container)
      expect(pane.textContent).toContain(t('commitFileDeleted'))
      expect(pane.textContent).toContain('line one')
      expect(pane.textContent).not.toContain(t('changesNoContent'))
    }
    finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })
})
