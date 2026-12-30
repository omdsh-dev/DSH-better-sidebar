import type { ReactNode } from 'react'
import type { FileViewerProps } from '../../src/client/service.ts'
import type { SidebarTab } from '../../src/client/shell/state.ts'
import type { Context } from '../../src/shared/context-types.ts'
import { createElement, Profiler, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
/**
 * EditorHost (the files window): in merged (in-place) mode a path-less tab
 * renders the empty-state hint with the tree dock open, and the header's
 * tree toggle persists its flag through ctx.betterSidebar.updateTab
 * (meta.treeOpen rides the tab's persisted layout). The editorExplorer pref
 * controls FILE-OPEN behavior — in-place rewrites the current tab via
 * updateTab, split opens a per-path dedupe tab via openSidebarFile — and in
 * split mode a PATH-LESS window becomes the standalone explorer (tree panel
 * only, no editor chrome); file tabs keep the full chrome in both modes.
 */
// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorHost } from '../../src/client/editor/editor-host.tsx'
import { TextEditor } from '../../src/client/editor/text-editor.tsx'
import { createBetterSidebarService } from '../../src/client/service.ts'
import { api } from '../../src/client/shell/api.ts'
import { allLeaves, createSidebarStore } from '../../src/client/shell/state.ts'

// The act() environment flag (React 18.2 reads it before flushing effects).
import { setupReactAct } from '../test-utils.ts'

/**
 * Diagnostics bag for the render wait below: how many `fs.trees` answers the
 * seam has delivered, and when. Kept on `globalThis` because a `vi.mock`
 * factory is hoisted above this module's own bindings.
 */
function treeAnswers(): { calls: number, landedAt: number[] } {
  return (globalThis as unknown as { __treeAnswers?: { calls: number, landedAt: number[] } }).__treeAnswers ??= { calls: 0, landedAt: [] }
}

/**
 * Test script for the tree seam, used by the dropped-answer case below:
 * `slow` lists the 1-based call numbers held until `release` is called (so a
 * refresh tick can land while they are in flight) and `hang` those that never
 * answer at all. On `globalThis` for the same hoisting reason as `treeAnswers`.
 */
function treeScript(): { slow: number[], hang: number[], release?: () => void } {
  return (globalThis as unknown as { __treeScript?: { slow: number[], hang: number[], release?: () => void } }).__treeScript ??= { slow: [], hang: [] }
}

// Layout persistence is process-global: `setSession` hydrates whatever the
// previous case persisted for the same session id, so one case's `treeOpen:
// false` silently decides whether the next case mounts its tree at all. The
// tree seam's call numbers are per-case scripting for the same reason.
beforeEach(() => {
  localStorage.clear()
  const answers = treeAnswers()
  answers.calls = 0
  answers.landedAt = []
  const script = treeScript()
  script.slow = []
  script.hang = []
})

// The tree mounts inside EditorHost in these scenarios, so the api seam must
// answer without a host (the sibling FileTree specs mock it the same way).
vi.mock('../../src/client/shell/api.ts', () => ({
  api: {
    // The tree lists its visible set in ONE batched call.
    fsTrees: async (_scope: unknown, paths: readonly string[]) => {
      const answers = treeAnswers()
      answers.calls += 1
      // The call index must be read BEFORE any await: `calls` keeps moving.
      const index = answers.calls
      const script = treeScript()
      if (script.slow.includes(index))
        await new Promise<void>((resolve) => { script.release = resolve })
      if (script.hang.includes(index))
        await new Promise<never>(() => {})
      const answer = {
        levels: paths.map(path => ({
          path,
          entries: [
            { name: 'sub', path: '/tmp/sub', isDir: true },
            { name: 'a.ts', path: '/tmp/a.ts', isDir: false },
          ],
          truncated: false,
        })),
      }
      answers.landedAt.push(Date.now())
      return answer
    },
    // The shared git-status store polls this; a non-repo answer keeps rows plain.
    gitStatus: async () => ({ isRepo: false, entries: [] }),
    archiveBuild: async () => ({ id: 'ar-1', entries: 1 }),
    archiveStatus: async () => ({ state: 'ready', bytes: 1 }),
    // The host's fs.read route (a viewer with `fetchStrategy: 'fsRead'`). No
    // built-in viewer is registered in these scenarios — `setup()` registers
    // the editor tab type only — so only the case that drives it below reads.
    fsRead: (...args: unknown[]) => fsRead(...args),
    settingsUpdate: vi.fn(async (patch: Record<string, unknown>) => ({
      value: { pluginSettings: patch.pluginSettings },
    })),
    // A `vi.fn` so the external-open cases can drive a refusal: the host route
    // reports a real failure since #412 instead of a silent `{ started: true }`.
    openExternal: vi.fn(async () => ({ started: true })),
  },
  archiveDownloadUrl: () => '/sidebar/archive?id=ar-1',
  downloadUrl: () => '/sidebar/file',
  mediaUrl: () => '/sidebar/file',
  archiveUrl: () => '/sidebar/archive',
  isOutsideWorkspaceMessage: () => false,
}))

/** The `fs.read` answers of the load-path cases (queued per test). */
const fsRead = vi.fn()

setupReactAct()

let sessionSeq = 0
let sessionId: string
beforeEach(() => {
  // Each store persists after 200ms; another test must never restore its tabs.
  sessionId = `editor-home-session-${++sessionSeq}`
  treeAnswers().calls = 0
  treeAnswers().landedAt = []
  treeScript().slow = []
  treeScript().hang = []
  treeScript().release = undefined
  fsRead.mockReset()
})

/**
 * How long a rendered CONDITION may take to appear on a loaded runner.
 *
 * `vi.waitFor` defaults to 1000ms, which is INDEPENDENT of this suite's
 * `testTimeout` (15s — raised for the Windows lane, where real child processes
 * are slow to start). On a saturated 2-core ubuntu runner this file runs in
 * parallel with 184 others and the tree's async level load can miss that first
 * second: the lane failed here at ~1026ms, i.e. exactly the waitFor budget,
 * with the tree still on its loading row.
 *
 * This is still a CONDITION wait, not the "bigger fixed slice of time" the
 * note below warns against: it returns the moment the row renders, and a tree
 * that can never list it still fails the case — just after the budget instead
 * of after 1s.
 *
 * Two raises so far, both the same cause: the ubuntu `ci` lane runs the whole
 * suite in parallel, and a worker can be starved for many seconds while the
 * wall clock keeps moving.
 *  - 1s → 10s: 2026-10-08, the lane failed at 1026ms with the tree still on
 *    its loading row (the macrotask boundary below came out of that one).
 *  - 10s → 20s: 2026-10-12, three separate runs burned the WHOLE 10s — the
 *    assertion read `expected false to be true` at 10008/10025ms while this
 *    file takes ~1s locally. Same class that day: `tests/fs-watch.spec.ts`
 *    hit the SUITE clock (15s, a real `fs.watch` + 150ms debounce) in a local
 *    run under heap pressure — i.e. the worker, not the wait, ran out of
 *    runway. The suite's own clock is now 30s (`vitest.config.ts`).
 *  - 20s → 60s: 2026-10-15, the same two cases in the SAME commit produced a
 *    green run and a red one. Measured on both: this file takes **609ms** in
 *    the green CI run (108ms locally) and **50554ms** in the red one, where
 *    the tree had received its three `fs.trees` answers (all landing before
 *    the wait even started) and still never rendered a row. That is an ~80x
 *    stall of the worker, not a slow wait, so the budget buys margin without
 *    weakening the assertion: a tree that never lists the row still fails.
 * The affected `describe` raises its clock to 120s, so a genuinely missing row
 * still fails on the ASSERTION, never on the test clock.
 *
 * The 2026-10-13 red runs were a different class: `panel=ABSENT` came from a
 * fixture leak (the shared session id let a later case restore `treeOpen=false`
 * from the delayed store write), which the per-case session id below fixes.
 * More waiting could never have repaired that.
 */
const RENDER_WAIT_MS = 60_000

/**
 * Wait until the tree has rendered the row for `name` — the precondition of
 * every tree interaction below.
 *
 * The level cache is filled by an async `fs.trees` answer, so the mount
 * helpers' microtask drains only hand back an interactive tree when that
 * answer happens to land inside them. On a loaded runner the scheduler can
 * defer React's flush past those microtasks, and the tree is then still
 * showing its loading row: the CI failure read `names=` (nothing rendered)
 * or `names=tmp` (the root row only). Wait for the rendered CONDITION, never
 * for a bigger fixed slice of time — a tree that never lists `name` is a real
 * product failure and still fails the case.
 */
async function waitForTreeRow(container: HTMLElement, name: string): Promise<void> {
  // Give the scheduler a MACROTASK boundary first: the mount helpers drain
  // microtasks only, and under load React can defer the tree's level flush
  // past them entirely (the 2026-10-08 failure spent the whole budget waiting
  // for a flush that had not been scheduled yet — it failed at 5044ms with a
  // 5s budget, and passed on the very next run). The condition wait below is
  // unchanged; this just stops the budget from ticking before the deferred
  // work has had any chance to run.
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0) }) })
  const names = (): string[] => [
    ...container.querySelectorAll('[class*="explorerName"]'),
  ]
    .map(el => el.textContent ?? '')
  const startedAt = Date.now()
  try {
    await vi.waitFor(() => {
      const found = [
        ...container.querySelectorAll('[class*="explorerName"]'),
      ]
        .some(el => el.textContent === name)
      expect(found).toBe(true)
    }, { timeout: RENDER_WAIT_MS })
  }
  catch (error) {
    // This failure cost several CI runs to understand once; leave the evidence
    // behind so the next occurrence needs no probe branch.
    const answers = treeAnswers()
    const panel = container.querySelector('[class*="explorer"]')
    console.log(`[editor-host] "${name}" did not render within ${RENDER_WAIT_MS}ms`
      + ` | names=${JSON.stringify(names())}`
      + ` | fsTrees calls=${answers.calls} landedAtMs=${JSON.stringify(answers.landedAt.map(at => at - startedAt))}`
      + ` | text=${JSON.stringify((container.textContent ?? '').slice(0, 200))}`
      + ` | panel=${panel === null
        ? 'ABSENT'
        : panel.outerHTML.slice(0, 900)}`)
    // Separate "the worker was starved and the flush landed late" from "the row
    // never renders at all" — the two need different fixes.
    for (let i = 0; i < 5; i += 1) {
      await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 1000) }) })
      if (names().includes(name)) {
        console.log(`[editor-host] …but it DID render ${(i + 1) * 1000}ms after the budget: the wait was starved, not broken`)
        break
      }
      if (i === 4)
        console.log('[editor-host] …and it never rendered, +5s after the budget')
    }
    throw error
  }
}

