import type { FileViewerProps } from '../../src/client/service.ts'
import type { SidebarTab } from '../../src/client/shell/state.ts'
import type { Context } from '../../src/shared/context-types.ts'
import { createElement, useEffect, useState } from 'react'
import { act } from 'react-dom/test-utils'
/**
 * EditorHost refresh behaviors (issue #167): the manual refresh button
 * re-runs the load (A), returning from edit to preview reloads unless the
 * draft is dirty or the save failed (B), and a preview-mode save reloads on
 * the 'saved' edge (C). A mock viewer reports a hoisted toolbar so the host
 * chrome renders exactly like the real text editor — and a toolbar-less
 * viewer (pdf / image / binary-download) must see the same refresh button
 * (D), since those previewers re-fetch on remount.
 */
// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorHost } from '../../src/client/editor/editor-host.tsx'
import { createBetterSidebarService } from '../../src/client/service.ts'
import { allLeaves, createSidebarStore } from '../../src/client/shell/state.ts'
import { renderRoot, setupReactAct } from '../test-utils.ts'

// The act() environment flag (React 18.2 reads it before flushing effects).
setupReactAct()

const fsRead = vi.fn()
vi.mock('../../src/client/shell/api.ts', () => {
  class SidebarApiError extends Error {
    readonly code: string
    constructor(code: string, message: string) { super(message); this.name = 'SidebarApiError'; this.code = code }
  }
  return {
    api: {
      fsRead: (...args: unknown[]) => fsRead(...args),
    },
    mediaUrl: () => '',
    SidebarApiError,
  }
})

/** One fsRead call counter reset per test. */
function reads(): number {
  return fsRead.mock.calls.length
}

interface MockViewerProps {
  initialMode?: 'preview' | 'edit'
  dirty?: boolean
  /** Report a hoisted toolbar (text-editor-like); false = pdf/image-like. */
  reportToolbar?: boolean
  onToolbarState?: (state: any) => void
  onToolbarControls?: (controls: any) => void
}

/** A viewer that hoists a real toolbar (mode toggle + save state). */
function MockTextViewer({ initialMode = 'preview', dirty = false, reportToolbar = true, onToolbarState, onToolbarControls }: MockViewerProps) {
  const [mode, setMode] = useState(initialMode)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  useEffect(() => {
    if (reportToolbar) {
      onToolbarState?.({
        modes: true,
        mode,
        dirty,
        editable: true,
        saveState,
      })
    }
  }, [
    mode,
    saveState,
    dirty,
    onToolbarState,
    reportToolbar,
  ])
  useEffect(() => {
    if (reportToolbar) {
      onToolbarControls?.({
        setMode,
        // A synchronous save (saving then saved in one batch) drives the edge.
        save: () => { setSaveState('saving'); setSaveState('saved') },
      })
      return () => { onToolbarControls?.(null) }
    }
  }, [onToolbarControls, reportToolbar])
  return createElement('div', null, `mock-${mode}`)
}

function setup(initialMode: 'preview' | 'edit' = 'preview', dirty = false, reportToolbar = true): {
  ctx: Context
  fileTab: () => SidebarTab
} {
  const store = createSidebarStore()
  const service = createBetterSidebarService(store)
  service.registerTab({
    id: 'editor',
    title: 'Editor',
    dedupeKey: tab => tab.path,
    component: () => null,
  })
  service.registerFileViewer({
    id: 'mock-text',
    exts: ['ts'],
    priority: 0,
    fetchStrategy: 'fsRead',
    component: (props: FileViewerProps) => createElement(MockTextViewer, {
      initialMode,
      dirty,
      reportToolbar,
      onToolbarState: props.onToolbarState,
      onToolbarControls: props.onToolbarControls,
    }),
  })
  store.setSession('editor-home-session')
  const sessionsSnapshot = {
    byId: {
      'editor-home-session': { cwd: '/tmp' },
    },
    current: 'editor-home-session',
  }
  const ctx = {
    betterSidebar: service,
    sessions: {
      list: {
        subscribe: () => () => {},
        getSnapshot: () => sessionsSnapshot,
      },
    },
    get: (name: string) => name === 'betterSidebar'
      ? service
      : undefined,
  } as unknown as Context
  ctx.betterSidebar.openTab({
    type: 'editor',
    title: 'a.ts',
    path: '/tmp/a.ts',
    id: 'editor:/tmp/a.ts',
  })
  const fileTab = (): SidebarTab =>
    allLeaves(store.getSnapshot().state!.bottomSplits).flatMap(leaf => leaf.tabs).find(tab => tab.path === '/tmp/a.ts')!
  return { ctx, fileTab }
}

function mount(ctx: Context, tab: () => SidebarTab): { container: HTMLDivElement, unmount: () => void } {
  return renderRoot(createElement(EditorHost, {
    ctx,
    store: ctx.betterSidebar as never,
    scope: { sessionId: 'editor-home-session' },
    tab: tab(),
    expanded: [],
    revealed: [],
    onToggleDir: () => {},
    onReferenceFile: () => {},
  }))
}

/** The header's refresh button (locale-dependent aria-label), or null. */
function refreshButton(container: HTMLDivElement): HTMLButtonElement | null {
  return container.querySelector('button[aria-label="Refresh"], button[aria-label="刷新"]')
}

