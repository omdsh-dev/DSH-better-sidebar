import type { NativeGuideEntry } from '../../src/client/native/guide-catalog.ts'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { act } from 'react-dom/test-utils'
// @vitest-environment jsdom
/**
 * Start-page component and catalog: the chain component's cards, the More
 * card, hidden entries, the terminal shell menu, and the registry catalog.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createNativeGuideCatalog, mergeGuideEntries } from '../../src/client/native/guide-catalog.ts'
import { GuideOrderList } from '../../src/client/native/guide-order.tsx'
import { GuideGrid, NativeGuide } from '../../src/client/native/guide.tsx'
import { registerNativeSurface } from '../../src/client/native/index.ts'
import { createNativeTabRecords } from '../../src/client/native/tab-adapter.tsx'
import { createBetterSidebarService } from '../../src/client/service.ts'
import { createSidebarStore } from '../../src/client/shell/state.ts'
import { SIDEBAR_PREFS_DEFAULTS } from '../../src/shared/prefs-shared.ts'
import { renderRoot, setupReactAct } from '../test-utils.ts'

/** The settings wire the start-page writes end up on (asserted below). */
const settingsUpdate = vi.fn<
  (patch: Record<string, unknown>) => Promise<{ value: unknown, revision: number }>
>(async () => ({ value: {}, revision: 2 }))
// Partial mock: only the write this spec drives is stubbed, everything else
// keeps the real client.
vi.mock('../../src/client/shell/api.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/client/shell/api.ts')>()
  return {
    ...actual,
    api: {
      ...actual.api,
      settingsUpdate: (patch: Record<string, unknown>) => settingsUpdate(patch),
    },
  }
})

setupReactAct()

beforeAll(() => {
  Object.defineProperty(navigator, 'language', { value: 'en-US', configurable: true })
})

/** One synthetic card. */
function entry(key: string, kind = key): NativeGuideEntry {
  return {
    key,
    providerId: 'p',
    entryId: key,
    kind,
    title: () => key.toUpperCase(),
    description: () => `${key} description`,
    icon: ({ size }: { size?: number }) => createElement('svg', { 'data-icon': `entry-${key}`, 'width': size, 'height': size }),
  }
}

/** The five cards most layout tests use. */
const entries = ['a', 'b', 'c', 'd', 'e'].map(key => entry(key))

const iconless: NativeGuideEntry = {
  key: 'third::inspector',
  providerId: 'third',
  entryId: 'inspector',
  kind: 'inspector',
  title: () => 'Session inspector',
}

/** Render one grid into HTML. */
function htmlOf(props: {
  entries?: readonly NativeGuideEntry[]
  prefs?: Partial<typeof SIDEBAR_PREFS_DEFAULTS>
  width?: number
  onOpen?: (entry: NativeGuideEntry, params?: Record<string, unknown>) => void
  shellMenu?: { launchShells: (signal: AbortSignal) => Promise<{ shells: { name: string, path: string }[], selectedShell?: string }>, selectShell: (path: string) => void }
}): string {
  return renderToString(createElement(GuideGrid, {
    entries: props.entries ?? entries,
    prefs: {
      ...SIDEBAR_PREFS_DEFAULTS,
      ...props.prefs,
    },
    width: props.width ?? 600,
    onOpen: props.onOpen ?? (() => {}),
    ...(props.shellMenu === undefined
      ? {}
      : { shellMenu: props.shellMenu }),
  }))
}

/** Open the reorder dialog through the More menu (its rows are the order list). */
async function openReorder(container: HTMLElement): Promise<void> {
  await act(async () => {
    ;(container.querySelector('[data-guide-more]') as HTMLButtonElement).click()
    await Promise.resolve()
  })
  const reorder = [
    ...document.querySelectorAll('[role="menuitem"]'),
  ]
    .find(node => node.textContent?.includes('Reorder'))
  expect(reorder).toBeDefined()
  await act(async () => {
    ;(reorder as HTMLElement).click()
    await Promise.resolve()
  })
}

