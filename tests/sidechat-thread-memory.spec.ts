// @vitest-environment jsdom
/**
 * `forgetSidechatThread` and the last-thread hint it clears.
 *
 * The hint is what `SideChatView` reattaches to when the shared side-chat page
 * mounts without a bound thread. A consumer that retires a side chat (the
 * "one ask at a time" workflow in dsh-selection-explainer) archives the thread
 * and then has to drop this hint — otherwise reopening the page hands the
 * retired transcript back, which reads as "closing did nothing".
 *
 * The module caches the localStorage mirror for the life of the page, so each
 * case imports a fresh copy with `resetModules`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'dsh-sidebar:v1:sidechat-thread'

/** Fresh module instance, so the module-level load flag and map start clean. */
async function freshModule(): Promise<typeof import('../src/client/sidechat-thread-memory.ts')> {
  vi.resetModules()
  return import('../src/client/sidechat-thread-memory.ts')
}

/** Let the coalesced 200 ms write run. */
async function flushWrite(): Promise<void> {
  await vi.advanceTimersByTimeAsync(250)
}

describe('side-chat last-thread hint', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
  })

  it('remembers a thread and survives the coalesced write', async () => {
    const memory = await freshModule()
    memory.rememberSidechatThread('session-a', 'thread-1')
    expect(memory.lastSidechatThread('session-a')).toBe('thread-1')
    // Nothing is serialised synchronously: the write is coalesced.
    expect(localStorage.getItem(KEY)).toBeNull()
    await flushWrite()
    expect(JSON.parse(localStorage.getItem(KEY) ?? '{}')).toEqual({ 'session-a': 'thread-1' })
  })

  it('drops one session hint without touching the others', async () => {
    const memory = await freshModule()
    memory.rememberSidechatThread('session-a', 'thread-1')
    memory.rememberSidechatThread('session-b', 'thread-2')
    await flushWrite()

    memory.forgetSidechatThread('session-a')
    expect(memory.lastSidechatThread('session-a')).toBeUndefined()
    expect(memory.lastSidechatThread('session-b')).toBe('thread-2')
    await flushWrite()
    expect(JSON.parse(localStorage.getItem(KEY) ?? '{}')).toEqual({ 'session-b': 'thread-2' })
  })

  it('is a no-op for a session that was never remembered', async () => {
    const memory = await freshModule()
    memory.forgetSidechatThread('session-none')
    expect(memory.lastSidechatThread('session-none')).toBeUndefined()
    await flushWrite()
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('a forgotten thread is not restored from storage after a reload', async () => {
    const first = await freshModule()
    first.rememberSidechatThread('session-a', 'thread-1')
    await flushWrite()
    first.forgetSidechatThread('session-a')
    await flushWrite()

    // A reload builds a new module instance and re-reads the same storage.
    const second = await freshModule()
    expect(second.lastSidechatThread('session-a')).toBeUndefined()
  })
})
