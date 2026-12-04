// @vitest-environment jsdom
/**
 * Draft-only renders must not scan the durable log or rewrite the inherited
 * exchange, including composition updates. Counters wrap the real helpers:
 * positive mount/update counts keep the zero-work assertions non-vacuous.
 * This tests JS work, not a native Electron/IME crash reproduction.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react-dom/test-utils'
import { createElement } from 'react'
import { installSidechatHarness, type SidechatHarness } from './helpers/sidechat-view-harness.tsx'
import { clearSavedSidechatDrafts } from '../src/client/sidechat-draft.ts'
import { SideChatView } from '../src/client/SideChatView.tsx'
import { t } from '../src/client/locales.ts'
import type { Context } from '../src/context-types.ts'
import type { SidebarTab } from '../src/client/state.ts'

const work = vi.hoisted(() => ({ completed: 0, pending: 0, rewrites: [] as string[] }))

vi.mock('../src/sidechat-core.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/sidechat-core.ts')>()
  return {
    ...actual,
    threadHasCompletedTurn: (...args: Parameters<typeof actual.threadHasCompletedTurn>) => {
      work.completed += 1
      return actual.threadHasCompletedTurn(...args)
    },
    threadTrailingPending: (...args: Parameters<typeof actual.threadTrailingPending>) => {
      work.pending += 1
      return actual.threadTrailingPending(...args)
    },
  }
})

vi.mock('../src/client/markdown-images.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/client/markdown-images.ts')>()
  return {
    ...actual,
    rewriteProseLocalImageUrls: (...args: Parameters<typeof actual.rewriteProseLocalImageUrls>) => {
      work.rewrites.push(args[0])
      return actual.rewriteProseLocalImageUrls(...args)
    },
  }
})

const FORK = { user: 'inherited question', assistant: 'inherited answer' }

/** A settled conversation long enough to leave rows outside the DOM window. */
function transcript(): unknown[] {
  const events: unknown[] = [{ type: 'session/end-seed', seq: 0, time: 0, data: {} }]
  for (let turn = 1; turn <= 30; turn += 1) {
    const seq = turn * 4
    events.push(
      { type: 'user/message', seq, time: seq * 1_000, data: { content: [{ type: 'text', text: `question ${turn}` }], source: { kind: 'user' } } },
      { type: 'turn/start', seq: seq + 1, time: seq * 1_000, data: { turn } },
      { type: 'assistant/message', seq: seq + 2, time: seq * 1_000, data: { turn, step: 1, message: { content: [{ type: 'text', text: `answer ${turn}` }] } } },
      { type: 'turn/end', seq: seq + 3, time: seq * 1_000, data: { turn, reason: 'completed' } },
    )
  }
  return events
}

let harness: SidechatHarness
let pulls: number

beforeEach(() => {
  clearSavedSidechatDrafts()
  work.completed = 0
  work.pending = 0
  work.rewrites = []
  pulls = 0
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  harness = installSidechatHarness({ events: transcript() })
  const fetchOriginal = globalThis.fetch
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    const response = await fetchOriginal(...args)
    if (String(args[0]).endsWith('/sidechat.events')) {
      pulls += 1
      const envelope = await response.json() as { value: Record<string, unknown> }
      const fork = { cutSeq: 0, user: { seq: 0, text: FORK.user }, assistant: { seq: 1, text: FORK.assistant } }
      const firstPull = !String(args[1]?.body ?? '').includes('afterSeq')
      return {
        ok: response.ok,
        status: response.status,
        json: async () => ({ ...envelope, value: { ...envelope.value, ...(firstPull ? { fork } : {}) } }),
      } as Response
    }
    return response
  })
})

afterEach(() => {
  harness.cleanup()
  clearSavedSidechatDrafts()
  vi.useRealTimers()
})

function scans(): { completed: number; pending: number } {
  return { completed: work.completed, pending: work.pending }
}

function forkRewrites(): string[] {
  return work.rewrites.filter(text => text === FORK.user || text === FORK.assistant)
}

/** Drive the real socket invalidation handler, then its 80ms debounce. */
async function invalidate(): Promise<void> {
  const Socket = WebSocket as unknown as {
    instances: Array<{ onmessage: ((event: { data: string }) => void) | null }>
  }
  expect(Socket.instances.length).toBeGreaterThan(0)
  await act(async () => {
    Socket.instances.at(-1)?.onmessage?.({ data: JSON.stringify({ threadId: 't1' }) })
    await vi.advanceTimersByTimeAsync(100)
  })
  await harness.flush()
}

function saveButton(container: HTMLElement): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>('button[aria-label="保存为新会话"]')
  if (button === null) throw new Error('save control missing')
  return button
}