/**
 * A store with the seeded editor-home tab (default prefs: separate mode;
 *  merged-mode scenarios re-enable editorExplorer explicitly).
 */
function setup(): {
  store: ReturnType<typeof createSidebarStore>
  ctx: Context
  homeTab: () => SidebarTab
} {
  const store = createSidebarStore()
  const service = createBetterSidebarService(store)
  // The openTab path needs a registered editor descriptor (dedupe by path).
  service.registerTab({
    id: 'editor',
    title: 'Editor',
    dedupeKey: tab => tab.path,
    component: () => null,
  })
  store.setSession(sessionId)
  // The workbench seeds EMPTY (the right panel that used to carry the default
  // files window is DSH's native Sidebar now), so these editor-host scenarios
  // open the path-less files window explicitly — exactly what the shell does
  // when the files page is opened.
  service.openTab({
    type: 'editor',
    title: 'Files',
    meta: { treeOpen: true },
  })
  const homeTab = (): SidebarTab =>
    allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.type === 'editor' && tab.path === undefined)!
  // openSidebarFile reads the session cwd from ctx.sessions.
  const sessionsSnapshot = {
    byId: {
      [sessionId]: { cwd: '/tmp' },
    },
    current: sessionId,
  }
  const ctx = {
    betterSidebar: service,
    get: (name: string) => name === 'betterSidebar'
      ? service
      : undefined,
    sessions: {
      list: {
        subscribe: () => () => {},
        getSnapshot: () => sessionsSnapshot,
      },
    },
  } as unknown as Context
  return { store, ctx, homeTab }
}

/** Mount the host for one tab; returns the container and an unmount helper. */
function mountHost(ctx: Context, store: ReturnType<typeof createSidebarStore>, tab: () => SidebarTab): {
  container: HTMLDivElement
  rerender: () => void
  unmount: () => void
} {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const render = (): void => {
    root.render(createElement(EditorHost, {
      ctx,
      store,
      scope: { sessionId },
      tab: tab(),
      expanded: [],
      revealed: [],
      onToggleDir: () => {},
      onReferenceFile: () => {},
    }))
  }
  act(render)
  return {
    container,
    // The real app re-renders the host with the fresh tab on every store
    // change (Sidebar subscribes); mirror that after mutating the store.
    rerender: () => { act(render) },
    unmount: () => {
      act(() => { root.unmount() })
      container.remove()
    },
  }
}

/**
 * Mount the host AND let the docked tree finish its async level load (the
 * context-menu scenarios need the file row in the DOM). The scope carries the
 * session cwd — without a root the docked tree has nothing to list.
 */
async function mountHostWithTreeWithCwd(
  ctx: Context,
  store: ReturnType<typeof createSidebarStore>,
  tab: () => SidebarTab,
  options: { visible?: boolean, onRender?: () => void } = {},
): Promise<{
  container: HTMLDivElement
  rerender: (visible: boolean) => Promise<void>
  unmount: () => void
}> {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  let visible = options.visible
  const render = async (): Promise<void> => {
    await act(async () => {
      const host = createElement(EditorHost, {
        ctx,
        store,
        scope: { sessionId, cwd: '/tmp' },
        tab: tab(),
        expanded: [],
        revealed: [],
        onToggleDir: () => {},
        onReferenceFile: () => {},
        visible,
      })
      root.render(options.onRender === undefined
        ? host
        : createElement(Profiler, { id: 'editor-host', onRender: options.onRender }, host))
      await Promise.resolve()
      await Promise.resolve()
    })
  }
  await render()
  return {
    container,
    rerender: async (next: boolean) => { visible = next; await render() },
    unmount: () => {
      act(() => { root.unmount() })
      container.remove()
    },
  }
}

/** Type into the controlled path input (native setter) and press Enter. */
function typeAndCommit(input: HTMLInputElement, value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
}

/**
 * Register a viewer that reports an unsaved draft on mount; its report
 *  feeds the editor-dirty registry the switch/close guards read.
 */
function registerDirtyViewer(service: Pick<ReturnType<typeof createBetterSidebarService>, 'registerFileViewer'>): void {
  const DirtyViewer = (viewerProps: FileViewerProps): ReactNode => {
    useEffect(() => {
      viewerProps.onToolbarState?.({
        modes: true,
        mode: 'edit',
        dirty: true,
        editable: true,
        saveState: 'idle',
      })
      // Mount-only: this instance's draft is the report above.
    }, [])
    return null
  }
  service.registerFileViewer({
    id: 'test:dirty',
    exts: ['fake'],
    fetchStrategy: 'none',
    component: DirtyViewer,
  })
}

