// @vitest-environment jsdom
import type { ReactElement } from 'react'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

// jsdom has no file:// import.meta.url; vitest runs from the repo root.
const ROOT = process.cwd()
const MANIFEST = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as {
  name: string
  files?: string[]
  dsh?: { client?: { platform?: string } }
  dsBot?: { ui?: string | { entry?: string, name?: string, pages?: string[] } }
}
const desktopBuilt = existsSync(resolve(ROOT, 'lib/desktop.mjs'))

interface FakeHostContext {
  id: string
  retryCount: number
  get: (name: string) => unknown
  has: (name: string) => boolean
  provide: (name: string, value: unknown) => () => void
  slot: (spec: SlotEntry['spec'], component: SlotEntry['component']) => () => void
  style: (css: string) => () => void
  effect: (fn: () => void | (() => void)) => () => void
}

interface SlotEntry {
  spec: { name: string, id?: string, meta?: { label?: () => string, icon?: unknown } }
  component: (props: Record<string, unknown>) => ReactElement | null
}

interface DesktopModule {
  apply: (ctx: FakeHostContext) => (() => void) | undefined
  default: (ctx: FakeHostContext) => (() => void) | undefined
}

interface DesktopLocale {
  getSnapshot: () => { active: string, preference: string, revision: number }
  getLocale: () => { active: string, preference: string }
  subscribe: (listener: () => void) => () => void
  register: (namespace: string, languageOrBundle: unknown, dictionary?: unknown) => (() => void) | void
  bind: (namespace: string) => (key: string) => string
  setActive: (next: string) => void
}

