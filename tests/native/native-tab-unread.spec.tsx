import type { Root } from 'react-dom/client'
import type { NativeTabInfo } from '../../src/client/native/tab-adapter.tsx'
import type { BetterSidebarService } from '../../src/client/service.ts'
import type { SidebarStore } from '../../src/client/shell/state.ts'
import { createElement } from 'react'

import { createRoot } from 'react-dom/client'

import { act } from 'react-dom/test-utils'
// @vitest-environment jsdom
/**
 * The unread dot on DSH's OWN tab chip (`NativeTabTitle`) — the second of the
 * two surfaces the mark is drawn on, and the only one the plugin does not
 * render a strip for: a chip's content IS the plugin's registration in the
 * host's `sidebar.right.pane.tab.title` slot, so this component is the whole
 * carrier.
 *
 * The host reports `tab.visible: true` for EVERY title chip of an expanded
 * foreground column, inactive tabs included (see `SidebarRightTabInfo.visible`).
 * A chip therefore retires its unread mark only when the host's active-tab
 * reader names THIS tab in the mounted Session — never merely because the
 * title was drawn.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { t } from '../../src/client/locales/index.ts'
import {
  createNativeTabRecords,

  NativeTabTitle,
} from '../../src/client/native/tab-adapter.tsx'
import { createBetterSidebarService } from '../../src/client/service.ts'
import { createSidebarStore } from '../../src/client/shell/state.ts'
import { setupReactAct } from '../test-utils.ts'

setupReactAct()

const SESSION = 's1'

/** One native tab record, as the host hands it to a title registration. */
function nativeInfo(visible: boolean): NativeTabInfo {
  return {
    tab: {
      id: 't1',
      kind: 'subagent',
      title: 'Tasks',
      contentId: 'sidebar://subagent',
      visible,
      navigation: { address: 'sidebar://subagent', params: undefined, revision: 0 },
      signal: new AbortController().signal,
    },
  }
}

/** The host's active-tab reader and mounted-seat observation. */
function makeHost(activeId: string | undefined, mountedId: string = SESSION) {
  let active = activeId
  let mounted = mountedId
  const host = {
    ctx: {
      get: (name: string) => (name === 'sidebarRight'
        ? {
            active: () => (active === undefined
              ? undefined
              : {
id: active,
kind: active === 't1'
? 'subagent'
: 'editor',
}),
            mounted: {
              getSnapshot: () => mounted,
              subscribe: () => () => {},
            },
          }
        : undefined),
    },
    select: (id: string | undefined) => { active = id },
    mount: (id: string) => { mounted = id },
  }
  return host
}

type Host = ReturnType<typeof makeHost>

function createService(store: SidebarStore): BetterSidebarService {
  const service = createBetterSidebarService(store)
  service.registerTab({
    id: 'subagent',
    title: () => 'Tasks',
    // The chip's glyph is the descriptor's, like every other plugin tab type.
    icon: (size: number) => createElement('i', { 'data-type-icon': size }),
    component: () => createElement('div'),
  })
  return service
}

/** The unread dots currently drawn in a chip's host element. */
function dots(host: HTMLElement): Element[] {
  return [
    ...host.querySelectorAll(`[aria-label="${t('tabUnread')}"]`),
  ]
}

const mounted: Array<{ host: HTMLDivElement, root: Root }> = []

/**
 * Render one chip and hand back its host. `draw` re-renders with a fresh
 * `useTabInfo` snapshot (exactly like the host's own hook when the layout
 * changes), so a selection move is observed after the host updates.
 */
function renderChip(options: {
  store: SidebarStore
  service: BetterSidebarService
  host: Host
  initialVisible?: boolean
}): { host: HTMLDivElement, rerender: (visible?: boolean) => void } {
  const { store, service, host } = options
  const records = createNativeTabRecords()
  records.attachStore(store)
  let visible = options.initialVisible ?? true
  const element = document.createElement('div')
  document.body.append(element)
  const root = createRoot(element)
  const draw = (): void => {
    act(() => {
      root.render(createElement(NativeTabTitle, {
        ctx: host.ctx,
        records,
        service,
        descriptorId: 'subagent',
        sessionId: SESSION,
        useTabInfo: () => nativeInfo(visible),
      } as never))
    })
  }
  draw()
  mounted.push({ host: element, root })
  return {
    host: element,
    rerender: (nextVisible = visible) => {
      visible = nextVisible
      draw()
    },
  }
}

function makeStore(): SidebarStore {
  const store = createSidebarStore()
  store.setSession(SESSION)
  return store
}

