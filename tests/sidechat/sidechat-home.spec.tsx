import { createElement } from 'react'
import { act } from 'react-dom/test-utils'
// @vitest-environment jsdom
/**
 * The plugin's Side chat hub around the official backend: the three plugin
 * compatibility states (ready / outdated legacy tab / missing) and the
 * cause-specific failure notice when starting a conversation fails.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { t } from '../../src/client/locales/index.ts'
import { SideChatHome } from '../../src/client/sidechat/side-chat-home.tsx'
import { OFFICIAL_SIDECHAT_PLUGIN_ID } from '../../src/client/sidechat/sidechat-official.tsx'
import { renderRoot, setupReactAct } from '../test-utils.ts'

setupReactAct()

beforeAll(() => {
  Object.defineProperty(navigator, 'language', { value: 'en-US', configurable: true })
})

function homeCtx(options: {
  state: 'ready' | 'outdated' | 'missing'
  fork?: (request: { sessionId: string }) => Promise<unknown>
  pluginNav?: boolean
}) {
  const calls = {
    fork: [] as unknown[],
    open: [] as Array<{ sessionId: string, address: string }>,
    openList: 0,
  }
  const tabs = {
    get: (kind: string) => (kind === 'sidechat'
      ? { id: OFFICIAL_SIDECHAT_PLUGIN_ID }
      : undefined),
  }
  const remote = options.state === 'ready'
    ? {
        fork: (request: { sessionId: string }) => {
          calls.fork.push(request)
          return (options.fork ?? (async () => ({
            ok: true,
            value: { sessionId: 'child-1' },
          })))(request)
        },
      }
    : undefined
  const snapshot = { byId: {} }
  const list = {
    byId: snapshot.byId,
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
  }
  const ctx = {
    get(key: string) {
      if (key === 'remote.sidechat')
        return remote
      if (key === 'sidebarRightTabs') {
        return options.state === 'missing'
          ? undefined
          : tabs
      }
      if (key === 'sessions')
        return { list }
      if (key === 'sidebarRight') {
        return {
          mounted: {
            getSnapshot: () => 'main-1',
          },
          openResourceIn: (sessionId: string, address: string) => { calls.open.push({ sessionId, address }) },
        }
      }
      if (key === 'pluginNavigation') {
        return options.pluginNav === false
          ? undefined
          : {
              openList: () => { calls.openList += 1 },
            }
      }
      return undefined
    },
  }
  return { ctx: ctx as never, calls }
}

describe('sideChatHome official plugin states', () => {
  it('shows an actionable outdated state for the legacy tab-only plugin, with a plugin-manager action', () => {
    const h = homeCtx({ state: 'outdated' })
    const mounted = renderRoot(createElement(SideChatHome, { ctx: h.ctx, sessionId: 'main-1' }))
    const page = mounted.container.querySelector('[data-sidebar-surface="sidechat-hub"]')
    expect(page?.getAttribute('data-better-sidechat-state')).toBe('outdated')
    expect(mounted.container.textContent).toContain(t('sideChatOfficialOutdated'))
    expect(mounted.container.textContent).toContain(t('sideChatOfficialOutdatedDesc'))
    expect(mounted.container.querySelector('[data-better-sidechat-new]')).toBeNull()
    expect(mounted.container.textContent).not.toContain(t('sideChatOfficialInstall'))
    const open = mounted.container.querySelector('[data-better-sidechat-open-plugins]') as HTMLButtonElement | null
    expect(open).not.toBeNull()
    act(() => { open!.click() })
    expect(h.calls.openList).toBe(1)
    expect(h.calls.fork).toHaveLength(0)
    mounted.unmount()
  })

  it('omits the plugin-manager action when the host exposes no navigation face', () => {
    const h = homeCtx({ state: 'outdated', pluginNav: false })
    const mounted = renderRoot(createElement(SideChatHome, { ctx: h.ctx, sessionId: 'main-1' }))
    expect(mounted.container.querySelector('[data-better-sidechat-open-plugins]')).toBeNull()
    expect(mounted.container.textContent).toContain(t('sideChatOfficialOutdated'))
    mounted.unmount()
  })

  it('keeps the install prompt when no official plugin holds the sidechat kind', () => {
    const h = homeCtx({ state: 'missing' })
    const mounted = renderRoot(createElement(SideChatHome, { ctx: h.ctx, sessionId: 'main-1' }))
    expect(mounted.container.querySelector('[data-better-sidechat-state="missing"]')).not.toBeNull()
    expect(mounted.container.textContent).toContain(t('sideChatOfficialTitle'))
    expect(mounted.container.textContent).toContain(t('sideChatOfficialInstall'))
    mounted.unmount()
  })

  it('starts a conversation and opens its official tab when the plugin is ready', async () => {
    const h = homeCtx({ state: 'ready' })
    const mounted = renderRoot(createElement(SideChatHome, { ctx: h.ctx, sessionId: 'main-1' }))
    expect(mounted.container.querySelector('[data-better-sidechat-state="ready"]')).not.toBeNull()
    const button = mounted.container.querySelector('[data-better-sidechat-new]') as HTMLButtonElement | null
    expect(button).not.toBeNull()
    await act(async () => {
      button!.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(h.calls.fork).toEqual([
      { sessionId: 'main-1' },
    ])
    expect(h.calls.open).toEqual([
      { sessionId: 'main-1', address: 'dsh-resource://sidechat/session/child-1' },
    ])
    mounted.unmount()
  })

  it.each([
    ['session/fork-unavailable', 'sideChatNeedsTurn'],
    ['the official side conversation API is unavailable', 'sideChatOfficialOutdated'],
    ['sidechat/fork failed', 'sideChatCreateFailed'],
  ] as const)('shows the cause-specific notice when the fork fails with %s', async (message, key) => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const h = homeCtx({
        state: 'ready',
        fork: async () => ({
          ok: false,
          error: { code: message },
        }),
      })
      const mounted = renderRoot(createElement(SideChatHome, { ctx: h.ctx, sessionId: 'main-1' }))
      const button = mounted.container.querySelector('[data-better-sidechat-new]') as HTMLButtonElement | null
      expect(button).not.toBeNull()
      await act(async () => {
        button!.click()
        await Promise.resolve()
        await Promise.resolve()
        await Promise.resolve()
      })
      const notice = mounted.container.querySelector('[data-better-sidechat-failure]')
      expect(notice?.getAttribute('data-better-sidechat-failure')).toBe(key)
      expect(notice?.textContent).toBe(t(key))
      mounted.unmount()
    }
    finally {
      errorSpy.mockRestore()
    }
  })
})