describe('editorHost (files window)', () => {
  it('a path-less tab renders the empty-state hint with the tree panel open', () => {
    const { store, ctx, homeTab } = setup()
    store.setPrefs({
      ...store.getPrefs(),
      editorExplorer: true,
    })
    const { container, unmount } = mountHost(ctx, store, homeTab)
    try {
      const html = container.innerHTML
      // The empty-state hint renders instead of the viewer loading flow.
      expect(html).toContain('Pick a file from the tree panel')
      expect(html).not.toContain('Loading…')
      // The header carries the path input and the pressed tree toggle; the
      // docked panel (search box) is open by default for path-less tabs.
      expect(container.querySelector('input')).not.toBeNull()
      const toggle = container.querySelector('button[aria-pressed]')
      expect(toggle?.getAttribute('aria-pressed')).toBe('true')
      // No cwd: the embedded tree renders its no-session placeholder
      // instead of touching the network.
      expect(html).toContain('Select a conversation')
    }
    finally {
      unmount()
    }
  })

  it('the tree toggle persists meta.treeOpen through updateTab', () => {
    const { store, ctx, homeTab } = setup()
    store.setPrefs({
      ...store.getPrefs(),
      editorExplorer: true,
    })
    expect(homeTab().meta).toEqual({ treeOpen: true })
    const { container, rerender, unmount } = mountHost(ctx, store, homeTab)
    try {
      act(() => {
        container.querySelector('button[aria-pressed]')!
          .dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      expect(homeTab().meta).toEqual({ treeOpen: false })
      // The store change re-renders the host with the fresh tab (Sidebar's
      // subscription in the real app); the second click flips it back.
      rerender()
      expect(container.querySelector('button[aria-pressed]')?.getAttribute('aria-pressed')).toBe('false')
      act(() => {
        container.querySelector('button[aria-pressed]')!
          .dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      expect(homeTab().meta).toEqual({ treeOpen: true })
    }
    finally {
      unmount()
    }
  })

  it('in-place mode: the path input Enter switches the CURRENT tab (stable id, meta kept)', () => {
    const { store, ctx, homeTab } = setup()
    store.setPrefs({
      ...store.getPrefs(),
      editorExplorer: true,
    })
    const { container, unmount } = mountHost(ctx, store, homeTab)
    try {
      const before = homeTab()
      typeAndCommit(container.querySelector('input')!, '/tmp/a.ts')
      // The same tab id now carries the file (homeTab's path-less finder no
      // longer matches — look the tab up by id).
      const after = allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.id === before.id)!
      expect(after.id).toBe(before.id)
      expect(after.path).toBe('/tmp/a.ts')
      expect(after.title).toBe('a.ts')
      expect(after.meta).toEqual({ treeOpen: true })
      // No new tab landed.
      expect(allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs)).toHaveLength(1)
    }
    finally {
      unmount()
    }
  })

  it('in-place mode: switching files confirms before dropping an unsaved draft', () => {
    const { store, ctx } = setup()
    const service = ctx.betterSidebar
    registerDirtyViewer(service)
    const tabId = 'editor:/tmp/a.fake'
    service.openTab({
      type: 'editor',
      title: 'a.fake',
      path: '/tmp/a.fake',
      id: tabId,
    })
    const fileTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.id === tabId)!
    store.setPrefs({
      ...store.getPrefs(),
      editorExplorer: true,
    })
    const { container, unmount } = mountHost(ctx, store, fileTab)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    try {
      const input = container.querySelector('input')!
      typeAndCommit(input, '/tmp/b.fake')
      // Cancelled: the tab keeps its file (and the mounted draft).
      expect(confirm).toHaveBeenCalledTimes(1)
      expect(fileTab().path).toBe('/tmp/a.fake')
      // Confirmed: the same gesture switches in place.
      confirm.mockReturnValue(true)
      typeAndCommit(input, '/tmp/b.fake')
      expect(confirm).toHaveBeenCalledTimes(2)
      expect(fileTab().path).toBe('/tmp/b.fake')
      expect(fileTab().title).toBe('b.fake')
    }
    finally {
      confirm.mockRestore()
      unmount()
    }
  })

  it('in-place mode: re-opening the same path never asks to discard the draft', () => {
    const { store, ctx } = setup()
    registerDirtyViewer(ctx.betterSidebar)
    const tabId = 'editor:/tmp/a.fake'
    ctx.betterSidebar.openTab({
      type: 'editor',
      title: 'a.fake',
      path: '/tmp/a.fake',
      id: tabId,
    })
    const fileTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.id === tabId)!
    store.setPrefs({
      ...store.getPrefs(),
      editorExplorer: true,
    })
    const { container, unmount } = mountHost(ctx, store, fileTab)
    const confirm = vi.spyOn(window, 'confirm')
    try {
      typeAndCommit(container.querySelector('input')!, '/tmp/a.fake')
      // The same path is not a switch: no prompt, same tab, same file.
      expect(confirm).not.toHaveBeenCalled()
      expect(fileTab().id).toBe(tabId)
      expect(fileTab().path).toBe('/tmp/a.fake')
    }
    finally {
      confirm.mockRestore()
      unmount()
    }
  })

  it('in-place mode: a file another native type claims never asks about the draft', () => {
    const { store, ctx } = setup()
    const service = ctx.betterSidebar
    registerDirtyViewer(service)
    const resources: string[] = []
    const claimedCtx = {
      betterSidebar: service,
      get: (name: string) => {
        if (name === 'betterSidebar')
          return service
        if (name === 'sidebarRightTabs') {
          return {
            candidates: (address: string) => address.endsWith('.drawio')
              ? [
                  { kind: 'drawio' },
                ]
              : [
                  { kind: 'editor' },
                ],
          }
        }
        if (name === 'sidebarRight') {
          return {
            openResource: (address: string) => { resources.push(address) },
          }
        }
        return undefined
      },
      sessions: ctx.sessions,
    } as unknown as Context
    service.openTab({
      type: 'editor',
      title: 'a.fake',
      path: '/tmp/a.fake',
      id: 'editor:/tmp/a.fake',
      meta: { treeOpen: false },
    })
    const fileTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.path === '/tmp/a.fake')!
    store.setPrefs({
      ...store.getPrefs(),
      editorExplorer: true,
    })
    const { container, unmount } = mountHost(claimedCtx, store, fileTab)
    const confirm = vi.spyOn(window, 'confirm')
    try {
      typeAndCommit(container.querySelector('input[placeholder^="File path"]')!, '/tmp/board.drawio')
      // The claiming type opens the file elsewhere; this tab keeps its draft,
      // so there is nothing to confirm.
      expect(confirm).not.toHaveBeenCalled()
      expect(resources).toHaveLength(1)
      expect(fileTab().path).toBe('/tmp/a.fake')
    }
    finally {
      confirm.mockRestore()
      unmount()
    }
  })

  it('split mode: opening another file never asks about the source draft', () => {
    const { store, ctx } = setup()
    registerDirtyViewer(ctx.betterSidebar)
    ctx.betterSidebar.openTab({
      type: 'editor',
      title: 'a.fake',
      path: '/tmp/a.fake',
      id: 'editor:/tmp/a.fake',
    })
    const fileTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.path === '/tmp/a.fake')!
    store.setPrefs({
      ...store.getPrefs(),
      editorExplorer: false,
    })
    const { container, unmount } = mountHost(ctx, store, fileTab)
    const confirm = vi.spyOn(window, 'confirm')
    try {
      typeAndCommit(container.querySelector('input[placeholder^="File path"]')!, '/tmp/b.fake')
      const tabs = allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs)
      // Split mode opens a per-path tab; the source tab and its draft stay put.
      expect(confirm).not.toHaveBeenCalled()
      expect(fileTab().path).toBe('/tmp/a.fake')
      expect(tabs.some(tab => tab.path === '/tmp/b.fake')).toBe(true)
    }
    finally {
      confirm.mockRestore()
      unmount()
    }
  })

  it('in-place mode: a file another native type claims opens THAT type\'s tab, not the editor (#695)', () => {
    const { store, ctx } = setup()
    const service = ctx.betterSidebar
    // A host whose tab registry ranks a third-party `.drawio` canvas above
    // this plugin's editor (a longer pattern in the same `extension` band
    // wins), and whose native surface records the hand-off.
    const resources: string[] = []
    const claimedCtx = {
      betterSidebar: service,
      get: (name: string) => {
        if (name === 'betterSidebar')
          return service
        if (name === 'sidebarRightTabs') {
          return {
            candidates: (address: string) => address.endsWith('.drawio')
              ? [
                  { kind: 'drawio' },
                ]
              : [
                  { kind: 'editor' },
                ],
          }
        }
        if (name === 'sidebarRight') {
          return {
            openResource: (address: string) => { resources.push(address) },
          }
        }
        return undefined
      },
      sessions: ctx.sessions,
    } as unknown as Context
    store.setPrefs({
      ...store.getPrefs(),
      editorExplorer: true,
    })
    service.openTab({
      type: 'editor',
      title: 'a.ts',
      path: '/tmp/a.ts',
      id: 'editor:/tmp/a.ts',
      meta: { treeOpen: false },
    })
    const fileTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.path === '/tmp/a.ts')!
    const { container, unmount } = mountHost(claimedCtx, store, fileTab)
    try {
      typeAndCommit(container.querySelector('input[placeholder^="File path"]')!, '/tmp/board.drawio')
      // The claiming type received the file's session-scoped address…
      expect(resources).toHaveLength(1)
      expect(resources[0]).toContain(sessionId)
      expect(resources[0]).toContain('board.drawio')
      // …and the editor tab was NOT switched in place (its file is unchanged).
      expect(fileTab().path).toBe('/tmp/a.ts')
      expect(fileTab().title).toBe('a.ts')
    }
    finally {
      unmount()
    }
  })

  it('split mode: a file tab\'s path input Enter opens a NEW per-path tab; the source tab keeps its path', () => {
    const { store, ctx } = setup()
    store.setPrefs({
      ...store.getPrefs(),
      editorExplorer: false,
    })
    ctx.betterSidebar.openTab({
      type: 'editor',
      title: 'a.ts',
      path: '/tmp/a.ts',
      id: 'editor:/tmp/a.ts',
    })
    const fileTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.path === '/tmp/a.ts')!
    const { container, unmount } = mountHost(ctx, store, fileTab)
    try {
      typeAndCommit(container.querySelector('input[placeholder^="File path"]')!, '/tmp/b.ts')
      const tabs = allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs)
      // home + a.ts + b.ts
      expect(tabs).toHaveLength(3)
      expect(fileTab().path).toBe('/tmp/a.ts')
      const opened = tabs.find(tab => tab.path === '/tmp/b.ts')!
      expect(opened.type).toBe('editor')
      expect(opened.title).toBe('b.ts')
      expect(opened.id).toBe('editor:/tmp/b.ts')
    }
    finally {
      unmount()
    }
  })

  it('split mode: the path-less window is the standalone explorer (tree only, no chrome)', () => {
    const { store, ctx, homeTab } = setup()
    store.setPrefs({
      ...store.getPrefs(),
      editorExplorer: false,
    })
    const { container, unmount } = mountHost(ctx, store, homeTab)
    try {
      // No editor chrome: no path input, no tree toggle, no resize handle.
      expect(container.querySelector('input[placeholder^="File path"]')).toBeNull()
      expect(container.querySelector('button[aria-pressed]')).toBeNull()
      expect(container.querySelector('[role="separator"]')).toBeNull()
      // The tree panel fills the whole window — its search box is the only
      // input, and (no cwd) the tree shows its no-session placeholder.
      expect(container.querySelector('input[placeholder^="Search files"]')).not.toBeNull()
      expect(container.innerHTML).toContain('Select a conversation')
    }
    finally {
      unmount()
    }
  })

  it('split mode: a file tab keeps the full chrome (path input + tree toggle + dock)', () => {
    const { store, ctx } = setup()
    store.setPrefs({
      ...store.getPrefs(),
      editorExplorer: false,
    })
    ctx.betterSidebar.openTab({
      type: 'editor',
      title: 'a.ts',
      path: '/tmp/a.ts',
      id: 'editor:/tmp/a.ts',
      meta: { treeOpen: true },
    })
    const fileTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.path === '/tmp/a.ts')!
    const { container, unmount } = mountHost(ctx, store, fileTab)
    try {
      expect(container.querySelector('input[placeholder^="File path"]')).not.toBeNull()
      expect(container.querySelector('button[aria-pressed]')?.getAttribute('aria-pressed')).toBe('true')
      expect(container.querySelector('[role="separator"]')).not.toBeNull()
    }
    finally {
      unmount()
    }
  })

  it('dragging the panel edge resizes the dock and persists meta.treeWidth on release', async () => {
    const { store, ctx, homeTab } = setup()
    store.setPrefs({
      ...store.getPrefs(),
      editorExplorer: true,
    })
    const { container, unmount } = mountHost(ctx, store, homeTab)
    try {
      const handle = container.querySelector('[role="separator"]')!
      expect(handle).not.toBeNull()
      // The dock starts at the default width.
      const dock = handle.parentElement!
      expect(dock.style.width).toBe('240px')
      // Drag the left edge LEFT by 100px → the right-docked panel widens.
      // Pointer capture keeps move/up on the handle (jsdom: MouseEvent with
      // pointer* type names; setPointerCapture is absent and skipped).
      // Moves are batched to one application per frame (#315), so flush the
      // pending frame before asserting the width.
      act(() => {
        handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 300 }))
        handle.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 200 }))
      })
      await act(async () => {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      })
      expect(dock.style.width).toBe('340px')
      // Release: the drag state clears and the width persists on the tab.
      act(() => { handle.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 200 })) })
      expect(homeTab().meta).toEqual({ treeOpen: true, treeWidth: 340 })
    }
    finally {
      unmount()
    }
  })

  it('the header hosts the viewer toolbar (mode toggle / dirty dot / save / find)', () => {
    const { store, ctx } = setup()
    const service = ctx.betterSidebar
    const calls: string[] = []
    // A viewer with a hoisted toolbar (the TextEditor contract): register
    // commands and report the state once on mount. Capitalized so the hooks
    // rules recognize it as a component.
    const FakeViewer = (viewerProps: FileViewerProps): ReactNode => {
      useEffect(() => {
        viewerProps.onToolbarControls?.({
          setMode: (next) => { calls.push(`mode:${next}`) },
          save: () => { calls.push('save') },
          search: () => { calls.push('search') },
        })
        viewerProps.onToolbarState?.({
          modes: true,
          mode: 'preview',
          dirty: true,
          editable: true,
          saveState: 'idle',
        })
        return () => { viewerProps.onToolbarControls?.(null) }
        // Mount-only: re-running would re-fire the toolbar registration.
      }, [])
      return null
    }
    service.registerFileViewer({
      id: 'test:fake',
      exts: ['fake'],
      fetchStrategy: 'none',
      component: FakeViewer,
    })
    service.openTab({
      type: 'editor',
      title: 'x.fake',
      path: '/tmp/x.fake',
      id: 'editor:/tmp/x.fake',
    })
    const fileTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.path === '/tmp/x.fake')!
    const { container, unmount } = mountHost(ctx, store, fileTab)
    try {
      // Mode toggle + dirty dot + save button sit in the header row.
      const header = container.querySelector('input')!.parentElement!
      const buttons = [
        ...header.querySelectorAll('button'),
      ]
      expect(buttons.map(b => b.textContent)).toContain('Preview')
      expect(buttons.map(b => b.textContent)).toContain('Edit')
      expect(header.querySelector('button[aria-label="Save"]')).not.toBeNull()
      expect(header.querySelector('button[aria-label="Find"]')).not.toBeNull()
      expect(header.querySelector('[title="Unsaved"]')).not.toBeNull()
      // The header commands reach the viewer's registered controls.
      act(() => { buttons.find(b => b.textContent === 'Edit')!.click() })
      act(() => { header.querySelector<HTMLButtonElement>('button[aria-label="Save"]')!.click() })
      act(() => { header.querySelector<HTMLButtonElement>('button[aria-label="Find"]')!.click() })
      expect(calls).toEqual(['mode:edit', 'save', 'search'])
    }
    finally {
      unmount()
    }
  })

  it('offers find in the host header and flips a markdown preview to edit (#1214)', async () => {
    const { store, ctx } = setup()
    const service = ctx.betterSidebar
    // The REAL text editor, hoisted into this host's header. A markdown file
    // starts in preview — a surface with no find of its own — so the header's
    // find must flip to edit before opening CodeMirror's search panel.
    service.registerFileViewer({
      id: 'markdown',
      exts: ['md'],
      fetchStrategy: 'fsRead',
      component: TextEditor,
    })
    fsRead.mockResolvedValueOnce({ kind: 'text', content: '# Title\n\nneedle here\n', size: 22 })
    service.openTab({
      type: 'editor',
      title: 'a.md',
      path: '/tmp/a.md',
      id: 'editor:/tmp/a.md',
    })
    const fileTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.path === '/tmp/a.md')!
    const { container, unmount } = mountHost(ctx, store, fileTab)
    try {
      // Settle the mocked fs.read → the viewer mount → its toolbar report.
      await act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) })
      const header = container.querySelector('input')!.parentElement!
      const find = header.querySelector<HTMLButtonElement>('button[aria-label="Find"]')
      expect(find, 'the host header exposes the find command').not.toBeNull()
      const modeButton = (label: string): HTMLButtonElement =>
        [
          ...container.querySelectorAll('button'),
        ].find(button => button.textContent === label) as HTMLButtonElement
      // The mode strip marks the active tab with `aria-selected` (the shared
      // Tabs component keeps one class list for every tab).
      expect(modeButton('Preview').getAttribute('aria-selected')).toBe('true')
      expect(modeButton('Edit').getAttribute('aria-selected')).toBe('false')
      expect(container.querySelector('.cm-search')).toBeNull()

      act(() => { find!.click() })
      expect(container.querySelector('.cm-search'), 'the find button opens the search panel').not.toBeNull()
      // The preview→edit hop: the panel lives in the CodeMirror surface.
      expect(modeButton('Edit').getAttribute('aria-selected')).toBe('true')
      expect(modeButton('Preview').getAttribute('aria-selected')).toBe('false')
    }
    finally {
      unmount()
    }
  })

  it('keeps the find button after preview reload remounts the viewer (#1526)', async () => {
    const { store, ctx } = setup()
    const service = ctx.betterSidebar
    service.registerFileViewer({
      id: 'markdown',
      exts: ['md'],
      fetchStrategy: 'fsRead',
      component: TextEditor,
    })
    fsRead.mockResolvedValue({ kind: 'text', content: '# Title\n\nneedle here\n', size: 22 })
    service.openTab({
      type: 'editor',
      title: 'a.md',
      path: '/tmp/a.md',
      id: 'editor:/tmp/a.md',
    })
    const fileTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.path === '/tmp/a.md')!
    const { container, unmount } = mountHost(ctx, store, fileTab)
    try {
      await act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) })
      const header = container.querySelector('input')!.parentElement!
      const find = (): HTMLButtonElement | null => header.querySelector<HTMLButtonElement>('button[aria-label="Find"]')
      const modeButton = (label: string): HTMLButtonElement =>
        [
          ...container.querySelectorAll('button'),
        ].find(button => button.textContent === label) as HTMLButtonElement

      expect(find(), 'the host header exposes the find command').not.toBeNull()
      act(() => { find()!.click() })
      expect(container.querySelector('.cm-search')).not.toBeNull()
      expect(modeButton('Edit').getAttribute('aria-selected')).toBe('true')

      // Returning to preview remounts the viewer. Its toolbar report is the
      // same as before, so only the controls registration can bring the find
      // button back — reading controlsRef during render cannot.
      act(() => { modeButton('Preview').click() })
      await act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) })
      expect(modeButton('Preview').getAttribute('aria-selected')).toBe('true')
      expect(find(), 'find stays available after the preview reload').not.toBeNull()
      act(() => { find()!.click() })
      expect(container.querySelector('.cm-search')).not.toBeNull()
      expect(modeButton('Edit').getAttribute('aria-selected')).toBe('true')
    }
    finally {
      unmount()
    }
  })

  it('hosts the markdown Live tab and the font stepper between the path input and the mode strip', async () => {
    const { store, ctx } = setup()
    const service = ctx.betterSidebar
    service.registerFileViewer({
      id: 'markdown',
      exts: ['md', 'markdown', 'mdx'],
      fetchStrategy: 'fsRead',
      component: TextEditor,
    })
    fsRead.mockResolvedValue({ kind: 'text', content: '# Title\n\nbody text\n', size: 20 })
    service.openTab({
      type: 'editor',
      title: 'a.md',
      path: '/tmp/a.md',
      id: 'editor:/tmp/a.md',
    })
    const fileTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.path === '/tmp/a.md')!
    const { container, unmount } = mountHost(ctx, store, fileTab)
    try {
      await act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) })
      const header = container.querySelector('input')!.parentElement!
      const pathInput = header.querySelector('input')!
      const stepper = header.querySelector<HTMLElement>('[data-md-font-stepper]')
      const tablist = header.querySelector<HTMLElement>('[role="tablist"]')
      expect(stepper, 'editable markdown shows the font stepper in the host header').not.toBeNull()
      expect(tablist).not.toBeNull()
      // Path input -> font stepper -> mode strip (issue #1153's placement).
      expect(pathInput.compareDocumentPosition(stepper!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(stepper!.compareDocumentPosition(tablist!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      const tabs = (): HTMLButtonElement[] => [
        ...header.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
      ]
      expect(tabs().map(tab => tab.textContent)).toEqual(['Preview', 'Live', 'Edit'])
      expect(tabs()[0]!.getAttribute('aria-selected')).toBe('true')
      const value = (): string => stepper!.querySelector('[data-md-font-value]')?.textContent ?? ''
      expect(value()).toBe('13px')
      expect(fsRead.mock.calls.length).toBe(1)

      // Preview steps its own size to 14px.
      act(() => { stepper!.querySelector<HTMLButtonElement>('[data-md-font-action="increase"]')!.click() })
      expect(value()).toBe('14px')
      expect(store.getPrefs().pluginSettings.markdown).toMatchObject({ previewFontPx: 14, editFontPx: 13 })

      // Switching to Live and to Edit never reloads/remounts the editor.
      const liveTab = (): HTMLButtonElement => tabs().find(tab => tab.id.endsWith(':live'))!
      const editTab = (): HTMLButtonElement => tabs().find(tab => tab.id.endsWith(':edit'))!
      act(() => { liveTab().click() })
      expect(liveTab().getAttribute('aria-selected')).toBe('true')
      expect(stepper!.getAttribute('data-md-font-stepper')).toBe('edit')
      expect(value()).toBe('13px')
      expect(fsRead.mock.calls.length).toBe(1)
      // Live uses and edits the edit-surface size, leaving preview at 14px.
      act(() => { stepper!.querySelector<HTMLButtonElement>('[data-md-font-action="increase"]')!.click() })
      expect(value()).toBe('14px')
      act(() => { liveTab().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
      expect(document.activeElement).toBe(editTab())
      expect(value()).toBe('14px')
      expect(fsRead.mock.calls.length).toBe(1)
      act(() => { stepper!.querySelector<HTMLButtonElement>('[data-md-font-action="increase"]')!.click() })
      expect(value()).toBe('15px')
      expect(store.getPrefs().pluginSettings.markdown).toMatchObject({ previewFontPx: 14, editFontPx: 15 })

      // Back to Preview: its own 14px is remembered, and the clean flip
      // reloads the preview from disk once.
      act(() => { tabs().find(tab => tab.id.endsWith(':preview'))!.click() })
      expect(stepper!.getAttribute('data-md-font-stepper')).toBe('preview')
      expect(value()).toBe('14px')
      await act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) })
      expect(fsRead.mock.calls.length).toBe(2)
    }
    finally {
      unmount()
    }
  })

  it('the header hides the save button for a file above the editable threshold (#732)', () => {
    const { store, ctx } = setup()
    const service = ctx.betterSidebar
    // The TextEditor contract reports `largeFile` alongside `editable`; the
    // host's merged header must not offer save while there is no document to
    // save — the viewer is the read-only paged preview and fs.write would
    // replace the file with a page.
    let report: ((largeFile: boolean) => void) | undefined
    const FakeViewer = (viewerProps: FileViewerProps): ReactNode => {
      useEffect(() => {
        viewerProps.onToolbarControls?.({
          setMode: () => {},
          save: () => {},
        })
        viewerProps.onToolbarState?.({
          modes: true,
          mode: 'preview',
          dirty: false,
          editable: true,
          largeFile: true,
          saveState: 'idle',
        })
        report = (largeFile) => {
          viewerProps.onToolbarState?.({
            modes: true,
            mode: 'preview',
            dirty: false,
            editable: true,
            largeFile,
            saveState: 'idle',
          })
        }
        return () => { viewerProps.onToolbarControls?.(null) }
        // Mount-only: re-running would re-fire the toolbar registration.
      }, [])
      return null
    }
    service.registerFileViewer({
      id: 'test:fake',
      exts: ['fake'],
      fetchStrategy: 'none',
      component: FakeViewer,
    })
    service.openTab({
      type: 'editor',
      title: 'big.fake',
      path: '/tmp/big.fake',
      id: 'editor:/tmp/big.fake',
    })
    const fileTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.path === '/tmp/big.fake')!
    const { container, unmount } = mountHost(ctx, store, fileTab)
    try {
      const header = container.querySelector('input')!.parentElement!
      expect(header.querySelector('button[aria-label="Save"]')).toBeNull()
      // This viewer registers no search command, so the header offers no find.
      expect(header.querySelector('button[aria-label="Find"]')).toBeNull()
      // A read that hands the document over re-enables saving.
      act(() => { report!(false) })
      expect(header.querySelector('button[aria-label="Save"]')).not.toBeNull()
      expect(header.querySelector('button[aria-label="Find"]'), 'still no search command').toBeNull()
    }
    finally {
      unmount()
    }
  })

  it('a too-large read reaches the viewer as largeFile, with no document', async () => {
    const { store, ctx } = setup()
    const service = ctx.betterSidebar
    // End to end through the host's load path: the host's fs.read answer is
    // `too-large`, so the matched fsRead viewer is rendered with the size and
    // `largeFile` — never with content (see editor-load.ts; the viewer side is
    // pinned in editor-large-file.spec.tsx).
    const size = 6 * 1024 * 1024
    let seen: FileViewerProps | undefined
    const FakeViewer = (viewerProps: FileViewerProps): ReactNode => {
      seen = viewerProps
      return createElement('div', null, 'paged-preview')
    }
    service.registerFileViewer({
      id: 'test:big',
      exts: ['big'],
      fetchStrategy: 'fsRead',
      component: FakeViewer,
    })
    fsRead.mockResolvedValueOnce({
      kind: 'too-large',
      size,
      head: 'e30=',
      reason: 'size',
    })
    service.openTab({
      type: 'editor',
      title: 'big.big',
      path: '/tmp/big.big',
      id: 'editor:/tmp/big.big',
    })
    const fileTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.path === '/tmp/big.big')!
    const { container, unmount } = mountHost(ctx, store, fileTab)
    try {
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(container.textContent).toContain('paged-preview')
      expect(fsRead).toHaveBeenCalledWith(expect.anything(), '/tmp/big.big')
      expect(seen?.largeFile).toEqual({ size, reason: 'size' })
      expect(seen?.size).toBe(size)
      expect(seen?.content, 'the document is not handed over').toBeUndefined()
    }
    finally {
      unmount()
    }
  })

  it('a directory opened as a file falls back to the folder window (#1029)', async () => {
    const { store, ctx } = setup()
    const service = ctx.betterSidebar
    // The chat file-link route and the native sidebar_open route can hand the
    // editor a DIRECTORY path with no meta.dir (issue #1029). The host answers
    // the fs.read with its dedicated directory code; the tab must promote
    // itself to the folder window instead of rendering the raw host error.
    // The source path is RELATIVE on purpose: that is the spelling a chat link
    // carries. A promotion that roots the tree at that relative path lists the
    // level under the host-resolved ABSOLUTE key, so the root would sit on its
    // loading placeholder forever — the promotion must absolutize first.
    service.registerFileViewer({
      id: 'test:dir-read',
      exts: [],
      fetchStrategy: 'fsRead',
      component: () => null,
    })
    fsRead.mockRejectedValueOnce({ code: 'fs-directory', message: '"/tmp/src" is a directory' })
    service.openTab({
      type: 'editor',
      title: 'src',
      path: 'src',
      id: 'editor:src',
    })
    const tab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(candidate => candidate.id === 'editor:src')!
    const { container, rerender, unmount } = mountHost(ctx, store, tab)
    try {
      await act(async () => {
        await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
      })
      expect(fsRead).toHaveBeenCalledWith(expect.anything(), 'src')
      // The fallback persisted the folder flag exactly like a sidebar_open
      // folder seed would have, and resolved the relative path against the
      // session cwd (`/tmp` in setup()) before rooting the tree.
      expect(tab().path).toBe('/tmp/src')
      expect(tab().meta).toEqual({ dir: true })
      rerender()
      expect(container.querySelector('input[placeholder^="Search files"]')).not.toBeNull()
      expect(container.textContent).not.toContain('is a directory')
    }
    finally {
      unmount()
    }
  })

  it('a Windows session root normalizes the promoted folder root to backslashes (#1029)', async () => {
    const { store, ctx } = setup()
    const service = ctx.betterSidebar
    // A chat file address carries a `/`-separated session-relative path. Joined
    // onto a Windows cwd it must not keep the mixed spelling: the host keys
    // every listing by its `path.resolve`'d absolute path while FileTree keys
    // levels by the requested root, so mixed separators would leave the root on
    // its "Loading…" placeholder forever.
    const snapshot = (ctx.sessions as unknown as {
      list: { getSnapshot: () => { byId: Record<string, { cwd: string }> } }
    }).list.getSnapshot()
    snapshot.byId[sessionId]!.cwd = 'C:\\work'
    service.registerFileViewer({
      id: 'test:dir-read-win',
      exts: [],
      fetchStrategy: 'fsRead',
      component: () => null,
    })
    fsRead.mockRejectedValueOnce({ code: 'fs-directory', message: '"C:\\work\\src" is a directory' })
    service.openTab({
      type: 'editor',
      title: 'src',
      path: 'src',
      id: 'editor:win-src',
    })
    const tab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(candidate => candidate.id === 'editor:win-src')!
    const { container, rerender, unmount } = mountHost(ctx, store, tab)
    try {
      await act(async () => {
        await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
      })
      expect(fsRead).toHaveBeenCalledWith(expect.anything(), 'src')
      expect(tab().path).toBe('C:\\work\\src')
      expect(tab().meta).toEqual({ dir: true })
      rerender()
      expect(container.querySelector('input[placeholder^="Search files"]')).not.toBeNull()
      expect(container.textContent).not.toContain('is a directory')
    }
    finally {
      unmount()
    }
  })

  it('a folder tab (meta.dir) renders the tree rooted at the folder, no editor chrome', () => {
    const { store, ctx } = setup()
    ctx.betterSidebar!.openTab({
      type: 'editor',
      title: 'src',
      path: '/work/src',
      id: 'editor:/work/src',
      meta: { dir: true },
    }, { sessionId })
    const dirTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.path === '/work/src')!
    const { container, unmount } = mountHost(ctx, store, dirTab)
    try {
      const html = container.innerHTML
      // The folder window is the full tree surface: the folder basename is
      // the tree root row and the search box is present; the editor empty
      // hint and the file path input are NOT.
      expect(html).toContain('src')
      expect(html).toContain('Search files by name…')
      expect(html).not.toContain('Pick a file from the tree panel')
      expect(html).not.toContain('File path (relative')
    }
    finally {
      unmount()
    }
  })
})