describe('guideGrid', () => {
  it('draws two columns and one data entry per card, with the persistent More card', () => {
    const html = htmlOf({})
    expect(html).toContain('data-guide-columns="2"')
    expect(html).toContain('data-guide-rows="6"')
    for (const key of ['a', 'b', 'c', 'd', 'e']) {
      expect(html, key).toContain(`data-sidebar-right-guide-entry="${key}"`)
    }
    // The More card is also the host-actions entry point, so it is always there.
    expect(html).toContain('data-guide-more')
    expect(html).toContain('a description')
  })

  it('switches to one column and turns the overflow into the More card', () => {
    const wide = htmlOf({
      prefs: { guideRows: 1 },
      width: 600,
    })
    expect(wide).toContain('data-guide-columns="2"')
    expect(wide).toContain('data-guide-rows="1"')
    expect(wide).toContain('data-sidebar-right-guide-entry="a"')
    expect(wide).not.toContain('data-sidebar-right-guide-entry="b"')
    expect(wide).toContain('data-guide-more="true"')

    const narrow = htmlOf({
      prefs: { guideRows: 1 },
      width: 400,
    })
    expect(narrow).toContain('data-guide-columns="1"')
    expect(narrow).toContain('data-guide-rows="1"')
    // At capacity one the More card is the only cell.
    expect(narrow).not.toContain('data-sidebar-right-guide-entry="a"')
    expect(narrow).toContain('data-guide-more="true"')
  })

  it('publishes the stored vertical alignment (center by default)', () => {
    expect(htmlOf({})).toContain('data-guide-align="center"')
    expect(htmlOf({
      prefs: { guideAlign: 'top' },
    })).toContain('data-guide-align="top"')
  })

  it('omits hidden cards and keeps the explicit order', () => {
    const html = htmlOf({
      prefs: {
        guideOrder: ['c', 'a'],
        guideHidden: { a: true },
      },
      width: 400,
    })
    expect(html).not.toContain('data-sidebar-right-guide-entry="a"')
    expect(html.indexOf('data-sidebar-right-guide-entry="c"'))
      .toBeLessThan(html.indexOf('data-sidebar-right-guide-entry="b"'))
  })

  it('opens a card through the supplied action and closes the guide tab', () => {
    const onOpen = vi.fn()
    const mounted = renderRoot(createElement(GuideGrid, {
      entries,
      prefs: { ...SIDEBAR_PREFS_DEFAULTS },
      width: 600,
      onOpen,
    }))
    const card = mounted.container.querySelector('[data-sidebar-right-guide-entry="a"] button')
    expect(card).not.toBeNull()
    act(() => { (card as HTMLButtonElement).click() })
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ key: 'a' }))
    mounted.unmount()
  })

  it('shows a decorative fallback on an iconless card and keeps the supplied icon on its neighbor', () => {
    const grid = document.createElement('div')
    grid.innerHTML = htmlOf({
      entries: [
        iconless,
        entry('a'),
      ],
    })
    expect(grid.querySelector('[data-sidebar-right-guide-entry="inspector"] [aria-hidden="true"] svg path')).not.toBeNull()
    expect(grid.querySelector('[data-sidebar-right-guide-entry="a"] svg[data-icon="entry-a"]')?.getAttribute('width')).toBe('16')
  })

  it('shows the same fallback and supplied icon in the start-page settings list', () => {
    const list = document.createElement('div')
    list.innerHTML = renderToString(
      <GuideOrderList
        entries={[
          iconless,
          entry('a'),
        ]}
        hidden={{}}
        onMove={vi.fn()}
        onToggle={vi.fn()}
      />,
    )
    const rows = list.firstElementChild!.children
    expect(rows[0]?.querySelector(':scope > [aria-hidden="true"] svg path')).toBeInstanceOf(SVGElement)
    expect(rows[1]?.querySelector(':scope > [aria-hidden="true"] svg[data-icon="entry-a"]')?.getAttribute('width')).toBe('16')
  })

  it('draws the More menu rows with an icon and a title', async () => {
    const mounted = renderRoot(createElement(GuideGrid, {
      entries: [...entries, iconless],
      prefs: { ...SIDEBAR_PREFS_DEFAULTS, guideRows: 1 },
      width: 600,
      onOpen: () => {},
    }))
    const trigger = mounted.container.querySelector('[data-guide-more]')
    expect(trigger).not.toBeNull()
    await act(async () => {
      ;(trigger as HTMLButtonElement).click()
      await Promise.resolve()
    })
    const items = [
      ...document.querySelectorAll('[role="menuitem"]'),
    ]
    const overflow = items.find(node => node.textContent?.includes('B'))
    expect(overflow).toBeDefined()
    expect(overflow?.querySelector('svg[data-icon]')).not.toBeNull()
    const inspector = items.find(node => node.textContent === 'Session inspector')
    expect(inspector?.querySelector('[aria-hidden="true"] svg path')).toBeInstanceOf(SVGElement)
    mounted.unmount()
  })

  it('offers the host browse/create plugin actions in the More menu', async () => {
    const onBrowsePlugins = vi.fn()
    const onCreatePlugin = vi.fn()
    const onOpenSettings = vi.fn()
    const mounted = renderRoot(createElement(GuideGrid, {
      entries,
      prefs: { ...SIDEBAR_PREFS_DEFAULTS },
      width: 600,
      onOpen: () => {},
      onBrowsePlugins,
      onCreatePlugin,
      onOpenSettings,
    }))
    const trigger = mounted.container.querySelector('[data-guide-more]')
    await act(async () => {
      ;(trigger as HTMLButtonElement).click()
      await Promise.resolve()
    })
    const rows = [
      ...document.querySelectorAll('[role="menuitem"]'),
    ]
    const browse = rows.find(node => node.textContent?.includes('Browse more plugins'))
    const create = rows.find(node => node.textContent?.includes('Create your plugin'))
    expect(browse).toBeDefined()
    expect(create).toBeDefined()
    act(() => { (create as HTMLElement).click() })
    expect(onCreatePlugin).toHaveBeenCalled()
    // The menu closes after an action; reopen it for the second row.
    await act(async () => {
      ;(trigger as HTMLButtonElement).click()
      await Promise.resolve()
    })
    const browseAgain = [
      ...document.querySelectorAll('[role="menuitem"]'),
    ]
      .find(node => node.textContent?.includes('Browse more plugins'))
    act(() => { (browseAgain as HTMLElement).click() })
    expect(onBrowsePlugins).toHaveBeenCalled()
    await act(async () => { (trigger as HTMLButtonElement).click(); await Promise.resolve() })
    const settings = [
      ...document.querySelectorAll('[role="menuitem"]'),
    ]
      .find(node => node.textContent?.includes('Sidebar settings'))
    expect(settings).toBeDefined()
    act(() => { (settings as HTMLElement).click() })
    expect(onOpenSettings).toHaveBeenCalledOnce()
    mounted.unmount()
  })

  it('uses the feature switch (tabsEnabled) for a Better Sidebar row and can turn it back on', async () => {
    const gitEntry: NativeGuideEntry = {
      ...entry('git'),
      descriptorId: 'git',
      title: () => 'Git',
    }
    const onToggleHidden = vi.fn()
    const mounted = renderRoot(createElement(GuideGrid, {
      entries: [gitEntry],
      prefs: {
        ...SIDEBAR_PREFS_DEFAULTS,
        tabsEnabled: { git: false },
      },
      width: 600,
      onOpen: () => {},
      onToggleHidden,
    }))
    await act(async () => {
      ;(mounted.container.querySelector('[data-guide-more]') as HTMLButtonElement).click()
      await Promise.resolve()
    })
    const reorder = [
      ...document.querySelectorAll('[role="menuitem"]'),
    ]
      .find(node => node.textContent?.includes('Reorder'))
    await act(async () => {
      ;(reorder as HTMLElement).click()
      await Promise.resolve()
    })
    const toggle = document.querySelector('[role="switch"][aria-label="Enable: Git"]') as HTMLElement
    expect(toggle).not.toBeNull()
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    act(() => { toggle.click() })
    expect(onToggleHidden).toHaveBeenCalledWith(expect.objectContaining({ key: 'git' }), false)
    mounted.unmount()
  })

  it('also exposes the shared row-count control inside the reorder dialog', async () => {
    const mounted = renderRoot(createElement(GuideGrid, {
      entries,
      prefs: { ...SIDEBAR_PREFS_DEFAULTS, guideRows: 1 },
      width: 600,
      onOpen: () => {},
    }))
    const trigger = mounted.container.querySelector('[data-guide-more]')
    await act(async () => {
      ;(trigger as HTMLButtonElement).click()
      await Promise.resolve()
    })
    const reorder = [
      ...document.querySelectorAll('[role="menuitem"]'),
    ]
      .find(node => node.textContent?.includes('Reorder'))
    expect(reorder).toBeDefined()
    await act(async () => {
      ;(reorder as HTMLElement).click()
      await Promise.resolve()
    })
    const input = document.querySelector('input[aria-label="Maximum rows"]')
    expect(input).not.toBeNull()
    expect((input as HTMLInputElement).value).toBe('1')
    mounted.unmount()
  })

  it('draws the terminal shell trigger only when the host offers both shell faces', () => {
    const terminal = entry('terminal')
    const without = htmlOf({
      entries: [terminal],
    })
    expect(without).not.toContain('data-guide-shell-menu')
    const shells = {
      launchShells: async () => ({
        shells: [
          { name: 'zsh', path: '/bin/zsh' },
        ],
        selectedShell: '/bin/zsh',
      }),
      selectShell: () => {},
    }
    const withMenu = htmlOf({
      entries: [terminal],
      shellMenu: shells,
    })
    expect(withMenu).toContain('data-guide-shell-menu')
  })

  it('lists host shells and opens the chosen shell', async () => {
    const terminal = entry('terminal')
    const selectShell = vi.fn()
    const launchShells = vi.fn(async () => ({
      shells: [
        { name: 'zsh', path: '/bin/zsh' },
        { name: 'bash', path: '/bin/bash' },
      ],
      selectedShell: '/bin/zsh',
    }))
    const onOpen = vi.fn()
    const mounted = renderRoot(createElement(GuideGrid, {
      entries: [terminal],
      prefs: { ...SIDEBAR_PREFS_DEFAULTS },
      width: 600,
      onOpen,
      shellMenu: { launchShells, selectShell },
    }))
    const trigger = mounted.container.querySelector('[data-sidebar-right-guide-entry="terminal"] button[aria-haspopup="menu"]')
    expect(trigger).not.toBeNull()
    await act(async () => {
      ;(trigger as HTMLButtonElement).click()
      await Promise.resolve()
    })
    expect(launchShells).toHaveBeenCalled()
    const bash = [
      ...document.querySelectorAll('[role="menuitem"]'),
    ].find(node => node.textContent?.includes('bash'))
    expect(bash).toBeDefined()
    act(() => { (bash as HTMLElement).click() })
    expect(selectShell).toHaveBeenCalledWith('/bin/bash')
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ kind: 'terminal' }), { shellPath: '/bin/bash' })
    mounted.unmount()
  })
})