function click(button: HTMLButtonElement): void {
  act(() => { button.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

beforeEach(() => {
  fsRead.mockReset()
  fsRead.mockResolvedValue({ kind: 'text', content: 'hello', size: 5 })
})

describe('editorHost refresh (issue #167)', () => {
  it('a: the refresh button renders for a toolbar-reporting viewer and re-runs the load', async () => {
    const { ctx, fileTab } = setup()
    const { container, unmount } = mount(ctx, fileTab)
    try {
      // The initial load ran once; settle the async fsRead.
      await act(async () => { await Promise.resolve() })
      expect(reads()).toBe(1)
      const refresh = refreshButton(container)
      expect(refresh).not.toBeNull()
      click(refresh!)
      await act(async () => { await Promise.resolve() })
      expect(reads()).toBe(2)
    }
    finally {
      unmount()
    }
  })

  it('b: returning from edit to preview reloads (fresh content shows after save)', async () => {
    const { ctx, fileTab } = setup('edit')
    const { container, unmount } = mount(ctx, fileTab)
    try {
      await act(async () => { await Promise.resolve() })
      expect(reads()).toBe(1)
      const preview = Array.from(container.querySelectorAll('button'))
        .find(button => button.textContent === 'Preview')!
      click(preview)
      await act(async () => { await Promise.resolve() })
      expect(reads()).toBe(2)
    }
    finally {
      unmount()
    }
  })

  it('b: keyboard selection keeps focus on preview across its asynchronous reload', async () => {
    const { ctx, fileTab } = setup('preview')
    const { container, unmount } = mount(ctx, fileTab)
    try {
      await act(async () => { await Promise.resolve() })
      const [preview, edit] = [
        ...container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
      ]
      preview!.focus()
      act(() => { preview!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
      expect(edit!.getAttribute('aria-selected')).toBe('true')
      expect(document.activeElement).toBe(edit)
      let release: (value: { kind: string, content: string, size: number }) => void = () => {}
      fsRead.mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
      act(() => { edit!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })) })
      expect(reads()).toBe(2)
      expect(container.querySelector('[role="tab"][aria-selected="true"]')).toBe(preview)
      expect(document.activeElement).toBe(preview)
      await act(async () => { release({ kind: 'text', content: 'fresh', size: 5 }); await Promise.resolve() })
      const selected = container.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
      expect(selected?.textContent).toBe('Preview')
      expect(document.activeElement).toBe(selected)
    }
    finally {
      unmount()
    }
  })

  it('clears the retained toolbar when the reload fails', async () => {
    const { ctx, fileTab } = setup()
    const { container, unmount } = mount(ctx, fileTab)
    try {
      await act(async () => { await Promise.resolve() })
      fsRead.mockRejectedValueOnce(new Error('read failed'))
      click(refreshButton(container)!)
      await act(async () => { await Promise.resolve() })
      expect(container.querySelector('[role="tablist"]')).toBeNull()
      expect(container.querySelector('button[aria-label="Save"]')).toBeNull()
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('read failed')
    }
    finally {
      unmount()
    }
  })

  it('clears the retained toolbar when the same file selects another viewer', async () => {
    const { ctx, fileTab } = setup()
    const { container, unmount } = mount(ctx, fileTab)
    try {
      await act(async () => { await Promise.resolve() })
      ctx.betterSidebar.registerFileViewer({
        id: 'plain',
        exts: ['ts'],
        priority: 100,
        fetchStrategy: 'none',
        component: () => createElement('div', null, 'plain viewer'),
      })
      click(refreshButton(container)!)
      await act(async () => { await Promise.resolve() })
      expect(container.textContent).toContain('plain viewer')
      expect(container.querySelector('[role="tablist"]')).toBeNull()
      expect(container.querySelector('button[aria-label="Save"]')).toBeNull()
    }
    finally {
      unmount()
    }
  })

  it('b: a dirty draft suppresses the edit→preview reload (the draft would be dropped)', async () => {
    const { ctx, fileTab } = setup('edit', true)
    const { container, unmount } = mount(ctx, fileTab)
    try {
      await act(async () => { await Promise.resolve() })
      expect(reads()).toBe(1)
      const preview = Array.from(container.querySelectorAll('button'))
        .find(button => button.textContent === 'Preview')!
      click(preview)
      await act(async () => { await Promise.resolve() })
      expect(reads()).toBe(1)
    }
    finally {
      unmount()
    }
  })

  it('c: a preview-mode save reloads on the saved edge', async () => {
    const { ctx, fileTab } = setup('preview')
    const { container, unmount } = mount(ctx, fileTab)
    try {
      await act(async () => { await Promise.resolve() })
      expect(reads()).toBe(1)
      const save = container.querySelector('button[aria-label="Save"]') as HTMLButtonElement
      click(save)
      await act(async () => { await Promise.resolve() })
      expect(reads()).toBe(2)
    }
    finally {
      unmount()
    }
  })

  it('d: the refresh button renders for a viewer without a toolbar (pdf/image-like) and re-runs the load', async () => {
    const { ctx, fileTab } = setup('preview', false, false)
    const { container, unmount } = mount(ctx, fileTab)
    try {
      await act(async () => { await Promise.resolve() })
      expect(reads()).toBe(1)
      const refresh = refreshButton(container)
      expect(refresh).not.toBeNull()
      // No toolbar -> the mode toggle / save controls stay absent, only the
      // refresh (and the tree toggle) remain in the header.
      expect(Array.from(container.querySelectorAll('button'))
        .some(button => button.textContent === 'Preview')).toBe(false)
      click(refresh!)
      await act(async () => { await Promise.resolve() })
      expect(reads()).toBe(2)
    }
    finally {
      unmount()
    }
  })
})
