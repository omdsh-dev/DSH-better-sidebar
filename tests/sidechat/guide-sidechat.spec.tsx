import type { NativeGuideEntry } from '../../src/client/native/guide-catalog.ts'
import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
// @vitest-environment jsdom
/**
 * The start-page Side chat card against the official plugin states:
 * - only the COMPATIBLE official plugin lets our card fork and hides the
 *   host's duplicate card;
 * - the legacy tab-only plugin routes to the hub instead of attempting a
 *   doomed fork;
 * - fork failures show a notice classified by the error cause.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { t } from '../../src/client/locales/index.ts'
import { NativeGuide } from '../../src/client/native/guide.tsx'
import { createBetterSidebarService } from '../../src/client/service.ts'
import { createSidebarStore } from '../../src/client/shell/state.ts'
import { OFFICIAL_SIDECHAT_PLUGIN_ID } from '../../src/client/sidechat/sidechat-official.tsx'
import { renderRoot, setupReactAct } from '../test-utils.ts'

setupReactAct()

beforeAll(() => {
  Object.defineProperty(navigator, 'language', { value: 'en-US', configurable: true })
})

function card(key: string, kind: string, descriptorId?: string): NativeGuideEntry {
  return {
    key,
    providerId: 'dsh-better-sidebar',
    entryId: key,
    kind,
    title: () => key,
    ...(descriptorId === undefined
      ? {}
      : { descriptorId }),
  }
}

const entries: readonly NativeGuideEntry[] = [
  card('dsh-better-sidebar:sidechat', 'dsh-better-sidebar:sidechat', 'sidechat'),
  card('dsh-client-ui-sidechat::new', 'sidechat'),
]

function guideContext(options: {
  official?: string | undefined
  remote?: boolean
  fork?: (request: { sessionId: string }) => Promise<unknown>
}) {
  const calls = {
    fork: [] as unknown[],
    open: [] as Array<{ sessionId: string, address: string, options?: unknown }>,
    openTab: [] as Array<{ kind: string, options?: unknown }>,
    close: 0,
  }
  const remote = options.remote === false
    ? undefined
    : {
        fork: (request: { sessionId: string }) => {
          calls.fork.push(request)
          return (options.fork ?? (async () => ({
            ok: true,
            value: { sessionId: 'child-1' },
          })))(request)
        },
      }
  const ctx = {
    get(key: string) {
      if (key === 'remote.sidechat')
        return remote
      if (key === 'sidebarRightTabs') {
        return {
          get: (kind: string) => (kind === 'sidechat' && options.official !== undefined
            ? { id: options.official }
            : undefined),
        }
      }
      if (key === 'sessions') {
        return {
          list: {
            getSnapshot: () => ({ byId: {} }),
          },
        }
      }
      if (key === 'sidebarRight') {
        return {
          mounted: {
            getSnapshot: () => 'main-1',
          },
          openResourceIn: (sessionId: string, address: string, openOptions?: unknown) => {
            calls.open.push({ sessionId, address, options: openOptions })
          },
        }
      }
      if (key === 'conversation') {
        return {
          input: {
            for: () => ({
              setDraft: () => {},
            }),
          },
        }
      }
      return undefined
    },
  }
  return { ctx: ctx as never, calls }
}

function renderGuide(h: ReturnType<typeof guideContext>, catalogEntries: readonly NativeGuideEntry[] = entries) {
  const store = createSidebarStore()
  store.setSession('main-1')
  const service = createBetterSidebarService(store)
  const actions = {
    openTab: (kind: string, options?: unknown) => { h.calls.openTab.push({ kind, options }) },
    openResource: (address: string, options?: unknown) => {
      h.calls.open.push({ sessionId: 'main-1', address, options })
    },
    close: () => { h.calls.close += 1 },
  }
  return renderRoot(createElement(NativeGuide, {
    catalog: {
      getSnapshot: () => catalogEntries,
      subscribe: () => () => {},
    },
    store,
    service,
    ctx: h.ctx,
    sessionId: 'main-1',
    useTabInfo: () => ({
      tab: { actions },
    }),
  }))
}

describe('nativeGuide Side chat card', () => {
  it('hides the host duplicate card only when the compatible plugin is ready', () => {
    const ready = guideContext({ official: OFFICIAL_SIDECHAT_PLUGIN_ID })
    const readyMounted = renderGuide(ready)
    expect(readyMounted.container.querySelector('[data-sidebar-right-guide-entry="sidechat"]')).toBeNull()
    expect(readyMounted.container.querySelector('[data-sidebar-right-guide-entry="dsh-better-sidebar:sidechat"]')).not.toBeNull()
    readyMounted.unmount()

    const legacy = guideContext({ official: OFFICIAL_SIDECHAT_PLUGIN_ID, remote: false })
    const legacyMounted = renderGuide(legacy)
    // The host's own card is kept as a fallback when the plugin is outdated.
    expect(legacyMounted.container.querySelector('[data-sidebar-right-guide-entry="sidechat"]')).not.toBeNull()
    legacyMounted.unmount()
  })

  it('routes the outdated legacy plugin to the hub instead of attempting a fork', () => {
    const h = guideContext({ official: OFFICIAL_SIDECHAT_PLUGIN_ID, remote: false })
    const mounted = renderGuide(h)
    const button = mounted.container.querySelector('[data-sidebar-right-guide-entry="dsh-better-sidebar:sidechat"] button') as HTMLButtonElement | null
    expect(button).not.toBeNull()
    act(() => { button!.click() })
    expect(h.calls.openTab).toEqual([
      {
        kind: 'dsh-better-sidebar:sidechat',
        options: { replaceTab: true },
      },
    ])
    expect(h.calls.close).toBe(1)
    expect(h.calls.fork).toHaveLength(0)
    expect(mounted.container.querySelector('[data-better-sidechat-fork-notice]')).toBeNull()
    mounted.unmount()
  })

  it.each([
    ['session/fork-unavailable', 'sideChatNeedsTurn'],
    ['the official side conversation API is unavailable', 'sideChatOfficialOutdated'],
    ['sidechat/fork failed', 'sideChatCreateFailed'],
  ] as const)('shows the cause-specific notice when the fork fails with %s', async (message, key) => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const h = guideContext({
        official: OFFICIAL_SIDECHAT_PLUGIN_ID,
        fork: async () => ({
          ok: false,
          error: { code: message },
        }),
      })
      const mounted = renderGuide(h)
      const button = mounted.container.querySelector('[data-sidebar-right-guide-entry="dsh-better-sidebar:sidechat"] button') as HTMLButtonElement | null
      expect(button).not.toBeNull()
      await act(async () => {
        button!.click()
        await Promise.resolve()
        await Promise.resolve()
        await Promise.resolve()
      })
      const notice = mounted.container.querySelector('[data-better-sidechat-fork-notice]')
      expect(notice?.getAttribute('data-better-sidechat-fork-notice')).toBe(key)
      expect(notice?.textContent).toBe(t(key))
      mounted.unmount()
    }
    finally {
      errorSpy.mockRestore()
    }
  })
})