describe('nativeGuide', () => {
  it('renders from a real store and catalog without losing their method receivers', () => {
    const store = createSidebarStore()
    store.setSession('s1')
    const service = createBetterSidebarService(store)
    const catalog = {
      getSnapshot: () => entries,
      subscribe: () => () => {},
    }
    const openTab = vi.fn()
    const close = vi.fn()
    const mounted = renderRoot(createElement(NativeGuide, {
      catalog,
      store,
      service,
      useTabInfo: () => ({
        tab: {
          actions: { openTab, close },
        },
      }),
    }))
    const card = mounted.container.querySelector('[data-sidebar-right-guide-entry="a"] button')
    expect(card).not.toBeNull()
    act(() => { (card as HTMLButtonElement).click() })
    expect(openTab).toHaveBeenCalledWith('a', { replaceTab: true })
    expect(close).toHaveBeenCalled()
    mounted.unmount()
  })

  it('re-showing a hidden card sends the explicit false on the wire (#1212)', async () => {
    settingsUpdate.mockClear()
    // The host resolves the merged document: the touched key is now false.
    settingsUpdate.mockResolvedValue({
      value: {
        guideHidden: { a: false },
      },
      revision: 2,
    })
    const store = createSidebarStore()
    store.setSession('s1')
    store.setPrefs({
      ...store.getPrefs(),
      guideHidden: { a: true },
    })
    const service = createBetterSidebarService(store)
    // One stable snapshot: useSyncExternalStore loops on a fresh array.
    const catalogEntries = [
      entry('a'),
    ]
    const catalog = {
      getSnapshot: () => catalogEntries,
      subscribe: () => () => {},
    }
    const mounted = renderRoot(createElement(NativeGuide, { catalog, store, service }))
    await act(async () => {
      ;(mounted.container.querySelector('[data-guide-more]') as HTMLButtonElement).click()
      await Promise.resolve()
    })
    const reorder = [
      ...document.querySelectorAll('[role="menuitem"]'),
    ]
      .find(node => node.textContent?.includes('Reorder'))
    expect(reorder).toBeDefined()
    await act(async () => {
      ;(reorder as HTMLElement).click()
      await Promise.resolve()
    })
    const toggle = document.querySelector('[role="switch"][aria-label="Show on the start page: A"]') as HTMLElement
    expect(toggle).not.toBeNull()
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    await act(async () => {
      toggle.click()
      // The host deep-merges nested plain objects, so a patch with the key
      // absent would leave the stored true in place: the wire must carry false.
      await vi.waitFor(() => {
        expect(settingsUpdate).toHaveBeenCalledWith({
          guideHidden: { a: false },
        })
      })
      // Every reader asks `guideHidden[key] === true`, so a stored false
      // already reads as shown; no map normalization is needed.
      await vi.waitFor(() => {
        expect(store.getPrefs().guideHidden.a).not.toBe(true)
      })
    })
    mounted.unmount()
  })

  it('accumulates rapid reorder presses and sends one coalesced write (#1339)', async () => {
    settingsUpdate.mockClear()
    settingsUpdate.mockResolvedValue({
      value: { guideOrder: [] },
      revision: 2,
    })
    const store = createSidebarStore()
    store.setSession('s1')
    const service = createBetterSidebarService(store)
    // One stable snapshot: useSyncExternalStore loops on a fresh array.
    const catalogEntries = [
      entry('a'),
      entry('b'),
      entry('c'),
    ]
    const catalog = {
      getSnapshot: () => catalogEntries,
      subscribe: () => () => {},
    }
    const mounted = renderRoot(createElement(NativeGuide, { catalog, store, service }))
    await openReorder(mounted.container)
    // Two presses inside one commit: both handlers run before React re-renders,
    // so each move must build on the previous LOCAL order, not the snapshot.
    await act(async () => {
      ;(document.querySelector('button[aria-label="Reorder: A ↓"]') as HTMLButtonElement).click()
      ;(document.querySelector('button[aria-label="Reorder: A ↓"]') as HTMLButtonElement).click()
    })
    expect(store.getPrefs().guideOrder.slice(0, 3)).toEqual(['b', 'c', 'a'])
    await act(async () => {
      await vi.waitFor(() => {
        expect(settingsUpdate).toHaveBeenCalledWith({
          guideOrder: ['b', 'c', 'a'],
        })
      })
      // The debounce collapsed the burst into that one request.
      await new Promise(resolve => setTimeout(resolve, 250))
    })
    expect(settingsUpdate).toHaveBeenCalledTimes(1)
    mounted.unmount()
  })

  it('keeps the pressed order when a write reply carries an older document (#1339)', async () => {
    settingsUpdate.mockClear()
    // The reply acknowledges the write but returns a document that predates
    // it: the old order plus a field this press never touched (guideAlign),
    // which proves the reply WAS adopted.
    settingsUpdate.mockResolvedValue({
      value: {
        guideOrder: ['e', 'd', 'c', 'b', 'a'],
        guideAlign: 'top',
      },
      revision: 2,
    })
    const store = createSidebarStore()
    store.setSession('s1')
    store.setPrefs({
      ...store.getPrefs(),
      guideOrder: ['a', 'b', 'c', 'd', 'e'],
    })
    const service = createBetterSidebarService(store)
    const catalogEntries = ['a', 'b', 'c', 'd', 'e'].map(key => entry(key))
    const catalog = {
      getSnapshot: () => catalogEntries,
      subscribe: () => () => {},
    }
    const mounted = renderRoot(createElement(NativeGuide, { catalog, store, service }))
    await openReorder(mounted.container)
    await act(async () => {
      ;(document.querySelector('button[aria-label="Reorder: A ↓"]') as HTMLButtonElement).click()
      await vi.waitFor(() => { expect(store.getPrefs().guideAlign).toBe('top') })
    })
    expect(store.getPrefs().guideOrder).toEqual(['b', 'a', 'c', 'd', 'e'])
    mounted.unmount()
  })
})

