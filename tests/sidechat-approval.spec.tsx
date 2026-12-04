// @vitest-environment jsdom
/** A side chat can answer its own host approval without affecting the parent or another thread. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react-dom/test-utils'
import { installSidechatHarness, type SidechatHarness } from './helpers/sidechat-view-harness.tsx'
import type { RenderedRoot } from './test-utils.ts'

function request(sessionId: string, key: string) {
  return {
    kind: 'approval',
    key,
    sessionId,
    toolName: 'example_tool',
    callId: 'tool-for-approval',
    reason: 'Example tool needs permission',
    answerable: true,
    answer: vi.fn(async () => {}),
  }
}

type Request = ReturnType<typeof request>

describe('SideChatView tool approvals', () => {
  let requests: ReadonlyMap<string, Request>
  let listeners: Set<() => void>
  let harness: SidechatHarness
  let view: RenderedRoot

  beforeEach(async () => {
    requests = new Map()
    listeners = new Set()
    const copy: Record<string, string> = { escalation: 'Tool requests permission', allowOnce: 'Allow once', reject: 'Reject' }
    harness = installSidechatHarness({}, {
      uiSession: {
        pendingInteractions: {
          getSnapshot: () => requests,
          subscribe: (listener: () => void) => {
            listeners.add(listener)
            return () => { listeners.delete(listener) }
          },
        },
      },
      locale: { bind: () => (key: string) => copy[key] },
    })
    harness.wire.events = [
      { type: 'tool/call', seq: 1, time: 100, data: { name: 'bash', callId: 'other-tool', arguments: '{"command":"pwd"}' } },
      {
        type: 'tool/call', seq: 2, time: 100,
        data: { name: 'bash', callId: 'tool-for-approval', arguments: JSON.stringify({ command: 'printf "<button>"' }) },
      },
      {
        type: 'tool/call', seq: 3, time: 110,
        data: { name: 'run_code', callId: 'program-call', arguments: '{"code":"test code"}' },
      },
      {
        type: 'tool/ptc-dispatch-start', seq: 4, time: 120,
        data: {
          name: 'bash', rootCallId: 'program-call', parentCallId: 'program-call', subCallId: 'program-call:ptc:1',
          arguments: { command: 'pwd' },
        },
      },
      {
        type: 'tool/ptc-dispatch-start', seq: 5, time: 130,
        data: {
          name: 'bash', rootCallId: 'program-call', parentCallId: 'program-call', subCallId: 'program-call:ptc:2',
          arguments: { command: 'printf "<child>"' },
        },
      },
    ]
    view = harness.mount()
    await harness.flush()
  })

  afterEach(() => {
    view.unmount()
    harness.cleanup()
  })

  function publish(...next: Request[]) {
    requests = new Map(next.map(item => [item.sessionId, item]))
    for (const listener of listeners) listener()
  }

  function action(name: string): HTMLButtonElement {
    const button = Array.from(view.container.querySelectorAll('button')).find(item => item.textContent === name)
    if (button === undefined) throw new Error('Missing approval button ' + name)
    return button
  }

  it('lets the user allow only the bound child approval and keeps the draft', async () => {
    harness.typeComposer('Keep my draft')
    const parent = request('root', 'parent')
    const child = request('t1', 'child')
    const other = request('t2', 'other')
    act(() => publish(parent, other))
    expect(view.container.querySelector('[data-sidechat-approval]')).toBeNull()
    act(() => publish(parent, child, other))
    expect(view.container.textContent).toContain(child.reason)
    const card = view.container.querySelector('[data-sidechat-approval]')
    expect(card?.querySelector('code')?.textContent).toBe('printf "<button>"')

    await act(async () => { action('Allow once').click() })
    expect(child.answer).toHaveBeenCalledExactlyOnceWith('allowed-once')
    expect(parent.answer).not.toHaveBeenCalled()
    expect(other.answer).not.toHaveBeenCalled()

    act(() => publish(parent, other))
    expect(view.container.querySelector('[data-sidechat-approval]')).toBeNull()
    expect(harness.composerValue()).toBe('Keep my draft')
  })

  it('drops hidden and detached controls, then rejects the current thread when visible', async () => {
    const child = request('t1', 'child')
    act(() => publish(child))
    const oldReject = action('Reject')

    harness.extraProps.visible = false
    harness.rerender()
    expect(view.container.querySelector('[data-sidechat-approval]')).toBeNull()
    act(() => oldReject.click())
    expect(child.answer).not.toHaveBeenCalled()

    harness.extraProps.visible = true
    harness.extraProps.tab = { id: 'tab1', type: 'sidechat', title: 'Other', meta: { threadId: 't2' } }
    harness.rerender()
    expect(view.container.querySelector('[data-sidechat-approval]')).toBeNull()
    const other = request('t2', 'other')
    act(() => publish(child, other))
    await act(async () => { action('Reject').click() })
    expect(other.answer).toHaveBeenCalledExactlyOnceWith('rejected')
    expect(child.answer).not.toHaveBeenCalled()
  })

  it('ignores a click on a replaced request before React has rendered the replacement', async () => {
    const child = request('t1', 'child')
    const replacement = request('t1', 'replacement')
    act(() => publish(child))
    const oldAllow = action('Allow once')
    act(() => {
      publish(replacement)
      oldAllow.click()
    })
    expect(child.answer).not.toHaveBeenCalled()
    expect(replacement.answer).not.toHaveBeenCalled()
    await act(async () => { action('Allow once').click() })
    expect(replacement.answer).toHaveBeenCalledExactlyOnceWith('allowed-once')
  })

  it('cannot answer a request the host has already withdrawn', async () => {
    const child = request('t1', 'child')
    act(() => publish(child))
    const allow = action('Allow once')
    const reject = action('Reject')
    // DSH withdraws the request before dropping it from its published snapshot.
    child.answerable = false
    await act(async () => {
      allow.click()
      reject.click()
    })
    expect(child.answer).not.toHaveBeenCalled()
  })

  it('shows the command of the exact pending tool subcall before it completes', async () => {
    const child = { ...request('t1', 'child'), toolName: 'bash', callId: 'program-call:ptc:2' }
    act(() => publish(child))
    expect(view.container.querySelector('[data-sidechat-approval] code')?.textContent).toBe('printf "<child>"')
    await act(async () => { action('Reject').click() })
    expect(child.answer).toHaveBeenCalledExactlyOnceWith('rejected')
  })
})