afterEach(() => {
  while (mounted.length > 0) {
    const entry = mounted.pop()!
    act(() => { entry.root.unmount() })
    entry.host.remove()
  }
  document.body.innerHTML = ''
})

describe('native tab chip: the unread dot', () => {
  it('draws the dot on a marked tab type and nothing on an unmarked one', () => {
    const store = makeStore()
    const service = createService(store)
    const host = makeHost('editor-1')
    const marked = renderChip({ store, service, host })
    // The chip is drawn BEFORE the mark arrives — the host draws the titles of
    // every expanded tab, and the page this one announces may not even be open
    // yet.
    expect(dots(marked.host)).toHaveLength(0)

    act(() => { store.markUnread('subagent') })
    const drawn = dots(marked.host)
    expect(drawn).toHaveLength(1)
    // The dot is labelled, not decorative: the glyph beside it is the part
    // that is `aria-hidden`.
    expect(drawn[0]!.getAttribute('title')).toBe(t('tabUnread'))
  })

  it('keeps the mark while the expanded title is drawn but the tab is not active', () => {
    // DSH sets `tab.visible: true` on every title chip of an expanded column,
    // including the inactive ones. Reading that as "the reader is here" erased
    // the dot the moment it was raised.
    const store = makeStore()
    const service = createService(store)
    const host = makeHost('editor-1')
    act(() => { store.markUnread('subagent') })
    const chip = renderChip({
store,
service,
host,
initialVisible: true,
})
    expect(store.getSnapshot().state!.unread).toEqual(['subagent'])
    expect(dots(chip.host)).toHaveLength(1)

    chip.rerender(true)
    expect(store.getSnapshot().state!.unread).toEqual(['subagent'])
    expect(dots(chip.host)).toHaveLength(1)
  })

  it('retires the mark once the host says this tab is the active one', () => {
    const store = makeStore()
    const service = createService(store)
    const host = makeHost('editor-1')
    act(() => { store.markUnread('subagent') })
    const chip = renderChip({
store,
service,
host,
initialVisible: true,
})
    expect(dots(chip.host)).toHaveLength(1)

    host.select('t1')
    chip.rerender(true)
    expect(store.getSnapshot().state!.unread).toEqual([])
    expect(dots(chip.host)).toHaveLength(0)
  })

  it('clears the mark when the chip first renders already on the active tab', () => {
    const store = makeStore()
    const service = createService(store)
    const host = makeHost('t1')
    act(() => { store.markUnread('subagent') })
    const chip = renderChip({
store,
service,
host,
initialVisible: true,
})
    expect(store.getSnapshot().state!.unread).toEqual([])
    expect(dots(chip.host)).toHaveLength(0)
  })

  it('does not clear the mark while this chip\'s Session is not the mounted seat', () => {
    const store = makeStore()
    const service = createService(store)
    const host = makeHost('t1', 'other-session')
    act(() => { store.markUnread('subagent') })
    const chip = renderChip({
store,
service,
host,
initialVisible: false,
})
    chip.rerender(false)
    expect(store.getSnapshot().state!.unread).toEqual(['subagent'])
    expect(dots(chip.host)).toHaveLength(1)

    host.mount(SESSION)
    chip.rerender(false)
    expect(store.getSnapshot().state!.unread).toEqual([])
    expect(dots(chip.host)).toHaveLength(0)
  })

  it('an unread type of ANOTHER tab does not mark this chip', () => {
    // The mark is per tab TYPE: the chip must read its own, not "any mark".
    const store = makeStore()
    const service = createService(store)
    const host = makeHost('editor-1')
    act(() => { store.markUnread('editor') })
    const chip = renderChip({ store, service, host })
    expect(dots(chip.host)).toHaveLength(0)
  })

  it('adds the dot WITHOUT touching the glyph or the title', () => {
    // A guard on the shape this change could have broken: the glyph stays
    // decorative (its wrapper is `aria-hidden`, so the chip's accessible name
    // is still the title) and the dot is a sibling added after the title
    // rather than something that replaces either.
    const store = makeStore()
    const service = createService(store)
    const host = makeHost('editor-1')
    act(() => { store.markUnread('subagent') })
    const chip = renderChip({ store, service, host })
    const glyphIcon = chip.host.querySelector('[data-type-icon]')
    expect(glyphIcon).not.toBeNull()
    expect(glyphIcon!.closest('[aria-hidden="true"]')).not.toBeNull()
    expect(chip.host.textContent).toBe('Tasks')
    const drawn = dots(chip.host)
    expect(drawn).toHaveLength(1)
    // The dot is empty by design: its meaning is the label, and an empty
    // `role="img"` without one would be announced as nothing at all.
    expect(drawn[0]!.textContent).toBe('')
  })
})