describe('registerNativeSurface start-page takeover', () => {
  it('registers one chain guide and releases it with the seat', () => {
    const store = createSidebarStore()
    store.setSession('s1')
    const service = createBetterSidebarService(store)
    service.registerTab({
      id: 'git',
      title: 'Changes',
      component: () => null,
    })
    const records = createNativeTabRecords()
    const catalog = {
      getSnapshot: () => [],
      subscribe: () => () => {},
    }
    const slotRegistrations: Array<{ name: string, options: Record<string, unknown> }> = []
    const released: string[] = []
    const registry = {
      register: (definition: { id: string, kind: string }) => () => { released.push(definition.id) },
    }
    const ctx = {
      inject: (_deps: readonly string[], callback: (injected: { get: (name: string) => unknown }) => unknown) => {
        const cleanup = callback({
          get: () => registry,
        })
        return {
          dispose: () => {
            if (typeof cleanup === 'function')
              cleanup()
          },
        }
      },
      get: () => undefined,
      slots: {
        inject: (_key: string, callback: () => () => void) => callback(),
        register: (options: Record<string, unknown>) => {
          slotRegistrations.push({
            name: String(options.name),
            options,
          })
          return () => { released.push(`slot:${String(options.name)}`) }
        },
      },
    }
    const dispose = registerNativeSurface({
      ctx: ctx as never,
      store,
      service,
      records,
      guideCatalog: catalog,
    })
    const guide = slotRegistrations.filter(item => item.name === 'sidebar.right.tab.guide')
    expect(guide).toHaveLength(1)
    const select = guide[0]?.options.select as (() => unknown) | undefined
    expect(select?.()).toEqual({})
    const inject = guide[0]?.options.inject as ((sessionId: string) => Record<string, unknown>) | undefined
    const face = inject?.('s1')
    expect(face?.catalog).toBe(catalog)
    expect(face?.store).toBe(store)
    expect(face?.shellMenu).toBeUndefined()
    // The preference disarms the takeover and restores it without touching the
    // tab types.
    store.setPrefs({
      ...store.getPrefs(),
      guideTakeover: false,
    })
    expect(released).toContain('slot:sidebar.right.tab.guide')
    expect(slotRegistrations.filter(item => item.name === 'sidebar.right.tab.guide')).toHaveLength(1)
    store.setPrefs({
      ...store.getPrefs(),
      guideTakeover: true,
    })
    expect(slotRegistrations.filter(item => item.name === 'sidebar.right.tab.guide')).toHaveLength(2)
    dispose()
    expect(released).toContain('slot:sidebar.right.tab.guide')
  })
})