describe('history-derived work during composer input', () => {
  it('does no durable-log scans during ordinary or composing draft updates', async () => {
    const view = harness.mount()
    try {
      await harness.flush()
      expect(work.completed).toBeGreaterThan(0)
      expect(work.pending).toBeGreaterThan(0)
      expect(saveButton(view.container).disabled).toBe(false)
      const baseline = scans()
      const field = view.container.querySelector('textarea')!
      act(() => { field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })) })
      for (const text of ['n', 'ni', 'nihao']) {
        harness.typeComposer(text)
        await harness.flush()
        expect(harness.composerValue()).toBe(text)
        expect(scans()).toEqual(baseline)
      }
      act(() => { field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '你好' })) })
      harness.typeComposer('你好')
      await harness.flush()
      harness.typeComposer('你好 abc')
      await harness.flush()
      expect(harness.composerValue()).toBe('你好 abc')
      expect(scans()).toEqual(baseline)
    } finally {
      view.unmount()
    }
  })

  it('does not rewrite the unchanged inherited exchange, collapsed or expanded', async () => {
    const view = harness.mount()
    try {
      await harness.flush()
      const block = view.container.querySelector<HTMLDetailsElement>('[data-sidechat-fork-point]')!
      expect(block.open).toBe(false)
      expect(forkRewrites()).toContain(FORK.user)
      expect(forkRewrites()).toContain(FORK.assistant)
      const baseline = forkRewrites()
      harness.typeComposer('first draft')
      await harness.flush()
      expect(forkRewrites()).toEqual(baseline)
      act(() => {
        block.open = true
        block.dispatchEvent(new Event('toggle', { bubbles: true }))
      })
      await harness.flush()
      harness.typeComposer('second draft')
      await harness.flush()
      expect(block.open).toBe(true)
      expect(block.textContent).toContain(FORK.assistant)
      expect(forkRewrites()).toEqual(baseline)
    } finally {
      view.unmount()
    }
  })

  it('updates the unanswered-follow-up hint when durable history advances', async () => {
    const view = harness.mount()
    try {
      await harness.flush()
      const hint = t('sideChatPendingDrop')
      expect(view.container.textContent).not.toContain(hint)
      harness.wire.events = [{ type: 'user/message', seq: 124, time: 124_000, data: { content: [{ type: 'text', text: 'follow-up' }], source: { kind: 'user' } } }]
      await invalidate()
      expect(view.container.textContent).toContain(hint)
      harness.wire.events = [{ type: 'turn/end', seq: 125, time: 125_000, data: { turn: 31, reason: 'completed' } }]
      await invalidate()
      expect(view.container.textContent).not.toContain(hint)
    } finally {
      view.unmount()
    }
  })

  it('invalidates rewrites on scope changes and never reuses another binding’s flags', async () => {
    const snapshot = { byId: {}, projectionsBySession: {} }
    const props = {
      ctx: {
        sessions: { list: { getSnapshot: () => snapshot, subscribe: () => () => {} } },
        get: () => undefined,
      } as unknown as Context,
      scope: { sessionId: 'root', cwd: '/p' },
      tab: { id: 'tab1', type: 'sidechat', title: 'review', meta: { threadId: 't1' } } as SidebarTab,
      visible: true,
    }
    Object.assign(harness.extraProps, props)
    const view = harness.mount()
    try {
      await harness.flush()
      expect(saveButton(view.container).disabled).toBe(false)
      const baseline = forkRewrites().length
      props.scope = { ...props.scope, cwd: '/other' }
      view.rerender(createElement(SideChatView, props))
      await harness.flush()
      expect(forkRewrites().length).toBe(baseline + 2)
      vi.stubGlobal('__DSH_TRANSPORT__', { streamBaseUrl: 'http://localhost:1234/' })
      view.rerender(createElement(SideChatView, props))
      await harness.flush()
      expect(forkRewrites().length).toBe(baseline + 4)

      harness.wire.events = []
      props.tab = { ...props.tab, meta: { threadId: 't2' } }
      view.rerender(createElement(SideChatView, props))
      expect(saveButton(view.container).disabled, 'old log must not enable the new binding').toBe(true)
      await harness.flush()
      expect(saveButton(view.container).disabled).toBe(true)

      harness.wire.events = transcript()
      props.tab = { ...props.tab, meta: { threadId: 't1' } }
      view.rerender(createElement(SideChatView, props))
      await harness.flush()
      expect(saveButton(view.container).disabled).toBe(false)
    } finally {
      view.unmount()
    }
  })

  it('refreshes derived flags on durable events, but not on an empty delta', async () => {
    harness.wire.events = []
    const view = harness.mount()
    try {
      await harness.flush()
      expect(saveButton(view.container).disabled).toBe(true)
      const initial = scans()
      harness.wire.events = transcript()
      await invalidate()
      expect(pulls).toBeGreaterThan(1)
      expect(work.completed).toBeGreaterThan(initial.completed)
      expect(work.pending).toBeGreaterThan(initial.pending)
      expect(saveButton(view.container).disabled).toBe(false)
      const updated = scans()
      harness.wire.events = []
      const beforePulls = pulls
      await invalidate()
      expect(pulls).toBeGreaterThan(beforePulls)
      expect(scans()).toEqual(updated)
      expect(saveButton(view.container).disabled).toBe(false)
    } finally {
      view.unmount()
    }
  })
})
