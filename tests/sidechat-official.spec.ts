/**
 * The OFFICIAL side-conversation engine: detection, preference resolution and
 * the fork/open flow.
 *
 * The engine is only offered while the official plugin holds the host's
 * `sidechat` kind; the flow itself must mirror the official control (fork at
 * the latest completed turn, tag the child `origin: 'side'`, open beside the
 * mounted conversation) and seed the child's composer with the draft our
 * selection/clue entry points carry.
 */
// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { parsePrefs, sidechatEngineOf } from '../src/client/prefs.ts'
import {
  OFFICIAL_SIDECHAT_PLUGIN_ID,
  officialSidechatInstalled,
  openOfficialSidechat,
  sidechatUsesOfficialEngine,
} from '../src/client/sidechat-official.tsx'

function contextWith(opts: {
  official?: string | undefined
  engine?: string
  fork?: (options: unknown) => Promise<string>
  binding?: unknown
  scope?: unknown
  openResourceIn?: (sessionId: string, address: string) => void
  setDraft?: (text: string) => void
  mounted?: string
}) {
  const calls = {
    fork: [] as unknown[],
    open: [] as Array<{ sessionId: string; address: string }>,
    drafts: [] as string[],
  }
  const store = {
    getSnapshot: () => ({ prefs: parsePrefs({ pluginSettings: { sidechat: { engine: opts.engine ?? 'official' } } }) }),
    subscribeState: () => () => {},
  }
  const ctx = {
    get(key: string) {
      if (key === 'sidebarRightTabs') {
        return { get: (kind: string) => (kind === 'sidechat' && opts.official !== undefined ? { id: opts.official } : undefined) }
      }
      if (key === 'sessions') {
        return {
          fork: (options: unknown) => {
            calls.fork.push(options)
            return (opts.fork ?? (async () => 'child-1'))(options)
          },
          binding: () => opts.binding,
          scope: () => opts.scope,
        }
      }
      if (key === 'sidebarRight') {
        return {
          mounted: { getSnapshot: () => opts.mounted ?? 'main-1' },
          openResourceIn: (sessionId: string, address: string) => {
            calls.open.push({ sessionId, address })
            opts.openResourceIn?.(sessionId, address)
          },
        }
      }
      if (key === 'conversation') {
        return { input: { for: () => ({ setDraft: (text: string) => { calls.drafts.push(text); opts.setDraft?.(text) } }) } }
      }
      if (key === 'betterSidebar') return store
      return undefined
    },
  }
  return { ctx: ctx as never, calls }
}

describe('official side-chat detection', () => {
  it('is installed only while the official plugin holds the sidechat kind', () => {
    expect(officialSidechatInstalled(contextWith({ official: OFFICIAL_SIDECHAT_PLUGIN_ID }).ctx)).toBe(true)
    expect(officialSidechatInstalled(contextWith({ official: undefined }).ctx)).toBe(false)
    expect(officialSidechatInstalled(contextWith({ official: 'someone-else' }).ctx)).toBe(false)
  })

  it('uses the official engine only for the stored choice AND an installed plugin', () => {
    expect(sidechatUsesOfficialEngine(contextWith({ official: OFFICIAL_SIDECHAT_PLUGIN_ID, engine: 'official' }).ctx)).toBe(true)
    expect(sidechatUsesOfficialEngine(contextWith({ official: OFFICIAL_SIDECHAT_PLUGIN_ID, engine: 'subagent' }).ctx)).toBe(false)
    expect(sidechatUsesOfficialEngine(contextWith({ official: undefined, engine: 'official' }).ctx)).toBe(false)
  })
})

describe('engine preference', () => {
  it('defaults to the subagent implementation and normalizes unknown values', () => {
    expect(sidechatEngineOf(parsePrefs({}))).toBe('subagent')
    expect(sidechatEngineOf(parsePrefs({ pluginSettings: { sidechat: { engine: 'official' } } }))).toBe('official')
    expect(sidechatEngineOf(parsePrefs({ pluginSettings: { sidechat: { engine: 'nonsense' } } }))).toBe('subagent')
  })
})

describe('official fork flow', () => {
  it('forks with the official semantics and opens the child address beside the mounted conversation', async () => {
    vi.useFakeTimers()
    try {
      const h = contextWith({ official: OFFICIAL_SIDECHAT_PLUGIN_ID, scope: {} })
      const childId = await openOfficialSidechat(h.ctx, 'main-1', '  hello draft  ')
      expect(childId).toBe('child-1')
      expect(h.calls.fork).toEqual([{ sessionId: 'main-1', origin: 'side', increaseTitle: true }])
      expect(h.calls.open).toEqual([{ sessionId: 'main-1', address: 'dsh-resource://sidechat/session/child-1' }])
      // The draft is seeded once the tab retains the child; the first attempt
      // is already enough in this fake.
      vi.advanceTimersByTime(0)
      expect(h.calls.drafts).toEqual(['  hello draft  '])
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens beside the SESSION on screen even when the request came from another one', async () => {
    const h = contextWith({ official: OFFICIAL_SIDECHAT_PLUGIN_ID, mounted: 'mounted-9' })
    await openOfficialSidechat(h.ctx, 'other-3', '')
    expect(h.calls.open[0]?.sessionId).toBe('mounted-9')
  })

  it('reports a fork refusal to the caller instead of opening a dead tab', async () => {
    const h = contextWith({
      official: OFFICIAL_SIDECHAT_PLUGIN_ID,
      fork: async () => { throw new Error('session/fork-unavailable') },
    })
    await expect(openOfficialSidechat(h.ctx, 'main-1')).rejects.toThrow('session/fork-unavailable')
    expect(h.calls.open).toHaveLength(0)
  })
})