describe('unsupported file viewer recommendations', () => {
  function withPluginManager(ctx: Context): void {
    const read = ctx.get as (name: string) => unknown
    const manager = {
      listBundles: async () => ({
        ok: true as const,
        value: [],
      }),
      installBundle: async () => ({
        ok: true as const,
        value: {
          application: 'applied' as const,
        },
      }),
      setBundleEnabled: async () => ({
        ok: true as const,
        value: {
          application: 'applied' as const,
        },
      }),
    }
    ;(ctx as unknown as { get: (name: string) => unknown }).get = (name: string) =>
      name === 'remote:pluginManager'
        ? manager
        : read.call(ctx, name)
  }

  async function mountBinaryFile(path: string, withManager = false): Promise<{
    container: HTMLDivElement
    unmount: () => void
  }> {
    const { store, ctx } = setup()
    const service = ctx.betterSidebar
    if (withManager)
      withPluginManager(ctx)
    service.registerFileViewer({
      id: 'test:binary-catchall',
      exts: [],
      priority: -100,
      fetchStrategy: 'fsRead',
      component: () => null,
    })
    fsRead.mockResolvedValue({ kind: 'binary', size: 4, head: 'AAAA' })
    service.openTab({
      type: 'editor',
      title: 'robot.glb',
      path,
      id: `editor:${path}`,
    })
    const fileTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.path === path)!
    const mounted = mountHost(ctx, store, fileTab)
    await act(async () => {
      await new Promise((resolve) => { setTimeout(resolve, 0) })
    })
    return mounted
  }

  it('renders the matching recommendation card with an Install action over the binary pane', async () => {
    const { container, unmount } = await mountBinaryFile('/tmp/robot.glb', true)
    try {
      expect(container.textContent).toContain('This file type cannot be previewed')
      const card = container.querySelector('[data-viewer-recommendation]')
      expect(card).not.toBeNull()
      const entry = card!.querySelector('[data-viewer-recommendation-entry="@local/dsh-3d-viewer"]')
      expect(entry).not.toBeNull()
      const install = entry!.querySelector('[data-viewer-recommend-action="@local/dsh-3d-viewer"]') as HTMLButtonElement | null
      expect(install?.textContent).toBe('Install')
    }
    finally {
      unmount()
    }
  })

  it('omits the recommendation card when no catalog viewer matches the binary type', async () => {
    const { container, unmount } = await mountBinaryFile('/tmp/archive.unknown', true)
    try {
      expect(container.textContent).toContain('This file type cannot be previewed')
      expect(container.querySelector('[data-viewer-recommendation]')).toBeNull()
    }
    finally {
      unmount()
    }
  })
})