describe('host services for the start page', () => {
  it('calls webTerminals, pluginNavigation and uiWorkspace with their receivers', async () => {
    const store = createSidebarStore()
    store.setSession('s1')
    const service = createBetterSidebarService(store)
    const records = createNativeTabRecords()
    const catalog = {
      getSnapshot: () => [],
      subscribe: () => () => {},
    }
    const shellCalls: Array<{ sessionId: string, signal: AbortSignal }> = []
    const terminals = {
      remote: {
        shells: [
          { name: 'zsh', path: '/bin/zsh' },
        ],
      },
      selected: undefined as string | undefined,
      view: () => { throw new Error('unused') },
      close: () => {},
      recover: async () => [],
      launchShells(sessionId: string, signal: AbortSignal) {
        shellCalls.push({ sessionId, signal })
        return Promise.resolve({ shells: this.remote.shells as Array<{ name: string, path: string }> })
      },
      selectShell(path: string) {
        this.selected = path
      },
    }
    const navigation = {
      opened: false,
      openList() { this.opened = true },
    }
    const workspace = {
      started: undefined as { sessionId: string | undefined, options: Record<string, unknown> } | undefined,
      startSession(sessionId: string | undefined, options: Record<string, unknown>) {
        this.started = { sessionId, options }
      },
    }
    const slotRegistrations: Array<{ name: string, options: Record<string, unknown> }> = []
    const registry = {
      register: () => () => {},
    }
    const ctx = {
      inject: (_deps: readonly string[], callback: (injected: { get: (name: string) => unknown }) => unknown) => {
        const cleanup = callback({
          get: () => registry,
        })
        return {
          dispose: () => {
            if (typeof cleanup === 'function')
              cleanup()
          },
        }
      },
      get: (name: string) => {
        if (name === 'webTerminals')
          return terminals
        if (name === 'pluginNavigation')
          return navigation
        if (name === 'uiWorkspace')
          return workspace
        return undefined
      },
      slots: {
        inject: (_key: string, callback: () => () => void) => callback(),
        register: (options: Record<string, unknown>) => {
          slotRegistrations.push({
            name: String(options.name),
            options,
          })
          return () => {}
        },
      },
    }
    const dispose = registerNativeSurface({
      ctx: ctx as never,
      store,
      service,
      records,
      guideCatalog: catalog,
    })
    const guide = slotRegistrations.find(item => item.name === 'sidebar.right.tab.guide')
    const face = (guide?.options.inject as ((sessionId: string) => Record<string, unknown>) | undefined)?.('s1')
    const browse = face?.onBrowsePlugins as (() => void) | undefined
    const create = face?.onCreatePlugin as (() => void) | undefined
    const shellMenu = face?.shellMenu as { launchShells: (signal: AbortSignal) => Promise<unknown>, selectShell: (path: string) => void } | undefined
    browse?.()
    expect(navigation.opened).toBe(true)
    create?.()
    expect(workspace.started?.sessionId).toBeUndefined()
    expect(workspace.started?.options.agentPreset).toBe('cordis')
    expect(workspace.started?.options.whenDraftExists).toBe('append')
    expect(typeof workspace.started?.options.prompt).toBe('string')
    const signal = new AbortController().signal
    await shellMenu?.launchShells(signal)
    expect(shellCalls).toEqual([
      { sessionId: 's1', signal },
    ])
    shellMenu?.selectShell('/bin/zsh')
    expect(terminals.selected).toBe('/bin/zsh')
    dispose()
  })
})

