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
        changes: [],
        staged: [],
        unstaged: [],
      }
    }
    else if (method === 'git.repositories') {
      value = { repos: [] }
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

function clickButton(container: HTMLElement, text: string): boolean {
  const candidates = [
    ...container.querySelectorAll('button'),
  ]
  const button = candidates.find(el => el.textContent?.includes(text) === true)
  if (button === undefined)
    return false
  act(() => {
    (button as HTMLButtonElement).click()
  })
  return true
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
  it('registers the right-pane workbench tab, settings section and icon', async () => {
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
      ['sidebar.right.pane.tab', 'better-sidebar'],
      ['settings.section', 'better-sidebar'],
      ['settings.section.icon', 'better-sidebar'],
    ])
    const panel = harness.slots[0]!
    const settings = harness.slots[1]!
    const icon = harness.slots[2]!
    expect(panel.spec.meta?.label?.()).toBe('侧边卡片')
    expect(settings.spec.meta?.label?.()).toBe('侧边卡片')
    expect(typeof panel.spec.meta?.icon).toBe('function')
    expect(panel.component).not.toBe(settings.component)
    expect(typeof icon.component).toBe('function')

    const iconContainer = document.createElement('div')
    document.body.appendChild(iconContainer)
    const iconRoot = createRoot(iconContainer)
    act(() => {
      iconRoot.render(React.createElement(icon.component, { size: 16, active: true }))
    })
    expect(iconContainer.querySelector('svg')).not.toBeNull()
    act(() => {
      iconRoot.unmount()
    })

    harness.locale.setActive('en')
    expect(panel.spec.meta?.label?.()).toBe('Side card')
    expect(settings.spec.meta?.label?.()).toBe('Side card')
  })

  it('mounts the workbench, renders the files tab, and opens the settings page', async () => {
    const mod = await loadDesktop()
    const harness = createHarness()
    vi.stubGlobal('fetch', harness.fetchStub)
    globalsStubbed = true
    const dispose = mod.apply(harness.ctx)
    mountedCleanups.push(() => {
      dispose?.()
    })
    const panelEntry = harness.slots.find(entry => entry.spec.name === 'sidebar.right.pane.tab')!
    const settingsEntry = harness.slots.find(entry => entry.spec.name === 'settings.section')!

    const panel = mountSlot(panelEntry, { sessionId: 's1', visible: true })
    mountedCleanups.push(panel.unmount)
    await vi.waitFor(() => {
      expect(panel.container.textContent).toContain('文件')
      expect(panel.container.querySelector('[data-better-sidebar-desktop="panel"]')).not.toBeNull()
    })
    expect(panel.container.querySelector('.dsb-better-sidebar-desktop-host')).not.toBeNull()
    expect(document.head.querySelector('style[data-plugin^="dsh-better-sidebar"]')).not.toBeNull()

    expect(clickButton(panel.container, '文件')).toBe(true)
    await vi.waitFor(() => {
      expect(panel.container.textContent).toContain('README.md')
      expect(panel.container.textContent).toContain('src')
    })
    const treeRequest = harness.requests.find(request => request.method === 'fs.trees')
    expect(treeRequest?.body.sessionId).toBe('s1')
    expect(treeRequest?.body.cwd).toBe('/work/proj')

    const rowCandidates = [
      ...panel.container.querySelectorAll('[role="button"], button'),
    ]
    const readme = rowCandidates.find(row => row.textContent?.includes('README.md') === true)
    expect(readme).toBeDefined()
    act(() => {
      (readme as HTMLElement).click()
    })
    await vi.waitFor(() => {
      const tabs = [
        ...panel.container.querySelectorAll('[role="tab"]'),
      ]
      const hasReadmeTab = tabs.some(tab => tab.textContent?.includes('README.md') === true)
      expect(hasReadmeTab).toBe(true)
    })

    const settings = mountSlot(settingsEntry, {})
    mountedCleanups.push(settings.unmount)
    await vi.waitFor(() => {
      expect(settings.container.textContent).toContain('常规')
      expect(settings.container.querySelector('[data-better-sidebar-desktop="settings"]')).not.toBeNull()
    })
    expect(harness.requests.some(request => request.method === 'settings.get')).toBe(true)

    // Locale switches re-render both roots.
    act(() => {
      harness.locale.setActive('en')
    })
    await vi.waitFor(() => {
      expect(settings.container.textContent).toContain('General')
    })

    // Disposing removes registrations, styles and the window host root.
    panel.unmount()
    settings.unmount()
    dispose?.()
    expect(harness.slots).toHaveLength(0)
    expect(document.head.querySelector('style[data-plugin^="dsh-better-sidebar"]')).toBeNull()
    expect(document.querySelector('[data-better-sidebar-desktop="windows"]')).toBeNull()
  })

  it('honours the saved side-card settings from the plugin settings route', async () => {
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
    const panelEntry = harness.slots.find(entry => entry.spec.name === 'sidebar.right.pane.tab')!
    const panel = mountSlot(panelEntry, { sessionId: 's1', visible: true })
    mountedCleanups.push(panel.unmount)
    await vi.waitFor(() => {
      expect(panel.container.textContent).toContain('文件')
    })
    await vi.waitFor(() => {
      expect(panel.container.textContent).not.toContain('任务管理')
    })
  })

  it('renders a session prompt when the host has no active session', async () => {
    const mod = await loadDesktop()
    const harness = createHarness()
    vi.stubGlobal('fetch', harness.fetchStub)
    globalsStubbed = true
    const dispose = mod.apply(harness.ctx)
    mountedCleanups.push(() => {
      dispose?.()
    })
    const panelEntry = harness.slots.find(entry => entry.spec.name === 'sidebar.right.pane.tab')!
    const panel = mountSlot(panelEntry, { visible: true })
    mountedCleanups.push(panel.unmount)
    await vi.waitFor(() => {
      expect(panel.container.textContent).toContain('请选择一个会话')
    })
  })
})