/**
 * Context-menu actions of a NATIVE tab's tree panel.
 *
 * "Open to the Side" must reach the host's own split, not the plugin's bottom
 * workbench: a native right-Sidebar tab is absent from `bottomSplits`, so the
 * old code fell through to `firstLeaf` — a pane the user had not expanded,
 * i.e. "the menu item does nothing".
 *
 * "Open with" rows hand the launch to the host route; since #412 that route
 * reports a real failure instead of a silent `{ started: true }`, so a refused
 * launch must reach the tree's error strip (console-only feedback was the
 * reported "no reaction").
 */
// 35s clock: the tree wait above budgets 20s (and reports for 5s more when it
// expires), so the ASSERTION stays the thing that fails, not the test clock.
describe('editorHost native-tab context-menu actions', { timeout: 120_000 }, () => {
  /** A service whose openTab calls are recorded (surface undefined = native). */
  function spyService(store: ReturnType<typeof createSidebarStore>): {
    service: ReturnType<typeof createBetterSidebarService>
    opens: Array<{ type: string, path?: string, target?: string }>
  } {
    const service = createBetterSidebarService(store)
    const opens: Array<{ type: string, path?: string, target?: string }> = []
    const real = service.openTab.bind(service)
    service.openTab = ((seed, scope) => {
      opens.push({
        type: seed.type,
        ...(seed.path === undefined
          ? {}
          : { path: seed.path }),
        ...(seed.target === undefined
          ? {}
          : { target: seed.target }),
      })
      real(seed, scope)
    }) as typeof service.openTab
    return { service, opens }
  }

  /** The fake client ctx (service + session feed); cwd matches api.fsTree. */
  function fakeCtx(service: ReturnType<typeof createBetterSidebarService>): Context {
    const sessionsSnapshot = {
      byId: {
        [sessionId]: { cwd: '/tmp' },
      },
      current: sessionId,
    }
    return {
      betterSidebar: service,
      get: (name: string) => name === 'betterSidebar'
        ? service
        : undefined,
      sessions: {
        list: {
          subscribe: () => () => {},
          getSnapshot: () => sessionsSnapshot,
        },
      },
    } as unknown as Context
  }

  /** Mount a native-hosting editor window whose tab is NOT in bottomSplits. */
  async function mountNative(ctx: Context, store: ReturnType<typeof createSidebarStore>, service: ReturnType<typeof createBetterSidebarService>): Promise<{
    container: HTMLDivElement
    unmount: () => void
  }> {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    // The tab record the native seat hands the component: an editor window for
    // /tmp/a.ts whose id never enters the plugin's own layout.
    const nativeTab: SidebarTab = {
      id: 'native-editor-1',
      type: 'editor',
      title: 'a.ts',
      path: '/tmp/a.ts',
      meta: { treeOpen: true },
    }
    await act(async () => {
      root.render(createElement(EditorHost, {
        ctx,
        store,
        // The tree needs a root: the real seat hands the session cwd in scope.
        scope: { sessionId, cwd: '/tmp' },
        visible: true,
        tab: nativeTab,
        expanded: [],
        revealed: [],
        onToggleDir: () => {},
        onReferenceFile: () => {},
      }))
      await Promise.resolve()
      await Promise.resolve()
    })
    void service
    return {
      container,
      unmount: () => {
        act(() => { root.unmount() })
        container.remove()
      },
    }
  }

  function clickOpenToSide(container: HTMLDivElement): void {
    const row = [
      ...container.querySelectorAll<HTMLElement>('[role="button"]'),
    ]
      .find(el => el.querySelector('[class*="explorerName"]')?.textContent === 'a.ts')
    if (row === undefined) {
      throw new Error(`file row not found; names=${[
        ...container.querySelectorAll('[class*="explorerName"]'),
      ].map(el => el.textContent).join('|')}; html=${container.innerHTML.slice(0, 400)}`)
    }
    act(() => {
      row.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 20,
        clientY: 30,
      }))
    })
    const item = [
      ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    ]
      .find(el => el.textContent?.trim() === 'Open to the Side')
    if (item === undefined)
      throw new Error('side-open menu item not found')
    act(() => { item.click() })
  }

  function tabCount(store: ReturnType<typeof createSidebarStore>): number {
    return allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).length
  }

  it('asks the service for a side open and leaves the bottom workbench untouched', async () => {
    const store = createSidebarStore()
    const { service, opens } = spyService(store)
    service.registerTab({
      id: 'editor',
      title: 'Editor',
      dedupeKey: tab => tab.path,
      component: () => null,
    })
    store.setSession(sessionId)
    // A native surface is what makes the service native-hosted at all: the
    // fake records what the service asks of the host (the real one forwards to
    // `ctx.sidebarRight`).
    const placed: Array<{ address: string, preferNewPane?: boolean, revealIfOpened?: boolean }> = []
    service.setSurface({
      openTab: () => {},
      openResource: (input) => {
        placed.push({
          address: input.address,
          ...(input.preferNewPane === undefined
            ? {}
            : { preferNewPane: input.preferNewPane }),
          revealIfOpened: input.revealIfOpened,
        })
      },
      fileAddress: (sessionId, cwd, path) => `dsh-resource://file/${sessionId}${path}`,
      close: () => undefined,
      update: () => false,
      activate: () => false,
      has: () => false,
    })
    const ctx = fakeCtx(service)
    const { container, unmount } = await mountNative(ctx, store, service)
    try {
      const before = tabCount(store)
      await waitForTreeRow(container, 'a.ts')
      clickOpenToSide(container)
      // 1) EditorHost routed the gesture to the service with the side target…
      expect(opens).toContainEqual({ type: 'editor', path: '/tmp/a.ts', target: 'side' })
      // 2) …and the service asked the HOST for a second pane, permitting a
      //    duplicate resource so a split really happens.
      expect(placed).toHaveLength(1)
      expect(placed[0]).toMatchObject({
        address: expect.stringContaining('/tmp/a.ts'),
        preferNewPane: true,
        revealIfOpened: false,
      })
      // 3) The bottom workbench is untouched: the open went to the host.
      expect(tabCount(store)).toBe(before)
    }
    finally {
      unmount()
    }
  })

  it('a listing dropped by a refresh tick does not strand the level on "Loading…"', async () => {
    // The tick arrives while the first listing is in flight, so that answer is
    // stale and must be dropped — and the forced re-list the tick triggers is
    // made to hang, so NOTHING else can settle the level. Before the fix the
    // dropped answer left its `{}` placeholder behind and the level was never
    // retried: the tree stayed on its loading row forever (this is the shape
    // the ubuntu lane reported: answers delivered, `names=[]`, no row at all).
    const script = treeScript()
    script.slow = [1]
    script.hang = [2]
    const store = createSidebarStore()
    const { service } = spyService(store)
    service.registerTab({
      id: 'editor',
      title: 'Editor',
      dedupeKey: tab => tab.path,
      component: () => null,
    })
    store.setSession(sessionId)
    store.setPrefs({
      ...store.getPrefs(),
      editorExplorer: false,
    })
    service.openTab({
      type: 'editor',
      title: 'a.ts',
      path: '/tmp/a.ts',
      id: 'editor:/tmp/a.ts',
      meta: { treeOpen: true },
    })
    const fileTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.path === '/tmp/a.ts')!
    const { container, unmount } = await mountHostWithTreeWithCwd(fakeCtx(service) as unknown as Context, store, fileTab)
    try {
      // Hold the first answer until focus has started the forced re-list.
      expect(treeAnswers().calls).toBe(1)
      await act(async () => { window.dispatchEvent(new Event('focus')) })
      expect(treeAnswers().calls).toBe(2)
      await act(async () => { script.release!() })
      await waitForTreeRow(container, 'a.ts')
      expect(treeAnswers().calls).toBe(3)
      expect(treeAnswers().landedAt).toHaveLength(2)
    }
    finally {
      script.release?.()
      script.slow = []
      script.hang = []
      unmount()
    }
  })

  it('a parked tree ignores window focus and re-lists the watched set once on return', async () => {
    // The host keeps every visited tab body mounted, so a hidden tree used to
    // answer every window focus with a forced full re-list (one per mounted
    // panel). It must stay silent while parked and catch up in ONE batch.
    let commits = 0
    const store = createSidebarStore()
    const { service } = spyService(store)
    service.registerTab({
      id: 'editor',
      title: 'Editor',
      dedupeKey: (tab: SidebarTab) => tab.path,
      component: () => null,
    })
    store.setSession(sessionId)
    store.setPrefs({
      ...store.getPrefs(),
      editorExplorer: false,
    })
    service.openTab({
      type: 'editor',
      title: 'a.ts',
      path: '/tmp/a.ts',
      id: 'editor:/tmp/a.ts',
      meta: { treeOpen: true },
    })
    const fileTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.path === '/tmp/a.ts')!
    const { container, rerender, unmount } = await mountHostWithTreeWithCwd(
      fakeCtx(service) as unknown as Context,
      store,
      fileTab,
      {
        onRender: () => { commits += 1 },
      },
    )
    try {
      await waitForTreeRow(container, 'a.ts')
      expect(treeAnswers().calls).toBe(1)

      await rerender(false)
      commits = 0
      await act(async () => { window.dispatchEvent(new Event('focus')) })
      expect(treeAnswers().calls, 'a parked tree does not answer window focus').toBe(1)
      // The parked panel must not even re-render on a focus bump: one state
      // update would reconcile every row of a tree nobody can see.
      expect(commits, 'a parked tree does not re-render on window focus').toBe(0)

      await rerender(true)
      expect(treeAnswers().calls, 'the return re-lists the watched set once').toBe(2)
    }
    finally {
      unmount()
    }
  })

  it('keeps the bottom-workbench split for a tab that lives there', async () => {
    const store = createSidebarStore()
    const { service } = spyService(store)
    service.registerTab({
      id: 'editor',
      title: 'Editor',
      dedupeKey: tab => tab.path,
      component: () => null,
    })
    store.setSession(sessionId)
    const ctx = fakeCtx(service)
    const opens: Array<{ target?: string }> = []
    const real = service.openTab.bind(service)
    service.openTab = ((seed, scope) => {
      opens.push({
        ...(seed.target === undefined
          ? {}
          : { target: seed.target }),
      }); real(seed, scope)
    }) as typeof service.openTab
    store.setPrefs({
      ...store.getPrefs(),
      editorExplorer: false,
    })
    service.openTab({
      type: 'editor',
      title: 'a.ts',
      path: '/tmp/a.ts',
      id: 'editor:/tmp/a.ts',
      meta: { treeOpen: true },
    })
    const fileTab = (): SidebarTab =>
      allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.path === '/tmp/a.ts')!
    // The tree needs a root: the real seat hands the session cwd in scope.
    const treeCtx = ctx as unknown as { betterSidebar: unknown }
    const { container, unmount } = await mountHostWithTreeWithCwd(treeCtx as unknown as Context, store, fileTab)
    try {
      const before = tabCount(store)
      await waitForTreeRow(container, 'a.ts')
      clickOpenToSide(container)
      // A bottom-workbench tab keeps the plugin's own split: a NEW tab in the
      // same pane family, and no side open was requested.
      expect(opens.every(open => open.target === undefined)).toBe(true)
      expect(tabCount(store)).toBe(before + 1)
    }
    finally {
      unmount()
    }
  })

  it('reports a refused external open in the tree strip, not only in the console (#412)', async () => {
    const store = createSidebarStore()
    const { service } = spyService(store)
    service.registerTab({
      id: 'editor',
      title: 'Editor',
      dedupeKey: tab => tab.path,
      component: () => null,
    })
    store.setSession(sessionId)
    const ctx = fakeCtx(service)
    // The failure the host route now reports when EVERY opener branch dies.
    vi.mocked(api.openExternal).mockRejectedValueOnce(new Error('spawn cmd.exe ENOENT'))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container, unmount } = await mountNative(ctx, store, service)
    try {
      await waitForTreeRow(container, 'a.ts')
      const row = [
        ...container.querySelectorAll<HTMLElement>('[role="button"]'),
      ]
        .find(el => el.querySelector('[class*="explorerName"]')?.textContent === 'a.ts')
      expect(row).toBeDefined()
      act(() => {
        row!.dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: 20,
          clientY: 30,
        }))
      })
      const parent = [
        ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
      ]
        .find(el => el.getAttribute('aria-haspopup') === 'menu')
      expect(parent).toBeDefined()
      act(() => { parent!.click() })
      const vscodeRow = [
        ...document.querySelectorAll<HTMLElement>('[role="menu"][data-submenu-layout] [role="menuitem"]'),
      ]
        .find(el => el.textContent?.trim() === 'VS Code')
      expect(vscodeRow).toBeDefined()
      await act(async () => {
        vscodeRow!.click()
        await Promise.resolve()
        await Promise.resolve()
      })
      // The launch really happened through the host route…
      expect(api.openExternal).toHaveBeenCalledWith({ action: 'url', url: 'vscode://file//tmp/a.ts' })
      // …its failure is logged for diagnosis AND rendered where the user looks.
      expect(logged).toHaveBeenCalled()
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('Could not open: /tmp/a.ts')
    }
    finally {
      logged.mockRestore()
      unmount()
    }
  })
})