function createSource<T>(initial: T) {
  let snapshot = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => snapshot,
    set: (next: T) => {
      snapshot = next
      for (const listener of [...listeners]) listener()
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

function createLocale(initial = 'zh'): DesktopLocale {
  let active = initial
  let revision = 0
  const listeners = new Set<() => void>()
  const dicts = new Map<string, Map<string, Record<string, string>>>()
  const bump = (): void => {
    revision += 1
    for (const listener of [...listeners]) listener()
  }
  return {
    getSnapshot: () => ({ active, preference: active, revision }),
    getLocale: () => ({ active, preference: active }),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    register: (namespace: string, languageOrBundle: unknown, dictionary?: unknown) => {
      const add = (lang: string, dict: Record<string, string>): () => void => {
        let ns = dicts.get(namespace)
        if (ns === undefined) {
          ns = new Map()
          dicts.set(namespace, ns)
        }
        ns.set(lang, dict)
        bump()
        return () => {
          ns?.delete(lang)
        }
      }
      if (typeof languageOrBundle === 'object' && languageOrBundle !== null && dictionary === undefined) {
        const entries = Object.entries(languageOrBundle as Record<string, Record<string, string>>)
        const offs = entries.map(([lang, dict]) => add(lang, dict))
        return () => {
          for (const off of offs) off()
        }
      }
      return add(String(languageOrBundle), dictionary as Record<string, string>)
    },
    bind: (namespace: string) => (key: string) => {
      const ns = dicts.get(namespace)
      const dict = ns?.get(active) ?? ns?.get(active.split('-')[0]!) ?? ns?.get('en')
      return dict?.[key] ?? key
    },
    setActive: (next: string) => {
      active = next
      bump()
    },
  }
}

interface RequestRecord {
  method: string
  body: Record<string, unknown>
}

interface HarnessOptions {
  customPrefs?: Record<string, unknown>
  fsEntries?: Array<{ name: string, path: string, isDir: boolean }>
}

function createHarness(options: HarnessOptions = {}) {
  const locale = createLocale('zh')
  const sessionsSnapshot = {
    ids: ['s1'],
    byId: {
      s1: {
        id: 's1',
        cwd: '/work/proj',
        workspaceId: 'w1',
        title: 'Test session',
        displayTitle: 'Test session',
        blank: false,
        createdAt: 1,
        updatedAt: 2,
        running: false,
        replyCount: 1,
        retainedBy: [],
        phase: 'ready',
      },
    },
    phase: 'ready',
    projectionsBySession: {},
  }
  const sessions = {
    list: createSource(sessionsSnapshot),
  }
  const workspaces = {
    list: createSource({
      phase: 'ready',
      state: 'idle',
      items: [
        {
          workspaceId: 'w1',
          id: 'w1',
          path: '/work/proj',
          title: 'proj',
          sessionIds: ['s1'],
        },
      ],
      archivedSessionIds: [],
      pinnedSessionIds: [],
    }),
  }
  const uiSession = {
    adapter: {
      current: createSource({}),
    },
    sessionStatus: createSource(new Map()),
    pendingInteractions: createSource([]),
  }
  const entries = options.fsEntries ?? [
    { name: 'README.md', path: 'README.md', isDir: false },
    { name: 'src', path: 'src', isDir: true },
  ]
  const requests: RequestRecord[] = []
  const fetchStub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    let body: Record<string, unknown> = {}
    try {
      body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    }
    catch {
      body = {}
    }
    const method = url.split('/sidebar/api/')[1] ?? url
    requests.push({ method, body })
    let value: unknown = {}
    if (method === 'settings.get') {
      value = {
        value: options.customPrefs ?? {},
        revision: 1,
        externalDisable: false,
      }
    }
    else if (method === 'session.cwd') {
      value = {
        sessionId: 's1',
        cwd: '/work/proj',
        root: '/work/proj',
        parent: null,
      }
    }
    else if (method === 'fs.trees') {
      let paths: string[] = ['']
      if (Array.isArray(body.paths))
        paths = body.paths.map(String)
      value = {
        levels: paths.map(path => ({
          path,
          entries: entries.map(entry => ({
            ...entry,
            path: `${path}/${entry.name}`,
            hidden: false,
            isSymlink: false,
            broken: false,
          })),
          truncated: false,
        })),
      }
    }
    else if (method === 'fs.read') {
      value = {
        kind: 'text',
        content: '# Hello\n\nWorld from DS Bot desktop.\n',
        size: 34,
        mtimeMs: 1,
      }
    }
    else if (method === 'git.status') {
      value = {
        isRepo: true,
        branch: 'main',
        upstream: 'origin/main',
        ahead: 0,
        behind: 0,
        entries: [],
        truncated: false,
        root: '/work/proj',
        repositories: ['/work/proj'],
      }
    }
    else if (method === 'git.repositories') {
      value = []
    }
    else if (method === 'git.worktrees') {
      value = [
{
path: '/work/proj',
branch: 'main',
current: true,
changes: 0,
},
]
    }
    else if (method === 'git.branch') {
      value = {
current: 'main',
names: ['main'],
}
    }
    else if (method === 'git.models') {
      value = { llm: true, providers: [], recent: [] }
    }
    else if (method === 'git.graph') {
      value = {
isRepo: true,
root: '/work/proj',
entries: [],
hasMore: false,
snapshot: 's1',
head: null,
branches: [],
}
    }
    else if (method === 'git.history') {
      value = {
isRepo: true,
root: '/work/proj',
entries: [],
hasMore: false,
snapshot: 's1',
}
    }
    else if (method === 'git.log') {
      value = []
    }
    else if (method === 'git.diff') {
      value = { diff: '' }
    }
    else if (method === 'changes.ops') {
      value = { events: [], lastSeq: -1 }
    }
    else if (method === 'subagents.live') {
      value = { live: {} }
    }
    else if (method === 'workflows.list') {
      value = { runs: [] }
    }
    else if (method === 'clues.sources') {
      value = { sources: [], types: [] }
    }
    else if (method === 'clues.clues') {
      value = { clues: [], revision: 1 }
    }
    else if (method === 'clues.pins.list') {
      value = { pins: [], revision: 1 }
    }
    else if (method === 'clues.packs.list') {
      value = { packs: [], revision: 1 }
    }
    else if (method === 'clues.bindings.list') {
      value = { bindings: [], revision: 1 }
    }
    else if (method === 'clues.snapshots.list') {
      value = { snapshots: [] }
    }
    const response = {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, value }),
    }
    return response as unknown as Response
  })
  const hostReact = Object.freeze({
    createElement: React.createElement,
    Fragment: React.Fragment,
    useState: React.useState,
    useEffect: React.useEffect,
    useLayoutEffect: React.useLayoutEffect,
    useMemo: React.useMemo,
    useCallback: React.useCallback,
    useRef: React.useRef,
    useSyncExternalStore: React.useSyncExternalStore,
  })
  const slots: SlotEntry[] = []
  const services: Record<string, unknown> = {
    react: hostReact,
    locale,
    sessions,
    workspaces,
    uiSession,
  }
  const ctx: FakeHostContext = {
    id: 'bundle:dsh-better-sidebar',
    retryCount: 0,
    get: (name: string) => services[name],
    has: (name: string) => name in services,
    provide: (name: string, value: unknown) => {
      services[name] = value
      return () => {
        delete services[name]
      }
    },
    slot: (spec, component) => {
      const entry: SlotEntry = { spec, component }
      slots.push(entry)
      return () => {
        const index = slots.indexOf(entry)
        if (index >= 0)
          slots.splice(index, 1)
      }
    },
    style: () => () => {},
    effect: (fn) => {
      const cleanup = fn()
      return () => {
        if (typeof cleanup === 'function')
          cleanup()
      }
    },
  }
  return {
    ctx,
    locale,
    slots,
    requests,
    fetchStub,
  }
}