describe('mergeGuideEntries', () => {
  it('adds a synthetic row for a descriptor whose native type is disabled', () => {
    const merged = mergeGuideEntries([
      entry('host'),
    ], [
      {
        id: 'git',
        title: 'Changes',
        component: () => null,
        order: 30,
      },
    ], { git: false })
    const git = merged.find(item => item.descriptorId === 'git')
    expect(git?.key).toBe('dsh-better-sidebar:git::git')
    expect(git?.kind).toBe('git')
    expect(git?.title()).toBe('Changes')
  })
})

/** Bind an external registry through the same injected service the host uses. */
function catalogFromRegistry(registry: { guide: () => readonly unknown[], subscribe: (listener: () => void) => () => void }) {
  const ctx = {
    inject: (_deps: readonly string[], callback: (injected: { get: (name: string) => unknown }) => unknown) => {
      const cleanup = callback({
        get: () => registry,
      })
      return {
        dispose: () => {
          if (typeof cleanup === 'function')
            cleanup()
        },
      }
    },
  }
  return createNativeGuideCatalog(ctx as never)
}

describe('createNativeGuideCatalog', () => {
  it('maps guide cards to stable keys and the owning descriptor', () => {
    const registry = {
      guide: () => [
        {
          id: 'files',
          kind: 'files',
          providerId: 'dsh-better-sidebar:files',
          title: () => 'Files',
        },
        {
          id: 'git',
          kind: 'git',
          providerId: 'dsh-better-sidebar:git',
          title: () => 'Git',
          description: () => 'Changes',
        },
        {
          id: 'new',
          kind: 'terminal',
          providerId: 'dsh-client-ui-sidebar-terminal',
          title: () => 'Terminal',
        },
      ],
      subscribe: () => () => {},
    }
    const created = catalogFromRegistry(registry)
    const snapshot = created.catalog.getSnapshot()
    expect(snapshot.map(item => item.key)).toEqual([
      'dsh-better-sidebar:files::files',
      'dsh-better-sidebar:git::git',
      'dsh-client-ui-sidebar-terminal::new',
    ])
    expect(snapshot[0]?.descriptorId).toBe('editor')
    expect(snapshot[1]?.descriptorId).toBe('git')
    expect(snapshot[2]?.descriptorId).toBeUndefined()
    expect(snapshot[1]?.description?.()).toBe('Changes')
    created.dispose()
  })

  it.each([
    ['plain text', 'Sidecar details', 'Sidecar details'],
    ['a number', 42, undefined],
    [
      'an object',
      { text: 'invalid' },
      undefined,
    ],
    [
      'a callback that throws',
      () => { throw new Error('unavailable') },
      undefined,
    ],
    [
      'a callback that returns an object',
      () => ({ text: 'invalid' }),
      undefined,
    ],
  ] as const)('renders the guide and settings when a third-party description is %s (#1277)', (_case, description, expected) => {
    let healthyCopy = 'Initial copy'
    const created = catalogFromRegistry({
      guide: () => [
        {
          id: 'sidecar',
          kind: 'sidecar-tab',
          providerId: 'third-party',
          title: () => 'Sidecar',
          description,
        },
        {
          id: 'healthy',
          kind: 'healthy',
          providerId: 'host',
          title: () => 'Healthy',
          description: () => healthyCopy,
        },
      ],
      subscribe: () => () => {},
    })
    const snapshot = created.catalog.getSnapshot()
    healthyCopy = 'Updated copy'
    const grid = htmlOf({ entries: snapshot })
    const settings = renderToString(createElement(GuideOrderList, {
      entries: snapshot,
      hidden: {},
      onMove: () => {},
      onToggle: () => {},
    }))
    expect(grid).toContain(expected === undefined
      ? 'aria-label="Sidecar"'
      : 'aria-label="Sidecar Sidecar details"')
    expect(settings).toContain('>Sidecar<')
    expect(settings).toContain(`>${expected ?? 'sidecar-tab'}<`)
    for (const html of [grid, settings]) expect(html).toContain('>Updated copy<')
    created.dispose()
  })

  it('keeps the receiver of a third-party description method (#1277)', () => {
    const card = {
      id: 'sidecar',
      kind: 'sidecar-tab',
      providerId: 'third-party',
      title: () => 'Sidecar',
      description() { return `${this.title()} details` },
    }
    const created = catalogFromRegistry({
      guide: () => [card],
      subscribe: () => () => {},
    })
    expect(htmlOf({
      entries: created.catalog.getSnapshot(),
    })).toContain('>Sidecar details<')
    created.dispose()
  })

  it('notifies subscribers when the registry changes', () => {
    let cards: Array<{ id: string, kind: string, providerId: string, title: () => string }> = []
    const listeners = new Set<() => void>()
    const registry = {
      guide: () => cards,
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    }
    const created = catalogFromRegistry(registry)
    const listener = vi.fn()
    created.catalog.subscribe(listener)
    cards = [
      {
        id: 'x',
        kind: 'x',
        providerId: 'p',
        title: () => 'X',
      },
    ]
    for (const notify of listeners) notify()
    expect(listener).toHaveBeenCalled()
    expect(created.catalog.getSnapshot()).toHaveLength(1)
    created.dispose()
  })
})