async function loadDesktop(): Promise<DesktopModule> {
  const fileUrl = pathToFileURL(resolve(ROOT, 'lib/desktop.mjs')).href
  const url = `${fileUrl}?t=${Date.now()}-${Math.random()}`
  return await import(url) as DesktopModule
}

function mountSlot(slot: SlotEntry, props: Record<string, unknown>) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(React.createElement(slot.component, props))
  })
  return {
    container,
    unmount: () => {
      act(() => {
        root.unmount()
      })
      container.remove()
    },
  }
}

const mountedCleanups: Array<() => void> = []
let globalsStubbed = false
const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }

beforeAll(() => {
  actEnv.IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(() => {
  for (const cleanup of mountedCleanups.splice(0).reverse()) cleanup()
  if (globalsStubbed) {
    vi.unstubAllGlobals()
    globalsStubbed = false
  }
  document.body.innerHTML = ''
  localStorage.clear()
})

describe('ds-bot desktop manifest', () => {
  it('declares the dsBot.ui entry and ships it without dropping the DSH Web client', () => {
    const ui = MANIFEST.dsBot?.ui
    expect(ui).toBeDefined()
    let entry: string | undefined
    if (typeof ui === 'string')
      entry = ui
    else
      entry = ui?.entry
    expect(entry).toBe('./lib/desktop.mjs')
    if (typeof ui !== 'string' && ui !== undefined) {
      expect(ui.pages).toEqual(expect.arrayContaining(['right-panel', 'settings']))
      expect(ui.name).toBe('Better Sidebar')
    }
    expect(MANIFEST.files).toContain('lib/desktop.mjs')
    expect(MANIFEST.dsh?.client?.platform).toBe('web')
  })
})

describe.skipIf(!desktopBuilt)('built DS Bot desktop entry', () => {
  function tabEntry(harness: ReturnType<typeof createHarness>, id: string): SlotEntry {
    const entry = harness.slots.find(slot => slot.spec.name === 'sidebar.right.pane.tab' && slot.spec.id === id)
    expect(entry, `missing native tab slot ${id}`).toBeDefined()
    return entry!
  }

  it('registers each plugin page as a native right-pane tab plus the settings section and icon', async () => {
    const mod = await loadDesktop()
    expect(typeof mod.apply).toBe('function')
    expect(mod.default).toBe(mod.apply)
    const harness = createHarness()
    vi.stubGlobal('fetch', harness.fetchStub)
    globalsStubbed = true
    const dispose = mod.apply(harness.ctx)
    expect(typeof dispose).toBe('function')
    mountedCleanups.push(() => {
      dispose?.()
    })

    expect(harness.slots.map(entry => [entry.spec.name, entry.spec.id])).toEqual([
      ['sidebar.right.pane.tab', 'better-sidebar-files'],
      ['sidebar.right.pane.tab', 'better-sidebar-changes'],
      ['sidebar.right.pane.tab', 'better-sidebar-clues'],
      ['sidebar.right.pane.tab', 'better-sidebar-tasks'],
      ['settings.section', 'better-sidebar'],
      ['settings.section.icon', 'better-sidebar'],
    ])
    const tabs = harness.slots.filter(entry => entry.spec.name === 'sidebar.right.pane.tab')
    expect(tabs.map(entry => entry.spec.meta?.label?.())).toEqual(['文件', 'Git', '线索收集(beta)', '任务管理'])
    for (const entry of tabs) {
      expect(typeof entry.spec.meta?.icon).toBe('function')
      const iconContainer = document.createElement('div')
      document.body.appendChild(iconContainer)
      const iconRoot = createRoot(iconContainer)
      act(() => {
        iconRoot.render(React.createElement(entry.spec.meta!.icon as React.ComponentType<{ size?: number }>, { size: 16 }))
      })
      expect(iconContainer.querySelector('svg')).not.toBeNull()
      act(() => {
        iconRoot.unmount()
      })
      iconContainer.remove()
    }

    const settings = harness.slots.find(entry => entry.spec.name === 'settings.section')!
    const icon = harness.slots.find(entry => entry.spec.name === 'settings.section.icon')!
    expect(settings.spec.meta?.label?.()).toBe('侧边卡片')
    expect(typeof icon.component).toBe('function')
    expect(tabs[0]!.component).not.toBe(tabs[1]!.component)

    harness.locale.setActive('en')
    expect(tabs.map(entry => entry.spec.meta?.label?.())).toEqual([
'Files',
'Git',
'Clues (beta)',
'Tasks',
])
    expect(settings.spec.meta?.label?.()).toBe('Side card')
  })

  it('mounts the files tab as a native tab, opens a file, and reveals the DS Bot files tab', async () => {
    const mod = await loadDesktop()
    const harness = createHarness()
    vi.stubGlobal('fetch', harness.fetchStub)
    globalsStubbed = true
    const dispose = mod.apply(harness.ctx)
    mountedCleanups.push(() => {
      dispose?.()
    })
    const filesEntry = tabEntry(harness, 'better-sidebar-files')
    const actions = {
setRightPanelTab: vi.fn(),
}

    const files = mountSlot(filesEntry, { sessionId: 's1', visible: true, actions })
    mountedCleanups.push(files.unmount)
    await vi.waitFor(() => {
      expect(files.container.textContent).toContain('README.md')
      expect(files.container.textContent).toContain('src')
      expect(files.container.querySelector('[data-better-sidebar-desktop="tab"][data-desktop-tab="files"]')).not.toBeNull()
    })
    expect(files.container.querySelector('.dsb-better-sidebar-desktop-host')).not.toBeNull()
    expect(document.head.querySelector('style[data-plugin^="dsh-better-sidebar"]')).not.toBeNull()
    // The Files native tab opens full-width on its path-less tree; DS Bot's
    // native tab strip is the only tab chrome (no nested workbench strip).
    expect(files.container.querySelector('[role="tablist"]')).toBeNull()
    expect(files.container.querySelector('button[aria-label="新建标签页"]')).toBeNull()
    expect(files.container.querySelector('input[type="search"]')).not.toBeNull()
    await vi.waitFor(() => {
      expect(actions.setRightPanelTab).toHaveBeenCalledWith('plugin:better-sidebar-files')
    })
    const treeRequest = harness.requests.find(request => request.method === 'fs.trees')
    expect(treeRequest?.body.sessionId).toBe('s1')
    expect(treeRequest?.body.cwd).toBe('/work/proj')

    const readme = [
...files.container.querySelectorAll('[role="button"], button'),
]
      .find(row => row.textContent?.includes('README.md') === true)
    expect(readme).toBeDefined()
    act(() => {
      (readme as HTMLElement).click()
    })
    await vi.waitFor(() => {
      const pathInput = files.container.querySelector('[data-sidebar-surface="editor"] > div:first-child input') as HTMLInputElement | null
      expect(pathInput?.value).toContain('README.md')
      expect(files.container.querySelector('button[aria-label="返回文件树"]')).not.toBeNull()
    })
    const back = files.container.querySelector('button[aria-label="返回文件树"]')
    act(() => {
      (back as HTMLButtonElement).click()
    })
    await vi.waitFor(() => {
      expect(files.container.querySelector('input[type="search"]')).not.toBeNull()
      expect(files.container.querySelector('[data-sidebar-surface="editor"]')).toBeNull()
    })
  })

  it('keeps hidden native tabs inert without seeding a file tab or switching the panel', async () => {
    const mod = await loadDesktop()
    const harness = createHarness()
    vi.stubGlobal('fetch', harness.fetchStub)
    globalsStubbed = true
    const dispose = mod.apply(harness.ctx)
    mountedCleanups.push(() => {
      dispose?.()
    })
    const actions = {
      setRightPanelTab: vi.fn(),
    }
    const files = mountSlot(tabEntry(harness, 'better-sidebar-files'), { sessionId: 's1', visible: false, actions })
    mountedCleanups.push(files.unmount)
    await vi.waitFor(() => {
      expect(files.container.querySelector('[data-better-sidebar-desktop="loading"], [data-better-sidebar-desktop="tab"]')).not.toBeNull()
    })
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(actions.setRightPanelTab).not.toHaveBeenCalled()
    expect(harness.requests.some(request => request.method === 'fs.trees')).toBe(false)
  })

  it('renders changes, clues and tasks pages directly inside their native DS Bot tabs', async () => {
    const mod = await loadDesktop()
    const harness = createHarness()
    vi.stubGlobal('fetch', harness.fetchStub)
    globalsStubbed = true
    const dispose = mod.apply(harness.ctx)
    mountedCleanups.push(() => {
      dispose?.()
    })
    const actions = {
setRightPanelTab: vi.fn(),
}
    for (const [id, kind, expectedText] of [
      ['better-sidebar-changes', 'changes', 'Git'],
      ['better-sidebar-clues', 'clues', '资料还没有启用的来源'],
      ['better-sidebar-tasks', 'tasks', '任务管理'],
    ] as const) {
      const entry = tabEntry(harness, id)
      const mounted = mountSlot(entry, { sessionId: 's1', visible: true, actions })
      mountedCleanups.push(mounted.unmount)
      await vi.waitFor(() => {
        expect(mounted.container.querySelector(`[data-better-sidebar-desktop="tab"][data-desktop-tab="${kind}"]`)).not.toBeNull()
        expect(mounted.container.textContent).toContain(expectedText)
      })
      // Native DS Bot owns page switching here; the plugin must not render its
      // own workbench tab strip with a nested + menu.
      expect(mounted.container.querySelector('button[aria-label="新建标签页"]')).toBeNull()
      expect(mounted.container.textContent).not.toContain('请选择一个会话')
    }
  })

  it('mounts the side-card settings page and re-renders on locale switches', async () => {
    const mod = await loadDesktop()
    const harness = createHarness()
    vi.stubGlobal('fetch', harness.fetchStub)
    globalsStubbed = true
    const dispose = mod.apply(harness.ctx)
    mountedCleanups.push(() => {
      dispose?.()
    })
    const settingsEntry = harness.slots.find(entry => entry.spec.name === 'settings.section')!
    const settings = mountSlot(settingsEntry, {})
    mountedCleanups.push(settings.unmount)
    await vi.waitFor(() => {
      expect(settings.container.textContent).toContain('常规')
      expect(settings.container.querySelector('[data-better-sidebar-desktop="settings"]')).not.toBeNull()
    })
    expect(harness.requests.some(request => request.method === 'settings.get')).toBe(true)

    // DS Bot owns Side Chat and the terminal natively; the plugin must not
    // list its DSH-Web-only sidechat/terminal pages in the Side card inventory.
    const tabsTab = [
      ...settings.container.querySelectorAll('[role="tab"]'),
    ].find(tab => tab.textContent?.includes('标签页') === true) as HTMLButtonElement | undefined
    expect(tabsTab).toBeDefined()
    act(() => {
      tabsTab?.click()
    })
    await vi.waitFor(() => {
      const rows = [
...settings.container.querySelectorAll('[data-settings-row^="tab:"]'),
]
      expect(rows).toHaveLength(4)
      const copy = rows.map(row => row.textContent ?? '').join(' ')
      expect(copy).toContain('文件')
      expect(copy).toContain('Git')
      expect(copy).toContain('线索收集')
      expect(copy).toContain('任务管理')
      expect(copy).not.toContain('侧边对话')
      expect(copy).not.toContain('终端')
    })

    act(() => {
      harness.locale.setActive('en')
    })
    await vi.waitFor(() => {
      expect(settings.container.textContent).toContain('General')
    })

    settings.unmount()
    dispose?.()
    expect(harness.slots).toHaveLength(0)
    expect(document.head.querySelector('style[data-plugin^="dsh-better-sidebar"]')).toBeNull()
    expect(document.querySelector('[data-better-sidebar-desktop="windows"]')).toBeNull()
  })

  it('removes a native tab when its page is disabled in saved side-card settings', async () => {
    const mod = await loadDesktop()
    const harness = createHarness({
      customPrefs: {
        tabsEnabled: { subagent: false },
      },
    })
    vi.stubGlobal('fetch', harness.fetchStub)
    globalsStubbed = true
    const dispose = mod.apply(harness.ctx)
    mountedCleanups.push(() => {
      dispose?.()
    })
    await vi.waitFor(() => {
      expect(harness.slots.some(entry => entry.spec.id === 'better-sidebar-tasks' && entry.spec.name === 'sidebar.right.pane.tab')).toBe(false)
    })
    expect(harness.slots.some(entry => entry.spec.id === 'better-sidebar-files' && entry.spec.name === 'sidebar.right.pane.tab')).toBe(true)
    expect(harness.slots.some(entry => entry.spec.id === 'better-sidebar-settings')).toBe(false)
  })

  it('renders a session prompt on native tabs when the host has no active session', async () => {
    const mod = await loadDesktop()
    const harness = createHarness()
    vi.stubGlobal('fetch', harness.fetchStub)
    globalsStubbed = true
    const dispose = mod.apply(harness.ctx)
    mountedCleanups.push(() => {
      dispose?.()
    })
    for (const id of ['better-sidebar-files', 'better-sidebar-changes']) {
      const entry = tabEntry(harness, id)
      const mounted = mountSlot(entry, { visible: true })
      mountedCleanups.push(mounted.unmount)
      await vi.waitFor(() => {
        expect(mounted.container.textContent).toContain('请选择一个会话')
      })
    }
  })
})
